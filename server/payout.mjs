// Caminho de volta: USDC → Pix. A pessoa manda USDC da própria carteira e a Ponte paga um Pix em reais.
//
// Também sem banco de dados:
// - o pedido (chave Pix, valor, cotação, validade) viaja cifrado num "token" que só o servidor abre;
// - a transação de USDC cria um recibo on-chain ("o" + ref): o mesmo pedido não é pago duas vezes;
// - antes de mandar o Pix, a Ponte cria uma trava on-chain ("l" + ref): o Pix sai uma vez só;
// - no fim, um memo na trava diz como terminou: Pix enviado ou USDC devolvido.
// A chave Pix nunca vai para a Solana. A taxa da rede é paga pelo caixa da Ponte (a pessoa não precisa de SOL).
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";
import { Message, PublicKey, SystemProgram, Transaction, TransactionInstruction } from "@solana/web3.js";
import { getAssociatedTokenAddressSync, createTransferCheckedInstruction } from "@solana/spl-token";
import bs58 from "bs58";
import { ASSETS } from "./quote.mjs";
import { MEMO_PROGRAM } from "./settle.mjs";

const PRICE_SCALE = 1_000_000n;
const USDC_DECIMALS = ASSETS.USDC.decimals;
const bad = (msg, status = 400) => Object.assign(new Error(msg), { status });

/**
 * Quanto a pessoa paga em USDC para quem recebe ganhar brlCents no Pix.
 * units = brl / preço × (1 + taxa), arredondado para cima (a Ponte nunca paga a mais do que recebe).
 */
export function computePayoutQuote({ brlCents, priceMicro, feeBps }) {
  if (!Number.isInteger(brlCents) || brlCents <= 0) throw new Error("valor inválido");
  if (!Number.isInteger(feeBps) || feeBps < 0 || feeBps >= 10_000) throw new Error("taxa inválida");
  const price = BigInt(priceMicro);
  const scale = 10n ** BigInt(USDC_DECIMALS) * PRICE_SCALE;
  const ceil = (n, d) => (n + d - 1n) / d;
  const units = ceil(BigInt(brlCents) * scale * BigInt(10_000 + feeBps), price * 100n * 10_000n);
  const marketUnits = ceil(BigInt(brlCents) * scale, price * 100n);
  const feeCents = Math.round((brlCents * feeBps) / 10_000);
  return { asset: "USDC", decimals: USDC_DECIMALS, brlCents, priceMicro: price, feeBps, units, marketUnits, feeCents };
}

// ---------------------------------------------------------------- chave Pix
const digits = (s) => s.replace(/\D/g, "");
export function cpfOk(d) {
  if (!/^\d{11}$/.test(d) || /^(\d)\1{10}$/.test(d)) return false;
  const dv = (n) => { let s = 0; for (let i = 0; i < n; i++) s += Number(d[i]) * (n + 1 - i); const r = (s * 10) % 11; return r === 10 ? 0 : r; };
  return dv(9) === Number(d[9]) && dv(10) === Number(d[10]);
}
export function cnpjOk(d) {
  if (!/^\d{14}$/.test(d) || /^(\d)\1{13}$/.test(d)) return false;
  const dv = (len) => {
    const w = len === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    let s = 0; for (let i = 0; i < len; i++) s += Number(d[i]) * w[i];
    const r = s % 11; return r < 2 ? 0 : 11 - r;
  };
  return dv(12) === Number(d[12]) && dv(13) === Number(d[13]);
}
/** Descobre o tipo da chave (CPF, CNPJ, EMAIL, PHONE ou EVP) e a deixa no formato que o Asaas pede. */
export function normalizePixKey(input) {
  const s = String(input ?? "").trim();
  const no = () => bad("chave Pix inválida: use CPF, CNPJ, e-mail, celular ou chave aleatória");
  if (!s || s.length > 77) throw no();
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s)) return { key: s.toLowerCase(), type: "EVP" };
  if (/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s)) return { key: s.toLowerCase(), type: "EMAIL" };
  const d = digits(s);
  const mobile = (n) => /^\d{2}9\d{8}$/.test(n); // DDD + 9 + 8 dígitos (chave Pix de celular)
  if (s.startsWith("+")) { if (d.startsWith("55") && mobile(d.slice(2))) return { key: "+" + d, type: "PHONE" }; throw no(); }
  if (/^\d{3}\.\d{3}\.\d{3}-\d{2}$/.test(s)) { if (cpfOk(d)) return { key: d, type: "CPF" }; throw no(); }
  if (!/[()]/.test(s) && cpfOk(d)) return { key: d, type: "CPF" };
  if (cnpjOk(d)) return { key: d, type: "CNPJ" };
  if (mobile(d)) return { key: "+55" + d, type: "PHONE" };
  throw no();
}

