// Testes da Ponte: cotação, referência da cobrança, liquidação (uma vez só) e as rotas da API.
// Rode com:  npm test
import assert from "node:assert/strict";
import { Keypair, PublicKey, SystemProgram, Transaction, LAMPORTS_PER_SOL } from "@solana/web3.js";
import {
  MINT_SIZE, TOKEN_PROGRAM_ID, createInitializeMint2Instruction, getAssociatedTokenAddressSync,
  createAssociatedTokenAccountIdempotentInstruction, createMintToInstruction,
} from "@solana/spl-token";
import { computeQuote, parseBrlCents, toMicro, fetchMarket, _resetMarketCache } from "../server/quote.mjs";
import { encodeRef, decodeRef } from "../server/ref.mjs";
import { cpfFrom9 } from "../server/asaas.mjs";
import { settle, receiptAddress, parseSaleMemo, saleMemo } from "../server/settle.mjs";
import { listSales } from "../server/caixa.mjs";
import { chargeHandler, simulateHandler, webhookHandler, quoteHandler, caixaHandler } from "../server/handlers.mjs";
import { svmChain } from "./svm-chain.mjs";

let passed = 0;
async function t(name, fn) {
  try { await fn(); passed++; console.log("  ok  " + name); }
  catch (e) { console.error("  FALHOU  " + name + "\n" + (e.stack || e)); process.exitCode = 1; }
}

console.log("Cotação");
await t("R$ 100 a R$ 5,50 por USDC, taxa 1%: 18 USDC", () => {
  const q = computeQuote({ brlCents: 10000, asset: "USDC", priceMicro: toMicro(5.5), feeBps: 100 });
  assert.equal(q.units, 18_000_000n);
  assert.equal(q.marketUnits, 18_181_818n);
  assert.equal(q.feeCents, 100);
});
await t("arredonda para baixo: R$ 10 a R$ 5,4321, taxa 1% = 1,822499 USDC", () => {
  assert.equal(computeQuote({ brlCents: 1000, asset: "USDC", priceMicro: toMicro(5.4321), feeBps: 100 }).units, 1_822_499n);
});
await t("R$ 100 a R$ 800 por SOL, sem taxa: 0,125 SOL", () => {
  assert.equal(computeQuote({ brlCents: 10000, asset: "SOL", priceMicro: toMicro(800), feeBps: 0 }).units, 125_000_000n);
});
await t("valores em reais: '100', '100,5', 'R$ 12.34'", () => {
  assert.equal(parseBrlCents("100"), 10000);
  assert.equal(parseBrlCents("100,5"), 10050);
  assert.equal(parseBrlCents("R$ 12.34"), 1234);
  assert.throws(() => parseBrlCents("12,345"));
  assert.throws(() => parseBrlCents("-1"));
});
await t("CoinGecko: lê USDC e SOL em reais", async () => {
  const fake = async (url, init) => {
    assert.match(url, /simple\/price\?ids=usd-coin,solana&vs_currencies=brl,usd/);
    assert.equal(init.headers["x-cg-pro-api-key"], "k");
    return new Response(JSON.stringify({ "usd-coin": { brl: 5.43, usd: 1, brl_24h_change: 0.1 }, solana: { brl: 812.5, usd: 150, brl_24h_change: -3.2 } }));
  };
  const m = await fetchMarket({ COINGECKO_API_KEY: "k" }, fake);
  assert.equal(m.USDC.brl, 5.43);
  assert.equal(m.SOL.change24h, -3.2);
});

console.log("Referência da cobrança (guardada no Asaas)");
const shop = Keypair.generate().publicKey.toBase58();
await t("ida e volta", () => {
  const r = decodeRef(encodeRef({ wallet: shop, asset: "USDC", brlCents: 10000, units: 18_000_000n, priceMicro: 5_500_000n, feeBps: 100, expiresAt: 123 }));
  assert.equal(r.wallet, shop);
  assert.equal(r.units, 18_000_000n);
});
await t("recusa referência que não é da Ponte", () => {
  assert.throws(() => decodeRef("pedido-123"));
  assert.throws(() => decodeRef(`p1|naoehcarteira|USDC|1|1|1|0|0`));
});
await t("CPF de teste válido", () => assert.equal(cpfFrom9("529982247"), "52998224725"));

