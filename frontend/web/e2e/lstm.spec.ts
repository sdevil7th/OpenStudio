import { expect, test, type Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { unpack } from '../archive'
import { wav } from '../wav'

function capture(gain=1) {
  const weights=Array(70).fill(0)
  weights[24]=1
  weights[66]=gain
  return {name:'Mono.nam',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({
    version:'0.5.4',architecture:'LSTM',sample_rate:48000,
    config:{input_size:1,num_layers:1,hidden_size:3},weights,
  }))}
}

const button=(page:Page,name:string)=>page.getByRole('button',{name,exact:true})

async function save(page:Page, name='Stereo mix · WAV') {
  await button(page,'Export').click()
  const pending=page.waitForEvent('download')
  await button(page,name).click()
  return readFile(await (await pending).path())
}

test('offline LSTM print keeps stereo channels separate, saves only the link and restores the dry source', async({page})=>{
  await page.setViewportSize({width:360,height:760})
  await page.goto('/')
  const dialog = page.getByRole('dialog',{name:'Clip processing'})
  const nam=dialog.getByLabel('Choose NAM capture')
  const left = new Float32Array(24011)
  left[129]=.5
  const right = new Float32Array(left.length)
  await page.getByLabel('Import audio file').setInputFiles({
    name:'Source.wav',mimeType:'audio/wav',buffer:Buffer.from(wav([left,right])),
  })
  await expect(page.locator('.audio-clip')).toHaveCount(1)
  const dry=await save(page)
  const open=async()=>{
    await button(page,'More edits').click()
    await button(page,'Effects, pitch & NAM').click()
    await expect(dialog).toBeVisible()
  }
  await open()
  await button(page,'NAM').click()
  await nam.setInputFiles(capture())
  await expect(dialog.getByText(/Linked amp .* LSTM 1×3/)).toBeVisible()
  const levels=page.getByRole('region',{name:'NAM render levels'})
  await expect(levels).toHaveCount(0)
  await button(page,'Render').click()
  await expect(levels.getByRole('meter',{name:'Left input'})).toHaveAttribute('aria-valuetext','-6.0 dBFS')
  const leftOut=.5*Math.tanh(.5*Math.tanh(.5))*10**(-6/20)
  await expect(levels.getByRole('meter',{name:'Left output'})).toHaveAttribute('aria-valuetext',(20*Math.log10(leftOut)).toFixed(1)+' dBFS')
  for(const name of ['Right input','Right output'])
    await expect(levels.getByRole('meter',{name})).toHaveAttribute('aria-valuetext','Silent')
  expect(await levels.evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1)
  await button(page,'Apply').click()
  await expect(dialog).toHaveCount(0)
  const wet=await save(page)
  expect(wet.length).toBe(dry.length)
  const level=wet.readInt16LE(44+129*4)/32768
  expect(level).toBeCloseTo(.5*Math.tanh(.5*Math.tanh(.5))*10**(-6/20),4)
  expect(wet.readInt16LE(44+130*4)).toBeGreaterThan(0)
  for(let i=46;i<wet.length;i+=4) if (wet.readInt16LE(i)!==0) throw Error('Right channel is no longer silent.')
  const archive=await save(page,'Editable project · ZIP')
  const {doc,media}=await unpack(new Blob([Uint8Array.from(archive)]))
  expect(media.size).toBe(2)
  expect(doc.tracks[0].clips[0].processing?.preset.amp).toEqual({
    hash:createHash('sha256').update(capture().buffer).digest('hex'),drive:0,trim:-6,
  })
  expect(archive.includes(capture().buffer)).toBe(false)
  await button(page,'Undo').click()
  expect((await save(page)).equals(dry)).toBe(true)
  await button(page,'Redo').click()
  // The history transaction becomes durable asynchronously. Wait for the
  // print to be installed before reloading the WebView.
  await expect(page.locator('.audio-clip')).toContainText('· NAM')
  expect((await save(page)).equals(wet)).toBe(true)
  await page.reload()
  await page.locator('.audio-clip').click()
  expect((await save(page)).equals(wet)).toBe(true)
  await open()
  await expect(button(page,'Render')).toBeDisabled()
  await nam.setInputFiles(capture(.9))
  await expect(dialog.getByRole('status')).toContainText('does not match')
  await expect(button(page,'Render')).toBeDisabled()
  await nam.setInputFiles(capture())
  await expect(button(page,'Render')).toBeEnabled()
  await button(page,'Restore dry').click()
  await expect(dialog).toHaveCount(0)
  expect((await save(page)).equals(dry)).toBe(true)
})

