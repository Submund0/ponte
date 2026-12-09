// Prepara o caixa da Ponte na devnet: cria a carteira do caixa, pede SOL de teste e cria um "USDC de teste"
// (mint com 6 casas, como o USDC) com 1 milhão de unidades no caixa. Grava tudo no .env.local.
//
// Uso:  node scripts/setup-devnet.mjs
// O segredo do caixa fica só no .env.local e em ponte-caixa.json (os dois fora do GitHub). Nada é impresso na tela.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { Connection, Keypair, LAMPORTS_PER_SOL, SystemProgram, Transaction, sendAndConfirmTransaction } from "@solana/web3.js";
import {
  MINT_SIZE, TOKEN_PROGRAM_ID, createInitializeMint2Instruction, getAssociatedTokenAddressSync,
  createAssociatedTokenAccountIdempotentInstruction, createMintToInstruction, getMinimumBalanceForRentExemptMint,
} from "@solana/spl-token";

const ENV = ".env.local";
const readEnv = () => Object.fromEntries((existsSync(ENV) ? readFileSync(ENV, "utf8") : "").split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
function setEnv(k, v) {
  const lines = existsSync(ENV) ? readFileSync(ENV, "utf8").split(/\r?\n/).filter((l) => l && !l.startsWith(k + "=")) : [];
  lines.push(`${k}=${v}`);
  writeFileSync(ENV, lines.join("\n") + "\n", { mode: 0o600 });
}

const env = readEnv();
const conn = new Connection(env.RPC_URL || "https://api.devnet.solana.com", "confirmed");

let treasury;
if (env.TREASURY_SECRET_KEY) {
  treasury = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(env.TREASURY_SECRET_KEY)));
  console.log("Caixa já existe:", treasury.publicKey.toBase58());
} else {
  treasury = Keypair.generate();
  const secret = JSON.stringify(Array.from(treasury.secretKey));
  writeFileSync("ponte-caixa.json", secret, { mode: 0o600 });
  setEnv("TREASURY_SECRET_KEY", secret);
  console.log("Caixa criado:", treasury.publicKey.toBase58(), "(segredo salvo em .env.local e ponte-caixa.json)");
}

const bal = await conn.getBalance(treasury.publicKey);
if (bal < 1 * LAMPORTS_PER_SOL) {
  try {
    const sig = await conn.requestAirdrop(treasury.publicKey, 2 * LAMPORTS_PER_SOL);
    await conn.confirmTransaction(sig, "confirmed");
    console.log("Airdrop de 2 SOL de teste: ok");
  } catch {
    console.log(`\nO airdrop automático falhou (a devnet limita). Pegue SOL de teste em https://faucet.solana.com\npara o endereço ${treasury.publicKey.toBase58()} e rode este script de novo.`);
    process.exit(1);
  }
}

if (env.USDC_MINT) {
  console.log("USDC de teste já existe:", env.USDC_MINT);
} else {
  const mint = Keypair.generate();
  const ata = getAssociatedTokenAddressSync(mint.publicKey, treasury.publicKey);
  const tx = new Transaction().add(
    SystemProgram.createAccount({ fromPubkey: treasury.publicKey, newAccountPubkey: mint.publicKey, lamports: await getMinimumBalanceForRentExemptMint(conn), space: MINT_SIZE, programId: TOKEN_PROGRAM_ID }),
    createInitializeMint2Instruction(mint.publicKey, 6, treasury.publicKey, null),
    createAssociatedTokenAccountIdempotentInstruction(treasury.publicKey, ata, treasury.publicKey, mint.publicKey),
    createMintToInstruction(mint.publicKey, ata, treasury.publicKey, 1_000_000n * 1_000_000n),
  );
  await sendAndConfirmTransaction(conn, tx, [treasury, mint]);
  setEnv("USDC_MINT", mint.publicKey.toBase58());
  console.log("USDC de teste criado:", mint.publicKey.toBase58(), "com 1.000.000 no caixa");
}
console.log("\nPronto. As variáveis TREASURY_SECRET_KEY e USDC_MINT estão no .env.local.");
