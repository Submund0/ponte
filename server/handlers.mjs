// Rotas da API da Ponte, no formato (req, res) do Node. Usadas pela Vercel (api/*.js) e pelo Vite em dev.
import { timingSafeEqual, createHash } from "node:crypto";
import { PublicKey } from "@solana/web3.js";
import { ASSETS, computeQuote, getMarket, parseBrlCents, toMicro, formatBrl, formatUnits } from "./quote.mjs";
import { encodeRef, decodeRef } from "./ref.mjs";
import { makeAsaas, isSandbox } from "./asaas.mjs";
import { settle, checkChargeId } from "./settle.mjs";
import { listSales } from "./caixa.mjs";
import { loadTreasury, makeChain } from "./chain.mjs";

const QUOTE_TTL_MS = 15 * 60_000;

function send(res, status, obj) {
  res.statusCode = status;
  res.setHeader("content-type", "application/json; charset=utf-8");
  res.setHeader("cache-control", "no-store");
  res.end(JSON.stringify(obj, (_k, v) => (typeof v === "bigint" ? v.toString() : v)));
}

async function readJson(req, max = 20_000) {
  if (req.body && typeof req.body === "object") return req.body; // Vercel já faz o parse
  let data = "";
  for await (const chunk of req) {
    data += chunk;
    if (data.length > max) throw Object.assign(new Error("pedido grande demais"), { status: 413 });
  }
  try { return data ? JSON.parse(data) : {}; } catch { throw Object.assign(new Error("JSON inválido"), { status: 400 }); }
}

const hits = new Map();
function limited(req, key, perMin) {
  const ip = String(req.headers?.["x-forwarded-for"] || req.socket?.remoteAddress || "?").split(",")[0].trim();
  const k = key + ":" + ip;
  const h = hits.get(k) ?? [Date.now(), 0];
  if (Date.now() - h[0] > 60_000) { h[0] = Date.now(); h[1] = 0; }
  h[1]++;
  hits.set(k, h);
  return h[1] > perMin;
}

function fail(res, e) {
  const status = e?.status && e.status < 600 ? (e.status >= 500 ? 502 : e.status) : e?.code === "config" ? 503 : 500;
  send(res, status, { error: e?.message || "erro" });
}

function deps(env, overrides = {}) {
  return {
    asaas: overrides.asaas ?? makeAsaas(env),
    chain: overrides.chain ?? makeChain(env),
    treasury: overrides.treasury ?? loadTreasury(env),
    usdcMint: env.USDC_MINT || null,
    fetchImpl: overrides.fetchImpl ?? fetch,
  };
}

function limits(env) {
  return { min: Number(env.MIN_BRL_CENTS || 500), max: Number(env.MAX_BRL_CENTS || 100_000), feeBps: Number(env.FEE_BPS ?? 100) };
}

function describe(q) {
  return `Ponte · ${formatBrl(q.brlCents)} → ${formatUnits(q.units, q.decimals)} ${q.asset}`;
}

/** GET /api/quote?brl=100&asset=USDC — cotação ao vivo, sem criar cobrança. */
export async function quoteHandler(req, res, env = process.env, o = {}) {
  try {
    const u = new URL(req.url, "http://x");
    const asset = (u.searchParams.get("asset") || "USDC").toUpperCase();
    const market = await getMarket(env, o.fetchImpl ?? fetch);
    const { feeBps } = limits(env);
    const out = { market, feeBps, assets: Object.keys(ASSETS) };
    if (u.searchParams.get("brl")) {
      const brlCents = parseBrlCents(u.searchParams.get("brl"));
      out.quote = computeQuote({ brlCents, asset, priceMicro: toMicro(market[asset].brl), feeBps });
    }
    send(res, 200, out);
  } catch (e) { fail(res, e); }
}

/** POST /api/charge {brl, asset, wallet} — trava a cotação e cria o Pix no Asaas. GET /api/charge?id= — status (e liquida se pago). */
export async function chargeHandler(req, res, env = process.env, o = {}) {
  try {
    if (req.method === "POST") {
      if (limited(req, "charge", 20)) return send(res, 429, { error: "muitas cobranças seguidas; espere um minuto" });
      const b = await readJson(req);
      const asset = String(b.asset || "USDC").toUpperCase();
      if (!ASSETS[asset]) return send(res, 400, { error: "escolha USDC ou SOL" });
      let wallet;
      try { wallet = new PublicKey(String(b.wallet || "")).toBase58(); } catch { return send(res, 400, { error: "carteira Solana inválida" }); }
      const brlCents = parseBrlCents(b.brl);
      const { min, max, feeBps } = limits(env);
      if (brlCents < min || brlCents > max) return send(res, 400, { error: `valor entre ${formatBrl(min)} e ${formatBrl(max)}` });
      if (asset === "USDC" && !env.USDC_MINT) return send(res, 503, { error: "USDC_MINT não configurado no servidor" });

      const d = deps(env, o);
      const market = await getMarket(env, d.fetchImpl);
      const q = computeQuote({ brlCents, asset, priceMicro: toMicro(market[asset].brl), feeBps });
      const expiresAt = Date.now() + QUOTE_TTL_MS;
      const externalReference = encodeRef({ wallet, asset, brlCents, units: q.units, priceMicro: q.priceMicro, feeBps, expiresAt });
      const p = await d.asaas.createPixCharge({ valueCents: brlCents, description: describe(q), externalReference });
      const qr = await d.asaas.getPixQr(p.id);
      return send(res, 200, {
        chargeId: p.id, ...q, expiresAt, wallet,
        market: market[asset],
        pix: { payload: qr.payload, image: qr.encodedImage, expiresAt: qr.expirationDate ?? null },
        sandbox: isSandbox(env),
      });
    }
    if (req.method === "GET") {
      if (limited(req, "status", 120)) return send(res, 429, { error: "muitos pedidos" });
      const id = checkChargeId(new URL(req.url, "http://x").searchParams.get("id"));
      const d = deps(env, o);
      return send(res, 200, await settle({ chargeId: id, asaas: d.asaas, chain: d.chain, treasury: d.treasury, usdcMint: d.usdcMint }));
    }
    send(res, 405, { error: "método não permitido" });
  } catch (e) { fail(res, e); }
}

