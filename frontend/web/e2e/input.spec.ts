import {installSyntheticMicrophone} from './syntheticMicrophone'
import { expect, test, type Page } from '@playwright/test'

for(const separate of [false,true]) test('interrupted pair recovers as '+(separate?'two mono takes':'distinct stereo channels through export'), async ({page}) => {
  await page.goto('/')
  const button = (name:string) => page.getByRole('button',{name, exact:true})
  await expect(button('Session options')).toBeEnabled()
  await page.evaluate(async split => {
    const db = await new Promise<IDBDatabase>((resolve,reject) => {
      const open = indexedDB.open('openstudio-workspace')
      open.onsuccess = () => resolve(open.result)
      open.onerror = () => reject(open.error)
    })
    const tx = db.transaction(['info','chunks'],'readwrite')
    tx.objectStore('info').add({name:'Interface',asset:'pair',start:0,channels:2,...(split&&{secondAsset:'pair2'})},'draft')
    for (let i=0; i<35; i++) {
      const n = i === 34 ? 79 : 8192
      tx.objectStore('chunks').add({left:new Float32Array(n).fill(.25),right:new Float32Array(n).fill(-.125)}, i)
    }
    await new Promise<void>((resolve,reject) => { tx.oncomplete = () => resolve(); tx.onabort = () => reject(tx.error) })
    db.close()
  },separate)
  await page.reload()
  await expect(page.getByRole('alert')).toContainText('interrupted recording was recovered')
  await expect(page.getByRole('alert')).toContainText('00:05.804 of local audio through block 35.')
  await page.reload()
  await expect(page.locator('.audio-clip')).toHaveCount(separate?2:1)
  if(separate) {
    await button('Export').click()
    const file=page.waitForEvent('download')
    await button('Editable project · ZIP').click()
    const {readFile}=await import('node:fs/promises')
    const {unpack}=await import('../archive')
    const {readFrames}=await import('../session')
    const bytes=await readFile(await (await file).path())
    const {doc,media}=await unpack(new Blob([Uint8Array.from(bytes)]))
    for (const [i,t] of doc.tracks.entries()) {
      const clip=t.clips[0]
      expect(clip.length).toBe(34*8192+79)
      const channels=await readFrames(media.get(clip.asset)!,clip.length-1,1)
      expect(channels).toHaveLength(1)
      expect(channels[0][0]).toBe(i===0?.25:-.125)
    }
    return
  }
  await button('Export').click()
  const pending = page.waitForEvent('download')
  await page.getByRole('button',{name:/Stereo mix/}).click()
  const { readFile } = await import('node:fs/promises')
  const bytes = await readFile(await (await pending).path())
  expect(bytes.length).toBe(44+(34*8192+79)*4)
  for (const p of [44,44+32*8192*4,bytes.length-4]) {
    expect(bytes.readInt16LE(p)).toBe(8192)
    expect(bytes.readInt16LE(p+2)).toBe(-4096)
  }
})

async function preparePair(page:Page,separate:boolean,recorderClock=false) {
  await page.setViewportSize({width:390,height:844})
  await page.goto('/')
  const button = (name:string) => page.getByRole('button',{name,exact:true})
  await button('Session options').click()
  await button('Input monitoring & latency').click()
  await page.getByLabel('Record channels').selectOption('stereo')
  await expect(page.getByText(/live NAM amp/)).toBeVisible()
  if(separate) await page.getByRole('checkbox',{name:/separate mono tracks/}).check()
  await button('Close').click()
  await synthesizePair(page,recorderClock)
  return button
}

async function synthesizePair(page:Page,recorderClock:boolean) {
  await page.evaluate(sameClock => {
    const context = new AudioContext({sampleRate:48000})
    const dest = context.createMediaStreamDestination()
    function pair(clock:AudioContext){
      const merger=clock.createChannelMerger(2)
      for(const [i,value] of [.23,-.16].entries()){
        const constant=clock.createConstantSource()
        constant.offset.value=value
        constant.connect(merger,0,i)
        constant.start()
      }
      return merger
    }
    if(sameClock){
      // Keep the MediaStreamTrack and real interruption listeners. Generate
      // the ADC samples on the recording clock, like the four-pin fixture.
      // Bridging two independent clocks can inject silence under CPU load.
      AudioContext.prototype.createMediaStreamSource=function(stream){
        if(stream!==dest.stream)throw Error('Unexpected capture stream')
        return pair(this) as unknown as MediaStreamAudioSourceNode
      }
    }else pair(context).connect(dest)
    navigator.mediaDevices.getUserMedia = async constraints => {
      if (JSON.stringify(constraints?.audio).indexOf('"exact":2') < 0) throw Error('Missing stereo constraint')
      if(!sameClock)await context.resume()
      const track = dest.stream.getAudioTracks()[0]
      window.addEventListener('lose-mic',event => {
        const reason=(event as CustomEvent<string>).detail
        // Firefox ignores untrusted events on a MediaStreamTrack. Simulate
        // the resulting track state there to exercise the silent-loss check.
        let delivered=false
        const observe=()=>{delivered=true}
        track.addEventListener(reason,observe)
        track.dispatchEvent(new Event(reason))
        track.removeEventListener(reason,observe)
        if(!delivered){
          if(reason==='ended')track.stop()
          else if(reason==='mute')Object.defineProperty(track,'muted',{value:true})
          else throw Error('Unexpected input interruption')
        }
      },{once:true})
      const settings = track.getSettings()
      track.getSettings = () => ({ ...settings, channelCount:2 })
      return dest.stream
    }
  },recorderClock)
}

for(const separate of [false,true]) test('stereo routing stores '+(separate?'two mono tracks in one command':'independent planes in one track'),async ({page}) => {
  const button = await preparePair(page,separate)
  await button('Record take').click()
  await expect(button('Stop recording')).toBeVisible()
  // A wall-clock sleep can expire while the capture clock is still starting.
  // Wait for at least five committed worklet blocks on the actual audio clock.
  await expect(page.locator('[data-local-recording]')).toContainText(/block (?:[5-9]|\d{2,})\b/,{timeout:12000})
  await button('Stop recording').click()
  await expect(page.locator('.audio-clip')).toHaveCount(separate?2:1)
  if(separate){
    await button('Undo').click()
    await expect(page.locator('.audio-clip')).toHaveCount(0)
    await button('Redo').click()
    await expect(page.locator('.audio-clip')).toHaveCount(2)
  }
  const samples = await page.evaluate(async split => {
    const request = <T,>(r:IDBRequest<T>) => new Promise<T>((resolve,reject) => {
      r.onsuccess = () => resolve(r.result)
      r.onerror = () => reject(r.error)
    })
    const db = await request(indexedDB.open('openstudio-workspace'))
    const tx=db.transaction(['audio','info'])
    const tracks=await request(tx.objectStore('audio').getAll()) as Float32Array[][]
    db.close()
    const planes=tracks.flat()
    if(split)planes.sort((a,b)=>b.reduce((x,y)=>x+y,0)-a.reduce((x,y)=>x+y,0))
    // Validate the midpoint as well as sustained simultaneous stereo data.
    const [left,right]=planes
    let paired=0
    for(let i=0;i<left.length;i++){
      if(Math.abs(left[i]-.23)<.0005 && Math.abs(right[i]+.16)<.0005)paired++
    }
    return {frames:planes.map(p=>p.length),middle:planes.map(p=>p[Math.floor(p.length/2)]),paired}
  },separate)
  expect(samples.frames).toHaveLength(2)
  expect(samples.frames[0]).toBe(samples.frames[1])
  expect(samples.frames[0]).toBeGreaterThanOrEqual(5*8192)
  expect(samples.paired).toBeGreaterThanOrEqual(4*8192)
  expect(samples.middle[0]).toBeCloseTo(.23,3)
  expect(samples.middle[1]).toBeCloseTo(-.16,3)
  await page.reload()
  await expect(page.locator('.audio-clip')).toHaveCount(separate?2:1)
})

