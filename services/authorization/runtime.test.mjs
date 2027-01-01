// Run with an isolated Wrangler installation (see README). No provider requests
// leave this process. The production Worker and Pages gateway run in workerd.
import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { resolve } from 'node:path'

const root = process.env.OPENSTUDIO_WRANGLER_ROOT
const runtime = root ? createRequire(resolve(root,'package.json'))('miniflare') : null
const text = path=>readFileSync(new URL(path,import.meta.url),'utf8')
const settings = path=>text(path).match(/^compatibility_date\s*=\s*"([^"]+)"/m)[1]
const auth = 'https://auth.openstudio.org.in'
const studio = 'https://studio.openstudio.org.in'
const random = ()=>randomBytes(32).toString('base64url')

for (const desktop of [false,true]) test('Pages → private Worker → D1 · '+(desktop?'desktop':'web')+' sign-in, exchange and disconnect', {
  skip: !root && 'Set OPENSTUDIO_WRANGLER_ROOT to the isolated Wrangler package root',
  timeout: 30000,
}, async t=>{
  const { Miniflare, Response } = runtime
  const pilot=desktop ? {DESKTOP_PRIVATE_PILOT:'true',WEB_PILOT_ONLY:'false'} : {WEB_PILOT_ONLY:'true'}
  let exchanges=0
  const outbound=[]
  const mf = new Miniflare(runtime.convertV4MiniflareOptions({
    host:'127.0.0.1', port:0, verbose:false,
    workers:[
      {name:'edge',modules:true,script:text('./pages/public/_worker.js'),
        compatibilityDate:settings('./pages/wrangler.example.toml'),
        bindings:pilot,
        serviceBindings:{AUTH:'openstudio-authorization'},
        outboundService:()=>new Response(null,{status:403})},
      {name:'openstudio-authorization',modules:true,script:text('./worker.mjs'),
        compatibilityDate:settings('./wrangler.example.toml'),
        d1Databases:{DB:'pilot'},
        ratelimits:{
          START_LIMIT:{namespace_id:'88101',simple:{limit:10,period:60}},
          SESSION_LIMIT:{namespace_id:'88102',simple:{limit:60,period:60}},
        },
        bindings:{...pilot,AUTH_ENABLED:'true',GOOGLE_STANDARD_TIER:'true',AUTH_MASTER_KEY:random(),
          GOOGLE_CLIENT_ID:'pilot.apps.googleusercontent.com',GOOGLE_CLIENT_SECRET:random(),
          HF_PRIVATE_PROJECTS:'false'},
        outboundService:async request=>{
          outbound.push(request.url)
          if (request.url!=='https://oauth2.googleapis.com/token' || request.method!=='POST')
            return new Response(null,{status:403})
          const fields = new URLSearchParams(await request.text())
          if(fields.get('grant_type')!=='authorization_code' || fields.get('redirect_uri')!==auth+'/oauth/callback/google')
            return new Response(null,{status:400})
          exchanges++
          return Response.json({token_type:'Bearer',access_token:random(),refresh_token:random(),
            expires_in:3600, scope:'https://www.googleapis.com/auth/drive.file'})
        }},
    ],
  }))
  t.after(()=>mf.dispose())
  const db=await mf.getD1Database('DB','openstudio-authorization')
  for (const sql of text('./migrations/0001_sessions.sql').replace(/^--.*$/gm,'').split(';'))
    if(sql.trim()) await db.prepare(sql).run()
  const send=(url,options)=>mf.dispatchFetch(url,{...options,redirect:'manual'})
  const session=random()
  const client=desktop?{origin:'https://desktop.openstudio.invalid','X-OpenStudio-Client':'desktop-v1'}:{origin:studio}
  const api=(path,provider='google')=>send(auth+'/v1/'+path,{method:'POST',
    headers:{...client,'Content-Type':'application/json'},body:JSON.stringify({provider,session})})
  assert.equal((await send('https://preview.pages.dev/connected')).status,404)
  const native = await send(auth+'/v1/start',{method:'POST',headers:{origin:'https://appassets.androidplatform.net'}})
  assert.equal(native.status,503)
  assert.equal(native.headers.get('Access-Control-Allow-Origin'),'https://appassets.androidplatform.net')
  const preflight=await send(auth+'/v1/start',{method:'OPTIONS',
    headers:{origin:studio,'Access-Control-Request-Method':'POST','Access-Control-Request-Headers':'content-type'}})
  assert.equal(preflight.status,204)
  assert.equal(preflight.headers.get('Access-Control-Allow-Origin'),studio)
  assert.equal((await api('start','huggingface')).status,503)
  const started=await api('start')
  assert.equal(started.status,200)
  if (desktop) {
    assert.equal(started.headers.get('Access-Control-Allow-Origin'),null)
    assert.equal(started.headers.get('set-cookie'),null)
    const refused=await send(auth+'/v1/start',{method:'OPTIONS',headers:{origin:client.origin,
      'Access-Control-Request-Method':'POST','Access-Control-Request-Headers':'content-type,x-openstudio-client'}})
    assert.equal(refused.status,403)
    assert.equal(refused.headers.get('Access-Control-Allow-Origin'),null)
  }
  const {url,code}=await started.json()
  assert.equal(new URL(url).origin,auth)
  const page=await send(url)
  assert.equal(page.status,200)
  assert.ok((await page.text()).includes('href="'+studio+'/privacy"'))
  assert.equal((await api('token')).status,202)
  const posted=await send(url,{method:'POST',body:new URLSearchParams({code}).toString(),
    headers:{origin:auth,'Content-Type':'application/x-www-form-urlencoded'}})
  assert.equal(posted.status,303)
  const target=new URL(posted.headers.get('Location'))
  assert.equal(target.origin,'https://accounts.google.com')
  const callback=new URL(target.searchParams.get('redirect_uri'))
  callback.searchParams.set('code','synthetic')
  callback.searchParams.set('state',target.searchParams.get('state'))
  const cookie=posted.headers.get('Set-Cookie').split(';')[0]
  const done=await send(callback.href,{headers:{cookie}})
  assert.equal(exchanges,1)
  assert.deepEqual(outbound,['https://oauth2.googleapis.com/token'])
  assert.equal(done.status,303)
  assert.equal(done.headers.get('Location'),auth+'/connected')
  const token=await api('token')
  assert.equal(token.status,200)
  assert.equal(token.headers.get('Access-Control-Allow-Origin'),desktop?null:studio)
  assert.equal((await token.json()).accessToken?.length,43)
  assert.ok([200,204].includes((await api('disconnect')).status))
  assert.equal((await db.prepare('SELECT count(*) AS n FROM sessions').first()).n,0)
})
