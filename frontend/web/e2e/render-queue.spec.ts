import {androidOrigin} from './androidOrigin'
import {readFile} from 'node:fs/promises'
import {expect,test,type Page} from '@playwright/test'
import {RATE} from '../session'
import {wav} from '../wav'

const button=(p:Page,name:string)=>p.getByRole('button',{name,exact:true})
const click=(p:Page,name:string)=>button(p,name).click()
async function importTracks(p:Page,count=1,extraFrames=0,url='/'){
  await p.goto(url)
  await expect(button(p,'Session options')).toBeEnabled()
  for(let i=0;i<count;i++){
    const plane=new Float32Array(RATE*(i?3:1)+extraFrames).fill((i+1)/8)
    await p.getByLabel('Import audio file').setInputFiles({name:'Keys '+i+'.wav',mimeType:'audio/wav',
      buffer:Buffer.from(wav([plane]))})
    await expect(p.locator('.audio-clip')).toHaveCount(i+1)
    await expect(button(p,'Export')).toBeEnabled()
  }
}
async function settings(p:Page) {
  await click(p,'Export')
  await p.getByText('Render settings',{exact:true}).click()
  await p.getByLabel('Export interval').selectOption('all')
}
async function save(p:Page,name:string){
  const pending=p.waitForEvent('download')
  await click(p,name)
  return readFile(await (await pending).path())
}
async function queue(p:Page){
  await click(p,'Add to render queue')
  await click(p,'Queue this mix')
  await expect(button(p,'Render job')).toBeEnabled()
}

test('a stalled storage check releases Queue and a late estimate cannot add a second mix',async({page:p})=>{
  await importTracks(p)
  await settings(p)
  await click(p,'Add to render queue')
  await p.evaluate(()=>{
    const proto=Object.getPrototypeOf(navigator.storage)
    const estimate=proto.estimate
    proto.estimate=function(){
      proto.estimate=estimate
      return new Promise(resolve=>{
        document.body.dataset.waiting='yes'
        window.addEventListener('resolve-estimate',()=>resolve({usage:0,quota:1024**3}),{once:true})
      })
    }
  })
  await click(p,'Queue this mix')
  await expect(p.locator('body')).toHaveAttribute('data-waiting','yes')
  await expect(p.getByRole('alert')).toContainText('Storage check timed out',{timeout:9000})
  await expect(button(p,'Cancel')).toBeEnabled()
  await click(p,'Queue this mix')
  await expect(button(p,'Render job')).toBeEnabled()
  await p.evaluate(()=>window.dispatchEvent(new Event('resolve-estimate')))
  await click(p,'Close')
  await click(p,'Export')
  await click(p,'Render queue')
  await expect(p.getByText(/1 \/ 4 jobs/)).toBeVisible()
  await expect(button(p,'Render job')).toHaveCount(1)
})

test('phone queue uses the original session after an edit and releases temporary files when removed',async({page:p},info)=>{
  await p.setViewportSize({width:320,height:740})
  await importTracks(p)
  await settings(p)
  await queue(p)
  await click(p,'Close')
  await click(p,'Mixer and recording settings')
  await click(p,'Strip 1 mute')
  await click(p,'Close mixer settings')
  await p.reload()
  await click(p,'Export')
  await click(p,'Render queue')
  await click(p,'Run queue')
  await expect(button(p,'Save result')).toBeEnabled()
  expect(await p.getByRole('dialog').evaluate(d=>d.scrollWidth-d.clientWidth)).toBeLessThanOrEqual(1)
  await p.screenshot({path:info.outputPath('queue.png')})
  const bytes=await save(p,'Save result')
  expect(bytes.readInt16LE(44)/32768).toBeCloseTo(.125,4)
  p.once('dialog',d=>d.accept())
  await click(p,'Remove job')
  await expect(p.getByText(/0 \/ 4 jobs/)).toBeVisible()
  const remaining=await p.evaluate(async()=>{
    const request=<T,>(r:IDBRequest<T>)=>new Promise<T>(resolve=>{r.onsuccess=()=>resolve(r.result)})
    const db=await request(indexedDB.open('openstudio-local-renders'))
    try {return await Promise.all(Array.from(db.objectStoreNames,n=>request(db.transaction(n).objectStore(n).count())))}
    finally {db.close()}
  })
  expect(remaining).toEqual([0,0,0])
})