for (const reason of ['stop','pagehide','route']) test('release the microphone before a stalled draft finishes on '+reason,async({page})=>{
  const button=await preparePair(page,false,true)
  await page.evaluate(()=>{
    const get=navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices)
    navigator.mediaDevices.getUserMedia=async options=>{
      const stream=await get(options)
      const track=stream.getAudioTracks()[0]
      const stop=track.stop.bind(track)
      track.stop=()=>{stop();document.body.dataset.stopped=track.readyState}
      return stream
    }
    const add=IDBObjectStore.prototype.add
    IDBObjectStore.prototype.add=function(value,key) {
      if (this.name==='info' && key==='draft') {
        IDBObjectStore.prototype.add=add
        const tx=this.transaction, complete=tx.oncomplete!
        tx.oncomplete=event=>{
          document.body.dataset.held='yes'
          window.addEventListener('release-draft',()=>complete.call(tx,event),{once:true})
        }
      }
      return add.call(this,value,key)
    }
  })
  await button('Record take').click()
  const body=page.locator('body')
  await expect(body).toHaveAttribute('data-held','yes')
  if (reason==='stop') await button('Stop').click()
  else if (reason==='pagehide') await page.evaluate(()=>window.dispatchEvent(new Event('pagehide')))
  else await page.evaluate(()=>navigator.mediaDevices.dispatchEvent(new Event('devicechange')))
  await expect(body).toHaveAttribute('data-stopped','ended')
  await page.evaluate(()=>window.dispatchEvent(new Event('release-draft')))
  await expect(button('Record take')).toBeEnabled()
  await expect(page.locator('.audio-clip')).toHaveCount(0)
  expect(await page.evaluate(async()=>{
    const read=<T,>(r:IDBRequest<T>)=>new Promise<T>((ok,fail)=>{r.onsuccess=()=>ok(r.result);r.onerror=()=>fail(r.error)})
    const db=await read(indexedDB.open('openstudio-workspace'))
    const tx=db.transaction(['info','chunks'])
    const results=await Promise.all([read(tx.objectStore('info').count('draft')),read(tx.objectStore('chunks').count())])
    db.close()
    return results
  })).toEqual([0,0])
  await synthesizePair(page,true)
  await button('Record take').click()
  await expect(page.locator('[data-local-recording]')).toContainText(/block [1-9]/)
  await button('Stop recording').click()
  await expect(page.locator('.audio-clip')).toHaveCount(1)
})

for(const loss of ['ended','mute','quota','close','unplug','pagehide'] as const) test('keeps one split pair after '+loss+' during capture',async ({page,context})=>{
  const button = await preparePair(page,true,true)
  // Fail the fourth chunk only after the first three have been durably stored.
  // With a closing tab, use that same boundary as the earliest safe recovery point.
  await page.evaluate(fault=>{
    const add=IDBObjectStore.prototype.add
    IDBObjectStore.prototype.add=function(value,key){
      if(this.name==='chunks' && key===3 && fault==='quota')
        throw new DOMException('Simulated full disk','QuotaExceededError')
      const req=add.call(this,value,key)
      if(this.name==='chunks' && key===2)
        this.transaction.addEventListener('complete',()=>{document.body.dataset.saved='yes'})
      return req
    }
  },loss)
  await button('Record take').click()
  await page.locator('body[data-saved="yes"]').waitFor()
  let current=page
  if(loss==='close') {
    await page.close({runBeforeUnload:false})
    current=await context.newPage()
    await current.goto('/')
    await expect(current.getByRole('alert')).toContainText('interrupted recording was recovered')
  } else if(loss==='unplug') {
    await page.evaluate(()=>navigator.mediaDevices.dispatchEvent(new Event('devicechange')))
    await expect(current.getByRole('alert')).toContainText('Check the audio route')
  } else if(loss==='pagehide') {
    await page.evaluate(()=>window.dispatchEvent(new Event('pagehide')))
    await expect(current.getByRole('alert')).toContainText('Studio lost focus')
  } else if(loss==='quota') {
    await expect(current.getByRole('alert')).toContainText('Only saved recording blocks were kept')
    await expect(current.getByRole('alert')).toContainText('Local storage is full.')
    await expect(current.getByRole('alert')).toContainText('00:00.512 of local audio through block 3.')
  } else {
    await page.evaluate(reason=>window.dispatchEvent(new CustomEvent('lose-mic',{detail:reason})),loss)
    await expect(current.getByRole('alert')).toContainText('Check the audio route')
  }
  await expect(current.locator('.audio-clip')).toHaveCount(2)
  await expect(current.getByRole('alert')).toContainText(/\d\d:\d\d\.\d{3} of local audio through block [1-9]\d*\./)
  await current.reload()
  await expect(current.locator('.audio-clip')).toHaveCount(2)
  const saved=await current.evaluate(async()=>{
    const read=<T,>(request:IDBRequest<T>)=>new Promise<T>((resolve,reject)=>{
      request.onsuccess=()=>resolve(request.result)
      request.onerror=()=>reject(request.error)
    })
    const db=await read(indexedDB.open('openstudio-workspace'))
    const tx=db.transaction(['chunks','audio','info'])
    const [chunks,draft,audio]=await Promise.all([read(tx.objectStore('chunks').count()),
      read(tx.objectStore('info').get('draft')),read(tx.objectStore('audio').getAll())])
    db.close()
    return {chunks,hasDraft:!!draft,planes:(audio as Float32Array[][]).flat().map(p=>({
      frames:p.length,value:p[Math.floor(p.length/2)],constant:p.every(v=>v===p[0])
    })).sort((a,b)=>b.value-a.value)}
  })
  expect(saved.chunks).toBe(0)
  expect(saved.hasDraft).toBe(false)
  expect(saved.planes).toHaveLength(2)
  expect(saved.planes[0].frames).toBe(saved.planes[1].frames)
  if(loss==='quota') expect(saved.planes[0].frames).toBe(3*8192)
  else expect(saved.planes[0].frames).toBeGreaterThanOrEqual(3*8192)
  expect(saved.planes[0].value).toBeCloseTo(.23,3)
  expect(saved.planes[1].value).toBeCloseTo(-.16,3)
  expect(saved.planes.every(channel=>channel.constant)).toBe(true)
})

test('record-safe survives reload and participates in undo and redo',async({page})=>{
  const {wav}=await import('../wav')
  await page.setViewportSize({width:1366,height:800})
  await page.goto('/')
  const button=(name:string)=>page.getByRole('button',{name,exact:true})
  await page.getByLabel('Import audio file').setInputFiles({name:'Keys.wav',mimeType:'audio/wav',buffer:Buffer.from(wav([new Float32Array(96000)]))})
  await button('Track properties for Keys').click()
  await page.getByRole('checkbox',{name:/Record-safe/}).check()
  await button('Apply').click()
  await expect(button('Undo')).toBeEnabled()
  await button('Undo').click()
  await button('Track properties for Keys').click()
  await expect(page.getByRole('checkbox',{name:/Record-safe/})).not.toBeChecked()
  await button('Close').click()
  await button('Redo').click()
  await expect(button('Export')).toBeEnabled()
  await page.reload()
  await button('Session options').click()
  await button('Input monitoring & latency').click()
  await expect(page.getByLabel('Recording destination').locator('option').nth(1)).toHaveJSProperty('disabled',true)
  await expect(page.getByLabel('Recording destination').locator('option').nth(1)).toContainText('Record-safe')
})

test('assigns two mono inputs to separate tracks, replaces one interval and restores the entire pair with Undo',async({page})=>{
  const {wav}=await import('../wav')
  const button = await preparePair(page,true)
  for(const [index,name] of ['Keys','Guitar'].entries()){
    await page.getByLabel('Import audio file').setInputFiles({name:name+'.wav',mimeType:'audio/wav',buffer:Buffer.from(wav([new Float32Array(6*48000).fill(.1)]))})
    await expect(page.locator('.audio-clip')).toHaveCount(index+1)
  }
  await page.locator('.ruler').click({position:{x:80,y:8}})
  await button('Session options').click()
  await button('Input monitoring & latency').click()
  const first=page.getByLabel('Input 1 destination')
  const second=page.getByLabel('Input 2 destination')
  await first.selectOption({index:2})
  await expect(second.locator('option').nth(2)).toHaveJSProperty('disabled',true)
  await second.selectOption({index:1})
  await page.getByLabel('Overlapping audio').selectOption('replace')
  await button('Close').click()
  await expect(button('Disarm')).toBeEnabled()
  await button('Record take').click()
  await expect(button('Stop recording')).toBeVisible()
  await expect.poll(async()=>Number(await page.locator('.ruler').getAttribute('aria-valuenow'))).toBeGreaterThan(1.5)
  await button('Stop recording').click()
  await expect(page.locator('.audio-clip')).toHaveCount(8)
  await expect(page.locator('.track-row')).toHaveCount(2)
  await expect(button('Disarm')).toHaveCount(0)
  await button('Undo').click()
  await expect(page.locator('.audio-clip')).toHaveCount(2)
  await button('Redo').click()
  await expect(page.locator('.audio-clip')).toHaveCount(8)
  await page.reload()
  await expect(page.locator('.audio-clip')).toHaveCount(8)
  await expect(button('Disarm')).toHaveCount(0)
})

