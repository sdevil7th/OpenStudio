import { expect,test } from '@playwright/test'
import { wav } from '../wav'

test('route multiple tracks once, undo both and recall the pre-fader sends',async({page:p},info)=>{
  await p.setViewportSize({width:320,height:760})
  await p.goto('/')
  const btn=(name:string)=>p.getByRole('button',{name,exact:true})
  const ready=()=>expect(btn('Export')).toBeEnabled()
  for(const name of ['Track with a long name','Guitar']){
    await p.getByLabel('Import audio file').setInputFiles({name:name+'.wav',mimeType:'audio/wav',
      buffer:Buffer.from(wav([new Float32Array(9600).fill(.125)]))})
    await ready()
  }
  const open=async()=>{
    await btn('Mixer and recording settings').click()
    await p.getByText('Group routing & receives',{exact:true}).click()
  }
  await open()
  await p.getByText('Route multiple tracks',{exact:true}).click()
  await p.getByLabel('Routing action').selectOption('pre')
  await p.getByLabel('Batch send level').fill('60')
  await btn('Select available tracks').click()
  await expect(p.getByRole('checkbox',{name:/Route track/,checked:true})).toHaveCount(2)
  expect(await p.locator('.inspector').evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true)
  await p.screenshot({path:info.outputPath('routes.png')})
  await btn('Apply routing · 2').click()
  const receive=p.getByLabel('Receive 2 tap')
  await expect(receive).toHaveValue('pre')
  await btn('Undo').click()
  await expect(receive).toHaveCount(0)
  await expect(p.getByLabel('Receive 1 tap')).toHaveCount(0)
  await btn('Redo').click()
  await expect(receive).toHaveValue('pre')
  await ready()
  await p.reload()
  await open()
  await expect(receive).toHaveValue('pre')
  await expect(p.getByLabel('Receive 1 tap')).toHaveValue('pre')
})
