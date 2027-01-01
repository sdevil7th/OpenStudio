import {test,expect} from '@playwright/test'
import {readFile} from 'node:fs/promises'
import {wav} from '../wav'

test('a mixer file can be reviewed on a phone, mapped and undone',async({page})=>{
  await page.setViewportSize({width:320,height:660})
  await page.goto('/')
  const button=(name:string)=>page.getByRole('button',{name,exact:true})
  async function open(){
    await button('Command palette').click()
    await page.getByLabel('Find a command').fill('mix snapshots')
    await page.getByRole('dialog').getByRole('button',{name:'Mix snapshots',exact:true}).click()
  }
  await page.getByLabel('Import audio file').setInputFiles({name:'Input.wav',mimeType:'audio/wav',
    buffer:Buffer.from(wav([new Float32Array(24000).fill(.125)]))})
  await expect(page.locator('.audio-clip')).toHaveCount(1)
  await open()
  await page.getByLabel('Mix snapshot name').fill('Main')
  await button('Save mix snapshot').click()
  await open()
  const pending=page.waitForEvent('download')
  await button('Export snapshot Main').click()
  const file=JSON.parse((await readFile(await (await pending).path())).toString())
  expect(file.mix.tracks[0].id).toBe('strip-1')
  const load=(version:number)=>page.getByLabel('Import mixer preset').setInputFiles({
    name:'Preset.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({...file,version}))})
  await load(9)
  await expect(page.getByRole('alert')).toContainText('version 1')
  file.mix.masterMuted=true
  await load(1)
  await expect(button('Apply mixer preset')).toBeDisabled()
  await page.getByLabel('Destination for strip 1').selectOption({index:1})
  expect(await page.getByRole('dialog').evaluate(d=>d.scrollWidth-d.clientWidth)).toBeLessThanOrEqual(1)
  await button('Apply mixer preset').click()
  const audio=async()=>{
    await button('Export').click()
    const result=page.waitForEvent('download')
    await button('Stereo mix · WAV').click()
    return (await readFile(await (await result).path())).subarray(44).some(v=>v!==0)
  }
  expect(await audio()).toBe(false)
  await button('Undo').click()
  expect(await audio()).toBe(true)
})
