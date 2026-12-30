import {expect,test} from '@playwright/test'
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
  const result=await page.evaluate(async()=>{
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
  expect(result).toEqual({tracks:[['Bass',0,36000],['Voice',36000,48000]],sources:2})
})
