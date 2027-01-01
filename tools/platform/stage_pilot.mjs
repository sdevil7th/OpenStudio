// Prepare a reviewed Pages upload. No secrets, service dependencies or deploys.
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readBundle, verify } from './static_release.mjs'

const webOrigin = 'https://studio.openstudio.org.in'
const authOrigin = 'https://auth.openstudio.org.in'
const web = '4ca42210eb0e687d6aebd5be776d841007c0e10f81ef366b61499795f999e92d'
const privacy = '995d8c5db99f1dc56ed15c181aa880316761c348f99680b6586207f5445dee04'
const root = fileURLToPath(new URL('../../',import.meta.url))
const sha = data => createHash('sha256').update(data).digest('hex')

function candidate() {
  const { files, digest } = verify(readBundle(join(root,'frontend/dist-web')))
  assert.equal(digest,web,'Review the new web build before including it in a pilot')
  const path=join(root,'../openstudio-website/docs/pilot/privacy.html')
  assert.ok(lstatSync(path).isFile())
  const notice=readFileSync(path)
  assert.equal(sha(notice),privacy,'Review the website notice before updating its pin')
  files.set('/privacy.html',notice)
  // Keep notice changes outside the offline editor cache. Pages normalizes
  // privacy.html to /privacy. A top-level 404 also disables its SPA fallback.
  files.set('/404.html',Buffer.from('<!doctype html><title>OpenStudio</title><p>Page unavailable.</p>'))
  files.set('/_headers',Buffer.from(files.get('/_headers').toString()
    .replace('/*\n','/*\n  X-Robots-Tag: noindex, nofollow\n')+
    '\n/privacy\n  Cache-Control: no-store\n/\n  Cache-Control: no-cache\n'))
  return files
}

function stage(files,target) {
  const dir=resolve(target)
  mkdirSync(dir) // Never overlay an old deploy directory or include a stray file.
  mkdirSync(join(dir,'assets'))
  for(const [path,data] of files) {
    const dest=join(dir,path)
    writeFileSync(dest,data,{flag:'wx'})
    assert.ok(data.equals(readFileSync(dest)))
  }
  console.log('Verified', files.size, 'files for the Studio pilot. No upload performed.')
}

async function live(files) {
  // Only public bytes and preflights. Do not start sessions, read a user's
  // projects, follow unexpected redirects or consume an OAuth code.
  const run = (url,options)=>fetch(url,{...options,redirect:'error',signal:AbortSignal.timeout(12000)})
  const paths=['/','/privacy','/sw.js','/manifest.webmanifest']
  for (const path of paths) {
    const response=await run(webOrigin+path)
    assert.equal(response.status,200,path)
    const item=path==='/'?'/index.html':path==='/privacy'?'/privacy.html':path
    assert.equal(sha(Buffer.from(await response.arrayBuffer())),sha(files.get(item)),path)
    assert.ok(response.headers.get('x-robots-tag')?.includes('noindex'))
    if(path==='/privacy') assert.match(response.headers.get('cache-control')??'',/no-store/)
    if(path==='/') {
      assert.equal(response.headers.get('cross-origin-opener-policy'),'same-origin')
      assert.equal(response.headers.get('cross-origin-embedder-policy'),'require-corp')
      assert.ok(response.headers.get('content-security-policy')?.includes(authOrigin))
    }
    console.log('Verified',path)
  }
  for (const origin of [webOrigin,'https://invalid.example']) {
    const answer=await run(authOrigin+'/v1/start',{method:'OPTIONS',headers:{
      Origin:origin,'Access-Control-Request-Method':'POST','Access-Control-Request-Headers':'content-type'}})
    assert.equal(answer.status,origin===webOrigin?204:403)
    assert.equal(answer.headers.get('access-control-allow-origin'),origin===webOrigin?origin:null)
    assert.equal(answer.headers.get('access-control-allow-credentials'),origin===webOrigin?'true':null)
  }
  console.log('Verified browser origin policy. Account delivery still requires a separate live test.')
}

const arg=process.argv[2]
assert.ok(arg && process.argv.length===3,'Specify a new staging directory or --check-live')
const files=candidate()
if(arg==='--check-live') await live(files)
else stage(files,arg)
