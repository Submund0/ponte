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
  async createPixCharge({ valueCents, externalReference, description }) {
    const id = "pay_0_demo" + String(++n).padStart(6, "0");
    pays.set(id, { id, value: valueCents / 100, status: "PENDING", externalReference, description });
    return { id };
  },
  async createPix(args) { const payment = await this.createPixCharge(args); return { payment, qr: await this.getPixQr(payment.id) }; },
  async getPixQr() { return { payload: PAYLOAD, encodedImage: QR }; },
  async getPayment(id) { const p = pays.get(id); if (!p) throw Object.assign(new Error("cobrança não encontrada"), { status: 404 }); return { ...p }; },
  async sandboxConfirm(id) { pays.get(id).status = "RECEIVED_IN_CASH"; return {}; },
  // Pix de saída (caminho de volta): no demo, toda transferência dá certo na hora.
  async transferPix(body) { return { id: "tra_demo" + Math.random().toString(36).slice(2, 10), status: "DONE", value: body.value }; },
};
// Cotação e histórico fixos (formato da CoinGecko): o dólar sobe devagar contra o real; o SOL oscila.
const DAY = 86_400_000;
const series = (base, f) => ({ prices: Array.from({ length: 31 }, (_, i) => [Date.now() - (30 - i) * DAY, base * f(i)]) });
const fetchImpl = async (url) => {
  if (url.includes("/market_chart")) {
    return new Response(JSON.stringify(url.includes("usd-coin")
      ? series(5.31, (i) => 1 + i * 0.00075 + Math.sin(i / 3) * 0.002)
      : series(800, (i) => 1 + Math.sin(i / 4) * 0.06 + i * 0.002)));
  }
  return new Response(JSON.stringify({ "usd-coin": { brl: 5.43, usd: 1, brl_24h_change: 0.08 }, solana: { brl: 812.4, usd: 149.6, brl_24h_change: -3.4 } }));
};
const env = { ASAAS_API_KEY: "demo", USDC_MINT: mint.publicKey.toBase58(), FEE_BPS: "100", ASAAS_ENV: "sandbox", ASAAS_WEBHOOK_TOKEN: "x".repeat(40) };
const o = { asaas, chain, treasury, fetchImpl };
// Vendas de exemplo nos últimos dias para a carteira DEMO_WALLET (só para ver as telas cheias).
if (process.env.DEMO_WALLET) {
  const { encodeRef } = await import("../server/ref.mjs");
  const { settle } = await import("../server/settle.mjs");
  const plan = [[6, 4500], [5, 12000], [5, 3800], [4, 8900], [3, 2500], [2, 15600], [2, 6200], [1, 9900], [0, 7400], [0, 3200]];
  for (const [ago, cents] of plan) {
    const id = "pay_0_seed" + Math.random().toString(36).slice(2, 10);
    const asset = cents === 15600 ? "SOL" : "USDC";
    const price = asset === "SOL" ? 812.4 : 5.43;
    const units = BigInt(Math.floor((cents / 100 / price) * 0.99 * (asset === "SOL" ? 1e9 : 1e6)));
    pays.set(id, { id, value: cents / 100, status: "RECEIVED", externalReference: encodeRef({ wallet: process.env.DEMO_WALLET, asset, brlCents: cents, units, priceMicro: BigInt(Math.round(price * 1e6)), feeBps: 100, expiresAt: Date.now() }) });
    const r = await settle({ chargeId: id, asaas, chain, treasury, usdcMint: mint.publicKey.toBase58() });
    const h = chain.history.find((x) => x.signature === r.signature);
    if (h) h.time = Math.floor((Date.now() - ago * 86_400_000 - Math.random() * 3 * 3600_000) / 1000);
  }
  console.log("vendas de exemplo criadas para", process.env.DEMO_WALLET);
}

const routes = {
  "/api/quote": h.quoteHandler, "/api/charge": h.chargeHandler, "/api/simulate": h.simulateHandler, "/api/caixa": h.caixaHandler,
  "/api/health": h.healthHandler, "/api/pay": h.payHandler, "/api/wallet": h.walletHandler, "/api/history": h.historyHandler,
  "/api/payout": h.payoutHandler,
};
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".webmanifest": "application/manifest+json", ".woff2": "font/woff2", ".woff": "font/woff", ".svg": "image/svg+xml", ".webp": "image/webp" };

http.createServer(async (req, res) => {
  const path = req.url.split("?")[0];
  if (routes[path]) return routes[path](req, res, env, o);
  try {
    const f = join("dist", path === "/" || path.replace(/\/+$/, "") === "/site" ? "index.html" : path);
    res.setHeader("content-type", types[extname(f)] || "application/octet-stream");
    res.end(await readFile(f));
  } catch { res.statusCode = 404; res.end("não encontrado"); }
}).listen(Number(process.env.PORT || 5174), () => console.log(`Ponte (demo offline) em http://localhost:${process.env.PORT || 5174}`));
