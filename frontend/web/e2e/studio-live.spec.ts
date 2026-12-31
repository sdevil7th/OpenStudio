import {expect,test,type Page} from '@playwright/test'

const keys=(page:Page)=>page.getByRole('dialog',{name:'MIDI',exact:true})
  .getByRole('group',{name:'Piano keyboard',exact:true})

// Silent output boundary. The actual worklet, kernel, dialogs and controller
// are used, with no hardware, mic, project files or external service.
async function open(page:Page,fallback=false) {
  await page.addInitScript(fallback=>{
    const port=Object.assign(new EventTarget(),{id:'live',state:'connected',name:'Local keys',open:async()=>{},close:async()=>{}})
    const access=Object.assign(new EventTarget(),{inputs:new Map([[port.id,port]])})
    Object.defineProperty(navigator,'requestMIDIAccess',{value:async()=>access})
    window.addEventListener('keys',event=>{
      const values=(event as CustomEvent<number[]>).detail
      if (!values.length) {
        port.state='disconnected'
        port.dispatchEvent(new Event('statechange'))
      } else port.dispatchEvent(new MessageEvent('midimessage',{data:Uint8Array.from(values)}))
    })
    const start=AudioBufferSourceNode.prototype.start
    AudioBufferSourceNode.prototype.start=function(...args) {
      this.disconnect()
      const data=document.documentElement.dataset
      data.hits=String(1+Number(data.hits??0))
      data.hitFrames=String(this.buffer?.length)
      start.apply(this,args)
    }
    if (fallback) {
      Object.defineProperty(window,'AudioWorkletNode',{value:undefined})
      return
    }
    const Original=AudioWorkletNode
    window.AudioWorkletNode=class extends Original {
      constructor(ctx:BaseAudioContext,name:string,options?:AudioWorkletNodeOptions) {
        super(ctx,name,options)
        if (name!=='studio-live') return
        const probe=ctx.createAnalyser(),sink=ctx.createGain()
        probe.fftSize=4096
        probe.smoothingTimeConstant=0
        sink.gain.value=0
        probe.connect(sink)
        sink.connect(ctx.destination)
        const data=document.documentElement.dataset
        const post=this.port.postMessage.bind(this.port)
        const sent:number[][]=[]
        Object.defineProperty(this.port,'postMessage',{value:(packet:number)=>{
          if (packet>=0 && sent.length<64) {
            sent.push([packet&255,(packet>>8)&127,(packet>>16)&127])
            data.sent=JSON.stringify(sent)
          }
          post(packet)
        }})
        const samples=new Float32Array(probe.fftSize)
        const bins=new Float32Array(probe.frequencyBinCount)
        let done=false
        const tick=()=>{
          if (done) return
          probe.getFloatTimeDomainData(samples)
          probe.getFloatFrequencyData(bins)
          let peak=0,loudest=0
          for (const x of samples) peak=Math.max(peak,Math.abs(x))
          for (let i=0;i<bins.length;i++) if (bins[i]>bins[loudest]) loudest=i
          data.peak=String(peak)
          data.hz=String(loudest*ctx.sampleRate/probe.fftSize)
          requestAnimationFrame(tick)
        }
        this.port.addEventListener('message',event=>{
          if (event.data===0 && !done) data.ready='yes'
        })
        const connect=this.connect.bind(this),disconnect=this.disconnect.bind(this)
        Object.defineProperty(this,'connect',{value:()=>{
          connect(probe)
          tick()
          return probe
        }})
        Object.defineProperty(this,'disconnect',{value:()=>{
          done=true
          disconnect()
          probe.disconnect()
          sink.disconnect()
          delete data.ready
          delete data.peak
        }})
      }
    }
  },fallback)
  await page.setViewportSize({width:390,height:810})
  await page.goto('/')
  const click=(name:string)=>page.getByRole('button',{name,exact:true}).click()
  await click('Instruments & drums')
  await page.getByLabel('Starter sound',{exact:true}).selectOption('Concert flute')
  await page.getByLabel('Bars',{exact:true}).selectOption('8')
  return {
    click,
    send:(...detail:number[])=>page.evaluate(detail=>window.dispatchEvent(new CustomEvent('keys',{detail})),detail),
    peak:()=>page.evaluate(()=>Number(document.documentElement.dataset.peak??-1)),
    pitch:()=>page.evaluate(()=>Number(document.documentElement.dataset.hz)),
  }
}