test('resume a terminated normalized FLAC batch with its original gain and completed prefix',async({page:p})=>{
  await p.setViewportSize({width:1024,height:760})
  await importTracks(p,3)
  const batch=async()=>{
    await settings(p)
    await p.getByLabel('Render source').selectOption('tracks')
    await p.getByLabel('Render format').selectOption('flac')
    await p.getByLabel('FLAC depth').selectOption('24')
    await p.getByLabel('Normalize peak').check()
  }
  await batch()
  const expected=await save(p,'Render stems · ZIP')
  await batch()
  await queue(p)
  // Hold the real start command until the worker itself can stop at its
  // first durable checkpoint. A busy window can see that message after
  // the worker has already committed every file.
  await p.evaluate(()=>{
    const Native=window.Worker
    window.Worker=class extends Native {
      constructor(url:string|URL,options?:WorkerOptions) {
        super(url,options)
        if(!String(url).includes('queue.worker-')) return
        this.postMessage=(data:unknown)=>{
          window.addEventListener('start-batch',()=>super.postMessage(data),{once:true})
        }
      }
    }
  })
  const pending=p.waitForEvent('worker',worker=>worker.url().includes('queue.worker-'))
  await click(p,'Render job')
  const worker=await pending
  await worker.evaluate(()=>{
    const send=self.postMessage.bind(self)
    self.postMessage=(data:unknown)=>{
      send(data)
      if((data as {type?:string}).type==='checkpoint') self.close()
    }
  })
  await p.evaluate(()=>window.dispatchEvent(new Event('start-batch')))
  await expect(p.getByText(/1 \/ 3 files/)).toBeVisible()
  // Verify the actual committed prefix independently of the progress label.
  const {completed,bytes,written}=await p.evaluate(async()=>{
    const request=<T,>(r:IDBRequest<T>)=>new Promise<T>((resolve,reject)=>{
      r.onsuccess=()=>resolve(r.result)
      r.onerror=()=>reject(r.error)
    })
    const db=await request(indexedDB.open('openstudio-local-renders'))
    try {
      const [job]=await request(db.transaction('jobs').objectStore('jobs').getAll())
      return {completed:Number(job.completed),bytes:Number(job.bytes),written:Number(job.written)}
    } finally {db.close()}
  })
  expect(completed).toBe(1)
  await p.reload()
  await click(p,'Export')
  await click(p,'Render queue')
  await expect(p.getByText(new RegExp(completed+' / 3 files'))).toBeVisible()
  // A damaged settings record can have the same names and file bounds.
  // A damaged shared gain could otherwise turn up only the remaining stems.
  const damage=(field:'gain'|'format'|'restore')=>p.evaluate(async field=>{
    const req=<T,>(r:IDBRequest<T>)=>new Promise<T>((resolve,reject)=>{
      r.onsuccess=()=>resolve(r.result)
      r.onerror=()=>reject(r.error)
    })
    const db=await req(indexedDB.open('openstudio-local-renders'))
    try {
      const tx=db.transaction('jobs','readwrite')
      const jobs=tx.objectStore('jobs')
      const [job]=await req(jobs.getAll())
      const original=job.original??job
      const changed=field==='gain'?{...original,gain:original.gain*2,original}:
        field==='format'?{...original,format:{...original.format,dither:!original.format.dither},original}:original
      await req(jobs.put(changed,job.id))
    } finally {db.close()}
  },field)
  await damage('gain')
  await click(p,'Resume')
  await expect(p.getByRole('alert')).toContainText('damaged')
  await expect(p.getByText(/^Rendering 1 of/)).toHaveCount(0)
  await damage('format')
  await click(p,'Resume')
  await expect(p.getByRole('alert')).toContainText('plan changed')
  await damage('restore')
  // This three-stem batch has equal durations. Leave room for two more
  // worst-case encodings, not the portion saved by compressing stem one.
  const available=Math.ceil(bytes*2/3)+1024
  expect(available).toBeLessThan(bytes-written)
  await p.evaluate(available=>{
    const storage=navigator.storage
    Object.defineProperty(navigator,'storage',{value:storage})
    Object.defineProperty(storage,'estimate',{value:async()=>({usage:0,quota:32*1024*1024+available})})
  },available)
  await click(p,'Resume')
  await expect(button(p,'Save result')).toBeEnabled()
  const result=await save(p,'Save result')
  expect(result.equals(expected)).toBe(true)
})

