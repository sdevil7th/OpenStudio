import {expect,test} from '@playwright/test'
import {wav} from '../wav'

test('desktop pitch monitor review is explicit, can be cancelled and leaves dry edits separate',async({page})=>{
  await page.setViewportSize({width:320,height:680})
  await page.goto('/')
  const button=(name:string)=>page.getByRole('button',{name,exact:true})
  await page.getByLabel('Import audio file').setInputFiles({name:'Voice.wav',mimeType:'audio/wav',
    buffer:Buffer.from(wav([new Float32Array(48000).fill(.1)]))})
  const clips=page.locator('.audio-clip')
  await expect(clips).toHaveCount(1)
  await button('Set up input monitoring').click()
  const headphones=page.getByLabel(/wearing wired headphones/)
  await page.getByLabel('Vocal tuning').check()
  await headphones.check()
  const choose=(transpose=0)=>page.getByLabel('Review desktop tuning preset').setInputFiles({
    name:'Voice.ospreset',mimeType:'application/json',
    buffer:Buffer.from(JSON.stringify({name:'Voice',category:'User',params:{
      signalPath:1,key:2,scale:1,retuneSpeed:42,correctionStrength:.77,
      humanize:20,formantCorrection:true,formantShift:0,mix:.65,midiOutput:true,transpose,
    }})),
  })
  await choose()
  const review=page.getByRole('group',{name:'Desktop tuning review'})
  await expect(review).toContainText('C# · D · E · F# · G · A · B')
  await expect(review).toContainText('Response 50 ms (desktop 42 ms)')
  await expect(review).toContainText('Omits humanize, formants, detector settings and MIDI output')
  await expect(headphones).not.toBeChecked()
  expect(await page.getByRole('dialog').evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1)
  await button('Cancel preset').click()
  await expect(page.getByLabel('Tuning scale')).toHaveValue('chromatic')
  await choose(3)
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText('transposes notes')
  await expect(review).toHaveCount(0)
  await choose()
  await button('Use these settings').click()
  await expect(page.getByLabel('Tuning scale')).toHaveValue('major')
  await expect(page.getByLabel('Tuning root')).toHaveValue('2')
  await expect(button('Monitor next take')).toBeDisabled()
  await page.getByText(/^Notes, response and mix/).click()
  await expect(page.getByLabel('Retune response')).toHaveValue('50')
  await expect(page.getByLabel('Tuned mix',{exact:true})).toHaveValue('65')
  await button('Save tuning here').click()
  const saved=await page.evaluate(()=>JSON.parse(localStorage.getItem('openstudio.vocalTuning.v1')!))
  expect(saved).toEqual({version:1,root:2,scale:'major',amount:.77,responseMs:50,mix:.65})
  await button('Edit original pitch').click()
  await expect(button('Pitch')).toHaveAttribute('aria-pressed','true')
  await expect(button('Analyze pitch')).toBeEnabled()
  await button('Close processing').click()
  await expect(clips).toHaveCount(1)
  await page.reload()
  await expect(clips).toHaveCount(1)
  await button('Set up input monitoring').click()
  await page.getByLabel('Vocal tuning').check()
  await expect(page.getByLabel('Tuning scale')).toHaveValue('major')
  await expect(headphones).not.toBeChecked()
})

test('custom tuning switches survive reload and an invalid review without retaining monitoring consent',async({page})=>{
  await page.setViewportSize({width:320,height:680})
  await page.goto('/')
  const button=(name:string)=>page.getByRole('button',{name,exact:true})
  const review=page.getByRole('group',{name:'Desktop tuning review'})
  const headphones=page.getByLabel(/wearing wired headphones/)
  const open=async()=>{
    await button('Set up input monitoring').click()
    await page.getByLabel('Vocal tuning').check()
    await expect(headphones).not.toBeChecked()
  }
  const choose=(name:string,signalPath:number)=>page.getByLabel('Review desktop tuning preset').setInputFiles({
    name:'Custom.ospreset',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({
      name,params:{signalPath,key:2,scale:15,retuneSpeed:100,correctionStrength:.61,mix:.4,
        humanize:5,formantCorrection:true,formantShift:0,noteEnables:Array.from({length:12},(_,i)=>i===4)},
    })),
  })
  await page.getByLabel('Import audio file').setInputFiles({name:'Voice.wav',mimeType:'audio/wav',
    buffer:Buffer.from(wav([new Float32Array(48000)]))})
  await expect(page.locator('.audio-clip')).toHaveCount(1)
  await open()
  await choose('Legacy',0)
  await expect(review).toContainText('Custom targets · F#')
  await button('Cancel preset').click()
  await choose('Current',1)
  await expect(review).toContainText('Custom targets · E')
  await button('Use these settings').click()
  const more=page.getByText(/^Custom notes, response and mix/)
  await more.click()
  await expect(button('Tune to E')).toHaveAttribute('aria-pressed','true')
  await expect(button('Tune to E')).toBeDisabled()
  await expect(button('Tune to F#')).toHaveAttribute('aria-pressed','false')
  await button('Save tuning here').click()
  await expect(page.getByText('Tuning saved on this device.')).toBeVisible()
  const saved=()=>page.evaluate(()=>localStorage.getItem('openstudio.vocalTuning.v1'))
  const snapshot=await saved()
  expect(JSON.parse(snapshot!)).toMatchObject({mask:16,root:2,responseMs:100,mix:.4,amount:.61})
  await page.reload()
  await expect(page.locator('.audio-clip')).toHaveCount(1)
  await open()
  await headphones.check()
  await choose('\u2060',1)
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText('plain name')
  await expect(review).toHaveCount(0)
  await expect(headphones).not.toBeChecked()
  await expect(button('Monitor next take')).toBeDisabled()
  await more.click()
  await expect(button('Tune to E')).toBeDisabled()
  expect(await saved()).toBe(snapshot)
})
