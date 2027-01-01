import {installSyntheticMicrophone} from './syntheticMicrophone'
import {expect,test,type Page} from '@playwright/test'
import {readFile} from 'node:fs/promises'
import {unpack} from '../archive'

const button=(p:Page,name:string)=>p.getByRole('button',{name,exact:true})
const go=(p:Page,name:string)=>button(p,name).click()
const events=(p:Page)=>p.evaluate(()=>(window as unknown as {wire:number[][]}).wire)
async function start(p:Page){
  await go(p,'Instruments & drums')
  await p.getByLabel('Note length').selectOption('16')
  await go(p,'C4 step 1')
  await p.getByRole('dialog',{name:'Instruments',exact:true}).getByRole('button',{name:'Add track',exact:true}).click()
  await expect(p.locator('.audio-clip')).toHaveCount(1)
  await go(p,'Session options')
  await go(p,'Hardware routing')
  await go(p,'Find MIDI outputs')
  await p.getByLabel('MIDI output',{exact:false}).selectOption('0')
  await p.getByLabel('Send sync').selectOption('transport')
  await p.getByLabel('First MIDI channel').selectOption('5')
  await p.getByLabel('Transpose').selectOption('3')
  await p.getByLabel('Program').selectOption('74')
  await p.getByLabel(/MIDI only/).check()
}

for(const packaged of [false,true])test((packaged?'USB':'Web MIDI')+' output follows the actual transport, panic, export and port loss',async({page:p,baseURL},info)=>{
  const origin='https://appassets.androidplatform.net'
  if(packaged) await p.route('**/*',async route=>{
    const url=new URL(route.request().url())
    if(url.origin!==origin||route.request().method()!=='GET') return route.abort()
    const response=await p.request.get(baseURL+url.pathname)
    const headers=response.headers()
    // Allow the synthetic origin to consume the in-memory module only in
    // this fixture. Normal browser and APK headers remain unchanged.
    if(info.project.name==='chromium' && url.pathname==='/'){
      headers['content-security-policy']=headers['content-security-policy']
        .replace("script-src 'self'","script-src 'self' blob:")
    }
    await route.fulfill({response,headers,body:await response.body()})
  })
  await p.setViewportSize({width:320,height:680})
  // Chromium's worklet loader bypasses Playwright's page.route. Supply
  // the same worklet bytes through the intercepted main frame.
  if(packaged && info.project.name==='chromium') await p.addInitScript(()=>{
    const native=Worklet.prototype.addModule
    Worklet.prototype.addModule=async function(url,options){
      const local=URL.createObjectURL(await (await fetch(url)).blob())
      try{await native.call(this,local,options)}finally{URL.revokeObjectURL(local)}
    }
  })
  await p.addInitScript(packaged=>{
    const wire:number[][]=[]
    const port=Object.assign(new EventTarget(),{
      state:'connected',name:'Test Synth',open:async()=>{},close:async()=>{},
      send:(data:number[])=>wire.push([...data]),clear:()=>wire.push([-1])
    })
    const usb:NonNullable<Window['OpenStudioMidiOut']>={
      onmessage:null,
      postMessage(text){
        const {op,packet,id}=JSON.parse(text)
        const reply=(type:string)=>usb.onmessage?.(new MessageEvent('message',{data:JSON.stringify({id,type,ports:[{key:'out-1',name:'Test Synth'}]})}))
        if(op==='list'){Object.assign(window,{unplug:()=>reply('closed')});reply('list')}
        if(op==='open') reply('ready')
        if(op==='write' && packet!=='keep') wire.push(packet==='clear'?[-1]:packet.split('/').slice(1).map(Number))
      }
    }
    const second:number[][]=[]
    const other=Object.assign(new EventTarget(),{
      id:'out-2',state:'connected',name:'MPE Synth',open:async()=>{},close:async()=>{},
      send:(data:number[])=>second.push([...data]),clear:()=>second.push([-1])
    })
    const extra:typeof usb={
      onmessage:null,
      postMessage(text){
        const {op,packet,id}=JSON.parse(text)
        const ports=[{key:'out-1',name:'Test Synth'},{key:'out-2',name:'MPE Synth'}]
        const reply=(type:string)=>extra.onmessage?.(new MessageEvent('message',{data:JSON.stringify({id,type,ports})}))
        if(op==='list'){Object.assign(window,{removeSecond:()=>reply('closed')});reply('list')}
        if(op==='open') reply('ready')
        if(op==='write' && packet!=='keep') second.push(packet==='clear'?[-1]:packet.split('/').slice(1).map(Number))
      }
    }
    Object.assign(window,{second,removeSecond:()=>{other.state='disconnected';other.dispatchEvent(new Event('statechange'))}})
    if(packaged){window.OpenStudioMidiOut=usb;window.OpenStudioMidiOut2=extra}
    Object.defineProperty(navigator,'requestMIDIAccess',{configurable:true,value:async(options:MIDIOptions)=>{
      if(options.sysex || options.software || packaged) throw Error('Unexpected access')
      return {outputs:new Map<string,unknown>([['device-a',port],['out-2',other]])}
    }})
    Object.assign(window,{wire,unplug:()=>{port.state='disconnected';port.dispatchEvent(new Event('statechange'))}})
  },packaged)
  await p.goto(packaged?origin:'/')
  await start(p)
  expect(await p.getByRole('dialog').evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1)
  await p.screenshot({path:info.outputPath('routing.png')})
  await go(p,'Apply routing')
  await expect(button(p,'Active hardware routing')).toBeVisible()
  expect(await events(p)).toEqual([])
  await go(p,'Play')
  await expect.poll(async()=> (await events(p)).some(d=>d[0]===148)).toBe(true)
  await expect.poll(async()=> (await events(p)).filter(d=>d[0]===248).length).toBeGreaterThan(4)
  const stream=await events(p)
  expect(stream).toContainEqual([250])
  expect(stream).toContainEqual([196,73])
  expect(stream.find(d=>d[0]===148)?.[1]).toEqual(63)
  await go(p,'MIDI panic')
  await expect(button(p,'Play')).toBeEnabled()
  expect(await events(p)).toContainEqual([252])
  expect(await events(p)).toContainEqual([180,120,0])
  const previous=await events(p)
  if(!packaged){
    await go(p,'Export')
    const saved=p.waitForEvent('download')
    await go(p,'Editable project · ZIP')
    const bytes=await readFile(await (await saved).path())
    expect(bytes.includes(Buffer.from('Test Synth'))).toBe(false)
    const {doc}=await unpack(new Blob([bytes]))
    expect(doc.tracks[0].clips[0].pattern?.notes[0].pitch).toBe(60)
    expect(await events(p)).toEqual(previous)
  }
  await go(p,'Active hardware routing')
  await p.getByLabel('Output slot').selectOption('1')
  await go(p,'Find MIDI outputs')
  const output=p.getByLabel('MIDI output',{exact:false})
  await expect(output.locator('option')).toHaveCount(2)
  await output.selectOption('0')
  const selectedTrack=p.getByRole('combobox',{name:'Instrument track',exact:true}).locator('option:checked')
  await p.getByLabel('Voice mode').selectOption('upper')
  await expect(selectedTrack).toHaveText(/ · MPE upper$/)
  await p.getByLabel('Voice mode').selectOption('lower')
  await expect(selectedTrack).toHaveText(/ · MPE lower$/)
  await p.getByLabel('MPE member channels').selectOption('3')
  await go(p,'Apply routing')
  const other=()=>p.evaluate(()=>(window as unknown as {second:number[][]}).second)
  await go(p,'Play')
  await expect.poll(async()=> (await other()).some(d=>d[0]===145&&d[1]===60)).toBe(true)
  expect(await other()).toContainEqual([209,0])
  expect(await other()).toContainEqual([177,74,64])
  expect((await other()).some(d=>d[0]===248)).toBe(false)
  expect((await events(p)).slice(previous.length).some(d=>d[0]===148&&d[1]===63)).toBe(true)
  await p.evaluate(()=>(window as unknown as {removeSecond:()=>void}).removeSecond())
  await expect(button(p,'Play')).toBeEnabled()
  await expect(button(p,'Active hardware routing')).toBeVisible()
  expect((await events(p)).slice(previous.length)).toContainEqual([180,123,0])
  await p.evaluate(()=>(window as unknown as {unplug:()=>void}).unplug())
  await expect(button(p,'Active hardware routing')).toHaveCount(0)
  await expect(p.getByText(/MIDI output disconnected/)).toBeVisible()
  if(packaged) await p.unrouteAll({behavior:'wait'})
  if(packaged) return
  await p.reload()
  await expect(p.locator('.audio-clip')).toHaveCount(1)
  await expect(button(p,'Active hardware routing')).toHaveCount(0)
})

