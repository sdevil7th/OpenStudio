import { editTime } from './shell/timeSelection'
import { crc32 } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { readCollectedProject, readPortableProject } from '../src/platform/project/portableProject'
import { parseValidatedProject } from '../src/utils/projectValidation'
import { defaults, setMeter } from './metronome/preferences'
import { rackDefaults } from './process/rack'
import { archive, desktopArrangement, desktopOverdub, desktopReturn, unpack } from './archive'
import { addTake, blank, edit, RATE, type Media } from './session'

function fixture() {
  const media: Media = new Map([
    ['A', [new Float32Array([0, 1.000024, -1.1, 0.004, 0, -0]), new Float32Array([0, 0, 1, 0.2, 0, 1])]],
    ['B', [new Float32Array([0.3, 0, 0, -0.4])]],
  ])
  let doc = addTake(blank(), 'A', 'Café • voice', 400, 6)
  const id = doc.tracks[0].clips[0].id
  doc = edit(doc, id, 'trim-start', 401)
  doc = edit(doc, id, 'split', 403)
  doc = addTake(doc, 'B', '🎸', 0, 4)
  doc.tracks[1].volume = 0.72
  doc.tracks[1].muted = true
  doc.tracks[0].soloed = true
  return { doc, media }
}

async function bytes() {
  const { doc, media } = fixture()
  return Buffer.from(await archive(doc, media).arrayBuffer())
}

