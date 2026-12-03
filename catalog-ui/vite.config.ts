import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'

export default defineConfig(({ mode }) => {
  // The UI calls /api/...; the proxy forwards those calls to catalog-api
  // (which has no /api prefix), so the browser only talks to one origin.
  const env = loadEnv(mode, '.', '')
  const apiTarget = env.API_PROXY_TARGET ?? 'http://127.0.0.1:3000'
  const api = {
    '/api': {
      target: apiTarget,
      rewrite: (path: string) => path.replace(/^\/api/, ''),
    },
  }
  return {
    plugins: [react(), tailwindcss()],
    server: { host: '127.0.0.1', port: 5173, strictPort: true, proxy: api },
    preview: { host: '127.0.0.1', port: 4173, strictPort: true, proxy: api },
  }
})
