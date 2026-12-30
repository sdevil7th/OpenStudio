// Read-only rehearsal for trusted local Studio builds. Never accepts a network URL.
// node tools/platform/static_release.mjs frontend/dist-web [--previous /path/to/earlier/dist-web]
// node --test tools/platform/static_release.test.mjs
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { lstatSync, readFileSync, readdirSync } from 'node:fs'
import { join, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'

const source = path => readFileSync(new URL('../../frontend/' + path, import.meta.url))
const iconSizes = { 'icon-32x32.png': 32, 'apple-touch-icon.png': 180,
  'android-chrome-192x192.png': 192, 'android-chrome-512x512.png': 512 }
const required = ['_headers', 'sw.js', 'manifest.webmanifest', 'licenses.txt', 'index.html', ...Object.keys(iconSizes)]
const secrets = /-----BEGIN [\w ]*PRIVATE KEY-----|(?:AKIA|ASIA)[A-Z0-9]{16}|(?:gh[pousr]|hf|sk_live)_[\w-]{20,}|(?:client_?secret|api_?key|access_?token|service_?role_?key)["']?\s*[:=]\s*["'][^"']{8,}/i
const trackers = /sendBeacon\s*\(|gtag\s*\(|google-analytics\.com|googletagmanager\.com|sentry\.io|posthog\.com|mixpanel\.com|plausible\.io|cloudflareinsights\.com|(?:fetch|import|WebSocket|EventSource|Worker)\s*\(\s*["'\x60](?:[\w+.-]+:)?\/\//i

function permitted(path) {
  assert.ok(required.includes(path.slice(1)) || /^\/assets\/[\w.-]+-[\w-]{8}\.(?:css|js|wasm|onnx)$/.test(path),
    'Unexpected asset (only checked application files may ship)')
}

export function readBundle(folder) {
  const dir = resolve(folder)
  assert.ok(lstatSync(dir).isDirectory(), 'Use a local build directory')
  const files = new Map()
  for (const entry of readdirSync(dir, { withFileTypes: true, recursive: true })) {
    const path = join(entry.parentPath, entry.name)
    const name = path.slice(dir.length).split(sep).join('/')
    if (entry.isDirectory() && name === '/assets') continue
    assert.ok(entry.isFile(), 'Unexpected directory or link in build')
    permitted(name)
    files.set(name, readFileSync(path))
  }
  return files
}

export function shell(files) {
  const paths = [...files.keys()].filter(path => path !== '/sw.js' && path !== '/_headers').sort()
  const template = source('web/offline.js').toString()
  const hash = createHash('sha256').update(template)
  for (const path of paths) hash.update(path).update(files.get(path))
  const digest = hash.digest('hex')
  const worker = template.replace('__STUDIO_FILES__', JSON.stringify(paths))
    .replace('__STUDIO_HASH__', JSON.stringify(digest))
  return { paths, digest, worker }
}

export function verify(files, prior = false) {
  for (const path of files.keys()) permitted(path)
  for (const name of required) assert.ok(files.get('/' + name)?.length, 'Missing /' + name)
  const { paths, digest, worker } = shell(files)
  assert.ok(files.get('/sw.js').toString() === worker, 'Service worker, file list or SHA-256 differs from this build')
  const headers = files.get('/_headers').toString()
  const allowed = "connect-src 'self' https://auth.openstudio.org.in https://www.googleapis.com https://huggingface.co https://cas-server.xethub.hf.co https://cas-bridge.xethub.hf.co https://transfer.xethub.hf.co https://us.aws.cdn.hf.co https://us.gcp.cdn.hf.co https://cdn-lfs-us-1.hf.co;"
  const rules = source('web/static/_headers').toString()
  // Only the rollback artifact may use the exact pre-picture policy.
  // No prior or current version can enable remote media or a new origin.
  const prePicture=rules.replace("media-src 'self' blob:; ", '')
  const allowedPolicies=prior?[rules,prePicture]:[rules]
  const legacy=prior && allowedPolicies.some(policy=>headers===policy.replace(allowed,"connect-src 'self';"))
  assert.ok(allowedPolicies.includes(headers)||legacy, 'Static host headers differ from source')
  for (const rule of ['Cross-Origin-Opener-Policy: same-origin', 'Cross-Origin-Embedder-Policy: require-corp',
    'Permissions-Policy: microphone=(self), camera=(), geolocation=()', 'Referrer-Policy: no-referrer',
    'X-Content-Type-Options: nosniff', legacy ? "connect-src 'self';" : allowed, "script-src 'self' 'wasm-unsafe-eval';",
    "worker-src 'self';", "frame-ancestors 'none';", '/sw.js\n  Cache-Control: no-cache',
    '/index.html\n  Cache-Control: no-cache', '/assets/*\n  Cache-Control: public, max-age=31536000, immutable']) {
    assert.ok(headers.includes(rule), 'Missing header rule ' + rule)
  }
  assert.ok(files.get('/manifest.webmanifest').equals(source('web/static/manifest.webmanifest')), 'Install manifest differs from source')
  const manifest = JSON.parse(files.get('/manifest.webmanifest'))
  assert.ok(manifest.id === '/' && manifest.scope === '/' && manifest.start_url === '/' &&
    manifest.display === 'standalone' && manifest.name === 'OpenStudio' && manifest.icons.length === 2, 'Install manifest changed')
  for (const [name, size] of Object.entries(iconSizes)) {
    const bytes = files.get('/' + name)
    assert.ok(bytes.equals(source('public/' + name)) && bytes.readUInt32BE(16) === size &&
      bytes.readUInt32BE(20) === size, 'Unexpected icon ' + name)
    if (size >= 192) assert.ok(manifest.icons.some(icon => icon.src === '/' + name &&
      icon.type === 'image/png' && icon.sizes === size + 'x' + size), 'Manifest icon missing ' + name)
  }
  const html = files.get('/index.html').toString()
  assert.ok(html.includes('href="/manifest.webmanifest"') && html.includes('href="/apple-touch-icon.png"') &&
    html.includes('href="/icon-32x32.png"') && /<script [^>]*src="\/assets\/[^"]+\.js"/.test(html) &&
    /<link [^>]*href="\/assets\/[^"]+\.css"/.test(html), 'Incomplete HTML shell')
  for (const [, ref] of html.matchAll(/\b(?:src|href)\s*=\s*["']([^"']*)["']/gi)) {
    assert.ok(paths.includes(ref), 'HTML loads a missing or external asset')
  }
  for (const path of paths) {
    if (path.endsWith('.onnx')) {
      assert.match(path, /^\/assets\/basic_pitch_nmp-[\w-]{8}\.onnx$/, 'Unapproved model')
      const model = source('../resources/models/basic_pitch_nmp.onnx')
      const provenance = JSON.parse(source('../resources/models/basic_pitch_nmp.provenance.json'))
      assert.ok(model.equals(files.get(path)) && model.length === provenance.sizeBytes &&
        createHash('sha256').update(model).digest('hex') === provenance.sha256, 'Basic Pitch model differs from source')
      const notices = files.get('/licenses.txt').toString()
      assert.ok([provenance.copyright, provenance.license, provenance.sha256].every(item => notices.includes(item)),
        'Basic Pitch provenance missing in licenses.txt')
    }
    if (!/\.(?:js|css|html|webmanifest|txt)$/.test(path)) continue
    const text = files.get(path).toString()
    // Keep raw source out of failures. This is a smoke check, not a credential audit.
    // Hub 2.19.0 embeds the same SHA-256 WASM data URI as its reviewed
    // vendor/hash-wasm/sha256.js. Its base64 happens to contain AKIA/ASIA.
    // Check the entire payload before excluding those bytes from text scans.
    const payload = path.startsWith('/assets/cloud.worker-') || path.startsWith('/assets/sha256-wrapper-')
      ? text.replace(/data:application\/octet-stream;base64,([a-zA-Z0-9+/=]+)/g, (_,bytes)=>{
        assert.equal(createHash('sha256').update(bytes).digest('hex'),
          '4778abab242206d703a83904528976b359c619bfb5dc8b08032db3b6bfbbedc8','Unreviewed Hub hash module')
        return '[pinned hash module]'
      }) : text
    assert.ok(!secrets.test(payload), 'Possible credential in ' + path)
    if (path === '/licenses.txt') continue
    // Only the two authentication callers may contain this exact literal
    // request prefix. Keep the network/telemetry check on the remaining code.
    const inspected = /^\/assets\/(?:cloud\.worker|index)-[\w-]{8}\.js$/.test(path)
      ? text.replace(/\bfetch\((["'`])https:\/\/auth\.openstudio\.org\.in\/v1\/\1\+/g,'brokerCall(') : text
    assert.ok(!trackers.test(inspected), 'Telemetry or external request in ' + path)
    if (path.endsWith('.css')) assert.ok(!/(?:url\(\s*|@import\s+)["']?(?:https?:)?\/\//i.test(text), 'Remote stylesheet asset')
    for (const [, ref] of text.matchAll(/["'\x60](\/assets\/[\w.-]+)["'\x60]/g))
      assert.ok(paths.includes(ref), 'Broken asset reference in ' + path)
  }
  return { files, paths, digest }
}

export function syntheticPrevious({ files }) {
  const previous = new Map(files)
  previous.set('/index.html', Buffer.concat([previous.get('/index.html'), Buffer.from('\n<!-- Previous rehearsal shell -->\n')]))
  previous.set('/sw.js', Buffer.from(shell(previous).worker))
  return verify(previous)
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const args = process.argv.slice(2)
  assert.ok(args.length === 1 || (args.length === 3 && args[1] === '--previous'),
    'Usage: node tools/platform/static_release.mjs frontend/dist-web [--previous <prior-dist-web>]')
  const candidate = verify(readBundle(args[0]))
  const previous = args[2] ? verify(readBundle(args[2]), true) : syntheticPrevious(candidate)
  assert.notEqual(previous.digest, candidate.digest, 'Use two distinct shells')
  const { rehearse } = await import('./static_browser.mjs')
  await rehearse(previous, candidate)
  console.log(JSON.stringify({ status: 'pass', candidate: candidate.digest, prior: previous.digest,
    priorType: args[2] ? 'supplied' : 'synthetic HTML revision of candidate', cachedFiles: candidate.paths.length,
    checks: ['static policy', 'Chromium loopback', 'offline cache bytes', 'update', 'rollback', 'session and audio recovery'] }, null, 2))
}
