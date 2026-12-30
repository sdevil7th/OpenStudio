import { test,expect } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { parseValidatedProject } from '../../src/utils/projectValidation'
import { wav } from '../wav'

const template=(tracks:object[],extra:object={})=>({
  name:'Desktop.osproj',mimeType:'application/octet-stream',
  buffer:Buffer.from(JSON.stringify({version:'1.2.0',mediaPathMode:'project-relative-v1',tracks,...extra})),
})

test('phone preflights a large desktop collection, retains paged choices and keeps private state opaque',async({page})=>{
  await page.setViewportSize({width:320,height:680})
  await page.goto('/')
  await page.getByLabel('Import audio file').setInputFiles({name:'Voice.wav',mimeType:'audio/wav',
    buffer:Buffer.from(wav([new Float32Array(48000).fill(.2)]))})
  await expect(page.locator('.audio-clip')).toHaveCount(1)
  const click=(name:string)=>page.getByRole('button',{name,exact:true}).click()
  await click('Export')
  await page.getByText('Use desktop plug-ins',{exact:true}).click()
  const choose=page.getByLabel('Plug-in template')
  const send=page.getByLabel('Send Voice to')
  const rows=Array.from({length:4096},(_,i)=>({id:'slot'+i,name:'Empty '+i,type:'audio',clips:[]}))
  const collection=template([
    {...rows[0],recordSafe:true,linkedVideoOwner:true},
    {...rows[1],soloed:true,originalFilePath:'media/retained.wav'},
    ...rows.slice(2,-1),
    {...rows[4095],trackFXPaths:['AudioUnit:Effects/aufx,hpas,appl'],trackFXStates:['retained-preset'],automationSafeParams:['plugin_track_0_hidden-contract']},
  ],{isMasterMuted:true,unavailableFXStages:{master:[{pluginPath:'/private/master',state:'opaque'}]}})
  await choose.setInputFiles(collection)
  await expect(page.getByText(/Reserved for linked video/)).toBeVisible()
  await expect(page.getByText(/1 existing media path/)).toBeVisible()
  await expect(page.getByText(/template uses Apple Audio Units/)).toBeVisible()
  await expect(page.getByText(/protects plug-in controls with Automation Safe/)).toBeVisible()
  await expect(page.getByText(/hidden-contract/)).toHaveCount(0)
  await expect(page.getByText(/unavailable master or monitor/)).toBeVisible()
  await expect(page.getByText(/master is muted/)).toBeVisible()
  await expect(page.getByText(/track is soloed/)).toBeVisible()
  await expect(page.getByText('1–24 of 4096')).toBeVisible()
  await expect(page.getByText(/private\/master|opaque|retained\.wav/)).toHaveCount(0)
  await expect(send.locator('option[value="slot0"]')).toHaveCount(0)
  await send.selectOption('slot2')
  await click('Next')
  await expect(page.getByText('25–48 of 4096')).toBeVisible()
  await expect(send).toHaveValue('slot2')
  await expect(send.locator('option')).toHaveCount(26)
  const search=page.getByRole('searchbox',{name:'Find a desktop track'})
  await search.fill('Empty 4095')
  await expect(send.locator('option')).toHaveCount(3)
  await send.selectOption('slot4095')
  await search.fill('No such track')
  await expect(send).toHaveValue('slot4095')
  await expect(page.getByText(/Audio Unit effects. Keep a rendered copy/)).toBeVisible()
  await expect(page.getByText(/retained-preset/)).toHaveCount(0)
  await expect(send.locator('option')).toHaveCount(2)
  expect(await page.getByRole('dialog').evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1)
  const pending=page.waitForEvent('download')
  await click('Export mapped tracks · ZIP')
  const bytes=await readFile(await (await pending).path())
  const start=30+bytes.readUInt16LE(26)
  const original=bytes.subarray(start,start+bytes.readUInt32LE(18)).toString('utf8')
  expect(original).toContain('"state":"opaque"')
  const {tracks}=parseValidatedProject(original)
  expect(tracks[0].clips).toEqual([])
  expect(tracks[2].clips).toEqual([])
  expect(tracks[4095].automationSafeParams).toEqual(['plugin_track_0_hidden-contract'])
  expect(tracks[4095].trackFXPaths).toEqual(['AudioUnit:Effects/aufx,hpas,appl'])
  expect(tracks[4095].trackFXStates).toEqual(['retained-preset'])
  expect(tracks[4095].clips).toMatchObject([{name:'Voice',duration:1}])
})

