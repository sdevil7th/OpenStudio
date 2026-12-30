import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import worker from './worker.mjs'
import { environment, HOST, APP, ANDROID, random, googleScope, hfScope } from './fixture.mjs'

for (const provider of ['google','huggingface']) {
  test(provider+' · connect, encrypted cache, rotate refresh grants and disconnect one device',async t=>{
    const f = environment(t)
    const google = provider === 'google'
    const origin = google ? APP : ANDROID
    const link = await f.start(provider,origin)
    const {data,url} = link
    const requestToken = (renew=false)=>f.api('token',{...data,renew},origin)
    const page = await f.request(url)
    assert.equal(page.status,200)
    assert.doesNotMatch(await page.text(),new RegExp(link.code))
    assert.equal(page.headers.get('referrer-policy'),'strict-origin')
    assert.equal(page.headers.get('x-frame-options'),'DENY')
    assert.equal((await requestToken()).status,202)
    assert.equal((await f.api('start',data,origin)).status,409)
    const {meta,cookie,callback,to} = await f.approve(link)
    assert.equal(to.origin,google ? 'https://accounts.google.com' : 'https://huggingface.co')
    assert.equal(meta.scope,google ? googleScope : hfScope)
    assert.equal(meta.redirect_uri,HOST+'/oauth/callback/'+provider)
    assert.equal(meta.code_challenge_method,'S256')
    if (google) assert.equal(meta.access_type,'offline')
    assert.equal((await f.form(url,link.code)).status,403)
    assert.equal((await f.request(callback)).status,403)
    assert.equal((await f.request(callback,{headers:{cookie:cookie+'x'}})).status,403)
    assert.equal((await f.request(callback+'&state='+meta.state,{headers:{cookie}})).status,403)
    assert.equal((await f.request(callback.replace(provider,google?'huggingface':'google'),{headers:{cookie}})).status,403)
    assert.equal(f.history.length,0)
    const response = await f.request(callback,{headers:{cookie}})
    assert.equal(response.headers.get('location'),HOST+'/connected')
    assert.equal((await f.request(callback,{headers:{cookie}})).status,403)
    assert.equal(f.history.length,1)
    assert.equal(createHash('sha256').update(f.history[0].code_verifier).digest('base64url'),meta.code_challenge)
    assert.equal(f.history[0].redirect_uri,meta.redirect_uri)
    const stored = JSON.stringify(f.rows())
    for (const secret of [data.session,link.code,meta.state,cookie.split('=')[1],f.history[0].code_verifier,'test-access-token-1','refresh-1'])
      assert.ok(!stored.includes(secret))
    const token = await requestToken()
    assert.equal(token.headers.get('access-control-allow-origin'),origin)
    assert.equal(token.headers.get('cache-control'),'private, no-store')
    assert.deepEqual(await token.json(),{accessToken:'test-access-token-1',expiresIn:3600})
    const limited=await requestToken(true)
    assert.equal(limited.status,429)
    assert.equal(limited.headers.get('Retry-After'),'30')
    assert.equal(limited.headers.get('Access-Control-Expose-Headers'),'Retry-After')
    f.advance(3601)
    assert.deepEqual(await (await requestToken()).json(),{accessToken:'test-access-token-2',expiresIn:3600})
    assert.equal(f.history[1].refresh_token,'refresh-1')
    f.advance(30)
    assert.equal((await requestToken(true)).status,200)
    assert.equal(f.history[2].refresh_token,'refresh-2')
    assert.equal((await f.api('disconnect',data,origin)).status,204)
    assert.equal((await requestToken()).status,401)
    assert.equal((await f.api('disconnect',data,origin)).status,204)
    assert.equal(f.rows().length,0)
    assert.equal(f.history.length,google ? 3 : 4)
    if (!google) assert.equal(f.history[3].token,'refresh-3')
  })
}

test('cross-origin policy, exact body and provider admission before allocating a session',async t=>{
  const f = environment(t)
  const data = {provider:'google',session:random()}
  const headers = { Origin:APP,'Access-Control-Request-Method':'POST' }
  const preflight = await f.request('/v1/start',{method:'OPTIONS',headers})
  assert.equal(preflight.status,204)
  assert.equal(preflight.headers.get('access-control-allow-origin'),APP)
  assert.equal(preflight.headers.get('access-control-allow-credentials'),'true')
  for (const origin of ['null',APP+'.evil','http://localhost:4194','https://openstudio.org.in']) {
    const resp = await f.api('start',data,origin)
    assert.equal(resp.status,403)
    assert.equal(resp.headers.get('access-control-allow-origin'),null)
  }
  for (const extra of [{session:'x'},{session:'a'.repeat(43)},{provider:'__proto__'},{url:HOST},{renew:true}])
    assert.equal((await f.api('start',{...data,...extra})).status,400)
  assert.equal((await f.api('start',{...data,media:'x'.repeat(384)})).status,413)
  assert.equal((await f.request('https://attacker.example/v1/start')).status,404)
  assert.equal((await f.request('/v1/token?session=x',{headers})).status,400)
  f.env.GOOGLE_STANDARD_TIER = 'false'
  assert.equal((await f.api('start',data)).status,503)
  f.env.GOOGLE_STANDARD_TIER = 'true'
  f.env.HF_PRIVATE_PROJECTS = 'false'
  assert.equal((await f.api('start',{...data,provider:'huggingface'})).status,503)
  f.env.START_LIMIT = {limit:async()=>({success:false})}
  assert.equal((await f.api('start',data)).status,429)
  delete f.env.AUTH_MASTER_KEY
  assert.equal((await f.api('start',data)).status,503)
  assert.deepEqual(f.rows(),[])
})