test('punch uses a single armed track, locks its boundaries and preserves source trims for undo',async({page,browserName})=>{
  const {wav}=await import('../wav')
  const {readFile}=await import('node:fs/promises')
  const {unpack}=await import('../archive')
  await page.setViewportSize({width:390,height:844})
  await page.goto('/')
  if(browserName==='webkit')await page.evaluate(installSyntheticMicrophone)
  const button=(name:string)=>page.getByRole('button',{name,exact:true})
  await page.getByLabel('Import audio file').setInputFiles({name:'Keys.wav',mimeType:'audio/wav',buffer:Buffer.from(wav([new Float32Array(192000).fill(.15)]))})
  await button('Range, loop and punch').click()
  await page.getByLabel('In seconds').fill('1')
  await page.getByLabel('Out seconds').fill('2.5')
  await button('Punch next take').click()
  await button('Session options').click()
  await button('Input monitoring & latency').click()
  await page.getByLabel('Recording destination').selectOption({index:1})
  await page.getByLabel('Overlapping audio').selectOption('replace')
  await button('Close').click()
  await button('Record take').click()
  await expect(button('Stop recording')).toBeEnabled()
  await expect(page.locator('.range-grip')).toHaveCount(0)
  const {x,y}=(await page.locator('.ruler').boundingBox())!
  await page.mouse.move(x+200,y+7)
  await page.mouse.down()
  await page.mouse.move(x+120,y+7,{steps:4})
  await page.mouse.up()
  await expect(page.locator('.audio-clip')).toHaveCount(4,{timeout:10000})
  await expect(page.locator('.track-row')).toHaveCount(1)
  await button('Export').click()
  const pending=page.waitForEvent('download')
  await button('Editable project · ZIP').click()
  const data=await readFile(await (await pending).path())
  const {doc}=await unpack(new Blob([Uint8Array.from(data)]))
  const clips=doc.tracks[0].clips
  expect(clips.map(c=>[c.start,c.length,c.offset,!!c.level?.muted])).toEqual([
    [0,48000,0,false],[48000,72000,48000,true],[48000,72000,0,false],[120000,72000,120000,false]
  ])
  expect(clips[0].asset).toBe(clips[3].asset)
  expect(clips[2].asset).not.toBe(clips[0].asset)
  await button('Undo').click()
  await expect(page.locator('.audio-clip')).toHaveCount(1)
})

async function fourPinInterface(page:Page,extra:number[]) {
  const button=await preparePair(page,true)
  await button('Session options').click()
  await button('Input monitoring & latency').click()
  await page.getByText(/Interface inputs ·/).click()
  await page.getByLabel('Interface channel count').selectOption('4')
  await page.getByLabel('Left source',{exact:true}).selectOption('4')
  await expect(page.getByLabel('Right source',{exact:true})).toHaveValue('2')
  await expect(page.getByLabel('Record inputs 4 and 2 to separate mono tracks')).toBeChecked()
  for(const pin of extra) await page.getByRole('checkbox',{name:'Input '+pin,exact:true}).check()
  if(extra.length) await expect(page.getByText(/Headphones monitor inputs 4 and 2 only/)).toBeVisible()
  await button('Close').click()
  await page.evaluate(()=>{
    const previous=navigator.mediaDevices.getUserMedia
    navigator.mediaDevices.getUserMedia=async constraints=>{
      const audio=constraints?.audio as MediaTrackConstraints
      if((audio.channelCount as ConstrainULongRange).exact!==4) throw Error('Wrong interface width')
      const stream=await previous({audio:{channelCount:{exact:2}}})
      stream.getAudioTracks()[0].getSettings=()=>({channelCount:4})
      return stream
    }
    // Replace just the physical ADC with four independent constant nodes.
    // Browser channel handling, mixer, journal and reload use application code.
    AudioContext.prototype.createMediaStreamSource=function(){
      const pins=this.createChannelMerger(4)
      for(const [index,value] of [.5,-.25,.75,.125].entries()){
        const node=this.createConstantSource()
        node.offset.value=value
        node.connect(pins,0,index)
        node.start()
      }
      return pins as unknown as MediaStreamAudioSourceNode
    }
    const add=IDBObjectStore.prototype.add
    IDBObjectStore.prototype.add=function(value,key){
      const result=add.call(this,value,key)
      if(this.name==='chunks' && key===2) this.transaction.addEventListener('complete',()=>{document.body.dataset.safe='yes'})
      return result
    }
  })
  return button
}

for(const extra of [[],[3,1]]) test('maps hardware inputs '+[4,2,...extra].join(', ')+' through worklet, split journal and cold recovery',async({page,context})=>{
  const button=await fourPinInterface(page,extra)
  await button('Record take').click()
  await page.locator('body[data-safe="yes"]').waitFor()
  await page.close({runBeforeUnload:false})
  const fresh=await context.newPage()
  await fresh.goto('/')
  await expect(fresh.locator('.audio-clip')).toHaveCount(2+extra.length)
  await fresh.reload()
  await expect(fresh.locator('.audio-clip')).toHaveCount(2+extra.length)
  const samples=await fresh.evaluate(async()=>{
    const read=<T,>(request:IDBRequest<T>)=>new Promise<T>((resolve,reject)=>{
      request.onsuccess=()=>resolve(request.result)
      request.onerror=()=>reject(request.error)
    })
    const db=await read(indexedDB.open('openstudio-workspace'))
    const tx=db.transaction(['audio','info'])
    const head=await read(tx.objectStore('info').get('head'))
    const tracks=await Promise.all(head.doc.tracks.map((t:{clips:{asset:string}[]})=>
      read(tx.objectStore('audio').get(t.clips[0].asset)))) as Float32Array[][]
    db.close()
    return tracks.map(([p])=>[p[8192],p.length])
  })
  const values=[.5,-.25,.75,.125]
  expect(samples).toEqual([4,2,...extra].map(pin=>[values[pin-1],samples[0][1]]))
  await expect(fresh.getByRole('button',{name:/^Track properties for .*Input 4$/})).toBeVisible()
  await expect(fresh.getByRole('button',{name:/^Track properties for .*Input 2$/})).toBeVisible()
})

test('selecting a duplicate input swaps pins and a mono route resets the patch',async({page})=>{
  await page.setViewportSize({width:360,height:740})
  await page.goto('/')
  const button=(name:string)=>page.getByRole('button',{name,exact:true})
  await button('Session options').click()
  await button('Input monitoring & latency').click()
  const mode=page.getByLabel('Record channels')
  await mode.selectOption('stereo')
  await page.getByText(/Interface inputs ·/).click()
  const width=page.getByLabel('Interface channel count')
  await width.selectOption('8')
  const left=page.getByLabel('Left source',{exact:true}), right=page.getByLabel('Right source',{exact:true})
  await right.selectOption('7')
  await left.selectOption('7')
  await expect(right).toHaveValue('1')
  await expect(left).toHaveValue('7')
  await mode.selectOption('left')
  await expect(page.getByLabel('Mono source')).toHaveValue('7')
  await button('Close').click()
  await button('Session options').click()
  await button('Tuner').click()
  await expect(page.getByText(/Uses input 7 only/)).toBeVisible()
  await button('Close').click()
  await button('Session options').click()
  await button('Input monitoring & latency').click()
  await mode.selectOption('mono')
  await mode.selectOption('stereo')
  await page.getByText(/Interface inputs ·/).click()
  await expect(width).toHaveValue('2')
  await expect(left).toHaveValue('1')
  await expect(right).toHaveValue('2')
})

