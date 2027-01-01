// Only authorization traffic belongs here. The client exchanges encrypted
// project bytes directly with the chosen provider. No external dependencies.
const AUTH = 'https://auth.openstudio.org.in'
const STUDIO = 'https://studio.openstudio.org.in'
const ANDROID = 'https://appassets.androidplatform.net'
const DESKTOP = 'https://desktop.openstudio.invalid'
const DRIVE = 'https://www.googleapis.com/auth/drive.file'
const HF = 'openid profile contribute-repos read-billing'
const PAIR_TTL = 600, IDLE_TTL = 30 * 86400
const KEY = /^[A-Za-z0-9_-]{43}$/
const printable = value => typeof value === 'string' && /^[!-~]{1,8192}$/.test(value)
const now = () => Math.floor(Date.now() / 1000)
const encoder = new TextEncoder()
const bytes = text => encoder.encode(text)
const encode = data => btoa(String.fromCharCode(...new Uint8Array(data))).replaceAll('+','-').replaceAll('/','_').replace(/=+$/, '')
const decode = text => Uint8Array.from(atob(text.replaceAll('-','+').replaceAll('_','/')), c => c.charCodeAt(0))
const keyText = value => typeof value === 'string' && KEY.test(value) && encode(decode(value)) === value
const random = () => encode(crypto.getRandomValues(new Uint8Array(32)))
const hash = async value => encode(await crypto.subtle.digest('SHA-256', bytes(value)))

function pairingCode() {
  const values = new Uint32Array(1)
  do crypto.getRandomValues(values)
  while (values[0] >= 4200000000)
  return String(values[0] % 100000000).padStart(8,'0')
}

class Failure extends Error {
  constructor(status) { super('Connection unavailable'); this.status = status }
}
function requireThat(ok, status = 400) { if (!ok) throw new Failure(status) }

function providerConfig(env, name) {
  if (name === 'google') {
    requireThat(env.GOOGLE_STANDARD_TIER === 'true' && printable(env.GOOGLE_CLIENT_ID)
      && /^[\w.-]+\.apps\.googleusercontent\.com$/.test(env.GOOGLE_CLIENT_ID)
      && printable(env.GOOGLE_CLIENT_SECRET), 503)
    return {
      name, title:'Google Drive', scope:DRIVE, client:env.GOOGLE_CLIENT_ID, secret:env.GOOGLE_CLIENT_SECRET,
      authorize:'https://accounts.google.com/o/oauth2/v2/auth',
      token:'https://oauth2.googleapis.com/token',
      issuer:'https://accounts.google.com',
      description:'OpenStudio can work with Drive files you create or select in Studio. Use this for your active project only.'
    }
  }
  requireThat(name === 'huggingface')
  const pkceOnly = env.HF_PUBLIC_PKCE === 'true'
  requireThat(env.HF_PRIVATE_PROJECTS === 'true' && printable(env.HF_CLIENT_ID) &&
    (pkceOnly ? keyText(env.HF_PILOT_NAME_HASH) && !env.HF_CLIENT_SECRET : printable(env.HF_CLIENT_SECRET)), 503)
  return {
    pilot:pkceOnly ? env.HF_PILOT_NAME_HASH : undefined,
    name, title:'Hugging Face', scope:HF, client:env.HF_CLIENT_ID, secret:env.HF_CLIENT_SECRET,
    authorize:'https://huggingface.co/oauth/authorize', token:'https://huggingface.co/oauth/token',
    issuer:'https://huggingface.co',
    description:'OpenStudio checks your profile and payment eligibility, and requests access to storage created by this app. Use your own free private account.'
  }
}

const one = (env, sql, ...args) => env.DB.prepare(sql).bind(...args).first()
async function write(env, sql, ...args) {
  const result = await env.DB.prepare(sql).bind(...args).run()
  requireThat(result.success, 503)
  return result.meta.changes
}

