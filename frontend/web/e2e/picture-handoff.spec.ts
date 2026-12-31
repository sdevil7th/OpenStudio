import {test,expect} from '@playwright/test'
import {execFileSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {join} from 'node:path'
import {readFile,writeFile,copyFile,mkdir} from 'node:fs/promises'
import {wav} from '../wav'
import {crc32} from '../stream/containers'

const fixture=fileURLToPath(new URL('./fixtures/blue.webm',import.meta.url))

test('hand off a trimmed reference and align the decoded desktop review with the WAV',async({page},info)=>{
  await page.setViewportSize({width:320,height:680})
  await page.goto('/')
  test.skip(!await page.evaluate(()=>!!document.createElement('video').canPlayType('video/webm; codecs="vp8"')),'Requires VP8.')
  const click=(name:string)=>page.getByRole('button',{name,exact:true}).click()
  const sound=Float32Array.from({length:144000},(_,i)=>i%7000===1?.1:0)
  await page.getByLabel('Import audio file').setInputFiles({name:'Pulse.wav',mimeType:'audio/wav',buffer:Buffer.from(wav([sound]))})
  await expect(page.locator('.audio-clip')).toHaveCount(1)
  await click('Session options')
  await page.getByLabel('Link video at playhead').setInputFiles(fixture)
  await expect.poll(()=>page.getByLabel('Muted reference picture').evaluate((v:HTMLVideoElement)=>v.duration)).toBeCloseTo(3,1)
  await click('Session options')
  await page.getByLabel('Picture start (s)').fill('0.25')
  await page.getByText(/Source trim ·/).click()
  await page.getByLabel('Source in (s)').fill('0.5')
  await page.getByLabel('Source out (s)').fill('1.5')
  await click('Apply trim and start')
  await click('Export')
  await click('Save as & share')
  await click('Picture handoff · ZIP')
  await expect(page.getByText(/Supply the original video separately/)).toBeVisible()
  expect(await page.getByRole('dialog').evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1)
  const next=page.waitForEvent('download')
  await click('Save file')
  const download=await next
  expect(download.suggestedFilename()).toMatch(/-picture\.zip$/)
  const data=await readFile(await download.path())
  const entries=new Map<string,Buffer>()
  for(let i=0;data.readUInt32LE(i)===0x04034b50;){
    const nameEnd=i+30+data.readUInt16LE(i+26)
    const start=nameEnd+data.readUInt16LE(i+28)
    const end=start+data.readUInt32LE(i+18)
    const bytes=data.subarray(start,end)
    expect(crc32(bytes)).toBe(data.readUInt32LE(i+14))
    entries.set(data.toString('utf8',i+30,nameEnd),bytes)
    i=end
  }
  expect([...entries.keys()]).toEqual(['Mix.wav','Timing.json','Readme.txt'])
  const timing=JSON.parse(entries.get('Timing.json')!.toString())
  expect(timing).toMatchObject({audio:{from:12000,to:60000},picture:{from:24000,to:72000},mixFrames:144000})
  const guide=entries.get('Readme.txt')!.toString()
  expect(guide).not.toContain('blue.webm')
  const mix=entries.get('Mix.wav')!
  expect(mix.length).toBe(44+4*144000)
  await click('MP3 / Ogg handoff · ZIP')
  await expect(page.getByText(/-audio\.zip/)).toBeVisible()
  const audioReady=page.waitForEvent('download')
  await click('Save file')
  const archive=await readFile(await (await audioReady).path())
  expect(archive.includes(mix)).toBe(true)
  expect(archive.includes(Buffer.from('Timing.json'))).toBe(false)
  if(!process.env.OPENSTUDIO_VERIFY_EXPORTS)return
  const cwd=info.outputPath('review')
  await mkdir(cwd,{recursive:true})
  await writeFile(join(cwd,'Mix.wav'),mix)
  for(const [encoder,quality,file] of [['libmp3lame','2','Mix.mp3'],['libvorbis','6','Mix.ogg']]){
    const convert=['-nostdin','-n','-i','Mix.wav','-map','0:a:0','-map_metadata','-1','-c:a',encoder,'-q:a',quality,file]
    expect(archive.includes(Buffer.from('ffmpeg '+convert.join(' ')+'\n'))).toBe(true)
    execFileSync('ffmpeg',['-loglevel','error',...convert],{cwd})
    const pcm=execFileSync('ffmpeg',['-loglevel','error','-i',file,'-f','s16le','-'],{cwd})
    expect(Math.abs(pcm.length-4*144000)).toBeLessThanOrEqual(4*1024)
    expect(pcm.some(x=>x!==0)).toBe(true)
  }
  await copyFile(fixture,join(cwd,'Reference.video'))
  const args=['-nostdin','-n','-ss','0.500000','-i','Reference.video','-i','Mix.wav','-map','0:v:0','-map','1:a:0',
    '-vf','trim=duration=1.000000','-af','atrim=start_sample=12000:end_sample=60000,asetpts=PTS-STARTPTS',
    '-map_metadata','-1','-map_chapters','-1','-fps_mode','passthrough','-c:v','ffv1','-c:a','pcm_s16le','Review.mkv']
  expect(guide).toContain('ffmpeg '+args.join(' ')+'\n')
  execFileSync('ffmpeg',['-loglevel','error',...args],{cwd})
  const audio=execFileSync('ffmpeg',['-loglevel','error','-i','Review.mkv','-map','0:a:0','-f','s16le','-'],{cwd})
  expect(audio.some(v=>v!==0)).toBe(true)
  expect(audio.equals(mix.subarray(44+4*12000,44+4*60000))).toBe(true)
  const frames=execFileSync('ffprobe',['-v','error','-select_streams','v:0','-count_frames','-show_entries','stream=nb_read_frames','-of','csv=p=0','Review.mkv'],{cwd})
  expect(Number(frames.toString().trim())).toBe(10)
})

test('private Android origin offers ZIP save with Files guidance instead of a rejected share request',async({page,baseURL})=>{
  const origin='https://appassets.androidplatform.net'
  await page.route('**/*',async route=>{
    const url=new URL(route.request().url())
    if(url.protocol==='blob:'&&url.origin===origin)return route.continue()
    if(url.origin!==origin||url.protocol!=='https:'||route.request().method()!=='GET')return route.abort()
    await route.fulfill({response:await page.request.get(baseURL+url.pathname)})
  })
  await page.setViewportSize({width:370,height:680})
  await page.goto(origin+'/')
  test.skip(!await page.evaluate(()=>!!document.createElement('video').canPlayType('video/webm; codecs="vp8"')),'Requires VP8.')
  const click=(name:string)=>page.getByRole('button',{name,exact:true}).click()
  await page.getByLabel('Import audio file').setInputFiles({name:'Phone.wav',mimeType:'audio/wav',buffer:Buffer.from(wav([new Float32Array(48000)]))})
  await expect(page.locator('.audio-clip')).toHaveCount(1)
  await click('Session options')
  await page.getByLabel('Link video at playhead').setInputFiles(fixture)
  await expect.poll(()=>page.getByLabel('Muted reference picture').evaluate((v:HTMLVideoElement)=>v.duration)).toBeCloseTo(3,1)
  await click('Export')
  await click('Save as & share')
  await click('Picture handoff · ZIP')
  await expect(page.getByRole('button',{name:'Save file'})).toBeEnabled()
  await expect(page.getByText('Save the ZIP, then share it from Files.')).toBeVisible()
  await expect(page.getByRole('button',{name:'Share file'})).toHaveCount(0)
})

test('on a narrow phone, split the local picture, leave a gap and relink identical video from a renamed file',async({page})=>{
  await page.setViewportSize({width:320,height:680})
  await page.goto('/')
  test.skip(!await page.evaluate(()=>!!document.createElement('video').canPlayType('video/webm; codecs="vp8"')),'Requires VP8.')
  const click=(name:string)=>page.getByRole('button',{name,exact:true}).click()
  const video=page.locator('video[aria-label="Muted reference picture"]')
  await page.getByLabel('Import audio file').setInputFiles({name:'Pulse.wav',mimeType:'audio/wav',
    buffer:Buffer.from(wav([new Float32Array(144000).fill(.1)]))})
  await expect(page.locator('.audio-clip')).toHaveCount(1)
  await click('Session options')
  await page.getByLabel('Link video at playhead').setInputFiles(fixture)
  await expect.poll(()=>video.evaluate((v:HTMLVideoElement)=>v.duration)).toBeCloseTo(3,1)
  await click('Session options')
  await page.getByLabel('Remember picture link on this device').check()
  await page.getByText('Edit picture segments · 1').click()
  await page.getByLabel('Split at project time (s)').fill('.25')
  await click('Split segment')
  await expect(page.getByLabel('Selected segment')).toHaveValue('1')
  await page.getByLabel('Segment start (s)').fill('0.1')
  await click('Apply picture segments')
  await expect(page.getByText(/without overlapping/)).toBeVisible()
  await page.getByLabel('Segment start (s)').fill('0.75')
  expect(await page.getByRole('dialog').evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1)
  // A suspended local file provider must not own the panel after Cancel.
  await page.evaluate(()=>{
    const read=Blob.prototype.arrayBuffer
    Blob.prototype.arrayBuffer=function(){
      Blob.prototype.arrayBuffer=read
      document.body.dataset.pendingPicture='yes'
      return new Promise(resolve=>window.addEventListener('finish-old-video',()=>resolve(read.call(this)),{once:true}))
    }
  })
  await click('Apply picture segments')
  await expect(page.locator('body')).toHaveAttribute('data-pending-picture','yes')
  await click('Cancel video check')
  await expect(page.getByRole('button',{name:'Apply picture segments'})).toBeEnabled()
  await click('Apply picture segments')
  await expect(page.getByText('Segment 1 / 2')).toBeVisible()
  await page.evaluate(()=>window.dispatchEvent(new Event('finish-old-video')))
  await page.locator('.ruler').click({position:{x:40,y:8}})
  await expect(page.getByText('Picture gap · paused')).toBeVisible()
  await expect(video).toBeHidden()
  await click('Session options')
  await click('Undo picture edit')
  await expect(video).toBeVisible()
  await click('Session options')
  await click('Redo picture edit')
  await expect(page.getByText('Picture gap · paused')).toBeVisible()
  await page.reload()
  await click('Session options')
  await expect(page.getByText(/2 saved segments/)).toBeVisible()
  await page.getByLabel('Relink picture').setInputFiles({name:'renamed.webm',mimeType:'video/webm',buffer:await readFile(fixture)})
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.locator('.ruler').click({position:{x:80,y:8}})
  await expect(page.getByText('Segment 2 / 2')).toBeVisible()
  await expect.poll(()=>video.evaluate((v:HTMLVideoElement)=>v.currentTime)).toBeCloseTo(.5,1)
  await click('Export')
  await click('Save as & share')
  await expect(page.getByText(/2 picture segments/)).toBeVisible()
  await click('Picture handoff · ZIP')
  const save=page.waitForEvent('download')
  await click('Save file')
  const data=await readFile(await (await save).path())
  expect(data.includes(Buffer.from('"version": 2'))).toBe(true)
  expect(data.includes(Buffer.from('Segment 2 · WAV 0.750000'))).toBe(true)
  expect(data.includes(Buffer.from('renamed.webm'))).toBe(false)
})

test('a single project Undo and Redo move audio and the local reference together',async({page})=>{
  await page.setViewportSize({width:390,height:770})
  await page.goto('/')
  test.skip(!await page.evaluate(()=>!!document.createElement('video').canPlayType('video/webm; codecs="vp8"')),'Requires VP8.')
  const click=(name:string)=>page.getByRole('button',{name,exact:true}).click({timeout:5000})
  await page.getByLabel('Import audio file').setInputFiles({name:'Local.wav',mimeType:'audio/wav',
    buffer:Buffer.from(wav([new Float32Array(144000)]))})
  const audio=page.locator('.audio-clip')
  await expect(audio).toHaveCount(1)
  await click('Session options')
  await page.getByLabel('Link video at playhead').setInputFiles(fixture)
  await expect.poll(()=>page.locator('video[aria-label="Muted reference picture"]').evaluate((v:HTMLVideoElement)=>v.duration)).toBeCloseTo(3,1)
  await audio.click({position:{x:24,y:20}})
  const left=()=>audio.evaluate((a:HTMLElement)=>a.style.getPropertyValue('--x'))
  const initial=await left()
  await click('Session options')
  await page.getByLabel('Remember picture link on this device').check()
  const offset=()=>page.evaluate(()=>{
    const key=Object.keys(localStorage).find(k=>k.startsWith('openstudio.reference.v1.'))!
    return JSON.parse(localStorage.getItem(key)!).at
  })
  const original=await offset()
  await page.getByText('Move picture with selected clips (1)').click({timeout:5000})
  await page.getByLabel('Shift by seconds').fill('0.25')
  await click('Move clips and picture')
  await expect.poll(offset).toBe(original+12000)
  await expect.poll(left).not.toBe(initial)
  await click('Undo')
  await expect.poll(offset).toBe(original)
  await expect.poll(left).toBe(initial)
  await click('Redo')
  await expect.poll(offset).toBe(original+12000)
  await expect.poll(left).not.toBe(initial)
})

test('muted picture shows the correct decoded color after forward and backward ruler seeks',async({page},info)=>{
  test.skip(process.env.OPENSTUDIO_VERIFY_EXPORTS!=='1','Requires local FFmpeg with the VP8 encoder.')
  await page.setViewportSize({width:370,height:730})
  await page.goto('/')
  test.skip(!await page.evaluate(()=>!!document.createElement('video').canPlayType('video/webm; codecs="vp8"')),'Requires VP8.')
  // Three one-second color cards exercise real decoding, including a seek
  // backwards across a keyframe. A correct currentTime alone is insufficient.
  const file=info.outputPath('cards.webm')
  execFileSync('ffmpeg',['-nostdin','-loglevel','error','-n',
    ...['red','lime','blue'].flatMap(color=>['-f','lavfi','-i','color=c='+color+':s=64x64:r=10:d=1']),
    '-filter_complex','[0:v][1:v][2:v]concat=n=3:v=1:a=0','-an','-c:v','libvpx','-g','10',file])
  await page.getByLabel('Import audio file').setInputFiles({name:'Silence.wav',mimeType:'audio/wav',
    buffer:Buffer.from(wav([new Float32Array(144000)]))})
  await expect(page.locator('.audio-clip')).toHaveCount(1)
  await page.getByRole('button',{name:'Session options',exact:true}).click()
  await page.getByLabel('Link video at playhead').setInputFiles(file)
  const video=page.getByLabel('Muted reference picture')
  await expect(video).toBeVisible()
  await expect(video).toHaveJSProperty('muted',true)
  await expect.poll(()=>video.evaluate((v:HTMLVideoElement)=>v.duration)).toBeCloseTo(3,1)
  for(const second of [0,2,1,0]){
    await page.locator('.ruler').click({position:{x:(second+.5)*80,y:8}})
    await expect.poll(()=>video.evaluate((v:HTMLVideoElement)=>{
      if(v.readyState<2||v.seeking)return -1
      const canvas=document.createElement('canvas')
      const ctx=canvas.getContext('2d')!
      ctx.drawImage(v,0,0,1,1)
      const rgb=ctx.getImageData(0,0,1,1).data.slice(0,3)
      // Match the card by dominance, allowing different YUV to RGB conversions.
      return rgb.findIndex((value,i)=>value>200 && rgb.every((other,j)=>j===i||value-other>150))
    })).toBe(second)
    await expect(video).toBeVisible()
  }
})