test('held keys monitor full duration, pedal, expression and two-semitone bend on a phone',async({page})=>{
  const {click,peak,pitch}=await open(page)
  await click('Record performance')
  await expect(page.getByText(/^Live monitoring\./)).toBeVisible()
  await page.getByLabel('Sustain pedal').check()
  await keys(page).focus()
  await page.keyboard.down('a')
  await expect.poll(peak).toBeGreaterThan(.005)
  await expect.poll(async()=>Math.abs(await pitch()-262)).toBeLessThan(12)
  await page.keyboard.up('a')
  // Longer than the complete short-hit preview, including its release.
  await page.waitForTimeout(950)
  expect(await peak()).toBeGreaterThan(.005)
  await page.getByLabel('Record pitch bend').fill('8191')
  await expect.poll(async()=>Math.abs(await pitch()-294)).toBeLessThan(12)
  await page.getByLabel('Record expression').fill('0')
  await expect.poll(peak).toBeLessThan(.0001)
  await page.getByLabel('Record expression').fill('127')
  await expect.poll(peak).toBeGreaterThan(.005)
  await page.getByLabel('Sustain pedal').uncheck()
  await expect.poll(peak).toBe(0)
  await click('Stop take')
  await expect.poll(peak).toBe(-1)
  await expect(page.locator('.os-take-review li')).toHaveCount(1)
  await click('Keep take')
  await expect(page.locator('html')).not.toHaveAttribute('data-hits',/./)
})

test('step entry monitors once and releases, MPE skips manager strikes and tracks member bends',async({page})=>{
  const {click,send,peak,pitch}=await open(page)
  for (const action of ['Step input','MIDI','Find MIDI inputs','Connect input','Close MIDI']) await click(action)
  await expect(page.locator('html')).toHaveAttribute('data-ready','yes')
  await send(144,60,100)
  await expect(page.getByRole('button',{name:'C4 step 1',exact:true})).toHaveAttribute('aria-pressed','true')
  await expect.poll(peak).toBeGreaterThan(.005)
  await send(144,60,0)
  await expect.poll(peak).toBe(0)
  await click('Record performance')
  await page.getByLabel('Expression input').selectOption('lower')
  await expect(page.getByText(/^Live monitoring\./)).toBeVisible()
  await expect(page.getByText(/^For MPE chords/)).toBeVisible()
  await send(144,67,100)
  await expect(page.getByRole('button',{name:'Stop take'})).toBeDisabled()
  await send(145,60,95)
  await send(209,79)
  await send(177,74,89)
  await send(225,0,80) // +12 semitones with a ±48 member range
  await expect.poll(async()=>Math.abs(await pitch()-523)).toBeLessThan(15)
  await send(224,127,127)
  await expect.poll(async()=>Math.abs(await pitch()-587)).toBeLessThan(15)
  await send(129,60,0)
  await expect.poll(peak).toBe(0)
  // A recycled channel must retain the manager but forget the last
  // finger's octave bend, pressure and CC74.
  await send(176,64,127)
  await send(145,60,95)
  await expect.poll(async()=>Math.abs(await pitch()-294)).toBeLessThan(12)
  await send(129,60,0)
  await send(225,0,80) // pre-note gesture cannot retune a sustained tail
  await page.waitForTimeout(350)
  expect(await peak()).toBeGreaterThan(.005)
  expect(Math.abs(await pitch()-294)).toBeLessThan(12)
  await send(176,64,0)
  await expect.poll(peak).toBe(0)
  await send(145,60,95)
  await expect.poll(async()=>Math.abs(await pitch()-587)).toBeLessThan(15)
  await send(176,121,0)
  await expect.poll(async()=>Math.abs(await pitch()-262)).toBeLessThan(12)
  await send(176,123,0)
  await expect.poll(peak).toBe(0)
  await send()
  await expect.poll(peak).toBe(-1)
  await expect(page.getByText(/per-note expression points · lower zone/)).toBeVisible()
  await expect(page.locator('html')).not.toHaveAttribute('data-hits',/./)
})

