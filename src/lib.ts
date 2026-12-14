import { useSyncExternalStore } from "react";
import bs58 from "bs58";
import { ed25519 } from "@noble/curves/ed25519";

// ---------------------------------------------------------------- idioma (PT padrão, EN opcional)
type Lang = "pt" | "en";
const LANG_KEY = "ponte-lang";
const listeners = new Set<() => void>();
function readLang(): Lang {
  let q: string | null = null;
  try { q = new URLSearchParams(location.search).get("lang"); } catch { /* sem URL */ }
  if (q === "en" || q === "pt") {
    try { localStorage.setItem(LANG_KEY, q); } catch { /* sem armazenamento */ }
    return q; // link com ?lang= (ex.: o da inscrição) vale para as próximas visitas também
  }
  try { return localStorage.getItem(LANG_KEY) === "en" ? "en" : "pt"; } catch { return "pt"; }
}
let lang: Lang = readLang();
try { document.documentElement.lang = lang === "pt" ? "pt-BR" : "en"; } catch { /* fora do navegador */ }
export function setLang(l: Lang) {
  lang = l;
  try { localStorage.setItem(LANG_KEY, l); } catch { /* sem armazenamento */ }
  document.documentElement.lang = l === "pt" ? "pt-BR" : "en";
  listeners.forEach((f) => f());
}
export const useLang = () => useSyncExternalStore((f) => (listeners.add(f), () => listeners.delete(f)), () => lang);
export const tr = <T,>(pt: T, en: T): T => (lang === "pt" ? pt : en);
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
export interface Charge extends Quote { chargeId: string; expiresAt: number; wallet: string; shop: string; note: string; pix: { payload: string; image: string }; sandbox: boolean; market: MarketQ }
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
export const createCharge = (brlCents: number, asset: Asset, wallet: string, shop: string, note: string) =>
  api<Charge>("/api/charge", { method: "POST", body: JSON.stringify({ brl: (brlCents / 100).toFixed(2), asset, wallet, shop, note }) });
export const getStatus = (id: string) => api<Status>(`/api/charge?id=${encodeURIComponent(id)}`);
export const simulate = (id: string) => api<Status>("/api/simulate", { method: "POST", body: JSON.stringify({ id }) });
export const getCaixa = (wallet: string) => api<{ sales: Sale[]; payouts?: Payout[]; market: Market | null }>(`/api/caixa?wallet=${encodeURIComponent(wallet)}`);

// ---------------------------------------------------------------- caminho de volta: USDC → Pix
export type PixKeyType = "CPF" | "CNPJ" | "EMAIL" | "PHONE" | "EVP";
export type PayoutState = "awaiting_usdc" | "expired" | "usdc_received" | "processing" | "paid" | "refunded";
export interface PayoutQuote extends Quote { token: string; ref: string; expiresAt: number; key: string; keyType: PixKeyType; wallet: string; market: MarketQ; sandbox: boolean }
export interface PayoutStatus { ref: string; status: PayoutState; brlCents: number; units: string; key: string; keyType: PixKeyType; feeBps: number; priceMicro: string; usdcSignature?: string | null; doneSignature?: string | null; transferId?: string | null; reason?: string; error?: string }
export interface Payout { ref: string; brlCents: number; units: string; signature: string; time: number | null; status: PayoutState }
export const payoutQuote = (brlCents: number, key: string, wallet: string) =>
  api<PayoutQuote>("/api/payout?action=quote", { method: "POST", body: JSON.stringify({ brl: (brlCents / 100).toFixed(2), key, wallet }) });
export const payoutPrepare = (token: string) => api<{ message: string }>("/api/payout?action=prepare", { method: "POST", body: JSON.stringify({ token }) });
export const payoutSubmit = (token: string, message: string, signature: string) =>
  api<PayoutStatus>("/api/payout?action=submit", { method: "POST", body: JSON.stringify({ token, message, signature }) });
export const payoutStatus = (token: string) => api<PayoutStatus>(`/api/payout?token=${encodeURIComponent(token)}`);

/** Chaves fictícias do Banco Central que o sandbox do Asaas aceita (o Pix é simulado como concluído). */
export const TEST_PIX_KEYS = [
  { key: "cliente-a00001@pix.bcb.gov.br", name: "João Silva" },
  { key: "cliente-a00002@pix.bcb.gov.br", name: "João Silva Silva" },
];
/** Tipo da chave, só para mostrar na tela (o servidor confere de verdade). */
export function pixKeyKind(input: string): PixKeyType | null {
  const s = input.trim(), d = s.replace(/\D/g, "");
  if (!s) return null;
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s)) return "EVP";
  if (/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s)) return "EMAIL";
  if (s.startsWith("+")) return /^55\d{2}9\d{8}$/.test(d) ? "PHONE" : null;
  if (/[()]/.test(s)) return /^\d{2}9\d{8}$/.test(d) ? "PHONE" : null;
  if (d.length === 11) return "CPF";
  if (d.length === 14) return "CNPJ";
  return null;
}
export const keyLabel = (t: PixKeyType) => ({
  CPF: "CPF", CNPJ: "CNPJ", EMAIL: tr("E-mail", "Email"), PHONE: tr("Celular", "Mobile"), EVP: tr("Chave aleatória", "Random key"),
})[t];

const phantom = () => (window as any).phantom?.solana ?? (window as any).solana;
export const hasPhantom = () => Boolean(phantom()?.signTransaction);

/**
 * Assina a transação do pagamento (a mensagem que o servidor montou).
 * Carteira de teste deste navegador: assina aqui mesmo. Phantom: pede a assinatura na extensão.
 * A taxa da rede é do caixa da Ponte, então a carteira não precisa de SOL.
 */
