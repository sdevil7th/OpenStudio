import { readFileSync } from 'node:fs'
import { it, expect } from 'vitest'
import { atStep } from '../instruments/pattern'
import { arrangeSong } from '../instruments/arrange'
import { detectedMidi } from '../instruments/sessionMidi'
import { readMidi } from '../instruments/midi'
import { blank, diskCopy, FRAME_LIMIT, PROJECT_LIMIT, RATE, readFrames } from '../session'
import { analyze, bins, detector, windowFrames, windowSamples, type Heads } from './analysis'
import { analyzeSong, readLimit, songNotes } from './song'
import { transcribeSong } from './index'
import { initialize } from './model'

const module = new WebAssembly.Module(readFileSync(new URL('./pitch.wasm', import.meta.url)))
const model = Uint8Array.from(readFileSync(new URL('../../../resources/models/basic_pitch_nmp.onnx',import.meta.url)))
const tone = (frames:number) => Float32Array.from({length:frames},(_,i) => .4*Math.sin(2*Math.PI*440*i/RATE))

it('transcribes a long stereo Blob through bounded reads and keeps held notes across windows', async () => {
  const engine = await initialize(module,model.buffer)
  const frames = RATE*10
  const source = tone(frames+200)
  const media = diskCopy([source,source])
  const calls:number[] = [], progress:number[] = []
  const {song} = await analyzeSong(engine,frames,120,async (offset,count)=>{
    calls.push(count)
    return readFrames(media,offset+100,count)
  },p=>progress.push(p))
  expect(Math.max(...calls)).toBeLessThanOrEqual(readLimit)
  expect(calls.length).toBeGreaterThan(5)
  expect(progress).toHaveLength(calls.length)
  expect(progress.at(-1)).toBe(1)
  expect(song.bars).toBe(5)
  const notes = song.parts[0].notes.filter(n=>n.pitch===69)
  expect(notes).toHaveLength(1)
  expect(notes[0].start).toBe(0)
  expect(notes[0].end).toBeGreaterThanOrEqual(79)
  const plan = arrangeSong({ state:{doc:blank(),media:new Map()}, frame:0,
    budget:PROJECT_LIMIT, commit:async()=>{} },song,[{index:0,voice:'keys'}])
  expect(plan.clips).toBe(2)
  expect(plan.lanes[0].segments[1].start).toBe(atStep(120,64))
  expect(plan.divided).toBeGreaterThanOrEqual(4)
  const recovered = await readMidi(detectedMidi(song,'lead'))
  expect(recovered.parts[0].voice).toBe('lead')
  expect(recovered.parts[0].notes.filter(n=>n.pitch===69)).toEqual([
    { pitch:69, start:0, end:notes[0].end*240, velocity:notes[0].velocity },
  ])
})

it('round trips 65,536 detected events under the 1 MiB limit, refuses larger and malformed data', async () => {
  const {song} = songNotes([{pitch:60,velocity:70,confidence:1,start:0,end:0.2}],64*RATE*2,120)
  const part = song.parts[0]
  part.notes = Array.from({length:65536},(_,i)=>{
    const start = Math.floor(i/64)
    return { start,end:start+1,pitch:24+i%64,velocity:70 }
  })
  const file = detectedMidi(song,'keys')
  expect(file.size).toBeLessThan(1024*1024)
  const {parts} = await readMidi(file)
  expect(parts[0].notes).toHaveLength(65536)
  part.notes.push(part.notes[0])
  expect(()=>detectedMidi(song,'keys')).toThrow(/65,536/)
  part.notes.pop()
  part.notes[0].end = 1234567
  expect(()=>detectedMidi(song,'keys')).toThrow(/Invalid/)
})

function probe(inputs:Float32Array[]):Heads {
  return { input:new Float32Array(windowSamples), notes:new Float32Array(windowFrames*bins),
    onsets:new Float32Array(windowFrames*bins), infer() {
      inputs.push(this.input.slice())
      for (let i=0; i<windowFrames; ++i) this.notes[i*bins + 48] = 0.8
    } }
}

it('matches every interpolated sample of the full-buffer short path, even on odd stereo lengths', async () => {
  const a = tone(7*RATE+31), b = a.slice().reverse()
  const full:Float32Array[] = [], actual:Float32Array[] = []
  const original = analyze(probe(full),[a,b],120,()=>{})
  const result = await analyzeSong(probe(actual),a.length,120,(start,count)=>readFrames([a,b],start,count),()=>{})
  expect(result.skipped).toBe(original.skipped)
  expect(actual).toHaveLength(full.length)
  for (const [i,input] of actual.entries())
    expect(Buffer.from(input.buffer).equals(Buffer.from(full[i].buffer))).toBe(true)
})

it('merges brief gaps at an owned window boundary and preserves a later attack', () => {
  const d = detector(3)
  function window(start:number, end:number) {
    const notes = new Float32Array(20*bins), onset = notes.slice()
    for (let i=start;i<end;i++) notes[i*bins]=0.9
    if (start<end) onset[start*bins]=0.8
    d.append(notes,onset)
  }
  window(10,20)
  window(2,10)
  window(0,10)
  expect(d.finish()).toHaveLength(2)
})

it('preserves fractional bar boundaries and keeps stronger candidates', () => {
  const hit = { pitch:61, velocity:76, start:0.02, end:1.9, confidence:.7 }
  const length = atStep(137,16*53)
  const result = songNotes([{...hit,velocity:10,confidence:.2},hit,{...hit,pitch:23}],length,137)
  expect(result.song.bars).toBe(53)
  expect(songNotes([hit],length+1,137).song.bars).toBe(54)
  expect(result.skipped).toBe(2)
  expect(result.song.parts[0].notes[0].velocity).toBe(76)
})

it('refuses bad windows, silence and cancelled jobs without touching caller buffers', async () => {
  const samples = tone(200)
  const before = samples.slice()
  const job = new AbortController()
  job.abort()
  await expect(transcribeSong([samples],{offset:0,length:200},120,{signal:job.signal})).rejects.toMatchObject({name:'AbortError'})
  expect(samples).toEqual(before)
  await expect(transcribeSong([samples],{offset:1,length:200},120)).rejects.toThrow(/Invalid source/)
  await expect(transcribeSong([samples],{offset:0,length:FRAME_LIMIT+1},120)).rejects.toThrow(/30 minutes/)
  await expect(analyzeSong(probe([]),2,120,async()=>[Float32Array.of(1)],()=>{})).rejects.toThrow(/Incomplete/)
  await expect(analyzeSong(probe([]),2,120,async()=>[Float32Array.of(1,NaN)],()=>{})).rejects.toThrow(/Invalid/)
  await expect(analyzeSong(probe([]),2,120,async()=>[new Float32Array(2)],()=>{})).rejects.toThrow(/silent/)
})

it('validates the last source sample even when downsampling needs no interpolation at that frame', async () => {
  const source = tone(RATE)
  source[source.length-1] = NaN
  const read = (start:number,count:number)=>readFrames([source],start,count)
  await expect(analyzeSong(probe([]),source.length,120,read,()=>{})).rejects.toThrow(/Invalid source samples/)
})
