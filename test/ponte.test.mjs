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
import { chargeHandler, simulateHandler, webhookHandler, quoteHandler, caixaHandler, payHandler, walletHandler, historyHandler } from "../server/handlers.mjs";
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

console.log("Histórico e descrição");
const { dailyCloses } = await import("../server/quote.mjs");
const { composeDescription, parseDescription } = await import("../server/desc.mjs");
await t("histórico: um ponto por dia (o último de cada dia)", () => {
  const d = 86_400_000;
  const r = dailyCloses([[0, 5.0], [d / 2, 5.1], [d + 10, 5.2], [d + 20, 5.3], [2 * d, 5.4], [NaN, 1]]);
  assert.deepEqual(r.map((x) => x[1]), [5.1, 5.3, 5.4]);
});
await t("descrição da cobrança: loja e produto vão e voltam, sem o separador", () => {
  const s = composeDescription({ shop: "Pizzaria | do Zé", note: "Pizza calabresa\n", summary: "R$ 50,00 → 9 USDC" });
  assert.equal(s, "Ponte | Pizzaria do Zé | Pizza calabresa | R$ 50,00 → 9 USDC");
  assert.deepEqual(parseDescription(s), { shop: "Pizzaria do Zé", note: "Pizza calabresa" });
  assert.deepEqual(parseDescription(composeDescription({ shop: "Loja", summary: "x" })), { shop: "Loja", note: "" });
  assert.deepEqual(parseDescription("outra coisa"), { shop: "", note: "" });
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

console.log("Asaas (cliente HTTP)");
const { makeAsaas } = await import("../server/asaas.mjs");
function asaasFetch(script) {
  const calls = [];
  const fn = async (url, init) => {
    const path = url.replace(/^https:\/\/api-sandbox\.asaas\.com\/v3/, "");
    calls.push(`${init.method} ${path}`);
    const [status, body] = script(init.method, path, init.body ? JSON.parse(init.body) : null);
    return new Response(JSON.stringify(body), { status });
  };
  fn.calls = calls;
  return fn;
}
await t("sem chave Pix na conta: cria uma chave aleatória e tenta de novo", async () => {
  let hasKey = false, n = 0;
  const f = asaasFetch((m, path, body) => {
    if (m === "GET" && path.startsWith("/customers")) return [200, { data: [{ id: "cus_1" }] }];
    if (m === "POST" && path === "/payments") {
      if (!hasKey) return [400, { errors: [{ description: "Você não possui uma chave Pix cadastrada para recebimentos de cobranças via Pix." }] }];
      return [200, { id: "pay_ok" + ++n, value: body.value }];
    }
    if (m === "GET" && path.startsWith("/pix/addressKeys")) return [200, { data: [] }];
    if (m === "POST" && path === "/pix/addressKeys") { hasKey = true; assert.deepEqual(body, { type: "EVP" }); return [200, { id: "k1", status: "ACTIVE" }]; }
    if (m === "GET" && path.endsWith("/pixQrCode")) return [200, { payload: "PIX", encodedImage: "x" }];
    return [404, {}];
  });
  const a = makeAsaas({ ASAAS_API_KEY: "k" }, f);
  const r = await a.createPix({ valueCents: 1000, description: "d", externalReference: "r" });
  assert.equal(r.payment.id, "pay_ok1");
  assert.ok(f.calls.includes("POST /pix/addressKeys"));
});
await t("cobrança criada mas QR falhou: apaga a cobrança órfã", async () => {
  const f = asaasFetch((m, path) => {
    if (m === "GET" && path.startsWith("/customers")) return [200, { data: [{ id: "cus_1" }] }];
    if (m === "POST" && path === "/payments") return [200, { id: "pay_orfa1" }];
    if (m === "GET" && path.endsWith("/pixQrCode")) return [400, { errors: [{ description: "erro qualquer" }] }];
    if (m === "DELETE") return [200, { deleted: true }];
    return [404, {}];
  });
  await assert.rejects(() => makeAsaas({ ASAAS_API_KEY: "k" }, f).createPix({ valueCents: 1000, description: "d", externalReference: "r" }), /erro qualquer/);
  assert.ok(f.calls.includes("DELETE /payments/pay_orfa1"));
});
await t("simular pagamento: sem rota de sandbox, usa a baixa manual com o valor", async () => {
  const f = asaasFetch((m, path, body) => {
    if (path.startsWith("/sandbox/")) return [404, { errors: [{ description: "não encontrado" }] }];
    if (m === "POST" && path === "/payments/pay_x1234/receiveInCash") { assert.equal(body.value, 10); return [200, { status: "RECEIVED_IN_CASH" }]; }
    return [500, {}];
  });
  const r = await makeAsaas({ ASAAS_API_KEY: "k" }, f).sandboxConfirm("pay_x1234", 10);
  assert.equal(r.status, "RECEIVED_IN_CASH");
});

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
    async createPixCharge({ valueCents, externalReference, description }) {
      const id = "pay_0_test" + String(++n).padStart(6, "0");
      pays.set(id, { id, value: valueCents / 100, status: "PENDING", externalReference, description });
      return { id };
    },
    async getPixQr() { return { payload: "00020126...PIX", encodedImage: "iVBORw0KGgo=", expirationDate: "2026-12-09 23:59:59" }; },
    async createPix(args) { const payment = await this.createPixCharge(args); return { payment, qr: await this.getPixQr(payment.id) }; },
    async getPayment(id) { const p = pays.get(id); if (!p) throw Object.assign(new Error("não encontrada"), { status: 404 }); return { ...p }; },
    async sandboxConfirm(id) { pays.get(id).status = "RECEIVED_IN_CASH"; return {}; },
  };
}
const asaas = fakeAsaas();
const mkPay = (asset, brlCents, units, value = brlCents / 100) => {
  const id = "pay_0_sv" + Math.random().toString(36).slice(2, 10);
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

await t("baixa manual (RECEIVED_IN_CASH) só vale no sandbox", async () => {
  const id = mkPay("USDC", 1000, 1_000_000n);
  asaas.pays.get(id).status = "RECEIVED_IN_CASH";
  assert.equal((await settle({ chargeId: id, asaas, chain, treasury, usdcMint })).status, "pending");
  assert.equal((await settle({ chargeId: id, asaas, chain, treasury, usdcMint, acceptCash: true })).status, "settled");
});

await t("valor pago diferente da cotação travada: recusa", async () => {
  const id = mkPay("USDC", 10000, 18_000_000n, 50);
  asaas.pays.get(id).status = "RECEIVED";
  await assert.rejects(() => settle({ chargeId: id, asaas, chain, treasury, usdcMint }), /não confere/);
});

await t("ids do Asaas (produção, sandbox e longos) geram recibos válidos e diferentes", async () => {
  const ids = ["pay_080225913252", "pay_0_mdni4xnt39yne1", "pay_" + "a".repeat(50)];
  const addrs = await Promise.all(ids.map((id) => receiptAddress(treasury.publicKey, id)));
  assert.equal(new Set(addrs.map((a) => a.toBase58())).size, 3);
  const id = "pay_" + "b".repeat(45);
  asaas.pays.set(id, { id, value: 10, status: "RECEIVED", externalReference: encodeRef({ wallet: shop, asset: "USDC", brlCents: 1000, units: 1_000_000n, priceMicro: 5_500_000n, feeBps: 100, expiresAt: Date.now() + 9e5 }) });
  assert.equal((await settle({ chargeId: id, asaas, chain, treasury, usdcMint })).status, "settled");
  assert.equal((await settle({ chargeId: id, asaas, chain, treasury, usdcMint })).status, "settled");
});

await t("id de cobrança malicioso é recusado", async () => {
  await assert.rejects(() => settle({ chargeId: "../../x", asaas, chain, treasury, usdcMint }), /inválido/);
});

await t("caixa: lista as vendas da loja a partir da Solana", async () => {
  const sales = await listSales({ chain, treasury: treasury.publicKey, usdcMint, wallet: shop });
  assert.equal(sales.length, 4);
  assert.deepEqual(sales.map((s) => s.asset).sort(), ["SOL", "USDC", "USDC", "USDC"]);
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
  assert.equal(sales.length, 4);
});
await t("memo de venda: lê e escreve", () => {
  assert.deepEqual(parseSaleMemo("[40] " + saleMemo("pay_abc123", 10000, "SOL", 5n)), { chargeId: "pay_abc123", brlCents: 10000, asset: "SOL", units: 5n });
  assert.equal(parseSaleMemo(saleMemo("pay_0_mdni4xnt39yne1", 1000, "USDC", 7n)).chargeId, "pay_0_mdni4xnt39yne1");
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
await t("link de pagamento: mostra loja, produto, valor e QR enquanto está aberto", async () => {
  const c = (await call(chargeHandler, { method: "POST", body: { brl: "25", asset: "USDC", wallet: shop2, shop: "Pizzaria do Zé", note: "Pizza média" } }, env, o)).json;
  assert.equal(c.shop, "Pizzaria do Zé");
  const r = await call(payHandler, { url: "/api/pay?id=" + c.chargeId }, env, o);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.shop, "Pizzaria do Zé");
  assert.equal(r.json.note, "Pizza média");
  assert.equal(r.json.brlCents, 2500);
  assert.equal(r.json.status, "pending");
  assert.ok(r.json.pix.payload);
  await call(simulateHandler, { method: "POST", body: { id: c.chargeId } }, env, o);
  const r2 = await call(payHandler, { url: "/api/pay?id=" + c.chargeId }, env, o);
  assert.equal(r2.json.status, "paid");
  assert.equal(r2.json.pix, undefined);
});
await t("saldo da carteira: USDC e SOL lidos da Solana", async () => {
  const r = await call(walletHandler, { url: "/api/wallet?wallet=" + shop2 }, env, o);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.usdc, String(tokBal(shop2)));
  assert.equal((await call(walletHandler, { url: "/api/wallet?wallet=xyz" }, env, o)).status, 400);
});
await t("histórico de 30 dias pela API", async () => {
  _resetMarketCache();
  const d = 86_400_000, t0 = Date.UTC(2026, 10, 1);
  const chart = (base) => ({ prices: Array.from({ length: 31 * 4 }, (_, i) => [t0 + (i * d) / 4, base + i * 0.001]) });
  const f = async (url) => new Response(JSON.stringify(url.includes("usd-coin") ? chart(5.4) : chart(800)));
  const r = await call(historyHandler, { url: "/api/history" }, env, { ...o, fetchImpl: f });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.USDC.length, 31);
  assert.ok(r.json.SOL[30][1] > r.json.SOL[0][1]);
});

