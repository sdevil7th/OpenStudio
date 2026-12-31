import {expect,test,type Page} from '@playwright/test'
import {execFileSync} from 'node:child_process'
import {copyFileSync} from 'node:fs'
import {readFile} from 'node:fs/promises'
import {wav} from '../wav'

// Unsupported capabilities are expected on some browsers. A stall, corrupt
// packet or other failed encode after preparation must still fail the test.
const unavailable=/^(AAC encoder or timing checks unavailable\.|Cannot verify AAC encoder timing on this device\.|AVC encoder unavailable\.)/

// Optional second decoder for the synthetic fixture. Never send project data
// or fetch media. Normal browser tests do not require the QA host tools.
function decodeExport(path:string,ext:string,expected=48001){
  if(process.env.OPENSTUDIO_VERIFY_EXPORTS!=='1')return
  const common=['-v','error','-protocol_whitelist','file','-i',path]
  const {streams}=JSON.parse(execFileSync('ffprobe',[...common,'-show_streams','-of','json'],{encoding:'utf8'}))
  expect(streams).toHaveLength(ext==='mp4'?2:1)
  const audio=streams.find((s:{codec_type:string})=>s.codec_type==='audio')
  const codecs:Record<string,string>={
    wav:'pcm_s16le',aiff:'pcm_s24be',flac:'flac',m4a:'aac',mp4:'aac',
  }
  expect(audio).toMatchObject({channels:2,sample_rate:'48000',codec_name:codecs[ext]})
  if(ext==='mp4')expect(streams).toContainEqual(expect.objectContaining({codec_name:'h264',width:720,height:720}))
  const pcm=execFileSync('ffmpeg',['-nostdin','-xerror',...common,'-map','0:a','-f','f32le','pipe:1'],
    {maxBuffer:(expected+1024)*8})
  const frames=pcm.length/8
  // AAC may expose the padded tail of the last access unit.
  expect(frames).toBeGreaterThanOrEqual(expected)
  expect(frames).toBeLessThanOrEqual(expected+(audio.codec_name==='aac'?1023:0))
  if(ext==='mp4')execFileSync('ffmpeg',['-nostdin','-xerror',...common,'-map','0:v','-frames:v','1','-f','null','-'])
  // Opt in only for platform player checks on these synthetic exports.
  if(process.env.OPENSTUDIO_KEEP_TEST_EXPORTS==='1')
    copyFileSync(path,test.info().outputPath('fixture.'+ext))
  console.info('Independent decode',ext,frames)
  return pcm
}

// Decode the actual packets against the exported edit list. Duration alone
// cannot distinguish correctly aligned audio from leading codec silence.
async function verifyAac(page:Page,data:Buffer,frames:number){
  const mdat=data.readUInt32BE(0)+4
  const moov=mdat-4+data.readUInt32BE(mdat-4)
  expect(data.toString('ascii',mdat,mdat+4)).toBe('mdat')
  expect(data.toString('ascii',moov+4,moov+8)).toBe('moov')
  const edit=data.indexOf('elst',moov),sizes=data.indexOf('stsz',moov)
  expect(edit).toBeGreaterThan(moov)
  expect(sizes).toBeGreaterThan(edit)
  expect(data.readUInt32BE(edit+12)).toBe(frames)
  const delay=data.readUInt32BE(edit+16)
  const count=data.readUInt32BE(sizes+12)
  expect(count*1024).toBeGreaterThanOrEqual(frames+delay)
  let at=mdat+4
  const packets=Array.from({length:count},(_,i)=>{
    const from=at
    at+=data.readUInt32BE(sizes+16+4*i)
    return data.subarray(from,at).toString('base64')
  })
  const correlations=await page.evaluate(async({packets,delay,frames})=>{
    const pcm:number[]=[]
    let error:Error|undefined
    const decoder=new AudioDecoder({error:e=>{error=e},output:frame=>{
      const samples=new Float32Array(frame.numberOfFrames)
      frame.copyTo(samples,{planeIndex:0,format:'f32-planar'})
      pcm.push(...samples)
      frame.close()
    }})
    try{
      decoder.configure({codec:'mp4a.40.2',sampleRate:48000,numberOfChannels:2,description:new Uint8Array([17,144])})
      packets.forEach((packet,i)=>decoder.decode(new EncodedAudioChunk({type:'key',
        timestamp:Math.round(i*1024e6/48000),data:Uint8Array.from(atob(packet),v=>v.charCodeAt(0))})))
      await decoder.flush()
      if(error)throw error
    }finally{if(decoder.state!=='closed')decoder.close()}
    return [0,frames-512].map(from=>{
      let numerator=0,expected=0,actual=0
      for(let i=from;i<from+512;i++){
        const v=Math.sin(.02*i),sample=pcm[i+delay]
        numerator+=v*sample
        expected+=v*v
        actual+=sample*sample
      }
      return numerator/Math.sqrt(expected*actual)
    })
  },{packets,delay,frames})
  for(const correlation of correlations)expect(correlation).toBeGreaterThan(.95)
}

