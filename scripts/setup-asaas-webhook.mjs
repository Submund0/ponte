// Cadastra no Asaas o webhook que avisa a Ponte quando um Pix é pago.
// Uso:  node scripts/setup-asaas-webhook.mjs https://SEU-APP.vercel.app
// Lê ASAAS_API_KEY do .env.local; gera ASAAS_WEBHOOK_TOKEN se não existir (e grava no .env.local).
// O webhook é opcional: sem ele, a tela da loja confere o pagamento a cada 3 s e liquida do mesmo jeito.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { asaasBase } from "../server/asaas.mjs";

const ENV = ".env.local";
const text = existsSync(ENV) ? readFileSync(ENV, "utf8") : "";
const env = Object.fromEntries(text.split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
const site = (process.argv[2] || "").replace(/\/+$/, "");
if (!/^https:\/\/[^/]+$/.test(site)) { console.error("Passe o endereço do app: node scripts/setup-asaas-webhook.mjs https://seu-app.vercel.app"); process.exit(1); }
if (!env.ASAAS_API_KEY) { console.error("Falta ASAAS_API_KEY no .env.local"); process.exit(1); }

let token = env.ASAAS_WEBHOOK_TOKEN;
if (!token) {
  token = randomBytes(24).toString("base64url") + "Pt9";
  writeFileSync(ENV, text.replace(/\n*$/, "\n") + `ASAAS_WEBHOOK_TOKEN=${token}\n`, { mode: 0o600 });
  console.log("Token do webhook gerado e salvo em .env.local (coloque também na Vercel).");
}

const r = await fetch(asaasBase(env) + "/webhooks", {
  method: "POST",
  headers: { "content-type": "application/json", accept: "application/json", access_token: env.ASAAS_API_KEY, "user-agent": "ponte/1.0" },
  body: JSON.stringify({
    name: "Ponte · Pix pago",
    url: `${site}/api/webhook`,
    email: env.ASAAS_WEBHOOK_EMAIL || undefined,
    enabled: true,
    interrupted: false,
    apiVersion: 3,
    authToken: token,
    sendType: "SEQUENTIALLY",
    events: ["PAYMENT_RECEIVED", "PAYMENT_CONFIRMED"],
  }),
});
const j = await r.json().catch(() => ({}));
if (!r.ok) { console.error("O Asaas recusou:", j?.errors?.map((e) => e.description).join("; ") || r.status); process.exit(1); }
console.log("Webhook cadastrado:", j.id, "→", `${site}/api/webhook`);