test('a malformed sibling cannot erase another job and a damaged output cannot be saved',async({page:p})=>{
  await importTracks(p)
  await settings(p)
  await queue(p)
  await click(p,'Render job')
  await expect(button(p,'Save result')).toBeEnabled()
  await click(p,'Close')
  const mutate=async (corrupt:boolean)=>p.evaluate(async corrupt=>{
    const req=<T,>(r:IDBRequest<T>)=>new Promise<T>(resolve=>{r.onsuccess=()=>resolve(r.result)})
    const db=await req(indexedDB.open('openstudio-local-renders'))
    try {
      const tx=db.transaction(['jobs','files'],'readwrite')
      const list=tx.objectStore('jobs')
      const [original]=await req(list.getAll())
      if(corrupt) await req(tx.objectStore('files').put(new ArrayBuffer(4),[original.id,0,0]))
      else await req(list.add({...original,updated:0,writer:'old',completed:0},[original.id]))
    } finally {db.close()}
  },corrupt)
  await mutate(false)
  await click(p,'Export')
  await click(p,'Render queue')
  await expect(p.getByText('Damaged render entry',{exact:true})).toBeVisible()
  const saved=await save(p,'Save result')
  expect(saved.readInt16LE(44)/32768).toBeCloseTo(.125,4)
  p.once('dialog',d=>d.accept())
  await p.locator('article').filter({hasText:'Damaged render entry'}).getByText('Remove job').click()
  await expect(p.locator('article')).toHaveCount(1)
  expect((await save(p,'Save result')).equals(saved)).toBe(true)
  await mutate(true)
  await click(p,'Save result')
  await expect(p.getByRole('alert')).toContainText('damaged')
  await expect(p.getByText(/^Verifying /)).toHaveCount(0)
})

test('reopening preserves a recent writer and reclaims only abandoned staging before a retry',async({page:p})=>{
  await importTracks(p)
  await settings(p)
  await queue(p)
  await click(p,'Close')
  // A second open database connection represents an interrupted worker. Leave
  // one page without a committed file, then age only its ownership timestamp.
  const staged=(change:'start'|'expire'|'check')=>p.evaluate(async change=>{
    const req=<T,>(r:IDBRequest<T>)=>new Promise<T>((resolve,reject)=>{
      r.onsuccess=()=>resolve(r.result)
      r.onerror=()=>reject(r.error)
    })
    const db=await req(indexedDB.open('openstudio-local-renders'))
    try {
      const tx=db.transaction(['jobs','files','sources'],'readwrite')
      const store=tx.objectStore('jobs'), files=tx.objectStore('files')
      const [job]=await req(store.getAll())
      if(change==='start') await req(files.add(new ArrayBuffer(40),[job.id,0,0]))
      if(change!=='check') await req(store.put({...job,writer:'interrupted',updated:change==='expire'?0:Date.now()},job.id))
      return {writer:job.writer??null,pages:await req(files.count()),sources:await req(tx.objectStore('sources').count())}
    } finally {db.close()}
  },change)
  async function reopen(){
    await click(p,'Export')
    await click(p,'Render queue')
    await expect(button(p,'Render job')).toBeEnabled()
  }
  await staged('start')
  await reopen()
  expect(await staged('check')).toEqual({writer:'interrupted',pages:1,sources:1})
  await click(p,'Close')
  await staged('expire')
  await reopen()
  expect(await staged('check')).toEqual({writer:null,pages:0,sources:1})
  await click(p,'Render job')
  await expect(button(p,'Save result')).toBeEnabled()
  expect(await staged('check')).toEqual({writer:null,pages:2,sources:0})
  expect((await save(p,'Save result')).readInt16LE(44)/32768).toBeCloseTo(.125,4)
})