// A record is bound to the device, browser origin, provider and stage.
// The raw capability, code, OAuth verifier and provider tokens are never D1 columns.
async function cipher(env, row) {
  const key = await crypto.subtle.importKey('raw',decode(env.AUTH_MASTER_KEY),'AES-GCM',false,['encrypt','decrypt'])
  const additionalData = bytes(JSON.stringify(['v1',row.device,row.origin,row.provider,row.stage]))
  return { key, additionalData }
}
async function seal(env, row, data) {
  const {key,additionalData} = await cipher(env,row)
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const ciphertext = await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData},key,bytes(JSON.stringify(data)))
  return encode(iv)+'.'+encode(ciphertext)
}
async function open(env, row) {
  const {key,additionalData} = await cipher(env,row)
  const [iv, payload] = row.envelope.split('.')
  const plain = await crypto.subtle.decrypt({name:'AES-GCM',iv:decode(iv),additionalData},key,decode(payload))
  return JSON.parse(new TextDecoder().decode(plain))
}

async function boundedText(message, limit, status) {
  const size = message.headers.get('content-length')
  requireThat(!size || (/^\d+$/.test(size) && Number(size) <= limit),status)
  const reader = message.body?.getReader()
  requireThat(reader, status)
  const buffer = new Uint8Array(limit)
  let cursor = 0
  try {
    for (;;) {
      const {value,done} = await reader.read()
      if (done) break
      requireThat(cursor + value.length <= limit,status)
      buffer.set(value,cursor)
      cursor += value.length
    }
  } finally {
    await reader.cancel().catch(()=>{})
  }
  return new TextDecoder().decode(buffer.subarray(0,cursor))
}

const COMMON = {
  'Cache-Control':'private, no-store',
  'Pragma':'no-cache',
  'Vary':'Origin',
  'Referrer-Policy':'no-referrer',
  'X-Content-Type-Options':'nosniff',
  'X-Frame-Options':'DENY',
  'X-Robots-Tag':'noindex, nofollow',
  'Cross-Origin-Opener-Policy':'same-origin',
  'Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self' https://accounts.google.com https://huggingface.co",
  'Permissions-Policy':'camera=(), microphone=(), geolocation=()',
}
function json(status, body = {}) {
  const headers = { ...COMMON, 'Content-Type':'application/json' }
  if (status === 429 || status === 503) headers['Retry-After'] = '30'
  return new Response(status === 204 ? null : JSON.stringify(body), {status,headers})
}
function redirect(location,cookie) {
  return new Response(null,{status:303,headers:{...COMMON,Location:location,'Set-Cookie':cookie}})
}
function html(status, title, body, form = '') {
  // Only constant strings and validated route IDs appear in these templates.
  return new Response(`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>OpenStudio · ${title}</title>
<style>
*{box-sizing:border-box}body{color-scheme:dark;background:#121212;color:#f3f4f6;margin:0;padding:20px;font:16px/1.5 system-ui,sans-serif}
main{margin:6vh auto;max-width:450px}h1{font-size:25px;line-height:1.25}header{font-weight:700;color:#8fcdff}
p{color:#ced1d6}strong{color:#ffd28e}input,button{display:block;width:100%;padding:13px;border-radius:8px;font:inherit}
input{font:22px monospace;letter-spacing:.1em;background:#1c1c1c;border:1px solid #858585;margin:7px 0 16px}
button{background:#006dc1;color:white;border:0;font-weight:600;cursor:pointer}small{color:#cbcdd1}a{color:#8fcdff}
</style></head><body><main><header>OpenStudio</header><h1>${title}</h1><p>${body}</p>${form}</main></body></html>`,
    {status,headers:{...COMMON,'Content-Type':'text/html; charset=utf-8'}})
}
function pairingPage(config, id, retry = false, matched = false) {
  const controls = matched
    ? '<input type="hidden" name="confirm" value="yes">'
    : `<label for="code">${retry ? 'Incorrect code. Check Studio and try again.' : '8-digit code from Studio'}</label>
<input name="code" id="code" required pattern="[0-9]{8}" inputmode="numeric" minlength="8" maxlength="8" autocomplete="off" spellcheck="false">`
  const page = html(200, 'Connect '+config.title, config.description,`
<p><strong>${matched?'Continue only if you just requested this connection in Studio in this browser.':'Only enter the code shown in your own OpenStudio app.'}</strong> If someone sent you this link or code, close this page.</p>
<p><a href="https://studio.openstudio.org.in/privacy" target="_blank" rel="noopener noreferrer">How Studio handles your data</a></p>
<form method="post" action="/connect/${id}">
${controls}
<button type="submit">Continue to ${config.title}</button></form>
<p><small>To keep sync working, OpenStudio stores an encrypted authorization for this device. No project audio passes through this sign-in service. You can disconnect in Studio.</small></p>`)
  // no-referrer turns the Origin of native form posts into null. Send only
  // the host on this page, never the launch path or pairing identifier.
  page.headers.set('Referrer-Policy','strict-origin')
  return page
}