// ---------------------------------------------------------------- liquidação no LiteSVM
console.log("Liquidação (LiteSVM)");
const chain = svmChain();
const { svm } = chain;
const treasury = Keypair.generate();
svm.airdrop(treasury.publicKey, 100n * BigInt(LAMPORTS_PER_SOL));
const mintKp = Keypair.generate();
{
  const tx = new Transaction({ feePayer: treasury.publicKey, recentBlockhash: svm.latestBlockhash() }).add(
    SystemProgram.createAccount({ fromPubkey: treasury.publicKey, newAccountPubkey: mintKp.publicKey, lamports: Number(svm.minimumBalanceForRentExemption(BigInt(MINT_SIZE))), space: MINT_SIZE, programId: TOKEN_PROGRAM_ID }),
    createInitializeMint2Instruction(mintKp.publicKey, 6, treasury.publicKey, null),
    createAssociatedTokenAccountIdempotentInstruction(treasury.publicKey, getAssociatedTokenAddressSync(mintKp.publicKey, treasury.publicKey), treasury.publicKey, mintKp.publicKey),
    createMintToInstruction(mintKp.publicKey, getAssociatedTokenAddressSync(mintKp.publicKey, treasury.publicKey), treasury.publicKey, 1_000_000_000_000n),
  );
  tx.sign(treasury, mintKp);
  await chain.send(tx);
}
const usdcMint = mintKp.publicKey.toBase58();
const tokBal = (owner) => { const a = svm.getAccount(getAssociatedTokenAddressSync(mintKp.publicKey, new PublicKey(owner), true)); return a ? Buffer.from(a.data).readBigUInt64LE(64) : 0n; };

// Asaas de mentira: guarda as cobranças em memória
function fakeAsaas() {
  const pays = new Map();
  let n = 0;
  return {
    pays,
    async createPixCharge({ valueCents, externalReference }) {
      const id = "pay_test" + String(++n).padStart(6, "0");
      pays.set(id, { id, value: valueCents / 100, status: "PENDING", externalReference });
      return { id };
    },
    async getPixQr() { return { payload: "00020126...PIX", encodedImage: "iVBORw0KGgo=", expirationDate: "2026-12-09 23:59:59" }; },
    async getPayment(id) { const p = pays.get(id); if (!p) throw Object.assign(new Error("não encontrada"), { status: 404 }); return { ...p }; },
    async sandboxConfirm(id) { pays.get(id).status = "RECEIVED"; return {}; },
  };
}
const asaas = fakeAsaas();
const mkPay = (asset, brlCents, units, value = brlCents / 100) => {
  const id = "pay_sv" + Math.random().toString(36).slice(2, 10);
  asaas.pays.set(id, { id, value, status: "PENDING", externalReference: encodeRef({ wallet: shop, asset, brlCents, units, priceMicro: 5_500_000n, feeBps: 100, expiresAt: Date.now() + 9e5 }) });
  return id;
};

await t("Pix ainda não pago: nada acontece", async () => {
  const id = mkPay("USDC", 10000, 18_000_000n);
  const r = await settle({ chargeId: id, asaas, chain, treasury, usdcMint });
  assert.equal(r.status, "pending");
  assert.equal(tokBal(shop), 0n);
});

let usdcCharge;
await t("Pix pago: a loja recebe 18 USDC, com recibo on-chain", async () => {
  usdcCharge = mkPay("USDC", 10000, 18_000_000n);
  asaas.pays.get(usdcCharge).status = "RECEIVED";
  const r = await settle({ chargeId: usdcCharge, asaas, chain, treasury, usdcMint });
  assert.equal(r.status, "settled");
  assert.ok(r.signature);
  assert.equal(tokBal(shop), 18_000_000n);
  assert.ok(await chain.accountExists(await receiptAddress(treasury.publicKey, usdcCharge)));
});

await t("chamar de novo (webhook + tela juntos) NÃO paga duas vezes", async () => {
  const r2 = await settle({ chargeId: usdcCharge, asaas, chain, treasury, usdcMint });
  assert.equal(r2.status, "settled");
  assert.equal(tokBal(shop), 18_000_000n);
});