test('track actions keep shared media through duplicate, fold, remove, Undo and single-track export',async({page:p})=>{
  await p.setViewportSize({width:360,height:780})
  await p.goto('/')
  const click=(name:string)=>p.getByRole('button',{name,exact:true}).click()
  const row=p.locator('.track-row')
  const tone=Float32Array.from({length:48001},(_,i)=>Math.sin(.02*i)*.21)
  await p.getByLabel('Import audio file').setInputFiles({name:'Test.wav',mimeType:'audio/wav',buffer:Buffer.from(wav([tone]))})
  await expect(row).toHaveCount(1)
  await click('Track mixer')
  await click('Track properties for Test')
  await click('Duplicate track')
  await expect(row).toHaveCount(2)
  await click('Track properties for Test copy')
  await click('Collapse track')
  await expect(row.last()).toHaveAttribute('data-folded','true')
  await click('Track properties for Test copy')
  p.once('dialog',d=>d.accept())
  await click('Remove track')
  await expect(row).toHaveCount(1)
  await click('Undo')
  await expect(row).toHaveCount(2)
  await click('Track properties for Test')
  await click('Export track')
  for(const [button,ext] of [['Audio · WAV','wav'],['Audio · AIFF','aiff'],['Cover image · PNG','png'],['Audio · M4A','m4a'],['Cover video · MP4','mp4']]){
    if(ext==='m4a'||ext==='mp4'){
      await expect(p.getByText('Checking local encoders…')).toHaveCount(0)
      if(await p.getByRole('button',{name:button,exact:true}).isDisabled()){
        await expect(p.getByText(/MP4 unavailable/)).toBeVisible()
        test.info().annotations.push({type:ext,description:'Disabled before render · encoder unavailable'})
        continue
      }
    }
    await click(button)
    const error=p.getByRole('alert')
    const ready=p.getByRole('button',{name:'Save file'})
    await expect(ready.or(error),`Prepare ${ext}`).toBeVisible()
    if(await error.isVisible()){
      expect(['m4a','mp4']).toContain(ext)
      await expect(error).toHaveText(unavailable)
      test.info().annotations.push({type:ext,description:'Unsupported locally, fallback offered'})
      continue
    }
    if(ext==='png')await expect(p.getByText(/Duration ·/)).toHaveCount(0)
    await click('Inspect prepared file')
    if(ext==='wav')await expect(p.getByText('Duration · 1.000 s')).toBeVisible()
    else if(ext==='aiff')await expect(p.getByText(/Stereo · 48000 Hz · 24-bit PCM · 48001 frames/)).toBeVisible()
    else if(ext==='png')await expect(p.getByText('Cover · 720 × 720')).toBeVisible()
    else await expect(p.getByText(/Duration ·|Metadata unavailable here/)).toBeVisible()
    const pending=p.waitForEvent('download')
    await click('Save file')
    const download=await pending
    expect(download.suggestedFilename()).toBe('Test.'+ext)
    if(ext!=='png')decodeExport(await download.path(),ext)
    const data=await readFile(await download.path())
    if(ext==='wav'){
      expect(data.length).toBe(44+tone.length*4)
      expect(Math.abs(data.readInt16LE(44+80*4)/32768)).toBeCloseTo(.21,2)
    }else if(ext==='aiff'){
      expect(data.length).toBe(54+tone.length*6)
      expect(Math.abs(data.readIntBE(54+80*6,3)/8388608)).toBeCloseTo(.21,2)
    }else if(ext==='png'){
      expect(data.toString('ascii',1,4)).toBe('PNG')
      const dimensions=await p.evaluate(async source=>{
        const image=new Image()
        image.src='data:image/png;base64,'+source
        await image.decode()
        return [image.naturalWidth,image.naturalHeight]
      },data.toString('base64'))
      expect(dimensions).toEqual([720,720])
    }else{
      expect(data.toString('ascii',4,8)).toBe('ftyp')
      expect(data.includes('mp4a')).toBe(true)
      expect(data.includes('avc1')).toBe(ext==='mp4')
      await verifyAac(p,data,tone.length)
      if(ext==='mp4'){
        // One cover frame spans the whole edited mix, including its last sample.
        const edit=data.lastIndexOf('elst'),duration=data.lastIndexOf('stts')
        expect(edit).toBeGreaterThan(data.indexOf('elst'))
        expect(data.readUInt32BE(edit+12)).toBe(tone.length)
        expect(data.readUInt32BE(edit+16)).toBe(0)
        expect(data.readUInt32BE(duration+8)).toBe(1)
        expect(data.readUInt32BE(duration+12)).toBe(1)
        expect(data.readUInt32BE(duration+16)).toBe(tone.length)
      }
      test.info().annotations.push({type:ext,description:'AAC packets decoded and timing checked'})
    }
  }
  await click('Close')
  await p.reload()
  await expect(row).toHaveCount(2)
})