const cookieName = state => '__Host-openstudio-'+state.slice(0,16)
const cookie = (state,value) => cookieName(state)+'='+value+'; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age='+(value ? PAIR_TTL : 0)
function cookieValue(request,state) {
  const start = cookieName(state)+'='
  const matches = (request.headers.get('cookie') || '').split(';').map(x=>x.trim()).filter(x=>x.startsWith(start))
  return matches.length === 1 ? matches[0].slice(start.length) : ''
}
const callback = (host,name) => host+'/oauth/callback/'+name

// The pinned Workers runtime predates support for redirect: 'error'.
// Never follow provider redirects with credentials. Check response status
// explicitly for both the token exchange and the revocation request.
async function tokenRequest(config, fields, prior = null, android = false) {
  const response = await fetch(config.token, {
    method:'POST', redirect:'manual', signal:AbortSignal.timeout(15000),
    headers:{ 'Content-Type':'application/x-www-form-urlencoded', Accept:'application/json' },
    body:new URLSearchParams({ ...fields, client_id:config.client, ...(config.secret ? {client_secret:config.secret} : {}) }),
  })
  let value
  try { value = JSON.parse(await boundedText(response,32768,503)) }
  catch { throw new Failure(response.status === 429 ? 429 : 503) }
  if (response.status === 429) throw new Failure(429)
  requireThat(response.status === 200, value?.error === 'invalid_grant' ? 401 : value?.error === 'access_denied' ? 403 : 503)
  if (android) {
    // An Android device supplies the grant. Explicitly verify the complete
    // returned scope set before persisting anything, even on renewed consent.
    requireThat(value?.scope === DRIVE,403)
    requireThat(printable(value.refresh_token),428)
  }
  const refresh = value?.refresh_token ?? prior
  requireThat(printable(value?.access_token) && printable(refresh) && value?.token_type?.toLowerCase() === 'bearer'
    && Number.isSafeInteger(value.expires_in) && value.expires_in > 60,403)
  // RFC 6749 permits omitting scope only if unchanged from the request.
  if (value.scope !== undefined) {
    requireThat(typeof value.scope === 'string' && value.scope.trim().split(/\s+/).sort().join(' ') ===
      config.scope.split(' ').sort().join(' '),403)
  }
  return { access:value.access_token, refresh, expires:now()+Math.min(3600,value.expires_in), issued:now() }
}

async function revokeHF(config, refresh) {
  const reply = await fetch('https://huggingface.co/oauth/revoke', {
    method:'POST', redirect:'manual', signal:AbortSignal.timeout(10000),
    headers:{'Content-Type':'application/x-www-form-urlencoded'},
    body:new URLSearchParams({ token:refresh, token_type_hint:'refresh_token',
      client_id:config.client, ...(config.secret ? {client_secret:config.secret} : {}) }),
  })
  await reply.body?.cancel()
  return reply.ok
}
// HF has no Google-style testing audience. Limit public PKCE grants to the
// pilot profile. Never persist or send the profile result to the browser.
async function checkPilot(config, grant) {
  if (!config.pilot) return
  try {
    const reply = await fetch('https://huggingface.co/api/whoami-v2', {
      method:'GET', redirect:'manual', signal:AbortSignal.timeout(10000),
      headers:{Authorization:'Bearer '+grant.access,Accept:'application/json'},
    })
    requireThat(reply.status===200,403)
    const identity=JSON.parse(await boundedText(reply,131072,503))
    requireThat(identity?.type==='user' && printable(identity.name) &&
      await hash(identity.name)===config.pilot,403)
  } catch {
    try { await revokeHF(config,grant.refresh) } catch { /* no local grant is issued */ }
    throw new Failure(403)
  }
}

