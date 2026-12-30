import {expect,test,type Page} from '@playwright/test'
import {readFile} from 'node:fs/promises'
import {RATE} from '../session'
import {wav} from '../wav'

const button=(page:Page,name:string)=>page.getByRole('button',{name,exact:true})
const clips=(page:Page)=>page.locator('.audio-clip')
const rows=(page:Page)=>page.locator('.track-row[data-wave-track]')
const dialog=(page:Page)=>page.getByRole('dialog',{name:'Glue selected audio',exact:true})
const selected=(page:Page)=>page.locator('.audio-clip[aria-pressed=true]')

async function edit(page:Page,name:string) {
  await button(page,'More edits').click()
  await button(page,name).click()
}

async function setup(page:Page,split=true) {
  await page.setViewportSize({width:320,height:690})
  await page.goto('/')
  for(let i=0;i<(split?1:2);i++){
    // Different values in each channel and on either side of the edit.
    const left=Float32Array.from({length:2*RATE},(_,k)=>((k+51*i)%257-128)/1024)
    const right=Float32Array.from(left,(_,k)=>k<RATE ? .0625 : -.03125)
    await page.getByLabel('Import audio file').setInputFiles({
      name:(split?'LongSource'.repeat(8):'Source '+(i+1))+'.wav',mimeType:'audio/wav',buffer:Buffer.from(wav([left,right])),
    })
    await expect(clips(page)).toHaveCount(i+1)
  }
  if(split){
    await page.locator('.ruler').click({position:{x:70,y:6}})
    await button(page,'Split at playhead').click()
    await expect(clips(page)).toHaveCount(2)
  }
  await edit(page,'Select all clips')
  await expect(selected(page)).toHaveCount(2)
}

async function mix(page:Page) {
  await button(page,'Export').click()
  const pending=page.waitForEvent('download')
  await button(page,'Stereo mix · WAV').click()
  const output=await readFile(await (await pending).path())
  if(await button(page,'Close').isVisible()) await button(page,'Close').click()
  return output
}

test('glue keeps the source row and exact split WAV through cancel, Undo, Redo and reopening',async({page})=>{
  await setup(page)
  const source=await rows(page).getAttribute('data-wave-track')
  const before=await mix(page)
  expect(before.length).toBe(44+2*RATE*4)
  expect(before.subarray(44).some(value=>value!==0)).toBe(true)
  await edit(page,'Glue selected audio')
  await expect(dialog(page)).toBeVisible()
  await button(page,'Prepare join').click()
  await expect(button(page,'Listen to join')).toBeEnabled()
  await expect(button(page,'Apply join')).toBeEnabled()
  expect(await dialog(page).evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1)
  await expect(clips(page)).toHaveCount(2)
  // Exercise the real preview source and clock with a silent output.
  await page.evaluate(()=>{
    const prototype=AudioBufferSourceNode.prototype
    const start=prototype.start
    prototype.start=function(this:AudioBufferSourceNode,...args:Parameters<typeof start>){
      prototype.start=start
      const silent=this.context.createGain()
      silent.gain.value=0
      this.disconnect()
      this.connect(silent).connect(this.context.destination)
      start.apply(this,args)
      document.body.dataset.previewFrames=String(this.buffer?.length)
    }
  })
  await button(page,'Listen to join').click()
  await expect(page.locator('body')).toHaveAttribute('data-preview-frames',String(2*RATE))
  await button(page,'Stop preview').click({timeout:1800})
  await expect(button(page,'Listen to join')).toBeEnabled()
  await button(page,'Cancel').click()
  await expect(selected(page)).toHaveCount(2)
  await page.keyboard.press('Control+Shift+p')
  await page.getByLabel('Find a command').fill('Glue selected audio')
  await page.getByLabel('Find a command').press('Enter')
  await expect(dialog(page)).toBeVisible()
  await button(page,'Prepare join').click()
  await button(page,'Apply join').click()
  await expect(clips(page)).toHaveCount(1)
  await expect(clips(page)).toHaveAttribute('aria-label',/^Glued audio at /)
  await expect(rows(page)).toHaveAttribute('data-wave-track',source!)
  expect((await mix(page)).equals(before)).toBe(true)
  await button(page,'Undo').click()
  await expect(selected(page)).toHaveCount(2)
  await button(page,'Redo').click()
  await expect(clips(page)).toHaveCount(1)
  await page.reload()
  await expect(clips(page)).toHaveAttribute('aria-label',/^Glued audio at /)
  expect((await mix(page)).equals(before)).toBe(true)
})

