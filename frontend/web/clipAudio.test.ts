import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import {
  addTake, blank, diskCopy, PROJECT_LIMIT, RATE, readFrames, validate, type Media, type Sound,
} from './session'
import { archiveAsync, unpack } from './archive'
import { levelFor } from './clipLevel'
import { mixdown } from './mix'
import { emptyPattern,patternFrames } from './instruments/pattern'
import { printRack,restoreDry } from './process/editable'
import { rackDefaults } from './process/rack'
import { detectTransients, normalizeAudio, reverseAudio, splitAtTransients } from './clipAudio'

const wasm=new WebAssembly.Module(readFileSync(new URL('./mixer.wasm',import.meta.url)))
function fixture(samples:Sound, disk=false) {
  const doc = addTake(blank(),'source','Selected',80,samples[0].length)
  const clip = doc.tracks[0].clips[0]
  const media: Media = new Map([['source', disk ? diskCopy(samples) : samples]])
  return { state:{doc,media}, clip }
}

describe('selected audio transformations',()=>{
  it('prints backwards in bounded stereo windows, preserving offsets, original, fades, routing and archive bits',async()=>{
    const n = 5*RATE
    const left=Float32Array.from({length:n},(_,i)=>i/n)
    const right=Float32Array.from(left,x=>1-x)
    const {state,clip}=fixture([left,right],true)
    clip.offset=13
    clip.length=n-18
    clip.level={...levelFor(clip),gain:.7,fadeIn:540,fadeOut:1030}
    state.doc.tracks[0].pan=.32
    const next=await reverseAudio(state,clip.id,PROJECT_LIMIT)
    validate(next.doc,next.media)
    const [track,backup]=next.doc.tracks
    const out=track.clips[0]
    expect(track.pan).toBe(.32)
    expect(out.id).toBe(clip.id)
    expect(out.start).toBe(80)
    expect(out.level).toEqual(clip.level)
    expect(out.offset).toBe(0)
    expect(backup.muted).toBe(true)
    expect(backup.clips[0]).toEqual({...clip,id:backup.clips[0].id})
    expect(backup.clips[0].id).not.toBe(clip.id)
    expect(state.doc.tracks).toHaveLength(1)
    expect(state.media.size).toBe(1)
    const reloaded=await unpack(await archiveAsync(next.doc,next.media))
    const actual = await readFrames(reloaded.media.get(out.asset)!,0,clip.length)
    for(const [c,source] of [left,right].entries()) {
      const reversed=source.slice(13,n-5).reverse()
      expect(Buffer.from(actual[c].buffer).equals(Buffer.from(reversed.buffer))).toBe(true)
    }
    expect((await readFrames(reloaded.media.get('source')!,0,2))[0]).toEqual(left.slice(0,2))
  })

  it('sets nondestructive gain from the strongest channel after fades, ignoring trimmed samples and track gain',async()=>{
    const {state,clip}=fixture([new Float32Array([1,.2,.2,.2,.2]),new Float32Array([1,.9,.6,.4,.9])])
    clip.offset=1
    clip.length=4
    clip.level={...levelFor(clip),fadeIn:1,fadeOut:1,gain:.1}
    state.doc.tracks[0].volume=.5
    const next=await normalizeAudio(state,clip.id,0,PROJECT_LIMIT)
    validate(next.doc,next.media)
    expect(next.media).toBe(state.media)
    expect(next.doc.tracks).toHaveLength(1)
    expect(next.doc.tracks[0].clips[0].level?.gain).toBeCloseTo(1/.6)
    expect(clip.level.gain).toBe(.1)
    expect(mixdown(wasm,next.doc,next.media)[1][81]).toBeCloseTo(.5)
  })

  it('prints linked gain beyond the fader range without changing dry PCM',async()=>{
    const original=new Float32Array([0,.01,-.02])
    const {state,clip}=fixture([original])
    const next=await normalizeAudio(state,clip.id,-3,PROJECT_LIMIT)
    validate(next.doc,next.media)
    const out=next.doc.tracks[0].clips[0]
    const pcm=(await readFrames(next.media.get(out.asset)!,0,3))[0]
    expect(pcm[2]).toBeCloseTo(-(10**(-3/20)))
    expect(pcm[1]).toBeCloseTo(10**(-3/20)/2)
    expect(original).toEqual(new Float32Array([0,.01,-.02]))
    expect(next.doc.tracks[1].muted).toBe(true)
  })

  it('finds sample-accurate linked attacks, rejecting sustained retriggers, bleed and too-close hits',async()=>{
    const n = 5*RATE
    const left=new Float32Array(n), right=new Float32Array(n)
    left.fill(.65,500,9000)
    right[12000]=.009
    right[17001]=.009
    right[22541]=.5
    right[24500]=.97
    left.fill(.9,4*RATE-60,4*RATE+270)
    const {state,clip}=fixture([left,right],true)
    const cuts=await detectTransients(state,clip.id,-30,80)
    expect(cuts).toEqual([500,22541,4*RATE-60])
    expect(await detectTransients(state,clip.id,-45,80)).toEqual([500,17001,22541,4*RATE-60])
  })

  it('keeps original ID, source offsets and fade envelopes across all split points',()=>{
    const {state,clip}=fixture([new Float32Array(12000).fill(.4)])
    clip.offset=10
    clip.length=11990
    clip.level={...levelFor(clip),fadeIn:3000,fadeOut:2500}
    const next=splitAtTransients(state,clip.id,[503,6001,10002])
    const slices=next.doc.tracks[0].clips
    expect(next.media).toBe(state.media)
    expect(slices.map(c=>c.offset)).toEqual([10,513,6011,10012])
    expect(slices[0].id).toBe(clip.id)
    expect(state.doc.tracks[0].clips).toHaveLength(1)
    validate(next.doc,next.media)
    expect(mixdown(wasm,next.doc,next.media)).toEqual(mixdown(wasm,state.doc,state.media))
  })

  it('retains the original instrument and rack behind a printed slice after project reload',async()=>{
    const pattern=emptyPattern()
    pattern.notes=[{pitch:60,step:0,velocity:98,length:1}]
    const {state,clip}=fixture([new Float32Array(patternFrames(pattern)).fill(.5)])
    clip.pattern=pattern
    clip.offset=751
    clip.length=12000
    const wet=printRack(state,clip,[new Float32Array(12000).fill(.3)],{version:1,rack:rackDefaults})
    const slices=splitAtTransients(wet,clip.id,[1200,7200])
    const selected=slices.doc.tracks[0].clips[1]
    const next=await reverseAudio(slices,selected.id,PROJECT_LIMIT)
    const reloaded=await unpack(await archiveAsync(next.doc,next.media))
    const backup=reloaded.doc.tracks[1].clips[0]
    expect(backup.processing?.preset.rack).toEqual(rackDefaults)
    expect(reloaded.doc.tracks[0].clips[1].processing).toBeUndefined()
    const dry=restoreDry(reloaded,backup)
    const source=dry.doc.tracks[1].clips[0]
    expect(source.pattern).toEqual(pattern)
    expect(source.offset).toBe(751+1200)
    expect(source.length).toBe(6000)
    validate(dry.doc,dry.media)
  })

  it('rejects silent normalization, malformed cuts, storage overages, cancellations and desktop prints',async()=>{
    const {state,clip}=fixture([new Float32Array(RATE)])
    await expect(normalizeAudio(state,clip.id,-1,PROJECT_LIMIT)).rejects.toThrow('peak')
    await expect(reverseAudio(state,clip.id,RATE*4)).rejects.toThrow('space')
    const job=new AbortController()
    job.abort()
    await expect(reverseAudio(state,clip.id,PROJECT_LIMIT,{signal:job.signal})).rejects.toThrow()
    for (const cuts of [[0],[RATE],[40,40],[21,7],[1.5],[]]) {
      expect(()=>splitAtTransients(state,clip.id,cuts)).toThrow()
    }
    state.doc.desktop={version:1,trackId:state.doc.tracks[0].id,projectHash:'f'.repeat(64)}
    await expect(normalizeAudio(state,clip.id,-1,PROJECT_LIMIT)).rejects.toThrow('locked')
    await expect(reverseAudio(state,clip.id,PROJECT_LIMIT)).rejects.toThrow('locked')
    await expect(detectTransients(state,clip.id,-25,80)).rejects.toThrow('locked')
    expect(()=>splitAtTransients(state,clip.id,[500])).toThrow('locked')
    expect(state.media.size).toBe(1)
    expect(state.doc.tracks).toHaveLength(1)
  })
})