for(const interrupt of ['','pagehide','delayed start','delayed pulse'])test(interrupt?'MIDI clock rejects queued pulses after '+interrupt:'receive two external clock speeds, import as one edit, undo, redo and reopen',async({page:p})=>{
  await p.setViewportSize({width:360,height:760})
  await p.goto('/')
  await p.evaluate(()=>{
    const port=Object.assign(new EventTarget(),{name:'Clock source',state:'connected',open:async()=>{},close:async()=>{}})
    Object.defineProperty(navigator,'requestMIDIAccess',{configurable:true,value:async()=>({inputs:new Map([['clock',port]])})})
    Object.assign(window,{cycle:(pause:string)=>{
      const instant=performance.now()-1100
      const send=(code:number,ms:number)=>{
        const e=Object.assign(new Event('midimessage'),{data:Uint8Array.of(code)})
        Object.defineProperty(e,'timeStamp',{value:instant+ms})
        port.dispatchEvent(e)
      }
      send(250,0)
      for(let i=0;i<=48;i++) {
        if((pause==='delayed start' && i===0)||(pause==='delayed pulse' && i===1)){
          const now=Date.now()
          Date.now=()=>now+(i===0?30000:1500)
        }
        send(248,Math.min(i,24)*25+Math.max(0,i-24)*20)
      }
      send(252,1090)
    }})
  })
  await go(p,'Session options')
  await go(p,'Tempo map')
  await go(p,'Capture MIDI clock')
  await go(p,'Find clock inputs')
  await p.getByLabel('Measure every').selectOption('1')
  await go(p,'Listen for clock')
  await expect(p.getByText('Waiting for clock pulses…')).toBeVisible()
  await p.waitForFunction(()=>performance.now()>1200)
  if(interrupt==='pagehide')await p.evaluate(()=>window.dispatchEvent(new Event('pagehide')))
  await p.evaluate(mode=>(window as unknown as {cycle:(mode:string)=>void}).cycle(mode),interrupt)
  if(interrupt){
    await expect(button(p,'Find clock inputs')).toBeVisible()
    await expect(button(p,'Apply clock at playhead')).toHaveCount(0)
    if(interrupt==='delayed start')await expect(p.getByText(/No MIDI clock received/)).toBeVisible()
    if(interrupt==='delayed pulse')await expect(p.getByText(/Clock stopped/)).toBeVisible()
    return
  }
  await expect(p.getByText(/2 quarter notes · 111.1 BPM/)).toBeVisible()
  await expect(p.getByText(/3 markers/)).toBeVisible()
  await go(p,'Apply clock at playhead')
  await expect(p.getByLabel('Current BPM')).toHaveText('100')
  await go(p,'Undo')
  await expect(p.getByLabel('Current BPM')).toHaveCount(0)
  await expect(p.getByLabel('Tempo in beats per minute')).toHaveValue('120')
  await go(p,'Redo')
  await expect(p.getByLabel('Current BPM')).toHaveText('100')
  await p.reload()
  await expect(p.getByLabel('Current BPM')).toHaveText('100')
})

