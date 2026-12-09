// Os dados de cada cobrança ficam guardados no próprio Asaas (campo externalReference),
// então a Ponte não precisa de banco de dados: a cobrança carrega a cotação travada.
import { PublicKey } from "@solana/web3.js";
import { ASSETS } from "./quote.mjs";

const V = "p1";

export function encodeRef({ wallet, asset, brlCents, units, priceMicro, feeBps, expiresAt }) {
  new PublicKey(wallet); // valida
  if (!ASSETS[asset]) throw new Error("ativo não suportado");
  return [V, wallet, asset, brlCents, String(units), String(priceMicro), feeBps, expiresAt].join("|");
}

export function decodeRef(s) {
  const p = String(s ?? "").split("|");
  if (p.length !== 8 || p[0] !== V) throw new Error("cobrança não é da Ponte");
  const [, wallet, asset, brlCents, units, priceMicro, feeBps, expiresAt] = p;
  new PublicKey(wallet);
  if (!ASSETS[asset]) throw new Error("ativo não suportado");
  const out = {
    wallet, asset,
    brlCents: Number(brlCents), units: BigInt(units), priceMicro: BigInt(priceMicro),
    feeBps: Number(feeBps), expiresAt: Number(expiresAt),
  };
  if (!Number.isInteger(out.brlCents) || out.brlCents <= 0 || out.units <= 0n) throw new Error("cobrança inválida");
  return out;
}