test('a blocked template removes stale mappings and an invalid overdub leaves the current project untouched',async({page})=>{
  await page.setViewportSize({width:360,height:760})
  await page.goto('/')
  const mix={name:'Voice.wav',mimeType:'audio/wav',buffer:Buffer.from(wav([new Float32Array(48000).fill(.2)]))}
  await page.getByLabel('Import audio file').setInputFiles(mix)
  const selected=page.locator('.audio-clip')
  await expect(selected).toHaveAttribute('aria-label','Voice at 00:00.000')
  const click=(name:string)=>page.getByRole('button',{name,exact:true}).click()
  await click('Export')
  await page.getByText('Use desktop plug-ins',{exact:true}).click()
  const choose=page.getByLabel('Plug-in template')
  const slot={id:'take',type:'audio',clips:[]}
  const bad=template([slot],{metronomeClickPath:'../private/secret.wav'})
  await choose.setInputFiles(template([slot]))
  await page.getByLabel('Send Voice to').selectOption('take')
  await expect(page.getByRole('button',{name:'Export mapped tracks · ZIP'})).toBeEnabled()
  await choose.setInputFiles(bad)
  await expect(page.getByText(/invalid media reference/)).toBeVisible()
  await expect(page.getByText(/secret.wav/)).toHaveCount(0)
  await expect(page.getByRole('button',{name:'Export mapped tracks · ZIP'})).toHaveCount(0)
  await page.keyboard.press('Escape')
  await click('Session options')
  await click('Desktop overdub')
  await page.getByLabel('Collected project').setInputFiles(bad)
  await page.getByLabel('Full mix').setInputFiles(mix)
  await click('Start overdub')
  await expect(page.getByRole('alert')).toContainText('Relink the media')
  await expect(selected).toHaveAttribute('aria-label','Voice at 00:00.000')
  await page.reload()
  await expect(selected).toHaveAttribute('aria-label','Voice at 00:00.000')
})

test('mapped clips can start muted on desktop without muting the phone source or changing the template',async({page})=>{
  await page.setViewportSize({width:320,height:700})
  await page.goto('/')
  await page.getByLabel('Import audio file').setInputFiles({name:'Voice.wav',mimeType:'audio/wav',
    buffer:Buffer.from(wav([new Float32Array(48000).fill(.1)]))})
  await expect(page.locator('.audio-clip')).toHaveCount(1)
  const button=(name:string)=>page.getByRole('button',{name,exact:true})
  await button('Export').click()
  await page.getByText('Use desktop plug-ins',{exact:true}).click()
  await page.getByLabel('Plug-in template').setInputFiles(template([
    {id:'take',name:'Voice',type:'audio',muted:false,clips:[],trackFXPaths:['Comp.vst3'],trackFXStates:['private']},
  ]))
  await page.getByLabel('Send Voice to').selectOption('take')
  await page.getByLabel('Start all mapped clips muted').check()
  await expect(page.getByText('Mapped clips start muted')).toBeVisible()
  expect(await page.getByRole('dialog').evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1)
  const pending=page.waitForEvent('download')
  await button('Export mapped tracks · ZIP').click()
  const bytes=await readFile(await (await pending).path())
  const start=30+bytes.readUInt16LE(26)
  const {tracks}=parseValidatedProject(bytes.subarray(start,start+bytes.readUInt32LE(18)).toString('utf8'))
  expect(tracks[0]).toMatchObject({muted:false,trackFXStates:['private'],clips:[{muted:true,name:'Voice'}]})
  await page.reload()
  await expect(button('Voice at 00:00.000')).not.toContainText('Muted')
  await button('Mix Voice').click()
  await expect(button('Mute Voice')).toHaveAttribute('aria-pressed','false')
})