test('mono AIFF queue keeps odd-frame padding, format and name after reload',async({page:p})=>{
  await p.setViewportSize({width:320,height:740})
  await importTracks(p,1,1)
  await settings(p)
  await p.getByLabel('WAV depth').selectOption('32')
  await p.getByLabel('Render format').selectOption('aiff')
  await expect(p.getByLabel('AIFF depth')).toHaveValue('24')
  await p.getByRole('combobox',{name:'Channels',exact:true}).selectOption('1')
  await queue(p)
  await p.reload()
  await click(p,'Export')
  await click(p,'Render queue')
  await click(p,'Render job')
  const pending=p.waitForEvent('download')
  await click(p,'Save result')
  const download=await pending
  expect(download.suggestedFilename()).toMatch(/-mono-24bit\.aiff$/)
  const data=await readFile(await download.path())
  expect(data.toString('ascii',0,4)).toBe('FORM')
  expect(data.readUInt32BE(22)).toBe(RATE+1)
  expect(data.readUInt32BE(42)).toBe(8+3*(RATE+1))
  expect(data.length).toBe(54+3*(RATE+1)+1)
  expect(data.readIntBE(54+3*RATE,3)/8388608).toBeCloseTo(.125,6)
  expect(data.at(-1)).toBe(0)
  expect(await p.getByRole('dialog').evaluate(d=>d.scrollWidth-d.clientWidth)).toBeLessThanOrEqual(1)
})

test('a cancelled Android picker leaves the verified file ready to save again',async({page:p,baseURL})=>{
  const origin=await androidOrigin(p,baseURL)
  await p.addInitScript(()=>{
    let cancel=true
    const port={
      onmessage:null as null|((message:{data:string})=>void),
      postMessage(data:string){
        if(data==='abort') return
        const refused=cancel && data.startsWith('begin:')
        if(refused) cancel=false
        queueMicrotask(()=>port.onmessage?.({data:refused?'cancel':'ok'}))
      },
    }
    Object.assign(window,{OpenStudioFiles:port})
  })
  await importTracks(p,1,0,origin+'/')
  await settings(p)
  await queue(p)
  await click(p,'Render job')
  await click(p,'Save result')
  await expect(p.getByText('Save cancelled. Your file is still in the queue.')).toBeVisible()
  await expect(p.getByText(/^Verifying /)).toHaveCount(0)
  await click(p,'Save result')
  await expect(p.getByText(/^Save requested/)).toBeVisible()
})

test('the queue rechecks space before rendering, preserves the source and saves even on a full device',async({page:p})=>{
  await importTracks(p)
  await settings(p)
  await queue(p)
  await p.evaluate(()=>{
    const storage=navigator.storage
    Object.defineProperty(navigator,'storage',{value:storage})
    Object.defineProperty(storage,'estimate',{value:async()=>({quota:document.body.dataset.room?2**30:0,usage:0})})
  })
  await click(p,'Render job')
  await expect(p.getByRole('alert')).toContainText('Free storage before resuming')
  await expect(button(p,'Render job')).toBeEnabled()
  await expect(button(p,'Save result')).toHaveCount(0)
  await p.evaluate(()=>{document.body.dataset.room='yes'})
  await click(p,'Run queue')
  await expect(button(p,'Save result')).toBeEnabled()
  await p.evaluate(()=>{delete document.body.dataset.room})
  const bytes=await save(p,'Save result')
  expect(bytes.readInt16LE(44)/32768).toBeCloseTo(.125,4)
})

test('pausing a held resume check never starts a late worker',async({page:p})=>{
  await importTracks(p)
  await settings(p)
  await queue(p)
  await p.evaluate(()=>{
    const storage=navigator.storage
    Object.defineProperty(navigator,'storage',{value:storage})
    const estimate=storage.estimate.bind(storage)
    Object.defineProperty(storage,'estimate',{configurable:true,value:()=>{
      Object.defineProperty(storage,'estimate',{value:estimate})
      return new Promise(resolve=>{
        document.body.dataset.waiting='yes'
        window.addEventListener('ready',()=>resolve({quota:2**30,usage:0}),{once:true})
      })
    }})
    const Original=Worker
    window.Worker=class extends Original{
      constructor(script:URL|string,options?:WorkerOptions){
        super(script,options)
        if(String(script).includes('queue.worker'))
          document.body.dataset.renders=String(Number(document.body.dataset.renders??0)+1)
      }
    }
  })
  await click(p,'Render job')
  await expect(p.locator('body')).toHaveAttribute('data-waiting','yes')
  await click(p,'Pause')
  await expect(p.getByText(/Paused. Resume starts/)).toBeVisible()
  await p.evaluate(()=>window.dispatchEvent(new Event('ready')))
  await click(p,'Render job')
  await expect(button(p,'Save result')).toBeEnabled()
  await expect(p.locator('body')).toHaveAttribute('data-renders','1')
})
