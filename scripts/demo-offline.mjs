// Modo de demonstração 100% offline: serve o app (dist/) com o Asaas e a Solana simulados (LiteSVM)
// e cotação fixa. Serve para testar as telas sem chave nenhuma.  Uso: npm run build && node scripts/demo-offline.mjs
import http from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join } from "node:path";
import { Keypair, SystemProgram, Transaction, LAMPORTS_PER_SOL } from "@solana/web3.js";
import {
  MINT_SIZE, TOKEN_PROGRAM_ID, createInitializeMint2Instruction, getAssociatedTokenAddressSync,
  createAssociatedTokenAccountIdempotentInstruction, createMintToInstruction,
} from "@solana/spl-token";
import * as h from "../server/handlers.mjs";
import { svmChain } from "../test/svm-chain.mjs";

const chain = svmChain();
const treasury = Keypair.generate();
chain.svm.airdrop(treasury.publicKey, 1000n * BigInt(LAMPORTS_PER_SOL));
const mint = Keypair.generate();
const tx = new Transaction({ feePayer: treasury.publicKey, recentBlockhash: chain.svm.latestBlockhash() }).add(
  SystemProgram.createAccount({ fromPubkey: treasury.publicKey, newAccountPubkey: mint.publicKey, lamports: Number(chain.svm.minimumBalanceForRentExemption(BigInt(MINT_SIZE))), space: MINT_SIZE, programId: TOKEN_PROGRAM_ID }),
  createInitializeMint2Instruction(mint.publicKey, 6, treasury.publicKey, null),
  createAssociatedTokenAccountIdempotentInstruction(treasury.publicKey, getAssociatedTokenAddressSync(mint.publicKey, treasury.publicKey), treasury.publicKey, mint.publicKey),
  createMintToInstruction(mint.publicKey, getAssociatedTokenAddressSync(mint.publicKey, treasury.publicKey), treasury.publicKey, 10n ** 12n),
);
tx.sign(treasury, mint);
await chain.send(tx);

import QRCode from "qrcode";
const PAYLOAD = "00020101021226850014br.gov.bcb.pix2563pix-demo.ponte/qr/v2/DEMO5204000053039865802BR5905PONTE6009SAO PAULO62070503***6304ABCD";
const QR = (await QRCode.toDataURL(PAYLOAD, { margin: 1, width: 480 })).split(",")[1];
const pays = new Map();
let n = 0;
const asaas = {
  async createPixCharge({ valueCents, externalReference }) {
    const id = "pay_demo" + String(++n).padStart(6, "0");
    pays.set(id, { id, value: valueCents / 100, status: "PENDING", externalReference });
    return { id };
  },
  async getPixQr() { return { payload: PAYLOAD, encodedImage: QR }; },
  async getPayment(id) { const p = pays.get(id); if (!p) throw Object.assign(new Error("cobrança não encontrada"), { status: 404 }); return { ...p }; },
  async sandboxConfirm(id) { pays.get(id).status = "RECEIVED"; return {}; },
};
const fetchImpl = async () => new Response(JSON.stringify({ "usd-coin": { brl: 5.43, usd: 1, brl_24h_change: 0.08 }, solana: { brl: 812.4, usd: 149.6, brl_24h_change: -3.4 } }));
const env = { ASAAS_API_KEY: "demo", USDC_MINT: mint.publicKey.toBase58(), FEE_BPS: "100", ASAAS_ENV: "sandbox", ASAAS_WEBHOOK_TOKEN: "x".repeat(40) };
const o = { asaas, chain, treasury, fetchImpl };
const routes = { "/api/quote": h.quoteHandler, "/api/charge": h.chargeHandler, "/api/simulate": h.simulateHandler, "/api/caixa": h.caixaHandler, "/api/health": h.healthHandler };
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".webmanifest": "application/manifest+json" };

http.createServer(async (req, res) => {
  const path = req.url.split("?")[0];
  if (routes[path]) return routes[path](req, res, env, o);
  try {
    const f = join("dist", path === "/" ? "index.html" : path);
    res.setHeader("content-type", types[extname(f)] || "application/octet-stream");
    res.end(await readFile(f));
  } catch { res.statusCode = 404; res.end("não encontrado"); }
}).listen(Number(process.env.PORT || 5174), () => console.log(`Ponte (demo offline) em http://localhost:${process.env.PORT || 5174}`));
