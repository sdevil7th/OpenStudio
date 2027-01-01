import { expect,test } from '@playwright/test'
import { wav } from '../wav'

for (const loss of ['unplug','silent replacement','silent close']) test('sample keyboard follows live velocity layers outside its screen octave and releases held MIDI on '+loss,async({page})=>{
  await page.setViewportSize({width:320,height:720})
  await page.addInitScript(()=>{
    const port=Object.assign(new EventTarget(),{id:'sample',state:'connected',name:'SyntheticPiano'.repeat(8),open:async()=>{},close:async()=>{}})
    const access=Object.assign(new EventTarget(),{inputs:new Map([[port.id,port]])})
    Object.defineProperty(navigator,'requestMIDIAccess',{configurable:true,value:async(options:MIDIOptions)=>{
      if(options?.sysex) throw Error('Do not request system-exclusive access')
      return access
    }})
    window.addEventListener('lost-port',event=>{
      if((event as CustomEvent).detail==='silent replacement')
        access.inputs.set(port.id,Object.assign(new EventTarget(),port))
      else Object.assign(port,{connection:'closed'})
    })
    window.addEventListener('sample-message',e=>{
      const values=(e as CustomEvent<number[]>).detail
      if(!values.length){
        port.state='disconnected'
        port.dispatchEvent(new Event('statechange'))
        access.dispatchEvent(new Event('statechange'))
      }else port.dispatchEvent(new MessageEvent('midimessage',{data:Uint8Array.from(values)}))
    })
  })
  await page.goto('/')
  const button=(name:string)=>page.getByRole('button',{name,exact:true})
  const send=(...values:number[])=>page.evaluate(detail=>{
    window.dispatchEvent(new CustomEvent('sample-message',{detail}))
  },values)
  await page.getByLabel('Import audio file').setInputFiles({name:'Layer.wav',mimeType:'audio/wav',
    buffer:Buffer.from(wav([new Float32Array(24000).fill(.01)]))})
  await expect(page.locator('.audio-clip')).toHaveCount(1)
  await button('Session options').click()
  await button('Sample pads').click()
  for(const index of [1,2]){
    if(index===2) await button('Pad 2').click()
    await page.getByRole('combobox',{name:'Sample for pad '+index,exact:true}).selectOption({index:1})
    await page.getByLabel('Loop this pad').check()
    await page.getByText(/Sample keyboard ·/).click()
    await page.getByLabel(index===1?'Maximum velocity':'Minimum velocity').fill(index===1?'64':'65')
    await button('Assign key range').click()
  }
  await button('Play sample keyboard').click()
  const dialog=page.getByRole('dialog',{name:'Play sample keyboard'})
  await expect(dialog.getByText('0 / 4 voices')).toBeVisible()
  await button('Find MIDI inputs').click()
  await page.getByLabel('MIDI channel',{exact:true}).selectOption('3')
  expect(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true)
  for(const node of [page.getByLabel('MIDI input',{exact:true}),button('Connect input')])
    expect((await node.boundingBox())!.height).toBeGreaterThanOrEqual(44)
  await button('Connect input').click()
  await expect(button('Disconnect')).toBeVisible()
  await send(0x92,72,64)
  await expect(dialog.getByText('MIDI 72 · Pad 1')).toBeVisible()
  await send(0x92,72,65)
  await expect(dialog.getByText('MIDI 72 · Pad 2')).toBeVisible()
  await send(0x90,70,70)
  await send(0xb2,64,127)
  await send(0x92,72,0)
  await expect(dialog.getByText('1 / 4 voices')).toBeVisible()
  await send(0xb2,64,0)
  await expect(dialog.getByText('0 / 4 voices')).toBeVisible()
  for(const key of [60,61,62,63,64]) await send(0x92,key,95)
  await expect(dialog.getByText('4 / 4 voices')).toBeVisible()
  if(loss==='unplug')await send()
  else await page.evaluate(detail=>window.dispatchEvent(new CustomEvent('lost-port',{detail})),loss)
  await expect(dialog.getByText('0 / 4 voices')).toBeVisible()
  await expect(dialog.getByText('MIDI input disconnected.')).toBeVisible()
  await button('Close keyboard').click()
  await expect(dialog).not.toBeVisible()
})
