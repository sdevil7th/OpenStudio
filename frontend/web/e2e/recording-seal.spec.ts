import {expect,test,type Page} from '@playwright/test'
import {wav} from '../wav'
import {recordingIdentity} from '../recordingSeal'

for(const mutation of ['pins','append','gap','project'] as const)
  test('a concurrent '+mutation+' change cannot seal or erase a read-back eight-pin journal',async({page})=>{
    await page.goto('/')
    const record=page.getByRole('button',{name:'Record take',exact:true})
    await expect(record).toBeEnabled()
    const take={name:'Take',start:0,channels:8,asset:'a',secondAsset:'b',extraAssets:['c','d','e','f','g','h'],
      inputPins:[8,2,4,3,7,6,5,1],revision:0}
    await page.evaluate(async ({draft,identity})=>{
      const db=await new Promise<IDBDatabase>((resolve,reject)=>{
        const open=indexedDB.open('openstudio-workspace')
        open.onsuccess=()=>resolve(open.result)
        open.onerror=()=>reject(open.error)
      })
      const tx=db.transaction(['info','chunks'],'readwrite')
      tx.objectStore('info').add(draft,'draft')
      tx.objectStore('info').add(identity,'recording-assignment')
      tx.objectStore('info').add([2,16384],'recording-through')
      const [left,right,...extra]=draft.inputPins.map(pin=>new Float32Array(8192).fill(pin/16))
      for(let i=0;i<2;i++) tx.objectStore('chunks').add({left,right,extra},i)
      await new Promise<void>((resolve,reject)=>{tx.oncomplete=()=>resolve();tx.onabort=()=>reject(tx.error)})
      db.close()
    },{draft:take,identity:recordingIdentity(take)})

    // Queue a second writer while the last read is completing. Its changes
    // precede the editor's final transaction regardless of the browser's
    // IndexedDB task order. No permission prompt or real input is involved.
    await page.addInitScript(({draft,mutation})=>{
      if(sessionStorage.getItem('injected'))return
      const read=IDBObjectStore.prototype.getAll
      let injected=false
      IDBObjectStore.prototype.getAll=function(this:IDBObjectStore,...args:Parameters<typeof read>){
        const request=read.apply(this,args)
        if(!injected && this.name==='chunks' && this.transaction.db.name==='openstudio-workspace'){
          sessionStorage.setItem('injected',mutation)
          injected=true
          const db=this.transaction.db
          request.addEventListener('success',()=>{
            const tx=db.transaction(['info','chunks'],'readwrite')
            if(mutation==='pins') tx.objectStore('info').put({...draft,inputPins:draft.inputPins.slice().reverse()},'draft')
            else if(mutation==='project') tx.objectStore('info').put({...draft,project:'different',revision:1},'draft')
            else {
              if(mutation==='gap') tx.objectStore('chunks').delete(1)
              tx.objectStore('chunks').add(request.result[1],2)
            }
            tx.oncomplete=()=>{document.body.dataset.changed=mutation}
          },true)
        }
        return request
      }
    },{draft:take,mutation})
    await page.reload()
    await expect(page.locator('body')).toHaveAttribute('data-changed',mutation)
    await expect(page.getByRole('alert')).toContainText('Could not read the new take')
    await expect(record).toBeDisabled()
    await expect(page.locator('.audio-clip')).toHaveCount(0)
    // Reload once more without any mutation. The altered map or appended
    // blocks must never become a new source of truth merely by restarting.
    await page.reload()
    await expect(page.getByRole('alert')).toContainText('Could not read the new take')
    await expect(record).toBeDisabled()
    await expect(page.locator('.audio-clip')).toHaveCount(0)
    const stored=await page.evaluate(async()=>{
      const db=await new Promise<IDBDatabase>((resolve,reject)=>{
        const open=indexedDB.open('openstudio-workspace')
        open.onsuccess=()=>resolve(open.result)
        open.onerror=()=>reject(open.error)
      })
      const tx=db.transaction(['info','chunks','audio'])
      const read=<T>(request:IDBRequest<T>)=>new Promise<T>((resolve,reject)=>{
        request.onsuccess=()=>resolve(request.result)
        request.onerror=()=>reject(request.error)
      })
      const [draft,keys,assets,head]=await Promise.all([read(tx.objectStore('info').get('draft')),
        read(tx.objectStore('chunks').getAllKeys()),read(tx.objectStore('audio').count()),read(tx.objectStore('info').get('head'))])
      db.close()
      return {draft,keys,assets,head:!!head}
    })
    expect(stored).toEqual({
      draft:mutation==='pins'?{...take,inputPins:take.inputPins.slice().reverse()}:
        mutation==='project'?{...take,project:'different',revision:1}:take,
      keys:mutation==='gap'?[0,2]:mutation==='append'?[0,1,2]:[0,1],assets:0,head:false,
    })
  })