test('one explicit local share receives only the prepared FLAC, never the project or later PNG',async({page:p})=>{
  await p.setViewportSize({width:320,height:740})
  await p.addInitScript(()=>{
    const calls:string[]=[]
    Object.defineProperties(navigator,{
      canShare:{value:({files}:ShareData)=>files?.length===1 && files[0].type==='audio/flac'},
      share:{value:async(data:ShareData)=>{
        const [file]=data.files!
        if(!document.body.dataset.cancelled){
          document.body.dataset.cancelled='once'
          throw new DOMException('Cancelled','AbortError')
        }
        calls.push([Object.keys(data).join(),data.files!.length,file.name,file.type].join('|'))
        document.body.dataset.shared=calls.join(',')
      }},
    })
    Object.defineProperty(window,'AudioEncoder',{value:undefined})
  })
  await p.goto('/')
  const click=(name:string)=>p.getByRole('button',{name,exact:true}).click()
  const tone=Float32Array.from({length:48001},(_,i)=>Math.sin(.02*i)*.21)
  await p.getByLabel('Import audio file').setInputFiles({name:'Private.wav',mimeType:'audio/wav',buffer:Buffer.from(wav([tone]))})
  await expect(p.locator('.track-row')).toHaveCount(1)
  await click('Track mixer')
  await click('Track properties for Private')
  await click('Export track')
  await expect(p.getByText(/MP4 unavailable/)).toContainText('WAV or FLAC')
  await expect(p.getByRole('button',{name:'Audio · M4A'})).toBeDisabled()
  await expect(p.getByRole('button',{name:'Cover video · MP4'})).toBeDisabled()
  await expect(p.getByRole('button',{name:'Save file'})).toHaveCount(0)
  await click('MP3 / Ogg handoff · ZIP')
  await expect(p.getByText(/Private-audio\.zip/)).toBeVisible()
  const archiveReady=p.waitForEvent('download')
  await click('Save file')
  const zip=await readFile(await (await archiveReady).path())
  for(const item of ['Mix.wav','Readme.txt','libmp3lame','libvorbis']) expect(zip.includes(Buffer.from(item))).toBe(true)
  expect(zip.includes(Buffer.from('Timing.json'))).toBe(false)
  await click('Audio · FLAC')
  const share=p.getByRole('button',{name:'Share file',exact:true})
  await expect(share).toBeVisible()
  await share.click()
  await expect(p.getByText(/Sharing stopped/)).toBeVisible()
  await expect(p.getByRole('alert')).toHaveCount(0)
  const download=p.waitForEvent('download')
  await click('Save file')
  const file=await download
  expect(file.suggestedFilename()).toBe('Private.flac')
  decodeExport(await file.path(),'flac')
  const data=await readFile(await file.path())
  expect(data.subarray(0,4).toString()).toBe('fLaC')
  const decoded=await p.evaluate(async base64=>{
    const ctx=new OfflineAudioContext(2,1,48000)
    const audio=await ctx.decodeAudioData(Uint8Array.from(atob(base64),c=>c.charCodeAt(0)).buffer)
    return {frames:audio.length,channels:audio.numberOfChannels,level:audio.getChannelData(0)[80]}
  },data.toString('base64'))
  expect(decoded.frames).toBe(tone.length)
  expect(decoded.channels).toBe(2)
  expect(decoded.level).toBeCloseTo(tone[80],4)
  expect(await p.locator('body').getAttribute('data-shared')).toBeNull()
  await share.click()
  await expect(p.getByText(/Sharing stopped/)).toHaveCount(0)
  await click('Cover image · PNG')
  await expect(share).toHaveCount(0)
  await expect(p.locator('body')).toHaveAttribute('data-shared','files|1|Private.flac|audio/flac')
})

