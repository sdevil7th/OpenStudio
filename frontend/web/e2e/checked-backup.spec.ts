import {expect,test} from '@playwright/test'
import {readFile} from 'node:fs/promises'
import {archive,unpack} from '../archive'
import {addTake,blank,RATE,type Media} from '../session'
import {storedZip} from '../stream/containers'

function omit(original:Buffer,name:string) {
  const zip=storedZip()
  let found=false,offset=0
  while(original.readUInt32LE(offset)===0x04034b50){
    const start=offset+30+original.readUInt16LE(offset+26)
    const path=original.subarray(offset+30,start).toString()
    const crc=original.readUInt32LE(offset+14)
    offset=start+original.readUInt32LE(offset+18)
    if(path===name) found=true
    else zip.append(path,new Blob([new Uint8Array(original.subarray(start,offset))]),crc)
  }
  expect(found).toBe(true)
  return zip.finish()
}

test('checked ZIP refuses absent settings and repairs missing locked audio only from matching original bytes',async({page})=>{
  await page.setViewportSize({width:320,height:690})
  const media:Media=new Map([['source',[new Float32Array(2*RATE).fill(.125)]]])
  const doc=addTake(blank(),'source','Guitar',0,2*RATE)
  doc.tracks[0].clips[0].locked=true
  doc.tempo=107.5
  const mimeType='application/zip'
  const bytes=async(blob:Blob)=>Buffer.from(await blob.arrayBuffer())
  await page.goto('/')
  const picker=page.getByLabel('Open project archive')
  const locked=page.locator('.audio-clip[data-locked=true]')
  await picker.setInputFiles({name:'base.zip',mimeType,buffer:await bytes(archive(doc,media))})
  await expect(locked).toHaveCount(1)
  await page.getByRole('button',{name:'Export',exact:true}).click()
  const download=page.waitForEvent('download')
  await page.getByRole('button',{name:'Checked backup · ZIP'}).click()
  const file=await download
  expect(file.suggestedFilename()).toMatch(/-checked\.zip$/)
  const backup=await readFile(await file.path())
  const recovered=await unpack(new Blob([new Uint8Array(backup)]))
  expect(recovered.doc.tempo).toBe(107.5)
  expect(recovered.doc.id).toBe(doc.id)
  const close=page.getByRole('button',{name:'Close',exact:true})
  if(await close.isVisible()) await close.click()
  await picker.setInputFiles({name:'broken.zip',mimeType,buffer:await bytes(omit(backup,'OpenStudio.settings.json'))})
  await expect(page.getByRole('alert')).toContainText('Project metadata is missing or changed')
  await expect(locked).toHaveCount(1)
  await picker.setInputFiles({name:'missing.zip',mimeType,buffer:await bytes(omit(backup,'media/take-source.wav'))})
  const panel=page.getByRole('dialog',{name:'Relink project audio'})
  await expect(panel).toBeVisible()
  await expect(panel.getByText(/Original checksum available/)).toBeVisible()
  const donor=panel.getByLabel('Same-project backup')
  const other:Media=new Map([['source',[new Float32Array(2*RATE).fill(-.25)]]])
  await donor.setInputFiles({name:'wrong.zip',mimeType,buffer:await bytes(archive(doc,other))})
  await expect(panel.getByRole('alert')).toContainText(/match/)
  const accept=panel.getByRole('button',{name:'Open recovered copy'})
  await expect(accept).toBeDisabled()
  await donor.setInputFiles({name:'original.zip',mimeType,buffer:backup})
  await expect(accept).toBeEnabled()
  await expect(panel.getByRole('checkbox')).toHaveCount(0)
  page.once('dialog',d=>d.accept())
  await accept.click()
  await expect(panel).toHaveCount(0)
  await expect(locked).toHaveCount(1)
  await page.reload()
  await expect(locked).toHaveCount(1)
})
