import {expect,test} from '@playwright/test'
import {RATE} from '../session'
import {wav} from '../wav'

test('losing the selected output retires a stem audition and another preview can start',async({page})=>{
  await page.setViewportSize({width:360,height:760})
  await page.goto('/')
  await page.evaluate(()=>{
    const sinks=new WeakMap<AudioContext,string>()
    const create=AudioContext.prototype.createBufferSource
    Object.defineProperties(AudioContext.prototype,{
      sinkId:{configurable:true,get(){return sinks.get(this)??''}},
      setSinkId:{configurable:true,value:async function(this:AudioContext,id:string){sinks.set(this,id)}},
      createBufferSource:{configurable:true,value:function(this:AudioContext){
        Object.assign(window,{unplug:()=>{
          sinks.delete(this)
          this.dispatchEvent(new Event('sinkchange'))
        }})
        return create.call(this)
      }},
    })
    const devices=navigator.mediaDevices??new EventTarget()
    Object.defineProperty(navigator,'mediaDevices',{configurable:true,value:devices})
    navigator.mediaDevices.enumerateDevices=async()=>[
      {deviceId:'test-out',kind:'audiooutput',label:'Test interface'},
    ] as MediaDeviceInfo[]
  })
  const button=(name:string)=>page.getByRole('button',{name,exact:true})
  const mono=Float32Array.from({length:6*RATE},(_,i)=>.2*Math.sin(2*Math.PI*440*i/RATE))
  await page.getByLabel('Import audio file').setInputFiles({name:'Take.wav',mimeType:'audio/wav',buffer:Buffer.from(wav([mono]))})
  await expect(page.locator('.audio-clip')).toHaveCount(1)
  await button('Session options').click()
  await button('Input monitoring & latency').click()
  await button('Find outputs').click()
  const route=page.getByLabel('Playback output',{exact:true})
  await route.selectOption('test-out')
  await expect(route).toHaveValue('test-out')
  await button('Close').click()
  await button('More edits').click()
  await button('Audio to notes & stems').click()
  await button('Separate harmonic & percussive').click()
  await button('Preview original').click()
  await expect(button('Stop original')).toBeVisible()
  await page.waitForFunction(()=>typeof (window as unknown as {unplug?:unknown}).unplug==='function')
  await page.evaluate(()=>(window as unknown as {unplug:()=>void}).unplug())
  await expect(button('Preview original')).toBeVisible({timeout:2500})
  await button('Preview harmonic').click()
  await expect(button('Stop harmonic')).toBeVisible()
  await button('Stop harmonic').click()
  await expect(page.locator('.audio-clip')).toHaveCount(1)
})
