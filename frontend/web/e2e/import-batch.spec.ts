import {expect,test,type Page} from '@playwright/test'
import {wav} from '../wav'
const sample=(name:string,n:number)=>({name:name+'.wav',mimeType:'audio/wav',buffer:Buffer.from(wav([new Float32Array(n).fill(.03)]))})

test('review a mixed batch, cancel, reorder, exclude, then commit only selected sources in one action',async({page},info)=>{
  await page.setViewportSize({width:320,height:640})
  await page.goto('/')
  const input=page.getByLabel('Import audio file')
  const files=[sample('Voice',24000),sample('Voice',48000),sample('Bass',36000),
    {name:'Broken.wav',mimeType:'audio/wav',buffer:Buffer.from([1,2,3])}]
  const trackCount=(n:number)=>expect(page.locator('.audio-clip')).toHaveCount(n)
  const button=(name:string)=>page.getByRole('button',{name,exact:true})
  await input.setInputFiles(files)
  const dialog=page.getByRole('dialog',{name:'Review audio import'})
  await expect(dialog).toBeVisible()
  await expect(dialog.getByText('Repeated name',{exact:true})).toHaveCount(2)
  await expect(dialog).toContainText('3 included · 0 excluded · 1 skipped')
  await trackCount(0)
  expect(await dialog.evaluate(d=>d.scrollWidth-d.clientWidth)).toBeLessThanOrEqual(1)
  if(info.project.name==='chromium') await page.screenshot({path:info.outputPath('batch-320.png')})
  await dialog.getByRole('button',{name:'Cancel',exact:true}).click()
  await expect(dialog).toHaveCount(0)
  await trackCount(0)
  await input.setInputFiles(files)
  await button('Move up Bass.wav · 3').click()
  await button('Move up Bass.wav · 2').click()
  await page.getByLabel('Include Voice.wav · 2').uncheck()
  await page.getByLabel('Place one after another').check()
  await page.getByRole('combobox',{name:'Start at'}).selectOption('start')
  await expect(dialog).toContainText('2 included · 1 excluded · 1 skipped')
  await button('Import selected tracks').click()
  await trackCount(2)
  await button('Undo').click()
  await trackCount(0)
  await button('Redo').click()
  await trackCount(2)
  await page.reload()
  await trackCount(2)
  const result=await savedSong(page)
  expect(result).toEqual({tracks:[['Bass',0,36000],['Voice',36000,48000]],sources:2})
})

test('a single oversized WAV explains limited local storage and leaves the saved song usable',async({page})=>{
  test.setTimeout(60000)
  await page.addInitScript(()=>{
    const put=IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put=function(value,key){
      if(key==='blob-capability') throw new DOMException('Unavailable','DataCloneError')
      return put.call(this,value,key)
    }
  })
  await page.setViewportSize({width:320,height:670})
  await page.goto('/')
  const input=page.getByLabel('Import audio file')
  const clips=page.locator('.audio-clip')
  await input.setInputFiles(sample('Keep',48000))
  await expect(clips).toHaveCount(1)
  await expect(page.getByRole('button',{name:'Export',exact:true})).toBeEnabled()
  // One 350s mono source needs 67,200,000 decoded bytes. Reuse one second of
  // silent PCM to avoid transferring a large buffer to the browser harness.
  const header=new DataView(wav([new Float32Array(0)]))
  const bytes=350*48000*2
  header.setUint32(4,36+bytes,true)
  header.setUint32(40,bytes,true)
  await input.evaluate((field:HTMLInputElement,bytes)=>{
    const block=new Blob([new Uint8Array(48000*2)])
    const data=new DataTransfer()
    data.items.add(new File([new Uint8Array(bytes),...Array(350).fill(block)],
      'Long.wav',{type:'audio/wav'}))
    field.files=data.files
    field.dispatchEvent(new Event('change',{bubbles:true}))
  },Array.from(new Uint8Array(header.buffer)))
  const alert=page.getByRole('alert').filter({hasText:'64 MiB'})
  await expect(alert).toContainText('shorter clip',{timeout:30000})
  await expect(alert).not.toContainText('batch')
  for(const size of [{width:320,height:670},{width:667,height:320}]){
    await page.setViewportSize(size)
    await expect(alert.getByRole('button',{name:'Dismiss'})).toBeInViewport({ratio:.95})
    expect(await alert.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true)
  }
  await alert.getByRole('button',{name:'Dismiss'}).click()
  await expect(clips).toHaveCount(1)
  await page.reload()
  await expect(clips).toHaveCount(1)
  await expect(page.getByRole('button',{name:'Export',exact:true})).toBeEnabled()
  expect(await savedSong(page)).toEqual({tracks:[['Keep',0,48000]],sources:1})
})

async function savedSong(page:Page) {
  return page.evaluate(async()=>{
    const db=await new Promise<IDBDatabase>(resolve=>{
      const r=indexedDB.open('openstudio-workspace')
      r.onsuccess=()=>resolve(r.result)
    })
    const head=db.transaction('info').objectStore('info').get('head')
    const tracks=await new Promise(resolve=>{
      head.onsuccess=()=>resolve(head.result.doc.tracks.map((t:{name:string;clips:{start:number;length:number}[]})=>
        [t.name,t.clips[0].start,t.clips[0].length]))
    })
    const count=db.transaction('audio').objectStore('audio').count()
    const sources=await new Promise(resolve=>{count.onsuccess=()=>resolve(count.result)})
    db.close()
    return {tracks,sources}
  })
}
