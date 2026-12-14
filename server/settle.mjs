// Liquidação: quando o Pix cai no Asaas, o caixa da Ponte envia USDC ou SOL para a carteira da loja.
//
// Sem banco de dados e sem pagar duas vezes: cada cobrança tem um "recibo" on-chain, uma conta de
// endereço fixo derivada do caixa + id da cobrança (createAccountWithSeed). A mesma transação cria o
// recibo e paga a loja; se o recibo já existe, a rede recusa a transação inteira. Então, mesmo com o
// webhook e a tela da loja chamando ao mesmo tempo, a loja recebe exatamente uma vez.
import { createHash } from "node:crypto";
import { PublicKey, SystemProgram, Transaction, TransactionInstruction } from "@solana/web3.js";
import {
  getAssociatedTokenAddressSync,
  createAssociatedTokenAccountIdempotentInstruction,
  createTransferCheckedInstruction,
} from "@solana/spl-token";
import { isPaid } from "./asaas.mjs";
import { decodeRef } from "./ref.mjs";
import { ASSETS } from "./quote.mjs";

export const MEMO_PROGRAM = new PublicKey("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");
// Ids do Asaas: "pay_080225913252" (produção) ou "pay_0_mdni4xnt39yne1" (sandbox).
const ID_RE = /^pay_[A-Za-z0-9_]{4,60}$/;

export function checkChargeId(id) {
  if (!ID_RE.test(String(id ?? ""))) throw Object.assign(new Error("id de cobrança inválido"), { status: 400 });
  return id;
}

/** Semente do recibo: o próprio id (até 32 bytes, o limite da Solana) ou um resumo dele, se for maior. */
export function receiptSeed(chargeId) {
  checkChargeId(chargeId);
  return chargeId.length <= 32 ? chargeId : createHash("sha256").update(chargeId).digest("hex").slice(0, 32);
}

/** Endereço do recibo on-chain de uma cobrança (determinístico). */
export function receiptAddress(treasury, chargeId) {
  return PublicKey.createWithSeed(treasury, receiptSeed(chargeId), SystemProgram.programId);
}

/** Memo legível por máquina: ponte:v1:<cobrança>:<centavos>:<ativo>:<unidades> */
export function saleMemo(chargeId, brlCents, asset, units) {
  return `ponte:v1:${chargeId}:${brlCents}:${asset}:${units}`;
}
export function parseSaleMemo(memo) {
  const m = /ponte:v1:(pay_[A-Za-z0-9_]+):(\d+):(USDC|SOL):(\d+)/.exec(String(memo ?? ""));
  if (!m) return null;
  return { chargeId: m[1], brlCents: Number(m[2]), asset: m[3], units: BigInt(m[4]) };
}

/** Monta a transação de liquidação (assinada só pelo caixa). */
export async function buildSettleTx({ chain, treasury, usdcMint, chargeId, ref, recentBlockhash }) {
  const receipt = await receiptAddress(treasury.publicKey, chargeId);
  const wallet = new PublicKey(ref.wallet);
  const rent = await chain.rentExempt(0);
  const tx = new Transaction({ feePayer: treasury.publicKey, recentBlockhash });
  tx.add(
    SystemProgram.createAccountWithSeed({
      fromPubkey: treasury.publicKey,
      newAccountPubkey: receipt,
      basePubkey: treasury.publicKey,
      seed: receiptSeed(chargeId),
      lamports: rent,
      space: 0,
      programId: SystemProgram.programId,
    }),
  );
  if (ref.asset === "SOL") {
    tx.add(SystemProgram.transfer({ fromPubkey: treasury.publicKey, toPubkey: wallet, lamports: ref.units }));
  } else {
    const mint = new PublicKey(usdcMint);
    const from = getAssociatedTokenAddressSync(mint, treasury.publicKey, true);
    const to = getAssociatedTokenAddressSync(mint, wallet, true);
    tx.add(createAssociatedTokenAccountIdempotentInstruction(treasury.publicKey, to, wallet, mint));
    tx.add(createTransferCheckedInstruction(from, mint, to, treasury.publicKey, ref.units, ASSETS.USDC.decimals));
  }
  tx.add(new TransactionInstruction({
    programId: MEMO_PROGRAM,
    keys: [],
    data: Buffer.from(saleMemo(chargeId, ref.brlCents, ref.asset, ref.units), "utf8"),
  }));
  tx.sign(treasury);
  return { tx, receipt };
}

const alreadyDone = (e) => /already in use|AccountAlreadyInUse|custom program error: 0x0\b/i.test(String(e?.message ?? e) + JSON.stringify(e?.logs ?? []));

/**
 * Confere no Asaas se a cobrança foi paga e, se foi, paga a loja (uma vez só).
 * Nunca confia no corpo do webhook: sempre pergunta ao Asaas com a chave do servidor.
 */
export async function settle({ chargeId, asaas, chain, treasury, usdcMint, acceptCash = false }) {
  checkChargeId(chargeId);
  const p = await asaas.getPayment(chargeId);
  const ref = decodeRef(p.externalReference);
  const base = { chargeId, asset: ref.asset, brlCents: ref.brlCents, units: ref.units.toString(), wallet: ref.wallet };
  if (Math.round(Number(p.value) * 100) !== ref.brlCents) throw new Error("valor da cobrança não confere com a cotação");
  if (!isPaid(p.status, { acceptCash })) return { ...base, status: "pending", asaasStatus: p.status };

  const receipt = await receiptAddress(treasury.publicKey, chargeId);
  const existing = async () => {
    const sigs = await chain.signaturesFor(receipt, 5);
    const ok = sigs.find((s) => !s.err);
    return { ...base, status: "settled", signature: ok?.signature ?? null, receipt: receipt.toBase58() };
  };
  if (await chain.accountExists(receipt)) return existing();

  if (ref.asset === "SOL") {
    const bal = await chain.lamports(treasury.publicKey);
    if (BigInt(bal) < ref.units + 10_000_000n) return { ...base, status: "error", error: "caixa da Ponte sem SOL suficiente" };
  }
  try {
    const { blockhash } = await chain.latestBlockhash();
    const { tx } = await buildSettleTx({ chain, treasury, usdcMint, chargeId, ref, recentBlockhash: blockhash });
    const signature = await chain.send(tx);
    return { ...base, status: "settled", signature, receipt: receipt.toBase58() };
  } catch (e) {
    if (alreadyDone(e) || (await chain.accountExists(receipt))) return existing();
    throw e;
  }
}
