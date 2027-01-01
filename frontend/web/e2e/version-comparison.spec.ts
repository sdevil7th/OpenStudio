import {test,expect,type Page} from '@playwright/test'
import {wav} from '../wav'
import {RATE} from '../session'

const button=(page:Page,name:string)=>page.getByRole('button',{name,exact:true})
async function library(page:Page){
  await button(page,'Session options').click()
  await button(page,'Project library & backup').click()
}

test('saved and open versions have separate audio, aligned timing and a read-only comparison',async({page})=>{
  await page.setViewportSize({width:320,height:690})
  await page.goto('/')
  async function add(name:string,sample:number){
    const buffer=Buffer.from(wav([new Float32Array(RATE*(name==='Original'?6:9)).fill(sample)]))
    await page.getByLabel('Import audio file').setInputFiles({name:name+'.wav',mimeType:'audio/wav',buffer})
    await expect(page.getByRole('button',{name:new RegExp('^'+name+' at ')})).toBeEnabled()
  }
  await add('Original',.125)
  await library(page)
  await button(page,'Save a version').click()
  await expect(page.getByRole('button',{name:/^Compare Untitled/})).toBeVisible()
  await button(page,'Close').click()
  await add('Overdub',.125)
  await library(page)
  await page.getByRole('button',{name:/^Compare Untitled/}).click()
  await expect(page.getByText(/Only here · Overdub/)).toBeVisible()
  await page.evaluate(()=>{
    const start=AudioBufferSourceNode.prototype.start
    AudioBufferSourceNode.prototype.start=function(...args:Parameters<typeof start>){
      const node=this as AudioBufferSourceNode
      const silent=node.context.createGain()
      silent.gain.value=0
      node.disconnect()
      node.connect(silent).connect(node.context.destination)
      const data=node.buffer!.getChannelData(0)
      document.body.dataset.samples=(document.body.dataset.samples??'')+Math.round(data[4800]*1000)+','
      document.body.dataset.tail=(document.body.dataset.tail??'')+Math.round(data[7*48000]*1000)+','
      document.body.dataset.frames=String(data.length)
      start.apply(node,args)
    }
  })
  await page.evaluate(()=>{
    const original=AudioContext.prototype.resume
    AudioContext.prototype.resume=function(){
      AudioContext.prototype.resume=original
      return new Promise<void>((_,reject)=>{
        document.body.addEventListener('qa-late-resume',()=>reject(Error('Old output failed')),{once:true})
      })
    }
    const state=Object.getOwnPropertyDescriptor(BaseAudioContext.prototype,'state')
    if(!state?.get)throw Error('Missing AudioContext state')
    Object.defineProperty(AudioContext.prototype,'state',{configurable:true,get(){
      if(AudioContext.prototype.resume!==original) return 'suspended'
      return state.get!.call(this)
    }})
  })
  await button(page,'Play loop').click()
  await button(page,'Cancel preview').click()
  await button(page,'Play loop').click()
  await page.evaluate(()=>document.body.dispatchEvent(new Event('qa-late-resume')))
  await expect(page.locator('body')).toHaveAttribute('data-frames',String(8*RATE))
  const peaks=(await page.locator('body').getAttribute('data-samples'))!.split(',').map(Number)
  const tail=(await page.locator('body').getAttribute('data-tail'))!.split(',').map(Number)
  expect(tail[1]).toBe(0)
  expect(tail[0]).toBeGreaterThan(0)
  expect(peaks[1]).toBeGreaterThan(0)
  expect(Math.abs(peaks[0]-2*peaks[1])).toBeLessThanOrEqual(1)
  await button(page,'Hear current').click()
  await expect(button(page,'Hear current')).toHaveAttribute('aria-pressed','true')
  await page.getByLabel('Preview start').press('End')
  await expect(button(page,'Play loop')).toBeEnabled()
  await button(page,'Back to library').click()
  await button(page,'Close').click()
  await expect(page.locator('.audio-clip')).toHaveCount(2)
  await button(page,'Undo').click()
  await expect(page.locator('.audio-clip')).toHaveCount(1)
})
