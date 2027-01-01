import {expect,test} from '@playwright/test'
import {fileURLToPath} from 'node:url'
import {wav} from '../wav'

test('a muted local picture follows the ruler and unlinks on reload',async({page})=>{
  await page.setViewportSize({width:370,height:730})
  await page.goto('/')
  const button=(name:string)=>page.getByRole('button',{name,exact:true})
  await page.getByLabel('Import audio file').setInputFiles({name:'Audio.wav',mimeType:'audio/wav',buffer:Buffer.from(wav([new Float32Array(144000)]))})
  await expect(page.locator('.audio-clip')).toHaveCount(1)
  await button('Session options').click()
  const video=page.getByLabel('Muted reference picture')
  const supports=await page.evaluate(()=>document.createElement('video').canPlayType('video/webm; codecs="vp8"'))
  // Synthetic silent 3-second blue VP8 frame sequence, 64x64 at 10 fps.
  await page.getByLabel('Link video at playhead').setInputFiles(fileURLToPath(new URL('./fixtures/blue.webm',import.meta.url)))
  if(supports){
    await expect(video).toBeVisible()
    await expect(video).toHaveJSProperty('muted',true)
    await expect.poll(()=>video.evaluate((v:HTMLVideoElement)=>v.readyState)).toBeGreaterThan(0)
    await page.locator('.ruler').click({position:{x:80,y:8}})
    await expect.poll(()=>video.evaluate((v:HTMLVideoElement)=>v.currentTime)).toBeGreaterThan(0)
    await button('Enlarge').click()
    await expect(page.getByText(/Media clock/)).toBeVisible()
    await expect(page.getByText(/Length · 00:/)).toBeVisible()
    if(await video.evaluate((v:HTMLVideoElement)=>typeof v.getVideoPlaybackQuality==='function'))
      await expect(page.getByText(/Dropped frames · \d+ \/ \d+/)).toBeVisible()
    const position=await video.evaluate((v:HTMLVideoElement)=>v.currentTime)
    await video.evaluate((v:HTMLVideoElement)=>{v.currentTime=0})
    await page.evaluate(()=>window.dispatchEvent(new Event('pageshow')))
    await expect.poll(()=>video.evaluate((v:HTMLVideoElement)=>v.currentTime)).toBeCloseTo(position,1)
    await video.evaluate((v:HTMLVideoElement)=>{v.currentTime=0})
    await button('Resync picture').click()
    await expect.poll(()=>video.evaluate((v:HTMLVideoElement)=>v.currentTime)).toBeCloseTo(position,1)
    // Simulate a busy decoder, queue two targets and retire the seek.
    await video.evaluate((v:HTMLVideoElement)=>{
      Object.defineProperty(v,'seeking',{value:true,configurable:true})
    })
    for(const x of [12,48])await page.locator('.ruler').click({position:{x,y:8}})
    const target=Number(await page.locator('.ruler').getAttribute('aria-valuenow'))
    expect(target).toBeLessThan(position)
    expect(target).toBeGreaterThan(0)
    expect(await video.evaluate((v:HTMLVideoElement)=>v.currentTime)).toBeCloseTo(position,1)
    await video.evaluate((v:HTMLVideoElement)=>{
      Reflect.deleteProperty(v,'seeking')
      v.dispatchEvent(new Event('seeked'))
    })
    await expect.poll(()=>video.evaluate((v:HTMLVideoElement)=>v.currentTime)).toBeCloseTo(target,1)
    // Even within the soft tolerance, an explicit resync while the
    // decoder is busy must run once when it settles. A wake cannot drop it.
    await expect.poll(()=>video.evaluate((v:HTMLVideoElement)=>v.seeking)).toBe(false)
    await video.evaluate((v:HTMLVideoElement,current)=>{
      const tinyDrift=current+.0002
      Object.defineProperties(v,{
        seeking:{value:true,configurable:true},
        currentTime:{configurable:true,get:()=>tinyDrift,set:(seconds:number)=>{
          v.dataset.seeks=String(1+Number(v.dataset.seeks??0))
          v.dataset.requested=String(seconds)
        }},
      })
    },target)
    await button('Resync picture').click()
    await button('Resync picture').click()
    await page.evaluate(()=>window.dispatchEvent(new Event('pageshow')))
    await expect(video).not.toHaveAttribute('data-seeks',/.+/)
    await video.evaluate((v:HTMLVideoElement)=>{
      Reflect.deleteProperty(v,'seeking')
      v.dispatchEvent(new Event('seeked'))
    })
    await expect(video).toHaveAttribute('data-seeks','1')
    expect(Number(await video.getAttribute('data-requested'))).toBeCloseTo(target,2)
    await video.evaluate(async(v:HTMLVideoElement)=>{
      v.dispatchEvent(new Event('seeked'))
      for(let i=0;i<4;i++)await new Promise(requestAnimationFrame)
      Reflect.deleteProperty(v,'currentTime')
    })
    await expect(video).toHaveAttribute('data-seeks','1')
    await button('Compact').click()
  }else{
    await expect(page.getByRole('alert')).toContainText('No picture was linked',{timeout:15000})
    await expect(video).toHaveCount(0)
  }
  await page.reload()
  await expect(button('Session options')).toBeEnabled()
  await expect(video).toHaveCount(0)
})