test('challenge rejects login CSRF and consumes five wrong attempts',async t=>{
  const f = environment(t)
  const {code,url,data} = await f.start()
  const bad = code === '00000000' ? '00000001' : '00000000'
  assert.equal((await f.form(url,code,APP)).status,403)
  for (let n=0;n<5;n++) assert.equal((await f.form(url,bad)).status,n===4 ? 403 : 200)
  assert.equal((await f.form(url,code)).status,403)
  assert.equal((await f.api('token',data)).status,403)
  assert.equal(f.history.length,0)
})

test('origin, provider, device and ciphertext cannot be exchanged',async t=>{
  const f = environment(t)
  f.env.ANDROID_GOOGLE_AUTH='true'
  const a = await f.authorize('google'), b = await f.authorize('google')
  assert.equal((await f.api('token',a.data,ANDROID)).status,401)
  assert.equal((await f.api('token',{...a.data,provider:'huggingface'})).status,401)
  assert.equal((await f.api('token',{...a.data,session:random()})).status,401)
  const [row] = f.rows()
  f.sqlite.prepare('UPDATE sessions SET envelope=?').run(row.envelope)
  const outcomes = await Promise.all([a,b].map(async ({data})=>(await f.api('token',data)).status))
  assert.deepEqual(outcomes.sort(),[200,503])
  assert.equal(f.history.length,2)
})

test('provider denial, missing renewable access and expanded scopes never authorize',async t=>{
  const f = environment(t)
  for (const mode of ['refused','badIssuer','noRefresh','extra','redirect']) {
    const {callback,cookie,data}=await f.approve(await f.start())
    f.endpoint.reply = async()=>mode === 'redirect' ? new Response(null,{status:302}) :
      Response.json({access_token:'no', token_type:'Bearer',expires_in:3600,
        refresh_token:mode === 'noRefresh' ? undefined : 'stored', scope:mode === 'extra' ? googleScope+' data' : googleScope})
    const path = callback+(mode==='refused' ? '&error=access_denied' : mode==='badIssuer' ? '&iss=wrong' : '')
    const result = await f.request(path,{headers:{cookie}})
    assert.equal(result.headers.get('location'),HOST+'/declined')
    assert.equal((await f.api('token',data)).status,403)
  }
  assert.equal(f.history.length,3)
})

test('concurrent refresh and disconnect cannot resurrect a forgotten device',async t=>{
  const f = environment(t)
  const {data} = await f.authorize('google')
  f.advance(3700)
  const started = Promise.withResolvers(), resolve = Promise.withResolvers()
  f.endpoint.reply = ()=>{started.resolve(); return resolve.promise}
  const request = f.api('token',data)
  await started.promise
  assert.equal((await f.api('token',data)).status,429)
  assert.equal((await f.api('disconnect',data)).status,204)
  resolve.resolve(Response.json({access_token:'new',token_type:'bearer',expires_in:3600}))
  assert.equal((await request).status,401)
  assert.equal(f.rows().length,0)
})

test('temporary refresh failure can retry, permanent revocation requires reconnect',async t=>{
  const f = environment(t)
  const {data} = await f.authorize('google')
  f.advance(3700)
  f.endpoint.reply = async()=>Response.json({error:'throttled'},{status:429})
  assert.equal((await f.api('token',data)).status,429)
  f.advance(31)
  f.endpoint.reply = async()=>Response.json({token_type:'Bearer',access_token:'renewed',expires_in:4000})
  assert.equal((await f.api('token',data)).status,200)
  f.advance(3700)
  f.endpoint.reply = async()=>Response.json({error:'invalid_grant'},{status:400})
  assert.equal((await f.api('token',data)).status,401)
  assert.equal(f.history.at(-1).refresh_token,'refresh-1')
  assert.deepEqual(f.rows(),[])
})

