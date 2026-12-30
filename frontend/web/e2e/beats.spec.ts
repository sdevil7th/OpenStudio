import {test,expect} from '@playwright/test'
import {readFile} from 'node:fs/promises'
import {unpack} from '../archive'
test('search, rotate, preview, insert and export local drum data',async({page})=>{
  await page.setViewportSize({width:320,height:700})
  await page.goto('/')
  const button=(name:string)=>page.getByRole('button',{name,exact:true})
  await button('Session options').click()
  await button('Beat library').click()
  await page.getByLabel('Search beats').fill('broken')
  await button('Broken').click()
  await page.getByLabel('Beat kit').selectOption('Electronic kit')
  await page.getByLabel(/Rotate ·/).press('ArrowRight')
  await button('Preview beat').click()
  await button('Stop beat').click()
  await button('Insert drum pattern').click()
  await expect(page.locator('.audio-clip')).toHaveCount(1)
  await button('Export').click()
  const file=page.waitForEvent('download')
  await button('Editable project · ZIP').click()
  const data=await readFile(await (await file).path())
  const {doc}=await unpack(new Blob([Uint8Array.from(data)]))
  const pattern=doc.tracks[0].clips[0].pattern!
  expect(pattern.starter).toBe('Electronic kit')
  expect(pattern.notes).toHaveLength(17)
  expect(pattern.notes.find(n=>n.pitch===36)?.step).toBe(1)
})

test('the offline pack contains six complete MIDI files and all matching separate parts',async({page})=>{
  const {readMidi}=await import('../instruments/midi')
  const {loadKit}=await import('../instruments/kit')
  const {crc32}=await import('node:zlib')
  await page.goto('/')
  const click=(name:string)=>page.getByRole('button',{name,exact:true}).click()
  await click('Session options')
  await click('Beat library')
  await page.getByLabel('Beat kit').selectOption('Electronic kit')
  await page.getByLabel(/Rotate ·/).press('ArrowRight')
  await page.getByText('Offline beat pack',{exact:true}).click()
  const download=page.waitForEvent('download')
  await click('Save beat pack · ZIP')
  const zip=await readFile(await (await download).path())
  const files=new Map<string,Blob>()
  let i=0
  while(zip.readUInt32LE(i)===0x04034b50){
    const size=zip.readUInt32LE(i+18),offset=i+30+zip.readUInt16LE(i+26)
    const name=zip.toString('utf8',i+30,offset)
    const bytes=zip.subarray(offset,offset+size)
    expect(crc32(bytes)).toBe(zip.readUInt32LE(i+14))
    files.set(name,new Blob([Uint8Array.from(bytes)]))
    i=offset+size
  }
  expect(files.size).toBe(26)
  expect((await loadKit(files.get('OpenStudio-Drums.json')!)).starter).toBe('Electronic kit')
  const folders=[...files.keys()].filter(s=>s.endsWith('/Pattern.mid')).map(s=>s.split('/')[0])
  expect(folders).toHaveLength(6)
  for(const folder of folders){
    const read=async(name:string)=>(await readMidi(files.get(folder+'/'+name+'.mid')!)).parts[0].notes
    const pattern=await read('Pattern')
    for(const [pitch,name] of [[36,'Kick'],[38,'Snare'],[42,'Hat']] as const){
      expect(await read(name)).toEqual(pattern.filter(n=>n.pitch===pitch))
    }
  }
  await expect(page.locator('.audio-clip')).toHaveCount(0)
})