await t("mesmo forçando uma segunda transação, a rede recusa (recibo já existe)", async () => {
  const { buildSettleTx } = await import("../server/settle.mjs");
  const ref = decodeRef(asaas.pays.get(usdcCharge).externalReference);
  const { tx } = await buildSettleTx({ chain, treasury, usdcMint, chargeId: usdcCharge, ref, recentBlockhash: svm.latestBlockhash() });
  await assert.rejects(() => chain.send(tx));
  assert.equal(tokBal(shop), 18_000_000n);
});

await t("recebendo em SOL: a loja recebe 0,125 SOL", async () => {
  const before = svm.getAccount(new PublicKey(shop))?.lamports ?? 0n;
  const id = mkPay("SOL", 10000, 125_000_000n);
  asaas.pays.get(id).status = "CONFIRMED";
  const r = await settle({ chargeId: id, asaas, chain, treasury, usdcMint });
  assert.equal(r.status, "settled");
  assert.equal((svm.getAccount(new PublicKey(shop)).lamports) - before, 125_000_000n);
});

await t("valor pago diferente da cotação travada: recusa", async () => {
  const id = mkPay("USDC", 10000, 18_000_000n, 50);
  asaas.pays.get(id).status = "RECEIVED";
  await assert.rejects(() => settle({ chargeId: id, asaas, chain, treasury, usdcMint }), /não confere/);
});

await t("id de cobrança malicioso é recusado", async () => {
  await assert.rejects(() => settle({ chargeId: "../../x", asaas, chain, treasury, usdcMint }), /inválido/);
});

await t("caixa: lista as vendas da loja a partir da Solana", async () => {
  const sales = await listSales({ chain, treasury: treasury.publicKey, usdcMint, wallet: shop });
  assert.equal(sales.length, 2);
  assert.deepEqual(sales.map((s) => s.asset).sort(), ["SOL", "USDC"]);
});

await t("caixa: ignora memo falso mandado por outra carteira", async () => {
  const faker = Keypair.generate();
  svm.airdrop(faker.publicKey, BigInt(LAMPORTS_PER_SOL));
  const { TransactionInstruction } = await import("@solana/web3.js");
  const { MEMO_PROGRAM } = await import("../server/settle.mjs");
  const tx = new Transaction({ feePayer: faker.publicKey, recentBlockhash: svm.latestBlockhash() }).add(
    SystemProgram.transfer({ fromPubkey: faker.publicKey, toPubkey: new PublicKey(shop), lamports: 1 }),
    new TransactionInstruction({ programId: MEMO_PROGRAM, keys: [], data: Buffer.from(saleMemo("pay_fake000001", 999900, "USDC", 1n)) }),
  );
  tx.sign(faker);
  await chain.send(tx);
  const sales = await listSales({ chain, treasury: treasury.publicKey, usdcMint, wallet: shop });
  assert.equal(sales.length, 2);
});
await t("memo de venda: lê e escreve", () => {
  assert.deepEqual(parseSaleMemo("[40] " + saleMemo("pay_abc123", 10000, "SOL", 5n)), { chargeId: "pay_abc123", brlCents: 10000, asset: "SOL", units: 5n });
});

// ---------------------------------------------------------------- rotas da API
console.log("API");
function call(handler, { method = "GET", url = "/", body, headers = {} }, env, o) {
  return new Promise((resolve) => {
    const req = { method, url, headers: { "x-forwarded-for": "1.2.3." + Math.floor(Math.random() * 250), ...headers }, body };
    const res = { statusCode: 200, h: {}, setHeader(k, v) { this.h[k] = v; }, end(s) { resolve({ status: this.statusCode, json: JSON.parse(s) }); } };
    handler(req, res, env, o);
  });
}
_resetMarketCache();
const marketFetch = async () => new Response(JSON.stringify({ "usd-coin": { brl: 5.5, usd: 1 }, solana: { brl: 800, usd: 150 } }));
const env = { ASAAS_API_KEY: "x", USDC_MINT: usdcMint, FEE_BPS: "100", ASAAS_WEBHOOK_TOKEN: "w".repeat(40), ASAAS_ENV: "sandbox" };
const o = { asaas, chain, treasury, fetchImpl: marketFetch };
const shop2 = Keypair.generate().publicKey.toBase58();

