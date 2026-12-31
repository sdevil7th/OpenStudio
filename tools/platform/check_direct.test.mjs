// Full editor ⇄ local Worker/D1 fixture ⇄ two intercepted storage APIs.
// Nothing leaves the browser test environment. No operator account or logs of tokens.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { readFile, writeFile } from 'node:fs/promises'
import { extname, resolve } from 'node:path'
import { environment, APP, ANDROID, HOST } from '../../services/authorization/fixture.mjs'
import { verifyTestBundle } from './qa_bundle.mjs'
import { driveFixture } from './direct_drive_fixture.mjs'
import { hfFixture } from './direct_hf_fixture.mjs'

const engines=createRequire(new URL('../../frontend/package.json',import.meta.url))('playwright')
const bundle=verifyTestBundle()
const types={'.html':'text/html','.js':'text/javascript','.css':'text/css','.onnx':'application/octet-stream',
  '.wasm':'application/wasm','.png':'image/png','.webmanifest':'application/manifest+json'}
const headers=Object.fromEntries(bundle.files.get('/_headers').toString().split('/sw.js')[0].trim().split('\n').slice(1)
  .map(row=>[row.slice(0,row.indexOf(':')).trim(),row.slice(row.indexOf(':')+1).trim()]))
const button=(p,name)=>p.getByRole('button',{name,exact:typeof name==='string'}).first()
const click=(p,name)=>button(p,name).click()
const cloud='Google Drive & Hugging Face'
// Advance only the isolated sign-in service clock. Keep the real scheduler,
// workers, storage and editor clocks running normally. Reject stale access
// until each device has actually renewed with the intercepted broker.
const month=process.env.OPENSTUDIO_CHECK_SYNC_MONTH==='1'
const week=month || process.env.OPENSTUDIO_CHECK_SYNC_WEEK==='1'
// Optional real idle time with a pending edit. Keep the other profile alive.
// Node's Date clock belongs to the broker fixture. Measure elapsed time with
// the monotonic clock and let browser workers and idle timers run normally.
const offlineSeconds=Number(process.env.OPENSTUDIO_CHECK_OFFLINE_SECONDS??0)
assert(Number.isSafeInteger(offlineSeconds) && offlineSeconds>=0 && offlineSeconds<=86400 && (week || !offlineSeconds),
  'Use an integer number of seconds up to 86400 with the week or month fixture')
const slowOpen=process.env.OPENSTUDIO_CHECK_SLOW_OPEN==='1'
const checkStall=process.env.OPENSTUDIO_CHECK_SYNC_STALL==='1'
const checkLibrary=process.env.OPENSTUDIO_CHECK_LIBRARY_WAIT==='1'
const checkRecovery=process.env.OPENSTUDIO_CHECK_PRIVATE_RECOVERY==='1'
assert(!checkLibrary || !(week || slowOpen || checkStall || checkRecovery),
  'Library waits end before transfer. Run them separately from multi-day, slow-open, recovery and stalled saves.')
// Drop the first foreground save before the worker receives it. Shorten
// only its ten-minute inactivity alarm. Leave IndexedDB, real retry time,
// provider traffic and the replacement worker unmodified.
async function stallOnce(page) {
  await page.evaluate(()=>{
    const send=Worker.prototype.postMessage,stop=Worker.prototype.terminate
    const schedule=window.setTimeout
    let victim
    const state=window.stallProbe={dropped:false,retired:false,alarm:false}
    window.setTimeout=function(callback,delay,...args) {
      if (delay!==600000 || state.alarm) return schedule.call(window,callback,delay,...args)
      state.alarm=true
      return schedule.call(window,callback,200,...args)
    }
    Worker.prototype.postMessage=function(...args) {
      if(!victim && args[0]?.mode==='save' && args[0].snapshot) {
        victim=this
        state.dropped=true
        return
      }
      return send.apply(this,args)
    }
    Worker.prototype.terminate=function() {
      if(this===victim) state.retired=true
      return stop.call(this)
    }
  })
  await page.context().setOffline(false)
  await page.waitForFunction(()=>window.stallProbe.retired)
  assert.deepEqual(await page.evaluate(()=>window.stallProbe),{alarm:true,dropped:true,retired:true})
  const queued=()=>page.getByRole('status').filter({hasText:'Saved here · sync queued'}).first().waitFor()
  const library=async()=>{
    await click(page,'Session options')
    await click(page,'Project library & backup')
    await queued()
  }
  await library()
  await page.reload()
  await page.locator('.audio-clip').nth(1).waitFor({state:'attached'})
  await library()
}
// Exercise the recovery guide when a pending local edit prevents opening
// another cloud version. Keep the export and both codes inside the fixture.
async function verifyPrivateRecovery(page,guest,title,project,libraryCode) {
  const library=async p=>{
    await click(p,'Session options')
    await click(p,'Project library & backup')
  }
  const print=async p=>{
    await click(p,'Export')
    const pending=p.waitForEvent('download')
    await click(p,'Stereo mix · WAV')
    const bytes=await readFile(await (await pending).path())
    assert.equal(bytes.length,wav.length)
    assert(bytes.subarray(44).some(Boolean))
    return bytes.subarray(44)
  }
  // Keep local File reads available on WebKit while the editor is offline.
  await page.evaluate(()=>{
    Object.defineProperty(navigator,'onLine',{configurable:true,value:false})
    dispatchEvent(new Event('offline'))
  })
  await page.locator('.audio-clip').click()
  await page.locator('.ruler').click({position:{x:64,y:6}})
  await click(page,'Split at playhead')
  await page.locator('.audio-clip').nth(1).waitFor({state:'attached'})
  const edited=await print(page)
  await library(page)
  await click(page,'Export private copy')
  const recovery=await page.getByLabel('Recovery code').inputValue()
  assert(/^[A-Za-z0-9_-]{43}$/.test(recovery) && recovery!==libraryCode.slice('oslib1-'.length),
    'Private recovery needs its own valid code')
  await page.getByLabel('I saved the code separately').check()
  const saving=page.waitForEvent('download')
  await click(page,'Save encrypted file')
  const file=await saving
  const buffer=await readFile(await file.path())
  assert.equal(buffer.subarray(0,8).toString(),'OSPRIV01')
  await library(guest)
  await click(guest,'Open private copy')
  await guest.getByLabel('Private project file').setInputFiles({
    name:'Rescued.osprivate',mimeType:'application/octet-stream',buffer})
  await guest.getByLabel('Recovery code').fill(recovery)
  await click(guest,'Unlock project')
  await guest.locator('.audio-clip').nth(1).waitFor({state:'attached'})
  await guest.reload()
  await guest.locator('.audio-clip').nth(1).waitFor({state:'attached'})
  assert.equal(await guest.locator('.audio-clip').count(),2)
  assert((await print(guest)).equals(edited),'Independent recovery changed the split mix')
  await click(page,cloud)
  const browse=button(page,'Browse other projects')
  await browse.waitFor()
  assert(await browse.isDisabled(),'Export must not mark pending edits as delivered')
  await click(page,'Close')
  await library(page)
  await click(page,'Stop syncing this project')
  await button(page,'Stop syncing this project').waitFor({state:'hidden'})
  await page.evaluate(()=>{
    Reflect.deleteProperty(navigator,'onLine')
    dispatchEvent(new Event('online'))
  })
  await click(page,cloud)
  await click(page,title)
  await project.click()
  await page.getByLabel('Project recovery code').fill(libraryCode)
  await click(page,'Find cloud versions')
  await click(page,/^Untitled session/)
  await click(page,'Open version')
  await page.getByRole('dialog',{name:'Project library'}).waitFor({state:'hidden'})
  await page.locator('.audio-clip').waitFor({state:'attached'})
  assert.equal(await page.locator('.audio-clip').count(),1)
  assert((await print(page)).equals(wav.subarray(44)),'Cloud version changed during recovery')
  assert.equal(await guest.locator('.audio-clip').count(),2)
}