test('on unsupported systems short previews and take capture still work',async({page})=>{
  const {click}=await open(page,true)
  await click('Record performance')
  await expect(page.getByText(/^Keys preview short hits/)).toBeVisible()
  await keys(page).focus()
  await page.keyboard.press('a')
  await expect(page.locator('html')).toHaveAttribute('data-hits','1')
  await click('Stop take')
  await expect(page.locator('.os-take-review li')).toHaveCount(1)
})

test('ordinary recording shares pitch and expression with controller channels and keeps pedals local',async({page})=>{
  const {click,peak,pitch,send}=await open(page)
  for (const action of ['MIDI','Find MIDI inputs','Connect input','Close MIDI','Record performance']) await click(action)
  await expect(page.getByText(/^Live monitoring\./)).toBeVisible()
  await send(145,60,102)
  await expect.poll(async()=>Math.abs(await pitch()-262)).toBeLessThan(12)
  await page.getByLabel('Record pitch bend').fill('8191')
  await expect.poll(async()=>Math.abs(await pitch()-294)).toBeLessThan(12)
  await page.getByLabel('Record expression').fill('0')
  await expect.poll(peak).toBeLessThan(.0001)
  await send(178,121,0)
  await expect.poll(peak).toBeGreaterThan(.005)
  await expect.poll(async()=>Math.abs(await pitch()-262)).toBeLessThan(12)
  await page.getByLabel('Sustain pedal').check()
  await send(129,60,0)
  await expect.poll(peak).toBe(0)
  await click('Stop take')
  await expect(page.locator('.os-take-review li')).toHaveCount(1)
})

test('an eight-second Rise is previewed in full in Tone and bounded for unsupported live hosts',async({page})=>{
  const {click}=await open(page,true)
  await page.getByLabel('Starter sound',{exact:true}).selectOption('Distant tide')
  await click('Distant tide controls')
  const tone=page.getByRole('dialog',{name:'Distant tide tone'})
  await tone.getByLabel('Rise',{exact:true}).fill('8000')
  await tone.getByRole('button',{name:'Play C4',exact:true}).click()
  await expect(page.locator('html')).toHaveAttribute('data-hit-frames',String(48000*15.6))
  await click('Apply tone')
  await click('Record performance')
  await expect(page.getByText(/^Keys preview short hits/)).toBeVisible()
  await keys(page).focus()
  await page.keyboard.press('a')
  await expect(page.locator('html')).toHaveAttribute('data-hit-frames','38400')
  await click('Stop take')
  await expect(page.locator('.os-take-review li')).toHaveCount(1)
})

async function delayWorklet(page:Page) {
  await page.addInitScript(()=>{
    const add=Worklet.prototype.addModule
    const released=new Promise(resolve=>window.addEventListener('allow-worklet',resolve,{once:true}))
    Worklet.prototype.addModule=async function(...args){
      await released
      return add.apply(this,args)
    }
  })
}

test('cold start preserves only held keys and the first sostenuto edge after panic',async({page})=>{
  await delayWorklet(page)
  const {click,send,peak}=await open(page)
  await page.getByLabel('Starter sound',{exact:true}).selectOption('Concert grand')
  for (const name of ['MIDI','Find MIDI inputs','Connect input','Close MIDI','Record performance']) await click(name)
  await expect(page.getByText(/^Preparing live monitoring/)).toBeVisible()
  await send(145,48,81)
  await send(177,123,0)
  await send(145,51,98)
  await send(129,51,0)
  await send(145,60,111)
  await send(177,66,127)
  await send(145,67,94)
  await send(177,66,120)
  await page.evaluate(()=>window.dispatchEvent(new Event('allow-worklet')))
  await expect.poll(peak).toBeGreaterThan(.005)
  const sent=await page.evaluate(()=>JSON.parse(document.documentElement.dataset.sent??'[]'))
  expect(sent).toEqual([[177,123,0],[145,60,111],[177,66,127],[145,67,94]])
  await send(129,60,0)
  await send(129,67,0)
  await page.waitForTimeout(550)
  expect(await peak()).toBeGreaterThan(.001)
  await send(177,66,0)
  await expect.poll(peak).toBe(0)
  await expect(page.locator('html')).not.toHaveAttribute('data-hits',/./)
})