test('hardware audio pair choices respect the output count and clear on device change',async({page:p})=>{
  await p.setViewportSize({width:360,height:740})
  await p.goto('/')
  await p.evaluate(()=>{
    Object.defineProperty(AudioDestinationNode.prototype,'maxChannelCount',{configurable:true,get:()=>6})
    Object.defineProperty(navigator,'requestMIDIAccess',{configurable:true,value:async()=>({outputs:new Map()})})
  })
  await go(p,'Session options')
  await go(p,'Hardware routing')
  await go(p,'Find MIDI outputs')
  await expect(p.getByText(/No MIDI outputs found/)).toBeVisible()
  await go(p,'Follow')
  await expect(p.getByText(/No MIDI outputs found/)).toHaveCount(0)
  await go(p,'Audio pairs')
  await expect(p.getByText(/No MIDI outputs found/)).toHaveCount(0)
  await go(p,'Check audio outputs')
  await p.getByLabel('Metronome output').selectOption('2')
  await go(p,'Apply routing')
  await go(p,'Active hardware routing')
  await go(p,'Audio pairs')
  await expect(p.getByLabel('Metronome output')).toHaveValue('2')
  await go(p,'Close')
  await p.evaluate(()=>navigator.mediaDevices.dispatchEvent(new Event('devicechange')))
  await expect(button(p,'Active hardware routing')).toHaveCount(0)
  await expect(p.getByText(/Audio pairs cleared/)).toBeVisible()
})

test('clock follow waits at cursor, plays external notes, stops and fails closed on a missing clock',async({page:p})=>{
  await p.setViewportSize({width:360,height:790})
  await p.goto('/')
  await p.evaluate(()=>{
    const input=Object.assign(new EventTarget(),{id:'in',name:'Sequencer',state:'connected',open:async()=>{},close:async()=>{}})
    const wire:number[][]=[]
    const output=Object.assign(new EventTarget(),{id:'out',name:'Synth',state:'connected',send:(d:number[])=>wire.push(d),
      clear(){},open:async()=>{},close:async()=>{}})
    const access=Object.assign(new EventTarget(),{inputs:new Map([['in',input]]),outputs:new Map([['out',output]])})
    Object.defineProperty(navigator,'requestMIDIAccess',{value:async()=>access})
    Object.assign(window,{replaceClock:()=>{
      access.inputs.set('in',Object.assign(new EventTarget(),{id:'in',name:'Replacement',state:'connected',open:async()=>{},close:async()=>{}}))
      access.dispatchEvent(new Event('statechange'))
    }})
    const send=(n:number)=>input.dispatchEvent(Object.assign(new Event('midimessage'),{data:Uint8Array.of(n)}))
    let timer=0
    Object.assign(window,{wire,remote:(command:number)=>{
      clearInterval(timer)
      if(command) send(command)
      if(command===250||command===251) timer=window.setInterval(()=>send(248),25)
    }})
  })
  const remote=(command:number)=>p.evaluate(c=>(window as unknown as {remote(n:number):void}).remote(c),command)
  await start(p)
  await go(p,'Follow')
  await go(p,'Find sync inputs')
  await p.getByLabel('Follow MIDI input').selectOption('in')
  await expect(button(p,'Apply routing')).toBeDisabled()
  await go(p,'MIDI & sync')
  await p.getByLabel('Send sync').selectOption('off')
  await go(p,'Apply routing')
  await go(p,'Play')
  await expect(p.getByText(/Waiting for MIDI Start/)).toBeVisible()
  const initial=(await events(p)).length
  await p.evaluate(()=>{
    const now=Date.now
    try{
      Date.now=()=>now()+30001
      ;(window as unknown as {remote(n:number):void}).remote(250)
    }finally{ Date.now=now }
  })
  await expect(p.getByText(/No MIDI clock received/)).toBeVisible()
  await remote(0)
  await expect(button(p,'Play')).toBeEnabled()
  expect((await events(p)).slice(initial).some(d=>d[0]===148)).toBe(false)
  for(const command of [250,251]){
    await go(p,'Play')
    await expect(p.getByText(/Waiting for MIDI Start/)).toBeVisible()
    const before=(await events(p)).length
    await p.waitForTimeout(120)
    expect(await events(p)).toHaveLength(before)
    await remote(command)
    await expect.poll(async()=> (await events(p)).slice(before).some(d=>d[0]===148)).toBe(true)
    await expect(p.getByText(/External · .* BPM/)).toBeVisible()
    await remote(command===250?252:0)
    await expect(button(p,'Play')).toBeEnabled()
    expect(await events(p)).toContainEqual([132,63,0])
  }
  await expect(p.getByText(/Lost external MIDI clock/)).toBeVisible()
  await go(p,'Play')
  await expect(p.getByText(/Waiting for MIDI Start/)).toBeVisible()
  await p.evaluate(()=>(window as unknown as {replaceClock():void}).replaceClock())
  await expect(p.getByText(/clock input disconnected or replaced/)).toBeVisible()
  await expect(button(p,'Play')).toBeEnabled()
  await go(p,'Play')
  await expect(p.getByText(/Clock input changed/)).toBeVisible()
  await expect(button(p,'Play')).toBeEnabled()
  await go(p,'Active hardware routing')
  await go(p,'Follow')
  await go(p,'Locate from sequencer')
  await expect(p.getByRole('dialog').getByText(/Clock input changed/)).toBeVisible()
  await go(p,'Find sync inputs')
  await expect(p.getByLabel('Follow MIDI input').locator('option:checked')).toContainText('Sequencer')
  await go(p,'Use Replacement')
  await expect(p.getByLabel('Follow MIDI input').locator('option:checked')).toHaveText('Replacement')
  await go(p,'Apply routing')
  await go(p,'Play')
  await expect(p.getByText(/Waiting for MIDI Start/)).toBeVisible()
  await go(p,'Stop')
  await expect(button(p,'Play')).toBeEnabled()
  expect((await events(p)).some(d=>d[0]===248)).toBe(false)
})

