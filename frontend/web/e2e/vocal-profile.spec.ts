import { expect,test } from '@playwright/test'

test('phone recalls musical controls only and retires tuning checks on pagehide',async({page})=>{
  await page.setViewportSize({width:320,height:720})
  await page.addInitScript(()=>{
    if (navigator.mediaDevices) navigator.mediaDevices.getUserMedia=async()=>{
      document.body.dataset.mic='unexpected'
      throw Error('No microphone in this test.')
    }
  })
  const button=(name:string)=>page.getByRole('button',{name,exact:true})
  const field=(name:string)=>page.getByLabel(name,{exact:true})
  const open=async()=>{
    await button('Session options').click()
    await button('Input monitoring & latency').click()
    await expect(field('Vocal tuning')).not.toBeChecked()
    await expect(page.getByLabel(/wearing wired headphones/)).not.toBeChecked()
    await field('Vocal tuning').check()
    await page.locator('summary').filter({hasText:'response and mix'}).click()
  }
  await page.goto('/')
  await open()
  await field('Tuning scale').selectOption('pentatonic_minor')
  await field('Tuning root').selectOption('9')
  await expect(button('Tune to A')).toHaveAttribute('aria-pressed','true')
  await button('Tune to A').click()
  await field('Retune response').selectOption('50')
  await field('Tuned mix').fill('62')
  await button('Save tuning here').click()
  await expect(page.getByText('Tuning saved on this device.')).toBeVisible()
  expect(await page.getByRole('dialog').evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true)
  await page.reload()
  await open()
  await expect(button('Tune to A')).toHaveAttribute('aria-pressed','false')
  await expect(field('Retune response')).toHaveValue('50')
  await expect(field('Tuned mix')).toHaveValue('62')
  await expect(button('Monitor next take')).toBeDisabled()
  await button('Use scale notes').click()
  await expect(button('Tune to A')).toHaveAttribute('aria-pressed','true')
  await button('Forget and reset').click()
  await expect(field('Tuning scale')).toHaveValue('chromatic')
  await expect(field('Tuned mix')).toHaveValue('100')
  await button('Recheck vocal tuning').click()
  await page.evaluate(()=>window.dispatchEvent(new Event('pagehide')))
  await expect(page.getByText(/Tuning check unavailable or too slow/)).toBeVisible()
  await expect(button('Monitor next take')).toBeDisabled()
  expect(await page.locator('body').getAttribute('data-mic')).toBeNull()
})

test('meter shows the dry note in a tuned take, clears on silence and leaves both monitor controls reachable',async({page})=>{
  await page.setViewportSize({width:320,height:680})
  await page.goto('/')
  await page.evaluate(()=>{
    const context=new AudioContext({sampleRate:48000})
    const fake=context.createMediaStreamDestination()
    navigator.mediaDevices.getUserMedia=async()=>fake.stream
    AudioContext.prototype.createMediaStreamSource=function(stream){
      if(stream!==fake.stream)throw Error('Unexpected input')
      const tone=this.createOscillator(),gain=this.createGain()
      tone.frequency.value=432
      gain.gain.value=.25
      tone.connect(gain)
      tone.start()
      window.addEventListener('quiet',()=>{
        // Firefox may prune a zero-gain branch, which simulates a missing
        // microphone. Sum opposite signals to deliver actual silent frames.
        const inverse=this.createGain()
        inverse.gain.value=-1
        tone.connect(inverse).connect(gain)
      },{once:true})
      return gain as unknown as MediaStreamAudioSourceNode
    }
    const Node=window.AudioWorkletNode
    window.AudioWorkletNode=class extends Node {
      constructor(ctx:BaseAudioContext,name:string,options?:AudioWorkletNodeOptions){
        super(ctx,name,options)
        if(!(ctx instanceof AudioContext))throw Error('Unexpected clock')
        const sink=ctx.createMediaStreamDestination()
        Object.defineProperty(this,'connect',{value:()=>super.connect(sink)})
      }
    }
  })
  const button=(name:string)=>page.getByRole('button',{name,exact:true})
  await button('Recording setup').click()
  await page.getByLabel('Vocal tuning').check()
  await expect(page.getByText(/768 samples/)).toBeVisible()
  await page.getByLabel(/wearing wired headphones/).check()
  await button('Monitor next take').click()
  await button('Record take').click()
  const badge=page.locator('[data-voice-pitch]')
  await expect(badge).toHaveText('A4 -32¢')
  expect(await badge.evaluate(el=>el.getBoundingClientRect().right<=el.parentElement!.getBoundingClientRect().right+1)).toBe(true)
  for(const name of ['Monitor effects','Mute input'])await expect(button(name)).toBeInViewport()
  await button('Monitor effects').click()
  await expect(badge).toHaveText('A4 -32¢')
  await page.evaluate(()=>window.dispatchEvent(new Event('quiet')))
  await expect(badge).toHaveText('—')
  await button('Mute input').click()
  await expect(badge).toHaveCount(0)
  await button('Stop recording').click()
  await expect(page.locator('.audio-clip')).toHaveCount(1)
})
