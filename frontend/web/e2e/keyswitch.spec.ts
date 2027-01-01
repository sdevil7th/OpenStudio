import {readFile} from 'node:fs/promises'
import {expect,test} from '@playwright/test'
import {readMidi,writeMidi} from '../instruments/midi'
import {emptyPattern} from '../instruments/pattern'

test('phone exports optional keyswitches without adding playable notes to the pattern',async({page})=>{
  await page.setViewportSize({width:320,height:700})
  await page.goto('/')
  const button=(name:string)=>page.getByRole('button',{name,exact:true})
  const dialog=page.getByRole('dialog',{name:'MIDI',exact:true})
  const fixture=writeMidi({...emptyPattern(),notes:[
    {pitch:60,step:0,length:1,velocity:91},{pitch:64,step:4,length:1,velocity:92}]})
  await button('Instruments & drums').click()
  await button('MIDI').click()
  await page.getByLabel('MIDI file',{exact:true}).setInputFiles({
    name:'Timing.mid',mimeType:'audio/midi',buffer:Buffer.from(await fixture.arrayBuffer())})
  await button('Use pattern').click()
  await button('MIDI').click()
  await button('Keyswitch MIDI export').click()
  const include=dialog.getByLabel('Include switch on this note')
  const submit=button('Export keyswitch MIDI')
  await expect(submit).toBeDisabled()
  await include.check()
  await expect(dialog.getByLabel('Lead time (ms)')).toHaveValue('0')
  await dialog.getByLabel('Lead time (ms)').fill('20')
  await expect(dialog.getByRole('alert')).toContainText('before the pattern')
  await dialog.getByLabel('Lead time (ms)').fill('0')
  await dialog.getByLabel('Target note').selectOption('1')
  await expect(include).not.toBeChecked()
  await include.check()
  await dialog.getByLabel('Guitar articulation').selectOption('25')
  await expect(dialog.getByLabel('Switch key',{exact:true})).toHaveValue('25')
  await dialog.getByLabel('Switch velocity').fill('89')
  await expect(dialog.getByRole('status')).toContainText('2 of 64 switches')
  expect(await dialog.evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1)
  async function exported(name:string){
    const pending=page.waitForEvent('download')
    await button(name).click()
    const saved=await pending
    const file=new Blob([Uint8Array.from(await readFile(await saved.path()))])
    await expect(dialog).not.toBeVisible()
    return (await readMidi(file)).parts[0].notes
  }
  const switched=await exported('Export keyswitch MIDI')
  expect(switched).toHaveLength(4)
  expect(switched).toContainEqual(expect.objectContaining({pitch:25,start:461,end:471,velocity:89}))
  await button('MIDI').click()
  expect((await exported('Export MIDI')).map(n=>n.pitch)).toEqual([60,64])
})