const checkRemix=process.env.OPENSTUDIO_CHECK_REMIX_SYNC==='1'
const checkExchange=checkRemix || process.env.OPENSTUDIO_CHECK_CLOUD_EXCHANGE==='1'
const checkComparison=process.env.OPENSTUDIO_CHECK_COMPARE==='1'
const checkArrangement=process.env.OPENSTUDIO_CHECK_ARRANGEMENT==='1'

// Exercise the actual UI and encrypted project settings. The added
// metadata must survive another profile without changing the mix print.
async function arrange(page,restore){
  await page.locator('.audio-clip').first().click()
  await click(page,'More edits')
  await click(page,'Track properties')
  const safe=page.getByRole('checkbox',{name:/Record-safe/})
  if(restore){
    assert(await safe.isChecked())
    await click(page,'Close')
  }else{
    await safe.check()
    await click(page,'Apply')
  }
  if(restore) {
    assert.equal(await button(page,'Current lyric or speech cue').textContent(),'Private test cue')
    await click(page,'Chords')
    assert.equal(await page.getByLabel('Project scale').inputValue(),'dorian')
    assert.equal(await page.getByRole('combobox',{name:'Chord quality 1',exact:true}).inputValue(),'major7')
    await click(page,'Close')
  }else{
    await click(page,'Session options')
    await click(page,'Lyrics & captions')
    await page.getByLabel('Cue text').fill('Private test cue')
    await click(page,'Save cue')
    await button(page,'Export SRT').waitFor()
    await page.getByRole('button',{name:'Export SRT',disabled:false}).waitFor()
    await click(page,'Close')
    await click(page,'Session options')
    await click(page,'Chord track')
    await page.getByLabel('Project scale').selectOption('dorian')
    await click(page,'Add chord')
    await page.getByRole('combobox',{name:'Chord quality 1',exact:true}).selectOption('major7')
    await click(page,'Save chord track')
    await button(page,'Chords').waitFor()
  }
  await click(page,'Session options')
  await click(page,'Sample pads')
  const source=page.getByRole('combobox',{name:'Sample for pad 1',exact:true})
  if(restore){
    assert(await source.inputValue())
    assert.equal(await source.locator('option:checked').textContent().then(s=>s.includes('Probe')),true)
    assert.equal(await page.getByLabel(/Pitch ·/).inputValue(),'-12')
    assert(await page.getByLabel('Loop this pad').isChecked())
    await click(page,'Close')
  }else{
    await source.selectOption({index:1})
    await page.getByLabel(/Pitch ·/).press('Home')
    await page.getByLabel('Loop this pad').check()
    await click(page,'Save pad bank')
  }
}
// The restored pad pins the source window. Exercise the real refusal and
// explicit release before splitting, including on day one of a longer run.
async function releasePadForSplit(page) {
  const clips=page.locator('.audio-clip')
  assert.equal(await clips.count(),restoredClips)
  await page.locator('.ruler').click({position:{x:64,y:6}})
  await click(page,'Split at playhead')
  const warning=page.getByRole('alert').filter({hasText:'reassign pad 1'})
  await warning.waitFor()
  assert.match(await warning.innerText(),/Unassigned/)
  assert.equal(await clips.count(),restoredClips)
  await warning.getByRole('button',{name:'Dismiss'}).click()
  await click(page,'Session options')
  await click(page,'Sample pads')
  const pad=page.getByRole('combobox',{name:'Sample for pad 1',exact:true})
  assert(await pad.inputValue())
  await pad.selectOption({value:''})
  await click(page,'Save pad bank')
}
const rate=48000, frames=rate*2
const wav=Buffer.alloc(44+frames*4)
wav.write('RIFF'); wav.writeUInt32LE(wav.length-8,4); wav.write('WAVEfmt ',8)
wav.writeUInt32LE(16,16); wav.writeUInt16LE(1,20); wav.writeUInt16LE(2,22)
wav.writeUInt32LE(rate,24); wav.writeUInt32LE(rate*4,28)
wav.writeUInt16LE(4,32); wav.writeUInt16LE(16,34)
wav.write('data',36); wav.writeUInt32LE(wav.length-44,40)
for(let i=44;i<wav.length;i+=4) {wav.writeInt16LE(4096,i);wav.writeInt16LE(-8192,i+2)}

// Optional multi-track recovery pass. The twelve stereo parts sum to
// the original fixture exactly. Losing a stem, restoring a muted track as
// audible, or publishing a clip twice changes the restored WAV.
const checkStems=process.env.OPENSTUDIO_CHECK_STEM_SYNC==='1'
// Opt-in against local fixtures only. Never fetch or package weights. Compare
// the restored print with the first device because separated parts need not
// sum to a bit-exact copy of the input.
const deviceModels=process.env.OPENSTUDIO_PRIVATE_BS_DIR
if(deviceModels) assert(!checkStems && process.env.OPENSTUDIO_CONFIRM_BS_RIGHTS==='1',
  'This separate private test requires explicit checkpoint permission.')