test('first recording block rejection reports zero saved audio and leaves no draft lock',async({page})=>{
  const button=await preparePair(page,true)
  await page.evaluate(()=>{
    const add=IDBObjectStore.prototype.add
    IDBObjectStore.prototype.add=function(value,key){
      if(this.name==='chunks'&&key===0)throw new DOMException('Full','QuotaExceededError')
      return add.call(this,value,key)
    }
  })
  await button('Record take').click()
  await expect(page.getByRole('alert')).toContainText('Local storage is full. No recording audio was saved.')
  await expect(page.getByRole('alert')).not.toContainText('through block')
  await expect(page.locator('.audio-clip')).toHaveCount(0)
  await expect(button('Record take')).toBeEnabled()
  await page.reload()
  await expect(button('Record take')).toBeEnabled()
  await expect(page.getByRole('alert')).toHaveCount(0)
})

test('failed live seal protects the journal and reports the same prefix on recovery',async({page})=>{
  const button=await preparePair(page,true)
  await page.evaluate(()=>{
    const put=IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put=function(value,key){
      const result=put.call(this,value,key)
      if(key==='head')this.transaction.abort()
      return result
    }
  })
  await button('Record take').click()
  await expect(page.locator('[data-local-recording]')).toContainText('block ')
  await button('Stop recording').click()
  const alert=page.getByRole('alert')
  await expect(alert).toContainText('journal is retained')
  const prefix=(await alert.innerText()).match(/\d\d:\d\d\.\d{3} of local audio through block [1-9]\d*\./)?.[0]
  expect(prefix).toBeTruthy()
  await expect(button('Record take')).toBeDisabled()
  const pending=page.waitForEvent('download')
  await button('Save rescue ZIP').click()
  const {readFile}=await import('node:fs/promises')
  const {unpack}=await import('../archive')
  const {readFrames}=await import('../session')
  const bytes=await readFile(await (await pending).path())
  const rescue=await unpack(new Blob([Uint8Array.from(bytes)]))
  expect(rescue.doc.tracks).toHaveLength(2)
  const [a,b]=rescue.doc.tracks.map(t=>t.clips[0])
  expect([b.start,b.length]).toEqual([a.start,a.length])
  for(const [i,clip] of [a,b].entries()){
    const pcm=await readFrames(rescue.media.get(clip.asset)!,Math.floor(clip.length/2),1)
    expect(pcm[0][0]).toBeCloseTo(i?-.16:.23,3)
  }
  await expect(button('Record take')).toBeDisabled()
  await button('Retry').click()
  await expect(alert).toContainText('interrupted recording was recovered')
  await expect(alert).toContainText(prefix!)
  await expect(page.locator('.audio-clip')).toHaveCount(2)
  await page.reload()
  await expect(page.locator('.audio-clip')).toHaveCount(2)
  await expect(alert).toHaveCount(0)
})

test('a stale recording redo cannot consume a different draft or publish over it',async({page})=>{
  const button=await preparePair(page,true)
  await button('Record take').click()
  await expect(page.locator('[data-local-recording]')).toContainText('block ')
  await button('Stop recording').click()
  await expect(page.locator('.audio-clip')).toHaveCount(2)
  await button('Undo').click()
  await expect(page.locator('.audio-clip')).toHaveCount(0)
  // A delayed command can still own a stale UI snapshot. Insert an unrelated
  // draft directly to exercise the transactional gate, bypassing UI disabling.
  await page.evaluate(async()=>{
    const db=await new Promise<IDBDatabase>((resolve,reject)=>{
      const open=indexedDB.open('openstudio-workspace')
      open.onsuccess=()=>resolve(open.result)
      open.onerror=()=>reject(open.error)
    })
    const tx=db.transaction(['info','chunks'],'readwrite')
    tx.objectStore('info').add({asset:'only',name:'Only pending take',start:0},'draft')
    tx.objectStore('chunks').add(new Float32Array(4096).fill(.2),0)
    await new Promise<void>((resolve,reject)=>{tx.oncomplete=()=>resolve();tx.onabort=()=>reject(tx.error)})
    db.close()
  })
  await button('Redo').click()
  await expect(page.getByRole('alert')).toContainText('A recording is pending')
  await expect(page.locator('.audio-clip')).toHaveCount(0)
  await page.reload()
  await expect(page.getByRole('alert')).toContainText('00:00.085 of local audio through block 1.')
  await expect(page.locator('.audio-clip')).toHaveCount(1)
  await page.reload()
  await expect(page.locator('.audio-clip')).toHaveCount(1)
})

for(const mode of ['replace','layer']) test('routes three pins to existing and new tracks, '+mode+' and undo together',async({page})=>{
  const button=await fourPinInterface(page,[3])
  const {wav}=await import('../wav')
  for(const [i,name] of ['Keys','Guitar'].entries()){
    await page.getByLabel('Import audio file').setInputFiles({name:name+'.wav',mimeType:'audio/wav',
      buffer:Buffer.from(wav([new Float32Array(6*48000).fill(.1)]))})
    await expect(page.locator('.audio-clip')).toHaveCount(i+1)
  }
  await page.locator('.ruler').click({position:{x:80,y:8}})
  await button('Session options').click()
  await button('Input monitoring & latency').click()
  await page.getByLabel('Input 4 destination').selectOption({index:2})
  await page.getByLabel('Input 3 destination').selectOption({index:1})
  await expect(page.getByLabel('Input 2 destination').locator('option').nth(1)).toHaveJSProperty('disabled',true)
  await page.getByLabel('Overlapping audio').selectOption(mode)
  await button('Close').click()
  await button('Record take').click()
  await page.locator('body[data-safe="yes"]').waitFor()
  await button('Stop recording').click()
  const tracks=page.locator('.track-row'),clips=page.locator('.audio-clip')
  await expect(tracks).toHaveCount(3)
  const count=mode==='replace'?9:5
  await expect(clips).toHaveCount(count)
  await button('Undo').click()
  await expect(clips).toHaveCount(2)
  await expect(tracks).toHaveCount(2)
  await button('Redo').click()
  await expect(clips).toHaveCount(count)
  await page.reload()
  await expect(clips).toHaveCount(count)
})

for(const fault of ['short','missing','invalid','mismatched'] as const) test('retains a '+fault+' multi-input journal without publishing a partial map',async({page})=>{
  await page.goto('/')
  const record=page.getByRole('button',{name:'Record take',exact:true})
  await expect(record).toBeEnabled()
  await page.evaluate(async fault=>{
    const db=await new Promise<IDBDatabase>((resolve,reject)=>{
      const open=indexedDB.open('openstudio-workspace')
      open.onsuccess=()=>resolve(open.result)
      open.onerror=()=>reject(open.error)
    })
    const tx=db.transaction(['info','chunks'],'readwrite')
    tx.objectStore('info').add({name:'Capture',asset:'a',secondAsset:'b',extraAssets:['c'],
      start:0,channels:fault==='mismatched'?4:3,inputPins:[4,2,3]},'draft')
    const third=new Float32Array(fault==='short'?2047:2048)
    if(fault==='invalid') third[800]=NaN
    tx.objectStore('chunks').add({left:new Float32Array(2048),right:new Float32Array(2048),
      extra:fault==='missing'?[]:[third]},0)
    await new Promise<void>((resolve,reject)=>{tx.oncomplete=()=>resolve();tx.onabort=()=>reject(tx.error)})
    db.close()
  },fault)
  for(let attempt=0;attempt<2;attempt++){
    await page.reload()
    await expect(page.getByRole('alert')).toContainText('Could not read the new take')
    await expect(page.getByRole('button',{name:'Save rescue ZIP'})).toHaveCount(0)
    await expect(record).toBeDisabled()
    await expect(page.locator('.audio-clip')).toHaveCount(0)
  }
})

