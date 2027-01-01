import { test, expect, type Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { unpack } from '../archive'
import { addTake, blank } from '../session'

const button=(p:Page,name:string)=>p.getByRole('button',{name,exact:true})
async function seed(page:Page,previous=true) {
  await page.goto('/')
  await expect(button(page,'Session options')).toBeVisible()
  const doc=addTake(blank(),'a','Synthetic',0,1024)
  await page.evaluate(async({doc,previous})=>{
    const db=await new Promise<IDBDatabase>((resolve,reject)=>{
      const open=indexedDB.open('openstudio-workspace')
      open.onsuccess=()=>resolve(open.result)
      open.onerror=()=>reject(open.error)
    })
    const tx=db.transaction(['info','chunks','audio'],'readwrite')
    const info=tx.objectStore('info')
    info.put({revision:3,doc:{...doc,name:'Damaged current',master:-3}},'head')
    info.put({name:'Private recording',channels:1},'draft')
    info.put({project:doc.id,directory:'not-a-provider',copies:[]},'folder')
    tx.objectStore('chunks').put(new Float32Array([.125,-.125]),0)
    tx.objectStore('audio').put([new Float32Array([.75])],'a')
    const snapshot={doc:{...doc,name:'Saved project'},media:new Map([['a',[new Float32Array(1024).fill(.25)]]])}
    const row={saved:Date.now(),id:crypto.randomUUID(),name:'Stale title',size:1}
    const trash={...row,id:crypto.randomUUID(),trashed:1}
    const broken={...row,id:crypto.randomUUID()}
    info.put([row,trash,broken],'versions')
    info.put(snapshot,'version/'+row.id)
    info.put({...snapshot,doc:{...doc,name:'Expired secret'}},'version/'+trash.id)
    info.put({...snapshot,media:new Map()},'version/'+broken.id)
    if(previous) info.put({doc:{...doc,tracks:[],name:'Earlier draft'},media:new Map()},'previous')
    else info.put({...snapshot,media:new Map()},'previous')
    await new Promise<void>((resolve,reject)=>{tx.oncomplete=()=>resolve();tx.onabort=()=>reject(tx.error)})
    db.close()
  },{doc,previous})
}

async function retained(page:Page) {
  return page.evaluate(async()=>{
    const db=await new Promise<IDBDatabase>((resolve,reject)=>{
      const open=indexedDB.open('openstudio-workspace')
      open.onsuccess=()=>resolve(open.result)
      open.onerror=()=>reject(open.error)
    })
    const tx=db.transaction(['info','chunks','audio'])
    const values=await Promise.all(['info','chunks','audio'].flatMap(name=>{
      const store=tx.objectStore(name)
      return [store.getAllKeys(),store.getAll()].map(req=>new Promise(resolve=>{
        req.onsuccess=()=>resolve(req.result)
      }))
    }))
    db.close()
    return JSON.stringify(values,(_,v)=>v instanceof Map?[...v]:v)
  })
}

test('damaged head opens a private, locked rescue surface and exports verified independent ZIPs',async({page})=>{
  await page.setViewportSize({width:320,height:620})
  await seed(page)
  const before=await retained(page)
  await page.reload()
  await expect(button(page,'Check local copies')).toBeVisible()
  await expect(page.getByText(/Damaged current|Stale title|Earlier draft|Saved project|Expired secret/)).toHaveCount(0)
  const other=await page.context().newPage()
  try {
    await other.goto('/')
    await expect(other.getByRole('alert')).toContainText('already editing')
    await expect(button(other,'Check local copies')).toHaveCount(0)
  } finally { await other.close() }
  await button(page,'Check local copies').click()
  await expect(page.getByRole('status')).toContainText('Some versions could not be read')
  await expect(page.getByRole('article')).toHaveCount(2)
  await expect(page.getByText(/Stale title|Expired secret/)).toHaveCount(0)
  for(const name of ['Earlier draft','Saved project']) {
    const card=page.getByRole('article').filter({hasText:name})
    await card.getByRole('button',{name:'Prepare recovery ZIP'}).click()
    await expect(page.getByRole('status')).toContainText('Verified')
    const download=page.waitForEvent('download')
    await button(page,'Save recovery ZIP').click()
    const saved=await download
    expect(saved.suggestedFilename()).toMatch(/^OpenStudio-recovery-\d+\.zip$/)
    const copy=await unpack(new Blob([Uint8Array.from(await readFile(await saved.path()))]))
    expect(copy.doc.name).toBe(name)
    if(name==='Earlier draft') expect(copy.doc.tracks).toEqual([])
    else expect(copy.media.get('a')).toEqual([new Float32Array(1024).fill(.25)])
  }
  expect(await retained(page)).toBe(before)
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
  await button(page,'Reload Studio').click()
  await expect(button(page,'Check local copies')).toBeVisible()
  expect(await retained(page)).toBe(before)
})

test('a broken previous snapshot does not mask other copies and a retired version cannot be downloaded',async({page})=>{
  await seed(page,false)
  await page.reload()
  await button(page,'Check local copies').click()
  await expect(page.getByRole('status')).toContainText('Some versions could not be read')
  await expect(page.getByRole('article')).toHaveCount(1)
  await page.evaluate(async()=>{
    const db=await new Promise<IDBDatabase>(resolve=>{
      const open=indexedDB.open('openstudio-workspace')
      open.onsuccess=()=>resolve(open.result)
    })
    const tx=db.transaction('info','readwrite')
    tx.objectStore('info').put([],'versions')
    await new Promise<void>(resolve=>{tx.oncomplete=()=>resolve()})
    db.close()
  })
  await button(page,'Prepare recovery ZIP').click()
  await expect(page.getByRole('status')).toContainText('Could not verify this copy')
  await expect(button(page,'Save recovery ZIP')).toHaveCount(0)
  await button(page,'Check local copies').click()
  await expect(page.getByText(/No readable earlier workspace/)).toBeVisible()
})

async function saveRecording(page:Page,summary:string) {
  await button(page,'Recover recording').click()
  const panel=page.getByRole('dialog',{name:'Recover recording'})
  await panel.getByRole('button',{name:'Check saved recording'}).click()
  await expect(panel).toContainText(summary)
  await expect(panel.getByRole('status')).toContainText('Verified')
  expect(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true)
  const download=page.waitForEvent('download')
  await panel.getByRole('button',{name:'Save recording ZIP'}).click()
  const saved=await download
  expect(saved.suggestedFilename()).toMatch(/^OpenStudio-recording-\d+\.zip$/)
  await panel.getByRole('button',{name:'Close'}).click()
  return unpack(new Blob([Uint8Array.from(await readFile(await saved.path()))]))
}

test('unreadable workspace can rescue only the recording, without publishing draft or private details',async({page})=>{
  await page.setViewportSize({width:320,height:620})
  await seed(page)
  const before=await retained(page)
  await page.reload()
  const copy=await saveRecording(page,'1 of 1 stored blocks recovered.')
  expect(copy.doc.name).toBe('Recovered recording')
  expect(copy.doc.tracks).toHaveLength(1)
  expect(JSON.stringify(copy.doc)).not.toMatch(/Private recording|Damaged current|Earlier draft/)
  expect([...copy.media.values()]).toEqual([[new Float32Array([.125,-.125])]])
  await expect(button(page,'Check local copies')).toBeEnabled()
  expect(await retained(page)).toBe(before)
})

for(const orphan of [false,true]) test(orphan?'orphaned channels stop at a missing block':'fractional journal key at a page boundary prevents automatic sealing',async({page})=>{
  await page.setViewportSize({width:320,height:620})
  await page.goto('/')
  await expect(button(page,'Session options')).toBeVisible()
  await page.evaluate(async orphan=>{
    const db=await new Promise<IDBDatabase>(resolve=>{
      const open=indexedDB.open('openstudio-workspace')
      open.onsuccess=()=>resolve(open.result)
    })
    const tx=db.transaction(['info','chunks'],'readwrite')
    if(!orphan) tx.objectStore('info').put({name:'Do not assign',channels:2,start:300,asset:'original'},'draft')
    const chunks=tx.objectStore('chunks')
    for(let i=0;i<32;i++) chunks.put({left:new Float32Array(16).fill(i/32),right:new Float32Array(16).fill(-.5)},i)
    chunks.put({left:new Float32Array(16).fill(.98),right:new Float32Array(16).fill(.95)},orphan?33:31.5)
    if(!orphan) chunks.put({left:new Float32Array(16),right:new Float32Array(16)},32)
    await new Promise<void>((resolve,reject)=>{tx.oncomplete=()=>resolve();tx.onabort=()=>reject(tx.error)})
    db.close()
  },orphan)
  const before=await retained(page)
  await page.reload()
  await expect(button(page,'Record take')).toBeDisabled()
  await expect(page.locator('.audio-clip')).toHaveCount(0)
  await button(page,'Recover recording').click()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  const copy=await saveRecording(page,orphan?'32 of 33 stored blocks recovered.':'32 of 34 stored blocks recovered.')
  expect(copy.doc.tracks).toHaveLength(2)
  for(const [i,track] of copy.doc.tracks.entries()) {
    const clip=track.clips[0]
    expect(clip).toMatchObject({start:0,offset:0,length:512})
    expect(track.muted).toBe(i>0)
    expect(copy.media.get(clip.asset)).toEqual([Float32Array.from({length:512},(_,k)=>i?-.5:Math.floor(k/16)/32)])
  }
  expect(await retained(page)).toBe(before)
  await page.reload()
  await expect(button(page,'Recover recording')).toBeVisible()
  await expect(button(page,'Record take')).toBeDisabled()
  expect(await retained(page)).toBe(before)
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true)
})