test('per-note pressure, pitch and slide survive local history and reopening a pattern',async({page:p})=>{
  await p.setViewportSize({width:350,height:800})
  await p.goto('/')
  await go(p,'Instruments & drums')
  await go(p,'C4 step 1')
  const edit=async()=>{
    await go(p,'MIDI')
    await go(p,'Per-note expression · MPE')
  }
  await edit()
  await p.getByLabel('MPE bend').press('End')
  await p.getByLabel('MPE pressure').press('End')
  await p.getByLabel('MPE slide').press('Home')
  await go(p,'Apply expression')
  await go(p,'Undo pattern change')
  await edit()
  await expect(p.getByLabel('MPE pressure')).toHaveValue('0')
  await p.getByRole('dialog',{name:'MIDI'}).getByRole('button',{name:'Cancel',exact:true}).click()
  await go(p,'Close MIDI')
  await go(p,'Redo pattern change')
  await p.getByRole('dialog',{name:'Instruments',exact:true}).getByRole('button',{name:'Add track',exact:true}).click()
  await expect(p.locator('.audio-clip')).toHaveCount(1)
  await p.reload()
  await p.locator('.audio-clip').click()
  await go(p,'More edits')
  await go(p,'Edit pattern')
  await edit()
  await expect(p.getByLabel('MPE bend')).toHaveValue('8191')
  await expect(p.getByLabel('MPE pressure')).toHaveValue('127')
  await expect(p.getByLabel('MPE slide')).toHaveValue('0')
})

test('Follow journals a microphone take, honors external Stop and recovers a second interrupted take',async({page:p,browserName})=>{
  await p.setViewportSize({width:360,height:790})
  await p.goto('/')
  if(browserName==='webkit')await p.evaluate(installSyntheticMicrophone)
  await p.evaluate(()=>{
    const input=Object.assign(new EventTarget(),{id:'in',name:'Drum machine',state:'connected',open:async()=>{},close:async()=>{}})
    Object.defineProperty(navigator,'requestMIDIAccess',{value:async()=>({inputs:new Map([['in',input]])})})
    let timer=0,tick=0
    const send=(n:number)=>{
      const msg=Object.assign(new Event('midimessage'),{data:Uint8Array.of(n)})
      if(n===248) Object.defineProperty(msg,'timeStamp',{value:tick+=25})
      input.dispatchEvent(msg)
    }
    Object.assign(window,{clock:(command:number)=>{
      clearInterval(timer)
      send(command)
      tick=performance.now()
      if(command===250) timer=window.setInterval(()=>send(248),25)
    }})
  })
  const remote=(command:number)=>p.evaluate(c=>(window as unknown as {clock(n:number):void}).clock(c),command)
  await go(p,'Session options')
  await go(p,'Hardware routing')
  await go(p,'Follow')
  await go(p,'Find sync inputs')
  await p.getByLabel('Follow MIDI input').selectOption('in')
  const mode=p.getByLabel('Playback speed',{exact:true})
  await expect(mode).toHaveValue('pitch')
  await mode.selectOption('tape')
  await mode.selectOption('pitch')
  await go(p,'Apply routing')
  const arm=async()=>{
    await go(p,'Record take')
    await expect(p.getByText(/Waiting for MIDI Start/)).toBeVisible()
    const at=await p.locator('.clock').innerText()
    await p.waitForTimeout(250)
    expect(await p.locator('.clock').innerText()).toBe(at)
    await remote(250)
    await expect(p.getByText(/External · 100.0 BPM/)).toBeVisible()
    await expect.poll(()=>p.locator('.clock').innerText()).not.toBe(at)
    await p.waitForTimeout(600)
  }
  await arm()
  await remote(252)
  const clips=p.locator('.audio-clip')
  await expect(clips).toHaveCount(1)
  await go(p,'Undo')
  await expect(clips).toHaveCount(0)
  await go(p,'Redo')
  await expect(clips).toHaveCount(1)
  await arm()
  await p.reload()
  await expect(p.getByText(/interrupted recording was recovered/)).toBeVisible()
  await expect(p.getByRole('alert')).toContainText(/of local audio through block [1-9]/)
  await expect(clips).toHaveCount(2)
  await p.reload()
  await expect(clips).toHaveCount(2)
  await expect(button(p,'Active hardware routing')).toHaveCount(0)
})