async function begin(env, host, device, provider, origin) {
  const id = random(), code = pairingCode()
  const record = {device,provider,origin,stage:'new'}
  // A fresh host-only cookie proves that this same browser initiated the
  // exact pending request. A link alone can never replace the pairing PIN.
  const proof = origin === STUDIO ? random() : undefined
  const envelope = await seal(env,record,{code,proof})
  const written = await write(env,
    "INSERT INTO sessions(device,provider,origin,stage,pairing,envelope,expires) VALUES(?,?,?,'new',?,?,?) ON CONFLICT(device) DO NOTHING",
    device,provider,origin,await hash(id),envelope,now()+PAIR_TTL)
  requireThat(written === 1,409)
  const response = json(200,{url:host+'/connect/'+id,code})
  if (proof) response.headers.set('Set-Cookie','__Host-studio-start='+proof+
    '; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age='+PAIR_TTL)
  return response
}

// Desktop sign-in must stay in the private audience throughout pairing,
// including browser callbacks that carry the session only in D1.
function checkDesktopPilot(env,origin,config) {
  if (origin !== DESKTOP) return
  requireThat(env.DESKTOP_PRIVATE_PILOT==='true' && env.WEB_PILOT_ONLY!=='true',503)
  if (config?.name==='huggingface') requireThat(config.pilot,503)
}

async function activate(request,env,host,id) {
  requireThat(['GET','POST'].includes(request.method) && keyText(id))
  const row = await one(env,'SELECT * FROM sessions WHERE pairing=?',await hash(id))
  requireThat(row && row.stage === 'new' && row.expires > now() && row.attempts < 5,403)
  const config = providerConfig(env,row.provider)
  checkDesktopPilot(env,row.origin,config)
  const pending = await open(env,row)
  const cookies = (request.headers.get('cookie') || '').split(';')
    .map(s=>s.trim()).filter(s=>s.startsWith('__Host-studio-start='))
  const matched = row.origin===STUDIO && keyText(pending.proof)
    && cookies.length===1 && cookies[0]==='__Host-studio-start='+pending.proof
  if (request.method === 'GET') return pairingPage(config,id,false,matched)
  requireThat(request.headers.get('origin') === host,403)
  requireThat(request.headers.get('content-type')?.split(';')[0] === 'application/x-www-form-urlencoded')
  const form = new URLSearchParams(await boundedText(request,64,413))
  const code = form.get('code')
  const confirm = form.get('confirm') === 'yes'
  requireThat(form.size === 1 && (confirm || /^\d{8}$/.test(code)))
  // If the user switched profiles or started a second request, show the
  // manual path again. Do not consume an attempt or bless the new browser.
  if (confirm && !matched) return pairingPage(config,id)
  if (!confirm && code !== pending.code) {
    const last = row.attempts >= 4
    const written = await write(env,`UPDATE sessions SET attempts=attempts+1, revision=revision+1,stage=?,
      envelope=? WHERE device=? AND revision=? AND expires>?`,last?'denied':'new',last?null:row.envelope,row.device,row.revision,now())
    requireThat(written === 1 && !last,403)
    return pairingPage(config,id,true)
  }

  const state = random(), browser = random(), verifier = random()
  const destination = new URL(config.authorize)
  destination.search = new URLSearchParams({
    response_type:'code', client_id:config.client, redirect_uri:callback(host,row.provider),
    state, code_challenge:await hash(verifier), code_challenge_method:'S256', scope:config.scope,
    ...(row.provider === 'google' ? {access_type:'offline',prompt:'select_account consent'} : {})
  })
  const envelope = await seal(env,{...row,stage:'pending'},{verifier})
  const written = await write(env,`UPDATE sessions SET stage='pending',pairing=NULL,state=?,browser=?,envelope=?,
    revision=revision+1 WHERE device=? AND revision=? AND expires>?`,await hash(state),await hash(browser),
    envelope,row.device,row.revision,now())
  requireThat(written === 1,403)
  return redirect(destination.href,cookie(state,browser))
}

