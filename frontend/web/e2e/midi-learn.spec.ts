import {expect,test,type Page} from '@playwright/test'
import {RATE} from '../session'
import {wav} from '../wav'

function ports() {
  class Port extends EventTarget {
    state='connected'
    opened=0
    closed=0
    id:string
    name:string
    constructor(id:string) {
      super()
      this.id=id
      this.name='LongDeviceName'.repeat(8)+' '+id
    }
    async open(){++this.opened}
    async close(){++this.closed}
    send(data:number[]) {
      this.dispatchEvent(Object.assign(new Event('midimessage'),{data:Uint8Array.from(data)}))
    }
    unplug() {
      this.state='disconnected'
      this.dispatchEvent(new Event('statechange'))
    }
  }
  const inputs=[new Port('ignored'),new Port('chosen')]
  const output=new Port('surface')
  const feedback:number[][]=[]
  output.send=(data:number[])=>{feedback.push(data);inputs[1].send(data)}
  const access=Object.assign(new EventTarget(),{inputs:new Map(inputs.map(port=>[port.id,port])),outputs:new Map([[output.id,output]])})
  const permissions:unknown[]=[]
  Object.defineProperty(navigator,'requestMIDIAccess',{value:async(options:unknown)=>{
    permissions.push(options)
    return access
  }})
  Object.assign(window,{inputs,permissions,feedback,output,refresh:(replace:boolean,notify=true)=>{
    const next=new Port(replace?'chosen':'other')
    access.inputs.set(next.id,next)
    if(notify) access.dispatchEvent(new Event('statechange'))
  }})
}

interface Probe {
  refresh(replace:boolean,notify?:boolean):void
  inputs:{send(bytes:number[]):void;unplug():void;closed:number;opened:number}[]
  permissions:unknown[]
  feedback:number[][];output:{closed:number;unplug():void}
}
function helpers(page:Page) {
  const button=(name:string)=>page.getByRole('button',{name,exact:true})
  const click=(name:string)=>button(name).click()
  const input=(name:string)=>page.getByLabel(name,{exact:true})
  const send=(...messages:number[][])=>page.evaluate(events=>{
    const {inputs}=window as unknown as Probe
    events.forEach(data=>inputs[1].send(data))
  },messages)
  const connect=async()=>{
    await click('Mixer and recording settings')
    await click('MIDI Learn')
    expect(await page.evaluate(()=>(window as unknown as Probe).permissions)).toEqual([])
    await click('Find MIDI inputs')
    await input('Mixer MIDI input').selectOption('chosen')
    await click('Connect mixer')
    await input('Mixer MIDI channel').selectOption('2')
    expect(await page.evaluate(()=>(window as unknown as Probe).permissions))
      .toEqual([{sysex:false,software:false}])
    expect(await page.evaluate(()=>(window as unknown as Probe).inputs.map(p=>p.opened))).toEqual([0,1])
  }
  const learn=async(label:string,bytes:number[])=>{
    await input('MIDI target control').selectOption({label})
    await click('Learn control')
    await send(bytes)
    await expect(button('Learn control')).toBeVisible()
  }
  return {button,click,input,send,connect,learn}
}

async function setup(page:Page,width:number) {
  await page.setViewportSize({width,height:860})
  await page.addInitScript(ports)
  await page.goto('/')
  await page.getByLabel('Import audio file').setInputFiles({name:'Test.wav',mimeType:'audio/wav',
    buffer:Buffer.from(wav([new Float32Array(RATE*15).fill(.125)]))})
  await expect(helpers(page).button('Export')).toBeEnabled()
}