test('failed journal seal leaves both the full recovery and a separate recording available in landscape',async({page})=>{
  await page.setViewportSize({width:620,height:320})
  await page.goto('/')
  await expect(button(page,'Session options')).toBeVisible()
  await page.evaluate(async()=>{
    const db=await new Promise<IDBDatabase>(resolve=>{
      const open=indexedDB.open('openstudio-workspace')
      open.onsuccess=()=>resolve(open.result)
    })
    const tx=db.transaction(['info','chunks'],'readwrite')
    tx.objectStore('info').put({name:'Local take',channels:1,start:321,asset:'recorded'},'draft')
    tx.objectStore('chunks').put(new Float32Array(4096).fill(-.2),0)
    await new Promise<void>((resolve,reject)=>{tx.oncomplete=()=>resolve();tx.onabort=()=>reject(tx.error)})
    db.close()
  })
  await page.addInitScript(()=>{
    const put=IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put=function(value,key) {
      const result=put.call(this,value,key)
      if(this.name==='info' && key==='head') this.transaction.abort()
      return result
    }
  })
  const before=await retained(page)
  await page.reload()
  await expect(button(page,'Save rescue ZIP')).toBeEnabled()
  const copy=await saveRecording(page,'1 of 1 stored blocks recovered.')
  expect(copy.doc.tracks[0].clips[0]).toMatchObject({start:0,length:4096})
  expect([...copy.media.values()]).toEqual([[new Float32Array(4096).fill(-.2)]])
  await expect(button(page,'Save rescue ZIP')).toBeEnabled()
  expect(await retained(page)).toBe(before)
})

test('unassigned clocked samples without a speed mode never offer a guessed recording',async({page})=>{
  await page.goto('/')
  await expect(button(page,'Session options')).toBeVisible()
  await page.evaluate(async()=>{
    const db=await new Promise<IDBDatabase>(resolve=>{
      const open=indexedDB.open('openstudio-workspace')
      open.onsuccess=()=>resolve(open.result)
    })
    const tx=db.transaction('chunks','readwrite')
    tx.objectStore('chunks').put({audio:[new Float32Array(128)],timing:new Uint16Array([128])},0)
    await new Promise<void>((resolve,reject)=>{tx.oncomplete=()=>resolve();tx.onabort=()=>reject(tx.error)})
    db.close()
  })
  const before=await retained(page)
  await page.reload()
  await button(page,'Recover recording').click()
  await button(page,'Check saved recording').click()
  await expect(page.getByRole('dialog')).toContainText('No recording copy could be verified')
  await expect(button(page,'Save recording ZIP')).toHaveCount(0)
  expect(await retained(page)).toBe(before)
})
