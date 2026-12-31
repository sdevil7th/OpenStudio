import { expect, test } from '@playwright/test'
import { RATE } from '../session'
import { wav } from '../wav'

// Exercise the packaged entry on its exact private origin, serving the test
// bundle from localhost. USB, Activity callbacks and hardware are simulated.
test('packaged input adapter serves instrument step entry and MIDI Learn without opening a browser port',async({page,baseURL})=>{
  const origin='https://appassets.androidplatform.net'
  await page.route('**/*',async route=>{
    const url=new URL(route.request().url())
    if(url.origin!==origin || route.request().method()!=='GET') return route.abort()
    const response=await page.request.get(baseURL+url.pathname)
    await route.fulfill({response})
  })
  await page.setViewportSize({width:390,height:800})
  await page.addInitScript(()=>{
    let active=''
    const log:string[]=[]
    const midi:NonNullable<Window['OpenStudioMidi']>={
      onmessage:null,postMessage(text){
        const {op,id,port}=JSON.parse(text)
        log.push(op)
        if(op==='list') {
          active=id
          reply({type:'list',ports:[{key:'usb-3-1-123',name:'Test controller'}]})
        }
        if(op==='open' && port==='usb-3-1-123' && id===active) reply({type:'ready'})
      }
    }
    function reply(data:object){
      const text=JSON.stringify({id:active,...data})
      queueMicrotask(()=>midi.onmessage?.(new MessageEvent('message',{data:text})))
    }
    Object.assign(window,{OpenStudioMidi:midi,log,reply})
    Object.defineProperty(navigator,'requestMIDIAccess',{value:undefined})
  })
  const click=(name:string)=>page.getByRole('button',{name,exact:true}).click()
  const burst=(...packets:number[][])=>page.evaluate(packets=>{
    const win=window as unknown as {reply(packet:object):void}
    for(const bytes of packets) win.reply(bytes.length?{type:'data',bytes,age:0}:{type:'closed'})
  },packets)
  const send=(...bytes:number[])=>burst(bytes)
  await page.goto(origin+'/')
  await page.getByLabel('Import audio file').setInputFiles({name:'Track.wav',mimeType:'audio/wav',
    buffer:Buffer.from(wav([new Float32Array(RATE).fill(.1)]))})
  await expect(page.getByRole('button',{name:'Export',exact:true})).toBeEnabled()
  await click('Mixer and recording settings')
  await click('MIDI Learn')
  await click('Find MIDI inputs')
  await click('Connect mixer')
  // Relative encoders share the foreground USB input with ordinary pad
  // bindings. Probe without changing the mix, confirm, then undo a turn.
  const level=page.getByLabel('Strip 1 volume',{exact:true})
  await page.getByLabel('MIDI input mode').selectOption('relative')
  await page.getByLabel('Encoder format').selectOption('twos')
  await click('Learn control')
  await send(0xb0,17,127)
  await expect(page.getByText('Ch 1 · CC 17 · Value 127 → -1%')).toBeVisible()
  await expect(level).toHaveValue('100')
  await click('Assign encoder')
  await page.waitForTimeout(325)
  await send(0xb0,17,127)
  await expect(level).toHaveValue('99')
  await click('Undo')
  await expect(level).toHaveValue('100')
  await page.getByLabel('MIDI target control').selectOption({label:'Mute'})
  await click('Learn control')
  await send(0x90,60,100)
  await expect(page.getByRole('button',{name:'Learn control'})).toBeVisible()
  await send(0x80,60,0)
  await send(0x90,60,100)
  await expect(page.getByRole('button',{name:'Strip 1 mute'})).toHaveAttribute('aria-pressed','true')
  await click('Disconnect mixer')
  await click('Close mixer settings')
  await click('Undo')
  await click('Add track')
  await click('Instruments & drums')
  await click('Step input')
  await click('MIDI')
  await click('Find MIDI inputs')
  await click('Connect input')
  await expect(page.getByRole('button',{name:'Disconnect',exact:true})).toBeVisible()
  await click('Close MIDI')
  await send(0x90,60,99)
  await expect(page.getByRole('button',{name:'C4 step 1',exact:true})).toHaveAttribute('aria-pressed','true')
  await click('MIDI')
  await click('Record MIDI take')
  await page.getByLabel('Expression input').selectOption('lower')
  // Deliver the chord in one task. Round trips to the test runner can
  // otherwise push the second member beyond the quantization boundary.
  await burst([145,60,92],[209,77],[177,74,105],[226,0,72],[146,64,95],[210,61])
  await page.waitForTimeout(180)
  await burst([129,60,0],[130,64,0])
  await click('Stop take')
  await expect(page.getByText(/per-note expression points · lower zone/)).toBeVisible()
  await click('Replace with take')
  await expect(page.getByRole('button',{name:'C4 step 1',exact:true})).toHaveAttribute('aria-pressed','true')
  await expect(page.getByRole('button',{name:'E4 step 1',exact:true})).toHaveAttribute('aria-pressed','true')
  await send()
  await click('MIDI')
  await expect(page.getByRole('button',{name:'Find MIDI inputs'})).toBeVisible()
  expect(await page.evaluate(()=>(window as unknown as {log:string[]}).log)).toEqual(['list','open','close','list','open'])
  await click('Find MIDI inputs')
  await page.getByLabel('MIDI channel',{exact:true}).selectOption('2')
  await click('Connect input')
  await expect(page.getByRole('button',{name:'Disconnect',exact:true})).toBeVisible()
  // Even filtered inputs stop on a device-wide reset while the panel is open.
  await burst([255],[145,60,84])
  await expect(page.getByText(/MIDI system reset received/)).toBeVisible()
  await expect(page.getByRole('button',{name:'Find MIDI inputs'})).toBeVisible()
  expect(await page.evaluate(()=>(window as unknown as {log:string[]}).log.slice(-3))).toEqual(['list','open','close'])
  await click('Find MIDI inputs')
  await click('Connect input')
  await expect(page.getByRole('button',{name:'Disconnect',exact:true})).toBeVisible()
  await page.evaluate(()=>window.dispatchEvent(new Event('pagehide')))
  await expect(page.getByRole('button',{name:'Find MIDI inputs'})).toBeEnabled()
  expect(await page.evaluate(()=>(window as unknown as {log:string[]}).log.slice(-3))).toEqual(['list','open','close'])
})
