import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'
import type { Plugin } from 'vite'
// @ts-expect-error módulo JS do servidor (sem tipos)
import * as h from './server/handlers.mjs'

/** Em desenvolvimento, as rotas /api/* rodam aqui mesmo (as chaves ficam só no servidor). */
function api(env: Record<string, string>): Plugin {
  const routes: Record<string, any> = {
    '/api/quote': h.quoteHandler, '/api/charge': h.chargeHandler, '/api/simulate': h.simulateHandler,
    '/api/webhook': h.webhookHandler, '/api/caixa': h.caixaHandler, '/api/health': h.healthHandler,
    '/api/pay': h.payHandler, '/api/wallet': h.walletHandler, '/api/history': h.historyHandler, '/api/payout': h.payoutHandler,
  }
  return {
    name: 'ponte-api',
    configureServer(server) {
      for (const [path, fn] of Object.entries(routes)) {
        server.middlewares.use(path, (req, res) => { req.url = path + (req.url ?? ''); fn(req, res, env) })
      }
    },
  }
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '') // sem prefixo VITE_: nada disso vai para o navegador
  return { plugins: [react(), api(env)] }
})
