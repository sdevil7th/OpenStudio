import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { shell, syntheticPrevious, verify } from './static_release.mjs'

const read = path => readFileSync(new URL('../../frontend/' + path, import.meta.url))
const js = '/assets/index-01234567.js'
const css = '/assets/index-89abcdef.css'
const model = '/assets/basic_pitch_nmp-12345678.onnx'
const files = new Map([
  ['/_headers', read('web/static/_headers')],
  ['/manifest.webmanifest', read('web/static/manifest.webmanifest')],
  ['/licenses.txt', Buffer.from('Rehearsal')],
  ['/index.html', Buffer.from('<link href="/manifest.webmanifest"><link href="/apple-touch-icon.png">' +
    '<link href="/icon-32x32.png"><script src="' + js + '"></script><link href="' + css + '">')],
  [js, Buffer.from('console.info("Local preview")')], [css, Buffer.from('body { color: black }')],
])
for (const icon of ['icon-32x32.png', 'apple-touch-icon.png', 'android-chrome-192x192.png', 'android-chrome-512x512.png'])
  files.set('/' + icon, read('public/' + icon))

function fixture(changes = []) {
  const copy = new Map(files)
  for (const [path, content] of changes) copy.set(path, Buffer.from(content))
  copy.set('/sw.js', Buffer.from(shell(copy).worker))
  return copy
}

test('a distinct prior shell has the same offline resources and leaves the candidate untouched', () => {
  const checked = verify(fixture())
  const prior = syntheticPrevious(checked)
  assert.notEqual(checked.digest, prior.digest)
  assert.deepEqual(checked.paths, prior.paths)
  assert.deepEqual(checked.paths, [...files.keys()].filter(path => path !== '/_headers').sort())
  assert.equal(verify(checked.files).digest, checked.digest)
})

test('stale hashes, worker additions, orphaned resources and missing shell inputs fail', () => {
  assert.throws(() => verify(fixture().set(js, Buffer.from('different'))), /Service worker/)
  const changed = fixture()
  changed.set('/sw.js', Buffer.concat([changed.get('/sw.js'), Buffer.from('\nself.skipWaiting()')]))
  assert.throws(() => verify(changed), /Service worker/)
  assert.throws(() => verify(fixture([[js, 'const path = "/assets/missing-01234567.js"']])), /Broken asset/)
  const incomplete = fixture()
  incomplete.delete('/licenses.txt')
  assert.throws(() => verify(incomplete), /Missing/)
})

test('credential-shaped literals, tracking requests and private files are rejected even if recached', () => {
  for (const path of ['/.env', '/master.wav', '/assets/index-01234567.js.map', '/session.osproj'])
    assert.throws(() => verify(fixture([[path, 'text']])), /Unexpected asset/)
  assert.throws(() => verify(fixture([[js, 'const client_secret="do-not-bundle"']])), /credential/)
  for (const code of ['navigator.sendBeacon("/count")', 'fetch("https://example.invalid/pixel")'])
    assert.throws(() => verify(fixture([[js, code]])), /Telemetry/)
  assert.throws(() => verify(fixture([[css, 'body {background:url(//example.invalid/t)}']])), /Remote stylesheet/)
  assert.throws(() => verify(fixture([['/index.html', files.get('/index.html') +
    '<script src="https://example.invalid/remote.js"></script>']])), /external asset/)
})

test('the direct sign-in and pinned SDK exceptions stay narrowly scoped', () => {
  const cloud = '/assets/cloud.worker-01234567.js'
  const call = 'fetch("https://auth.openstudio.org.in/v1/"+operation)'
  verify(fixture([[cloud, call]]))
  assert.throws(() => verify(fixture([[cloud, call.replace('.in/', '.in.example.invalid/')]])), /Telemetry/)
  assert.throws(() => verify(fixture([['/assets/other-01234567.js', call]])), /Telemetry/)
  assert.throws(() => verify(fixture([[cloud, call + '\nconst client_secret="do-not-bundle"']])), /credential/)
  assert.throws(() => verify(fixture([[cloud, 'const module="data:application/octet-stream;base64,AA=="']])),
    /Unreviewed Hub hash module/)
  const older = files.get('/_headers').toString().replace(/connect-src [^;]+;/, "connect-src 'self';")
  const previous = fixture([['/_headers', older]])
  assert.throws(() => verify(previous), /headers/)
  verify(previous, true)
  const source=files.get('/_headers').toString()
  for(const policy of [source,older]){
    const prePicture=fixture([['/_headers',policy.replace("media-src 'self' blob:; ",'')]])
    assert.throws(()=>verify(prePicture),/headers/)
    verify(prePicture,true)
    assert.throws(()=>verify(fixture([['/_headers',policy.replace("media-src 'self' blob:;","media-src *;")]]),true),/headers/)
  }
})

test('static headers, launch manifest and canonical icons cannot silently change', () => {
  assert.throws(() => verify(fixture([['/_headers', "/*\n  Content-Security-Policy: default-src *"]])), /headers/)
  assert.throws(() => verify(fixture([['/manifest.webmanifest', '{}']])), /manifest/)
  assert.throws(() => verify(fixture([['/apple-touch-icon.png', 'changed']])), /icon/)
})

test('only the approved and credited Basic Pitch model bytes can ship', () => {
  const data = read('../resources/models/basic_pitch_nmp.onnx')
  const provenance = read('../resources/models/basic_pitch_nmp.provenance.json')
  assert.throws(() => verify(fixture([['/assets/other-12345678.onnx', data]])), /Unapproved model/)
  assert.throws(() => verify(fixture([[model, 'other bytes']])), /model differs/)
  assert.throws(() => verify(fixture([[model, data]])), /provenance missing/)
  assert.ok(verify(fixture([[model, data], ['/licenses.txt', provenance]])).paths.includes(model))
})

test('cache backend failures retry only known same-origin app files and never duplicate a fetch',async()=>{
  const { runInNewContext }=await import('node:vm')
  for(const mode of ['open-error','read-error','missing','hit','offline']) {
    const calls=[]
    const actions={}
    const origin='https://local.invalid'
    runInNewContext(shell(files).worker,{
      URL, self:{location:{origin},addEventListener:(type,fn)=>{actions[type]=fn}},
      caches:{open:async()=>{
        if(mode==='open-error') throw Error('Cache unavailable')
        return {match:async path=>{
          if(mode==='read-error') throw Error('Read failed')
          return mode==='hit'?'cached '+path:undefined
        }}
      }},
      fetch:async request=>{
        calls.push(request)
        if(mode==='offline') throw Error('Offline')
        return 'network'
      },
    })
    const request={method:'GET',url:origin+js}
    let answer
    const respondWith=p=>{answer=p}
    for(const url of [origin+'/selected.wav',origin+js+'?session=1','https://invalid.example'+js])
      actions.fetch({request:{...request,url},respondWith})
    actions.fetch({request:{...request,method:'POST'},respondWith})
    assert.equal(answer,undefined)
    actions.fetch({request,respondWith})
    if(mode==='offline') await assert.rejects(answer,/Offline/)
    else assert.equal(await answer,mode==='hit'?'cached '+js:'network')
    assert.deepEqual(calls,mode==='hit'?[]:[request])
  }
})