type JournalMutation='undefined'|'receipt'|'null'|'audio'|'replacement'|'inspect'
const journalState=(page:Page,action:JournalMutation)=>page.evaluate(async action=>{
  const db=await new Promise<IDBDatabase>((resolve,reject)=>{
    const open=indexedDB.open('openstudio-workspace')
    open.onsuccess=()=>resolve(open.result)
    open.onerror=()=>reject(open.error)
  })
  const tx=db.transaction(['info','chunks'],'readwrite')
  const info=tx.objectStore('info')
  if(action==='undefined') info.add(undefined,'draft')
  if(action==='receipt') info.add([0,0],'recording-through')
  if(action==='null') info.add(null,'draft')
  if(action==='audio') tx.objectStore('chunks').add(new Float32Array(40),0)
  if(action==='replacement') info.put(false,'draft')
  const draft=info.getAll('draft'),receipt=info.getAll('recording-through')
  const archived=info.getAll(IDBKeyRange.bound('empty-recording/','empty-recording/\uffff'))
  const count=tx.objectStore('chunks').count()
  await new Promise<void>((resolve,reject)=>{tx.oncomplete=()=>resolve();tx.onabort=()=>reject(tx.error)})
  db.close()
  const describe=(row:unknown[])=>row.length?String(row[0]):'absent'
  return {draft:describe(draft.result),receipt:describe(receipt.result),count:count.result,
    archived:archived.result.map(item=>item.records.map((r:{key:string;value:unknown})=>
      [r.key,Object.prototype.hasOwnProperty.call(r,'value')?String(r.value):'absent']))}
},action)

for(const bad of ['undefined','receipt'] as const)
  test('set aside only the reviewed empty recording metadata and resume durable edits · '+bad,async({page})=>{
    await page.setViewportSize({width:320,height:690})
    await page.goto('/')
    const button=(name:string)=>page.getByRole('button',{name,exact:true})
    const clips=page.locator('.audio-clip')
    await page.getByLabel('Import audio file').setInputFiles({name:'Test.wav',mimeType:'audio/wav',
      buffer:Buffer.from(wav([new Float32Array(48000).fill(.1)]))})
    await expect(clips).toHaveCount(1)
    await expect(button('Undo')).toBeEnabled()
    const before=await journalState(page,bad)
    await page.reload()
    await expect(page.getByRole('heading',{name:'Incomplete recording information'})).toBeVisible()
    await button('View saved project only').click()
    await expect(clips).toHaveCount(1)
    await expect(button('Record take')).toBeDisabled()
    expect(await journalState(page,'inspect')).toEqual(before)
    await page.reload()
    await button('Set aside empty take and reopen').click()
    await expect(clips).toHaveCount(1)
    await expect(button('Record take')).toBeEnabled()
    const bpm=page.getByLabel('Tempo in beats per minute',{exact:true})
    await bpm.fill('112.5')
    await bpm.press('Enter')
    await expect(button('Undo')).toBeEnabled()
    await page.reload()
    await expect(bpm).toHaveValue('112.5')
    await expect(clips).toHaveCount(1)
    const saved=bad==='receipt'?['recording-through','0,0']:['draft','undefined']
    expect(await journalState(page,'inspect')).toEqual({count:0,draft:'absent',receipt:'absent',archived:[[saved]]})
  })

for(const fault of ['audio','replacement'] as const)
  test('a late '+fault+' prevents setting aside empty recording metadata',async({page})=>{
    await page.goto('/')
    await expect(page.getByRole('button',{name:'Record take',exact:true})).toBeEnabled()
    await journalState(page,'null')
    await page.reload()
    const resume=page.getByRole('button',{name:'Set aside empty take and reopen'})
    await expect(resume).toBeEnabled()
    const before=await journalState(page,fault)
    await resume.click()
    await expect(page.getByRole('alert')).toContainText('recording journal is untouched')
    expect(await journalState(page,'inspect')).toEqual(before)
    if(fault==='audio'){
      await page.reload()
      await expect(page.getByRole('alert')).toContainText('missing its take information')
      await expect(resume).toHaveCount(0)
      expect(await journalState(page,'inspect')).toEqual(before)
    }
  })

test('unsupported recording metadata remains available for read-only rescue without offering a failed repair',async({page})=>{
  await page.goto('/')
  await expect(page.getByRole('button',{name:'Record take',exact:true})).toBeEnabled()
  await page.evaluate(async()=>{
    const db=await new Promise<IDBDatabase>((resolve,reject)=>{
      const open=indexedDB.open('openstudio-workspace')
      open.onsuccess=()=>resolve(open.result)
      open.onerror=()=>reject(open.error)
    })
    const tx=db.transaction('info','readwrite')
    tx.objectStore('info').put(new Uint8Array([7,8,9]),'draft')
    await new Promise<void>((resolve,reject)=>{tx.oncomplete=()=>resolve();tx.onabort=()=>reject(tx.error)})
    db.close()
  })
  await page.reload()
  await expect(page.getByRole('alert')).toContainText('cannot safely read')
  await expect(page.getByRole('button',{name:'Set aside empty take and reopen'})).toHaveCount(0)
  await page.getByRole('button',{name:'View saved project only'}).click()
  await expect(page.getByRole('button',{name:'Record take',exact:true})).toBeDisabled()
  expect(await journalState(page,'inspect')).toEqual({count:0,draft:'7,8,9',receipt:'absent',archived:[]})
})