/** POST /api/simulate {id} — só no sandbox: simula o cliente pagando o Pix e liquida. */
export async function simulateHandler(req, res, env = process.env, o = {}) {
  try {
    if (req.method !== "POST") return send(res, 405, { error: "método não permitido" });
    if (!isSandbox(env)) return send(res, 403, { error: "simulação só existe no sandbox" });
    if (limited(req, "sim", 20)) return send(res, 429, { error: "muitos pedidos" });
    const { id } = await readJson(req);
    checkChargeId(id);
    const d = deps(env, o);
    decodeRef((await d.asaas.getPayment(id)).externalReference); // só cobranças da Ponte
    await d.asaas.sandboxConfirm(id);
    send(res, 200, await settle({ chargeId: id, asaas: d.asaas, chain: d.chain, treasury: d.treasury, usdcMint: d.usdcMint }));
  } catch (e) { fail(res, e); }
}

function sameToken(a, b) {
  const h = (s) => createHash("sha256").update(String(s ?? "")).digest();
  return Boolean(a) && Boolean(b) && timingSafeEqual(h(a), h(b));
}

/** POST /api/webhook — o Asaas avisa que o Pix caiu. Confere o token e liquida (consultando o Asaas de novo). */
export async function webhookHandler(req, res, env = process.env, o = {}) {
  try {
    if (req.method !== "POST") return send(res, 405, { error: "método não permitido" });
    if (!env.ASAAS_WEBHOOK_TOKEN) return send(res, 503, { error: "ASAAS_WEBHOOK_TOKEN não configurado" });
    if (!sameToken(req.headers?.["asaas-access-token"], env.ASAAS_WEBHOOK_TOKEN)) return send(res, 401, { error: "token inválido" });
    const body = await readJson(req, 200_000);
    const id = body?.payment?.id;
    if (!["PAYMENT_RECEIVED", "PAYMENT_CONFIRMED"].includes(body?.event) || !id) return send(res, 200, { ignored: true });
    const d = deps(env, o);
    let ref;
    try { ref = decodeRef(body.payment.externalReference); } catch { return send(res, 200, { ignored: "não é da Ponte" }); }
    const r = await settle({ chargeId: checkChargeId(id), asaas: d.asaas, chain: d.chain, treasury: d.treasury, usdcMint: d.usdcMint });
    send(res, 200, { ok: true, status: r.status, asset: ref.asset });
  } catch (e) {
    // 200 para o Asaas não pausar a fila; o erro fica no log e a tela da loja tenta de novo.
    console.error("[webhook]", e?.message);
    send(res, 200, { ok: false, error: e?.message });
  }
}

/** GET /api/caixa?wallet= — vendas da loja lidas da Solana + valor atual pela CoinGecko. */
export async function caixaHandler(req, res, env = process.env, o = {}) {
  try {
    if (limited(req, "caixa", 30)) return send(res, 429, { error: "muitos pedidos" });
    const wallet = new URL(req.url, "http://x").searchParams.get("wallet");
    try { new PublicKey(String(wallet)); } catch { return send(res, 400, { error: "carteira inválida" }); }
    const d = deps(env, o);
    const [sales, market] = await Promise.all([
      listSales({ chain: d.chain, treasury: d.treasury.publicKey, usdcMint: d.usdcMint, wallet }),
      getMarket(env, d.fetchImpl).catch(() => null),
    ]);
    send(res, 200, { sales, market });
  } catch (e) { fail(res, e); }
}

/** GET /api/health — o que está configurado (sem revelar segredo nenhum). */
export async function healthHandler(_req, res, env = process.env) {
  let treasury = null;
  try { treasury = loadTreasury(env).publicKey.toBase58(); } catch { /* sem caixa */ }
  send(res, 200, {
    asaas: Boolean(env.ASAAS_API_KEY), sandbox: isSandbox(env), webhook: Boolean(env.ASAAS_WEBHOOK_TOKEN),
    coingeckoKey: Boolean(env.COINGECKO_API_KEY), treasury, usdcMint: env.USDC_MINT || null,
    rpc: env.RPC_URL ? "custom" : "public-devnet", feeBps: limits(env).feeBps,
  });
}