test('cancellation cannot resurrect an unresolved worklet and pagehide retires held keys',async({page})=>{
  await delayWorklet(page)
  const {click,peak}=await open(page)
  await click('Record performance')
  await expect(page.getByText(/^Preparing live monitoring/)).toBeVisible()
  await keys(page).focus()
  await page.keyboard.down('d')
  await click('Cancel')
  await page.keyboard.up('d')
  await page.evaluate(()=>window.dispatchEvent(new Event('allow-worklet')))
  await click('Record performance')
  await expect(page.getByText(/^Live monitoring\./)).toBeVisible()
  await keys(page).focus()
  await page.keyboard.down('a')
  await expect.poll(peak).toBeGreaterThan(.005)
  await page.evaluate(()=>window.dispatchEvent(new Event('pagehide')))
  await expect.poll(peak).toBe(-1)
  await page.keyboard.up('a')
})

test('holding a touch across a wheel change keeps the same finger active until release',async({page})=>{
  const {click,peak,pitch}=await open(page)
  const key=page.getByRole('button',{name:'Play C4',exact:true})
  await expect(page.locator('html')).toHaveAttribute('data-ready','yes')
  await key.focus()
  await page.keyboard.down('a')
  await expect.poll(peak).toBeGreaterThan(.005)
  await page.waitForTimeout(950)
  expect(await peak()).toBeGreaterThan(.005)
  await page.keyboard.up('a')
  await expect.poll(peak).toBe(0)
  await click('Record performance')
  await expect(page.getByText(/^Live monitoring\./)).toBeVisible()
  const target=keys(page).getByRole('button',{name:'Play C4',exact:true})
  await target.scrollIntoViewIfNeeded()
  const rect=(await target.boundingBox())!
  await page.mouse.move(rect.x+rect.width*.5,rect.y+rect.height*.85)
  await page.mouse.down()
  await expect.poll(peak).toBeGreaterThan(.005)
  await page.getByLabel('Record pitch bend').focus()
  await page.getByLabel('Record pitch bend').fill('8191')
  await expect(target).toHaveAttribute('data-active','true')
  await expect.poll(async()=>Math.abs(await pitch()-294)).toBeLessThan(12)
  await page.mouse.up()
  await expect.poll(peak).toBe(0)
  await expect(target).toHaveAttribute('data-active','false')
  await expect(page.locator('html')).not.toHaveAttribute('data-hits',/./)
})

test('performance controls are audible MIDI messages and become editable points on a phone',async({page})=>{
  const {click}=await open(page)
  await page.getByLabel('Starter sound',{exact:true}).selectOption('Concert flute')
  await click('Record performance')
  await expect(page.getByText(/^Live monitoring\./)).toBeVisible()
  await page.getByText('Playing controls',{exact:true}).click()
  await page.getByLabel('Record breath').fill('86')
  await page.getByLabel('Record modulation').fill('72')
  await page.getByLabel('Record colour').fill('101')
  await page.getByLabel('Soft pedal · lighter attacks').check()
  await keys(page).focus()
  await page.keyboard.press('a')
  await expect.poll(async()=>JSON.parse(await page.locator('html').getAttribute('data-sent')??'[]')).toEqual(
    expect.arrayContaining([[208,86,0],[176,1,72],[176,74,101],[176,67,127]]))
  await click('Stop take')
  await expect(page.getByText(/1 note · 4 controller points/)).toBeVisible()
})
