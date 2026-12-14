// Rotas da API da Ponte, no formato (req, res) do Node. Usadas pela Vercel (api/*.js) e pelo Vite em dev.
import { timingSafeEqual, createHash } from "node:crypto";
import { PublicKey } from "@solana/web3.js";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { ASSETS, computeQuote, getMarket, getHistory, parseBrlCents, toMicro, formatBrl, formatUnits } from "./quote.mjs";
import { encodeRef, decodeRef } from "./ref.mjs";
import { makeAsaas, isSandbox, isPaid } from "./asaas.mjs";
import { composeDescription, parseDescription, cleanShop, cleanNote } from "./desc.mjs";
import { settle, checkChargeId } from "./settle.mjs";
import { listSales } from "./caixa.mjs";
import {
  computePayoutQuote, normalizePixKey, newRef, sealOrder, openOrder,
  preparePayout, submitPayout, finishPayout, payoutStatus, listPayouts,
} from "./payout.mjs";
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

function summary(q) {
  return `${formatBrl(q.brlCents)} → ${formatUnits(q.units, q.decimals)} ${q.asset}`;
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

/** POST /api/charge {brl, asset, wallet, shop?, note?} — trava a cotação e cria o Pix no Asaas. GET /api/charge?id= — status (e liquida se pago). */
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
      const shop = cleanShop(b.shop), note = cleanNote(b.note);
      const description = composeDescription({ shop, note, summary: summary(q) });
      const { payment: p, qr } = await d.asaas.createPix({ valueCents: brlCents, description, externalReference });
      return send(res, 200, {
        chargeId: p.id, ...q, expiresAt, wallet, shop, note,
        market: market[asset],
        pix: { payload: qr.payload, image: qr.encodedImage, expiresAt: qr.expirationDate ?? null },
        sandbox: isSandbox(env),
      });
    }
    if (req.method === "GET") {
      if (limited(req, "status", 120)) return send(res, 429, { error: "muitos pedidos" });
      const id = checkChargeId(new URL(req.url, "http://x").searchParams.get("id"));
      const d = deps(env, o);
      return send(res, 200, await settle({ chargeId: id, asaas: d.asaas, chain: d.chain, treasury: d.treasury, usdcMint: d.usdcMint, acceptCash: isSandbox(env) }));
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
    const p = await d.asaas.getPayment(id);
    decodeRef(p.externalReference); // só cobranças da Ponte
    let sim = null;
    if (p.status === "PENDING" || p.status === "OVERDUE") sim = await d.asaas.sandboxConfirm(id, Number(p.value));
    const r = await settle({ chargeId: id, asaas: d.asaas, chain: d.chain, treasury: d.treasury, usdcMint: d.usdcMint, acceptCash: isSandbox(env) });
    send(res, 200, sim ? { ...r, simulatedVia: sim.via ?? null, confirmError: sim.confirmError ?? null } : r);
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
    // Qualquer evento de cobrança serve de gatilho: a liquidação pergunta o status ao Asaas e só paga se o Pix caiu.
    if (!String(body?.event).startsWith("PAYMENT_") || !id) return send(res, 200, { ignored: true });
    const d = deps(env, o);
    let ref;
    try { ref = decodeRef(body.payment.externalReference); } catch { return send(res, 200, { ignored: "não é da Ponte" }); }
    const r = await settle({ chargeId: checkChargeId(id), asaas: d.asaas, chain: d.chain, treasury: d.treasury, usdcMint: d.usdcMint, acceptCash: isSandbox(env) });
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
    const [sales, payouts, market] = await Promise.all([
      listSales({ chain: d.chain, treasury: d.treasury.publicKey, usdcMint: d.usdcMint, wallet }),
      listPayouts({ chain: d.chain, treasury: d.treasury.publicKey, wallet }).catch(() => []),
      getMarket(env, d.fetchImpl).catch(() => null),
    ]);
    send(res, 200, { sales, payouts, market });
  } catch (e) { fail(res, e); }
}

const PAYOUT_TTL_MS = 10 * 60_000;

/**
 * Caminho de volta (USDC → Pix), em três passos:
 *   POST /api/payout?action=quote   {brl, key, wallet, note?} → cotação + pedido cifrado (token)
 *   POST /api/payout?action=prepare {token}                   → transação para a pessoa assinar
 *   POST /api/payout?action=submit  {token, message, signature} → envia o USDC e paga o Pix
 *   GET  /api/payout?token=                                     → status (e termina o Pix, se tiver parado no meio)
 */