// ---------------------------------------------------------------- pedido cifrado
const REF_RE = /^[1-9A-HJ-NP-Za-km-z]{16,24}$/;
export const newRef = () => bs58.encode(randomBytes(16));
export function checkRef(ref) {
  if (!REF_RE.test(String(ref ?? ""))) throw bad("pedido inválido");
  return ref;
}
function orderKey(treasury) {
  return Buffer.from(hkdfSync("sha256", Buffer.from(treasury.secretKey), Buffer.from("ponte"), Buffer.from("payout-order-v1"), 32));
}
export function sealOrder(order, treasury) {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", orderKey(treasury), iv);
  const body = Buffer.concat([c.update(JSON.stringify({ ...order, units: String(order.units), priceMicro: String(order.priceMicro) }), "utf8"), c.final()]);
  return Buffer.concat([iv, body, c.getAuthTag()]).toString("base64url");
}
export function openOrder(token, treasury) {
  try {
    const b = Buffer.from(String(token ?? ""), "base64url");
    if (b.length < 40 || b.length > 2000) throw 0;
    const d = createDecipheriv("aes-256-gcm", orderKey(treasury), b.subarray(0, 12));
    d.setAuthTag(b.subarray(b.length - 16));
    const o = JSON.parse(Buffer.concat([d.update(b.subarray(12, b.length - 16)), d.final()]).toString("utf8"));
    checkRef(o.ref);
    new PublicKey(o.wallet);
    return { ...o, units: BigInt(o.units), priceMicro: BigInt(o.priceMicro) };
  } catch {
    throw bad("pedido inválido ou adulterado");
  }
}

// ---------------------------------------------------------------- endereços e memos on-chain
export const outSeed = (ref) => "o" + checkRef(ref);
export const lockSeed = (ref) => "l" + checkRef(ref);
export const payoutReceipt = (treasury, ref) => PublicKey.createWithSeed(treasury, outSeed(ref), SystemProgram.programId);
export const payoutLock = (treasury, ref) => PublicKey.createWithSeed(treasury, lockSeed(ref), SystemProgram.programId);

/** ponte:v1:out:<pedido>:<centavos>:USDC:<unidades> — o mesmo formato das vendas, no sentido contrário. */
export const outMemo = (ref, brlCents, units) => `ponte:v1:out:${ref}:${brlCents}:USDC:${units}`;
export function parseOutMemo(memo) {
  const m = /ponte:v1:out:([1-9A-HJ-NP-Za-km-z]{16,24}):(\d+):USDC:(\d+)/.exec(String(memo ?? ""));
  return m ? { ref: m[1], brlCents: Number(m[2]), asset: "USDC", units: BigInt(m[3]) } : null;
}
/** ponte:v1:outdone:<pedido>:pix:<id da transferência> | :refund:usdc */
export const doneMemo = (ref, how, id) => `ponte:v1:outdone:${ref}:${how}:${id}`;
export function parseDoneMemo(memo) {
  const m = /ponte:v1:outdone:([1-9A-HJ-NP-Za-km-z]{16,24}):(pix|refund):([A-Za-z0-9_-]{1,80})/.exec(String(memo ?? ""));
  return m ? { ref: m[1], how: m[2], id: m[3] } : null;
}
const memoIx = (text) => new TransactionInstruction({ programId: MEMO_PROGRAM, keys: [], data: Buffer.from(text, "utf8") });
const alreadyDone = (e) => /already in use|AccountAlreadyInUse|custom program error: 0x0\b/i.test(String(e?.message ?? e) + JSON.stringify(e?.logs ?? []));

/**
 * A transação que a pessoa assina: cria o recibo do pedido, move o USDC dela para o caixa e grava o memo.
 * Quem paga a taxa da rede é o caixa (assina depois, no servidor).
 */