export async function signPayment(shop: Shop, messageB64: string): Promise<string> {
  const bytes = Uint8Array.from(atob(messageB64), (c) => c.charCodeAt(0));
  if (shop.secret) return bs58.encode(ed25519.sign(bytes, bs58.decode(shop.secret)));
  const w = phantom();
  if (!w?.signTransaction) throw new Error(tr("Para pagar, a carteira precisa assinar: abra a Ponte num navegador com a Phantom.", "To pay, the wallet has to sign: open Ponte in a browser with Phantom."));
  await w.connect();
  if (w.publicKey?.toString() !== shop.wallet) throw new Error(tr("A Phantom conectada não é a carteira desta loja.", "The connected Phantom isn't this shop's wallet."));
  const { Message, Transaction } = await import("@solana/web3.js");
  const signed = await w.signTransaction(Transaction.populate(Message.from(bytes)));
  const sig = signed.signatures.find((x: any) => x.publicKey.toBase58() === shop.wallet)?.signature;
  if (!sig) throw new Error(tr("A Phantom não assinou.", "Phantom didn't sign."));
  return bs58.encode(sig);
}
export interface Balance { wallet: string; sol: string; usdc: string }
export const getWallet = (wallet: string) => api<Balance>(`/api/wallet?wallet=${encodeURIComponent(wallet)}`);
export type History = Record<Asset, [number, number][]>;
export const getHistory = () => api<History>("/api/history");
export interface PayInfo { chargeId: string; brlCents: number; asset: Asset; units: string; expiresAt: number; shop: string; note: string; status: "pending" | "paid" | "closed"; sandbox: boolean; pix?: { payload: string; image: string } }
export const getPay = (id: string) => api<PayInfo>(`/api/pay?id=${encodeURIComponent(id)}`);
/** Link de pagamento do cliente; abre no idioma em que a loja está usando a Ponte. */
export const payLink = (id: string) => `${location.origin}/?pagar=${encodeURIComponent(id)}${lang === "en" ? "&lang=en" : ""}`;

// ---------------------------------------------------------------- datas
export const dayKey = (d: Date) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
export function dayLabel(d: Date) {
  const today = new Date(), y = new Date(); y.setDate(today.getDate() - 1);
  if (dayKey(d) === dayKey(today)) return tr("Hoje", "Today");
  if (dayKey(d) === dayKey(y)) return tr("Ontem", "Yesterday");
  return cap(d.toLocaleDateString(loc(), { weekday: "long", day: "numeric", month: "long" }));
}
export const timeOf = (d: Date) => d.toLocaleTimeString(loc(), { hour: "2-digit", minute: "2-digit" });
export const dateTime = (d: Date) => d.toLocaleString(loc(), { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
export const weekday = (d: Date) => d.toLocaleDateString(loc(), { weekday: "short" }).replace(".", "");
export const longDate = (d: Date) => cap(d.toLocaleDateString(loc(), { weekday: "long", day: "numeric", month: "long" }));

/** Valor em reais (centavos) de uma quantidade de USDC/SOL pelo preço atual. */
export function brlNow(u: string | bigint, asset: Asset, m: Market | null | undefined) {
  if (!m) return null;
  return Math.round((Number(u) / 10 ** DECIMALS[asset]) * m[asset].brl * 100);
}

// ---------------------------------------------------------------- cobrança aberta (sobrevive a recarregar a página)
const OPEN_KEY = "ponte-cobranca-aberta";
export function loadOpenCharge(): Charge | null {
  try {
    const c = JSON.parse(localStorage.getItem(OPEN_KEY) || "null");
    return c?.chargeId && Date.now() - c.expiresAt < 6 * 3600_000 ? c : null;
  } catch { return null; }
}
export function saveOpenCharge(c: Charge | null) {
  try { c ? localStorage.setItem(OPEN_KEY, JSON.stringify(c)) : localStorage.removeItem(OPEN_KEY); } catch { /* sem armazenamento */ }
}

/** Planilha CSV das vendas (abre no Excel/Sheets em português). */
export function salesCsv(sales: Sale[]) {
  const rows = [["data", "hora", "valor_reais", "recebido", "moeda", "cobranca_pix", "transacao_solana"]];
  for (const s of sales) {
    const d = s.time ? new Date(s.time * 1000) : null;
    rows.push([
      d ? d.toLocaleDateString("pt-BR") : "", d ? d.toLocaleTimeString("pt-BR") : "",
      (s.brlCents / 100).toFixed(2).replace(".", ","), (Number(s.units) / 10 ** DECIMALS[s.asset]).toString().replace(".", ","),
      s.asset, s.chargeId, s.signature,
    ]);
  }
  return "\ufeff" + rows.map((r) => r.map((c) => (/[;"\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(";")).join("\n");
}

export const explorerTx = (sig: string) => `https://explorer.solana.com/tx/${sig}?cluster=devnet`;
export const explorerAddr = (a: string) => `https://explorer.solana.com/address/${a}?cluster=devnet`;
export const short = (a: string) => a.slice(0, 4) + "…" + a.slice(-4);

// ---------------------------------------------------------------- loja (salva só neste aparelho)
export interface Shop { wallet: string; name: string; asset: Asset; demo?: boolean; secret?: string }
/**
 * Carteira de teste deste navegador (só devnet): a chave fica guardada aqui, para a loja testar
 * os dois sentidos sem instalar nada (receber pelo Pix e pagar um Pix com USDC).
 */
export function demoWallet() {
  const seed = crypto.getRandomValues(new Uint8Array(32));
  return { wallet: bs58.encode(ed25519.getPublicKey(seed)), secret: bs58.encode(seed) };
}
export const SOURCE_NOTE = () => tr("Cotação: CoinGecko API", "Rates: CoinGecko API");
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