async function finish(request,env,host,url,provider) {
  const config = providerConfig(env,provider)
  const fields = url.searchParams
  const state = fields.get('state')
  requireThat(request.method === 'GET' && fields.getAll('state').length === 1 && keyText(state),403)
  const browser = cookieValue(request,state)
  requireThat(keyText(browser),403)
  const row = await one(env,'SELECT * FROM sessions WHERE state=? AND browser=? AND provider=?',
    await hash(state),await hash(browser),provider)
  requireThat(row && row.stage === 'pending' && row.expires > now(),403)
  checkDesktopPilot(env,row.origin,config)
  const {verifier} = await open(env,row)
  const written = await write(env,`UPDATE sessions SET stage='exchanging',state=NULL,browser=NULL,envelope=NULL,
    revision=revision+1 WHERE device=? AND revision=? AND expires>?`,row.device,row.revision,now())
  requireThat(written === 1,403)
  // Consume the callback *before* the token exchange. Refreshing or restoring
  // this tab cannot exchange the same authorization code twice.
  const clear = cookie(state,'')
  try {
    const code = fields.get('code')
    requireThat(printable(code) && fields.getAll('code').length === 1 && !fields.has('error') &&
      (!fields.has('iss') || (fields.getAll('iss').length === 1 && fields.get('iss') === config.issuer)),403)
    const grant = await tokenRequest(config,{grant_type:'authorization_code',code,code_verifier:verifier,
      redirect_uri:callback(host,provider)})
    await checkPilot(config,grant)
    const envelope = await seal(env,{...row,stage:'live'},grant)
    const saved = await write(env,`UPDATE sessions SET stage='live',envelope=?,expires=?,revision=revision+1
      WHERE device=? AND revision=? AND expires>?`,envelope,now()+IDLE_TTL,row.device,row.revision+1,now())
    requireThat(saved === 1,403)
    return redirect(host+'/connected',clear)
  } catch {
    await write(env,"UPDATE sessions SET stage='denied',revision=revision+1 WHERE device=? AND revision=?",
      row.device,row.revision+1)
    return redirect(host+'/declined',clear)
  }
}

function access(grant) {
  const expiresIn = grant.expires-now()
  requireThat(expiresIn > 0,503)
  return json(200,{ accessToken:grant.access,expiresIn })
}
async function issue(env,config,row,renew) {
  requireThat(row && row.expires > now(),401)
  requireThat(row.stage !== 'denied',403)
  if (row.stage !== 'live') return json(202)
  requireThat(row.lease <= now(),429)
  const grant = await open(env,row)
  if (!renew && grant.expires > now()+60) return access(grant)
  if (renew) requireThat(grant.issued + 10 <= now(),429)
  // Serialize renewal across independent Worker isolates. A failed refresh
  // retains the encrypted grant for retry. Disconnect wins over a late reply.
  const started = await write(env,`UPDATE sessions SET lease=?,revision=revision+1
    WHERE device=? AND revision=? AND expires>?`,now()+30,row.device,row.revision,now())
  requireThat(started === 1,429)
  let next
  try {
    next = await tokenRequest(config,{grant_type:'refresh_token',refresh_token:grant.refresh},grant.refresh)
    await checkPilot(config,next)
  } catch (error) {
    if (error?.status === 401 || error?.status === 403)
      await write(env,'DELETE FROM sessions WHERE device=? AND revision=?',row.device,row.revision+1)
    throw error
  }
  const envelope = await seal(env,row,next)
  const saved = await write(env,`UPDATE sessions SET envelope=?,expires=?,lease=0,revision=revision+1
    WHERE device=? AND revision=?`,envelope,now()+IDLE_TTL,row.device,row.revision+1)
  requireThat(saved === 1,401)
  return access(next)
}