await t("caixa pela API", async () => {
  const r = await call(caixaHandler, { url: "/api/caixa?wallet=" + shop2 }, env, o);
  assert.equal(r.json.sales.length, 2);
  assert.deepEqual(r.json.sales.map((s) => s.brlCents).sort((a, b) => a - b), [2500, 10000]);
});

// ---------------------------------------------------------------- caminho de volta: USDC → Pix
console.log("Caminho de volta (USDC → Pix)");
const { ed25519 } = await import("@noble/curves/ed25519");
const bs58 = (await import("bs58")).default;
const P = await import("../server/payout.mjs");
const { payoutHandler } = await import("../server/handlers.mjs");
await t("cotação de volta: R$ 100 a R$ 5,50, taxa 1% = 18,363637 USDC (arredonda para cima)", () => {
  const q = P.computePayoutQuote({ brlCents: 10000, priceMicro: toMicro(5.5), feeBps: 100 });
  assert.equal(q.units, 18_363_637n);
  assert.equal(q.marketUnits, 18_181_819n);
  assert.equal(q.feeCents, 100);
});
await t("chave Pix: e-mail, CPF, CNPJ, celular e aleatória", () => {
  assert.deepEqual(P.normalizePixKey(" Cliente-A00001@pix.bcb.gov.br "), { key: "cliente-a00001@pix.bcb.gov.br", type: "EMAIL" });
  assert.deepEqual(P.normalizePixKey("529.982.247-25"), { key: "52998224725", type: "CPF" });
  assert.deepEqual(P.normalizePixKey("11.222.333/0001-81"), { key: "11222333000181", type: "CNPJ" });
  assert.deepEqual(P.normalizePixKey("(11) 98765-4321"), { key: "+5511987654321", type: "PHONE" });
  assert.deepEqual(P.normalizePixKey("+55 11 98765-4321"), { key: "+5511987654321", type: "PHONE" });
  assert.equal(P.normalizePixKey("123E4567-E89B-12D3-A456-426614174000").type, "EVP");
  assert.throws(() => P.normalizePixKey("abc"));
  assert.throws(() => P.normalizePixKey("111.111.111-11"));
  assert.throws(() => P.normalizePixKey("+1 202 555 0100"));
  assert.throws(() => P.normalizePixKey("1132654321")); // fixo não é chave Pix
});
await t("pedido cifrado: abre igual e recusa adulteração", () => {
  const order = { v: 1, ref: P.newRef(), wallet: shop, brlCents: 1000, units: 5n, priceMicro: 5_500_000n, feeBps: 100, expiresAt: 1, key: "a@b.co", keyType: "EMAIL" };
  const tok = P.sealOrder(order, treasury);
  const back = P.openOrder(tok, treasury);
  assert.equal(back.units, 5n);
  assert.equal(back.key, "a@b.co");
  const raw = Buffer.from(tok, "base64url"); raw[20] ^= 1;
  assert.throws(() => P.openOrder(raw.toString("base64url"), treasury), /adulterado/);
  assert.throws(() => P.openOrder(tok, Keypair.generate()), /adulterado/);
});