test('selecting an offline LSTM cannot arm live NAM monitoring',async({page})=>{
  await page.setViewportSize({width:820,height:960})
  await page.goto('/')
  await button(page,'Session options').click()
  await button(page,'Input monitoring & latency').click()
  await page.getByLabel(/wearing wired headphones/).check()
  const monitor=page.getByRole('button',{name:/^Monitor next take/})
  await expect(monitor).toBeEnabled()
  await page.getByLabel('Test live amp capture').setInputFiles(capture())
  // A valid LSTM now has a bounded offline path. It still must not
  // produce a live setup, even with headphones already confirmed.
  await expect(page.getByRole('status').filter({hasText:'LSTM 1×3'})).toContainText('offline preview and rendering only')
  await expect(page.getByText(/Live NAM is off/)).toBeVisible()
  await expect(page.getByLabel(/wearing wired headphones/)).not.toBeChecked()
  await page.getByLabel(/wearing wired headphones/).check()
  await expect(monitor).toBeDisabled()
  await expect(button(page,'Retest NAM')).toHaveCount(0)
  await expect(button(page,'Preview offline NAM')).toHaveCount(0)
  await button(page,'Remove amp').click()
  // Removing an amp changes the monitoring chain and retires confirmation.
  await expect(page.getByLabel(/wearing wired headphones/)).not.toBeChecked()
  await expect(monitor).toBeDisabled()
  await page.getByLabel(/wearing wired headphones/).check()
  await expect(monitor).toBeEnabled()
})

test('device amp library separates same-name captures and validates the saved copy on re-link',async({page})=>{
  await page.setViewportSize({width:320,height:740})
  await page.goto('/')
  await expect(button(page,'Session options')).toBeEnabled()
  await page.getByLabel('Import audio file').setInputFiles({
    name:'Source.wav',mimeType:'audio/wav',buffer:Buffer.from(wav([new Float32Array(24000)])),
  })
  await expect(page.locator('.audio-clip')).toHaveCount(1)
  const dialog=page.getByRole('dialog',{name:'Clip processing'})
  const drawer=dialog.getByText('Amps on this device',{exact:true})
  const favorite=dialog.getByRole('button',{name:/^Favorite Mono.nam/})
  const forget=dialog.getByRole('button',{name:/^Forget Mono.nam/})
  const open=async()=>{
    await button(page,'More edits').click()
    await button(page,'Effects, pitch & NAM').click()
    await button(page,'NAM').click()
    await drawer.click()
  }
  await open()
  for(const [i,amp] of [capture(),capture(.7)].entries()){
    await dialog.getByLabel('Choose NAM capture').setInputFiles(amp)
    await button(page,'Save current amp here').click()
    await expect(favorite).toHaveCount(i+1)
    await button(page,'Remove amp').click()
  }
  await favorite.last().click()
  await expect(favorite.first()).toHaveAttribute('aria-pressed','true')
  await page.reload()
  await page.locator('.audio-clip').click()
  await open()
  await expect(favorite.first()).toHaveAttribute('aria-pressed','true')
  expect(await dialog.evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1)
  const hash=createHash('sha256').update(capture(.7).buffer).digest('hex')
  await dialog.getByLabel('Find a saved amp').fill(hash.slice(0,14))
  await button(page,'Use amp').click()
  await expect(dialog.getByText('Linked amp · '+hash.slice(0,12),{exact:false})).toBeVisible()
  await button(page,'Remove amp').click()
  // Simulate a local storage fault with intact display metadata.
  await page.evaluate(async hash=>{
    const open=indexedDB.open('openstudio-local-amps')
    const db=await new Promise<IDBDatabase>(resolve=>{open.onsuccess=()=>resolve(open.result)})
    const tx=db.transaction(['amps','files'],'readwrite')
    const store=tx.objectStore('amps'),r=store.get(hash)
    r.onsuccess=()=>{
      tx.objectStore('files').put(new ArrayBuffer(r.result.size),hash)
      store.put({...r.result,hash:'0'.repeat(64),size:0})
      store.put({...r.result,hash:['a'.repeat(64)]})
    }
    await new Promise<void>((resolve,reject)=>{tx.oncomplete=()=>resolve();tx.onabort=()=>reject(tx.error)})
    db.close()
  },hash)
  await page.reload()
  await page.locator('.audio-clip').click()
  await open()
  await expect(favorite).toHaveCount(2)
  page.once('dialog',d=>d.accept())
  await button(page,'Forget damaged copies · 2').click()
  await expect(button(page,'Forget damaged copies · 2')).toHaveCount(0)
  await expect(favorite).toHaveCount(2)
  await dialog.getByLabel('Find a saved amp').fill(hash.slice(0,14))
  await button(page,'Use amp').click()
  await expect(dialog.getByRole('status')).toContainText('does not match')
  page.once('dialog',d=>d.accept())
  await forget.click()
  await expect(forget).toHaveCount(0)
  await dialog.getByLabel('Find a saved amp').fill('')
  await expect(forget).toHaveCount(1)
  const keys=await page.evaluate(async()=>{
    const request=indexedDB.open('openstudio-local-amps')
    const db=await new Promise<IDBDatabase>(resolve=>{request.onsuccess=()=>resolve(request.result)})
    const files=db.transaction('files').objectStore('files').getAllKeys()
    try{return await new Promise<IDBValidKey[]>(resolve=>{files.onsuccess=()=>resolve(files.result)})}
    finally{db.close()}
  })
  expect(keys).toEqual([createHash('sha256').update(capture().buffer).digest('hex')])
})