async function disconnect(env,row) {
  if (!row) return json(204)
  const removed = await write(env,'DELETE FROM sessions WHERE device=? AND provider=? AND origin=?',
    row.device,row.provider,row.origin)
  // Google revocation invalidates every grant in the Cloud project, including
  // other devices. Never call that endpoint from a single-device disconnect.
  if (removed && row.stage === 'live' && row.provider === 'huggingface') {
    try {
      const grant = await open(env,row)
      if (await revokeHF(providerConfig(env,row.provider),grant.refresh)) return json(204)
    } catch { /* the local authorization has already been removed */ }
    return json(200,{providerRevoked:false})
  }
  return json(204)
}

function checkOrigin(host,origin) {
  if (host === AUTH) return origin === STUDIO || origin === ANDROID
  return /^http:\/\/(localhost|127\.0\.0\.1):(4194|5194)$/.test(origin)
}

async function limit(binding,key) {
  requireThat((await binding.limit({key})).success,429)
}

async function androidGrant(env,device,origin,provider,code,ip) {
  requireThat(origin===ANDROID && provider==='google',403)
  requireThat(env.ANDROID_GOOGLE_AUTH==='true' && env.WEB_PILOT_ONLY!=='true',503)
  requireThat(printable(code) && code.length<=2048)
  const config=providerConfig(env,provider)
  await limit(env.START_LIMIT,'begin:'+ip)
  const row={device,origin,provider,stage:'live'}
  // Claim the device before exchanging the one-use code. Duplicate requests
  // cannot replace a live grant, and sign-out wins over a late exchange.
  const exchange=random()
  const reserved=await write(env,`INSERT INTO sessions(device,provider,origin,stage,expires,state)
    VALUES(?,?,?,'exchanging',?,?) ON CONFLICT(device) DO NOTHING`,device,provider,origin,now()+PAIR_TTL,exchange)
  requireThat(reserved===1,409)
  try {
    const grant=await tokenRequest(config,{grant_type:'authorization_code',code,redirect_uri:''},null,true)
    const envelope=await seal(env,row,grant)
    const saved=await write(env,`UPDATE sessions SET stage='live',envelope=?,expires=?,state=NULL,revision=revision+1
      WHERE device=? AND state=? AND stage='exchanging' AND expires>?`,envelope,now()+IDLE_TTL,device,exchange,now())
    requireThat(saved===1,401)
    return access(grant)
  } catch (error) {
    await write(env,"DELETE FROM sessions WHERE device=? AND state=? AND stage='exchanging'",device,exchange)
    throw error
  }
}

async function api(request,env,host,origin,path,ip) {
  requireThat(request.method === 'POST' && request.headers.get('content-type')?.split(';')[0] === 'application/json')
  let data
  const raw = await boundedText(request,path==='/v1/android'?2304:384,413)
  try { data = JSON.parse(raw) } catch { throw new Failure(400) }
  requireThat(data && typeof data === 'object' && !Array.isArray(data))
  const {provider,session,renew} = data
  requireThat(keyText(session) && (provider === 'google' || provider === 'huggingface') &&
    Object.keys(data).every(k=>k==='session' || k==='provider' || (path==='/v1/android' && k==='code') || (path==='/v1/token' && k==='renew' && typeof renew === 'boolean')))
  if (origin===DESKTOP && path!=='/v1/disconnect')
    checkDesktopPilot(env,origin,providerConfig(env,provider))
  if (origin===ANDROID && path!=='/v1/disconnect') {
    requireThat(env.WEB_PILOT_ONLY!=='true',503)
    if (provider==='google') {
      requireThat(path!=='/v1/start',403)
      requireThat(env.ANDROID_GOOGLE_AUTH==='true',503)
    } else {
      requireThat(path!=='/v1/android',403)
      requireThat(env.ANDROID_HF_AUTH==='true',503)
      if (env.ANDROID_PRIVATE_PILOT==='true') requireThat(providerConfig(env,provider).pilot,503)
    }
  }
  const device = await hash(session)
  if (path === '/v1/android') return androidGrant(env,device,origin,provider,data.code,ip)
  if (path === '/v1/start') {
    providerConfig(env,provider)
    await limit(env.START_LIMIT,'begin:'+ip)
    return begin(env,host,device,provider,origin)
  }
  await limit(env.SESSION_LIMIT,'device:'+device)
  const row = await one(env,'SELECT * FROM sessions WHERE device=? AND provider=? AND origin=?',device,provider,origin)
  if (path === '/v1/disconnect') return disconnect(env,row)
  return issue(env,providerConfig(env,provider),row,renew)
}