// Crosses five full 256-packet AAC batches, including a partial final page.
// Non-musical stereo test sweeps differ across channels and over time, so
// a duplicated middle page, shifted attack or channel swap breaks alignment.
test('long stereo exports keep both channel clocks across packet batches and the final partial page',async({page})=>{
  test.skip(process.env.OPENSTUDIO_VERIFY_EXPORTS!=='1'||process.env.OPENSTUDIO_VERIFY_LONG_EXPORTS!=='1',
    'Opt in with both local independent export checks and the longer stereo fixture.')
  test.setTimeout(120000)
  await page.setViewportSize({width:360,height:780})
  await page.goto('/')
  const click=(name:string)=>page.getByRole('button',{name,exact:true}).click()
  const seconds=process.env.OPENSTUDIO_VERIFY_FULL_TRACK==='1'?121:31
  const frames=seconds*48000+137
  // Keep the same frequency range when stretching the synthetic sweep.
  const channels=[.00000031,.000000052].map((slope,c)=>
    Float32Array.from({length:frames},(_,i)=>.21*Math.sin(i*((c?.034:.07)+slope*(31/seconds)*i))))
  await page.getByLabel('Import audio file').setInputFiles({name:'Sweep.wav',mimeType:'audio/wav',buffer:Buffer.from(wav(channels))})
  await expect(page.locator('.track-row')).toHaveCount(1)
  await click('Track mixer')
  await click('Track properties for Sweep')
  await click('Export track')
  for(const [button,ext] of [['Audio · WAV','wav'],['Audio · AIFF','aiff'],['Audio · FLAC','flac'],
    ['Audio · M4A','m4a'],['Cover video · MP4','mp4']]){
    if(ext==='m4a'||ext==='mp4'){
      await expect(page.getByText('Checking local encoders…')).toHaveCount(0)
      if(await page.getByRole('button',{name:button,exact:true}).isDisabled()){
        await expect(page.getByText(/MP4 unavailable/)).toBeVisible()
        test.info().annotations.push({type:ext,description:'Disabled before render · encoder unavailable'})
        continue
      }
    }
    await click(button)
    const error=page.getByRole('alert')
    await expect(page.getByRole('button',{name:'Save file'}).or(error)).toBeVisible({timeout:30000})
    if(await error.isVisible()){
      expect(['m4a','mp4']).toContain(ext)
      await expect(error).toHaveText(unavailable)
      console.info('Long export fallback',ext,await error.innerText())
      continue
    }
    const pending=page.waitForEvent('download')
    await click('Save file')
    const download=await pending
    expect(download.suggestedFilename()).toBe('Sweep.'+ext)
    const path=await download.path()
    const decoded=decodeExport(path,ext,frames)!
    if(ext==='mp4'||ext==='m4a'){
      const bytes=await readFile(path)
      const moov=bytes.indexOf('moov',bytes.readUInt32BE(0)+bytes.readUInt32BE(bytes.readUInt32BE(0)))
      expect(moov).toBeGreaterThan(0)
      const edit=bytes.indexOf('elst',moov)
      expect(edit).toBeGreaterThan(moov)
      expect(bytes.readUInt32BE(edit+12)).toBe(frames)
      if(ext==='mp4'){
        const coverEdit=bytes.lastIndexOf('elst')
        expect(coverEdit).toBeGreaterThan(edit)
        expect(bytes.readUInt32BE(coverEdit+12)).toBe(frames)
        expect(bytes.readUInt32BE(bytes.lastIndexOf('stts')+16)).toBe(frames)
      }
    }
    const offsets=[0,255*1024-1024,Math.floor(frames/2),1279*1024-1024,frames-2048]
    for(let packet=256;packet*1024+1024<=frames;packet+=256) offsets.push(packet*1024-1024)
    for(const from of offsets){
      for(let c=0;c<2;c++){
        let dot=0,a=0,b=0
        for(let i=from;i<from+2048;i++){
          const source=channels[c][i],sample=decoded.readFloatLE(i*8+c*4)
          dot+=source*sample
          a+=source*source
          b+=sample*sample
        }
        expect(dot/Math.sqrt(a*b),ext+' channel '+c+' frame '+from).toBeGreaterThan(.95)
      }
    }
  }
})