test('cross-row join needs consent, keeps both source channels and undoes together',async({page})=>{
  await setup(page,false)
  const ids=await rows(page).evaluateAll(list=>list.map(row=>row.getAttribute('data-wave-track')))
  await edit(page,'Glue selected audio')
  await button(page,'Prepare join').click()
  await expect(button(page,'Listen to join')).toBeEnabled()
  const consent=dialog(page).getByRole('checkbox',{name:'Move selected clips to a new dry mix track'})
  await expect(consent).not.toBeChecked()
  await expect(button(page,'Apply join')).toBeDisabled()
  await consent.check()
  await button(page,'Apply join').click()
  await expect(rows(page)).toHaveCount(3)
  await expect(clips(page)).toHaveCount(1)
  await expect(rows(page).last().locator('.audio-clip')).toHaveAttribute('aria-label',/^Glued dry mix at /)
  for(const [i,id] of ids.entries())await expect(rows(page).nth(i)).toHaveAttribute('data-wave-track',id!)
  await button(page,'Undo').click()
  await expect(rows(page)).toHaveCount(2)
  await expect(selected(page)).toHaveCount(2)
  for(const [i,id] of ids.entries()){
    await expect(rows(page).nth(i)).toHaveAttribute('data-wave-track',id!)
    await expect(rows(page).nth(i).locator('.audio-clip')).toHaveCount(1)
  }
})

for(const [action,flag,message] of [
  ['Group selected clips','data-grouped',/Ungroup the selected clips/],
  ['Lock selected clips','data-locked',/Unlock the selected clips/],
] as const)test(action+' prevents rendering or replacing protected clips',async({page})=>{
  await setup(page)
  await edit(page,action)
  await expect(page.locator('.audio-clip[aria-pressed=true]['+flag+'=true]')).toHaveCount(2)
  await edit(page,'Glue selected audio')
  await expect(dialog(page)).toContainText(message)
  await expect(button(page,'Prepare join')).toHaveCount(0)
  await expect(button(page,'Apply join')).toHaveCount(0)
  await expect(clips(page)).toHaveCount(2)
})

test('cancel a pending render, stop its worker and retry without changing the source selection',async({page})=>{
  await setup(page)
  await edit(page,'Glue selected audio')
  // Hold the first print only. The retry uses the real renderer.
  await page.evaluate(()=>{
    const post=Worker.prototype.postMessage
    Worker.prototype.postMessage=function(this:Worker,data:unknown,...args:unknown[]){
      if((data as {plan?:{unclipped?:boolean}})?.plan?.unclipped===true){
        Worker.prototype.postMessage=post
        const stop=this.terminate.bind(this)
        this.terminate=()=>{stop();document.body.dataset.glueWorker='stopped'}
        document.body.dataset.glueWorker='waiting'
        return
      }
      Reflect.apply(post,this,[data,...args])
    }
  })
  await button(page,'Prepare join').click()
  await expect(page.locator('body')).toHaveAttribute('data-glue-worker','waiting')
  await button(page,'Cancel render').click()
  await expect(page.locator('body')).toHaveAttribute('data-glue-worker','stopped')
  await expect(selected(page)).toHaveCount(2)
  await button(page,'Prepare join').click()
  await expect(button(page,'Apply join')).toBeEnabled()
  await button(page,'Cancel').click()
  await expect(selected(page)).toHaveCount(2)
})