test('opt-in picture metadata recalls a signed offset, rejects a mismatched file and forgets on unlink',async({page})=>{
  await page.setViewportSize({width:360,height:720})
  await page.goto('/')
  test.skip(!await page.evaluate(()=>!!document.createElement('video').canPlayType('video/webm; codecs="vp8"')),'Requires the local VP8 decoder.')
  const button=(name:string)=>page.getByRole('button',{name,exact:true})
  await page.getByLabel('Import audio file').setInputFiles({name:'Audio.wav',mimeType:'audio/wav',buffer:Buffer.from(wav([new Float32Array(144000)]))})
  await expect(page.locator('.audio-clip')).toHaveCount(1)
  const fixture=fileURLToPath(new URL('./fixtures/blue.webm',import.meta.url))
  await button('Session options').click()
  await page.getByLabel('Link video at playhead').setInputFiles(fixture)
  const video=page.getByLabel('Muted reference picture')
  await expect(video).toBeVisible()
  await button('Session options').click()
  await page.getByLabel('Remember picture link on this device').check()
  await page.getByLabel('Picture start (s)').fill('-0.25')
  await button('Set picture start').click()
  await expect(video).toBeVisible()
  await page.reload()
  await button('Session options').click()
  await expect(page.getByText(/blue.webm · -0.25 s/)).toBeVisible()
  await expect(video).toHaveCount(0)
  const input=page.getByLabel('Relink picture')
  page.once('dialog',dialog=>dialog.dismiss())
  await input.setInputFiles({name:'different.webm',mimeType:'video/webm',buffer:Buffer.from('fixture')})
  await expect(input).toBeAttached()
  await input.setInputFiles(fixture)
  await expect(video).toHaveJSProperty('muted',true)
  if(await video.evaluate((v:HTMLVideoElement)=>v.canPlayType('video/webm; codecs="vp8"'))){
    await expect.poll(()=>video.evaluate((v:HTMLVideoElement)=>v.currentTime)).toBeCloseTo(.25,2)
    await button('Play').click()
    await expect.poll(()=>video.evaluate((v:HTMLVideoElement)=>v.currentTime)).toBeGreaterThan(.4)
    await button('Stop').click()
    await expect.poll(()=>video.evaluate((v:HTMLVideoElement)=>v.paused)).toBe(true)
  }
  await button('Unlink picture').click()
  await expect(video).toHaveCount(0)
  await page.reload()
  await button('Session options').click()
  await expect(page.getByLabel('Relink picture')).toHaveCount(0)
  await expect(page.getByLabel('Link video at playhead')).toHaveCount(1)
})

