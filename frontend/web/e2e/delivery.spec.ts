import { expect, test } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { wav } from '../wav'
import { crc32 } from '../stream/containers'

test('local delivery checks rights before preparing five files with accurate checksums', async ({page})=>{
  await page.setViewportSize({width:360,height:740})
  await page.goto('/')
  await page.getByRole('button',{name:'Artist preview'}).first().click()
  await page.getByText('Credits, rights & splits',{exact:true}).click()
  const field=(name:string)=>page.getByLabel(name,{exact:true})
  await field('Credited artist').fill('Orbit')
  await field('Work title').fill('Night')
  await field('Credit name 1').fill('Ava')
  await field('Credit roles 1').fill('Producer')
  await page.getByRole('combobox',{name:'Source rights'}).selectOption({label:'Original material'})
  await page.getByText('Prepare a delivery ZIP').click()
  const image=await page.evaluate(()=>{
    const canvas=document.createElement('canvas')
    canvas.width=canvas.height=1400
    return canvas.toDataURL().split(',')[1]
  })
  const voice=new Float32Array(4800).fill(-.125)
  await field('Stereo master WAV').setInputFiles({name:'voice.wav',mimeType:'audio/wav',buffer:Buffer.from(wav([voice,voice]))})
  await field('Square cover PNG').setInputFiles({name:'art.png',mimeType:'image/png',buffer:Buffer.from(image,'base64')})
  const permission=page.getByRole('checkbox',{name:/can include these files/})
  await permission.check()
  await page.getByRole('combobox',{name:'Content rating'}).selectOption({label:'Clean'})
  await expect(permission).not.toBeChecked()
  await permission.check()
  const output=page.waitForEvent('download')
  await page.getByRole('button',{name:'Check and save ZIP'}).click()
  const zip=await readFile(await (await output).path())
  const entries=new Map<string,Buffer>()
  for(let i=0;zip.readUInt32LE(i)===0x04034b50;){
    const name=zip.toString('utf8',i+30,i+30+zip.readUInt16LE(i+26))
    const at=i+30+zip.readUInt16LE(i+26)+zip.readUInt16LE(i+28)
    const file=zip.subarray(at,at+zip.readUInt32LE(i+18))
    expect(crc32(file)).toBe(zip.readUInt32LE(i+14))
    entries.set(name,file)
    i=at+file.length
  }
  expect([...entries.keys()]).toEqual(['master.wav','cover.png','credits.json','credits.csv','release.json'])
  expect(JSON.parse(entries.get('release.json')!.toString())).toMatchObject({
    title:'Night',artist:'Orbit',advisory:'Clean',audio:{rate:48000,bits:16,frames:4800},
  })
  await expect(permission).not.toBeChecked()
  await permission.check()
  const other=await page.context().newPage()
  await other.goto('/')
  await other.evaluate(()=>localStorage.removeItem('openstudio.private-splits.v1'))
  await expect(page.getByText(/saved draft changed in another window/)).toBeVisible()
  await expect(permission).toHaveCount(0)
  await other.close()
})
