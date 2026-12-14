// Caixa da loja: a lista de vendas é lida da própria Solana (os recibos da Ponte), sem banco de dados.
import { PublicKey } from "@solana/web3.js";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { parseSaleMemo } from "./settle.mjs";

export async function listSales({ chain, treasury, usdcMint, wallet, limit = 25 }) {
  const owner = new PublicKey(wallet);
  const addrs = [owner];
  if (usdcMint) addrs.push(getAssociatedTokenAddressSync(new PublicKey(usdcMint), owner, true));
  const seen = new Map();
  for (const a of addrs) {
    for (const s of await chain.signaturesFor(a, limit)) {
      if (s.err || seen.has(s.signature)) continue;
      const sale = parseSaleMemo(s.memo);
      if (sale) seen.set(s.signature, { ...sale, signature: s.signature, time: s.blockTime ?? null });
    }
  }
  // Só vale venda paga pelo caixa da Ponte (qualquer um pode mandar um memo falso para a loja).
  const sales = [];
  const treasuryB58 = treasury.toBase58();
  for (const sale of [...seen.values()].sort((a, b) => (b.time ?? 0) - (a.time ?? 0)).slice(0, limit)) {
    if ((await chain.feePayer(sale.signature)) === treasuryB58) sales.push(sale);
  }
  const byCharge = new Map(sales.map((s) => [s.chargeId, s])); // uma venda por cobrança
  return [...byCharge.values()];
}