for(const mode of ['Web MIDI','Android USB','same-ID input replacement','pagehide during open']) test('live thru with '+mode+' releases held keys and retires callbacks',async({page:p,baseURL})=>{
  const usb=mode==='Android USB'
  const origin='https://appassets.androidplatform.net'
  if(usb) await p.route('**/*',async route=>{
    const url=new URL(route.request().url())
    if(url.origin!==origin || route.request().method()!=='GET') return route.abort()
    await route.fulfill({response:await p.request.get(baseURL+url.pathname)})
  })
  await p.addInitScript(({usb,replace,stall})=>{
    const wire:number[][]=[]
    const input=Object.assign(new EventTarget(),{state:'connected',id:'keyboard',name:'Keys',open:async()=>{
      if(stall)await new Promise<void>(resolve=>window.addEventListener('finish-open',()=>resolve(),{once:true}))
    },close:async()=>{}})
    if(stall){
      const open=input.open
      input.open=()=>{document.body.dataset.opening='true';return open()}
    }
    const output=Object.assign(new EventTarget(),{state:'connected',id:'receiver',name:'Synth',open:async()=>{},close:async()=>{},
      send:(bytes:number[])=>wire.push(bytes),clear:()=>{}})
    const access=Object.assign(new EventTarget(),{inputs:new Map([[input.id,input]]),outputs:new Map([[output.id,output]])})
    Object.assign(window,{wire,playKeys:(bytes:number[])=>input.dispatchEvent(Object.assign(new Event('midimessage'),{data:Uint8Array.from(bytes)})),
      removeKeys:()=>{
        if(replace){
          access.inputs.set(input.id,Object.assign(new EventTarget(),{id:input.id,name:input.name,state:'connected',open:async()=>{},close:async()=>{}}))
          access.dispatchEvent(new Event('statechange'))
        }else{input.state='disconnected';input.dispatchEvent(new Event('statechange'))}
      }})
    Object.defineProperty(navigator,'requestMIDIAccess',{value:async()=>access})
    if(usb) for(const incoming of [true,false]){
      const bridge:NonNullable<Window['OpenStudioMidiOut']>={onmessage:null,postMessage(text){
        const {op,packet,id}=JSON.parse(text)
        const reply=(type:string,bytes?:number[])=>bridge.onmessage?.(new MessageEvent('message',{data:JSON.stringify({
          type,id,ports:[{key:incoming?'key-1':'out-2',name:incoming?'Keys':'Synth'}],bytes,age:0,
        })}))
        if(op==='list') reply('list')
        if(op==='open') {
          if(incoming) Object.assign(window,{playKeys:(b:number[])=>reply('data',b),removeKeys:()=>reply('closed')})
          reply('ready')
        }
        if(op==='write' && packet.includes('/')) wire.push(packet.split('/').slice(1).map(Number))
      }}
      window[incoming?'OpenStudioMidi':'OpenStudioMidiOut']=bridge
    }
  },{usb,replace:mode==='same-ID input replacement',stall:mode==='pagehide during open'})
  await p.setViewportSize({width:360,height:780})
  await p.goto(usb?origin+'/':'/')
  await go(p,'Session options')
  await go(p,'Hardware routing')
  await go(p,'Thru')
  await go(p,'Find thru devices')
  await p.getByLabel('Destination channel').selectOption('4')
  expect((await p.getByLabel('Destination channel').boundingBox())!.height).toBeGreaterThanOrEqual(44)
  await p.getByLabel('Thru transpose').selectOption('12')
  await go(p,'Start MIDI thru')
  if(mode==='pagehide during open'){
    await expect(p.locator('body')).toHaveAttribute('data-opening','true')
    await p.evaluate(()=>{
      window.dispatchEvent(new Event('pagehide'))
      window.dispatchEvent(new Event('finish-open'))
    })
    await p.evaluate(()=>(window as unknown as {playKeys(b:number[]):void}).playKeys([144,60,92]))
    expect(await events(p)).not.toContainEqual([147,72,92])
    await expect(button(p,'Start MIDI thru')).toHaveCount(0)
    await expect(button(p,'Stop MIDI thru')).toHaveCount(0)
    await expect(button(p,'Find thru devices')).toBeVisible()
    return
  }
  await expect(button(p,'Stop MIDI thru')).toBeVisible()
  const play=(bytes:number[])=>p.evaluate(b=>(window as unknown as {playKeys:(b:number[])=>void}).playKeys(b),bytes)
  await play([145,60,94]);await play([144,60,92]);await play([176,64,127]);await play([128,60,0])
  expect(await events(p)).toEqual([[147,72,92]])
  await p.evaluate(()=>(window as unknown as {removeKeys:()=>void}).removeKeys())
  await expect(button(p,'Find thru devices')).toBeVisible()
  const end=await events(p)
  expect(end).toContainEqual([131,72,0])
  expect(end).toContainEqual([179,123,0])
  await play([144,60,92])
  expect(await events(p)).toEqual(end)
})