test('a silent device fallback stops capture, preserves a paired prefix and clears the route',async({page})=>{
  const button=await preparePair(page,true)
  await page.evaluate(()=>{
    const get=navigator.mediaDevices.getUserMedia
    navigator.mediaDevices.getUserMedia=async constraints=>{
      const stream=await get(constraints)
      stream.getAudioTracks()[0].getSettings=()=>({channelCount:2,deviceId:document.body.dataset.switched?'other':'original'})
      return stream
    }
  })
  await button('Record take').click()
  await expect(page.locator('[data-local-recording]')).toContainText('block ')
  await page.evaluate(()=>{document.body.dataset.switched='yes'})
  await expect(page.getByRole('alert')).toContainText('Check the audio route')
  await expect(page.locator('.audio-clip')).toHaveCount(2)
  await button('Set up input monitoring').click()
  await expect(page.getByRole('group',{name:'Last audio route'})).toHaveCount(0)
  await expect(page.getByRole('button',{name:'Monitor next take'})).toBeDisabled()
})

test('rehearse four selected input pins without playback, journal writes or a stale permission grant',async({page})=>{
  const button=await fourPinInterface(page,[3,1])
  await page.setViewportSize({width:320,height:680})
  await page.evaluate(()=>{
    const original=navigator.mediaDevices.getUserMedia
    navigator.mediaDevices.getUserMedia=async constraints=>{
      const source=await original(constraints)
      // The existing four-pin fixture owns one source. Each microphone
      // request must return a fresh track so that Stop can release it.
      const stream=source.clone()
      const track=stream.getAudioTracks()[0]
      track.getSettings=()=>source.getAudioTracks()[0].getSettings()
      Object.assign(window,{checkedTrack:track})
      return stream
    }
    const Native=window.AudioWorkletNode
    window.AudioWorkletNode=class extends Native {
      constructor(ctx:BaseAudioContext,name:string,options?:AudioWorkletNodeOptions){
        super(ctx,name,options)
        if(name==='studio-input-check') document.body.dataset.outputs=String(this.numberOfOutputs)
      }
    }
  })
  await button('Recording setup').click()
  const start=button('Check input levels · 10 s')
  const expected=page.getByRole('combobox',{name:'Expected input'})
  await expect(expected.locator('option')).toHaveText(['Compare all selected inputs','Input 4 · Position 1',
    'Input 2 · Position 2','Input 3 · Position 3','Input 1 · Position 4'])
  await expected.selectOption('4')
  await start.click()
  const levels=page.getByRole('region',{name:'Input signal check'})
  await expect(levels).toContainText('Live ·')
  await expect(levels.locator('meter')).toHaveCount(4)
  const pins=await levels.locator('meter').evaluateAll(els=>els.map(e=>e.getAttribute('aria-label')))
  expect(pins).toEqual([4,2,3,1].map(p=>'Input '+p+' level'))
  for(const value of [-18,-12,-2,-6]) await expect(levels).toContainText(value+' dBFS')
  expect(await levels.evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1)
  await expect(page.locator('body')).toHaveAttribute('data-outputs','0')
  await button('Stop input check').click()
  await expect(levels).toContainText('Last check')
  await expect(levels).toContainText('Expected input 4. Input 3 had the highest peak.')
  await expected.selectOption('3')
  await expect(levels.locator('meter')).toHaveCount(0)
  await expect.poll(()=>page.evaluate(()=>(window as Window & typeof globalThis & {checkedTrack:MediaStreamTrack}).checkedTrack.readyState)).toBe('ended')
  await start.click()
  await expect(levels).toContainText('Live ·')
  await page.evaluate(()=>{(window as Window & typeof globalThis & {checkedTrack:MediaStreamTrack}).checkedTrack.getSettings=()=>({channelCount:2})})
  await expect(page.getByRole('alert')).toContainText('route changed')
  await expect(levels.locator('meter')).toHaveCount(0)
  await start.click()
  await expect(levels).toContainText('Live ·')
  await page.evaluate(()=>navigator.mediaDevices.dispatchEvent(new Event('devicechange')))
  await expect(page.getByRole('alert')).toContainText('Input check stopped')
  await expect(levels.locator('meter')).toHaveCount(0)
  await expect.poll(()=>page.evaluate(()=>(window as Window & typeof globalThis & {checkedTrack:MediaStreamTrack}).checkedTrack.readyState)).toBe('ended')
  await button('Close').click()
  await expect(page.locator('.audio-clip')).toHaveCount(0)
  expect(await page.evaluate(async()=>{
    const db=await new Promise<IDBDatabase>(res=>{const op=indexedDB.open('openstudio-workspace');op.onsuccess=()=>res(op.result)})
    const count=await new Promise(resolve=>{const n=db.transaction('chunks').objectStore('chunks').count();n.onsuccess=()=>resolve(n.result)})
    db.close()
    return count
  })).toBe(0)
})

test('shrinking storage stops a split recording early and preserves one editable aligned take',async({page})=>{
  const button=await preparePair(page,true)
  await page.evaluate(()=>{
    // Keep the mocked StorageManager wrapper alive across WebKit collections.
    const storage=navigator.storage
    Object.defineProperty(navigator,'storage',{value:storage})
    Object.defineProperty(storage,'estimate',{value:async()=>({
      quota:128*1024*1024,usage:document.body.dataset.pressure?125*1024*1024:0,
    })})
  })
  await button('Record take').click()
  await expect(page.locator('[data-local-recording]')).toContainText('block ')
  await page.evaluate(()=>{document.body.dataset.pressure='low'})
  await expect(page.getByRole('alert')).toContainText('Storage running low')
  await expect(page.locator('.audio-clip')).toHaveCount(2)
  const widths=await page.locator('.audio-clip').evaluateAll(clips=>clips.map(c=>c.getBoundingClientRect().width))
  expect(widths[0]).toBe(widths[1])
  await button('Undo').click()
  await expect(page.locator('.audio-clip')).toHaveCount(0)
  await button('Redo').click()
  await expect(page.locator('.audio-clip')).toHaveCount(2)
  await page.reload()
  await expect(page.locator('.audio-clip')).toHaveCount(2)
})

for(const fault of ['removed stream track','missing transfer','changed frame count','invalid second channel'] as const)
test('keeps only consecutive split blocks after '+fault,async({page})=>{
  const button=await preparePair(page,true,true)
  await button('Recording setup').click()
  await button('Delay').click()
  await page.getByLabel('Manual delay (ms)').fill('10')
  await button('Use manual delay').click()
  await expect(page.getByText('Manual · 10 ms · 480 samples')).toBeVisible()
  await button('Close').click()
  await page.evaluate(fault=>{
    const get=navigator.mediaDevices.getUserMedia
    navigator.mediaDevices.getUserMedia=async options=>{
      const stream=await get(options)
      const original=stream.getAudioTracks()[0]
      window.addEventListener('remove-mic',()=>stream.removeTrack(original),{once:true})
      Object.assign(window,{originalTrack:original})
      return stream
    }
    const Native=window.AudioWorkletNode
    window.AudioWorkletNode=class extends Native {
      constructor(ctx:BaseAudioContext,name:string,options?:AudioWorkletNodeOptions){
        super(ctx,name,options)
        if(name==='studio-mixer')this.port.addEventListener('message',event=>{
          if(event.data?.type!=='pcm'||event.data.block!==3)return
          if(fault==='missing transfer')event.stopImmediatePropagation()
          if(fault==='changed frame count')event.data.count--
          if(fault==='invalid second channel')event.data.buffer[event.data.rightOffset+521]=NaN
        })
      }
    }
  },fault)
  await button('Record take').click()
  const alert=page.getByRole('alert')
  if(fault==='removed stream track'){
    await expect(page.locator('[data-local-recording]')).toContainText(/block [1-9]/)
    await page.evaluate(()=>window.dispatchEvent(new Event('remove-mic')))
    await expect(alert).toContainText('Check the audio route')
  } else {
    await expect(alert).toContainText('Only consecutive blocks were kept')
    await expect(alert).toContainText('00:00.512 of local audio through block 3.')
  }
  await expect(page.locator('.audio-clip')).toHaveCount(2)
  await expect.poll(()=>page.evaluate(()=>
    (window as Window & typeof globalThis & {originalTrack:MediaStreamTrack}).originalTrack.readyState)).toBe('ended')
  await button('Recording setup').click()
  await button('Delay').click()
  await expect(page.getByLabel('Manual delay (ms)')).toHaveValue(fault==='removed stream track'?'0':'10')
  await button('Close').click()
  await button('Undo').click()
  await expect(page.locator('.audio-clip')).toHaveCount(0)
  await button('Redo').click()
  await expect(page.locator('.audio-clip')).toHaveCount(2)
  await page.reload()
  await expect(page.locator('.audio-clip')).toHaveCount(2)
  await expect(alert).toHaveCount(0)
})

