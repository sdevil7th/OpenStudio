// Local D1-shaped adapter used only by tests. No credentials, providers or sockets.
import { DatabaseSync } from 'node:sqlite'
import { readFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import assert from 'node:assert/strict'
import worker from './worker.mjs'

export const HOST = 'https://auth.openstudio.org.in'
export const APP = 'https://studio.openstudio.org.in'
export const ANDROID = 'https://appassets.androidplatform.net'
export const googleScope = 'https://www.googleapis.com/auth/drive.file'
export const hfScope = 'openid profile contribute-repos read-billing'
export const random = () => randomBytes(32).toString('base64url')

export function environment(t) {
  const sqlite = new DatabaseSync(':memory:')
  sqlite.exec(readFileSync(new URL('./migrations/0001_sessions.sql',import.meta.url),'utf8'))
  t.after(()=>sqlite.close())
  let clock = Date.now()
  t.mock.method(Date,'now',()=>clock)
  const DB = {
    prepare(sql) {
      const statement = sqlite.prepare(sql)
      return {
        bind(...values) {
          return {
            first: async () => statement.get(...values) ?? null,
            run: async () => ({ success:true, meta:statement.run(...values) }),
          }
        }
      }
    }
  }
  const allow = {limit:async()=>({success:true})}
  const env = {
    DB, START_LIMIT:allow, SESSION_LIMIT:allow, ANDROID_HF_AUTH:'true',
    AUTH_ENABLED:'true', AUTH_MASTER_KEY:random(),
    GOOGLE_STANDARD_TIER:'true', GOOGLE_CLIENT_ID:'test.apps.googleusercontent.com',
    GOOGLE_CLIENT_SECRET:random(), HF_PRIVATE_PROJECTS:'true', HF_CLIENT_ID:'test', HF_CLIENT_SECRET:random()
  }
  const history = []
  const endpoint = { reply:null }
  t.mock.method(globalThis,'fetch',async(url,opts)=>{
    if (url==='https://huggingface.co/api/whoami-v2') {
      assert.equal(opts.method,'GET')
      assert.equal(opts.redirect,'manual')
      assert.match(opts.headers.Authorization,/^Bearer test-access-token-/)
      return Response.json(endpoint.identity)
    }
    assert.ok(['https://huggingface.co/oauth/token','https://oauth2.googleapis.com/token',
      'https://huggingface.co/oauth/revoke'].includes(url))
    assert.equal(opts.method,'POST')
    assert.equal(opts.redirect,'manual')
    const fields = Object.fromEntries(opts.body)
    const hf = url.includes('huggingface.co')
    assert.equal(fields.client_secret,hf ? env.HF_CLIENT_SECRET : env.GOOGLE_CLIENT_SECRET)
    history.push({url,...fields})
    if (endpoint.reply) return endpoint.reply(url,fields)
    if (url.endsWith('revoke')) return new Response('')
    return Response.json({
      token_type:'Bearer', access_token:'test-access-token-'+history.length, refresh_token:'refresh-'+history.length,
      expires_in:3600, scope:hf ? hfScope : googleScope,
    })
  })
  function request(path, options) {
    return worker.fetch(new Request(new URL(path,HOST),options),env)
  }
  function api(action,data,origin=APP) {
    return request('/v1/'+action,{method:'POST',headers:{'Content-Type':'application/json',Origin:origin},
      body:JSON.stringify(data)})
  }
  function form(url,code,origin=HOST) {
    return request(url,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded',Origin:origin},
      body:new URLSearchParams({code})})
  }
  async function start(provider='google',origin=APP) {
    const data = {provider,session:random()}
    const result = await api('start',data,origin)
    assert.equal(result.status,200)
    const {url,code} = await result.json()
    assert.equal(new URL(url).origin,HOST)
    assert.match(new URL(url).pathname,/^\/connect\/[A-Za-z0-9_-]{43}$/)
    assert.match(code,/^\d{8}$/)
    return {url,code,data,origin}
  }
  async function approve(link) {
    const response = await form(link.url,link.code)
    assert.equal(response.status,303)
    const to = new URL(response.headers.get('location'))
    const meta = Object.fromEntries(to.searchParams)
    const set = response.headers.get('set-cookie')
    assert.match(set,/^__Host-openstudio-[\w-]+=.{43}; Path=\/; Secure; HttpOnly; SameSite=Lax; Max-Age=600$/)
    const cookie = set.split(';')[0]
    const callback = meta.redirect_uri+'?state='+meta.state+'&code=test-code'
    return {...link,to,meta,cookie,callback}
  }
  async function authorize(provider,origin) {
    const link = await approve(await start(provider,origin))
    const response = await request(link.callback,{headers:{cookie:link.cookie}})
    assert.equal(response.status,303)
    assert.equal(response.headers.get('location'),HOST+'/connected')
    assert.match(response.headers.get('set-cookie'),/Max-Age=0$/)
    return link
  }
  return {env,history,endpoint,request,api,form,start,approve,authorize,
    rows:()=>sqlite.prepare('SELECT * FROM sessions').all(),sqlite,advance:seconds=>{clock+=seconds*1000}}
}