// Opt-in local pitch recovery. Use a deterministic test signal and compare
// rendered PCM separately from editable note state after a cold restore.
const checkPitch=process.env.OPENSTUDIO_CHECK_PITCH_SYNC==='1'
if(checkPitch) {
  assert(!checkStems && !deviceModels,'Run the pitch and stem fixtures separately.')
  for(let i=0;i<frames;i++) {
    const v=Math.round(4096*Math.sin(i*2*Math.PI*436/rate))
    wav.writeInt16LE(v,44+i*4)
    wav.writeInt16LE(v,46+i*4)
  }
}
// The native check expects precisely one non-repeating stereo source,
// an offline split and a copy recovered by the other profile.
const desktopQA=process.env.OPENSTUDIO_CHECK_DESKTOP_DIR
if(desktopQA) {
  assert(checkArrangement && !week && !deviceModels && !checkStems && !checkPitch && !checkExchange)
  let seed=73
  for(let i=44;i<wav.length;i+=2) {
    seed=(Math.imul(seed,1664525)+1013904223)>>>0
    wav.writeInt16LE((seed>>>19)-4096,i)
  }
}
async function openPitch(page) {
  await click(page,'More edits')
  await click(page,'Effects, pitch & NAM')
  await click(page,'Pitch')
}
async function printPitch(page) {
  await openPitch(page)
  await click(page,'Analyze pitch')
  await click(page,'Split note')
  await page.getByText('Draw bend',{exact:true}).click()
  await page.getByLabel('Bend offset').fill('225')
  await page.getByLabel('Target offset').fill('-120')
  await click(page,'Render')
  await click(page,'Apply')
  await page.getByRole('dialog',{name:'Clip processing'}).waitFor({state:'hidden'})
  return readPrint(page)
}
async function verifyPitch(page) {
  await page.locator('.audio-clip').first().click()
  await openPitch(page)
  await click(page,'Next note')
  await page.getByText('Draw bend',{exact:true}).click()
  assert.equal(await page.getByLabel('Bend offset').inputValue(),'225')
  assert.equal(await page.getByLabel('Target offset').inputValue(),'-120')
  await click(page,'Close processing')
}
const restoredClips=deviceModels?7:checkStems?13:1
async function localPrint(page) {
  await click(page,'More edits')
  await click(page,'Audio to notes & stems')
  await page.getByText('AI stems on this device',{exact:true}).click()
  await page.getByLabel('Local separation checkpoint').setInputFiles(resolve(deviceModels,'BS-Roformer-SW.ckpt'))
  await page.getByRole('checkbox',{name:/I have permission/}).check()
  await click(page,'Separate with BS-RoFormer SW')
  const add=button(page,'Add selected tracks')
  const problem=page.locator('p[role=status]').filter({hasText:/checkpoint|could not|requires|unavailable|stopped|invalid|retry|needs hardware|failed|space/i})
  await add.or(problem).first().waitFor({timeout:600000})
  if(!await add.isVisible()) throw Error(await problem.first().textContent())
  await add.click()
  await page.locator('.audio-clip').nth(6).waitFor({state:'attached'})
  assert.equal(await page.locator('.audio-clip').count(),7)
  return readPrint(page)
}
async function readPrint(page) {
  await click(page,'Export')
  let printed
  if(new URL(page.url()).origin===ANDROID) {
    // The first profile uses the Android origin. Capture its acknowledged
    // file chunks in memory and compare with a normal browser export.
    await page.evaluate(()=>{
      let expected=0,data=''
      window.OpenStudioFiles={onmessage:null,postMessage(message){
        if(message.startsWith('begin:')) expected=Number(message.split(':')[1])
        else if(message.startsWith('data:')) data+=atob(message.slice(5))
        else if(message==='finish' && expected===data.length) window.probeWav=btoa(data)
        else throw Error('Invalid Android export sequence.')
        queueMicrotask(()=>this.onmessage(new MessageEvent('message',{data:'ok'})))
      }}
    })
    await click(page,'Stereo mix · WAV')
    await page.waitForFunction(()=>!!window.probeWav)
    printed=Buffer.from(await page.evaluate(()=>window.probeWav),'base64')
    await page.evaluate(()=>{delete window.probeWav;delete window.OpenStudioFiles})
  } else {
    const pending=page.waitForEvent('download')
    await click(page,'Stereo mix · WAV')
    printed=await readFile(await (await pending).path())
  }
  console.log(checkPitch?'Pitch print and mix export complete.':'On-device separation and mix export complete.')
  assert.equal(printed.length,wav.length)
  assert(!printed.subarray(44).equals(wav.subarray(44)) && printed.subarray(44).some(Boolean))
  return printed
}
async function addStemFixture(page) {
  const names=['vocals','drums','bass','piano','ac_guitar','e_guitar','wind','pitched_perc','keys','sitar','sfx','strings']
  const meta=Buffer.from(JSON.stringify({version:1,model:'deformer-s',frames,
    source:createHash('sha256').update(wav).digest('hex'),stems:names.map(name=>({name,channels:2}))}))
  const header=Buffer.alloc(12)
  header.write('OSSTEMS1')
  header.writeUInt32LE(meta.length,8)
  const planes=names.flatMap((_,i)=>[.125,-.25].map(level=>{
    // Twelve distinct positive weights sum to one (1+...+11+62=128).
    const value=level*(i===11?62:i+1)/128
    return Buffer.from(new Float32Array(frames).fill(value).buffer)
  }))
  await click(page,'More edits')
  await click(page,'Audio to notes & stems')
  await page.getByText('Desktop helper & optional model',{exact:true}).click()
  await page.getByRole('checkbox',{name:/I confirm noncommercial/}).check()
  await page.getByLabel('Select desktop stems').setInputFiles({
    name:'Synthetic.osstems',mimeType:'application/octet-stream',buffer:Buffer.concat([header,meta,...planes]),
  })
  await click(page,'Add selected tracks')
  await page.locator('.audio-clip').nth(12).waitFor({state:'attached'})
  assert.equal(await page.locator('.audio-clip').count(),13)
}

