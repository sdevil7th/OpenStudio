import {readFile} from 'node:fs/promises'
import {expect,test} from '@playwright/test'

test('original MIDI keeps opaque events across reload without an automatic save or stale removal',async({page})=>{
  await page.setViewportSize({width:320,height:650})
  const button=(name:string)=>page.getByRole('button',{name,exact:true})
  async function open(){
    await page.goto('/')
    await button('Instruments & drums').click()
    await button('MIDI').click()
  }
  const events=[0,255,5,1,65,0,240,2,125,247,0,176,7,64,0,144,60,90,96,128,60,0,0,255,47,0]
  const buffer=Buffer.from([77,84,104,100,0,0,0,6,0,0,0,1,0,96,77,84,114,107,0,0,0,events.length,...events])
  await open()
  await page.getByLabel('MIDI file',{exact:true}).setInputFiles({
    name:'VeryLongName'.repeat(5)+'.mid',mimeType:'audio/midi',buffer})
  await expect(page.getByText(/1 SysEx/)).toBeVisible()
  await page.getByText('Keep original MIDI…',{exact:true}).click()
  await button('Show originals').click()
  await expect(page.getByText(/0 of 4 originals/)).toBeVisible()
  await button('Keep original MIDI on device').click()
  await expect(page.getByText(/1 of 4 originals/)).toBeVisible()
  await open()
  await page.getByText('Original MIDI files on device…',{exact:true}).click()
  await button('Show originals').click()
  await page.getByLabel('Choose original').selectOption({index:1})
  const dialog=page.getByRole('dialog',{name:'MIDI',exact:true})
  expect(await dialog.evaluate(node=>node.scrollWidth-node.clientWidth)).toBeLessThanOrEqual(1)
  const download=page.waitForEvent('download')
  await button('Save untouched MIDI').click()
  expect((await readFile(await (await download).path())).equals(buffer)).toBe(true)
  await button('Remove selected local copy').click()
  await page.evaluate(()=>new Promise<void>((resolve,reject)=>{
    const open=indexedDB.open('openstudio-original-midi')
    open.onsuccess=()=>{
      const tx=open.result.transaction('files','readwrite')
      const files=tx.objectStore('files')
      const first=files.getAll()
      first.onsuccess=()=>files.put({...first.result[0],revision:crypto.randomUUID()})
      tx.oncomplete=()=>{open.result.close();resolve()}
      tx.onabort=()=>reject(tx.error)
    }
  }))
  await button('Confirm removal').click()
  await expect(page.getByText(/copy changed/)).toBeVisible()
  await button('Refresh originals').click()
  await page.getByLabel('Choose original').selectOption({index:1})
  await button('Remove selected local copy').click()
  await button('Confirm removal').click()
  await expect(page.getByText(/0 of 4 originals/)).toBeVisible()
})