// quem paga: uma carteira com 100 USDC (vindos de vendas)
const payer = Keypair.generate();
{
  const ata = getAssociatedTokenAddressSync(mintKp.publicKey, payer.publicKey);
  const tx = new Transaction({ feePayer: treasury.publicKey, recentBlockhash: svm.latestBlockhash() }).add(
    createAssociatedTokenAccountIdempotentInstruction(treasury.publicKey, ata, payer.publicKey, mintKp.publicKey),
    createMintToInstruction(mintKp.publicKey, ata, treasury.publicKey, 100_000_000n),
  );
  tx.sign(treasury);
  await chain.send(tx);
}
const transfers = [];
let transferMode = "ok";
asaas.transferPix = async (body) => {
  transfers.push(body);
  if (transferMode === "recusa") throw Object.assign(new Error("Saldo insuficiente para realizar a transferência."), { status: 400 });
  if (transferMode === "rede") throw new Error("fetch failed");
  return { id: "tra_" + transfers.length, status: "PENDING", value: body.value };
};
const signB58 = (messageB64, kp) => bs58.encode(ed25519.sign(Buffer.from(messageB64, "base64"), kp.secretKey.slice(0, 32)));
const payoutFlow = async (brl, key, kp = payer) => {
  const q = await call(payoutHandler, { method: "POST", url: "/api/payout?action=quote", body: { brl, key, wallet: kp.publicKey.toBase58() } }, env, o);
  assert.equal(q.status, 200, JSON.stringify(q.json));
  const p = await call(payoutHandler, { method: "POST", url: "/api/payout?action=prepare", body: { token: q.json.token } }, env, o);
  assert.equal(p.status, 200, JSON.stringify(p.json));
  return { token: q.json.token, quote: q.json, message: p.json.message };
};
let paid;
await t("pagar um Pix de R$ 55 com USDC: o USDC vai para o caixa e o Pix sai uma vez", async () => {
  const before = tokBal(payer.publicKey.toBase58()), cx = tokBal(treasury.publicKey.toBase58());
  const f = await payoutFlow("55,00", "cliente-a00001@pix.bcb.gov.br");
  assert.equal(f.quote.units, "10100000"); // R$ 55 / 5,50 × 1,01
  const r = await call(payoutHandler, { method: "POST", url: "/api/payout?action=submit", body: { token: f.token, message: f.message, signature: signB58(f.message, payer) } }, env, o);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.status, "paid");
  assert.equal(before - tokBal(payer.publicKey.toBase58()), 10_100_000n);
  assert.equal(tokBal(treasury.publicKey.toBase58()) - cx, 10_100_000n);
  assert.equal(transfers.length, 1);
  assert.deepEqual({ ...transfers[0], description: undefined, externalReference: undefined }, { value: 55, operationType: "PIX", pixAddressKey: "cliente-a00001@pix.bcb.gov.br", pixAddressKeyType: "EMAIL", description: undefined, externalReference: undefined });
  paid = f;
  const st = await call(payoutHandler, { url: "/api/payout?token=" + f.token }, env, o);
  assert.equal(st.json.status, "paid");
  assert.equal(st.json.transferId, "tra_1");
});
await t("mandar a mesma assinatura de novo não cobra nem paga duas vezes", async () => {
  const before = tokBal(payer.publicKey.toBase58());
  const r = await call(payoutHandler, { method: "POST", url: "/api/payout?action=submit", body: { token: paid.token, message: paid.message, signature: signB58(paid.message, payer) } }, env, o);
  assert.equal(r.json.status, "paid");
  assert.equal(tokBal(payer.publicKey.toBase58()), before);
  assert.equal(transfers.length, 1);
  const p2 = await call(payoutHandler, { method: "POST", url: "/api/payout?action=prepare", body: { token: paid.token } }, env, o);
  assert.equal(p2.status, 409);
});
await t("transação adulterada ou assinada por outra carteira: recusa", async () => {
  const f = await payoutFlow("10", "529.982.247-25");
  const raw = Buffer.from(f.message, "base64"); raw[raw.length - 3] ^= 1;
  const bad1 = await call(payoutHandler, { method: "POST", url: "/api/payout?action=submit", body: { token: f.token, message: raw.toString("base64"), signature: signB58(raw.toString("base64"), payer) } }, env, o);
  assert.equal(bad1.status, 400);
  const bad2 = await call(payoutHandler, { method: "POST", url: "/api/payout?action=submit", body: { token: f.token, message: f.message, signature: signB58(f.message, Keypair.generate()) } }, env, o);
  assert.equal(bad2.status, 400);
  assert.equal(transfers.length, 1);
});
await t("Asaas recusa o Pix (sem saldo): o USDC volta para a carteira", async () => {
  transferMode = "recusa";
  const before = tokBal(payer.publicKey.toBase58());
  const f = await payoutFlow("20", "(11) 98765-4321");
  const r = await call(payoutHandler, { method: "POST", url: "/api/payout?action=submit", body: { token: f.token, message: f.message, signature: signB58(f.message, payer) } }, env, o);
  assert.equal(r.json.status, "refunded", JSON.stringify(r.json));
  assert.equal(tokBal(payer.publicKey.toBase58()), before);
  assert.equal((await call(payoutHandler, { url: "/api/payout?token=" + f.token }, env, o)).json.status, "refunded");
  transferMode = "ok";
});
await t("sem resposta do Asaas: fica processando e não tenta de novo sozinho", async () => {
  transferMode = "rede";
  const n = transfers.length;
  const f = await payoutFlow("15", "123e4567-e89b-12d3-a456-426614174000");
  const r = await call(payoutHandler, { method: "POST", url: "/api/payout?action=submit", body: { token: f.token, message: f.message, signature: signB58(f.message, payer) } }, env, o);
  assert.equal(r.json.status, "processing");
  transferMode = "ok";
  assert.equal((await call(payoutHandler, { url: "/api/payout?token=" + f.token }, env, o)).json.status, "processing");
  assert.equal(transfers.length, n + 1);
});
await t("saldo de USDC insuficiente: nem monta a transação", async () => {
  const q = await call(payoutHandler, { method: "POST", url: "/api/payout?action=quote", body: { brl: "1000", key: "a@b.com", wallet: payer.publicKey.toBase58() } }, env, o);
  const p = await call(payoutHandler, { method: "POST", url: "/api/payout?action=prepare", body: { token: q.json.token } }, env, o);
  assert.equal(p.status, 400);
  assert.match(p.json.error, /insuficiente/);
});
await t("caixa: lista os pagamentos da carteira e como terminaram", async () => {
  const r = await call(caixaHandler, { url: "/api/caixa?wallet=" + payer.publicKey.toBase58() }, env, o);
  assert.deepEqual(r.json.payouts.map((x) => x.status).sort(), ["paid", "processing", "refunded"]);
  assert.equal(r.json.sales.length, 0);
});

console.log(`\n${passed} testes passaram${process.exitCode ? ", com falhas" : ""}.`);