for(const failed of ['AAC timing','AVC cover'])test('Save As revises its choices when '+failed+' support disappears after opening',async({page})=>{
  await page.setViewportSize({width:320,height:700})
  await page.addInitScript(()=>{
    class Unexpected {
      constructor(){
        document.body.dataset.unexpectedCodec='yes'
        throw Error('An unsupported combination reached an encoder.')
      }
    }
    class Encode extends Unexpected {
      static async isConfigSupported(){return {supported:true}}
    }
    class Decode extends Unexpected {
      static async isConfigSupported(){return {supported:document.body.dataset.failCodec!=='AAC timing'}}
    }
    class Cover extends Unexpected {
      static async isConfigSupported(){return {supported:document.body.dataset.failCodec!=='AVC cover'}}
    }
    for(const [key,value] of Object.entries({AudioEncoder:Encode,AudioDecoder:Decode,AudioData:Unexpected,
      VideoEncoder:Cover,VideoFrame:Unexpected}))Object.defineProperty(window,key,{value,configurable:true})
  })
  await page.goto('/')
  const button=(name:string)=>page.getByRole('button',{name,exact:true})
  await page.getByLabel('Import audio file').setInputFiles({name:'Fallback.wav',mimeType:'audio/wav',
    buffer:Buffer.from(wav([new Float32Array(4800)]))})
  await expect(page.locator('.audio-clip')).toHaveCount(1)
  await button('Export').click()
  await button('Save as & share').click()
  const video=button('Cover video · MP4'),audio=button('Audio · M4A')
  await expect(audio).toBeEnabled()
  await expect(video).toBeEnabled()
  await button('Cover image · PNG').click()
  await expect(button('Save file')).toBeEnabled()
  await page.evaluate(value=>{document.body.dataset.failCodec=value},failed)
  await video.press('Enter')
  await expect(button('Audio · WAV')).toBeFocused()
  await expect(page.getByRole('alert')).toContainText(failed==='AAC timing'?'AAC encoder':'AVC encoder')
  await expect(button('Save file')).toHaveCount(0)
  await expect(video).toBeDisabled()
  if(failed==='AAC timing')await expect(audio).toBeDisabled()
  else await expect(audio).toBeEnabled()
  await expect(page.getByText(/MP4 unavailable/)).toBeVisible()
  expect(await page.evaluate(()=>document.body.dataset.unexpectedCodec)).toBeUndefined()
  await button('Audio · WAV').click()
  await expect(button('Save file')).toBeEnabled()
  await expect(page.getByRole('alert')).toHaveCount(0)
  expect(await page.getByRole('dialog').evaluate(el=>el.scrollWidth-el.clientWidth)).toBeLessThanOrEqual(1)
})

