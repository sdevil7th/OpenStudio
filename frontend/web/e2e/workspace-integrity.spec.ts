import {test,expect,type Page} from '@playwright/test'
import {readFile} from 'node:fs/promises'
import {unpack} from '../archive'

const button=(page:Page,name:string)=>page.getByRole('button',{name,exact:true})
async function rename(page:Page,name:string){
  await button(page,'Session options').click()
  await page.getByLabel('Session name').fill(name)
  await button(page,'Rename').click()
  await expect(button(page,'Session options')).toContainText(name)
}
async function library(page:Page){
  await button(page,'Session options').click()
  await button(page,'Project library & backup').click()
}
test('a project without audio can be saved, cancelled, recovered and swapped after reload',async({page})=>{
  await page.goto('/')
  await rename(page,'First draft')
  await library(page)
  await button(page,'Save a version').click()
  await expect(button(page,'Trash First draft')).toBeEnabled()
  await button(page,'Close').click()
  page.once('dialog',d=>d.dismiss())
  await button(page,'Create project').click()
  await expect(button(page,'Session options')).toContainText('First draft')
  page.on('dialog',d=>d.accept())
  await button(page,'Create project').click()
  await expect(button(page,'Session options')).toContainText('Untitled session')
  await button(page,'Undo').click()
  await expect(button(page,'Session options')).toContainText('First draft')
  await button(page,'Redo').click()
  await expect(button(page,'Session options')).toContainText('Untitled session')
  await rename(page,'Second draft')
  for(const title of ['First draft','Second draft']){
    await page.reload()
    await button(page,'Session options').click()
    await button(page,'Restore previous workspace').click()
    await expect(button(page,'Session options')).toContainText(title)
    await button(page,'Undo').click()
    await expect(button(page,'Session options')).not.toContainText(title)
    await button(page,'Redo').click()
    await expect(button(page,'Session options')).toContainText(title)
  }
})

test('a refused switch keeps both the old head and its automatic backup connection',async({page})=>{
  await page.goto('/')
  await rename(page,'Still connected')
  await page.evaluate(async()=>{
    const db=await new Promise<IDBDatabase>(resolve=>{
      const request=indexedDB.open('openstudio-workspace')
      request.onsuccess=()=>resolve(request.result)
    })
    const tx=db.transaction('info','readwrite')
    const store=tx.objectStore('info')
    const read=store.get('head')
    read.onsuccess=()=>store.put({project:read.result.doc.id,latest:read.result.revision,
      directory:'qa-folder',copies:[],audit:[]},'folder')
    await new Promise<void>((resolve,reject)=>{tx.oncomplete=()=>resolve();tx.onabort=()=>reject(tx.error)})
    db.close()
  })
  await page.reload()
  await expect(button(page,'Session options')).toContainText('Still connected')
  await page.evaluate(()=>{
    const put=IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put=function(value,key){
      const req=put.call(this,value,key)
      if(this.name==='info' && key==='head'){
        IDBObjectStore.prototype.put=put
        this.transaction.abort()
      }
      return req
    }
  })
  page.on('dialog',d=>d.accept())
  await button(page,'Create project').click()
  await expect(page.getByRole('alert')).toContainText(/interrupted|abort/i)
  await expect(button(page,'Session options')).toContainText('Still connected')
  await page.reload()
  await expect(button(page,'Session options')).toContainText('Still connected')
  await library(page)
  await expect(button(page,'Disconnect folder')).toBeEnabled()
})

test('orphan audio survives multiple starts and cannot be adopted by a later take',async({page})=>{
  await page.goto('/')
  await rename(page,'No audio yet')
  await page.evaluate(async()=>{
    const db=await new Promise<IDBDatabase>(resolve=>{
      const request=indexedDB.open('openstudio-workspace')
      request.onsuccess=()=>resolve(request.result)
    })
    const tx=db.transaction('chunks','readwrite')
    tx.objectStore('chunks').add(new Float32Array(1000).fill(.125),0)
    await new Promise<void>((resolve,reject)=>{tx.oncomplete=()=>resolve();tx.onabort=()=>reject(tx.error)})
    db.close()
  })
  for(let i=0;i<2;i++){
    await page.reload()
    await expect(page.getByRole('alert')).toContainText('missing its take information')
    await expect(button(page,'Record take')).toBeDisabled()
    await expect(button(page,'Create project')).toBeDisabled()
    await expect(page.locator('.audio-clip')).toHaveCount(0)
  }
  const save=page.waitForEvent('download')
  await button(page,'Earlier project ZIP').click()
  const bytes=await readFile(await (await save).path())
  const copy=await unpack(new Blob([Uint8Array.from(bytes)]))
  expect(copy.doc.name).toBe('No audio yet')
  expect(copy.doc.tracks).toEqual([])
})

