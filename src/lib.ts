import { useSyncExternalStore } from "react";

// ---------------------------------------------------------------- idioma (PT padrão, EN opcional)
type Lang = "pt" | "en";
const LANG_KEY = "ponte-lang";
const listeners = new Set<() => void>();
function readLang(): Lang {
  try {
    const q = new URLSearchParams(location.search).get("lang");
    if (q === "en" || q === "pt") return q;
    return localStorage.getItem(LANG_KEY) === "en" ? "en" : "pt";
  } catch { return "pt"; }
}
let lang: Lang = readLang();
export function setLang(l: Lang) {
  lang = l;
  try { localStorage.setItem(LANG_KEY, l); } catch { /* sem armazenamento */ }
  document.documentElement.lang = l === "pt" ? "pt-BR" : "en";
  listeners.forEach((f) => f());
}
export const useLang = () => useSyncExternalStore((f) => (listeners.add(f), () => listeners.delete(f)), () => lang);
export const tr = (pt: string, en: string) => (lang === "pt" ? pt : en);
const loc = () => (lang === "pt" ? "pt-BR" : "en-US");

// ---------------------------------------------------------------- formatos
export const brl = (cents: number) => (cents / 100).toLocaleString(loc(), { style: "currency", currency: "BRL" });
export const brlPrice = (v: number) => v.toLocaleString(loc(), { style: "currency", currency: "BRL", minimumFractionDigits: 2, maximumFractionDigits: v < 10 ? 4 : 2 });
export const DECIMALS: Record<Asset, number> = { USDC: 6, SOL: 9 };
export function units(u: string | bigint, asset: Asset) {
  const n = Number(u) / 10 ** DECIMALS[asset];
  return n.toLocaleString(loc(), { minimumFractionDigits: 2, maximumFractionDigits: asset === "SOL" ? 4 : 2 });
}
export const pct = (v: number) => (v > 0 ? "+" : "") + v.toLocaleString(loc(), { maximumFractionDigits: 1 }) + "%";

/** "1234" digitado no teclado -> centavos (o teclado digita da direita para a esquerda, como maquininha). */
export const digitsToCents = (d: string) => Number(d || "0");

// ---------------------------------------------------------------- API
export type Asset = "USDC" | "SOL";
export interface MarketQ { brl: number; usd: number; change24h: number | null; updatedAt: number | null }
export type Market = Record<Asset, MarketQ>;
export interface Quote { asset: Asset; brlCents: number; units: string; marketUnits: string; feeBps: number; feeCents: number; priceMicro: string }
export interface Charge extends Quote { chargeId: string; expiresAt: number; wallet: string; pix: { payload: string; image: string }; sandbox: boolean; market: MarketQ }
export interface Status { status: "pending" | "settled" | "error"; asaasStatus?: string; signature?: string | null; error?: string; units: string; asset: Asset; brlCents: number }
export interface Sale { chargeId: string; brlCents: number; asset: Asset; units: string; signature: string; time: number | null }

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const r = await fetch(path, { ...init, headers: { "content-type": "application/json", ...(init?.headers ?? {}) } });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `erro ${r.status}`);
  return j as T;
}
export const getQuote = (brlCents: number, asset: Asset) =>
  api<{ market: Market; feeBps: number; quote?: Quote }>(`/api/quote?asset=${asset}${brlCents ? `&brl=${(brlCents / 100).toFixed(2)}` : ""}`);
export const createCharge = (brlCents: number, asset: Asset, wallet: string) =>
  api<Charge>("/api/charge", { method: "POST", body: JSON.stringify({ brl: (brlCents / 100).toFixed(2), asset, wallet }) });
export const getStatus = (id: string) => api<Status>(`/api/charge?id=${encodeURIComponent(id)}`);
export const simulate = (id: string) => api<Status>("/api/simulate", { method: "POST", body: JSON.stringify({ id }) });
export const getCaixa = (wallet: string) => api<{ sales: Sale[]; market: Market | null }>(`/api/caixa?wallet=${encodeURIComponent(wallet)}`);

export const explorerTx = (sig: string) => `https://explorer.solana.com/tx/${sig}?cluster=devnet`;
export const explorerAddr = (a: string) => `https://explorer.solana.com/address/${a}?cluster=devnet`;
export const short = (a: string) => a.slice(0, 4) + "…" + a.slice(-4);

// ---------------------------------------------------------------- loja (salva só neste aparelho)
export interface Shop { wallet: string; name: string; asset: Asset }
const SHOP_KEY = "ponte-loja";
export function loadShop(): Shop | null {
  try { const s = JSON.parse(localStorage.getItem(SHOP_KEY) || "null"); return s?.wallet ? s : null; } catch { return null; }
}
export function saveShop(s: Shop | null) {
  try { s ? localStorage.setItem(SHOP_KEY, JSON.stringify(s)) : localStorage.removeItem(SHOP_KEY); } catch { /* sem armazenamento */ }
}
export function isSolanaAddress(a: string) { return /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(a.trim()); }

/** Conecta a Phantom (se instalada) só para ler o endereço. A Ponte nunca pede assinatura. */
export async function phantomAddress(): Promise<string | null> {
  const w = (window as any).phantom?.solana ?? (window as any).solana;
  if (!w?.connect) return null;
  const r = await w.connect();
  return r?.publicKey?.toString?.() ?? null;
}