test('expired pairing, expired stored grants and scheduler cleanup',async t=>{
  const f = environment(t)
  const finished = await f.authorize('google')
  const link = await f.start('huggingface')
  f.advance(600)
  assert.equal((await f.request(link.url)).status,403)
  assert.equal((await f.api('token',link.data)).status,401)
  await worker.scheduled({},f.env)
  assert.equal(f.rows().length,1)
  f.advance(30*86400)
  assert.equal((await f.api('token',finished.data)).status,401)
  await worker.scheduled({},f.env)
  assert.equal(f.rows().length,0)
})

test('failed HF remote revoke still deletes the local grant',async t=>{
  const f = environment(t)
  const {data} = await f.authorize('huggingface')
  f.endpoint.reply = async()=>new Response(null,{status:503})
  assert.deepEqual(await (await f.api('disconnect',data)).json(),{providerRevoked:false})
  assert.equal(f.rows().length,0)
})

test('redirects never authorize renewal or report a successful remote revocation',async t=>{
  const f = environment(t)
  const {data} = await f.authorize('huggingface')
  f.advance(3700)
  f.endpoint.reply = async()=>Response.json({
    access_token:'discard',refresh_token:'discard',token_type:'Bearer',expires_in:3600,
  },{status:307,headers:{Location:'https://example.invalid/redirect'}})
  assert.equal((await f.api('token',data)).status,503)
  assert.deepEqual(await (await f.api('disconnect',data)).json(),{providerRevoked:false})
  assert.equal(f.rows().length,0)
  assert.equal(f.history.length,3)
})

for (const provider of ['google','huggingface']) test(provider+' PIN shortcut requires the same browser and exact pending request',async t=>{
  const f=environment(t)
  const start=async (origin,name=provider)=>{
    const data={provider:name,session:random()}
    const res=await f.api('start',data,origin)
    const cookie=res.headers.get('Set-Cookie')
    assert.equal(res.headers.get('Access-Control-Allow-Credentials'),origin===APP?'true':null)
    if(origin!==APP){assert.equal(cookie,null);return}
    assert.match(cookie,/^__Host-studio-start=[\w-]{43}; Path=\/; Secure; HttpOnly; SameSite=Strict; Max-Age=600$/)
    return {...await res.json(),cookie:cookie.split(';')[0],data}
  }
  await start(ANDROID)
  const other=await start(APP,provider==='google'?'huggingface':'google')
  const a=await start(APP), b=await start(APP)
  const post=(cookie,origin=HOST)=>f.request(a.url,{method:'POST',headers:{cookie,origin,
    'Content-Type':'application/x-www-form-urlencoded'},body:'confirm=yes'})
  for(const cookie of ['',b.cookie,other.cookie,a.cookie+'; '+a.cookie]){
    assert.match(await (await f.request(a.url,{headers:{cookie}})).text(),/8-digit code/)
    assert.match(await (await post(cookie)).text(),/8-digit code/)
  }
  const form=await (await f.request(a.url,{headers:{cookie:a.cookie}})).text()
  assert.match(form,/name="confirm"/)
  assert.ok(!form.includes(a.code) && !form.includes(a.cookie))
  assert.equal((await post(a.cookie,APP)).status,403)
  const approved=await post(a.cookie)
  assert.equal(approved.status,303)
  assert.equal(new URL(approved.headers.get('Location')).origin,
    provider==='google'?'https://accounts.google.com':'https://huggingface.co')
  assert.equal((await post(a.cookie)).status,403)
  assert.equal((await f.api('token',a.data)).headers.get('Access-Control-Allow-Credentials'),null)
  assert.equal((await f.api('disconnect',a.data)).headers.get('Access-Control-Allow-Credentials'),null)
})

test('public Hugging Face PKCE stays limited to the pilot on initial exchange and refresh',async t=>{
  const f=environment(t)
  delete f.env.HF_CLIENT_SECRET
  f.env.HF_PUBLIC_PKCE='true'
  const denied=await f.api('start',{session:random(),provider:'huggingface'})
  assert.equal(denied.status,503)
  f.env.HF_PILOT_NAME_HASH=createHash('sha256').update('pilot').digest('base64url')
  f.endpoint.identity={type:'user',name:'pilot'}
  const {data}=await f.authorize('huggingface')
  assert.ok(f.history[0].code_verifier)
  f.advance(3700)
  assert.equal((await f.api('token',data)).status,200)
  f.endpoint.identity={type:'user',name:'other'}
  f.advance(3700)
  assert.equal((await f.api('token',data)).status,403)
  assert.equal(f.rows().length,0)
  const link=await f.approve(await f.start('huggingface'))
  const rejected=await f.request(link.callback,{headers:{cookie:link.cookie}})
  assert.equal(rejected.headers.get('location'),HOST+'/declined')
  assert.equal(f.rows()[0].stage,'denied')
  assert.equal(f.history.filter(x=>x.url.endsWith('/revoke')).length,2)
  assert.ok(f.history.every(x=>x.client_id==='test' && !('client_secret' in x)))
})