// A third browser has no provider credentials. Only the two owner profiles
// can sync. The guest sees the invitation and sends back one editable take.
async function verifyRemix(page,code) {
  await click(page,'Session options')
  await click(page,'Project Settings')
  const notes=await page.getByLabel('Project notes').inputValue()
  assert(notes.includes('Private remix · Private fixture') && notes.includes('Credit · Owner'))
  assert(notes.includes('Owner invites Guest') && notes.includes('No permission to publish'))
  assert(notes.includes('Source revision · ') && !notes.includes(code))
  await click(page,'Cancel')
  return notes
}
async function exchangeFromRestore(owner,guest) {
  const panel=async p=>{
    await click(p,'Session options')
    await click(p,'Private collaboration')
  }
  const save=async(p,label)=>{
    const [download]=await Promise.all([p.waitForEvent('download'),click(p,label)])
    const buffer=await readFile(await download.path())
    assert.equal(buffer.subarray(0,8).toString(),'OSPRIV01')
    return {name:download.suggestedFilename(),mimeType:'application/octet-stream',buffer}
  }
  await panel(owner)
  await click(owner,'Invite a collaborator')
  await owner.getByLabel('From',{exact:true}).fill('Owner')
  await owner.getByLabel('To',{exact:true}).fill('Guest')
  await owner.getByRole('checkbox',{name:/Probe/}).check()
  if(checkRemix){
    await owner.getByLabel('Invite a private remix').check()
    await owner.getByLabel('Source title').fill('Private fixture')
    await owner.getByLabel('Source credit').fill('Owner')
    await owner.getByLabel(/I can authorize a private remix/).check()
  }
  const code=await owner.getByLabel('Exchange code').inputValue()
  const invitation=await save(owner,'Save encrypted invitation')
  await click(owner,'Close')
  const review=async(p,file)=>{
    await panel(p)
    await click(p,'Open an invitation or review takes')
    await p.getByLabel('Collaboration file').setInputFiles(file)
    await p.getByLabel('Exchange code').fill(code)
    await click(p,'Review file')
  }
  await review(guest,invitation)
  guest.once('dialog',dialog=>dialog.accept())
  await click(guest,'Open editable copy')
  await guest.locator('.audio-clip').nth(1).waitFor({state:'attached'})
  const expected=checkRemix?await verifyRemix(guest,code):undefined
  await click(guest,'Add track')
  await click(guest,'Instruments & drums')
  await click(guest,'C4 step 1')
  await click(guest,'E4 step 3')
  await guest.getByRole('dialog').getByRole('button',{name:'Add track',exact:true}).click()
  await guest.locator('.audio-clip').nth(2).waitFor({state:'attached'})
  await guest.reload()
  await review(guest,invitation)
  await click(guest,'Prepare a reply')
  await guest.getByRole('checkbox',{name:/Keys/}).check()
  await guest.getByRole('checkbox',{name:/Include editable patterns/}).check()
  const reply=await save(guest,'Save proposed takes')
  await review(owner,reply)
  await owner.getByText(/Base revision matches/).waitFor()
  await owner.getByRole('checkbox',{name:/Keys/}).check()
  await click(owner,'Add selected takes')
  await owner.locator('.audio-clip').nth(2).waitFor({state:'attached'})
  // Use a boolean comparison so a failed test cannot print codes or notes.
  if(checkRemix)assert(await verifyRemix(owner,code)===expected)
  return async page=>{
    if(checkRemix)assert(await verifyRemix(page,code)===expected)
  }
}

