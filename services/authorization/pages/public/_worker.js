// Production-only Pages ingress for a private Worker. No DNS lookup, redirect
// following or reverse proxy target is derived from an incoming request.
const auth = 'https://auth.openstudio.org.in'
const studio = 'https://studio.openstudio.org.in'
const android = 'https://appassets.androidplatform.net'
const desktop = 'https://desktop.openstudio.invalid'

function reject(status) {
  return new Response(null, {status, headers:{
    'Cache-Control':'private, no-store',
    'Referrer-Policy':'no-referrer',
    'X-Robots-Tag':'noindex, nofollow',
    'X-Content-Type-Options':'nosniff',
  }})
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url)
    if (url.origin !== auth) return reject(404)
    const origin = request.headers.get('origin')
    const method = request.method
    if (origin === desktop || request.headers.has('X-OpenStudio-Client')) {
      // Native POSTs have no cookie or CORS flow. Browser authorization
      // continues on the existing PIN form and provider callback routes.
      if (origin !== desktop || request.headers.get('X-OpenStudio-Client') !== 'desktop-v1'
          || request.headers.has('Cookie') || method !== 'POST' || url.search
          || !/^\/v1\/(start|token|disconnect)$/.test(url.pathname)) return reject(403)
      if (env.DESKTOP_PRIVATE_PILOT !== 'true' || env.WEB_PILOT_ONLY !== 'false') return reject(503)
    } else if (/^\/v1\/(start|token|disconnect|android)$/.test(url.pathname)) {
      if (origin !== studio && origin !== android) return reject(403)
      if (url.pathname === '/v1/android' && origin !== android) return reject(403)
      if (method !== 'POST' && method !== 'OPTIONS') return reject(405)
      if (url.search) return reject(400)
      // Explicitly allow the packaged origin on this ingress. The private
      // Worker separately enforces provider and account eligibility.
      if ((env.WEB_PILOT_ONLY !== 'false' || env.ANDROID_PRIVATE_PILOT !== 'true')
          && origin === android && method === 'POST'
          && url.pathname !== '/v1/disconnect') {
        const response = reject(503)
        response.headers.set('Access-Control-Allow-Origin',android)
        response.headers.set('Vary','Origin')
        return response
      }
    } else {
      // The PIN form must originate here. A browser returning from the
      // provider uses a top-level GET, normally without an Origin header.
      if (origin !== null && origin !== auth) return reject(403)
      if (/^\/connect\/[A-Za-z0-9_-]{43}$/.test(url.pathname)) {
        if (method === 'POST' && origin !== auth) return reject(403)
        if (method !== 'GET' && method !== 'POST') return reject(405)
        if (url.search) return reject(400)
      } else if (/^\/oauth\/callback\/(google|huggingface)$/.test(url.pathname)
              || url.pathname === '/connected' || url.pathname === '/declined') {
        if (method !== 'GET') return reject(405)
      } else return reject(404)
    }
    try {
      // Forward the original request with its Cloudflare client IP, Origin,
      // cookie and stream intact. The binding preserves the Worker's 303s.
      if (env.AUTH) return await env.AUTH.fetch(request)
    } catch {
      // Never echo a binding exception that could include callback details.
    }
    return reject(503)
  }
}
