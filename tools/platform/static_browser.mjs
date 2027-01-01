// Exercise the built service worker in a new, disposable Chromium context.
// No production origin or user profile is involved. The server serves only verified in-memory assets.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { extname } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
const { chromium } = createRequire(new URL('../../frontend/package.json', import.meta.url))('playwright')
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png',
  '.wasm': 'application/wasm', '.webmanifest': 'application/manifest+json', '.txt': 'text/plain' }

export function serve(bundle, req, res) {
  const path = req.url === '/' ? '/index.html' : req.url
  const bytes = bundle.files.get(path)
  if (req.method !== 'GET' || !bytes || path === '/_headers') return res.writeHead(404).end()
  let applies = false
  for (const line of bundle.files.get('/_headers').toString().split('\n')) {
    if (line.startsWith('/')) applies = line === path || (line.endsWith('*') && path.startsWith(line.slice(0, -1)))
    else if (applies && line.trim()) {
      const breakAt = line.indexOf(':')
      res.setHeader(line.slice(0, breakAt).trim(), line.slice(breakAt + 1).trim())
    }
  }
  res.setHeader('Content-Type', types[extname(path)] ?? 'application/octet-stream')
  res.end(bytes)
}

function fixture(name, amplitude) {
  // A one-second mono 48 kHz PCM test impulse. No microphone or user content.
  const bytes = Buffer.alloc(44 + 96000)
  bytes.write('RIFF', 0)
  bytes.writeUInt32LE(bytes.length - 8, 4)
  bytes.write('WAVEfmt ', 8)
  bytes.writeUInt32LE(16, 16)
  bytes.writeUInt16LE(1, 20)
  bytes.writeUInt16LE(1, 22)
  bytes.writeUInt32LE(48000, 24)
  bytes.writeUInt32LE(96000, 28)
  bytes.writeUInt16LE(2, 32)
  bytes.writeUInt16LE(16, 34)
  bytes.write('data', 36)
  bytes.writeUInt32LE(96000, 40)
  bytes.writeInt16LE(amplitude, 556)
  return { name, mimeType: 'audio/wav', buffer: bytes }
}

async function savedProject(page, expectedCount) {
  await page.locator('.audio-clip').nth(expectedCount - 1).waitFor()
  assert.equal(await page.locator('.audio-clip').count(), expectedCount)
  const project = await page.evaluate(async () => {
    const request = req => new Promise((resolve, reject) => {
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error)
    })
    const db = await request(indexedDB.open('openstudio-workspace'))
    try {
      const tx = db.transaction(['info', 'audio'], 'readonly')
      const [head, keys, audio] = await Promise.all([request(tx.objectStore('info').get('head')),
        request(tx.objectStore('audio').getAllKeys()), request(tx.objectStore('audio').getAll())])
      const hashes = await Promise.all(audio.map(async ([pcm], index) =>
        [keys[index], [...new Uint8Array(await crypto.subtle.digest('SHA-256', pcm))]]))
      return { head, hashes }
    } finally {
      db.close()
    }
  })
  assert.equal(project.hashes.length, expectedCount)
  assert.equal(project.head.doc.tracks.length, expectedCount)
  return project
}

async function waitForWorker(page, predicate, arg) {
  const deadline = performance.now() + 15000
  while (!(await page.evaluate(predicate, arg))) {
    assert.ok(performance.now() < deadline, 'Service worker transition timed out')
    await delay(75)
  }
}

async function cachedShell(page, bundle) {
  const key = 'openstudio-shell-' + bundle.digest
  await waitForWorker(page, async wanted => {
    const keys = (await caches.keys()).filter(k => k.startsWith('openstudio-shell-'))
    return navigator.serviceWorker.controller && keys.length === 1 && keys[0] === wanted
  }, key)
  assert.equal(await page.evaluate(() => self.crossOriginIsolated), true)
  const found = await page.evaluate(async key => {
    const store = await caches.open(key)
    const requests = await store.keys()
    return Promise.all(requests.map(async request => {
      const data = await (await store.match(request)).arrayBuffer()
      return [request.url.slice(location.origin.length),
        [...new Uint8Array(await crypto.subtle.digest('SHA-256', data))]]
    }))
  }, key)
  assert.deepEqual(found.map(([path]) => path).sort(), bundle.paths)
  for (const [path, hash] of found)
    assert.deepEqual(hash, [...createHash('sha256').update(bundle.files.get(path)).digest()], 'Bad cache entry ' + path)
}

async function offlineReopen(page) {
  const response = await page.reload()
  assert.ok(response?.ok() && response.fromServiceWorker(), 'The app did not reopen from its offline shell')
  // Chromium's renderer can still report navigator.onLine during request interception.
  // Require real uncached requests to reject while the loopback server drops connections.
  const leaked = await page.evaluate(async () => {
    for (const [path, method] of [['/index.html?session=test', 'GET'], ['/private.osproj', 'GET'], ['/index.html', 'POST']]) {
      try {
        await fetch(path, { method })
        return true
      } catch {
        // Requests outside the shell must fail when disconnected.
      }
    }
    return false
  })
  assert.equal(leaked, false, 'Worker answered a private or non-GET request')
}

export async function rehearse(previous, candidate) {
  let current = previous
  let offline = false
  const errors = []
  const server = createServer((req, res) => {
    if (offline) return req.socket.destroy()
    // Pages serves the canonical root and redirects /index.html. A cached
    // redirect response cannot fulfill a browser navigation on reload.
    if (req.url === '/index.html') return res.writeHead(308,{Location:'/'}).end()
    serve(current, req, res)
  })
  let browser
  try {
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const origin = 'http://127.0.0.1:' + server.address().port
    browser = await chromium.launch({ args: ['--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'] })
    const context = await browser.newContext()
    context.setDefaultTimeout(15000)
    context.on('page', page => page.on('pageerror', error => errors.push(error.message)))
    await context.route('**/*', route => {
      const url = new URL(route.request().url())
      if (url.origin === origin || url.protocol === 'data:') return route.continue()
      errors.push('External request')
      return route.abort()
    })
    let page = await context.newPage()
    await page.goto(origin)
    await cachedShell(page, previous)
    await page.evaluate(() => caches.open('unrelated-test-data').then(cache => cache.put('/marker', new Response('kept'))))
    offline = true
    await context.setOffline(true)
    await offlineReopen(page)
    await page.getByLabel('Import audio file').setInputFiles(fixture('Before.wav', 4000))
    let saved = await savedProject(page, 1)
    for (const target of [candidate, previous]) {
      current = target
      offline = false
      await context.setOffline(false)
      await page.evaluate(async () => (await navigator.serviceWorker.ready).update().then(() => true))
      await waitForWorker(page, async () => (await navigator.serviceWorker.getRegistration())?.waiting?.state === 'installed')
      // Do not skip waiting or discard an active editing tab during a real update.
      assert.deepEqual(await savedProject(page, saved.hashes.length), saved)
      await page.close()
      page = await context.newPage()
      await page.goto(origin)
      await cachedShell(page, current)
      offline = true
      await context.setOffline(true)
      await offlineReopen(page)
      assert.equal(await page.evaluate(async () => (await caches.match('/marker'))?.text()), 'kept')
      assert.deepEqual(await savedProject(page, saved.hashes.length), saved)
      if (current === candidate) {
        await page.getByLabel('Import audio file').setInputFiles(fixture('After.wav', -4000))
        saved = await savedProject(page, 2)
      }
    }
    assert.deepEqual(errors, [])
    await context.close()
  } finally {
    await browser?.close()
    server.close()
    server.closeAllConnections()
  }
}