test('MIDI Learn on phone filters inputs, picks up, coalesces history and recalls private assignments',async({page})=>{
  await setup(page,320)
  const {button,click,input,send,connect,learn}=helpers(page)
  const volume=input('Strip 1 volume')
  await connect()
  await click('Learn control')
  await page.evaluate(()=>(window as unknown as Probe).inputs[0].send([0xb1,22,20]))
  await send([0xb0,22,20],[0xb1,120,100],[0x91,50,100])
  await expect(button('Cancel learn')).toBeVisible()
  const cc=(v:number)=>[0xb1,7,v]
  await send(cc(35),cc(90),cc(127))
  await expect(button('Remove Ch 2 · CC 7')).toBeVisible()
  await learn('Mute',[0x91,60,10])
  await send([0x81,60,0])
  expect(await page.locator('.inspector').evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true)
  await input('MIDI target control').selectOption({label:'Balance'})
  await click('Learn control')
  await send(cc(64))
  await expect(page.getByText(/already assigned/)).toBeVisible()
  await click('Cancel learn')
  await page.waitForTimeout(320)
  await send(cc(45))
  await expect(page.getByText(/Pickup .*45 → 127/)).toBeVisible()
  await expect(volume).toHaveValue('100')
  await send(cc(127),cc(82),cc(63),cc(32))
  await expect(volume).toHaveValue('25')
  await click('Undo')
  await expect(volume).toHaveValue('100')
  await click('Redo')
  await expect(volume).toHaveValue('25')
  await send([0x91,60,1],[0x91,60,90],[0x91,60,0])
  await expect(button('Strip 1 mute')).toHaveAttribute('aria-pressed','true')
  await click('Undo')
  await expect(button('Strip 1 mute')).toHaveAttribute('aria-pressed','false')
  await expect(button('Export')).toBeEnabled()
  await page.reload()
  await connect()
  await expect(button('Remove Ch 2 · CC 7')).toBeVisible()
  await expect(volume).toHaveValue('25')
  await send(cc(96))
  await expect(page.getByText(/Pickup .*96 → 32/)).toBeVisible()
  await send(cc(30),cc(0))
  await expect(button('Cancel move')).toBeVisible()
  await page.evaluate(()=>(window as unknown as Probe).inputs[1].unplug())
  await expect(page.getByText(/MIDI input disconnected/)).toBeVisible()
  await page.waitForTimeout(390)
  await expect(volume).toHaveValue('25')
  expect(await page.evaluate(()=>(window as unknown as Probe).inputs[1].closed)).toBe(1)
})

test('MIDI transport and mixer change the live level, release input and persist the group',async({page})=>{
  await setup(page,1190)
  const {button,click,input,send,connect,learn}=helpers(page)
  await connect()
  await input('Channel output').selectOption('0')
  await input('MIDI target strip').selectOption('bus/0')
  const cc=(v:number)=>[0xb1,15,v]
  await learn('Volume',cc(90))
  await input('MIDI target strip').selectOption('transport')
  await learn('Play / pause',[0x91,44,100])
  await learn('Stop',[0xb1,55,127])
  await page.waitForTimeout(320) // Wait for the learn gesture to end.
  await send([0x81,44,0],[0xb1,55,0],[0x91,44,20],[0x81,44,0])
  const level=()=>page.getByRole('meter',{name:'Master output peak'}).evaluate((m:HTMLMeterElement)=>m.value)
  await expect.poll(level).toBeCloseTo(-18.1,1)
  await expect(button('Learn control')).toBeDisabled()
  await send(cc(127),cc(64))
  await expect(input('Bus 1 volume')).toHaveValue('50')
  await expect.poll(level).toBeCloseTo(-24.0,1)
  await send([0xb1,55,127],[0xb1,55,0])
  await expect(button('Play')).toBeEnabled()
  await click('Undo')
  await expect(input('Bus 1 volume')).toHaveValue('100')
  await click('Remove Ch 2 · CC 15')
  await expect(button('Remove Ch 2 · CC 15')).toHaveCount(0)
  await click('MIDI Learn')
  expect(await page.evaluate(()=>(window as unknown as Probe).inputs[1].closed)).toBe(1)
  await send([0x91,44,20])
  await expect(button('Play')).toBeEnabled()
})

