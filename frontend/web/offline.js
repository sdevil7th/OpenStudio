// Injected at build time. Never cache arbitrary requests or session files.
const files = __STUDIO_FILES__
const key = 'openstudio-shell-' + __STUDIO_HASH__
self.addEventListener('install', event => {
  event.waitUntil(caches.open(key).then(async cache => {
    // Pages redirects /index.html to /. Navigation requests reject a cached
    // redirected Response. Fetch the canonical URL and retain our stable key.
    const home = await fetch('/', { cache: 'reload', redirect: 'error' })
    if (!home.ok || !home.headers.get('Content-Type')?.includes('text/html'))
      throw Error('Studio homepage unavailable')
    await cache.put('/index.html', home)
    await cache.addAll(files.filter(path => path !== '/index.html'))
  }))
})
// Let the previous worker finish serving existing tabs, including active takes.
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys()
    await Promise.all(keys.filter(k => k.startsWith('openstudio-shell-') && k !== key).map(k => caches.delete(k)))
    await self.clients.claim()
  })())
})
self.addEventListener('fetch', event => {
  const { request } = event
  const url = new URL(request.url)
  if (request.method !== 'GET' || url.origin !== self.location.origin || url.search) return
  const path = url.pathname === '/' ? '/index.html' : url.pathname
  if (!files.includes(path)) return
  // A transient cache backend error should behave like a missing asset.
  // Forward the original, allowlisted application request at most once.
  event.respondWith((async () => {
    try {
      const cached = await (await caches.open(key)).match(path)
      if (cached) return cached
    } catch { /* Cache storage can become unavailable after installation. */ }
    return fetch(request)
  })())
})
