import {expect,test} from '@playwright/test'
import {readFile} from 'node:fs/promises'
import {wav} from '../wav'
import {unpack} from '../archive'

test('a template survives reload and trash, starts independent projects and keeps the audio',async({page})=>{
  await page.setViewportSize({width:340,height:700})
  await page.goto('/')
  const button=(name:string)=>page.getByRole('button',{name,exact:true})
  const open=async()=>{
    await button('Session options').click()
    await button('Project templates').click()
  }
  const exported=async()=>{
    await button('Export').click()
    const file=page.waitForEvent('download')
    await button('Editable project · ZIP').click()
    const bytes=await readFile(await (await file).path())
    return unpack(new Blob([Uint8Array.from(bytes)]))
  }
  await page.getByLabel('Import audio file').setInputFiles({name:'Source.wav',mimeType:'audio/wav',buffer:Buffer.from(wav([new Float32Array(48000).fill(.1)]))})
  await expect(page.locator('.audio-clip')).toHaveCount(1)
  const original=await exported()
  await page.reload()
  await open()
  await page.getByLabel('Template name',{exact:true}).fill('Rehearsal')
  await button('Save as template').click()
  await expect(button('Use template')).toBeEnabled()
  await page.reload()
  await open()
  await button('Move to trash').click()
  await expect(button('Use template')).toHaveCount(0)
  await button('Show trash').click()
  await button('Restore template').click()
  await button('Show templates').click()
  const ids=new Set([original.doc.id])
  for(const copy of ['First','Second']){
    await page.getByLabel('New project name').fill(copy)
    page.once('dialog',d=>d.accept())
    await button('Use template').click()
    await expect(button('Use template')).toHaveCount(0)
    await page.reload()
    const result=await exported()
    expect(result.doc.name).toBe(copy)
    expect(result.doc.tracks).toEqual(original.doc.tracks)
    expect(result.media.size).toBe(1)
    ids.add(result.doc.id)
    await page.reload()
    await open()
  }
  expect(ids.size).toBe(3)
})