for(const [width,height] of [[320,700],[667,320]])test('long unbroken track names keep export controls inside the sheet at '+width,async({page})=>{
  await page.setViewportSize({width,height})
  await page.goto('/')
  const title='W'.repeat(95)
  await page.getByLabel('Import audio file').setInputFiles({name:title+'.wav',mimeType:'audio/wav',
    buffer:Buffer.from(wav([new Float32Array(4800).fill(.12)]))})
  await expect(page.locator('.audio-clip')).toHaveCount(1)
  await page.getByRole('button',{name:'Track mixer',exact:true}).click()
  await page.getByRole('button',{name:/^Track properties for W/}).click()
  await page.getByRole('button',{name:'Export track',exact:true}).click()
  const sheet=page.locator('fieldset[data-saving]')
  const check=async()=>{
    await expect(sheet).toBeVisible()
    expect(await sheet.evaluate(el=>{
      const rect=el.getBoundingClientRect()
      return Math.max(el.scrollWidth-el.clientWidth,rect.right-innerWidth,-rect.left)
    })).toBeLessThanOrEqual(1)
  }
  await check()
  await sheet.getByRole('button',{name:/WAV/}).first().click()
  await expect(sheet.getByRole('button',{name:'Save file',exact:true})).toBeVisible()
  await check()
})

test('keyboard export keeps a usable target after cancellation, preparation and dismissed sharing',async({page})=>{
  await page.setViewportSize({width:667,height:320})
  await page.addInitScript(()=>{
    const post=Worker.prototype.postMessage
    Worker.prototype.postMessage=function(message,options?:Transferable[]|StructuredSerializeOptions){
      if(message?.mode==='export' && !document.body.dataset.stalled){
        document.body.dataset.stalled='true'
        return
      }
      return Reflect.apply(post,this,[message,options])
    }
    Object.defineProperties(navigator,{
      canShare:{value:()=>true},
      share:{value:async()=>{
        await new Promise(resolve=>setTimeout(resolve,100))
        throw new DOMException('Dismissed','AbortError')
      }},
    })
  })
  await page.goto('/')
  const button=(name:string)=>page.getByRole('button',{name,exact:true})
  await page.getByLabel('Import audio file').setInputFiles({name:'Focus.wav',mimeType:'audio/wav',
    buffer:Buffer.from(wav([new Float32Array(4800)]))})
  await expect(page.locator('.audio-clip')).toHaveCount(1)
  await button('Export').click()
  await button('Save as & share').click()
  const format=button('Audio · FLAC')
  await format.press('Enter')
  const cancel=button('Cancel preparation')
  await expect(cancel).toBeFocused()
  await expect(page.locator('body')).toHaveAttribute('data-stalled','true')
  await cancel.press('Enter')
  await expect(format).toBeFocused()
  await format.press('Enter')
  await expect(button('Save file')).toBeFocused()
  const share=button('Share file')
  await share.press('Enter')
  await expect(page.getByText(/Sharing stopped/)).toBeVisible()
  await expect(share).toBeFocused()
  await share.press('Enter')
  const close=page.getByRole('dialog').getByRole('button',{name:'Close',exact:true})
  await close.focus()
  await expect(share).toBeEnabled()
  await expect(close).toBeFocused()
  await expect(page.locator('.audio-clip')).toHaveCount(1)
})