test('compare, restore as an independent copy, cancel, switch and undo across sizes',async({page},info)=>{
  await page.setViewportSize({width:320,height:650})
  await page.goto('/')
  await rename(page,'First draft')
  await library(page)
  await page.getByText('Version note (optional)').click()
  await page.getByLabel('Note for this save').fill('Drums before the bridge')
  await button(page,'Save a version').click()
  await expect(page.getByRole('status').filter({hasText:'Saved version · First draft'})).toBeVisible()
  await button(page,'Close').click()
  await rename(page,'Second draft')
  await library(page)
  await page.getByLabel('Search versions').fill('bridge')
  await page.getByRole('button',{name:/^Compare First draft/}).click()
  await expect(page.getByText('Project name',{exact:true})).toBeVisible()
  const rect=()=>page.getByRole('dialog').evaluate(el=>el.scrollWidth-el.clientWidth)
  for(const [width,height] of [[320,650],[740,360],[768,1024],[1200,800]]){
    await page.setViewportSize({width,height})
    await expect.poll(rect).toBeLessThanOrEqual(1)
    if(info.project.name==='chromium') await page.screenshot({path:info.outputPath('compare-'+width+'.png')})
  }
  await button(page,'Restore as copy').click()
  await page.getByLabel('Copy name').fill('Same title')
  await button(page,'Cancel').click()
  await button(page,'Restore as copy').click()
  await page.getByLabel('Copy name').fill('First draft')
  await button(page,'Save independent copy').click()
  await expect(page.getByText(/Saved independent copy · First draft/)).toBeVisible()
  await expect(page.getByRole('button',{name:/^Compare First draft/})).toHaveCount(2)
  await page.reload()
  await expect(button(page,'Session options')).toContainText('Second draft')
  await library(page)
  await page.getByRole('button',{name:/^Compare First draft/}).first().click()
  await expect(page.getByText(/Copied from version/)).toBeVisible()
  page.on('dialog',d=>d.accept())
  await button(page,'Open saved version').click()
  await expect(button(page,'Session options')).toContainText('First draft')
  await button(page,'Undo').click()
  await expect(button(page,'Session options')).toContainText('Second draft')
  const {projects,head,grant}=await page.evaluate(async()=>{
    const db=await new Promise<IDBDatabase>(resolve=>{
      const request=indexedDB.open('openstudio-workspace')
      request.onsuccess=()=>resolve(request.result)
    })
    const read=(key:string)=>new Promise<any>(resolve=>{
      const r=db.transaction('info').objectStore('info').get(key)
      r.onsuccess=()=>resolve(r.result)
    })
    const projects=(await read('versions')).map((x:{project:string})=>x.project)
    const head=(await read('head')).doc.id
    const grant=await read('folder')
    db.close()
    return {projects,head,grant}
  })
  expect(projects[0]).not.toEqual(projects[1])
  expect(head).toEqual(projects[1])
  expect(grant).toBeUndefined()
})

test('a duplicate expired row cannot erase the good version on startup or next save',async({page})=>{
  await page.goto('/')
  await rename(page,'Unique')
  await library(page)
  await button(page,'Save a version').click()
  await expect(button(page,'Trash Unique')).toBeEnabled()
  const check=(inject:boolean)=>page.evaluate(async inject=>{
    const db=await new Promise<IDBDatabase>(resolve=>{
      const request=indexedDB.open('openstudio-workspace')
      request.onsuccess=()=>resolve(request.result)
    })
    const tx=db.transaction('info','readwrite')
    const info=tx.objectStore('info')
    let result:[number,string]|undefined
    const read=info.get('versions')
    read.onsuccess=()=>{
      const v=read.result[0]
      if(!v) return
      if(inject) info.put([v,{...v,saved:1,trashed:2}],'versions')
      const data=info.get('version/'+v.id)
      data.onsuccess=()=>{result=[read.result.length,data.result?.doc.name]}
    }
    await new Promise<void>((resolve,reject)=>{tx.oncomplete=()=>resolve();tx.onabort=()=>reject(tx.error)})
    db.close()
    return result
  },inject)
  expect(await check(true)).toEqual([1,'Unique'])
  await page.reload()
  await library(page)
  await expect(page.getByRole('alert')).toContainText('version list is damaged')
  await button(page,'Save a version').click()
  await expect(page.getByRole('alert')).toContainText('version list is damaged')
  expect(await check(false)).toEqual([2,'Unique'])
  await expect(button(page,'Export private copy')).toBeEnabled()
})