test('relative encoders preview CC changes, preserve the previous binding on cancel and move from recovered values',async({page},info)=>{
  await setup(page,320)
  const {button,click,input,send,connect}=helpers(page)
  const cc=(v:number)=>[0xb1,20,v]
  const volume=input('Strip 1 volume')
  const mode=input('MIDI input mode')
  await connect()
  await mode.selectOption('relative')
  await click('Learn control')
  await send([0xb0,20,4],[0x91,20,90])
  await expect(button('Assign encoder')).toHaveCount(0)
  await send(cc(65),[0xb1,18,63])
  await expect(page.getByText('Ch 2 · CC 20 · Value 65 → +1%')).toBeVisible()
  await expect(button('Assign encoder')).toBeInViewport({ratio:.95})
  await expect(button('Cancel learn')).toBeInViewport({ratio:.95})
  await input('Encoder format').selectOption('signed')
  await expect(page.getByText(/Value 65 → -1%/)).toBeVisible()
  await input('Encoder step').selectOption('2')
  await input('Reverse direction').check()
  await expect(page.getByText('One step up sends 65. One step down sends 1.')).toBeVisible()
  await send(cc(4))
  await expect(page.getByText(/Value 4 → -2%/)).toBeVisible()
  await input('Use device acceleration').check()
  await expect(page.getByText(/Value 4 → -8%/)).toBeVisible()
  await expect(volume).toHaveValue('100')
  await expect(button('Remove Ch 2 · CC 20')).toHaveCount(0)
  await expect(mode).toBeDisabled()
  expect(await page.locator('.inspector').evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1)
  await page.screenshot({path:info.outputPath('encoder-setup.png')})
  await click('Assign encoder')
  await expect(page.getByText(/Sign-magnitude · 2% · reversed · accelerated/)).toBeVisible()
  await page.waitForTimeout(325)
  await send(cc(4),cc(1))
  await expect(volume).toHaveValue('90')
  await click('Undo')
  await expect(volume).toHaveValue('100')
  await click('Redo')
  await expect(volume).toHaveValue('90')
  await expect(button('Learn control')).toBeEnabled()
  await click('Learn control')
  await send([0xb1,21,1])
  await expect(button('Assign encoder')).toBeVisible()
  await click('Cancel learn')
  await send([0xb1,21,4],cc(65))
  await expect(volume).toHaveValue('92')
  await input('MIDI target control').selectOption({label:'Mute'})
  await expect(mode).toHaveCount(0)
  await expect(button('Export')).toBeEnabled()
  await page.reload()
  await connect()
  await expect(mode).toHaveValue('relative')
  await expect(input('Encoder step')).toHaveValue('2')
  await expect(input('Reverse direction')).toBeChecked()
  await expect(input('Use device acceleration')).toBeChecked()
  await send(cc(1))
  await expect(volume).toHaveValue('90')
  await click('Undo')
  await expect(volume).toHaveValue('92')
  await expect(button('Learn control')).toBeEnabled()
  await send(cc(2))
  await expect(volume).toHaveValue('88')
})

test('absolute CC feedback is opt-in, tracks undo, ignores echoes and releases the output',async({page})=>{
  await setup(page,360)
  const {input,connect,learn,click,button}=helpers(page)
  const wire=()=>page.evaluate(()=>(window as unknown as Probe).feedback)
  await connect()
  await learn('Volume',[177,7,30])
  await click('Find feedback outputs')
  await input('Feedback output').selectOption('0')
  expect(await wire()).toEqual([])
  await click('Send fader positions')
  await expect.poll(wire).toEqual([[177,7,127]])
  await input('Strip 1 volume').press('Home')
  await expect(input('Strip 1 volume')).toHaveValue('0')
  await expect.poll(wire).toEqual([[177,7,127],[177,7,0]])
  await click('Undo')
  await expect(input('Strip 1 volume')).toHaveValue('100')
  await expect.poll(async()=>(await wire()).at(-1)).toEqual([177,7,127])
  await click('Redo')
  await expect(input('Strip 1 volume')).toHaveValue('0')
  await expect.poll(wire).toEqual([[177,7,127],[177,7,0],[177,7,127],[177,7,0]])
  await page.waitForTimeout(220)
  expect((await wire()).length).toEqual(4)
  await page.evaluate(()=>(window as unknown as Probe).output.unplug())
  await expect(page.getByText('Feedback output disconnected.')).toBeVisible()
  expect(await page.evaluate(()=>(window as unknown as Probe).output.closed)).toBe(1)
  await expect(button('Learn control')).toBeEnabled()
})

