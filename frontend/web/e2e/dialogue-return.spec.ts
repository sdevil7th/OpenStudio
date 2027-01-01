import {expect,test} from '@playwright/test'
import {readFile} from 'node:fs/promises'
import {desktopDialogue,unpack} from '../archive'
import {addTake,blank,RATE,readFrames} from '../session'
import {reviewTake,type Cue} from '../shell/cues'
import {approveSelections} from '../shell/dialogueReview'
import {wav} from '../wav'

async function bank(){
  const doc=addTake(addTake(blank(),'first','Actor',0,RATE),'second','Retake',0,RATE)
  const cue:Cue={id:'a',from:0,to:RATE,text:'Old line',line:{speaker:'Reader',language:'en'}}
  doc.cues=[cue]
  for(const track of doc.tracks){
    const current=doc.cues[0]
    doc.cues=approveSelections(doc,[{cue:current,take:reviewTake(current,track.clips[0])}])
  }
  const media=new Map(['first','second'].map((id,i)=>[id,[new Float32Array(RATE).fill(i?.25:.125)]]))
  const zip=await desktopDialogue(doc,media,'permission','Permission note',undefined,true)
  const buffer=Buffer.from(await zip.arrayBuffer())
  const offset=30+buffer.readUInt16LE(26)
  const json=JSON.parse(buffer.toString('utf8',offset,offset+buffer.readUInt32LE(18)))
  const line=json.productionDocument.cues[0]
  line.text='Edited line'
  line.dialogue.direction='Private instruction'
  line.dialogue.takes[1].offset=.25
  line.dialogue.takes[1].duration=.5
  for(const v of json.productionDocument.voices)v.filePath='/private/device/'+v.filePath
  return {
    original:{name:'Approved-dialogue.zip',mimeType:'application/zip',buffer},
    updated:{name:'Changed.osproj',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(json))},
  }
}

test('review original dialogue and desktop edits at 320px, reset consent and append unapproved muted takes together',async({page})=>{
  const {original,updated}=await bank()
  const button=(name:string)=>page.getByRole('button',{name,exact:true})
  await page.setViewportSize({width:320,height:680})
  await page.goto('/')
  await page.getByLabel('Import audio file').setInputFiles({name:'Bed.wav',mimeType:'audio/wav',
    buffer:Buffer.from(wav([new Float32Array(RATE)]))})
  const clips=page.locator('.audio-clip')
  await expect(clips).toHaveCount(1)
  await button('Session options').click()
  await button('Lyrics & captions').click()
  await page.getByText('Return desktop dialogue',{exact:true}).click()
  await page.getByLabel('Choose original dialogue ZIP').setInputFiles(original)
  const review=button('Review dialogue recordings')
  await review.click()
  await expect(page.getByText('Old line',{exact:true})).toBeVisible()
  await expect(page.getByText(/Keep your desktop project for/)).toHaveCount(0)
  await page.getByRole('checkbox',{name:/Desktop choice/}).check()
  const consent=page.getByRole('checkbox',{name:/permission to copy these recordings/})
  const add=button('Add muted candidates')
  await expect(add).toBeDisabled()
  await consent.check()
  await expect(add).toBeEnabled()
  await page.getByLabel('Choose edited desktop project').setInputFiles(updated)
  await expect(add).toHaveCount(0)
  await review.click()
  await expect(page.getByText('Edited line',{exact:true})).toBeVisible()
  await expect(page.getByText(/Keep your desktop project for line direction and notes/)).toBeVisible()
  await expect(page.getByText(/Private instruction/)).toHaveCount(0)
  await expect(page.getByRole('checkbox',{name:/Desktop choice/})).toHaveCount(0)
  const takes=page.getByRole('checkbox',{name:/Other take/})
  await takes.first().check()
  await expect(consent).not.toBeChecked()
  await consent.check()
  await takes.nth(1).check()
  await expect(consent).not.toBeChecked()
  await expect(page.getByText('Source 0.25 s · Duration 0.5 s')).toBeVisible()
  expect(await page.getByRole('dialog').evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1)
  await consent.check()
  await page.evaluate(()=>window.dispatchEvent(new Event('pagehide')))
  await expect(add).toBeDisabled()
  await consent.check()
  await add.click()
  await expect(clips).toHaveCount(3)
  await button('Undo').click()
  await expect(clips).toHaveCount(1)
  await button('Redo').click()
  await expect(clips).toHaveCount(3)
  await page.reload()
  await expect(clips).toHaveCount(3)
  await button('Export').click()
  const pending=page.waitForEvent('download')
  await button('Editable project · ZIP').click()
  const bytes=await readFile(await (await pending).path())
  const {doc,media}=await unpack(new Blob([Uint8Array.from(bytes)]))
  expect(doc.cues).toHaveLength(1)
  expect(doc.cues![0]).not.toHaveProperty('take')
  expect(doc.cues![0].text).toBe('Edited line')
  expect(doc.notes).toContain('Permission note')
  expect(JSON.stringify(doc)).not.toContain('/private/device')
  expect(doc.tracks.map(t=>t.muted)).toEqual([false,true,true])
  const alt=doc.tracks[2].clips[0]
  expect(alt).toMatchObject({offset:12000,length:24000})
  expect((await readFrames(media.get(alt.asset)!,alt.offset,1))[0][0]).toBe(.125)
})