export async function buildPayoutTx({ chain, treasuryPk, usdcMint, order, recentBlockhash }) {
  const mint = new PublicKey(usdcMint);
  const user = new PublicKey(order.wallet);
  const receipt = await payoutReceipt(treasuryPk, order.ref);
  const tx = new Transaction({ feePayer: treasuryPk, recentBlockhash });
  tx.add(SystemProgram.createAccountWithSeed({
    fromPubkey: treasuryPk, newAccountPubkey: receipt, basePubkey: treasuryPk, seed: outSeed(order.ref),
    lamports: await chain.rentExempt(0), space: 0, programId: SystemProgram.programId,
  }));
  tx.add(createTransferCheckedInstruction(
    getAssociatedTokenAddressSync(mint, user, true), mint, getAssociatedTokenAddressSync(mint, treasuryPk, true),
    user, order.units, USDC_DECIMALS,
  ));
  tx.add(memoIx(outMemo(order.ref, order.brlCents, order.units)));
  return { tx, receipt };
}

/** Passo 1: monta a transação com um blockhash novo para a pessoa assinar na hora. */
export async function preparePayout({ chain, treasury, usdcMint, order }) {
  if (Date.now() > order.expiresAt) throw bad("a cotação expirou; faça o pedido de novo", 410);
  if (order.wallet === treasury.publicKey.toBase58()) throw bad("carteira inválida");
  const receipt = await payoutReceipt(treasury.publicKey, order.ref);
  if (await chain.accountExists(receipt)) throw bad("este pedido já foi pago", 409);
  const ata = getAssociatedTokenAddressSync(new PublicKey(usdcMint), new PublicKey(order.wallet), true);
  if (BigInt(await chain.tokenBalance(ata)) < order.units) throw bad("saldo de USDC insuficiente na carteira");
  const { blockhash } = await chain.latestBlockhash();
  const { tx } = await buildPayoutTx({ chain, treasuryPk: treasury.publicKey, usdcMint, order, recentBlockhash: blockhash });
  return { message: tx.serializeMessage().toString("base64") };
}

/**
 * Passo 2: confere que a mensagem assinada é exatamente a do pedido, completa com a assinatura do caixa,
 * envia o USDC e então paga o Pix.
 */
export async function submitPayout({ chain, treasury, usdcMint, order, message, signature, asaas }) {
  let bytes, sig, msg;
  try {
    bytes = Buffer.from(String(message ?? ""), "base64");
    sig = Buffer.from(bs58.decode(String(signature ?? "")));
    msg = Message.from(bytes);
  } catch { throw bad("transação ou assinatura inválida"); }
  if (sig.length !== 64) throw bad("assinatura inválida");
  const { tx, receipt } = await buildPayoutTx({ chain, treasuryPk: treasury.publicKey, usdcMint, order, recentBlockhash: msg.recentBlockhash });
  if (!tx.serializeMessage().equals(bytes)) throw bad("a transação assinada não confere com o pedido");
  tx.addSignature(new PublicKey(order.wallet), sig);
  tx.partialSign(treasury);
  if (!tx.verifySignatures()) throw bad("assinatura inválida");
  if (Date.now() > order.expiresAt) throw bad("a cotação expirou; faça o pedido de novo", 410);
  let usdcSignature = null;
  try {
    usdcSignature = await chain.send(tx);
  } catch (e) {
    if (!(alreadyDone(e) || (await chain.accountExists(receipt)))) throw bad("o envio de USDC falhou: " + String(e?.message ?? e).slice(0, 160));
  }
  return finishPayout({ chain, treasury, usdcMint, order, asaas, usdcSignature });
}

async function sendTreasuryTx(chain, treasury, ...ixs) {
  const { blockhash } = await chain.latestBlockhash();
  const t = new Transaction({ feePayer: treasury.publicKey, recentBlockhash: blockhash }).add(...ixs);
  t.sign(treasury);
  return chain.send(t);
}

/**
 * Passo 3 (uma vez só): trava, paga o Pix pelo Asaas e grava como terminou.
 * Se o Asaas recusar de vez (chave inválida, sem saldo), devolve o USDC. Se a resposta não vier (rede),
 * fica "processando": melhor conferir à mão do que arriscar pagar duas vezes.
 */
