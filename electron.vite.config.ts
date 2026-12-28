import react from '@vitejs/plugin-react'
import { defineConfig } from 'electron-vite'
import { loadEnv } from 'vite'

// App registrations are read from .env.local at build time and never committed.
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'EASYTRANSFER_')
  const names = ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'DROPBOX_APP_KEY', 'DROPBOX_APP_SECRET']
  const define = Object.fromEntries(names.map((n) => [`__${n}__`, JSON.stringify(env[`EASYTRANSFER_${n}`] ?? '')]))
  return {
    main: { define },
    // A sandboxed window needs its preload script as a single CommonJS file.
    preload: { build: { rollupOptions: { output: { format: 'cjs', entryFileNames: '[name].cjs' } } } },
    renderer: { plugins: [react()] }
  }
})
