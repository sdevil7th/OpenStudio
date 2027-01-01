import { expect, test, type Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { studioVoices } from '../../src/data/studioVoices'
import { unpack } from '../archive'
import {starters} from '../instruments/starters'

// Inspect the actual rendered buffers at the browser output boundary. Keep
// this test silent and avoid logging waveform data or relying on a microphone.
async function probe(page:Page) {
  await page.addInitScript(()=>{
    const start=AudioBufferSourceNode.prototype.start
    AudioBufferSourceNode.prototype.start=function(...args){
      const buffer=this.buffer
      if (buffer && buffer.length>128) {
        const samples=buffer.getChannelData(0)
        let peak=0
        for (const x of samples) peak=Math.max(peak,Math.abs(x))
        const data=document.documentElement.dataset
        data.voicePeak=String(peak)
        data.voiceFrames=String(samples.length)
        data.voiceLast=String(samples[samples.length-1])
        data.voiceStarts=String(Number(data.voiceStarts??0)+1)
      }
      this.disconnect()
      start.apply(this,args)
    }
  })
}

test('find and audition every Studio voice on a phone, then check search and favorites',async({page})=>{
  test.setTimeout(60000)
  await probe(page)
  await page.setViewportSize({width:320,height:640})
  await page.goto('/')
  const button=(name:string)=>page.getByRole('button',{name,exact:true})
  await button('Instruments & drums').click()
  const menu=page.getByLabel('Starter sound',{exact:true})
  await expect(menu).toHaveValue('Concert grand')
  await expect(menu.locator('optgroup[label="Studio voices"] option')).toHaveCount(studioVoices.length)
  await button('Browse instruments').click()
  const browser=page.getByRole('dialog',{name:'Find a sound'})
  await browser.getByRole('button',{name:'Studio voices',exact:true}).click()
  await expect(browser.getByRole('button',{name:/^Choose /})).toHaveCount(studioVoices.length)
  expect(await browser.evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1)
  const count=()=>page.evaluate(()=>Number(document.documentElement.dataset.voiceStarts??0))
  for (const {name} of studioVoices) {
    const n=await count()
    await button('Preview '+name).click()
    await expect.poll(count).toBe(n+1)
    const peak=await page.evaluate(()=>Number(document.documentElement.dataset.voicePeak))
    expect(peak).toBeGreaterThan(.0001)
    expect(peak).toBeLessThanOrEqual(1)
  }
  const search=page.getByLabel('Search sounds')
  await search.fill('saxophone')
  await expect(button('Choose Tenor sax')).toBeVisible()
  await search.fill('distorted guitar')
  await button('Favorite Driven electric').click()
  await search.fill('')
  await browser.getByRole('button',{name:'Favorites'}).click()
  await expect(browser.getByRole('button',{name:/^Choose /})).toHaveCount(1)
  await button('Choose Driven electric').click()
  await expect(menu).toHaveValue('Driven electric')
})

test('Studio tone edits compare the original, survive reset and Undo, then reopen from an editable archive',async({page})=>{
  test.setTimeout(60000)
  const errors:string[]=[]
  page.on('pageerror',error=>errors.push(error.message))
  await probe(page)
  await page.setViewportSize({width:320,height:640})
  await page.goto('/')
  const button=(name:string)=>page.getByRole('button',{name,exact:true})
  const field=(name:string)=>page.getByLabel(name,{exact:true})
  await button('Instruments & drums').click()
  await field('Starter sound').selectOption('Solo violin')
  await field('Note length').selectOption('4')
  await button('C4 step 1').click()
  await button('E4 step 3').click()
  await button('Solo violin controls').click()
  const tone=page.getByRole('dialog',{name:'Solo violin tone'})
  const initial=await field('Glide').inputValue()
  await field('Glide').fill('164')
  await tone.getByRole('button',{name:'Close tone controls'}).click()
  await button('Solo violin controls').click()
  await expect(field('Glide')).toHaveValue(initial)
  await field('Glide').fill('123')
  await field('Vibrato').fill('0.37')
  await field('Colour').fill('0.69')
  await field('Gain').fill('-9')
  await field('Release').fill('365')
  const starts=()=>page.evaluate(()=>Number(document.documentElement.dataset.voiceStarts??0))
  for (const name of ['Original','Loop']) {
    const n=await starts()
    await tone.getByRole('button',{name,exact:true}).click()
    await expect.poll(starts).toBe(n+1)
    await tone.getByRole('button',{name:'Stop '+name.toLowerCase(),exact:true}).click()
  }
  for (const [width,height] of [[320,640],[640,320],[1024,768]]) {
    await page.setViewportSize({width,height})
    expect(await tone.locator('.os-synth-body').evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1)
    await expect(button('Apply tone')).toBeInViewport()
  }
  await button('Apply tone').click()
  await button('Undo pattern change').click()
  await button('Solo violin controls').click()
  await expect(field('Glide')).toHaveValue(initial)
  await button('Close tone controls').click()
  await button('Redo pattern change').click()
  await button('Solo violin controls').click()
  await expect(field('Glide')).toHaveValue('123')
  await button('Reset tone').click()
  await expect(field('Glide')).toHaveValue(initial)
  await button('Apply tone').click()
  await expect(button('Solo violin controls')).toHaveAttribute('data-patched','false')
  await button('Undo pattern change').click()
  await field('Starter sound').selectOption('Studio keys')
  await expect(button('Piano controls')).toHaveAttribute('data-patched','false')
  await button('Undo pattern change').click()
  await expect(button('Solo violin controls')).toHaveAttribute('data-patched','true')
  await page.getByRole('dialog',{name:'Instruments',exact:true}).getByRole('button',{name:'Add track',exact:true}).click()
  await expect(page.locator('.audio-clip')).toHaveCount(1)
  await page.reload()
  await button('Export').click()
  const pending=page.waitForEvent('download')
  await button('Editable project · ZIP').click()
  const data=await readFile(await (await pending).path())
  const {doc}=await unpack(new Blob([data]))
  expect(doc.tracks[0].clips[0].pattern).toMatchObject({starter:'Solo violin',
    studio:{colour:.69,vibrato:.37,gain:-9,glide:123,release:365}})
  expect(errors).toEqual([])
})

test('Acoustic kit exposes only percussion controls and retains a pad hit',async({page})=>{
  await probe(page)
  await page.setViewportSize({width:390,height:844})
  await page.goto('/')
  const button=(name:string)=>page.getByRole('button',{name,exact:true})
  await button('Instruments & drums').click()
  await page.getByLabel('Starter sound',{exact:true}).selectOption('Acoustic kit')
  await expect(page.getByRole('group',{name:'Drum pads'}).getByRole('button')).toHaveCount(12)
  await button('Kick step 1').click()
  await button('Acoustic kit controls').click()
  const tone=page.getByRole('dialog',{name:'Acoustic kit tone'})
  await expect(tone.getByRole('slider')).toHaveCount(2)
  await expect(tone.getByRole('button',{name:'Play Bell'})).toBeVisible()
  await tone.getByLabel('Colour',{exact:true}).fill('0.45')
  await tone.getByLabel('Gain',{exact:true}).fill('-7')
  await tone.getByRole('button',{name:'Play Kick'}).click()
  await button('Apply tone').click()
  await expect(button('Kick step 1')).toHaveAttribute('aria-pressed','true')
  await button('Acoustic kit controls').click()
  await expect(tone.getByLabel('Gain',{exact:true})).toHaveValue('-7')
})

test('audition all twelve original instruments through their actual browser output path',async({page})=>{
  test.setTimeout(60000)
  await probe(page)
  await page.setViewportSize({width:360,height:740})
  await page.goto('/')
  const button=(name:string)=>page.getByRole('button',{name,exact:true})
  await button('Instruments & drums').click()
  await button('Browse instruments').click()
  const classics=Object.keys(starters).filter(name=>!starters[name].studio)
  expect(classics).toHaveLength(12)
  for(const [i,name] of classics.entries()){
    await page.getByLabel('Search sounds').fill(name)
    await button('Preview '+name).click()
    await expect(page.locator('html')).toHaveAttribute('data-voice-starts',String(i+1))
    const {voiceFrames,voicePeak,voiceLast}=await page.evaluate(()=>({...document.documentElement.dataset}))
    expect(Number(voicePeak)).toBeGreaterThan(.001)
    expect(Number(voicePeak)).toBeLessThanOrEqual(.940001)
    if(name==='Soft pad') expect(Number(voiceFrames)).toBe(96000)
    if(starters[name].voice!=='drums')expect(Number(voiceLast)).toBe(0)
  }
})