test('a shorter readback never publishes over an intact recording journal',async({page})=>{
  const button=await preparePair(page,true,true)
  await page.evaluate(()=>{
    const get=IDBObjectStore.prototype.getAll
    IDBObjectStore.prototype.getAll=function(...args){
      const read=get.apply(this,args)
      if(this.name==='chunks')read.addEventListener('success',()=>{
        const row=read.result[0]
        if(!row)return
        const first=row.samples
        first.left=first.left.slice(1)
        first.right=first.right.slice(1)
        // Synthesize a shorter, internally consistent readback without
        // mutating storage. Reach the independent sealed duration guard.
        let crc=-1
        for(const plane of [first.left,first.right])for(const byte of new Uint8Array(plane.buffer)) {
          crc^=byte
          for(let i=0;i<8;i++)crc=(crc>>>1)^((crc&1)?0xedb88320:0)
        }
        row.crc=(crc^-1)>>>0
        IDBObjectStore.prototype.getAll=get
      })
      return read
    }
  })
  await button('Record take').click()
  await expect(page.locator('[data-local-recording]')).toContainText(/block [1-9]/)
  await button('Stop recording').click()
  const alert=page.getByRole('alert')
  await expect(alert).toContainText('Recording duration changed during readback')
  await expect(page.locator('.audio-clip')).toHaveCount(0)
  await expect(button('Record take')).toBeDisabled()
  const before=(await alert.innerText()).match(/\d\d:\d\d\.\d{3} of local audio through block [1-9]\d*\./)?.[0]
  expect(before).toBeTruthy()
  await button('Retry').click()
  await expect(alert).toContainText(before!)
  await expect(page.locator('.audio-clip')).toHaveCount(2)
  await page.reload()
  await expect(page.locator('.audio-clip')).toHaveCount(2)
  await expect(alert).toHaveCount(0)
})

for(const fault of ['invalid-tail','null-message','messageerror'] as const)
test('reports '+fault+' between Stop and the final recording message',async({page})=>{
  const button=await preparePair(page,true,true)
  await page.evaluate(fault=>{
    const Native=window.AudioWorkletNode
    window.AudioWorkletNode=class extends Native {
      constructor(ctx:BaseAudioContext,name:string,options?:AudioWorkletNodeOptions){
        super(ctx,name,options)
        if(name!=='studio-mixer')return
        const send=this.port.postMessage.bind(this.port)
        Object.defineProperty(this.port,'postMessage',{value:(data:unknown,transfer?:Transferable[])=>{
          if(data==='stop') {
            // Inject a damaged tail after the stop flag but before the real
            // worklet can send the final message, independent of quantum timing.
            this.port.dispatchEvent(new MessageEvent(fault==='messageerror'?'messageerror':'message',{
              data:fault==='invalid-tail'?{type:'pcm',count:-1}:null,
            }))
          }
          send(data,transfer??[])
        }})
      }
    }
  },fault)
  await button('Record take').click()
  await expect(page.locator('[data-local-recording]')).toContainText(/block [1-9]/)
  await button('Stop recording').click()
  await expect(page.getByRole('alert')).toContainText('Only consecutive blocks were kept')
  await expect(page.locator('.audio-clip')).toHaveCount(2)
  await page.reload()
  await expect(page.locator('.audio-clip')).toHaveCount(2)
})

test('a phone checks browser processing before capture and swaps a monitored pin with a separate source',async({page})=>{
  const button=await fourPinInterface(page,[3,1])
  await page.setViewportSize({width:320,height:680})
  await page.evaluate(()=>{
    const previous=navigator.mediaDevices.getUserMedia
    navigator.mediaDevices.getSupportedConstraints=()=>({autoGainControl:true,echoCancellation:true,noiseSuppression:true})
    navigator.mediaDevices.getUserMedia=async constraints=>{
      const requested=constraints!.audio as MediaTrackConstraints
      const flags=[requested.autoGainControl,requested.echoCancellation,requested.noiseSuppression]
      if(!flags.every(f=>typeof f==='object' && f.exact===false)) throw Error('Missing exact processing request')
      const stream=(await previous(constraints)).clone()
      const track=stream.getAudioTracks()[0]
      track.getSettings=()=>({channelCount:4,sampleRate:48000,sampleSize:24,echoCancellation:false,
        autoGainControl:false,noiseSuppression:document.body.dataset.confirmed?false:undefined})
      const stop=track.stop.bind(track)
      track.stop=()=>{stop(); document.body.dataset.released=track.readyState}
      return stream
    }
  })
  await button('Recording setup').click()
  await page.getByLabel('Require browser processing off').check()
  const testLevels=button('Check input levels · 10 s')
  await testLevels.click()
  await expect(page.getByRole('alert')).toContainText('could not confirm')
  await expect(page.locator('body')).toHaveAttribute('data-released','ended')
  await expect(page.locator('.audio-clip')).toHaveCount(0)
  await page.evaluate(()=>{document.body.dataset.confirmed='1'})
  await page.getByText('Recording order · 4 → 2 → 3 → 1').click()
  const phones=page.getByLabel(/wearing wired headphones/)
  await phones.check()
  await page.getByLabel('Recording order 1').selectOption('3')
  await expect(phones).not.toBeChecked()
  await expect(page.getByLabel('Recording order 3')).toHaveValue('4')
  await expect(page.getByText(/Headphones monitor inputs 3 and 2 only/)).toBeVisible()
  await testLevels.click()
  const levels=page.getByRole('region',{name:'Input signal check'})
  await expect(levels).toContainText('24-bit input')
  await expect(levels).toContainText('Auto gain off')
  await expect(levels).toContainText('Noise suppression off')
  await expect(levels.locator('meter')).toHaveCount(4)
  await button('Stop input check').click()
  await expect(levels).toContainText('Input 3 peaked 4 dB above input 1')
  expect(await page.getByRole('dialog').evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1)
  await button('Close').click()
  await button('Record take').click()
  await expect(page.locator('[data-local-recording]')).toContainText(/block (?:[3-9]|\d{2,})\b/)
  await button('Stop recording').click()
  await expect(page.locator('.audio-clip')).toHaveCount(4)
  await button('Recording setup').click()
  await page.getByText('Browser audio details').click()
  const status=page.getByRole('group',{name:'Last audio route'})
  await expect(status).toContainText('3 + 2 + 4 + 1 · Separate')
  await expect(status).toContainText('24-bit input')
  await expect(status).toContainText('Browser base latency')
  await button('Close').click()
  await button('Export').click()
  const pending=page.waitForEvent('download')
  await button('Editable project · ZIP').click()
  const {readFile}=await import('node:fs/promises')
  const {unpack}=await import('../archive')
  const {readFrames}=await import('../session')
  const file=await readFile(await (await pending).path())
  const {doc,media}=await unpack(new Blob([Uint8Array.from(file)]))
  const first=await Promise.all(doc.tracks.map(async({clips})=>(await readFrames(media.get(clips[0].asset)!,8192,1))[0][0]))
  expect(first).toEqual([.75,-.25,.125,.5])
})

test('a default sink change with no new sink ID retires playback and preserves the paired capture prefix',async({page})=>{
  const button=await preparePair(page,true,true)
  await page.evaluate(()=>{
    const create=AudioContext.prototype.createMediaStreamSource
    AudioContext.prototype.createMediaStreamSource=function(stream){
      window.addEventListener('qa-default-change',()=>this.dispatchEvent(new Event('sinkchange')),{once:true})
      return create.call(this,stream)
    }
  })
  await button('Record take').click()
  await expect(page.locator('[data-local-recording]')).toContainText(/block (?:[3-9]|\d{2,})\b/)
  await page.evaluate(()=>window.dispatchEvent(new Event('qa-default-change')))
  await expect(page.getByRole('alert')).toContainText('Check the audio route')
  await expect(page.locator('.audio-clip')).toHaveCount(2)
  await button('Set up input monitoring').click()
  await expect(page.getByRole('group',{name:'Last audio route'})).toHaveCount(0)
  await expect(button('Monitor next take')).toBeDisabled()
})