describe('Desktop arrangement ZIP', () => {
  async function descriptor(zip: Blob) {
    const b = Buffer.from(await zip.arrayBuffer())
    const start = 30 + b.readUInt16LE(26) + b.readUInt16LE(28)
    const text = b.subarray(start,start+b.readUInt32LE(18)).toString()
    expect(crc32(Buffer.from(text))).toBe(b.readUInt32LE(14))
    const { data } = readPortableProject(text)
    expect(parseValidatedProject(text)).toMatchObject({tempo:data.tempo, timeSignature:data.timeSignature})
    return { b, text, name:b.subarray(30,start).toString(), data }
  }
  it('keeps a decimal tempo, asymmetric meter and sample offsets without exporting private settings or dry files', async () => {
    const { doc, media } = fixture()
    doc.tempo = 137.3
    doc.metronome = setMeter(defaults,7,8)
    doc.notes = 'private revision notes'
    doc.tracks[1].clips[0].processing = {
      dry:'dry', offset:0, name:'Original', preset:{version:1,rack:rackDefaults},
    }
    media.set('dry',[new Float32Array(4)])
    const zip = await desktopArrangement(doc,media)
    const { b, name, text, data } = await descriptor(zip)
    expect(name).toBe('OpenStudio-arrangement.osproj')
    expect(readCollectedProject(text).endTime).toBeCloseTo(406/RATE,10)
    expect(data).toMatchObject({ version:'1.2.0', mediaPathMode:'project-relative-v1',
      tempo:137.3, projectSampleRate:RATE, projectPersistentId:doc.id })
    expect(data.timeSignature).toEqual({ numerator:7, denominator:8 })
    expect(data.tracks[0].clips![1]).toMatchObject({startTime:403/RATE, offset:3/RATE, filePath:'media/take-A.wav'})
    expect(data.tracks[1]).toMatchObject({muted:true, volume:.72})
    expect(b.readUInt16LE(b.length-12)).toBe(3)
    expect(b.includes('media/take-B.wav')).toBe(true)
    for (const token of ['media/take-dry.wav','OpenStudio.settings.json',doc.notes,'accents','processing']) {
      expect(b.includes(token)).toBe(false)
    }
    await expect(unpack(zip)).rejects.toThrow(/unsupported/i)
    const editable = archive(doc,media)
    expect((await descriptor(editable)).data).toMatchObject({ tempo:120, timeSignature:{numerator:4,denominator:4} })
    const reopened = await unpack(editable)
    expect(reopened.doc).toEqual(doc)
    expect(reopened.media).toEqual(media)
  })
  it('recalls channel and master settings on desktop without widening editable projects',async()=>{
    const {doc,media}=fixture()
    Object.assign(doc,{master:.45,masterMono:true,masterMuted:true})
    Object.assign(doc.tracks[0],{phase:true,pan:-.73,recordSafe:true})
    doc.tracks[1].pan=1
    const {text}=await descriptor(await desktopArrangement(doc,media))
    expect(parseValidatedProject(text)).toMatchObject({
      masterVolume:.45,masterMono:true,isMasterMuted:true,
      tracks:[{pan:-.73,phaseInverted:true,recordSafe:true,armed:false,monitorEnabled:false},
        {pan:1,phaseInverted:false,recordSafe:false,armed:false,monitorEnabled:false}],
    })
    const portable=archive(doc,media)
    expect((await descriptor(portable)).data).toMatchObject({masterVolume:1,tracks:[{pan:0},{pan:0}]})
    expect((await unpack(portable)).doc).toEqual(doc)
  })
  it('retains razor mute, gain and fade shapes in desktop output without changing the editable descriptor',async()=>{
    const doc=addTake(blank(),'dry','Take',0,200)
    const media:Media=new Map([['dry',[new Float32Array(200).fill(.2)]]])
    doc.tracks[0].clips[0].level={gain:.5,muted:false,skip:0,span:200,fadeIn:80,fadeOut:60,fadeInShape:1,fadeOutShape:2}
    const whole=await descriptor(await desktopArrangement(doc,media))
    expect(whole.data.tracks[0].clips![0]).toMatchObject({
      fadeIn:80/RATE,fadeOut:60/RATE,fadeInShape:1,fadeOutShape:2,volumeDB:expect.closeTo(-6.0206,4)
    })
    const {next}=editTime({doc,media},{from:40,to:120},'mute')
    const arrangement=await descriptor(await desktopArrangement(next.doc,next.media))
    const clips=arrangement.data.tracks[0].clips!
    expect(clips.map(c=>c.muted)).toEqual([false,true,false])
    expect(clips[1]).toMatchObject({offset:40/RATE,fadeIn:0,fadeOut:0})
    expect((clips[1].gainEnvelope as {gain:number}[])[0].gain).toBeCloseTo(Math.SQRT1_2,7)
    expect(parseValidatedProject(arrangement.text).tracks[0].clips).toMatchObject([{muted:false},{muted:true},{muted:false}])
    const backup=archive(next.doc,next.media)
    expect((await descriptor(backup)).data.tracks[0].clips![1].muted).toBeUndefined()
    expect((await unpack(backup)).doc).toEqual(next.doc)
  })
  it('keeps defaults and the full validated meter range and accepts disk audio', async () => {
    const {doc,media} = fixture()
    media.set('B',{kind:'pcm-f32',frames:4,planes:[new Blob([new Float32Array(4)])]})
    for (const [tempo,numerator,denominator] of [[120,4,4],[20,1,1],[300,32,32]]) {
      if (tempo!==120) {
        doc.tempo = tempo
        doc.metronome = setMeter(defaults,numerator,denominator)
      }
      const {data} = await descriptor(await desktopArrangement(doc,media))
      expect(data).toMatchObject({tempo,timeSignature:{numerator,denominator}})
    }
  })
  it('keeps fractional detected tempo and one bypassed mastering stage in the standalone desktop copy',async()=>{
    const {preset}=await import('../src/utils/masterFinish')
    const {defaultTone}=await import('./render/tone')
    const {doc,media}=fixture()
    doc.tempo=105.5
    doc.tempoIntent='detected'
    doc.tone={...defaultTone,style:'Neutral',finish:preset('Spiral'),bypass:true}
    const {text}=await descriptor(await desktopArrangement(doc,media))
    expect(parseValidatedProject(text)).toMatchObject({
      tempo:105.5,tempoIntent:'detected',masterFinish:{...preset('Spiral'),bypass:true}
    })
    const saved=await unpack(archive(doc,media))
    expect(saved.doc.tone).toEqual(doc.tone)
    expect(saved.doc.tempoIntent).toBe('detected')
  })
  it('refuses invalid timing, empty sessions, cancellation and desktop reference prints', async () => {
    const {doc,media} = fixture()
    await expect(desktopArrangement({...doc,tempo:41.04},media)).rejects.toThrow(/master/)
    await expect(desktopArrangement({...doc,metronome:setMeter(defaults,7,3)},media)).rejects.toThrow(/metronome/)
    await expect(desktopArrangement(blank(),new Map())).rejects.toThrow(/Add an audio/)
    const abort = new AbortController()
    abort.abort()
    await expect(desktopArrangement(doc,media,abort.signal)).rejects.toMatchObject({name:'AbortError'})
    const {text} = await descriptor(await desktopArrangement(doc,media))
    const overdub = await desktopOverdub(new Blob([text]),[new Float32Array(500)])
    await expect(desktopArrangement(overdub.doc,overdub.media)).rejects.toThrow(/Return to desktop/)
  })
})

