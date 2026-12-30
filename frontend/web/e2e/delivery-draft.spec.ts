import {expect,test,type Page} from '@playwright/test'
import {wav} from '../wav'

const button=(page:Page,name:string)=>page.getByRole('button',{name,exact:true})
const selected=(page:Page)=>page.getByRole('combobox',{name:'Saved cues'})
const open=(page:Page)=>button(page,'Word timing & pronunciation').click()
const read=(page:Page)=>page.evaluate(()=>Object.entries(localStorage).filter(([key])=>key.startsWith('openstudio.delivery.v1.')))
async function lyrics(page:Page){
  await button(page,'Session options').click()
  await button(page,'Lyrics & captions').click()
}
async function prepare(page:Page){
  await page.setViewportSize({width:320,height:660})
  await page.goto('/')
  await page.getByLabel('Import audio file').setInputFiles({name:'Actor.wav',mimeType:'audio/wav',buffer:Buffer.from(wav([new Float32Array(96000)]))})
  await expect(page.locator('.audio-clip')).toHaveCount(1)
  await lyrics(page)
  await page.getByLabel('Import dialogue CSV').setInputFiles({name:'lines.csv',mimeType:'text/csv',
    buffer:Buffer.from('speaker,start,end,source,language\nReader,0,1.5,Ada Ada,en\nGuest,1,2,Bonjour,fr')})
  await selected(page).selectOption({index:1})
  await page.getByLabel('Overlapping audio').selectOption({index:1})
  await button(page,'Approve take').click()
  await expect(button(page,'Export approved dialogue CSV')).toBeEnabled()
  await selected(page).selectOption({index:1})
  await open(page)
  await expect(page.getByText(/Other cues overlap/)).toBeVisible()
  await expect(page.getByText('Marked 0 / 2 · Manual draft')).toBeVisible()
  expect(await read(page)).toHaveLength(0)
  await page.getByLabel('Word start (s)').fill('0')
  await button(page,'Save word on device').click()
  await expect(page.getByText('Marked 1 / 2 · Manual draft')).toBeVisible()
}

test('review manual words on a phone, spell the repeated name, undo, reopen and forget',async({page})=>{
  await prepare(page)
  await page.getByLabel('Word to mark').selectOption('1')
  await page.getByLabel('Word start (s)').fill('0')
  await button(page,'Save word on device').click()
  await expect(page.getByText(/neighbouring words/)).toBeVisible()
  await page.getByLabel('Word start (s)').fill('0.5')
  await page.getByLabel('Pronunciation spelling (optional)').fill('Ay-da')
  await page.getByLabel('Start a new phrase here').check()
  await button(page,'Save word on device').click()
  const second=page.getByText('Read as · Ay-da')
  await expect(second).toBeVisible()
  await expect(page.getByText(/Phrase 2 ·/)).toBeVisible()
  await expect(button(page,'Hear from this mark to the next')).toBeEnabled()
  expect(await page.getByRole('dialog').evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1)
  await button(page,'Undo word edit').click()
  await expect(second).toHaveCount(0)
  await button(page,'Redo word edit').click()
  await expect(second).toBeVisible()
  const saved=await read(page)
  expect(saved).toHaveLength(1)
  expect(saved[0][1]).not.toMatch(/Ada|Reader|Actor|Guest/)
  await page.reload()
  await lyrics(page)
  await selected(page).selectOption({index:1})
  await open(page)
  await expect(second).toBeVisible()
  await expect(button(page,'Undo word edit')).toBeDisabled()
  await expect(page.getByText('Approved · Actor',{exact:true})).toBeVisible()
  await page.getByText('Local word drafts',{exact:true}).click()
  page.once('dialog',d=>d.accept())
  await button(page,'Forget all local word drafts').click()
  await expect(second).toHaveCount(0)
  expect(await read(page)).toEqual([])
  await expect(page.getByText('Approved · Actor',{exact:true})).toBeVisible()
})

