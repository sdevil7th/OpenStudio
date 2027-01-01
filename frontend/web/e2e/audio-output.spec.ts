import {expect,test} from '@playwright/test'
import {RATE} from '../session'
import {wav} from '../wav'

test('explicit output is checked before playback, resets monitor consent and stays out of saved preferences',async({page:p})=>{
  await p.setViewportSize({width:320,height:697})
  await p.goto('/')
  await p.evaluate(()=>{
    const sinks=new WeakMap<AudioContext,string>()
    const calls:string[]=[]
    Object.assign(window,{outputCalls:calls})
    Object.defineProperties(AudioContext.prototype,{
      sinkId:{configurable:true,get(){return sinks.get(this)??''}},
      setSinkId:{configurable:true,value:async function(this:AudioContext,id:string){
        calls.push(id)
        if(id==='bad') throw Error('Missing')
        if (calls.length===3) navigator.mediaDevices.dispatchEvent(new Event('devicechange'))
        sinks.set(this,id)
        window.addEventListener('lose-output',()=>{
          sinks.delete(this)
          this.dispatchEvent(new Event('sinkchange'))
        },{once:true})
      }},
    })
    const devices=navigator.mediaDevices??new EventTarget()
    Object.defineProperty(navigator,'mediaDevices',{configurable:true,value:devices})
    navigator.mediaDevices.enumerateDevices=async()=>[
      {deviceId:'test-out',kind:'audiooutput',label:'Test interface'},
      {deviceId:'bad',kind:'audiooutput',label:'Unavailable'},
    ] as MediaDeviceInfo[]
    navigator.mediaDevices.getUserMedia=async()=>{calls.push('mic');throw Error('Unexpected microphone request')}
  })
  const calls=()=>p.evaluate(()=>(window as unknown as {outputCalls:string[]}).outputCalls)
  const click=(name:string)=>p.getByRole('button',{name,exact:true}).click()
  const open=async()=>{await click('Session options');await click('Input monitoring & latency')}
  await p.getByLabel('Import audio file').setInputFiles({name:'Local.wav',mimeType:'audio/wav',
    buffer:Buffer.from(wav([new Float32Array(4*RATE)]))})
  await expect(p.getByRole('button',{name:'Play',exact:true})).toBeEnabled()
  await open()
  const route=p.getByLabel('Playback output',{exact:true})
  await click('Find outputs')
  const consent=p.getByLabel(/wearing wired headphones/)
  await consent.check()
  await route.selectOption('test-out')
  await expect(consent).not.toBeChecked()
  await expect(route).toHaveValue('test-out')
  await route.selectOption('bad')
  await expect(p.getByRole('alert')).toContainText('Selected output unavailable')
  await expect(route).toHaveValue('test-out')
  expect(await p.getByRole('dialog').evaluate(e=>e.scrollWidth-e.clientWidth)).toBeLessThanOrEqual(1)
  await click('Close')
  await click('Play')
  await expect(p.getByRole('alert')).toContainText('Check the audio route')
  await click('Play')
  await expect.poll(calls).toEqual(['test-out','bad','test-out','test-out'])
  await expect(p.locator('.clock')).not.toHaveText('00:00.000')
  await p.evaluate(()=>window.dispatchEvent(new Event('lose-output')))
  await expect(p.getByRole('alert')).toContainText('Check the audio route')
  await open()
  await expect(route).toHaveValue('test-out')
  await route.selectOption('')
  await expect(route).toHaveValue('')
  await click('Close')
  await click('Play')
  await expect(p.locator('.clock')).not.toHaveText('00:00.000')
  await click('Stop')
  expect(await calls()).toEqual(['test-out','bad','test-out','test-out'])
  await open()
  await click('Find outputs')
  await route.selectOption('test-out')
  await expect(route).toHaveValue('test-out')
  await p.reload()
  await p.evaluate(()=>{Object.defineProperty(AudioContext.prototype,'setSinkId',{configurable:true,value:async()=>{}})})
  await open()
  await expect(route).toHaveValue('')
})