for(const interrupt of ['','pagehide','timeout'])test(interrupt?'reject MIDI song position after '+interrupt:'use MIDI song position once while stopped and retire the listener before Follow',async({page:p})=>{
  await p.goto('/')
  await p.evaluate(()=>{
    const input=Object.assign(new EventTarget(),{id:'clock',name:'Clock',state:'connected',open:async()=>{},close:async()=>{}})
    Object.defineProperty(navigator,'requestMIDIAccess',{value:async()=>({inputs:new Map([['clock',input]])})})
    Object.assign(window,{mtc:(frame=6)=>[frame,16,32,48,64,80,96,112].forEach(part=>
      input.dispatchEvent(Object.assign(new Event('midimessage'),{data:Uint8Array.of(241,part)})))})
    Object.assign(window,{locate:(n:number)=>input.dispatchEvent(Object.assign(new Event('midimessage'),{data:Uint8Array.of(242,n,0)}))})
  })
  await go(p,'Instruments & drums')
  await go(p,'C4 step 1')
  await p.getByRole('dialog',{name:'Instruments',exact:true}).getByRole('button',{name:'Add track',exact:true}).click()
  await expect(p.locator('.audio-clip')).toHaveCount(1)
  await go(p,'Session options')
  await go(p,'Hardware routing')
  await go(p,'Follow')
  await go(p,'Find sync inputs')
  await p.getByLabel('Follow MIDI input').selectOption('clock')
  await go(p,'Locate from sequencer')
  await expect(p.getByText(/Move the stopped sequencer/)).toBeVisible()
  const position=(n:number)=>p.evaluate(a=>(window as unknown as {locate:(n:number)=>void}).locate(a),n)
  if(interrupt){
    const before=await p.locator('.clock').innerText()
    await p.evaluate(mode=>{
      if(mode==='pagehide')window.dispatchEvent(new Event('pagehide'))
      else {
        const now=Date.now()
        Date.now=()=>now+30001
      }
    },interrupt)
    await position(4)
    await expect(button(p,'Locate from sequencer')).toBeVisible()
    if(interrupt==='timeout')await expect(p.getByText(/No song position received/)).toBeVisible()
    await expect(p.getByText(/Cued to .*position 4/)).toHaveCount(0)
    expect(await p.locator('.clock').innerText()).toBe(before)
    return
  }
  await position(4)
  await expect(p.getByText(/Cued to .*position 4/)).toBeVisible()
  await position(1)
  await expect(p.getByText(/Cued to .*position 4/)).toBeVisible()
  await p.getByLabel('Locate by MIDI timecode').check()
  await go(p,'Locate from sequencer')
  await expect(p.getByText(/Run the timecode source/)).toBeVisible()
  await position(1)
  await p.evaluate(()=>(window as unknown as {mtc():void}).mtc())
  await expect(p.getByText('Cued to 00:00:00:06 · 24 fps')).toBeVisible()
  await p.evaluate(()=>(window as unknown as {mtc(n:number):void}).mtc(12))
  await expect(p.getByText('Cued to 00:00:00:06 · 24 fps')).toBeVisible()
  await go(p,'Apply routing')
  await expect(button(p,'Active hardware routing')).toBeVisible()
})

test('track output pins and interface trim survive routing review and stay session only',async({page:p})=>{
  await p.setViewportSize({width:360,height:740})
  await p.goto('/')
  await p.evaluate(()=>Object.defineProperty(AudioDestinationNode.prototype,'maxChannelCount',{configurable:true,get:()=>6}) && true)
  await go(p,'Instruments & drums')
  await go(p,'C4 step 1')
  await p.getByRole('dialog',{name:'Instruments',exact:true}).getByRole('button',{name:'Add track',exact:true}).click()
  await expect(p.locator('.audio-clip')).toHaveCount(1)
  await go(p,'Session options')
  await go(p,'Hardware routing')
  await go(p,'Audio pairs')
  await go(p,'Check audio outputs')
  await p.getByRole('combobox',{name:/^1 · /}).first().selectOption('custom')
  await p.getByLabel(/left output/).selectOption('6')
  await p.getByLabel(/right output/).selectOption('6')
  await expect(p.getByText(/Mono sum/)).toBeVisible()
  await p.getByLabel(/interface trim/).fill('-9')
  await p.getByLabel('Also send to Main 1–2').check()
  await go(p,'Apply routing')
  await go(p,'Active hardware routing')
  await go(p,'Audio pairs')
  await expect(p.getByLabel(/left output/)).toHaveValue('6')
  await expect(p.getByLabel(/interface trim/)).toHaveValue('-9')
  await expect(p.getByLabel('Also send to Main 1–2')).toBeChecked()
  await p.evaluate(()=>{navigator.mediaDevices.dispatchEvent(new Event('devicechange'))})
  await expect(p.getByText(/Devices changed. Check audio outputs/)).toBeVisible()
  await expect(p.getByLabel(/left output/)).toHaveCount(0)
  await go(p,'Apply routing')
  await expect(button(p,'Active hardware routing')).toHaveCount(0)
  await p.reload()
  await expect(p.locator('.audio-clip')).toHaveCount(1)
  await expect(button(p,'Active hardware routing')).toHaveCount(0)
})