for(const browserName of ['chromium','webkit','firefox']) for(const provider of ['google','huggingface']) {
  const title=provider==='google'?'Google Drive':'Hugging Face'
  test(browserName+' '+provider+' direct account transfer and reload'+(deviceModels?' with local BS-RoFormer':checkStems?' with 12 stems':checkPitch?' with editable pitch':''),async t=>{
    const broker=environment(t)
    if (browserName==='chromium' && provider==='google') broker.env.ANDROID_GOOGLE_AUTH='true'
    const remote=provider==='google'?driveFixture():hfFixture()
    const browser=await engines[browserName].launch({headless:true})
    t.after(()=>browser.close())
    let reads=0,writes=0,remoteCalls=0,reference=wav
    let publications=0,providerMutations=0
    const faults=[]
    // Synthetic sessions only. Record response codes, never request bodies or links.
    const stages=[]
    const expired=new Set()
    const challenged=new Set()
    let expireOnRestart=false
    let revisionsRetired=0, chunksRetired=0
    const pages=[]
    let nextDelay=0,reconnectedAt,firstRetry
    let blockLibrary=false,libraryCalls=0,slowLimit
    async function device(second=false,guest=false) {
      const client=pages.length+1
      const origin=!second && browserName==='chromium'?ANDROID:APP
      const context=await browser.newContext({viewport:{width:second?390:320,height:800},serviceWorkers:'block'})
      await context.addInitScript(()=>{
        Object.defineProperty(window,'showDirectoryPicker',{value:undefined})
        if (location.hash==='#cloud-job') window.OpenStudioCloudJob={postMessage:s=>{window.result=s}}
        else window.OpenStudioCloudSchedule={onmessage:null,postMessage(s){
          window.schedule=s
          const id=s.split(':')[1]
          queueMicrotask(()=>this.onmessage?.(new MessageEvent('message',{data:id+':scheduled'})))
        }}
      })
      const native=origin===ANDROID && provider==='google'
      if(native) await context.addInitScript(()=>{
        if(location.hash==='#cloud-job') return
        window.OpenStudioGoogleDrive={onmessage:null,postMessage(message){
          const [id,action]=message.split(':')
          if(action!=='connect') throw Error('Unexpected consent operation.')
          queueMicrotask(()=>this.onmessage(new MessageEvent('message',{data:id+':code:one-use-fixture-value'})))
        }}
      })
      await context.route('**/*',async route=>{
        const req=route.request(),url=new URL(req.url())
        try {
          if (url.protocol==='blob:' || url.protocol==='data:') return route.continue()
          if (url.origin===origin) {
            // Do not challenge the previous page's last idle poll. A reload
            // can abort that request before the old worker sees its 401.
            if (client===2 && expireOnRestart && req.isNavigationRequest() && url.pathname==='/') {
              expireOnRestart=false
              expired.add(client)
            }
            const path=url.pathname==='/'?'/index.html':url.pathname
            const bytes=bundle.files.get(path)
            if(!bytes) return route.fulfill({status:404})
            return route.fulfill({status:200,headers:{...headers,'Content-Type':types[extname(path)]??'text/plain'},body:bytes})
          }
          assert(!guest,'An invitation must work without cloud access')
          const cors={'access-control-allow-origin':origin,'access-control-allow-methods':'POST,GET,PUT,OPTIONS,HEAD',
            'access-control-allow-headers':req.headers()['access-control-request-headers']??'*',
            'access-control-expose-headers':'Link,ETag','cross-origin-resource-policy':'cross-origin'}
          if(req.method()==='OPTIONS' && url.origin===HOST)
            return route.fulfill({status:204,headers:Object.fromEntries((await broker.request(url.href,
              {method:'OPTIONS',headers:{Origin:origin,'Access-Control-Request-Method':'POST'}})).headers)})
          if(req.method()==='OPTIONS')return route.fulfill({status:204,headers:cors})
          if(url.origin===HOST) {
            assert(url.pathname.startsWith('/v1/'))
            const data=req.postDataJSON()
            assert.equal(data.provider,provider)
            if (url.pathname==='/v1/disconnect') await new Promise(resolve=>setTimeout(resolve,400))
            const result=await broker.api(url.pathname.slice(4),data,origin)
            if (url.pathname==='/v1/token' && result.status===200 && data.renew===true && challenged.has(client)) {
              expired.delete(client)
              challenged.delete(client)
            }
            stages.push([client,['start','token','disconnect'].find(op=>url.pathname==='/v1/'+op) ?? 'other',result.status])
            return route.fulfill({status:result.status,headers:Object.fromEntries(result.headers),body:await result.text()})
          }
          if (expired.has(client) && url.origin===(provider==='google'?'https://www.googleapis.com':'https://huggingface.co')) {
            challenged.add(client)
            return route.fulfill({status:401,headers:cors,body:'{}'})
          }
          if(client===2 && req.method()==='GET'){
            libraryCalls++
            if(blockLibrary){
              blockLibrary=false
              if(slowLimit)await slowLimit
              return route.fulfill({status:429,headers:{...cors,'retry-after':'5','access-control-expose-headers':'Retry-After'},body:'{}'})
            }
          }
          if(nextDelay && client===2 && req.method()==='GET') {
            const wait=nextDelay
            nextDelay=0
            await new Promise(resolve=>setTimeout(resolve,wait))
          }
          if(client===1 && reconnectedAt!==undefined) firstRetry??=performance.now()
          remoteCalls++
          // Upload counts exclude Drive trash requests. Guard against any
          // mutation during recovery, including a PATCH or future DELETE.
          if(!['GET','HEAD'].includes(req.method())) providerMutations++
          if(req.method()==='POST') {
            writes++
            // Make a verified-count update observable even on fast loopback storage.
            if(checkStems && provider==='google' && client===1 && writes===5)
              await new Promise(resolve=>setTimeout(resolve,3500))
          } else reads++
          const result=await remote(req)
          if(checkStems && provider==='huggingface' && req.method()==='POST' &&
             url.pathname.endsWith('/batch') && result.status===200) publications++
          if(req.method()==='PATCH' && result.status>=200 && result.status<300) {
            const item=JSON.parse(result.body)
            assert.equal(item.trashed,true)
            if(item.name.endsWith('.osrevision')) revisionsRetired++
            else {
              assert(item.name.endsWith('.oschunk'))
              chunksRetired++
            }
          }
          return route.fulfill({...result,headers:{...cors,...result.headers}})
        } catch(error) {
          faults.push([url.host,req.method(),error.stack?.split('\n').filter(l=>l.includes('fixture.mjs:')).slice(0,2)])
          return route.abort()
        }
      })
      const page=await context.newPage()
      pages.push(page)
      // Twelve independent files and their readbacks can exhaust the initial
      // HF burst. Keep the real client rate limiter in the loop.
      page.setDefaultTimeout(checkStems || deviceModels || week?(provider==='huggingface'?240000:90000):14000)
      // Some WebKit load errors split the failing URL across name and
      // message. Record only a verified static asset and fixture counters.
      // Never print a sign-in link, provider path or raw error message.
      let navigation=0
      page.on('framenavigated',frame=>{if(frame===page.mainFrame())navigation++})
      page.on('pageerror',error=>{
        const assets=(error.name+' '+error.message).match(/\/assets\/[\w.-]+/g)??[]
        const asset=assets.find(path=>bundle.files.has(path))
        const kind=/^[A-Za-z]+Error$|^Error$/.test(error.name)?error.name:
          error.name.startsWith('Cannot load ')?'Load failure':'Client exception'
        faults.push(['client',kind,{client,navigation,remoteCalls,asset}])
      })
      const before=remoteCalls
      await page.goto(origin)
      if(guest) return page
      if(!second || browserName==='chromium') {
        await page.getByLabel('Import audio file').setInputFiles({name:'Probe.wav',mimeType:'audio/wav',buffer:wav})
        await page.locator('.audio-clip').waitFor()
        if(checkStems && !second) await addStemFixture(page)
        if(deviceModels && !second) reference=await localPrint(page)
        if(checkPitch && !second) reference=await printPitch(page)
        if(checkArrangement && !second) await arrange(page,false)
      }
      await click(page,'Session options')
      await click(page,'Project library & backup')
      await click(page,cloud)
      await click(page,title)
      await button(page,'Connect '+title).waitFor()
      assert.equal(remoteCalls,before)
      await click(page,'Connect '+title)
      if(native) {
        await button(page,'Sync this project').waitFor()
        assert.equal(broker.history[0].code,'one-use-fixture-value')
        assert.equal(await page.getByRole('link',{name:'Open '+title+' sign-in'}).count(),0)
        return page
      }
      const link=page.getByRole('link',{name:'Open '+title+' sign-in'})
      await link.waitFor()
      const approved=await broker.approve({url:await link.getAttribute('href'),code:await page.locator('.cloud-sync output').textContent()})
      const callback=await broker.request(approved.callback,{headers:{cookie:approved.cookie}})
      assert.equal(callback.headers.get('location'),HOST+'/connected')
      await button(page,'Sync this project').waitFor()
      return page
    }
    try {
      const a=await device()
      await click(a,'Sync this project')
      const code=await a.getByLabel('Project recovery code').inputValue()
      assert.equal(code.length,43)
      await a.getByRole('checkbox',{name:/saved the code/}).check()
      assert(await a.evaluate(()=>document.body.scrollWidth<=innerWidth))
      if(month && provider==='google') await a.getByRole('checkbox',{name:/Manage Drive history/}).check()
      await click(a,'Start automatic sync')
      const started=performance.now()
      if(checkStems) {
        const progress=a.getByRole('status').filter({hasText:/Syncing [1-9]\d*\/[1-9]\d* · verified parts/}).first()
        await progress.waitFor({timeout:60000})
        assert(await a.evaluate(()=>document.body.scrollWidth<=innerWidth))
        t.diagnostic('Verified part count visible while saving')
      }
      // A rate-limited private bucket may spend longer than a UI action on privacy checks.
      // Keep the startup, abort and interrupted retry deadlines independent of upload time.
      const synced=p=>p.getByRole('status').filter({hasText:title+' · synced'}).first()
        .waitFor({timeout:provider==='huggingface'?(checkStems || deviceModels || week?240000:120000):undefined})
      if(checkStems && provider==='huggingface') {
        // The first multi-file upload can exceed four minutes at two
        // requests per second. Only confirmed fixture publications earn
        // more time. Reads, polling and failed writes cannot renew the wait.
        const ready=a.getByRole('status').filter({hasText:title+' · synced'}).first()
        let previous=publications
        for(let minute=1;minute<=10;minute++) {
          try {
            await ready.waitFor({timeout:Math.max(1,started+minute*60000-performance.now())})
            break
          } catch(error) {
            if(error.name!=='TimeoutError') throw error
            console.log(browserName,provider,'initial stem sync',minute,'minutes',{publications,reads,writes})
            if(minute>=4 && (previous===publications || minute===10))throw error
            previous=publications
          }
        }
        t.diagnostic('Initial stem sync in '+Math.round(performance.now()-started)+' ms, '+publications+' confirmed publications')
      } else await synced(a)
      assert(writes>0 && reads>0)
      if(browserName==='chromium'){
        // The resident editor owns the workspace. The job must defer to it
        // without opening a competing copy or revoking the periodic schedule.
        const bounce=await a.context().newPage()
        await bounce.goto(ANDROID+'/#cloud-job')
        await bounce.waitForFunction(()=>window.result,{},{timeout:8000})
        assert.equal(await bounce.evaluate(()=>window.result),'done')
        assert.equal(await bounce.locator('.audio-clip').count(),0)
        await bounce.close()
      }
      const b=await device(true)
      if(checkLibrary){
        const project=button(b,provider==='google'?/^OpenStudio Project /:/openstudio-/)
        const refresh=button(b,'Refresh projects')
        const wait=b.getByRole('status').filter({hasText:/Library paused/})
        const available=async target=>{
          await wait.waitFor({state:'hidden',timeout:11000})
          await target.waitFor()
          assert(await target.isEnabled())
        }
        await project.waitFor()
        await available(refresh)
        if(browserName==='chromium'&&provider==='google'){
          await click(b,'Back')
          const calls=libraryCalls
          let done
          slowLimit=new Promise(resolve=>{done=resolve})
          blockLibrary=true
          await click(b,cloud)
          await b.getByText('Finding projects…').waitFor()
          for(let i=0;i<100&&blockLibrary;i++)await new Promise(resolve=>setTimeout(resolve,30))
          assert.equal(libraryCalls,calls+1)
          await click(b,'Sync this project')
          await b.getByLabel('Project recovery code').waitFor()
          done()
          slowLimit=undefined
          await b.getByRole('checkbox',{name:/saved the code/}).check()
          assert(await button(b,'Start automatic sync').isEnabled())
          await click(b,'Cancel')
          await available(project)
          await available(refresh)
          assert.equal(await wait.count(),0)
        }
        blockLibrary=true
        await refresh.click()
        await wait.waitFor({timeout:4000})
        assert(await refresh.isDisabled() && await project.isDisabled())
        const stopped=libraryCalls
        await click(b,'Back')
        await click(b,cloud)
        await click(b,title)
        await wait.waitFor({timeout:3000})
        assert(await refresh.isDisabled())
        assert.equal(libraryCalls,stopped)
        await available(project)
        await project.click()
        await b.getByLabel('Project recovery code').fill(code)
        const submit=button(b,'Find cloud versions')
        blockLibrary=true
        await submit.click()
        await wait.waitFor({timeout:4000})
        assert(await submit.isDisabled())
        const blocked=libraryCalls
        await available(submit)
        assert.equal(libraryCalls,blocked,'Joining must not restart without the user')
        await submit.click()
        const compare=button(b,/^Compare version /)
        await compare.waitFor({timeout:30000})
        blockLibrary=true
        await compare.click()
        await wait.waitFor({timeout:6000})
        assert(await compare.isDisabled())
        const inspected=libraryCalls
        await available(compare)
        assert.equal(libraryCalls,inspected)
        assert.deepEqual(faults,[])
        console.log(browserName,provider,'library pause survived reopen, join and compare')
        return
      }
      await click(b,provider==='google'?/^OpenStudio Project /:/openstudio-/)
      await b.getByLabel('Project recovery code').fill(code)
      await click(b,'Find cloud versions')
      if(checkComparison){
        const originalClips=await b.locator('.audio-clip').count()
        const before=writes
        const viewport=b.viewportSize()
        await b.setViewportSize({width:320,height:680})
        const review=button(b,/^Compare version /)
        await review.waitFor({timeout:120000})
        assert(await review.evaluate(el=>{
          const rect=el.getBoundingClientRect()
          return rect.x>=0&&rect.right<=innerWidth&&rect.height>=43&&el.parentElement.scrollWidth<=el.parentElement.clientWidth+1
        }))
        await click(b,/^Compare version /)
        await b.getByText('Compare before opening',{exact:true}).waitFor({timeout:120000})
        await button(b,'Play loop').waitFor()
        assert.equal(await b.locator('.audio-clip').count(),originalClips)
        assert.equal(writes,before,'Comparing a cloud version must not publish a revision')
        assert(await b.getByRole('dialog').evaluate(el=>el.scrollWidth<=el.clientWidth+1))
        await click(b,'Back to versions')
        if(viewport) await b.setViewportSize(viewport)
      }
      await click(b,/^Untitled session/)
      if (browserName==='chromium') {
        await button(b,'Keep current workspace').waitFor()
        await click(b,'Open version')
        await b.getByRole('dialog',{name:'Project library'}).waitFor({state:'hidden'})
      }
      await b.locator('.audio-clip').nth(restoredClips-1).waitFor({state:'attached'})
      await b.reload()
      await b.locator('.audio-clip').nth(restoredClips-1).waitFor({state:'attached'})
      assert.equal(await b.locator('.audio-clip').count(),restoredClips)
      if(checkPitch) await verifyPitch(b)
      if(checkArrangement) await arrange(b,true)
      await click(b,'Export')
      const pending=b.waitForEvent('download')
      await click(b,'Stereo mix · WAV')
      const result=await readFile(await (await pending).path())
      assert.equal(result.length,wav.length)
      assert(result.subarray(44).equals(reference.subarray(44)))
      if(slowOpen) {
        // Cancel before any cloud publication. The saved one-clip version
        // remains valid and the next launch still checks for a successor.
        nextDelay=2500
        await b.reload()
        await button(b,'Open local copy now').click({timeout:6000})
        nextDelay=0
        await b.getByText(/Opened your local copy/).first().waitFor({timeout:6000})
        assert.equal(await b.locator('.audio-clip').count(),restoredClips)
      }
      if (week) {
        assert(!deviceModels && !checkStems,'Run multi-day checks on a one-clip project')
        for(let day=1;day<=(month?32:8);day++){
          const prior=writes, renewed=stages.length
          // First client edits offline. The second has to adopt the one
          // verified successor on restart. A local edit must never be lost.
          await click(a,'Close')
          await a.context().setOffline(true)
          broker.advance(86400)
          expired.add(1)
          const split=day%2===1
          if(day===1 && checkArrangement) await releasePadForSplit(a)
          if(day===1) await a.locator('.ruler').click({position:{x:64,y:6}})
          await click(a,day===1?'Split at playhead':split?'Redo':'Undo')
          const expected=split?2:1
          await a.waitForFunction(n=>document.querySelectorAll('.audio-clip').length===n,expected)
          if(day===1 && offlineSeconds) {
            const started=performance.now()
            await new Promise(resolve=>setTimeout(resolve,offlineSeconds*1000))
            const elapsed=performance.now()-started
            assert(elapsed>=offlineSeconds*1000-2)
            assert.equal(await a.evaluate(()=>navigator.onLine),false)
            assert.equal(await a.locator('.audio-clip').count(),expected)
            assert.equal(await b.locator('.audio-clip').count(),1)
            assert.equal(revisionsRetired+chunksRetired,0)
            assert.deepEqual(faults,[])
            console.log(browserName,provider,'held pending edit offline for',Math.round(elapsed),'ms')
          }
          assert.equal(writes,prior)
          await a.context().setOffline(false)
          await click(a,'Session options')
          await click(a,'Project library & backup')
          await synced(a)
          assert(writes>prior)
          expireOnRestart=true
          if(day===1 && slowOpen) nextDelay=8300
          await b.reload()
          if(day===1 && slowOpen) {
            await b.getByRole('button',{name:'Open local copy now'}).waitFor()
            await b.getByText('Checking for a newer cloud version…').waitFor()
          }
          await b.waitForFunction(n=>document.querySelectorAll('.audio-clip').length===n,expected)
          assert.equal(nextDelay,0)
          assert.equal(expireOnRestart,false)
          assert.equal(challenged.size,0)
          assert.equal(expired.size,0)
          for(const which of [1,2])
            assert(stages.slice(renewed).some(([id,op,status])=>id===which && op==='token' && status===200))
          assert.equal(broker.rows().length,2)
          assert.deepEqual(faults,[])
          console.log(browserName,provider,'broker day',day,'renewed both devices, restored',expected,'clips')
        }
        if(month) {
          if(provider==='google') assert(revisionsRetired>0,'Managed Drive history should have retired older versions')
          else assert.equal(revisionsRetired+chunksRetired,0)
          console.log(browserName,provider,'history retirements',{revisionsRetired,chunksRetired})
        }
        if(checkPitch) await verifyPitch(b)
        await click(b,'Export')
        const last=b.waitForEvent('download')
        await click(b,'Stereo mix · WAV')
        const mix=await readFile(await (await last).path())
        assert.equal(mix.length,reference.length)
        assert(mix.subarray(44).equals(reference.subarray(44)))
      }
      const baseline=writes
      await click(a,'Close')
      await a.context().setOffline(true)
      if(checkArrangement && !week) await releasePadForSplit(a)
      await a.locator('.ruler').click({position:{x:64,y:6}})
      await click(a,'Split at playhead')
      await a.locator('.audio-clip').nth(restoredClips).waitFor({state:'attached'})
      assert.equal(writes,baseline)
      if(checkStall){
        reconnectedAt=performance.now()
        await stallOnce(a)
        assert.equal(writes,baseline)
        await a.getByRole('status').filter({hasText:title+' · synced'}).first().waitFor({timeout:120000})
        const elapsed=Math.floor(firstRetry-reconnectedAt)
        assert(elapsed>=60000,'A provider request escaped the persisted hold')
        t.diagnostic('Interrupted save survived reload, first provider request after '+elapsed+' ms')
      }else if(browserName==='chromium'){
        assert.match(await a.evaluate(()=>window.schedule),/^enable:[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/)
        const running=a.context()
        await a.close()
        await running.setOffline(false)
        const background=await running.newPage()
        await background.goto(ANDROID+'/#cloud-job')
        await background.waitForFunction(()=>window.result,{},{timeout:checkStems || deviceModels?120000:20000})
        assert.equal(await background.evaluate(()=>window.result),'done')
        assert.equal(await background.locator('.audio-clip').count(),0)
        await background.close()
      }else{
        await a.context().setOffline(false)
        await click(a,'Session options')
        await click(a,'Project library & backup')
        await synced(a)
      }
      assert(writes>baseline)
      await b.reload()
      await b.locator('.audio-clip').nth(restoredClips).waitFor({state:'attached'})
      if(checkArrangement){
        await click(b,'Session options')
        await click(b,'Sample pads')
        assert.equal(await b.getByRole('combobox',{name:'Sample for pad 1',exact:true}).inputValue(),'')
        await click(b,'Close')
      }
      if(desktopQA) {
        async function arrangement(suffix) {
          await click(b,'Export')
          const download=b.waitForEvent('download')
          await click(b,'Desktop arrangement · ZIP')
          const bytes=await readFile(await (await download).path())
          await writeFile(resolve(desktopQA,browserName+'-'+provider+suffix+'.zip'),bytes,{flag:'wx',mode:0o600})
        }
        await arrangement('')
        await b.locator('.audio-clip').nth(1).click()
        await click(b,'More edits')
        await click(b,'Clip properties')
        await b.getByLabel('Audio edit').selectOption('timing')
        await b.getByLabel('Time units').selectOption('frames')
        await b.getByLabel('Position (frames)').fill('55211')
        await b.getByLabel('Length (frames)').fill('24403')
        await b.getByLabel('Source offset (frames)').fill('61217')
        await click(b,'Apply clip timing')
        await arrangement('-gap')
        await click(b,'Undo')
        // Undo is a real local revision. Finish its backup before going
        // offline and switching projects, just as the editor requires.
        await click(b,'Session options')
        await click(b,'Project library & backup')
        await synced(b)
        await click(b,'Close')
      }
      if(checkExchange) {
        assert.equal(restoredClips,1)
        const guest=await device(true,true)
        const beforeReply=writes
        const checkReturn=await exchangeFromRestore(b,guest)
        await guest.context().close()
        await click(b,'Session options')
        await click(b,'Project library & backup')
        await synced(b)
        assert(writes>beforeReply)
        assert.equal(broker.rows().length,2)
        await click(b,'Close')
        const returning=a.isClosed()?await a.context().newPage():a
        if(returning===a) await a.reload()
        else await returning.goto(ANDROID)
        await returning.locator('.audio-clip').nth(2).waitFor({state:'attached'})
        assert.equal(await returning.locator('.audio-clip').count(),3)
        await checkReturn(returning)
        if(checkRemix)t.diagnostic('Private remix credit matched on guest, owner and restored session')
        await returning.locator('.audio-clip').nth(2).click()
        await click(returning,'More edits')
        await click(returning,'Edit pattern')
        for(const note of ['C4 step 1','E4 step 3']) {
          await button(returning,note).waitFor({state:'attached'})
          assert.equal(await button(returning,note).getAttribute('aria-pressed'),'true')
        }
        await returning.close()
        console.log(browserName,provider,'accepted guest take restored with both notes editable')
      }
      await click(b,'Session options')
      await click(b,'Project library & backup')
      await click(b,cloud)
      // A separate, explicit device opt-in covers only future New sessions.
      // Offline creation must not create an empty folder or reuse a prior ID.
      await click(b,'Use '+title+' for new sessions')
      const recovery = await b.getByLabel('Library recovery code').inputValue()
      assert(/^oslib1-[A-Za-z0-9_-]{43}$/.test(recovery),'Invalid library code format')
      await b.getByRole('checkbox',{name:/saved the library code/}).check()
      if (provider==='google') await b.getByRole('checkbox',{name:/Manage Drive history/}).check()
      await click(b,'Enable for new sessions')
      await button(b,'Keep future sessions local').waitFor()
      await click(b,'Close')
      b.on('dialog', dialog=>dialog.accept())
      await b.context().setOffline(true)
      const beforeDefault=writes
      await click(b,'Session options')
      await click(b,'New session · '+title)
      await b.locator('.audio-clip').first().waitFor({state:'hidden'})
      // Playwright's WebKit offline switch also disables local File reads.
      // Keep navigator offline and monitor all intercepted provider writes.
      if(browserName==='webkit') {
        await b.evaluate(()=>Object.defineProperty(navigator,'onLine',{configurable:true,value:false}))
        await b.context().setOffline(false)
      }
      await b.getByLabel('Import audio file').setInputFiles({name:'Fresh.wav',mimeType:'audio/wav',buffer:wav})
      await b.locator('.audio-clip').waitFor()
      assert.equal(writes,beforeDefault)
      // Reload from the journal. No buttons are used to trigger a transfer.
      await b.context().setOffline(false)
      await b.reload()
      await b.locator('.audio-clip').waitFor()
      await click(b,'Session options')
      await click(b,'Project library & backup')
      await synced(b)
      if(checkComparison) {
        const summary=b.getByRole('region',{name:'Project sync'})
        await summary.getByText('Library recovery code',{exact:true}).waitFor()
        assert(!(await summary.textContent()).includes(recovery))
      }
      assert(writes>beforeDefault)
      await click(b,cloud)
      if(provider==='google') await b.getByText(/Automatic Drive history management is on/).waitFor()
      await button(b,'Keep future sessions local').waitFor()
      await click(b,'Close')
      const beforeLocal=writes
      await click(b,'Session options')
      await click(b,'New local session')
      await b.locator('.audio-clip').first().waitFor({state:'hidden'})
      await b.getByLabel('Import audio file').setInputFiles({name:'Local.wav',mimeType:'audio/wav',buffer:wav})
      await b.locator('.audio-clip').waitFor()
      await b.reload()
      await b.locator('.audio-clip').waitFor()
      await click(b,'Session options')
      await click(b,'Project library & backup')
      await click(b,cloud)
      await click(b,title)
      await button(b,'Sync this project').waitFor()
      assert.equal(writes,beforeLocal)
      await click(b,'Sign out of '+title)
      await button(b,'Connect '+title).waitFor()
      assert.equal(broker.rows().length,1)
      await click(b,'Close')
      await click(b,'Session options')
      assert.equal(await button(b,'New local session').count(),0)
      await click(b,'Close')
      // A different browser can restore the new project using its library code.
      const c=await device(true)
      const libraryProject=c.getByRole('button',{name:provider==='google'?/^OpenStudio Project /:/^openstudio-/}).nth(1)
      const originalLabel=await libraryProject.innerText()
      await libraryProject.click()
      await c.getByLabel('Project recovery code').fill(recovery)
      await click(c,'Find cloud versions')
      await click(c,/^Untitled session/)
      if(browserName==='chromium') await click(c,'Open version')
      await c.locator('.audio-clip').waitFor()
      await c.getByRole('dialog',{name:'Project library'}).waitFor({state:'hidden'})
      if(checkRecovery) {
        const prior=providerMutations,guest=await device(true,true)
        try {
          await verifyPrivateRecovery(c,guest,title,button(c,originalLabel),recovery)
          assert.equal(providerMutations,prior,'Recovery must not modify provider data')
          t.diagnostic('Independent split and original cloud version each matched 96,000 stereo frames without provider writes')
        } finally { await guest.context().close() }
      }
      await click(c,'Session options')
      await click(c,'Project library & backup')
      await click(c,cloud)
      await click(c,'Sign out of '+title)
      await click(c,'Keep syncing')
      assert.equal(broker.rows().length,2)
      await click(c,'Sign out of '+title)
      await c.evaluate(()=>{
        // Count tasks without collecting session data or provider tokens.
        window.discoveries=0
        const send=Worker.prototype.postMessage
        Worker.prototype.postMessage=function(...args){
          if(args[0]?.mode==='discover') window.discoveries++
          return send.apply(this,args)
        }
      })
      await click(c,'Disconnect and sign out')
      await button(c,'Connect '+title).waitFor()
      assert.equal(await c.evaluate(()=>window.discoveries),0,'Project discovery raced sign-out')
      assert.equal(broker.rows().length,1)
      assert.deepEqual(faults,[])
      t.diagnostic(JSON.stringify({frames,restoredClips,reads,writes,bundle:bundle.digest}))
    } catch (error) {
      console.error({reads,writes,remoteCalls,signIn:stages.slice(-20)},faults.slice(0,6))
      for(const p of pages) if(!p.isClosed()) console.error((await p.locator('[role="alert"], [role="status"], .cloud-warning').allTextContents()).filter(x=>x.length<120))
      throw error
    }
  })
}
