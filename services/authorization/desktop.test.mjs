import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import edge from './pages/public/_worker.js'
import worker from './worker.mjs'
import {environment, HOST, APP, ANDROID, random, googleScope, hfScope} from './fixture.mjs'

const desktop='https://desktop.openstudio.invalid'
const headers={Origin:desktop,'X-OpenStudio-Client':'desktop-v1','Content-Type':'application/json'}
const enabled={DESKTOP_PRIVATE_PILOT:'true',WEB_PILOT_ONLY:'false'}

function pilot(t) {
  const f=environment(t)
  Object.assign(f.env,enabled)
  const pages={...enabled,AUTH:{fetch:request=>worker.fetch(request,f.env)}}
  const send=(path,options)=>edge.fetch(new Request(new URL(path,HOST),options),pages)
  const data=provider=>({provider,session:random()})
  const post=async(action,body)=>{
    const response=await send('/v1/'+action,{method:'POST',headers,body:JSON.stringify(body)})
    for(const key of ['access-control-allow-origin','access-control-allow-credentials','set-cookie'])
      assert.equal(response.headers.get(key),null)
    assert.equal(response.headers.get('cache-control'),'private, no-store')
    return response
  }
  function allowHF() {
    delete f.env.HF_CLIENT_SECRET
    f.env.HF_PUBLIC_PKCE='true'
    f.env.HF_PILOT_NAME_HASH=createHash('sha256').update('test-pilot').digest('base64url')
    f.endpoint.identity={type:'user',name:'test-pilot'}
  }
  return {...f,pages,post,send,data,allowHF}
}

test('desktop fails closed at either ingress without explicit pilot approval',async t=>{
  const f=pilot(t)
  const payload=f.data('google')
  for (const layer of [f.env,f.pages]) {
    for(const flags of [{DESKTOP_PRIVATE_PILOT:undefined},{DESKTOP_PRIVATE_PILOT:'false'},{WEB_PILOT_ONLY:'true'}]) {
      Object.assign(layer,enabled,flags)
      for (const action of ['start','token','disconnect']) assert.equal((await f.post(action,payload)).status,503)
    }
    Object.assign(layer,enabled)
  }
  delete f.pages.WEB_PILOT_ONLY
  assert.equal((await f.post('start',payload)).status,503)
  Object.assign(f.pages,enabled)
  f.env.GOOGLE_STANDARD_TIER='false'
  assert.equal((await f.post('start',payload)).status,503)
  assert.equal((await f.post('start',f.data('huggingface'))).status,503)
  assert.deepEqual(f.rows(),[])
  assert.deepEqual(f.history,[])
})

test('desktop client has three native requests and no browser origin, cookie or preflight grant',async t=>{
  const f=pilot(t)
  const content='application/json'
  const senders=[request=>worker.fetch(request,f.env),request=>edge.fetch(request,{
    ...enabled,AUTH:{fetch:()=>assert.fail('unexpected forwarding')},
  })]
  for (const send of senders) {
    for (const [method,path,options] of [
      ['OPTIONS','/v1/start',{...headers,'Access-Control-Request-Method':'POST'}],
      ['OPTIONS','/v1/token',{Origin:desktop,'Access-Control-Request-Method':'POST'}],
      ['GET','/v1/start',headers], ['POST','/v1/start?other=1',headers],
      ['POST','/connect/'+random(),headers], ['POST','/oauth/callback/google',headers],
      ['POST','/v1/android',headers], ['POST','/v1/other',headers],
      ['POST','/v1/start',{Origin:desktop,'Content-Type':content}],
      ['POST','/v1/start',{...headers,'X-OpenStudio-Client':'desktop-v2'}],
      ['POST','/v1/token',{...headers,Cookie:'__Host-studio-start='+random()}],
      ...[APP,ANDROID,'null',HOST,desktop+'/','http://127.0.0.1:5183']
        .map(Origin=>['POST','/v1/start',{...headers,Origin}]),
    ]) {
      const body=method==='POST'?JSON.stringify(f.data('google')):undefined
      const reply=await send(new Request(HOST+path,{method,headers:options,body}))
      assert.equal(reply.status,403)
      assert.equal(reply.headers.get('access-control-allow-origin'),null)
      assert.equal(reply.headers.get('access-control-allow-credentials'),null)
    }
  }
  assert.deepEqual(f.rows(),[])
})

