// Acesso à Solana usado pelo servidor. Em produção é um Connection normal; nos testes, o LiteSVM.
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import bs58 from "bs58";

export function rpcUrl(env = process.env) {
  return env.RPC_URL || "https://api.devnet.solana.com";
}

/** TREASURY_SECRET_KEY: lista JSON de 64 números (formato do solana-keygen) ou base58. */
export function loadTreasury(env = process.env) {
  const raw = (env.TREASURY_SECRET_KEY || "").trim();
  if (!raw) throw Object.assign(new Error("TREASURY_SECRET_KEY não configurada no servidor"), { code: "config" });
  const bytes = raw.startsWith("[") ? Uint8Array.from(JSON.parse(raw)) : bs58.decode(raw);
  return Keypair.fromSecretKey(bytes);
}

export function connectionChain(conn) {
  return {
    rentExempt: (n) => conn.getMinimumBalanceForRentExemption(n),
    latestBlockhash: () => conn.getLatestBlockhash("confirmed"),
    accountExists: async (pk) => (await conn.getAccountInfo(pk, "confirmed")) !== null,
    lamports: (pk) => conn.getBalance(pk, "confirmed"),
    async send(tx) {
      const raw = tx.serialize();
      const sig = await conn.sendRawTransaction(raw, { preflightCommitment: "confirmed", maxRetries: 3 });
      const bh = await conn.getLatestBlockhash("confirmed");
      const r = await conn.confirmTransaction({ signature: sig, ...bh }, "confirmed");
      if (r.value.err) throw Object.assign(new Error("transação falhou: " + JSON.stringify(r.value.err)), { logs: [] });
      return sig;
    },
    signaturesFor: (pk, limit = 20) => conn.getSignaturesForAddress(pk, { limit }, "confirmed"),
    /** Saldo de uma conta de token (unidades inteiras, como texto). Conta inexistente = "0". */
    async tokenBalance(ata) {
      const info = await conn.getAccountInfo(ata, "confirmed");
      if (!info || info.data.length < 72) return "0";
      return Buffer.from(info.data).readBigUInt64LE(64).toString();
    },
    /** Quem pagou a taxa (primeira assinatura) — usado para só aceitar vendas assinadas pelo caixa. */
    async feePayer(sig) {
      const t = await conn.getTransaction(sig, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
      const keys = t?.transaction?.message?.staticAccountKeys ?? t?.transaction?.message?.accountKeys;
      return keys?.[0] ? new PublicKey(keys[0]).toBase58() : null;
    },
  };
}

export function makeChain(env = process.env) {
  return connectionChain(new Connection(rpcUrl(env), "confirmed"));
}