test('a queued processor error from a retired take cannot stop its successor',async({page})=>{
  const button=await preparePair(page,true)
  await page.evaluate(()=>{
    const get=navigator.mediaDevices.getUserMedia
    navigator.mediaDevices.getUserMedia=async options=>{
      const clone=(await get(options)).clone()
      clone.getAudioTracks()[0].getSettings=()=>({channelCount:2})
      return clone
    }
    const Native=window.AudioWorkletNode
    let first=true
    window.AudioWorkletNode=class extends Native {
      constructor(ctx:BaseAudioContext,name:string,options?:AudioWorkletNodeOptions){
        super(ctx,name,options)
        if(name!=='studio-mixer'||!first)return
        first=false
        this.port.addEventListener('message',()=>{
          const queued=this.onprocessorerror
          if(!queued)return
          document.body.dataset.queued='ready'
          window.addEventListener('late-processor-error',()=>{
            document.body.dataset.detached=String(this.onprocessorerror===null)
            queued.call(this,new ErrorEvent('processorerror'))
            this.dispatchEvent(new ErrorEvent('processorerror'))
          },{once:true})
        },{once:true})
      }
    }
  })
  const progress=page.locator('[data-local-recording]')
  await button('Record take').click()
  await expect(progress).toContainText(/block [1-9]/)
  await expect(page.locator('body')).toHaveAttribute('data-queued','ready')
  await button('Stop recording').click()
  await expect(page.locator('.audio-clip')).toHaveCount(2)
  await button('Record take').click()
  await expect(progress).toContainText(/block [1-9]/)
  const blocks=async()=>Number((await progress.innerText()).match(/block (\d+)/)?.[1])
  const before=await blocks()
  await page.evaluate(()=>window.dispatchEvent(new Event('late-processor-error')))
  await expect(page.locator('body')).toHaveAttribute('data-detached','true')
  await expect.poll(blocks).toBeGreaterThan(before)
  await expect(button('Stop recording')).toBeEnabled()
  await button('Stop recording').click()
  await expect(page.locator('.audio-clip')).toHaveCount(4)
  await expect(page.getByRole('alert')).toHaveCount(0)
  await page.reload()
  await expect(page.locator('.audio-clip')).toHaveCount(4)
})

test('denying a microphone prompt leaves the manual correction intact, losing the route clears it',async({page})=>{
  const button=await preparePair(page,true,true)
  await button('Recording setup').click()
  await button('Delay').click()
  await page.getByLabel('Manual delay (ms)').fill('23')
  await button('Use manual delay').click()
  await expect(page.getByText('Manual · 23 ms · 1104 samples')).toBeVisible()
  await button('Close').click()
  for(const fault of ['NotAllowedError','NotFoundError']){
    await page.evaluate(name=>{
      navigator.mediaDevices.getUserMedia=async()=>{throw new DOMException('Denied for test',name)}
    },fault)
    await button('Record take').click()
    await expect(page.getByRole('alert')).toBeVisible()
    await expect(button('Record take')).toBeEnabled()
    await button('Recording setup').click()
    await button('Delay').click()
    await expect(page.getByLabel('Manual delay (ms)')).toHaveValue(fault==='NotAllowedError'?'23':'0')
    await button('Close').click()
  }
})

test('a swapped split block is never published and leaves its verified prefix recoverable across restarts',async({page})=>{
  const button=await preparePair(page,true,true)
  await page.evaluate(()=>{
    const add=IDBObjectStore.prototype.add
    IDBObjectStore.prototype.add=function(value,key){
      if(this.name==='chunks' && key===1) {
        const {left,right}=value.samples
        value={...value,samples:{left:right,right:left}}
      }
      const result=add.call(this,value,key)
      if(this.name==='chunks' && key===2)
        this.transaction.addEventListener('complete',()=>{document.body.dataset.saved='yes'})
      return result
    }
  })
  await button('Record take').click()
  await page.locator('body[data-saved="yes"]').waitFor()
  await button('Stop recording').click()
  await expect(page.getByRole('alert')).toContainText('Could not read the new take')
  const retained=()=>page.evaluate(async()=>{
    const read=<T,>(r:IDBRequest<T>)=>new Promise<T>((resolve,reject)=>{
      r.onsuccess=()=>resolve(r.result)
      r.onerror=()=>reject(r.error)
    })
    const db=await read(indexedDB.open('openstudio-workspace'))
    const tx=db.transaction(['info','chunks','audio'])
    const [draft,keys,bad,assets]=await Promise.all([read(tx.objectStore('info').get('draft')),
      read(tx.objectStore('chunks').getAllKeys()),read(tx.objectStore('chunks').get(1)),
      read(tx.objectStore('audio').count())])
    db.close()
    return {draft,keys,assets,crc:bad.crc,left:bad.samples.left[512],right:bad.samples.right[512]}
  })
  const before=await retained()
  expect(before.draft.checked).toBe(1)
  expect(before.assets).toBe(0)
  expect(before.left).toBeCloseTo(-.16)
  expect(before.right).toBeCloseTo(.23)
  expect(before.keys.length).toBeGreaterThanOrEqual(3)
  for(let attempt=0;attempt<2;attempt++){
    await page.reload()
    await expect(page.getByRole('alert')).toContainText('Could not read the new take')
    await expect(button('Record take')).toBeDisabled()
    await expect(page.locator('.audio-clip')).toHaveCount(0)
    await button('Recover recording').click()
    await button('Check saved recording').click()
    const panel=page.getByRole('dialog',{name:'Recover recording'})
    await expect(panel).toContainText('1 of '+before.keys.length+' stored blocks recovered.')
    await expect(panel).toContainText('The next block is invalid.')
    await expect(button('Save recording ZIP')).toBeEnabled()
    await panel.getByRole('button',{name:'Close'}).click()
    expect(await retained()).toEqual(before)
  }
})

for(const loss of ['render graph width','final track identity'] as const)
test('a change in '+loss+' without devicechange retires the route and correction',async({page})=>{
  const button=await preparePair(page,true,true)
  await button('Recording setup').click()
  await button('Delay').click()
  await page.getByLabel('Manual delay (ms)').fill('10')
  await button('Use manual delay').click()
  await expect(page.getByText('Manual · 10 ms · 480 samples')).toBeVisible()
  await button('Close').click()
  await page.evaluate(loss=>{
    const create=AudioContext.prototype.createMediaStreamSource
    AudioContext.prototype.createMediaStreamSource=function(stream){
      const pair=create.call(this,stream)
      if(loss==='render graph width'){
        // The device still claims stereo. Drop a channel on the running
        // graph only, without an ended, mute or devicechange notification.
        const gate=this.createGain()
        gate.channelCountMode='explicit'
        gate.channelCount=2
        pair.connect(gate)
        window.addEventListener('narrow-graph',()=>{gate.channelCount=1},{once:true})
        return gate as unknown as MediaStreamAudioSourceNode
      }
      const track=stream.getAudioTracks()[0]
      const Native=window.AudioWorkletNode
      window.AudioWorkletNode=class extends Native {
        constructor(ctx:BaseAudioContext,name:string,options?:AudioWorkletNodeOptions){
          super(ctx,name,options)
          if(name==='studio-mixer')this.port.addEventListener('message',event=>{
            if(event.data?.type!=='end')return
            const initial=track.getSettings()
            track.getSettings=()=>({...initial,deviceId:'different'})
          })
        }
      }
      return pair
    }
  },loss)
  await button('Record take').click()
  await expect(page.locator('[data-local-recording]')).toContainText(/block [1-9]/)
  if(loss==='render graph width')await page.evaluate(()=>window.dispatchEvent(new Event('narrow-graph')))
  else await button('Stop recording').click()
  await expect(page.getByRole('alert')).toContainText(loss==='render graph width'?'lost a channel':'Check the audio route')
  await expect(page.locator('.audio-clip')).toHaveCount(2)
  await button('Recording setup').click()
  await expect(page.getByRole('group',{name:'Last audio route'})).toHaveCount(0)
  await button('Delay').click()
  await expect(page.getByLabel('Manual delay (ms)')).toHaveValue('0')
  await button('Close').click()
  await button('Undo').click()
  await expect(page.locator('.audio-clip')).toHaveCount(0)
  await button('Redo').click()
  await expect(page.locator('.audio-clip')).toHaveCount(2)
})