test('disconnected output requires fresh discovery and review before using the replacement',async({page:p})=>{
  await p.setViewportSize({width:320,height:680})
  await p.addInitScript(()=>{
    const wire:number[][]=[]
    let opens=0
    function port(id:string) {
      return Object.assign(new EventTarget(),{id,state:'connected',name:id,
        open:async()=>{opens++},close:async()=>{},clear:()=>{},
        send:(data:number[])=>wire.push([...data])})
    }
    let current=port('Original')
    Object.defineProperty(navigator,'requestMIDIAccess',{configurable:true,value:async()=>({
      outputs:new Map([[current.id,current]])})})
    Object.assign(window,{wire,count:()=>opens,swap:()=>{
      const old=current
      current=port('Replacement')
      old.state='disconnected'
      old.dispatchEvent(new Event('statechange'))
    }})
  })
  const count=()=>p.evaluate(()=>(window as unknown as {count():number}).count())
  await p.goto('/')
  await start(p)
  await p.getByLabel('Voice mode').selectOption('mono')
  await p.getByLabel('Receiver bend range').selectOption('12')
  await go(p,'Apply routing')
  await expect(button(p,'Active hardware routing')).toBeVisible()
  await p.evaluate(()=>(window as unknown as {swap():void}).swap())
  await expect(p.getByText(/MIDI output disconnected/)).toBeVisible()
  await go(p,'Session options')
  await go(p,'Hardware routing')
  await p.getByText('1 · Original',{exact:true}).click()
  await expect(p.getByText(/Single voice ±12 st · Pressure and CC74/)).toBeVisible()
  await go(p,'Load route 1')
  await expect(p.getByLabel('Voice mode')).toHaveValue('mono')
  await expect(p.getByLabel('Receiver bend range')).toHaveValue('12')
  await expect(p.getByLabel('Send sync')).toHaveValue('transport')
  await expect(p.getByLabel('First MIDI channel')).toHaveValue('5')
  await expect(p.getByLabel('Program')).toHaveValue('74')
  await expect(p.getByLabel(/MIDI only/)).toBeChecked()
  await expect(button(p,'Apply routing')).toBeDisabled()
  await go(p,'Find MIDI outputs')
  await p.getByLabel('MIDI output').selectOption('0')
  await expect(button(p,'Apply routing')).toBeDisabled()
  await expect(p.getByText('Review · Replacement')).toBeVisible()
  await p.getByLabel('Use this replacement').check()
  await p.getByLabel('Receiver bend range').selectOption('24')
  await expect(button(p,'Apply routing')).toBeDisabled()
  await p.getByLabel('Use this replacement').check()
  await p.getByLabel('Transpose').selectOption('2')
  await expect(button(p,'Apply routing')).toBeDisabled()
  await p.getByLabel('Use this replacement').check()
  expect(await count()).toBe(1)
  await p.evaluate(()=>{navigator.mediaDevices.dispatchEvent(new Event('devicechange'))})
  await expect(button(p,'Apply routing')).toBeDisabled()
  await go(p,'Find MIDI outputs')
  await p.getByLabel('MIDI output').selectOption('0')
  await expect(p.getByLabel('Use this replacement')).not.toBeChecked()
  await p.getByLabel('Use this replacement').check()
  expect(await p.getByRole('dialog').evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1)
  await go(p,'Apply routing')
  await expect(button(p,'Active hardware routing')).toBeVisible()
  expect(await count()).toBe(2)
  expect(await events(p)).toEqual([])
  await go(p,'Play')
  await expect.poll(async()=> (await events(p)).some(d=>d[0]===148&&d[1]===62)).toBe(true)
  expect(await events(p)).toContainEqual([196,73])
  await go(p,'MIDI panic')
  await go(p,'Active hardware routing')
  await p.getByLabel('Output slot').selectOption('1')
  await expect(p.getByText('Disconnected outputs')).toHaveCount(0)
})

test('a same-ID Web MIDI replacement with no original port event retires its output without reconnecting',async({page:p})=>{
  await p.setViewportSize({width:320,height:680})
  await p.addInitScript(()=>{
    const wire:number[][]=[]
    const port=(name:string)=>Object.assign(new EventTarget(),{id:'same',name,state:'connected',
      open:async()=>{document.body.dataset.opened=name},close:async()=>{document.body.dataset.closed=name},
      clear(){},send(data:number[]){wire.push([...data])}})
    const outputs=new Map([['same',port('Initial')]])
    const access=Object.assign(new EventTarget(),{outputs})
    Object.defineProperty(navigator,'requestMIDIAccess',{configurable:true,value:async()=>access})
    Object.assign(window,{wire,swap:()=>{
      outputs.set('same',port('New'))
      access.dispatchEvent(new Event('statechange'))
    }})
  })
  await p.goto('/')
  await start(p)
  await go(p,'Apply routing')
  await expect(button(p,'Active hardware routing')).toBeVisible()
  await p.evaluate(()=>(window as unknown as {swap():void}).swap())
  await expect(p.getByText(/MIDI output disconnected/)).toBeVisible()
  await expect(button(p,'Active hardware routing')).toHaveCount(0)
  await expect(p.locator('body')).toHaveAttribute('data-opened','Initial')
  await expect(p.locator('body')).toHaveAttribute('data-closed','Initial')
  await go(p,'Session options')
  await go(p,'Hardware routing')
  await p.getByText('1 · Initial',{exact:true}).click()
  await go(p,'Load route 1')
  await go(p,'Find MIDI outputs')
  await p.getByLabel('MIDI output').selectOption('0')
  await expect(p.getByText('Review · New')).toBeVisible()
  await expect(button(p,'Apply routing')).toBeDisabled()
  await expect(p.locator('body')).toHaveAttribute('data-opened','Initial')
  expect(await events(p)).toEqual([])
})