describe('OpenStudio portable ZIP', () => {
  const song = {
    version: '1.2.0', mediaPathMode: 'project-relative-v1', tracks: [
      { id: 'keys', midiClips: [{ id: 'notes', startTime: 0.5, duration: 0.5 }] },
    ],
  }
  const original = new Blob([JSON.stringify(song)])

  it('requires a collected revision and a full reference, including MIDI duration', async () => {
    const print = [new Float32Array(RATE)]
    const ordinary = new Blob([JSON.stringify({ ...song, mediaPathMode: undefined })])
    await expect(desktopOverdub(ordinary, print)).rejects.toThrow(/Collect audio copy/)
    await expect(desktopOverdub(original, [new Float32Array(RATE / 2)])).rejects.toThrow(/time zero/)
    const duplicate = new Blob([JSON.stringify(song).replace('"tracks"', '"tracks":[], "tr\\u0061cks"')])
    await expect(desktopOverdub(duplicate, print)).rejects.toThrow(/Duplicate/)
    const { doc, media } = await desktopOverdub(original, print)
    await expect(desktopReturn(doc, media, original)).rejects.toThrow(/Add a take/)
    expect(() => edit(doc, doc.tracks[0].clips[0].id, 'delete', 0)).toThrow(/locked/)
    const reused = addTake(doc, doc.tracks[0].clips[0].asset, 'Copy', 0, 100)
    expect(() => archive(reused, media)).toThrow(/locked/)
  })

  it('rejects a changed desktop revision, ID collisions and unsafe source names on return', async () => {
    const { doc, media } = await desktopOverdub(original, [new Float32Array(RATE)])
    const next = addTake(doc, 'new', 'Take', 0, 10)
    media.set('new', [new Float32Array(10)])
    const changed = new Blob([JSON.stringify({ ...song, tempo: 138 })])
    await expect(desktopReturn(next, media, changed)).rejects.toThrow(/same collected/)
    const returned = await desktopReturn(next, media, original)
    await expect(unpack(returned)).rejects.toThrow(/unsupported/)
    next.tracks[1].clips[0].id = 'notes'
    await expect(desktopReturn(next, media, original)).rejects.toThrow(/Duplicate/)
    const invalid = addTake(doc, '../bad', 'Bad', 0, 10)
    media.set('../bad', [new Float32Array(10)])
    await expect(desktopReturn(invalid, media, original)).rejects.toThrow(/path/)
  })

  it('carries muted cuts in the returned track and keeps every original track byte unchanged',async()=>{
    const {doc,media}=await desktopOverdub(original,[new Float32Array(RATE)])
    const next=addTake(doc,'new','Take',0,100)
    media.set('new',[new Float32Array(100)])
    const edited=editTime({doc:next,media},{from:5,to:95},'mute').next
    const b=Buffer.from(await (await desktopReturn(edited.doc,edited.media,original)).arrayBuffer())
    const start=30+b.readUInt16LE(26)+b.readUInt16LE(28)
    const text=b.toString('utf8',start,start+b.readUInt32LE(18))
    expect(text).toContain(JSON.stringify(song.tracks[0]))
    const result=readPortableProject(text)
    expect(result.data.tracks[1].clips!.map(c=>!!c.muted)).toEqual([false,true,false])
  })
  it('flattens group level and mute for desktop but preserves independent controls when reopening the ZIP', async () => {
    const {doc,media} = await desktopOverdub(original,[new Float32Array(RATE)])
    const next = addTake(doc,'new','Take',0,10)
    media.set('new',[new Float32Array(10)])
    next.buses = Array.from({length:4},()=>({name:'Band',gain:.35,muted:true,pan:.3}))
    next.tracks[1].bus = 0
    next.tracks[1].volume = .7
    const editable = archive(next,media)
    for (const payload of [editable, await desktopReturn(next,media,original)]) {
      const b = Buffer.from(await payload.arrayBuffer())
      const pos = 30+b.readUInt16LE(26)+b.readUInt16LE(28)
      const project = JSON.parse(b.subarray(pos,pos+b.readUInt32LE(18)).toString())
      expect(project.tracks[1]).toMatchObject({muted:true,volume:.7*.35})
    }
    const opened = await unpack(editable)
    expect(opened.doc.tracks[1]).toMatchObject({volume:.7,muted:false,bus:0})
  })

  it('recalls the complete session, shared takes, offsets, channels and float samples losslessly', async () => {
    const { doc, media } = fixture()
    const extra: Media = new Map([...media, ['unused', [new Float32Array([1])]]])
    const saved = archive(doc, extra)
    expect(saved.type).toBe('application/zip')
    const restored = await unpack(saved)
    expect(restored.doc).toEqual(doc)
    expect(restored.media).toEqual(media)
    expect(Buffer.from(await archive(restored.doc, restored.media).arrayBuffer()))
      .toEqual(Buffer.from(await saved.arrayBuffer()))
  })

  it('uses a standard store-only directory and desktop project-relative paths with valid CRCs', async () => {
    const zip = await bytes()
    const footer = zip.length - 22
    expect(zip.readUInt32LE(footer)).toBe(0x06054b50)
    expect(zip.readUInt16LE(footer + 10)).toBe(3)
    let entry = zip.readUInt32LE(footer + 16)
    for (const name of ['OpenStudio.osproj', 'media/take-A.wav', 'media/take-B.wav']) {
      expect(zip.readUInt32LE(entry)).toBe(0x02014b50)
      expect(zip.readUInt16LE(entry + 10)).toBe(0)
      const offset = zip.readUInt32LE(entry + 42)
      expect(zip.readUInt32LE(offset)).toBe(0x04034b50)
      const start = offset + 30 + zip.readUInt16LE(offset + 26)
      expect(zip.subarray(offset + 30, start).toString()).toBe(name)
      const payload = zip.subarray(start, start + zip.readUInt32LE(entry + 24))
      expect(crc32(payload)).toBe(zip.readUInt32LE(entry + 16))
      if (name.endsWith('.osproj')) {
        const project = JSON.parse(payload.toString())
        expect(project).toMatchObject({ version: '1.2.0', mediaPathMode: 'project-relative-v1' })
        expect(project.tracks[0].clips[1]).toMatchObject({ filePath: 'media/take-A.wav', offset: 3 / 48000 })
      } else {
        expect(payload.subarray(0, 4).toString()).toBe('RIFF')
        expect(payload.readUInt16LE(20)).toBe(3)
        expect(payload.readUInt16LE(34)).toBe(32)
      }
      entry += 46 + zip.readUInt16LE(entry + 28)
    }
    expect(entry).toBe(footer)
  })

  it('rejects corruption, truncated archives, unsupported methods and alternate path names', async () => {
    const zip = await bytes()
    const central = zip.readUInt32LE(zip.length - 6)
    const source = zip.indexOf('RIFF')
    for (const index of [0, 8, 30, source - 1, source + 58, central + 42, zip.length - 1]) {
      const bad = Buffer.from(zip)
      bad[index] ^= 1
      await expect(unpack(new Blob([bad]))).rejects.toThrow()
    }
    await expect(unpack(new Blob([zip.subarray(0, -1)]))).rejects.toThrow()
    await expect(unpack(new Blob([]))).rejects.toThrow()
  })

  it('rejects valid-checksum files with incompatible audio or unsafe source names', async () => {
    const zip = await bytes()
    const central = zip.readUInt32LE(zip.length - 6)
    const wave = central + 46 + zip.readUInt16LE(central + 28)
    const local = zip.readUInt32LE(wave + 42)
    const start = local + 30 + zip.readUInt16LE(local + 26)
    const size = zip.readUInt32LE(wave + 24)
    for (const corrupt of ['sample', 'rate', 'path']) {
      const bad = Buffer.from(zip)
      if (corrupt === 'rate') bad.writeUInt32LE(44100, start + 24)
      if (corrupt === 'sample') bad.writeFloatLE(NaN, start + 58)
      if (corrupt === 'path') {
        bad.write('../', local + 30)
        bad.write('../', wave + 46)
      }
      const crc = crc32(bad.subarray(start, start + size))
      bad.writeUInt32LE(crc, local + 14)
      bad.writeUInt32LE(crc, wave + 16)
      await expect(unpack(new Blob([bad]))).rejects.toThrow()
    }
  })

  it('never archives a missing, uneven, non-finite or unsafe source', () => {
    const { doc, media } = fixture()
    expect(() => archive(doc, new Map())).toThrow(/Missing/)
    const stereo = media.get('A')!
    if (!Array.isArray(stereo)) throw Error('Expected in-memory fixture.')
    stereo[0][0] = NaN
    expect(() => archive(doc, media)).toThrow(/sample/)
    stereo[1] = new Float32Array(7)
    expect(() => archive(doc, media)).toThrow(/Unequal/)
    const invalid = addTake(blank(), '../path', 'Bad', 0, 1)
    expect(() => archive(invalid, new Map([['../path', [new Float32Array(1)]]]))).toThrow(/path/)
  })
})
