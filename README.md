# Ponte

**The bridge between Pix and Solana, both ways.**

Ponte ("bridge" in Portuguese) is a settlement provider between Brazil's Pix and USDC on Solana:

- **Pix in, USDC out.** A shop types R$ 100 and shows a Pix QR code; the customer pays from any Brazilian bank app, with no wallet and no crypto. Seconds later the shop has USDC (or SOL) in its own Solana wallet, at the live CoinGecko rate, with the fee shown up front.
- **USDC in, Pix out (the way back).** Anyone holding USDC pays any Pix key: a supplier, a friend, their own bank account. They sign one transaction, Ponte pays the network fee, and the recipient gets reais by Pix.

The first product on these rails is a point of sale for small shops, because that is where Pix lives: in 2025 Brazilians made almost 80 billion Pix payments, moving over R$ 35 trillion, and 76 billion more from January to October 2026 ([Banco Central, via Agência Gov](https://agenciagov.ebc.com.br/noticias/202611/pix-celebra-6-anos-como-motor-de-inclusao-e-eficiencia-financeira-em-todo-o-brasil)). The same endpoints (see [Bridge API](#bridge-api)) can serve checkouts, marketplaces, payroll and remittance apps.

- **Live app:** https://ponte-ashen.vercel.app/?lang=en (opens in English; Portuguese is the default)
- **Demo video (2:14):** https://youtu.be/Cd2Rbx6n4Ak
- **Status:** prototype. Solana devnet, a test USDC mint, and the Asaas Pix **sandbox** (no real money moves).

## Try it in one minute

1. Open https://ponte-ashen.vercel.app/?lang=en and tap **Try it with a test wallet**. It creates a devnet wallet whose key stays in your browser, so you can test both directions without installing anything (or paste your own devnet address; paying then needs Phantom).
2. Tap **New charge**, type an amount (R$ 5 to R$ 1,000) and check what the shop gets: price, Ponte's fee, the CoinGecko rate.
3. Tap **Create Pix**. A real Pix charge is created in the Asaas sandbox. **Send payment link** copies the link to the customer's page (on a phone it opens the share sheet).
4. Tap **Simulate the customer paying** (sandbox only). Seconds later the receipt shows the USDC sent on Solana devnet; **View receipt on Solana** opens the transaction.
5. Open **Sales**: the history is read from Solana and valued at today's CoinGecko price.
6. The way back: open **Pay**, type R$ 20, tap **Use João Silva's key** (a fictitious Central Bank key that the Asaas sandbox accepts) and tap **Pay**. Your wallet signs, the USDC goes to Ponte, and Ponte sends the Pix.

## Screenshots

From the live app (Asaas sandbox and Solana devnet):

![New charge and open charge](docs/1-charge.png)
![Receipt and the customer's page](docs/2-paid.png)
![Home and sales](docs/3-sales.png)

## The problem

Pix is how Brazil pays: instant, free for people, and used by most Brazilians. But a shop that wants to keep its revenue in dollars, or settle on-chain, has to receive reais, open an exchange account, buy USDC by hand and withdraw it, paying spreads it never sees. Ponte turns that into one step at the counter.

## What the shop sees

- **Home:** today's sales, the wallet balance in reais, and a 30-day chart of the digital dollar against the real, with a plain-language takeaway (for example, "R$ 1,000 kept in USDC 30 days ago is worth R$ 1,018 today").
- **New charge:** the amount is painted on a yellow sign, like a Brazilian shop sign. Quick amounts, an optional item description, USDC or SOL, and the full breakdown before charging: what the customer pays, Ponte's fee, the CoinGecko rate and exactly what the shop gets.
- **Open charge:** the Pix QR code, copy-and-paste code, a **payment link** to send by WhatsApp, and a live step-by-step of the payment.
- **Receipt:** a receipt with the rate used, the fee, the Pix charge and the Solana transaction.
- **Sales:** totals, the last 7 days as bars, sales grouped by day, what they're worth today, and a CSV export for the accountant.
- **Customer page:** the payment link opens a page with the shop name, item, amount and QR code, and confirms when the Pix lands.

Portuguese and English, light and dark mode, installable as an app on the phone.

## How it works

1. **Charge.** The shop types the amount in reais and picks USDC or SOL. Ponte reads the market price from the CoinGecko API, subtracts its fee (1% by default) and shows exactly how much the shop will get. The quote is locked for 15 minutes.
2. **Pix.** Ponte creates a Pix charge with Asaas (a Brazilian payment institution) and shows the QR code and the copy-and-paste code.
3. **Paid.** When Asaas confirms the Pix (by webhook, or the shop's screen polling every 3 s), Ponte asks Asaas again with its server key, never trusting the webhook body, and sends the locked amount from its treasury to the shop's wallet.
4. **Receipt.** The shop sees "Received R$ 100,00 → 18.23 USDC" with a link to the Solana transaction.
5. **Sales.** The Sales tab lists every sale, read straight from Solana, with what it is worth today at the CoinGecko price.

### The way back: pay a Pix with USDC

1. **Quote.** The payer types how many reais the recipient gets and the Pix key (CPF, CNPJ, email, mobile or random key). Ponte prices it with the CoinGecko rate plus its fee, rounded up, and locks it for 10 minutes.
2. **One signature.** Ponte builds one Solana transaction: create the order's receipt account, move the USDC from the payer to Ponte's treasury, write a memo. The payer signs it (in the browser test wallet, or in Phantom); the treasury co-signs as fee payer, so the payer needs no SOL. The server only co-signs a message byte-for-byte identical to the order.
3. **Pix out.** Once the USDC lands, Ponte creates a lock account and pays the Pix from its Asaas balance (`POST /v3/transfers`). A memo on the lock records how it ended.
4. **Refund.** If Asaas refuses the Pix (invalid key, no balance), the USDC goes back to the payer in the same flow. If Asaas does not answer, the order stays "processing" instead of risking a second Pix.

The Pix key never goes on-chain: the order travels encrypted (AES-256-GCM) in a token only the server can open.

## How CoinGecko API is used

CoinGecko is the price layer of every sale, not a decoration:

- `simple/price` (`usd-coin`, `solana` in `brl` and `usd`, with 24 h change) sets the amount in both directions: what the shop receives for a Pix, and what a payer sends to pay one. Each quote shows the market price and Ponte's fee side by side, so people see the real spread.
- The same data warns the shop when SOL moved a lot in 24 h ("SOL moved −3.4% in 24 h; USDC holds its value") before it chooses to be paid in SOL.
- The Sales tab values everything the shop received at today's CoinGecko price and shows the gap since each sale.
- `coins/{id}/market_chart` (USDC and SOL in BRL, 30 days) draws the "digital dollar against the real" chart on the home screen and the live-rate panel, turning price history into one sentence a shop owner understands.

The key stays on the server. Prices are cached for 20 seconds, and if CoinGecko errors the last good price is used for up to 10 minutes. The 30-day history is cached for 30 minutes on the server and at Vercel's edge.

Attribution follows CoinGecko's guide: "Data provided by CoinGecko", linked to coingecko.com/en/api, right below every price the app shows.

## How Solana is used

- **Settlement:** USDC (SPL token) or native SOL lands in the shop's own wallet in seconds. Receiving never needs a signature; Ponte only needs the address.
- **Paying with USDC, gasless.** For the way back, the payer signs one transaction and Ponte's treasury co-signs as fee payer, so a wallet holding only USDC can pay a Pix.
- **On-chain receipts that also prevent double payment.** Every sale creates a receipt account at an address derived from the treasury and the Pix charge ID (`createAccountWithSeed`). The same transaction creates the receipt and pays the shop. If the webhook and the shop's screen both try to settle, the second transaction fails on-chain because the receipt already exists. No database, no race condition.
- **The memo is the ledger.** Each sale carries `ponte:v1:<charge>:<cents>:<asset>:<units>`, and each payment `ponte:v1:out:<order>:<cents>:USDC:<units>`. The app reads both histories from Solana and only counts transactions paid by Ponte's treasury, so a fake memo sent by anyone else is ignored.
- **Receipt and lock accounts for the way back.** The payer's transaction creates `o<order>`, so an order is charged once; the Pix only goes out after Ponte creates `l<order>`, so it goes out once, even if two requests race.

## Bridge API

The app is one client of these endpoints; any other app can call them the same way.

| Direction | Call | What it does |
| --- | --- | --- |
| Pix in | `POST /api/charge {brl, asset, wallet, shop?, note?}` | Locks the quote and returns the Pix QR and copy-and-paste code |
| Pix in | `GET /api/charge?id=` | Status; settles on Solana as soon as the Pix is paid |
| Pix in | `POST /api/webhook` | Asaas calls it when the Pix lands (token checked) |
| Pix out | `POST /api/payout?action=quote {brl, key, wallet}` | Locks the quote; returns an encrypted order token |
| Pix out | `POST /api/payout?action=prepare {token}` | Returns the transaction message for the payer to sign |
| Pix out | `POST /api/payout?action=submit {token, message, signature}` | Sends the USDC, then the Pix (or the refund) |
| Pix out | `GET /api/payout?token=` | Status, read from Solana |
| Both | `GET /api/caixa?wallet=` | Sales and payments of a wallet, read from Solana |

## No database

A charge's locked quote (wallet, asset, amount, price, fee, expiry) is stored in the Pix charge itself, in Asaas' `externalReference` field. A payment order travels as an encrypted token. The settlement state is on-chain (receipts, locks and memos). The whole backend is stateless serverless functions.

## Security

- Secrets (Asaas key, treasury key, CoinGecko key, RPC URL) live only in server environment variables.
- The webhook checks the `asaas-access-token` header in constant time, then re-fetches the payment from Asaas before paying anything.
- The amount paid must match the locked quote. Amounts always round in the direction that never makes Ponte pay more than it receives (down for what the shop gets, up for what a payer sends).
- On the way back, the server only co-signs a transaction that is byte-for-byte the one built from the encrypted order, after verifying the payer's signature; the order token is authenticated (AES-256-GCM), so it cannot be edited.
- The browser test wallet exists for devnet testing only; its key never leaves the device.
- Charge IDs are validated (`pay_` + alphanumerics) before they touch any seed or URL.
- Rate limits per IP on charges and status checks; charge size between R$ 5 and R$ 1,000 on devnet.
- The "simulate customer payment" button only exists while `ASAAS_ENV=sandbox`.

## From prototype to production

In production the two directions also balance each other: reais received from Pix sales fund the Pix payouts, and USDC received from payers funds the shops' settlements; the treasury only rebalances the difference.

Converting reais into crypto for third parties is regulated in Brazil: since February 2026 it requires Central Bank authorization (virtual asset service provider, Resolutions BCB 519–521). The production path is to run Ponte on a licensed partner's rails (Pix in, USDC out on Solana) while Ponte owns the product, the merchant relationship and the pricing, and to seek its own license as volume grows. The Pix provider sits behind one small module (`server/asaas.mjs`), so swapping it is contained.

## Run it

```bash
npm install
npm test                     # 48 tests: quotes, references, settlement and payouts on LiteSVM, the API routes
npm run demo                 # fully offline demo at http://localhost:5174 (fake Pix + LiteSVM)
DEMO_WALLET=<address> npm run demo   # same, with a week of example sales for that wallet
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
server/payout.mjs    the way back: encrypted order, payer-signed USDC transfer, lock, Pix via Asaas, refund
server/caixa.mjs     sales history read from Solana
server/desc.mjs      shop name and item stored in the Pix charge description
server/handlers.mjs  /api/quote, /api/charge, /api/simulate, /api/webhook, /api/caixa, /api/pay, /api/wallet, /api/history, /api/payout, /api/health
src/                 the app (React, installable as a PWA), Portuguese and English
test/                tests on LiteSVM
```

## Built during the hackathon

Ponte is a new project, started on December 9, 2026 for the CoinGecko × Superteam Long Tail hackathon (Consumer Apps track). All code in this repository was written during the hackathon. The demo video was recorded on the live app, and the Solana transactions in it are real devnet transactions.

Third-party components: CoinGecko API, Asaas Pix API (sandbox), Solana web3.js, SPL Token, React, Vite, LiteSVM.