test('repeated layer arming stays on chosen input pins and clears without rearming from history',async({page})=>{
  const button=await preparePair(page,true)
  await page.setViewportSize({width:320,height:700})
  await page.evaluate(()=>{
    const ctx=new AudioContext({sampleRate:48000})
    const source=ctx.createMediaStreamDestination()
    navigator.mediaDevices.enumerateDevices=async()=>[
      {kind:'audioinput',deviceId:'qa-interface',label:'QA interface',groupId:'qa',toJSON(){}},
    ]
    navigator.mediaDevices.getUserMedia=async constraints=>{
      const requested=constraints?.audio as MediaTrackConstraints
      if(typeof requested?.channelCount==='object'&&(requested.deviceId as ConstrainDOMStringParameters)?.exact!=='qa-interface')
        throw Error('Expected an explicit interface')
      const stream=source.stream.clone(),track=stream.getAudioTracks()[0]
      track.getSettings=()=>({deviceId:'qa-interface',channelCount:2,sampleRate:48000})
      return stream
    }
    AudioContext.prototype.createMediaStreamSource=function(){
      const pair=this.createChannelMerger(2)
      for(const [i,value] of [.2,-.3].entries()){
        const tone=this.createConstantSource()
        tone.offset.value=value
        tone.connect(pair,0,i)
        tone.start()
      }
      return pair as unknown as MediaStreamAudioSourceNode
    }
    const add=IDBObjectStore.prototype.add
    IDBObjectStore.prototype.add=function(value,key){
      const request=add.call(this,value,key)
      if(this.name==='chunks')this.transaction.addEventListener('complete',()=>{document.body.dataset.hasChunk='yes'})
      return request
    }
  })
  const {wav}=await import('../wav')
  const tracks=page.locator('.track-row'),clips=page.locator('.audio-clip')
  for(const [i,name] of ['Piano','Drums'].entries()){
    await page.getByLabel('Import audio file').setInputFiles({name:name+'.wav',mimeType:'audio/wav',
      buffer:Buffer.from(wav([new Float32Array(4*48000).fill(.1)]))})
    await expect(tracks).toHaveCount(i+1)
  }
  await button('Session options').click()
  await button('Input monitoring & latency').click()
  const first=page.getByLabel('Input 1 destination')
  const keep=page.getByRole('checkbox',{name:'Keep layer assignments'})
  await first.selectOption({index:2})
  await expect(keep).toBeDisabled()
  await button('Find inputs · requests mic access').click()
  await page.getByLabel('Recording input',{exact:true}).selectOption('qa-interface')
  await first.selectOption({index:2})
  await page.getByLabel('Input 2 destination').selectOption({index:1})
  await keep.check()
  await page.getByLabel('Overlapping audio').selectOption('replace')
  await expect(keep).toHaveCount(0)
  await page.getByLabel('Overlapping audio').selectOption('layer')
  await expect(keep).not.toBeChecked()
  await keep.check()
  await button('Close').click()
  for(const count of [4,6]){
    await expect(page.getByText(/^Layer · Keep armed/)).toBeVisible()
    await page.evaluate(()=>delete document.body.dataset.hasChunk)
    await button('Record take').click()
    await page.locator('body[data-has-chunk="yes"]').waitFor()
    await button('Stop recording').click()
    await expect(clips).toHaveCount(count)
    await expect(tracks).toHaveCount(2)
    await expect(button('Disarm')).toBeEnabled()
  }
  await page.evaluate(()=>navigator.mediaDevices.dispatchEvent(new Event('devicechange')))
  await expect(button('Disarm')).toHaveCount(0)
  await button('Undo').click()
  await expect(clips).toHaveCount(4)
  await button('Redo').click()
  await expect(clips).toHaveCount(6)
  await expect(button('Disarm')).toHaveCount(0)
  await page.reload()
  await expect(clips).toHaveCount(6)
  await expect(button('Disarm')).toHaveCount(0)
})

for(const failure of ['hung','rejected'] as const) test('a '+failure+' suspension releases the finished take and retires its context',async({page})=>{
  const button=await preparePair(page,true,true)
  await page.evaluate(hang=>{
    const suspend=AudioContext.prototype.suspend
    const close=AudioContext.prototype.close
    let affected:AudioContext|undefined
    AudioContext.prototype.suspend=function(){
      if(affected)return suspend.call(this)
      affected=this
      return hang?new Promise<void>(()=>{}):Promise.reject(Error('driver unavailable'))
    }
    AudioContext.prototype.close=function(){
      if(this===affected)document.body.dataset.closedCapture='yes'
      return close.call(this)
    }
  },failure==='hung')
  await button('Record take').click()
  await expect(page.locator('[data-local-recording]')).toContainText(/block [1-9]/,{timeout:12000})
  await button('Stop recording').click()
  await expect(page.locator('.audio-clip')).toHaveCount(2)
  await expect(page.locator('body')).toHaveAttribute('data-closed-capture','yes')
  await expect(button('Record take')).toBeEnabled()
  await page.reload()
  await expect(page.locator('.audio-clip')).toHaveCount(2)
  await expect(page.locator('[data-local-recording]')).toHaveCount(0)
})

test('a blocked storage check cannot open a late microphone or hold the next stereo take',async({page})=>{
  const button=await preparePair(page,true,true)
  await page.evaluate(()=>{
    const storage=navigator.storage
    Object.defineProperty(navigator,'storage',{value:storage})
    let first=true
    Object.defineProperty(storage,'estimate',{value:()=>{
      if(!first)return Promise.resolve({quota:128*1024*1024,usage:0})
      first=false
      return new Promise(resolve=>window.addEventListener('finish-estimate',()=>resolve({quota:0,usage:0}),{once:true}))
    }})
    const open=navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices)
    navigator.mediaDevices.getUserMedia=async options=>{
      document.body.dataset.openCount=String(Number(document.body.dataset.openCount??0)+1)
      return open(options)
    }
  })
  await button('Record take').click()
  await expect(page.getByRole('alert')).toContainText('Storage check timed out',{timeout:8500})
  await expect(button('Record take')).toBeEnabled()
  expect(await page.locator('body').getAttribute('data-open-count')).toBeNull()
  await button('Record take').click()
  await expect(page.locator('[data-local-recording]')).toContainText('block ')
  await page.evaluate(()=>window.dispatchEvent(new Event('finish-estimate')))
  await expect(page.locator('[data-local-recording]')).toContainText(/block (?:[4-9]|\d{2,})\b/)
  await button('Stop recording').click()
  await expect(page.locator('.audio-clip')).toHaveCount(2)
  await expect(page.locator('body')).toHaveAttribute('data-open-count','1')
})

test('an unresponsive storage monitor stops once and preserves the split take across restart',async({page})=>{
  const button=await preparePair(page,true,true)
  await page.evaluate(()=>{
    const storage=navigator.storage
    Object.defineProperty(navigator,'storage',{value:storage})
    Object.defineProperty(storage,'estimate',{value:()=>document.body.dataset.hold
      ? new Promise(()=>{}) : Promise.resolve({quota:128*1024*1024,usage:0})})
  })
  await button('Record take').click()
  await expect(page.locator('[data-local-recording]')).toContainText('block ')
  await page.evaluate(()=>{document.body.dataset.hold='yes'})
  await expect(page.getByRole('alert')).toContainText('Storage check timed out',{timeout:10000})
  await expect(page.locator('.audio-clip')).toHaveCount(2)
  await expect(button('Record take')).toBeEnabled()
  await page.reload()
  await expect(page.locator('.audio-clip')).toHaveCount(2)
})
