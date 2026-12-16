import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

const { version } = JSON.parse(
  readFileSync(resolve(import.meta.dirname, 'package.json'), 'utf8'),
) as {
  version: string
}

// The desktop shell (src-tauri) loads the built files from dist/. `--mode web` builds the
// browser version into dist-web/, with the engine compiled to WebAssembly (pnpm build:wasm).
export default defineConfig(({ mode }) => ({
  resolve: {
    alias: {
      '@shared': resolve(import.meta.dirname, 'src/shared'),
      '@web-engine': resolve(import.meta.dirname, 'src/web/pkg/arca_web.js'),
      '@': resolve(import.meta.dirname, 'src'),
    },
  },
  define: { __ARCA_VERSION__: JSON.stringify(version) },
  plugins: [react(), tailwindcss()],
  clearScreen: false,
  server: { port: 5173, strictPort: true, host: '127.0.0.1' },
  worker: { format: 'es' },
  // Files only the browser version serves as they are (the page Google returns to).
  publicDir: mode === 'web' ? 'web-public' : false,
  build: {
    outDir: mode === 'web' ? 'dist-web' : 'dist',
    emptyOutDir: true,
    target: 'es2022',
    sourcemap: false,
  },
}))