export async function finishPayout({ chain, treasury, usdcMint, order, asaas, usdcSignature = null }) {
  const lock = await payoutLock(treasury.publicKey, order.ref);
  try {
    await sendTreasuryTx(chain, treasury, SystemProgram.createAccountWithSeed({
      fromPubkey: treasury.publicKey, newAccountPubkey: lock, basePubkey: treasury.publicKey, seed: lockSeed(order.ref),
      lamports: await chain.rentExempt(0), space: 0, programId: SystemProgram.programId,
    }));
  } catch (e) {
    if (alreadyDone(e) || (await chain.accountExists(lock))) return payoutStatus({ chain, treasury, order });
    throw e;
  }
  const mark = (how, id, ...extra) => sendTreasuryTx(chain, treasury, ...extra,
    SystemProgram.transfer({ fromPubkey: treasury.publicKey, toPubkey: lock, lamports: 0 }), memoIx(doneMemo(order.ref, how, id)));
  let transfer;
  try {
    transfer = await asaas.transferPix({
      value: order.brlCents / 100, operationType: "PIX", pixAddressKey: order.key, pixAddressKeyType: order.keyType,
      description: `Ponte ${order.ref}`, externalReference: `ponte-out-${order.ref}`,
    });
  } catch (e) {
    if (!(e?.status >= 400 && e?.status < 500)) {
      console.error("[payout] Pix sem resposta", order.ref, e?.message);
      return { ...summary(order), status: "processing", usdcSignature, error: "O Pix está sendo processado. Se não chegar, fale com a Ponte." };
    }
    const mint = new PublicKey(usdcMint), user = new PublicKey(order.wallet);
    const doneSignature = await mark("refund", "usdc", createTransferCheckedInstruction(
      getAssociatedTokenAddressSync(mint, treasury.publicKey, true), mint, getAssociatedTokenAddressSync(mint, user, true),
      treasury.publicKey, order.units, USDC_DECIMALS,
    ));
    return { ...summary(order), status: "refunded", usdcSignature, doneSignature, reason: e.message };
  }
  const id = String(transfer?.id ?? "sem-id").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 80) || "sem-id";
  let doneSignature = null;
  try { doneSignature = await mark("pix", id); } catch (e) { console.error("[payout] memo final", order.ref, e?.message); }
  return { ...summary(order), status: "paid", usdcSignature, doneSignature, transferId: id, transferStatus: transfer?.status ?? null };
}

function summary(order) {
  return { ref: order.ref, wallet: order.wallet, brlCents: order.brlCents, units: order.units.toString(), key: order.key, keyType: order.keyType, feeBps: order.feeBps, priceMicro: order.priceMicro.toString() };
}

/** Onde o pedido está, lido da Solana: esperando o USDC, USDC recebido, processando, Pix enviado ou devolvido. */
export async function payoutStatus({ chain, treasury, order }) {
  const base = summary(order);
  const receipt = await payoutReceipt(treasury.publicKey, order.ref);
  if (!(await chain.accountExists(receipt))) return { ...base, status: Date.now() > order.expiresAt ? "expired" : "awaiting_usdc" };
  const usdcSignature = (await chain.signaturesFor(receipt, 5)).find((s) => !s.err)?.signature ?? null;
  const lock = await payoutLock(treasury.publicKey, order.ref);
  if (!(await chain.accountExists(lock))) return { ...base, status: "usdc_received", usdcSignature };
  for (const s of await chain.signaturesFor(lock, 10)) {
    const d = !s.err && parseDoneMemo(s.memo);
    if (d && d.ref === order.ref) {
      return { ...base, status: d.how === "pix" ? "paid" : "refunded", usdcSignature, doneSignature: s.signature, transferId: d.how === "pix" ? d.id : null };
    }
  }
  return { ...base, status: "processing", usdcSignature };
}

/** Pagamentos feitos por uma carteira (lidos da Solana), com como cada um terminou. */
export async function listPayouts({ chain, treasury, wallet, limit = 10 }) {
  const seen = new Map();
  for (const s of await chain.signaturesFor(new PublicKey(wallet), 25)) {
    const p = !s.err && parseOutMemo(s.memo);
    if (p && !seen.has(p.ref)) seen.set(p.ref, { ...p, signature: s.signature, time: s.blockTime ?? null });
  }
  const out = [];
  const tb = treasury.toBase58();
  for (const p of [...seen.values()].sort((a, b) => (b.time ?? 0) - (a.time ?? 0)).slice(0, limit)) {
    if ((await chain.feePayer(p.signature)) !== tb) continue; // só pedidos da Ponte
    let status = "processing";
    const lock = await payoutLock(treasury, p.ref);
    if (!(await chain.accountExists(lock))) status = "usdc_received";
    else for (const s of await chain.signaturesFor(lock, 10)) {
      const d = !s.err && parseDoneMemo(s.memo);
      if (d && d.ref === p.ref) { status = d.how === "pix" ? "paid" : "refunded"; break; }
    }
    out.push({ ...p, status });
  }
  return out;
}