test('trim a local picture, recover exact points and reject a broken replacement without discarding the reference',async({page})=>{
  await page.setViewportSize({width:320,height:680})
  await page.goto('/')
  test.skip(!await page.evaluate(()=>!!document.createElement('video').canPlayType('video/webm; codecs="vp8"')),'Requires the local VP8 decoder.')
  const button=(name:string)=>page.getByRole('button',{name,exact:true})
  const options=button('Session options')
  await page.getByLabel('Import audio file').setInputFiles({name:'Audio.wav',mimeType:'audio/wav',buffer:Buffer.from(wav([new Float32Array(144000)]))})
  await expect(page.locator('.audio-clip')).toHaveCount(1)
  const fixture=fileURLToPath(new URL('./fixtures/blue.webm',import.meta.url))
  const video=page.locator('video[aria-label="Muted reference picture"]')
  const position=()=>video.evaluate((v:HTMLVideoElement)=>v.currentTime)
  await options.click()
  await page.getByLabel('Link video at playhead').setInputFiles(fixture)
  await expect.poll(()=>video.evaluate((v:HTMLVideoElement)=>v.readyState)).toBeGreaterThan(0)
  await options.click()
  await page.getByLabel('Remember picture link on this device').check()
  await page.getByLabel('Picture start (s)').fill('-0.25')
  await page.getByText(/Source trim ·/).click()
  await page.getByLabel('Source in (s)').fill('0.5')
  await page.getByLabel('Source out (s)').fill('0.25')
  await button('Apply trim and start').click()
  await expect(page.getByRole('alert')).toContainText('within the video')
  await page.getByLabel('Source out (s)').fill('1.25')
  await page.getByText('Align picture to audio').click()
  const source=page.getByLabel('Source time to align (s)')
  const start=page.getByLabel('Picture start (s)')
  await source.fill('1.25')
  await button('Align to playhead').click()
  await expect(page.getByRole('alert')).toContainText('before the out point')
  await expect(start).toHaveValue('-0.25')
  await source.fill('0.71')
  await button('Align to playhead').click()
  await expect(start).toHaveValue('-0.21')
  await page.getByLabel('Timing grid (fps)').selectOption('25')
  await button('1 frame later').click()
  await expect(start).toHaveValue('-0.17')
  await button('1 frame earlier').click()
  await button('1 frame earlier').click()
  await expect(start).toHaveValue('-0.25')
  expect(await position()).toBeCloseTo(0,2)
  expect(await page.getByRole('dialog').evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1)
  await button('Apply trim and start').click()
  await expect.poll(position).toBeCloseTo(.75,2)
  await page.reload()
  await options.click()
  await expect(page.getByText(/Source 0.5–1.25 s/)).toBeVisible()
  await page.getByLabel('Relink picture').setInputFiles(fixture)
  await expect.poll(position).toBeCloseTo(.75,2)
  await options.click()
  page.once('dialog',dialog=>dialog.accept())
  await page.getByLabel('Replace video file').setInputFiles({name:'broken.webm',mimeType:'video/webm',buffer:Buffer.from('invalid')})
  await expect(page.getByRole('alert')).toContainText('previous link was kept',{timeout:15000})
  page.once('dialog',dialog=>dialog.accept())
  await page.getByLabel('Replace video file').setInputFiles({name:'audio.mp4',mimeType:'audio/wav',buffer:Buffer.from(wav([new Float32Array(4800)]))})
  await expect(page.getByRole('alert')).toContainText('previous link was kept',{timeout:15000})
  await button('Close').click()
  await expect.poll(position).toBeCloseTo(.75,2)
  await button('Play').click()
  await expect.poll(position).toBeCloseTo(1.25,2)
  await expect.poll(()=>video.evaluate((v:HTMLVideoElement)=>v.paused)).toBe(true)
  await button('Stop').click()
})