function enabled(env) {
  return env.AUTH_ENABLED === 'true' && keyText(env.AUTH_MASTER_KEY) && env.DB && env.START_LIMIT && env.SESSION_LIMIT
}

export default {
  async fetch(request,env) {
    const url = new URL(request.url)
    const host = url.origin, path = url.pathname, origin = request.headers.get('origin')
    const isApi = ['/v1/start','/v1/token','/v1/disconnect','/v1/android'].includes(path)
    if (host !== AUTH && !(env.AUTH_LOCAL === 'true' && /^http:\/\/(localhost|127\.0\.0\.1):8787$/.test(host)))
      return json(404)
    // This reserved origin identifies the native client contract. The PIN,
    // capability and provider approval still authorize the actual device.
    if (origin === DESKTOP || request.headers.has('X-OpenStudio-Client')) {
      if (host !== AUTH || origin !== DESKTOP || request.headers.get('X-OpenStudio-Client') !== 'desktop-v1'
          || request.headers.has('Cookie') || request.method !== 'POST' || url.search
          || !isApi || path === '/v1/android') return json(403)
      if (env.DESKTOP_PRIVATE_PILOT !== 'true' || env.WEB_PILOT_ONLY === 'true') return json(503)
    } else if (isApi && !checkOrigin(host,origin)) return json(403)
    let result
    try {
      requireThat(request.url.length <= 12288)
      if (isApi && request.method === 'OPTIONS') {
        requireThat(request.headers.get('access-control-request-method') === 'POST')
        result = json(204)
        result.headers.set('Access-Control-Allow-Methods','POST')
        result.headers.set('Access-Control-Allow-Headers','Content-Type')
        result.headers.set('Access-Control-Max-Age','600')
      } else {
        requireThat(enabled(env),503)
        const ip = request.headers.get('cf-connecting-ip') || 'unknown'
        const pair = /^\/connect\/([A-Za-z0-9_-]{43})$/.exec(path)
        const complete = /^\/oauth\/callback\/(google|huggingface)$/.exec(path)
        if (isApi) {
          requireThat(!url.search)
          result = await api(request,env,host,origin,path,ip)
        } else if (pair && !url.search) {
          await limit(env.SESSION_LIMIT,'browser:'+ip)
          result = await activate(request,env,host,pair[1])
        } else if (complete) {
          await limit(env.SESSION_LIMIT,'browser:'+ip)
          result = await finish(request,env,host,url,complete[1])
        } else if (path === '/connected' && request.method === 'GET') {
          result = html(200,'Account authorized','Return to the Studio window where you started sign-in. Wait for Studio to verify your project before closing the editor.')
        } else if (path === '/declined' && request.method === 'GET') {
          result = html(200,'Connection incomplete','Return to OpenStudio and reconnect. Check the selected account and requested permissions. No project files were exchanged here.')
        } else result = json(404)
      }
    } catch (error) {
      const status = error instanceof Failure ? error.status : 503
      result = isApi ? json(status) : html(status,'Connection unavailable',
        'Return to OpenStudio and try again. Begin a new connection if your code expired. Keep this code private.')
    }
    if (isApi && origin!==DESKTOP) {
      result.headers.set('Access-Control-Allow-Origin',origin)
      if (result.headers.has('Retry-After')) result.headers.set('Access-Control-Expose-Headers','Retry-After')
    }
    if (path==='/v1/start' && origin===STUDIO)
      result.headers.set('Access-Control-Allow-Credentials','true')
    return result
  },
  async scheduled(_event,env) {
    if (!env.DB) return
    await write(env,`DELETE FROM sessions WHERE device IN
      (SELECT device FROM sessions WHERE expires<=? ORDER BY expires LIMIT 1000)`,now())
  }
}