test('saved amps are read-only in monitoring, rechecked with the cabinet and retired on route loss',async({page})=>{
  await page.setViewportSize({width:320,height:740})
  await page.goto('/')
  await expect(button(page,'Session options')).toBeEnabled()
  const amp=capture(), hash=createHash('sha256').update(amp.buffer).digest('hex')
  await page.evaluate(async({hash,bytes})=>{
    navigator.mediaDevices.getUserMedia=async()=>{document.body.dataset.opened='true';throw Error('No microphone')}
    const request=indexedDB.open('openstudio-local-amps',1)
    request.onupgradeneeded=()=>{
      request.result.createObjectStore('amps',{keyPath:'hash'})
      request.result.createObjectStore('files')
    }
    const db=await new Promise<IDBDatabase>(resolve=>{request.onsuccess=()=>resolve(request.result)})
    const tx=db.transaction(['amps','files'],'readwrite')
    tx.objectStore('amps').put({hash,name:'Mono.nam',profile:'LSTM3',favorite:true,size:bytes.length})
    tx.objectStore('files').put(Uint8Array.from(bytes).buffer,hash)
    await new Promise<void>((resolve,reject)=>{tx.oncomplete=()=>resolve();tx.onabort=()=>reject(tx.error)})
    db.close()
  },{hash,bytes:Array.from(amp.buffer)})
  await button(page,'Session options').click()
  await button(page,'Input monitoring & latency').click()
  const headphones=page.getByLabel(/wearing wired headphones/),monitor=button(page,'Monitor next take')
  await headphones.check()
  await page.getByLabel('Live cabinet WAV').setInputFiles({name:'Cab.wav',mimeType:'audio/wav',
    buffer:Buffer.from(wav([Float32Array.of(.5)]))})
  await page.getByText('Amps on this device',{exact:true}).click()
  const load=button(page,'Test saved amp Mono.nam '+hash.slice(0,12))
  await load.click()
  await expect(page.getByRole('status').filter({hasText:'LSTM 1×3'})).toContainText('offline preview and rendering only')
  await expect(page.getByText('Cab.wav',{exact:true})).toBeVisible()
  await expect(headphones).not.toBeChecked()
  await headphones.check()
  await expect(monitor).toBeDisabled()
  await expect(page.getByRole('button',{name:/^Forget Mono/})).toHaveCount(0)
  expect(await page.getByRole('dialog').evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1)
  await page.evaluate(()=>{
    const digest=crypto.subtle.digest.bind(crypto.subtle)
    crypto.subtle.digest=async(...args)=>{
      await new Promise<void>(resolve=>{
        window.addEventListener('releaseDigest',()=>resolve(),{once:true})
        document.body.dataset.read='waiting'
      })
      return digest(...args)
    }
  })
  await load.click()
  await expect(page.locator('body')).toHaveAttribute('data-read','waiting')
  await page.evaluate(()=>{
    navigator.mediaDevices.dispatchEvent(new Event('devicechange'))
    window.dispatchEvent(new Event('releaseDigest'))
  })
  await expect(load).toBeEnabled()
  await expect(button(page,'Remove amp')).toHaveCount(0)
  await expect(headphones).not.toBeChecked()
  await expect(monitor).toBeDisabled()
  await expect(page.locator('body')).not.toHaveAttribute('data-opened','true')
})