// Opt in with the local, silent 30-minute clock fixture documented in the QA log.
// An actual decoder seeks near the end, then follows several short audio loops.
test('a long source keeps its fractional trim through repeated audio loops and a decoder interruption',async({page})=>{
  const file=process.env.OPENSTUDIO_CLOCK_FIXTURE
  test.skip(!file,'Requires the synthetic 30-minute clock fixture.')
  await page.setViewportSize({width:1024,height:768})
  await page.goto('/')
  const button=(name:string)=>page.getByRole('button',{name,exact:true})
  const video=page.getByLabel('Muted reference picture')
  const ruler=page.locator('.ruler')
  const begin=1795.125
  await page.getByLabel('Import audio file').setInputFiles({name:'Clock.wav',mimeType:'audio/wav',
    buffer:Buffer.from(wav([new Float32Array(144000)]))})
  await expect(page.locator('.audio-clip')).toHaveCount(1)
  await button('Session options').click()
  await page.getByLabel('Link video at playhead').setInputFiles(file!)
  await expect.poll(()=>video.evaluate((v:HTMLVideoElement)=>v.duration)).toBeGreaterThan(1799)
  await button('Session options').click()
  await page.getByText(/Source trim ·/).click()
  await page.getByLabel('Source in (s)').fill(String(begin))
  await page.getByLabel('Source out (s)').fill('1798.25')
  await button('Apply trim and start').click()
  const position=()=>video.evaluate((v:HTMLVideoElement)=>v.currentTime)
  await expect.poll(position).toBeCloseTo(begin,2)
  await button('Range, loop and punch').click()
  await page.getByLabel('In seconds').fill('0.25')
  await page.getByLabel('Out seconds').fill('1.25')
  await button('Loop playback').click()
  await button('Play').click()
  await expect(button('Pause')).toBeVisible()
  await expect.poll(()=>video.evaluate((v:HTMLVideoElement)=>!v.paused&&v.readyState>=2)).toBe(true)
  await video.evaluate((v:HTMLVideoElement)=>{v.pause();v.currentTime=9})
  await expect.poll(()=>video.evaluate((v:HTMLVideoElement)=>!v.paused&&!v.seeking&&v.currentTime>1795)).toBe(true)
  const report=await video.evaluate(async(v:HTMLVideoElement)=>{
    const ruler=document.querySelector('.ruler')!
    const position=()=>Number(ruler.getAttribute('aria-valuenow'))
    let previous=v.currentTime,priorCursor=position(),wraps=0,cursorWraps=0,raw=0,edge=0,middle=0,settled=0
    let lastEdge=0,waiting=false,realignMs=0,missed=0
    const end=performance.now()+9500
    while(performance.now()<end&&(wraps<3||cursorWraps<3||waiting)){
      await new Promise(resolve=>setTimeout(resolve,20))
      const cursor=position(),now=performance.now()
      if(priorCursor-cursor>.5){
        if(waiting)missed++
        cursorWraps++;lastEdge=now;waiting=true
      }
      priorCursor=cursor
      if(v.seeking||v.readyState<2)continue
      const current=v.currentTime
      if(previous-current>.5)wraps++
      previous=current
      // Ruler and the video element are published separately. Keep raw
      // discrepancies, including any while one clock crosses the loop first.
      const offset=Math.abs(current-1795.125-cursor)
      raw=Math.max(raw,offset)
      if(cursor<.4||cursor>1.1)edge++
      else{middle=Math.max(middle,offset);settled++}
      if(waiting&&offset<=.08){waiting=false;realignMs=Math.max(realignMs,now-lastEdge)}
    }
    return {wraps,cursorWraps,raw,edge,settled,middle,realignMs,waiting,missed}
  })
  console.info('diagnostic_only · picture clock',JSON.stringify(report))
  expect(report.wraps).toBeGreaterThanOrEqual(3)
  expect(report.cursorWraps).toBeGreaterThanOrEqual(3)
  expect(report.settled).toBeGreaterThan(0)
  expect(report.waiting).toBe(false)
  expect(report.missed).toBe(0)
  await button('Pause').click()
  await expect.poll(()=>video.evaluate((v:HTMLVideoElement)=>v.paused&&!v.seeking)).toBe(true)
  const stopped=Number(await ruler.getAttribute('aria-valuenow'))
  await expect.poll(position).toBeCloseTo(begin+stopped,2)
  await expect(video).toHaveJSProperty('muted',true)
})

