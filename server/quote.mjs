// Cotação: quanto a loja recebe em USDC ou SOL por um valor em reais.
// O preço de mercado vem da CoinGecko; a Ponte desconta a taxa dela (feeBps) e mostra tudo às claras.

export const ASSETS = {
  USDC: { cg: "usd-coin", decimals: 6, label: "USDC" },
  SOL: { cg: "solana", decimals: 9, label: "SOL" },
};

const PRICE_SCALE = 1_000_000n; // preços em reais guardados como micro-reais (inteiros)

/** Converte um preço decimal (ex.: 5.4321) em micro-reais inteiros, sem erro de ponto flutuante. */
export function toMicro(price) {
  if (!Number.isFinite(price) || price <= 0) throw new Error("preço inválido");
  return BigInt(Math.round(price * 1e6));
}

/** "100,50" | "100.50" | 100.5 -> 10050 centavos (inteiro). */
export function parseBrlCents(v) {
  const s = String(v ?? "").trim().replace(/\s|R\$/g, "");
  if (!/^\d{1,7}([.,]\d{1,2})?$/.test(s)) throw new Error("valor em reais inválido");
  const [int, dec = ""] = s.split(/[.,]/);
  return Number(int) * 100 + Number((dec + "00").slice(0, 2));
}

export function formatBrl(cents) {
  return (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

export function formatUnits(units, decimals, max = 4) {
  const n = Number(units) / 10 ** decimals;
  return n.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: max });
}

/**
 * Quanto a loja recebe.
 * brlCents: valor cobrado; priceMicro: preço do ativo em micro-reais (mercado); feeBps: taxa da Ponte.
 * units = brl / preço × (1 − taxa), arredondado para baixo (a Ponte nunca paga a mais).
 */
export function computeQuote({ brlCents, asset, priceMicro, feeBps }) {
  const a = ASSETS[asset];
  if (!a) throw new Error("ativo não suportado");
  if (!Number.isInteger(brlCents) || brlCents <= 0) throw new Error("valor inválido");
  if (!Number.isInteger(feeBps) || feeBps < 0 || feeBps >= 10_000) throw new Error("taxa inválida");
  const price = BigInt(priceMicro);
  const num = BigInt(brlCents) * 10n ** BigInt(a.decimals) * PRICE_SCALE * BigInt(10_000 - feeBps);
  const den = price * 100n * 10_000n;
  const units = num / den;
  const marketUnits = (BigInt(brlCents) * 10n ** BigInt(a.decimals) * PRICE_SCALE) / (price * 100n);
  const feeCents = Math.round((brlCents * feeBps) / 10_000);
  return { asset, decimals: a.decimals, brlCents, priceMicro: price, feeBps, units, marketUnits, feeCents };
}

/** Busca na CoinGecko o preço de USDC e SOL em reais (e dólar), com variação de 24 h. */
export async function fetchMarket(env = process.env, fetchImpl = fetch) {
  const key = env.COINGECKO_API_KEY || "";
  const demo = (env.COINGECKO_PLAN || "").toLowerCase() === "demo";
  const base = key && !demo ? "https://pro-api.coingecko.com/api/v3" : "https://api.coingecko.com/api/v3";
  const headers = { accept: "application/json" };
  if (key) headers[demo ? "x-cg-demo-api-key" : "x-cg-pro-api-key"] = key;
  const ids = Object.values(ASSETS).map((a) => a.cg).join(",");
  const url = `${base}/simple/price?ids=${ids}&vs_currencies=brl,usd&include_24hr_change=true&include_last_updated_at=true`;
  const r = await fetchImpl(url, { headers, signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(`CoinGecko respondeu ${r.status}`);
  const j = await r.json();
  const out = {};
  for (const [sym, a] of Object.entries(ASSETS)) {
    const q = j[a.cg];
    if (!q?.brl) throw new Error(`CoinGecko sem preço de ${sym}`);
    out[sym] = { brl: q.brl, usd: q.usd, change24h: q.brl_24h_change ?? null, updatedAt: q.last_updated_at ?? null };
  }
  return out;
}

// Cache curto: várias telas pedindo a cotação ao mesmo tempo gastam uma chamada só.
let cache = null;
export async function getMarket(env = process.env, fetchImpl = fetch, ttlMs = 20_000) {
  if (cache && Date.now() - cache.t < ttlMs) return cache.v;
  try {
    const v = await fetchMarket(env, fetchImpl);
    cache = { t: Date.now(), v };
    return v;
  } catch (e) {
    if (cache && Date.now() - cache.t < 10 * 60_000) return cache.v; // falhou: usa a última boa (até 10 min)
    throw e;
  }
}
export function _resetMarketCache() { cache = null; }