test('only the unreadable draft actually reviewed can be forgotten',async({page})=>{
  await prepare(page)
  const [[key,raw]]=await read(page)
  await selected(page).selectOption({index:0})
  await page.evaluate(key=>localStorage.setItem(key,'{'),key)
  await selected(page).selectOption({index:1})
  await open(page)
  await expect(page.getByText(/Unreadable word draft/)).toBeVisible()
  await page.evaluate(([key,raw])=>localStorage.setItem(key,raw),[key,raw])
  page.once('dialog',d=>d.accept())
  await button(page,'Forget this word draft').click()
  await expect(page.getByText(/Could not remove this draft/)).toBeVisible()
  expect(await read(page)).toEqual([[key,raw]])
  await open(page)
  await expect(page.getByText('Marked 1 / 2 · Manual draft')).toBeVisible()
  page.once('dialog',d=>d.accept())
  await button(page,'Forget this word draft').click()
  await expect(button(page,'Word timing & pronunciation')).toBeVisible()
  expect(await read(page)).toEqual([])
})

test('cancel a cue backing render, compare on one clock and retire playback on selection change',async({page})=>{
  await page.setViewportSize({width:320,height:680})
  await page.goto('/')
  for(const [n,name] of ['Speaker','Music'].entries()){
    await page.getByLabel('Import audio file').setInputFiles({name:name+'.wav',mimeType:'audio/wav',
      buffer:Buffer.from(wav([new Float32Array(48000).fill(n?.125:.25)]))})
    await expect(page.locator('.audio-clip')).toHaveCount(n+1)
  }
  await lyrics(page)
  await page.getByLabel('Cue text').fill('Cue in context')
  await page.getByLabel('End (s)',{exact:true}).fill('12')
  await button(page,'Save cue').click()
  await selected(page).selectOption({index:1})
  const take=page.getByLabel('Overlapping audio')
  await take.selectOption({index:1})
  await button(page,'Approve take').click()
  await expect(page.getByLabel('Cue text')).toHaveValue('')
  await selected(page).selectOption({index:1})
  // Hold the first worker and retry the real one. Keep every preview
  // voice on the audio clock but force a silent output for this test.
  await page.evaluate(()=>{
    const send=Worker.prototype.postMessage
    Worker.prototype.postMessage=function(this:Worker,data:unknown,...rest:unknown[]){
      if((data as {cueId?:string})?.cueId){
        Worker.prototype.postMessage=send
        const terminate=this.terminate.bind(this)
        this.terminate=()=>{terminate();document.body.dataset.bedWorker='stopped'}
        document.body.dataset.bedWorker='waiting'
        return
      }
      Reflect.apply(send,this,[data,...rest])
    }
    const prototype=AudioBufferSourceNode.prototype
    const start=prototype.start
    const times:number[]=[]
    prototype.start=function(this:AudioBufferSourceNode,...args:Parameters<typeof start>){
      const silent=this.context.createGain()
      silent.gain.value=0
      this.disconnect()
      this.connect(silent).connect(this.context.destination)
      start.apply(this,args)
      if(this.buffer?.length===12*48000){
        times.push(args[0]??0)
        document.body.dataset.bedVoices=String(times.length)+'/'+new Set(times).size
      }
    }
  })
  const withVoice=button(page,'Voice with backing'),bed=button(page,'Backing only')
  await withVoice.click()
  await expect(page.locator('body')).toHaveAttribute('data-bed-worker','waiting')
  await button(page,'Stop backing preview').click()
  await expect(page.locator('body')).toHaveAttribute('data-bed-worker','stopped')
  await withVoice.click()
  await expect(withVoice).toHaveAttribute('aria-pressed','true')
  await expect(page.locator('body')).toHaveAttribute('data-bed-voices','2/1')
  await bed.click()
  await expect(bed).toHaveAttribute('aria-pressed','true')
  await withVoice.click()
  await expect(bed).toHaveAttribute('aria-pressed','false')
  await expect(page.locator('body')).toHaveAttribute('data-bed-voices','2/1')
  expect(await page.getByRole('dialog').evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1)
  await take.selectOption({index:2})
  await expect(button(page,'Stop backing preview')).toHaveCount(0)
  await expect(page.getByText('Approved · Speaker',{exact:true})).toBeVisible()
})
