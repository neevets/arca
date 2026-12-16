import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createHash } from 'node:crypto'
import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

const { version } = JSON.parse(
  readFileSync(resolve(import.meta.dirname, 'package.json'), 'utf8'),
) as {
  version: string
}

/**
 * Browser version only: links the home-screen manifest and icons, and emits the service
 * worker with the list of built files it keeps for opening without a connection.
 */
function installable(): Plugin {
  return {
    name: 'arca-installable',
    apply: 'build',
    transformIndexHtml: () => [
      { tag: 'link', attrs: { rel: 'manifest', href: '/manifest.webmanifest' }, injectTo: 'head' },
      { tag: 'link', attrs: { rel: 'icon', href: '/icons/favicon-32.png' }, injectTo: 'head' },
      {
        tag: 'link',
        attrs: { rel: 'apple-touch-icon', href: '/icons/apple-touch-icon.png' },
        injectTo: 'head',
      },
      {
        tag: 'meta',
        attrs: { name: 'apple-mobile-web-app-title', content: 'Arca' },
        injectTo: 'head',
      },
      { tag: 'meta', attrs: { name: 'mobile-web-app-capable', content: 'yes' }, injectTo: 'head' },
      {
        tag: 'meta',
        attrs: { name: 'apple-mobile-web-app-capable', content: 'yes' },
        injectTo: 'head',
      },
      {
        tag: 'meta',
        attrs: { name: 'apple-mobile-web-app-status-bar-style', content: 'default' },
        injectTo: 'head',
      },
      {
        tag: 'meta',
        attrs: { name: 'theme-color', content: '#fafafa', media: '(prefers-color-scheme: light)' },
        injectTo: 'head',
      },
      {
        tag: 'meta',
        attrs: { name: 'theme-color', content: '#0f0f11', media: '(prefers-color-scheme: dark)' },
        injectTo: 'head',
      },
    ],
    generateBundle(_options, bundle) {
      const files = Object.keys(bundle)
        .filter((f) => f.startsWith('assets/'))
        .sort()
        .map((f) => `/${f}`)
      const version = createHash('sha256').update(files.join('\n')).digest('hex').slice(0, 12)
      const template = readFileSync(
        resolve(import.meta.dirname, 'web-sw/service-worker.js'),
        'utf8',
      )
      this.emitFile({
        type: 'asset',
        fileName: 'sw.js',
        source: template
          .replace("'__VERSION__'", JSON.stringify(version))
          .replace('__PRECACHE__', JSON.stringify(files)),
      })
    },
  }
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
  plugins: [react(), tailwindcss(), ...(mode === 'web' ? [installable()] : [])],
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