for(const notify of [true,false]) test('absolute response follows a stable controller across discovery and requires explicit reconnect after replacement, event='+notify,async({page})=>{
  await setup(page,320)
  const {click,input,send,connect,button}=helpers(page)
  await connect()
  const cc=(n:number)=>[0xb1,7,n]
  await click('Learn control')
  await send(cc(35))
  const response=input('Response Ch 2 · CC 7')
  await response.selectOption('fine')
  await page.evaluate(()=>(window as unknown as Probe).refresh(false))
  await expect(input('Mixer MIDI input')).toHaveValue('chosen')
  await expect(button('Disconnect mixer')).toBeVisible()
  await page.waitForTimeout(330)
  await send(cc(127),cc(90),cc(64))
  const volume=input('Strip 1 volume')
  await expect(volume).toHaveValue('25')
  await click('Undo')
  await expect(volume).toHaveValue('100')
  await page.evaluate(notify=>{
    const midi=window as unknown as Probe
    midi.refresh(true,notify)
    for (const value of [127,80,32]) midi.inputs[1].send([0xb1,7,value])
  },notify)
  await expect(volume).toHaveValue('100')
  await expect(page.getByText(/MIDI input disconnected/)).toBeVisible()
  await click('Find MIDI inputs')
  await expect(input('Mixer MIDI input')).toHaveValue('chosen')
  await expect(button('Connect mixer')).toBeVisible()
  await click('Connect mixer')
  await expect(response).toHaveValue('fine')
  expect(await page.locator('.inspector').evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true)
})

test('test MIDI input reports all channels and mapped targets without touching the mix',async({page})=>{
  await setup(page,320)
  const {button,click,input,send,connect,learn}=helpers(page)
  await connect()
  await learn('Mute',[0x91,60,10])
  await send([0x81,60,0])
  await click('Check MIDI input')
  await expect(button('Learn control')).toBeDisabled()
  await send([0xe1,0,96])
  await expect(page.getByText(/Ch 2 · Pitch bend · \+4096/)).toBeVisible()
  await send([0xd1,84])
  await expect(page.getByText(/Ch 2 · Channel pressure · 84/)).toBeVisible()
  await send([0xb0,21,55])
  await expect(page.getByText('Ch 1 · CC 21 · Value 55 · Filtered channel')).toBeVisible()
  await send([0x91,60,90])
  await expect(page.getByText(/Ch 2 · Note 60 · Value 90 .*Mute/)).toBeVisible()
  await expect(input('Mixer MIDI channel')).toBeDisabled()
  await click('End MIDI check')
  await send([0x91,60,90],[0x81,60,0])
  await expect(button('Strip 1 mute')).toHaveAttribute('aria-pressed','false')
  await send([0x91,60,90])
  await expect(button('Strip 1 mute')).toHaveAttribute('aria-pressed','true')
  await click('Undo')
  await expect(button('Strip 1 mute')).toHaveAttribute('aria-pressed','false')
  await click('Check MIDI input')
  await page.evaluate(()=>{
    const {inputs}=window as unknown as Probe
    inputs[1].send([0x81,60,0])
    inputs[1].send([0x91,60,85])
    inputs[1].unplug()
  })
  await expect(page.getByText(/MIDI input disconnected/)).toBeVisible()
  await page.evaluate(()=>new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))))
  await expect(page.getByText(/Note 60 · Value 85/)).toHaveCount(0)
  await expect(button('Strip 1 mute')).toHaveAttribute('aria-pressed','false')
})

