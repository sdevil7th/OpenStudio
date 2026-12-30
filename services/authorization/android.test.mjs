import test from 'node:test'
import assert from 'node:assert/strict'
import {environment, ANDROID, APP, random, googleScope} from './fixture.mjs'

test('Android Drive requires a distinct owner enablement and never accepts codes from the website',async t=>{
  const f=environment(t)
  const payload={provider:'google',session:random(),code:random()}
  assert.equal((await f.api('android',payload,ANDROID)).status,503)
  f.env.ANDROID_GOOGLE_AUTH='true'
  assert.equal((await f.api('android',payload,APP)).status,403)
  assert.equal((await f.api('android',{...payload,provider:'huggingface'},ANDROID)).status,403)
  assert.equal((await f.api('android',{...payload,redirect:'any'},ANDROID)).status,400)
  assert.equal((await f.api('android',{...payload,code:'invalid code'},ANDROID)).status,400)
  assert.equal((await f.api('start',{provider:'google',session:random()},ANDROID)).status,403)
  f.env.WEB_PILOT_ONLY='true'
  assert.equal((await f.api('android',payload,ANDROID)).status,503)
  assert.equal(f.history.length,0)
  assert.deepEqual(f.rows(),[])
})

test('Android one-use consent, encrypted refresh, disconnect and login isolation',async t=>{
  const f=environment(t)
  f.env.ANDROID_GOOGLE_AUTH='true'
  const data={provider:'google',session:random()}
  const payload={...data,code:random()}
  const accepted=await f.api('android',payload,ANDROID)
  assert.equal(accepted.status,200)
  const token=await accepted.json()
  assert.equal(token.accessToken,'test-access-token-1')
  assert.equal(f.history[0].code,payload.code)
  assert.equal(f.history[0].redirect_uri,'')
  assert.equal((await f.api('android',payload,ANDROID)).status,409)
  assert.equal(f.history.length,1)
  const storage=JSON.stringify(f.rows())
  for (const value of [data.session,payload.code,token.accessToken,'refresh-1']) assert(!storage.includes(value))
  assert.equal((await f.api('token',data,APP)).status,401)
  f.advance(3601)
  assert.equal((await (await f.api('token',data,ANDROID)).json()).accessToken,'test-access-token-2')
  assert.equal(f.history[1].refresh_token,'refresh-1')
  assert.equal((await f.api('disconnect',data,ANDROID)).status,204)
  assert.equal((await f.api('token',data,ANDROID)).status,401)
})

test('reject missing or additional scopes and request fresh consent only for a missing offline grant',async t=>{
  const f=environment(t)
  f.env.ANDROID_GOOGLE_AUTH='true'
  for(const [scope,status] of [['',403],[googleScope+' profile',403],[googleScope,428]]) {
    f.endpoint.reply=()=>Response.json({scope,access_token:random(),token_type:'bearer',expires_in:3600})
    assert.equal((await f.api('android',{provider:'google',session:random(),code:random()},ANDROID)).status,status)
    assert.equal(f.rows().length,0)
  }
})
test('sign-out wins even when a new exchange reuses the device slot',async t=>{
  const f=environment(t)
  f.env.ANDROID_GOOGLE_AUTH='true'
  const data={provider:'google',session:random()}
  const started=Promise.withResolvers(),resume=Promise.withResolvers()
  f.endpoint.reply=async()=>{
    started.resolve()
    await resume.promise
    return Response.json({scope:googleScope,refresh_token:random(),access_token:random(),token_type:'bearer',expires_in:3600})
  }
  const first=f.api('android',{...data,code:random()},ANDROID)
  await started.promise
  assert.equal((await f.api('disconnect',data,ANDROID)).status,204)
  f.endpoint.reply=null
  assert.equal((await f.api('android',{...data,code:random()},ANDROID)).status,200)
  resume.resolve()
  assert.equal((await first).status,401)
  assert.equal(f.rows().length,1)
  assert.equal((await (await f.api('token',data,ANDROID)).json()).accessToken,'test-access-token-2')
})

test('private Android sign-in checks each provider independently and preserves web and disconnect',async t=>{
  const f=environment(t)
  const g={provider:'google',session:random()}
  const h={provider:'huggingface',session:random()}
  Object.assign(f.env,{ANDROID_PRIVATE_PILOT:'true',ANDROID_HF_AUTH:'false'})
  assert.equal((await f.api('start',g,ANDROID)).status,403)
  assert.equal((await f.api('token',g,ANDROID)).status,503)
  assert.equal((await f.api('start',h,ANDROID)).status,503)
  assert.equal((await f.api('start',g,APP)).status,200)
  assert.equal((await f.api('disconnect',h,ANDROID)).status,204)
  f.env.ANDROID_GOOGLE_AUTH='true'
  assert.equal((await f.api('token',g,ANDROID)).status,401)
  f.env.ANDROID_HF_AUTH='true'
  assert.equal((await f.api('start',h,ANDROID)).status,503)
  delete f.env.HF_CLIENT_SECRET
  f.env.HF_PUBLIC_PKCE='true'
  assert.equal((await f.api('start',h,ANDROID)).status,503)
  f.env.HF_PILOT_NAME_HASH=random()
  assert.equal((await f.api('start',h,ANDROID)).status,200)
  f.env.WEB_PILOT_ONLY='true'
  assert.equal((await f.api('token',h,ANDROID)).status,503)
  assert.equal((await f.api('disconnect',h,ANDROID)).status,204)
  assert.equal(f.history.length,0)
})