// Real time, no fake browser clock or transport loop. Keep the silent audio
// fixture bounded and play the final portion of the local 30-minute reference.
test('continuous playback keeps a late fractional picture in step without replaying the audio',async({page})=>{
  const file=process.env.OPENSTUDIO_CLOCK_FIXTURE
  const seconds=Number(process.env.OPENSTUDIO_CONTINUOUS_SECONDS)
  test.skip(!file||!process.env.OPENSTUDIO_CONTINUOUS_SECONDS,'Set the local clock fixture and 20–300 seconds of real-time playback.')
  expect(Number.isInteger(seconds)&&seconds>=20&&seconds<=300).toBe(true)
  test.setTimeout((seconds+45)*1000)
  await page.setViewportSize({width:1024,height:768})
  await page.goto('/')
  const button=(name:string)=>page.getByRole('button',{name,exact:true})
  const video=page.getByLabel('Muted reference picture')
  const start=1794.125-seconds
  await page.getByLabel('Import audio file').setInputFiles({name:'Silence.wav',mimeType:'audio/wav',
    buffer:Buffer.from(wav([new Float32Array(48000*(seconds+4))]))})
  await expect(page.locator('.audio-clip')).toHaveCount(1)
  await button('Session options').click()
  await page.getByLabel('Link video at playhead').setInputFiles(file!)
  await expect.poll(()=>video.evaluate((v:HTMLVideoElement)=>v.duration)).toBeGreaterThan(1799)
  await button('Session options').click()
  await page.getByLabel('Picture start (s)').fill(String(-start))
  await button('Set picture start').click()
  const position=()=>video.evaluate((v:HTMLVideoElement)=>v.currentTime)
  await expect.poll(position).toBeCloseTo(start,2)
  await button('Enlarge').click()
  await button('Play').click()
  await expect(button('Pause')).toBeVisible()
  const report=await video.evaluate(async(v:HTMLVideoElement,{seconds,start})=>{
    const ruler=document.querySelector('.ruler')!
    const begin=performance.now(),deadline=begin+(seconds+12)*1000
    let cursor=0,rewinds=0,seeks=0,busy=0,within=begin,longest=0,previous=begin,maxPollGap=0
    const samples:number[]=[]
    const track=()=>seeks++
    v.addEventListener('seeking',track)
    try{
      while(cursor<seconds&&performance.now()<deadline){
        await new Promise(resolve=>setTimeout(resolve,100))
        const next=Number(ruler.getAttribute('aria-valuenow'))
        if(next+.1<cursor)rewinds++
        cursor=next
        const now=performance.now()
        // Include a stalled poll even when the first sample after it is in sync.
        maxPollGap=Math.max(maxPollGap,Math.round(now-previous))
        previous=now
        longest=Math.max(longest,Math.round(now-within))
        if(v.seeking||v.paused||v.readyState<2)busy++
        else{
          const ms=Math.round(1000*Math.abs(v.currentTime-start-cursor))
          samples.push(ms)
          if(ms<=120)within=now
        }
      }
    }finally{v.removeEventListener('seeking',track)}
    samples.sort((a,b)=>a-b)
    return {cursor,elapsed:Math.round(performance.now()-begin),rewinds,seeks,busy,count:samples.length,
      longest,maxPollGap,p95:samples[Math.floor(samples.length*.95)],peak:samples.at(-1)}
  },{seconds,start})
  console.info('diagnostic_only · continuous picture clock',JSON.stringify(report))
  await button('Pause').click()
  await expect.poll(()=>video.evaluate((v:HTMLVideoElement)=>v.paused&&!v.seeking)).toBe(true)
  const stopped=Number(await page.locator('.ruler').getAttribute('aria-valuenow'))
  await expect.poll(position).toBeCloseTo(start+stopped,2)
  expect(report.cursor).toBeGreaterThanOrEqual(seconds)
  expect(report.rewinds).toBe(0)
  expect(report.count).toBeGreaterThan(seconds*6)
  expect(report.longest).toBeLessThan(1500)
  expect(report.p95).toBeLessThanOrEqual(120)
  await expect(video).toHaveJSProperty('muted',true)
})

test('rejects a first audio-only picture without remembering it and permits a valid retry',async({page})=>{
  await page.goto('/')
  await page.getByRole('button',{name:'Session options',exact:true}).click()
  const picker=page.getByLabel('Link video at playhead')
  await picker.setInputFiles({name:'audio.mp4',mimeType:'audio/wav',buffer:Buffer.from(wav([new Float32Array(4800)]))})
  await expect(page.getByRole('alert')).toContainText('No picture was linked',{timeout:5000})
  await expect(page.getByLabel('Muted reference picture')).toHaveCount(0)
  await expect(page.getByLabel('Remember picture link on this device')).toHaveCount(0)
  await expect(picker).toBeEnabled()
  if(await page.evaluate(()=>!!document.createElement('video').canPlayType('video/webm; codecs="vp8"'))){
    await picker.setInputFiles(fileURLToPath(new URL('./fixtures/blue.webm',import.meta.url)))
    await expect(page.getByLabel('Muted reference picture')).toHaveJSProperty('muted',true)
  }
})
