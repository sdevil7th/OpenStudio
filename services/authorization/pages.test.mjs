import test from 'node:test'
import assert from 'node:assert/strict'
import edge from './pages/public/_worker.js'
import worker from './worker.mjs'
import { environment, HOST, APP, ANDROID, random } from './fixture.mjs'

test('Pages accepts no preview host, foreign origin, unexpected method or arbitrary route', async () => {
  let calls = 0
  const env = {AUTH:{fetch(){ calls++; return new Response(null,{status:204}) }}}
  const pin = '/connect/'+random()
  const api = '/v1/start'
  const preview = 'https://openstudio-authorization-edge.pages.dev'
  const probes = [
    [preview+api, 'POST', APP, 404],
    [preview.replace('https://','https://preview.')+pin,'GET',null,404],
    [HOST+'.example.invalid'+api,'POST',APP,404],
    [HOST.replace('https:', 'http:')+api,'POST',APP,404],
    [HOST+':444'+api,'POST',ANDROID,404],
    [HOST+api,'POST',APP+'.example.invalid',403],
    [HOST+api,'OPTIONS','null',403],
    [HOST+api,'POST',null,403],
    [HOST+api,'POST',HOST,403],
    [HOST+api,'GET',ANDROID,405],
    [HOST+api+'?query=blocked','POST',APP,400],
    [HOST+pin,'POST',null,403],
    [HOST+pin,'POST',APP,403],
    [HOST+'/oauth/callback/google','GET',APP,403],
    [HOST+'/oauth/callback/unknown','GET',null,404],
    [HOST+'/unknown','GET',null,404],
  ]
  for (const [url,method,origin,status] of probes) {
    const headers = origin ? {origin} : {}
    const response = await edge.fetch(new Request(url,{method,headers}),env)
    assert.equal(response.status,status)
    assert.equal(response.headers.get('access-control-allow-origin'),null)
    assert.equal(response.headers.get('cache-control'),'private, no-store')
  }
  assert.equal(calls,0)
})

test('Pages returns a generic error without the private production binding', async () => {
  const request = new Request(HOST+'/oauth/callback/google?code=dummy')
  for (const env of [{},{AUTH:{fetch(){throw Error('private data')}}}]) {
    const response = await edge.fetch(request,env)
    assert.equal(response.status,503)
    assert.equal(await response.text(),'')
  }
})

for (const [origin,provider] of [[APP,'google'],[ANDROID,'huggingface']]) {
  test(provider+' · Pages preserves the client IP, CORS, redirects, cookies and request body', async t => {
    const f = environment(t)
    const keys = []
    const ip = '192.0.2.17'
    f.env.START_LIMIT = f.env.SESSION_LIMIT = {
      limit:async({key})=>{keys.push(key);return {success:true}}
    }
    async function call(path,method='GET',headers={},body) {
      const request = new Request(new URL(path,HOST),{
        method,headers:{...headers,'CF-Connecting-IP':ip,'X-Forwarded-For':'192.0.2.99'},body,redirect:'manual'
      })
      let original = false
      const result = await edge.fetch(request,{WEB_PILOT_ONLY:'false',ANDROID_PRIVATE_PILOT:'true',AUTH:{fetch(input){
        original = input === request
        return worker.fetch(input,f.env)
      }}})
      assert.ok(original)
      return result
    }
    const preflight = await call('/v1/start','OPTIONS',{origin,'Access-Control-Request-Method':'POST'})
    assert.equal(preflight.status,204)
    assert.equal(preflight.headers.get('access-control-allow-origin'),origin)
    const data = JSON.stringify({provider,session:random()})
    const headers = {origin,'Content-Type':'application/json'}
    const started = await call('/v1/start','POST',headers,data)
    assert.equal(started.status,200)
    const {url,code} = await started.json()
    assert.equal((await call(url)).status,200)
    const pin = await call(url,'POST',{origin:HOST},new URLSearchParams({code}))
    assert.equal(pin.status,303)
    const target = new URL(pin.headers.get('location'))
    const callback = new URL(target.searchParams.get('redirect_uri'))
    callback.search = new URLSearchParams({state:target.searchParams.get('state'),code:'test-grant'})
    const cookie = pin.headers.get('set-cookie').split(';')[0]
    const approved = await call(callback,'GET',{cookie})
    assert.equal(approved.status,303)
    assert.equal(approved.headers.get('location'),HOST+'/connected')
    assert.match(approved.headers.get('set-cookie'),/Max-Age=0/)
    assert.equal((await call('/connected')).status,200)
    const token = await call('/v1/token','POST',headers,data)
    assert.equal(token.status,200)
    assert.equal(token.headers.get('access-control-allow-origin'),origin)
    assert.ok((await token.json()).accessToken)
    assert.deepEqual(keys.slice(0,4),['begin:'+ip,'browser:'+ip,'browser:'+ip,'browser:'+ip])
    assert.equal((await call('/v1/disconnect','POST',headers,data)).status,204)
    assert.equal(f.rows().length,0)
  })
}

test('Android exchange stays behind the web-only pilot gate and rejects browser-origin requests',async()=>{
  let calls=0
  const env={WEB_PILOT_ONLY:'true',AUTH:{fetch(){calls++; return new Response('')}}}
  for (const [origin,status] of [[ANDROID,503],[APP,403]]) {
    const response=await edge.fetch(new Request(HOST+'/v1/android',{method:'POST',headers:{origin}}),env)
    assert.equal(response.status,status)
  }
  assert.equal(calls,0)
})

test('Android ingress is fail-closed on missing or incomplete pilot flags',async()=>{
  const request=path=>new Request(HOST+'/v1/'+path,{method:'POST',headers:{origin:ANDROID}})
  const AUTH={fetch:()=>new Response(null,{status:204})}
  for(const flags of [{},{WEB_PILOT_ONLY:'false'},{ANDROID_PRIVATE_PILOT:'true'},{WEB_PILOT_ONLY:'true',ANDROID_PRIVATE_PILOT:'true'}]){
    for (const path of ['token','start','android']) {
      assert.equal((await edge.fetch(request(path),{...flags,AUTH})).status,503)
    }
    assert.equal((await edge.fetch(request('disconnect'),{...flags,AUTH})).status,204)
  }
  assert.equal((await edge.fetch(request('android'),{WEB_PILOT_ONLY:'false',ANDROID_PRIVATE_PILOT:'true',AUTH})).status,204)
})
