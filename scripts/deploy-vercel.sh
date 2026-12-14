#!/usr/bin/env bash
# Publica a Ponte na Vercel e copia as variáveis do .env.local para o projeto (sem mostrar os segredos na tela).
# Uso:  bash scripts/deploy-vercel.sh
set -euo pipefail
cd "$(dirname "$0")/.."
command -v vercel >/dev/null || { echo "Instale a CLI da Vercel: npm i -g vercel"; exit 1; }
[ -f .env.local ] || { echo "Falta o .env.local (rode node scripts/setup-devnet.mjs e preencha a ASAAS_API_KEY)"; exit 1; }

vercel link --yes >/dev/null
VARS="ASAAS_ENV ASAAS_API_KEY ASAAS_WEBHOOK_TOKEN TREASURY_SECRET_KEY USDC_MINT COINGECKO_API_KEY COINGECKO_PLAN RPC_URL FEE_BPS MIN_BRL_CENTS MAX_BRL_CENTS"
for k in $VARS; do
  v=$(grep -E "^$k=" .env.local | head -1 | cut -d= -f2- || true)
  [ -z "$v" ] && continue
  vercel env rm "$k" production --yes >/dev/null 2>&1 || true
  printf '%s' "$v" | vercel env add "$k" production >/dev/null
  echo "  $k: ok"
done
vercel deploy --prod --yes