test('single-voice standard receiver needs explicit selection, matched bend range and sends pressure and CC74 before attack',async({page:p})=>{
  await p.setViewportSize({width:320,height:670})
  await p.addInitScript(()=>{
    const wire:number[][]=[]
    const port=Object.assign(new EventTarget(),{
      id:'voice',state:'connected',name:'Solo',open:async()=>{},close:async()=>{},
      send:(data:number[])=>wire.push([...data]),clear:()=>wire.push([-1]),
    })
    Object.assign(window,{wire})
    Object.defineProperty(navigator,'requestMIDIAccess',{configurable:true,value:async()=>({outputs:new Map([[port.id,port]])})})
  })
  await p.goto('/')
  await go(p,'Instruments & drums')
  await p.getByLabel('Note length').selectOption('16')
  await go(p,'C4 step 1')
  await go(p,'MIDI')
  await go(p,'Per-note expression · MPE')
  await p.getByLabel('MPE bend').press('End')
  await p.getByLabel('MPE pressure').press('End')
  await p.getByLabel('MPE slide').press('Home')
  await go(p,'Apply expression')
  await p.getByRole('dialog',{name:'Instruments',exact:true}).getByRole('button',{name:'Add track',exact:true}).click()
  await expect(p.locator('.audio-clip')).toHaveCount(1)
  await go(p,'Session options')
  await go(p,'Hardware routing')
  await go(p,'Find MIDI outputs')
  await p.getByLabel('MIDI output').selectOption('0')
  await p.getByLabel('First MIDI channel').selectOption('4')
  await expect(p.getByLabel('Voice mode')).toHaveValue('standard')
  await expect(p.getByLabel('Receiver bend range')).toHaveCount(0)
  await p.getByLabel('Voice mode').selectOption('mono')
  await expect(p.getByText(/combined bend exceeds/)).toBeVisible()
  await expect(button(p,'Apply routing')).toBeDisabled()
  await p.getByLabel('Receiver bend range').selectOption('48')
  await expect(p.getByText(/Set the receiver to ±48 st manually/)).toBeVisible()
  await p.getByLabel(/MIDI only/).check()
  expect(await p.getByRole('dialog').evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1)
  await go(p,'Apply routing')
  await expect(button(p,'Active hardware routing')).toBeVisible()
  expect(await events(p)).toEqual([])
  await go(p,'Play')
  await expect.poll(async()=> (await events(p)).some(d=>d[0]===147)).toBe(true)
  const wire=await events(p)
  const first=wire.slice(0,wire.findIndex(d=>d[0]===147))
  expect(first).toContainEqual([227,127,127])
  expect(first).toContainEqual([211,127])
  expect(first).toContainEqual([179,74,0])
  await go(p,'MIDI panic')
  expect(await events(p)).toContainEqual([211,0])
  expect(await events(p)).toContainEqual([179,74,64])
})

test('a stalled clock search releases the armed microphone and ignores a late grant and renamed input',async({page:p})=>{
  await p.goto('/')
  await p.evaluate(installSyntheticMicrophone)
  await p.evaluate(()=>{
    const get=navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices)
    const tracks:MediaStreamTrack[]=[]
    navigator.mediaDevices.getUserMedia=async constraints=>{
      const stream=await get(constraints)
      tracks.push(...stream.getTracks())
      return stream
    }
    let requests=0,opens=0,grant=()=>{}
    const input=Object.assign(new EventTarget(),{
      id:'in',name:'',state:'connected',open:async()=>{opens++},close:async()=>{},
    })
    const access={inputs:new Map([['in',input]])}
    Object.defineProperty(navigator,'requestMIDIAccess',{value:async()=>{
      if(++requests===2)await new Promise<void>(resolve=>{grant=resolve})
      return access
    }})
    Object.assign(window,{lateClock:()=>{grant();input.name='Other'},
      probeClock:()=>({opens,tracks:tracks.map(t=>t.readyState)})})
  })
  await go(p,'Session options')
  await go(p,'Hardware routing')
  await go(p,'Follow')
  await go(p,'Find sync inputs')
  await p.getByLabel('Follow MIDI input').selectOption({label:'Input 1'})
  await go(p,'Apply routing')
  await go(p,'Record take')
  const probe=()=>p.evaluate(()=>(window as unknown as {probeClock():unknown}).probeClock())
  await expect.poll(probe).toEqual({opens:0,tracks:['live']})
  await expect(p.getByText(/MIDI discovery timed out/)).toBeVisible({timeout:18000})
  await expect.poll(probe).toEqual({opens:0,tracks:['ended']})
  await p.evaluate(()=>(window as unknown as {lateClock():void}).lateClock())
  await go(p,'Record take')
  await expect(p.getByText(/Clock input changed/)).toBeVisible()
  await expect.poll(probe).toEqual({opens:0,tracks:['ended','ended']})
  await p.reload()
  await expect(button(p,'Record take')).toBeEnabled()
  await expect(p.locator('.audio-clip')).toHaveCount(0)
})
