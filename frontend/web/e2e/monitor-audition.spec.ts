import {installSyntheticMicrophone} from './syntheticMicrophone'
import { expect, test } from '@playwright/test'

test('compares the same trimmed source with no microphone, cancels on a route change, and requires new confirmation',async({page})=>{
  await page.setViewportSize({width:360,height:760})
  await page.goto('/')
  const button=(name:string)=>page.getByRole('button',{name,exact:true})
  const shortcut=button('Set up input monitoring')
  await expect(shortcut).toBeInViewport()
  await shortcut.click()
  await expect(button('Play dry')).toHaveCount(0)
  await button('Close').click()
  const {wav}=await import('../wav')
  await page.getByLabel('Import audio file').setInputFiles({name:'Dry.wav',mimeType:'audio/wav',
    buffer:Buffer.from(wav([new Float32Array(96000).fill(.04)]))})
  await expect(page.locator('.audio-clip')).toHaveCount(1)
  await page.locator('.audio-clip').click()
  await page.evaluate(()=>{
    navigator.mediaDevices.getUserMedia=async()=>{
      document.body.dataset.mic='opened'
      throw Error('Microphone should not be accessed.')
    }
    // Keep the preview silent and inspect only the synthetic in-memory signal.
    const start=AudioBufferSourceNode.prototype.start
    AudioBufferSourceNode.prototype.start=function(...args){
      const pcm=this.buffer!.getChannelData(0)
      document.body.dataset.preview=[pcm.length,pcm[2000]].join(',')
      this.disconnect()
      start.apply(this,args)
    }
  })
  await shortcut.click()
  await expect(button('Play dry')).toBeDisabled()
  const consent=page.getByLabel(/wearing wired headphones/)
  const manual=page.getByLabel('Manual delay (ms)',{exact:true})
  async function setDelay(){
    await button('Delay').click()
    await manual.fill('29')
    await button('Use manual delay').click()
    await expect(page.getByText('Manual · 29 ms · 1392 samples')).toBeVisible()
  }
  await setDelay()
  await consent.check()
  await button('Play dry').click()
  const preview=()=>page.evaluate(()=>document.body.dataset.preview?.split(',').map(Number))
  await expect.poll(preview).toBeDefined()
  const dry=await preview()
  expect(dry![1]).toBeGreaterThan(.001)
  await button('Cancel').click()
  await expect(manual).toHaveValue('29')
  await button('Play with FX').click()
  await expect.poll(async()=>(await preview())?.[1]).toBeLessThan(.00001)
  expect((await preview())![0]).toBe(dry![0])
  await page.evaluate(()=>navigator.mediaDevices.dispatchEvent(new Event('devicechange')))
  await expect(consent).not.toBeChecked()
  await expect(button('Monitor next take')).toBeDisabled()
  await setDelay()
  // A browser may change output without dispatching either change event.
  // Keep playback disconnected and pending so the new periodic check must
  // retire the comparison instead of relying on the player's ended event.
  await page.evaluate(()=>{
    Object.defineProperty(AudioContext.prototype,'sinkId',{configurable:true,
      get(){return document.body.dataset.rerouted?'other':''}})
    AudioBufferSourceNode.prototype.start=function(){
      this.disconnect()
      document.body.dataset.rerouted='yes'
    }
  })
  await consent.check()
  await button('Play dry').click()
  await expect(page.getByRole('alert')).toContainText('Check your headphones')
  await expect(manual).toHaveValue('0')
  await expect(page.getByText('Manual · 29 ms · 1392 samples')).toHaveCount(0)
  await expect(consent).not.toBeChecked()
  await expect(button('Monitor next take')).toBeDisabled()
  expect(await page.evaluate(()=>document.body.dataset.mic)).toBeUndefined()
  await button('Close').click()
  await expect(page.locator('.audio-clip')).toHaveCount(1)
})

test('live FX bypass survives only one take and never re-enables muted output',async({page,browserName})=>{
  await page.setViewportSize({width:340,height:770})
  await page.goto('/')
  if(browserName==='webkit')await page.evaluate(installSyntheticMicrophone)
  const button=(name:string)=>page.getByRole('button',{name,exact:true})
  await button('Set up input monitoring').click()
  await page.getByLabel(/wearing wired headphones/).check()
  await button('Monitor next take').click()
  const fx=button('Monitor effects')
  await expect(fx).toHaveAttribute('aria-pressed','true')
  await fx.click()
  await expect(fx).toHaveText('Dry')
  await button('Record take').click()
  await expect(button('Stop recording')).toBeVisible()
  await fx.click()
  await expect(fx).toHaveText('FX on')
  await expect(page.locator('[data-local-recording]')).toContainText('block ')
  await button('Mute input').click()
  await expect(fx).toHaveCount(0)
  await button('Stop recording').click()
  await expect(page.locator('.audio-clip')).toHaveCount(1)
  await expect(fx).toHaveCount(0)
  await expect(button('Mute input')).toHaveCount(0)
})
