// Adaptador de teste: a mesma interface do servidor (chain.mjs), rodando no LiteSVM.
import { LiteSVM as KitSVM, FailedTransactionMetadata } from "litesvm";
import { address, lamports, getTransactionDecoder } from "@solana/kit";
import { PublicKey } from "@solana/web3.js";

// O LiteSVM 1.x fala @solana/kit; aqui ele recebe PublicKey e Transaction do web3.js.
const decoder = getTransactionDecoder();
const addr = (pk) => address(new PublicKey(pk).toBase58());
class LiteSVM {
  inner = new KitSVM();
  airdrop(pk, amount) { this.inner.airdrop(addr(pk), lamports(amount)); }
  minimumBalanceForRentExemption(n) { return this.inner.minimumBalanceForRentExemption(n); }
  latestBlockhash() { return this.inner.latestBlockhash(); }
  expireBlockhash() { this.inner.expireBlockhash(); }
  getAccount(pk) {
    const a = this.inner.getAccount(addr(pk));
    return a.exists ? { data: a.data, owner: new PublicKey(a.programAddress), lamports: BigInt(a.lamports) } : null;
  }
  sendTransaction(tx) {
    return this.inner.sendTransaction(decoder.decode(tx.serialize({ requireAllSignatures: true, verifySignatures: false })));
  }
}
import bs58 from "bs58";
import { MEMO_PROGRAM } from "../server/settle.mjs";

export function svmChain() {
  const svm = new LiteSVM();
  const history = []; // {signature, keys:Set<string>, memo, feePayer}
  const chain = {
    svm,
    history,
    rentExempt: async (n) => Number(svm.minimumBalanceForRentExemption(BigInt(n))),
    latestBlockhash: async () => ({ blockhash: svm.latestBlockhash(), lastValidBlockHeight: 0 }),
    accountExists: async (pk) => Boolean(svm.getAccount(pk)) && (svm.getAccount(pk).lamports ?? 0n) > 0n,
    lamports: async (pk) => Number(svm.getAccount(pk)?.lamports ?? 0n),
    async send(tx) {
      const r = svm.sendTransaction(tx);
      if (r instanceof FailedTransactionMetadata) {
        const logs = r.meta().logs();
        throw Object.assign(new Error("transação falhou: " + String(r.err()) + " " + logs.join(" | ")), { logs });
      }
      const signature = bs58.encode(tx.signature);
      const memoIx = tx.instructions.find((i) => i.programId.equals(MEMO_PROGRAM));
      const keys = new Set(tx.instructions.flatMap((i) => i.keys.map((k) => k.pubkey.toBase58())));
      history.push({ signature, keys, memo: memoIx ? `[${memoIx.data.length}] ${memoIx.data.toString("utf8")}` : null, feePayer: tx.feePayer.toBase58(), time: Math.floor(Date.now() / 1000) });
      svm.expireBlockhash();
      return signature;
    },
    async signaturesFor(pk, limit = 20) {
      const k = new PublicKey(pk).toBase58();
      return history.filter((h) => h.keys.has(k)).reverse().slice(0, limit).map((h) => ({ signature: h.signature, memo: h.memo, err: null, blockTime: h.time }));
    },
    async feePayer(sig) { return history.find((h) => h.signature === sig)?.feePayer ?? null; },
    async tokenBalance(ata) {
      const a = svm.getAccount(ata);
      return a && a.data.length >= 72 ? Buffer.from(a.data).readBigUInt64LE(64).toString() : "0";
    },
  };
  return chain;
}
