import { defineConfig } from 'vite'
import tailwind from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { resolve } from 'node:path'

const root = import.meta.dirname
const headers = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
}
const icons = ['icon-32x32.png', 'apple-touch-icon.png', 'android-chrome-192x192.png', 'android-chrome-512x512.png']

export default defineConfig({
  root, publicDir: 'static',
  server: { port: 5194, strictPort: true, headers, fs: { allow: [resolve(root, '..'), resolve(root, '../../resources/models/basic_pitch_nmp.onnx')] } },
  preview: { port: 4194, strictPort: true, headers: {
    ...headers,
    'Content-Security-Policy': readFileSync(resolve(root, 'static/_headers'), 'utf8')
      .split('Content-Security-Policy: ')[1].split('\n')[0],
  } },
  worker: { format:'iife', rolldownOptions:{output:{codeSplitting:false}} },
  build: { outDir: '../dist-web', emptyOutDir: true, assetsInlineLimit: 0 },
  plugins: [react(), tailwind(), {
    name: 'openstudio-offline',
    configurePreviewServer(server) {
      // Match the static host for content-hashed workers and WASM. WebKit may reject
      // cross-origin-isolated worker revalidation if a 304 omits matching headers.
      server.middlewares.use((req, res, next) => {
        if (req.url?.startsWith('/assets/')) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable')
        next()
      })
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const name = req.url?.slice(1)
        if (!name || !icons.includes(name)) return next()
        res.setHeader('Content-Type', 'image/png')
        res.end(readFileSync(resolve(root, '../public', name)))
      })
    },
    generateBundle() {
      for (const fileName of icons) this.emitFile({ type: 'asset', fileName, source: readFileSync(resolve(root, '../public', fileName)) })
      this.emitFile({ type: 'asset', fileName: 'licenses.txt', source: [
        '../THIRD_PARTY_NOTICES.txt', './process/nam-notices.txt', './sync/direct/huggingface-notices.txt',
        '../../thirdparty/basic-pitch/NOTICE', '../../thirdparty/basic-pitch/LICENSE',
        '../../resources/models/basic_pitch_nmp.provenance.json',
      ].map(path => readFileSync(resolve(root, path), 'utf8')).join('\n\n') })
    },
    writeBundle({ dir }) {
      if (!dir) throw Error('No Studio output folder')
      const files = readdirSync(dir, { recursive: true, withFileTypes: true }).filter(entry =>
        entry.isFile() && entry.name !== '_headers' && entry.name !== 'sw.js')
        .map(entry => resolve(entry.parentPath, entry.name).slice(resolve(dir).length)).sort()
      // Cache policy changes require a separate generation even when all
      // application assets match the currently running worker.
      const template = readFileSync(resolve(root, 'offline.js'), 'utf8')
      const hash = createHash('sha256').update(template)
      for (const file of files) hash.update(file).update(readFileSync(dir + file))
      writeFileSync(resolve(dir, 'sw.js'), template
        .replace('__STUDIO_FILES__', JSON.stringify(files)).replace('__STUDIO_HASH__', JSON.stringify(hash.digest('hex'))))
    },
  }],
})
