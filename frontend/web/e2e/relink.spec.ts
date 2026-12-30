import { expect, test } from '@playwright/test'
import { archive } from '../archive'
import { addTake, blank, RATE, type Media } from '../session'
import { crc32, storedZip } from '../stream/containers'

async function fixtures() {
  const id='a'.repeat(128)
  const doc=addTake(addTake(blank(),id,'First',0,RATE),'B','Second',0,RATE)
  const media:Media=new Map([[id,[new Float32Array(RATE).fill(.1)]],['B',[new Float32Array(RATE).fill(.3)]]])
  const good=Buffer.from(await archive(doc,media).arrayBuffer())
  const zip=storedZip()
  const name='take-'+id+'.wav'
  let buffer=Buffer.from(new ArrayBuffer(0))
  let offset=0
  while(good.readUInt32LE(offset)===0x04034b50) {
    const start=offset+30+good.readUInt16LE(offset+26)
    const path=good.subarray(offset+30,start).toString()
    offset=start+good.readUInt32LE(offset+18)
    const data=Buffer.from(good.subarray(start,offset))
    if(path==='media/'+name) {buffer=data;continue}
    const expected=crc32(data)
    if(path==='media/take-B.wav') data[80]^=1
    zip.append(path,new Blob([data]),expected)
  }
  const mimeType='application/zip'
  return {
    initial:{name:'before.zip',mimeType,buffer:Buffer.from(await archive(addTake(blank(),'B','Old',0,RATE),media).arrayBuffer())},
    broken:{name:'broken.zip',mimeType,buffer:Buffer.from(await zip.finish().arrayBuffer())},
    donor:{name:'donor.zip',mimeType,buffer:good},
    wav:{name,mimeType:'audio/wav',buffer},
  }
}

test('phone relink checks local inputs, protects the workspace until confirmation and reopens both sources',async({page})=>{
  await page.setViewportSize({width:320,height:640})
  const {initial,broken,donor,wav}=await fixtures()
  await page.goto('/')
  const open=page.getByLabel('Open project archive')
  const clips=page.locator('.audio-clip')
  await open.setInputFiles(initial)
  await expect(clips).toHaveCount(1)
  await open.setInputFiles(broken)
  const panel=page.getByRole('dialog',{name:'Relink project audio'})
  await expect(panel).toBeVisible()
  expect(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true)
  await panel.evaluate((target,bytes)=>{
    const transfer=new DataTransfer()
    transfer.items.add(new File([new Uint8Array(bytes)],'Drop.wav',{type:'audio/wav'}))
    target.dispatchEvent(new DragEvent('drop',{dataTransfer:transfer,bubbles:true,cancelable:true}))
  },Array.from(wav.buffer))
  await page.keyboard.press('Delete')
  await page.keyboard.press('Control+z')
  await page.keyboard.press('Escape')
  await expect(panel).toHaveCount(0)
  await expect(clips).toHaveCount(1)
  await open.setInputFiles(broken)
  const read=panel.getByLabel('Project WAV')
  await read.setInputFiles({...wav,name:'other.wav'})
  await expect(panel.getByRole('alert')).toContainText('Choose take-')
  await read.setInputFiles(wav)
  await expect(panel.getByRole('status')).toContainText('1 of 2')
  await panel.getByLabel('Same-project backup').setInputFiles(donor)
  await expect(panel.getByRole('status')).toContainText('2 of 2')
  const trust=panel.getByRole('checkbox')
  const accept=panel.getByRole('button',{name:'Open recovered copy'})
  await expect(accept).toBeDisabled()
  await trust.check()
  await panel.getByRole('button',{name:'Remove choice'}).click()
  await expect(accept).toBeDisabled()
  await panel.getByLabel('Same-project backup').setInputFiles(donor)
  await expect(trust).not.toBeChecked()
  await trust.check()
  page.once('dialog',d=>d.dismiss())
  await accept.click()
  await expect(panel.getByRole('alert')).toContainText('Kept')
  await expect(clips).toHaveCount(1)
  page.once('dialog',d=>d.accept())
  await accept.click()
  await expect(panel).toHaveCount(0)
  await expect(clips).toHaveCount(2)
  await page.reload()
  await expect(clips).toHaveCount(2)
})