export async function payoutHandler(req, res, env = process.env, o = {}) {
  try {
    const u = new URL(req.url, "http://x");
    const action = u.searchParams.get("action") || (req.method === "GET" ? "status" : "");
    if (!env.USDC_MINT) return send(res, 503, { error: "USDC_MINT não configurado no servidor" });
    if (req.method === "POST" && action === "quote") {
      if (limited(req, "pq", 30)) return send(res, 429, { error: "muitos pedidos seguidos; espere um minuto" });
      const b = await readJson(req);
      let wallet;
      try { wallet = new PublicKey(String(b.wallet || "")).toBase58(); } catch { return send(res, 400, { error: "carteira Solana inválida" }); }
      const brlCents = parseBrlCents(b.brl);
      const { min, max, feeBps } = limits(env);
      if (brlCents < min || brlCents > max) return send(res, 400, { error: `valor entre ${formatBrl(min)} e ${formatBrl(max)}` });
      const pk = normalizePixKey(b.key);
      const d = deps(env, o);
      const market = await getMarket(env, d.fetchImpl);
      const q = computePayoutQuote({ brlCents, priceMicro: toMicro(market.USDC.brl), feeBps });
      const expiresAt = Date.now() + PAYOUT_TTL_MS;
      const order = { v: 1, ref: newRef(), wallet, brlCents, units: q.units, priceMicro: q.priceMicro, feeBps, expiresAt, key: pk.key, keyType: pk.type, note: cleanNote(b.note) };
      return send(res, 200, { token: sealOrder(order, d.treasury), ref: order.ref, ...q, expiresAt, key: pk.key, keyType: pk.type, wallet, market: market.USDC, sandbox: isSandbox(env) });
    }
    if (req.method === "POST" && (action === "prepare" || action === "submit")) {
      if (limited(req, "pp", 40)) return send(res, 429, { error: "muitos pedidos seguidos; espere um minuto" });
      const b = await readJson(req);
      const d = deps(env, o);
      const order = openOrder(b.token, d.treasury);
      if (action === "prepare") return send(res, 200, await preparePayout({ chain: d.chain, treasury: d.treasury, usdcMint: d.usdcMint, order }));
      return send(res, 200, await submitPayout({ chain: d.chain, treasury: d.treasury, usdcMint: d.usdcMint, order, message: b.message, signature: b.signature, asaas: d.asaas }));
    }
    if (req.method === "GET" && action === "status") {
      if (limited(req, "ps", 120)) return send(res, 429, { error: "muitos pedidos" });
      const d = deps(env, o);
      const order = openOrder(u.searchParams.get("token"), d.treasury);
      let st = await payoutStatus({ chain: d.chain, treasury: d.treasury, order });
      // USDC chegou mas o Pix não saiu (a página fechou no meio): termina agora. A trava on-chain impede Pix duplo.
      if (st.status === "usdc_received") st = await finishPayout({ chain: d.chain, treasury: d.treasury, usdcMint: d.usdcMint, order, asaas: d.asaas, usdcSignature: st.usdcSignature });
      return send(res, 200, st);
    }
    send(res, 405, { error: "ação não permitida" });
  } catch (e) { fail(res, e); }
}

/** GET /api/pay?id= — página pública do cliente (link de pagamento): valor, loja, o que foi vendido e o QR Pix. */
export async function payHandler(req, res, env = process.env, o = {}) {
  try {
    if (limited(req, "pay", 60)) return send(res, 429, { error: "muitos pedidos" });
    const id = checkChargeId(new URL(req.url, "http://x").searchParams.get("id"));
    const d = { asaas: o.asaas ?? makeAsaas(env) };
    const p = await d.asaas.getPayment(id);
    const ref = decodeRef(p.externalReference);
    const { shop, note } = parseDescription(p.description);
    const paid = isPaid(p.status, { acceptCash: isSandbox(env) });
    const out = {
      chargeId: id, brlCents: ref.brlCents, asset: ref.asset, units: ref.units, expiresAt: ref.expiresAt,
      shop, note, status: paid ? "paid" : p.status === "PENDING" ? "pending" : "closed", sandbox: isSandbox(env),
    };
    if (out.status === "pending") {
      const qr = await d.asaas.getPixQr(id);
      out.pix = { payload: qr.payload, image: qr.encodedImage };
    }
    send(res, 200, out);
  } catch (e) { fail(res, e); }
}

/** GET /api/wallet?wallet= — saldo de USDC e SOL da carteira da loja, lido da Solana. */
export async function walletHandler(req, res, env = process.env, o = {}) {
  try {
    if (limited(req, "wallet", 30)) return send(res, 429, { error: "muitos pedidos" });
    const w = new URL(req.url, "http://x").searchParams.get("wallet");
    let owner;
    try { owner = new PublicKey(String(w)); } catch { return send(res, 400, { error: "carteira inválida" }); }
    const chain = o.chain ?? makeChain(env);
    const usdcMint = env.USDC_MINT;
    const [sol, usdc] = await Promise.all([
      chain.lamports(owner),
      usdcMint ? chain.tokenBalance(getAssociatedTokenAddressSync(new PublicKey(usdcMint), owner, true)) : "0",
    ]);
    send(res, 200, { wallet: owner.toBase58(), sol: String(sol), usdc: String(usdc) });
  } catch (e) { fail(res, e); }
}

/** GET /api/history — USDC e SOL em reais nos últimos 30 dias (CoinGecko), um ponto por dia. */
export async function historyHandler(_req, res, env = process.env, o = {}) {
  try {
    const h = await getHistory(env, o.fetchImpl ?? fetch);
    res.setHeader("cdn-cache-control", "public, s-maxage=1800, stale-while-revalidate=3600");
    send(res, 200, h);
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