await t("cotação ao vivo: R$ 100 → 18 USDC", async () => {
  const r = await call(quoteHandler, { url: "/api/quote?brl=100&asset=USDC" }, env, o);
  assert.equal(r.status, 200);
  assert.equal(r.json.quote.units, "18000000");
});

let created;
await t("criar cobrança: devolve QR Pix e trava a cotação", async () => {
  const r = await call(chargeHandler, { method: "POST", url: "/api/charge", body: { brl: "100,00", asset: "USDC", wallet: shop2 } }, env, o);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  created = r.json;
  assert.ok(created.pix.payload);
  assert.equal(created.units, "18000000");
  assert.equal(decodeRef(asaas.pays.get(created.chargeId).externalReference).wallet, shop2);
});
await t("criar cobrança: carteira inválida e valor fora do limite", async () => {
  assert.equal((await call(chargeHandler, { method: "POST", body: { brl: "100", asset: "USDC", wallet: "abc" } }, env, o)).status, 400);
  assert.equal((await call(chargeHandler, { method: "POST", body: { brl: "1", asset: "USDC", wallet: shop2 } }, env, o)).status, 400);
  assert.equal((await call(chargeHandler, { method: "POST", body: { brl: "100", asset: "BTC", wallet: shop2 } }, env, o)).status, 400);
});
await t("status antes de pagar: pendente", async () => {
  const r = await call(chargeHandler, { url: "/api/charge?id=" + created.chargeId }, env, o);
  assert.equal(r.json.status, "pending");
});
await t("simular pagamento do cliente (sandbox): a loja recebe", async () => {
  const r = await call(simulateHandler, { method: "POST", body: { id: created.chargeId } }, env, o);
  assert.equal(r.json.status, "settled", JSON.stringify(r.json));
  assert.equal(tokBal(shop2), 18_000_000n);
});
await t("simular não existe em produção", async () => {
  const r = await call(simulateHandler, { method: "POST", body: { id: created.chargeId } }, { ...env, ASAAS_ENV: "production" }, o);
  assert.equal(r.status, 403);
});
await t("webhook com token errado: 401", async () => {
  const r = await call(webhookHandler, { method: "POST", headers: { "asaas-access-token": "errado" }, body: { event: "PAYMENT_RECEIVED", payment: { id: created.chargeId } } }, env, o);
  assert.equal(r.status, 401);
});
await t("webhook certo de cobrança já paga: não paga de novo", async () => {
  const p = asaas.pays.get(created.chargeId);
  const r = await call(webhookHandler, { method: "POST", headers: { "asaas-access-token": env.ASAAS_WEBHOOK_TOKEN }, body: { event: "PAYMENT_RECEIVED", payment: { id: p.id, externalReference: p.externalReference } } }, env, o);
  assert.equal(r.json.status, "settled");
  assert.equal(tokBal(shop2), 18_000_000n);
});
await t("webhook: corpo falso não basta — a Ponte pergunta ao Asaas", async () => {
  const id = (await call(chargeHandler, { method: "POST", body: { brl: "50", asset: "USDC", wallet: shop2 } }, env, o)).json.chargeId;
  const p = asaas.pays.get(id);
  const r = await call(webhookHandler, { method: "POST", headers: { "asaas-access-token": env.ASAAS_WEBHOOK_TOKEN }, body: { event: "PAYMENT_RECEIVED", payment: { id, externalReference: p.externalReference, status: "RECEIVED" } } }, env, o);
  assert.equal(r.json.status, "pending");
  assert.equal(tokBal(shop2), 18_000_000n);
});
await t("caixa pela API", async () => {
  const r = await call(caixaHandler, { url: "/api/caixa?wallet=" + shop2 }, env, o);
  assert.equal(r.json.sales.length, 1);
  assert.equal(r.json.sales[0].brlCents, 10000);
});

console.log(`\n${passed} testes passaram${process.exitCode ? ", com falhas" : ""}.`);
