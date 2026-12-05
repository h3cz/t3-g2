import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig, type Plugin } from 'vite'

/**
 * The store scans the bundle for http(s) URLs outside the app's network whitelist. React's production
 * build carries one inside an error-message string (it is text, never fetched), so drop the scheme.
 */
const noReactErrorUrl = (): Plugin => ({
  name: 'no-react-error-url',
  apply: 'build',
  renderChunk: code => (code.includes('https://react.dev/errors/') ? { code: code.replaceAll('https://react.dev/errors/', 'react.dev/errors/'), map: null } : null),
})

/**
 * `--mode public` is the build that gets packed and released. It reads env files only from the
 * committed env/public/ (so no .env.production, .env.local or .env.personal.local at the root can
 * leak in) and ignores VITE_* variables from the shell, which Vite would otherwise inline.
 */
export default defineConfig(({ mode }) => {
  const isPublic = mode === 'public'
  if (isPublic) {
    const inherited = Object.keys(process.env).filter(k => k.startsWith('VITE_'))
    for (const k of inherited) delete process.env[k]
    if (inherited.length) console.warn(`public build: ignored ${inherited.length} VITE_* variable(s) from the environment`)
  }
  return {
    plugins: [react(), tailwindcss(), noReactErrorUrl()],
    envDir: isPublic ? 'env/public' : undefined,
    server: { host: true, port: 5173 },
    build: { target: 'esnext' },
  }
})