for (const [provider,scope] of [['google',googleScope],['huggingface',hfScope]]) {
  test('desktop '+provider+' requires an eight-digit PIN, scoped consent and its own device grant',async t=>{
    const f=pilot(t)
    f.allowHF()
    f.env.ANDROID_GOOGLE_AUTH='true'
    const data=f.data(provider)
    const start=await f.post('start',data)
    assert.equal(start.status,200)
    const {url,code}=await start.json()
    assert.equal(new URL(url).origin,HOST)
    assert.match(new URL(url).pathname,/^\/connect\/[A-Za-z0-9_-]{43}$/)
    assert.match(code,/^\d{8}$/)
    const web=await f.api('start',f.data(provider))
    const cookie=web.headers.get('set-cookie').split(';')[0]
    const sameBrowser=await f.send(url,{method:'POST',headers:{origin:HOST,cookie},
      body:new URLSearchParams({confirm:'yes'})})
    assert.equal(sameBrowser.status,200)
    assert.match(await sameBrowser.text(),/8-digit code/)
    assert.equal((await f.post('token',data)).status,202)
    const approval=await f.send(url,{method:'POST',headers:{origin:HOST},body:new URLSearchParams({code})})
    assert.equal(approval.status,303)
    const destination=new URL(approval.headers.get('location'))
    assert.equal(destination.searchParams.get('scope'),scope)
    assert.equal(destination.searchParams.get('code_challenge_method'),'S256')
    assert.equal(destination.searchParams.get('redirect_uri'),HOST+'/oauth/callback/'+provider)
    const callback=new URL(destination.searchParams.get('redirect_uri'))
    callback.search=new URLSearchParams({state:destination.searchParams.get('state'),code:'test-grant'})
    const callbackCookie=approval.headers.get('set-cookie').split(';')[0]
    assert.equal((await f.send(callback)).status,403)
    const reply=await f.send(callback,{headers:{cookie:callbackCookie}})
    assert.equal(reply.headers.get('location'),HOST+'/connected')
    assert.equal((await f.send(callback,{headers:{cookie:callbackCookie}})).status,403)
    for (const origin of [APP,ANDROID]) assert.equal((await f.api('token',data,origin)).status,401)
    assert.equal((await (await f.post('token',data)).json()).accessToken,'test-access-token-1')
    f.advance(3601)
    assert.equal((await (await f.post('token',data)).json()).accessToken,'test-access-token-2')
    assert.equal(f.history[1].refresh_token,'refresh-1')
    assert.equal(f.rows().filter(row=>row.origin===desktop).length,1)
    const stored=JSON.stringify(f.rows())
    for (const value of [data.session,'test-access-token-2','refresh-2','test-grant']) assert(!stored.includes(value))
    assert.equal((await f.post('disconnect',data)).status,204)
    assert.equal((await f.post('token',data)).status,401)
    assert.deepEqual(f.rows().map(row=>row.origin),[APP])
  })
}

test('desktop rejects a different Hugging Face user and paused or broadened configuration during pairing',async t=>{
  const f=pilot(t)
  f.allowHF()
  const data=f.data('huggingface')
  const start=await (await f.post('start',data)).json()
  delete f.env.DESKTOP_PRIVATE_PILOT
  assert.equal((await f.send(start.url)).status,503)
  f.env.DESKTOP_PRIVATE_PILOT='true'
  const consent=await f.approve(start)
  const complete=()=>f.send(consent.callback,{headers:{cookie:consent.cookie}})
  delete f.env.DESKTOP_PRIVATE_PILOT
  assert.equal((await complete()).status,503)
  Object.assign(f.env,{DESKTOP_PRIVATE_PILOT:'true',HF_PUBLIC_PKCE:'false',HF_CLIENT_SECRET:random()})
  assert.equal((await complete()).status,503)
  assert.deepEqual(f.history,[])
  f.allowHF()
  f.endpoint.identity.name='other'
  assert.equal((await complete()).headers.get('location'),HOST+'/declined')
  assert.equal((await f.post('token',data)).status,403)
  assert.equal(f.history.at(-1).url,'https://huggingface.co/oauth/revoke')
})