test('a changed input can copy reviewed mixer controls without transport, switches or motor feedback',async({page})=>{
  await setup(page,320)
  const {click,input,send,connect,button,learn}=helpers(page)
  await connect()
  await click('Learn control')
  await send([0xb1,7,35])
  await input('Response Ch 2 · CC 7').selectOption('fine')
  await learn('Mute',[0x91,60,10])
  await input('MIDI target strip').selectOption('transport')
  await learn('Play / pause',[0x91,61,10])
  await click('Disconnect mixer')
  await click('Find MIDI inputs')
  await input('Mixer MIDI input').selectOption('ignored')
  await click('Connect mixer')
  await page.getByText('Copy controls from another input').click()
  await input('Saved input layout').selectOption('0')
  await expect(page.getByText(/2 skipped/)).toBeVisible()
  await expect(button('Remove Ch 2 · CC 7')).toHaveCount(0)
  expect(await page.locator('.inspector').evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true)
  await click('Copy these controls')
  await expect(input('Response Ch 2 · CC 7')).toHaveValue('fine')
  await expect(button('Remove Ch 2 · Note 60')).toHaveCount(0)
  await expect(button('Remove Ch 2 · Note 61')).toHaveCount(0)
  await page.waitForTimeout(330)
  await page.evaluate(()=>{
    const input=(window as unknown as Probe).inputs[0]
    input.send([0x91,61,120])
    input.send([0xb1,7,25])
  })
  await expect(page.getByText(/Pickup .*25 → 127/)).toBeVisible()
  await expect(input('Strip 1 volume')).toHaveValue('100')
  await page.evaluate(()=>{
    const input=(window as unknown as Probe).inputs[0]
    input.send([0xb1,7,127])
    input.send([0xb1,7,64])
  })
  await expect(input('Strip 1 volume')).toHaveValue('25')
  expect(await page.evaluate(()=>(window as unknown as Probe).feedback)).toEqual([])
  await click('Undo')
  await expect(input('Strip 1 volume')).toHaveValue('100')
  await click('Disconnect mixer')
  await click('Find MIDI inputs')
  await input('Mixer MIDI input').selectOption('chosen')
  await click('Connect mixer')
  await expect(button('Remove Ch 2 · Note 61')).toBeVisible()
})

test('a blocked MIDI discovery releases Learn and a late reply cannot replace the retry',async({page})=>{
  await page.clock.install()
  await page.addInitScript(()=>{
    let first=true
    Object.defineProperty(navigator,'requestMIDIAccess',{value:async()=>{
      const input=Object.assign(new EventTarget(),{id:first?'stale':'current',name:'MIDI',state:'connected'})
      const devices=Object.assign(new EventTarget(),{inputs:new Map([[input.id,input]])})
      if(!first)return devices
      first=false
      return new Promise(resolve=>window.addEventListener('late-midi',()=>resolve(devices),{once:true}))
    }})
  })
  await page.goto('/')
  const {button,click,input}=helpers(page)
  await click('Mixer and recording settings')
  await click('MIDI Learn')
  await click('Find MIDI inputs')
  await expect(button('Requesting access…')).toBeDisabled()
  await page.clock.fastForward(13000)
  await expect(button('Find MIDI inputs')).toBeEnabled({timeout:2000})
  await expect(page.getByText(/MIDI discovery timed out/)).toBeVisible()
  await click('Find MIDI inputs')
  await expect(input('Mixer MIDI input')).toHaveValue('current')
  await page.evaluate(()=>window.dispatchEvent(new Event('late-midi')))
  await expect(input('Mixer MIDI input')).toHaveValue('current')
})

test('pagehide retires the learned controller before a queued note can edit the mix',async({page})=>{
  await setup(page,390)
  const {connect,learn,send,button}=helpers(page)
  await connect()
  await learn('Mute',[0x91,60,10])
  await send([0x81,60,0])
  await page.evaluate(()=>{
    window.dispatchEvent(new Event('pagehide'))
    const {inputs}=window as unknown as Probe
    inputs[1].send([0x91,60,100])
  })
  await expect(button('Find MIDI inputs')).toBeEnabled({timeout:2000})
  await expect(button('Strip 1 mute')).toHaveAttribute('aria-pressed','false')
  expect(await page.evaluate(()=>(window as unknown as Probe).inputs[1].closed)).toBe(1)
})
