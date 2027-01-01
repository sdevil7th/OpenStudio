// Probe the private service without issuing a grant, starting a pairing or
// touching a real session. Intentionally omit the native authorization code.
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'

const android='https://appassets.androidplatform.net'
const web='https://studio.openstudio.org.in'
const host='https://auth.openstudio.org.in/v1/'
const invalid='https://invalid.example'
for(const [origin,path,provider,status] of [
  [web,'start',null,204],
  [android,'start',null,204],
  [android,'android',null,204],
  [android,'android','google',400],
  [web,'android','google',403],
  [android,'start','google',403],
  [invalid,'token','google',403],
  ...[web,android].flatMap(origin=>['google','huggingface'].map(provider=>[origin,'token',provider,401])),
]) {
  const headers=provider ? {origin,'content-type':'application/json'} :
    {origin,'access-control-request-method':'POST','access-control-request-headers':'content-type'}
  const reply=await fetch(host+path,{method:provider?'POST':'OPTIONS',headers,redirect:'error',
    body:provider ? JSON.stringify({provider,session:randomBytes(32).toString('base64url')}) : undefined,
    signal:AbortSignal.timeout(12000)})
  await reply.body?.cancel()
  const label=origin===web?'web':origin===android?'android':'invalid'
  console.log(label,path,provider??'preflight',reply.status)
  assert.equal(reply.status,status)
  const allowed=origin!==invalid && !(origin===web && path==='android')
  assert.equal(reply.headers.get('access-control-allow-origin'),allowed?origin:null)
  assert.equal(reply.headers.get('access-control-allow-credentials'),allowed && origin===web && path==='start'?'true':null)
}
console.log('Private authorization routing and denial checks passed. No credentials used.')
