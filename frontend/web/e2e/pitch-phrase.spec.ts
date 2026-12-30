import { readFile } from 'node:fs/promises'
import { expect,test } from '@playwright/test'
import { unpack } from '../archive'
import { RATE } from '../session'
import { wav } from '../wav'

test.use({hasTouch:true})

test('select a pitch phrase in reverse, cancel safely and protect the dry attack through print and recall',async({page,browserName},info)=>{
  await page.setViewportSize({width:320,height:780})
  await page.goto('/')
  const button=(name:string)=>page.getByRole('button',{name,exact:true})
  const field=(name:string)=>page.getByLabel(name,{exact:true})
  const open=async()=>{
    await button('More edits').click()
    await button('Effects, pitch & NAM').click()
    await button('Pitch').click()
  }
  const save=async(name:string)=>{
    await button('Export').click()
    const wait=page.waitForEvent('download')
    await button(name).click()
    return readFile(await (await wait).path())
  }
  const voice=Float32Array.from({length:RATE},(_,i)=>.16*Math.sin(i*2*Math.PI*436/RATE))
  await field('Import audio file').setInputFiles({
    name:'Pitch.wav',mimeType:'audio/wav',buffer:Buffer.from(wav([voice,voice])),
  })
  const dry=await save('Stereo mix · WAV')
  await open()
  await button('Analyze pitch').click()
  await page.getByText('Keep attack dry',{exact:true}).click()
  await button('Split and bypass attack').click()
  await button('Split note').click()
  await expect(page.getByText(/Note 3 of 3/)).toBeVisible()
  const graph=page.getByRole('img',{name:'Detected and corrected pitch contours'})
  const select=button('Select phrase')
  await select.click()
  const gesture=async(cancel:boolean)=>{
    await graph.scrollIntoViewIfNeeded()
    const b=(await graph.boundingBox())!
    const x=(portion:number)=>b.x+portion*b.width, y=b.y+b.height/2
    if(browserName==='chromium'){
      const cdp=await page.context().newCDPSession(page)
      const move=(n:number)=>[{id:1,x:x(n),y}]
      await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:move(.94)})
      for(const n of [.7,.45,.2,.025])
        await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:move(n)})
      await cdp.send('Input.dispatchTouchEvent',{type:cancel?'touchCancel':'touchEnd',touchPoints:[]})
      await cdp.detach()
    }else{
      await page.mouse.move(x(.94),y)
      await page.mouse.down()
      await page.mouse.move(x(.025),y,{steps:6})
      if(cancel) await page.keyboard.press('Escape')
      await page.mouse.up()
    }
  }
  await gesture(true)
  await expect(page.getByText(/Note 3 of 3/)).toBeVisible()
  await expect(page.getByText('Notes 1–3 selected')).toHaveCount(0)
  if(browserName!=='chromium') await select.click()
  await gesture(false)
  await expect(page.getByText('Notes 1–3 selected')).toBeVisible()
  await expect(button('Bypass note')).toHaveAttribute('aria-pressed','true')
  await page.getByText('Correct selected notes',{exact:true}).click()
  await expect(page.getByText(/3 selected · 1 bypassed/)).toBeVisible()
  await field('Center correction value').fill('50')
  await field('Replace drift correction').check()
  await field('Selected drift value').fill('65')
  const apply=button('Apply to selected notes')
  await apply.click()
  await expect(apply).toBeDisabled()
  await button('Undo pitch').click()
  await expect(apply).toBeEnabled()
  await button('Redo pitch').click()
  await expect(apply).toBeDisabled()
  expect(await page.locator('.fx-body').evaluate(node=>node.scrollWidth-node.clientWidth)).toBeLessThanOrEqual(1)
  await page.screenshot({path:info.outputPath('pitch-phrase.png')})
  await button('Render').click()
  await button('Apply').click()
  const wet=await save('Stereo mix · WAV')
  expect(wet.length).toBe(dry.length)
  const edge=44+4*RATE*.06
  expect(wet.subarray(44,edge).equals(dry.subarray(44,edge))).toBe(true)
  expect(wet.subarray(edge).equals(dry.subarray(edge))).toBe(false)
  const session=await unpack(new Blob([Uint8Array.from(await save('Editable project · ZIP'))]))
  const [attack,a,b]=session.doc.tracks[0].clips[0].processing!.pitch!.notes
  expect(attack.bypass).toBe(true)
  expect(attack.drift??0).toBe(0)
  for(const note of [a,b]){
    expect(note.drift).toBe(65)
    expect(note.target).toBeCloseTo((Math.round(note.midi)+note.midi)/2,9)
  }
  await button('Undo').click()
  expect((await save('Stereo mix · WAV')).equals(dry)).toBe(true)
  await button('Redo').click()
  await expect(button('Export')).toBeEnabled()
  await page.reload()
  await page.locator('.audio-clip').click()
  await open()
  await expect(button('Bypass note')).toHaveAttribute('aria-pressed','true')
  await button('Next note').click()
  await page.getByText('Drift, vibrato and transitions',{exact:true}).click()
  await expect(field('Drift correction')).toHaveValue('65')
})
