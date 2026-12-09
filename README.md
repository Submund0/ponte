# Ponte

**Your customer pays a regular Pix. Your shop gets USDC or SOL on Solana.**

Ponte ("bridge" in Portuguese) is a point-of-sale app for Brazilian shops. The shop types R$ 100, shows a Pix QR code, and the customer pays from any Brazilian bank app, with no wallet and no crypto. Seconds later the shop has USDC (or SOL) in its own Solana wallet, priced at the live CoinGecko rate, with the fee shown up front.

- **App:** _link_
- **Demo video:** _link_
- **Status:** prototype. Solana devnet, a test USDC mint, and the Asaas Pix **sandbox** (no real money moves).

## The problem

Pix is how Brazil pays: instant, free and used by almost everyone. But a shop that wants to keep its revenue in dollars, or settle on-chain, has to receive reais, open an exchange account, buy USDC by hand and withdraw it, paying spreads it never sees. Ponte turns that into one step at the counter.

## How it works

1. **Charge.** The shop types the amount in reais and picks USDC or SOL. Ponte reads the market price from the CoinGecko API, subtracts its fee (1% by default) and shows exactly how much the shop will get. The quote is locked for 15 minutes.
2. **Pix.** Ponte creates a Pix charge with Asaas (a Brazilian payment institution) and shows the QR code and the copy-and-paste code.
3. **Paid.** When Asaas confirms the Pix (by webhook, or the shop's screen polling every 3 s), Ponte asks Asaas again with its server key, never trusting the webhook body, and sends the locked amount from its treasury to the shop's wallet.
4. **Receipt.** The shop sees "Received R$ 100,00 → 18.23 USDC" with a link to the Solana transaction.
5. **Sales.** The Sales tab lists every sale, read straight from Solana, with what it is worth today at the CoinGecko price.

## What the CoinGecko API does

CoinGecko is the price layer of every sale, not a decoration:

- `simple/price` (`usd-coin`, `solana` in `brl` and `usd`, with 24 h change) sets the amount the shop receives. The quote is the market price minus Ponte's fee, shown side by side, so the shop sees the real spread.
- The same data warns the shop when SOL moved a lot in 24 h ("SOL moved −3.4% in 24 h; USDC holds its value") before it chooses to be paid in SOL.
- The Sales tab values everything the shop received at today's CoinGecko price and shows the gap since each sale.

The key stays on the server. Prices are cached for 20 seconds, and if CoinGecko errors the last good price is used for up to 10 minutes.

## What Solana does

- **Settlement:** USDC (SPL token) or native SOL lands in the shop's own wallet in seconds. Ponte never holds the shop's money and never asks the shop to sign anything; it only needs the address.
- **On-chain receipts that also prevent double payment.** Every sale creates a receipt account at an address derived from the treasury and the Pix charge ID (`createAccountWithSeed`). The same transaction creates the receipt and pays the shop. If the webhook and the shop's screen both try to settle, the second transaction fails on-chain because the receipt already exists. No database, no race condition.
- **The memo is the ledger.** Each payment carries `ponte:v1:<charge>:<cents>:<asset>:<units>`. The Sales tab reads the shop's history from Solana and only counts transactions paid by Ponte's treasury, so a fake memo sent by anyone else is ignored.

## No database

A charge's locked quote (wallet, asset, amount, price, fee, expiry) is stored in the Pix charge itself, in Asaas' `externalReference` field. The settlement state is the on-chain receipt. The whole backend is stateless serverless functions.

## Security

- Secrets (Asaas key, treasury key, CoinGecko key, RPC URL) live only in server environment variables.
- The webhook checks the `asaas-access-token` header in constant time, then re-fetches the payment from Asaas before paying anything.
- The amount paid must match the locked quote, and amounts always round down.
- Charge IDs are validated (`pay_` + alphanumerics) before they touch any seed or URL.
- Rate limits per IP on charges and status checks; charge size between R$ 5 and R$ 1,000 on devnet.
- The "simulate customer payment" button only exists while `ASAAS_ENV=sandbox`.

## From prototype to production

Converting reais into crypto for third parties is regulated in Brazil: since February 2026 it requires Central Bank authorization (virtual asset service provider, Resolutions BCB 519–521). The production path is to run Ponte on a licensed partner's rails (Pix in, USDC out on Solana) while Ponte owns the product, the merchant relationship and the pricing, and to seek its own license as volume grows. The Pix provider sits behind one small module (`server/asaas.mjs`), so swapping it is contained.

## Run it

```bash
npm install
npm test                     # 28 tests: quotes, references, settlement on LiteSVM, the API routes
npm run demo                 # fully offline demo at http://localhost:5174 (fake Pix + LiteSVM)
```

With real sandbox keys:

```bash
cp .env.example .env.local   # fill ASAAS_API_KEY (sandbox.asaas.com) and COINGECKO_API_KEY
node scripts/setup-devnet.mjs                     # treasury wallet + test USDC mint on devnet
npm run dev                                       # http://localhost:5173
bash scripts/deploy-vercel.sh                     # deploy to Vercel with the env vars
node scripts/setup-asaas-webhook.mjs https://your-app.vercel.app   # optional: Pix webhook
```

## Layout

```
server/quote.mjs     CoinGecko prices and the quote math (integers only)
server/asaas.mjs     Asaas Pix client (sandbox or production)
server/ref.mjs       the locked quote stored in the Pix charge
server/settle.mjs    pays the shop once: on-chain receipt + transfer + memo
server/caixa.mjs     sales history read from Solana
server/handlers.mjs  /api/quote, /api/charge, /api/simulate, /api/webhook, /api/caixa, /api/health
src/                 the app (React, installable as a PWA), Portuguese and English
test/                tests on LiteSVM
```

## Built during the hackathon

Ponte is a new project, started on December 9, 2026 for the CoinGecko × Superteam Long Tail hackathon (Consumer Apps track). All code in this repository was written during the hackathon.

Third-party components: CoinGecko API, Asaas Pix API (sandbox), Solana web3.js, SPL Token, React, Vite, LiteSVM.
