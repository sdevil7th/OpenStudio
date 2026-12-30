import {readFileSync} from 'node:fs'
import {expect,it} from 'vitest'
import {addTake,blank,diskCopy,isDisk,RATE,type Media} from '../session'
import {PageMixer} from '../stream/render'
import {reviewTake,type Cue} from './cues'
import {backingSources,backingWindow,renderBacking,type BackingJob} from './dialogueBed'

const wasm=new WebAssembly.Module(readFileSync(new URL('../mixer.wasm',import.meta.url)))
function setup(){
  const bed=addTake(blank(),'bed','Music',0,RATE*4)
  const doc=addTake(bed,'voice','Voice',RATE*2+1200,RATE)
  // Multiple audible references, including one source at a different level.
  const selected=doc.tracks[1].clips[0]
  selected.offset=9
  const duplicate={...doc.tracks[1],volume:.8,id:'duplicate',clips:[{...selected,id:'copy'}]}
  doc.tracks.push(duplicate)
  const cue:Cue={id:'cue',from:2*RATE,to:3*RATE+4800,text:'A word'}
  cue.take=reviewTake(cue,selected)
  doc.cues=[cue]
  const silent=new Float32Array(4*RATE).fill(.125)
  const left=new Float32Array(RATE+9).fill(.25)
  left.fill(.5,0,9)
  const media:Media=new Map()
  media.set('voice',diskCopy([left,new Float32Array(RATE+9).fill(-.2)]))
  media.set('bed',diskCopy([silent]))
  const job:BackingJob={wasm,doc,media,clipId:selected.id,cueId:cue.id}
  return {job,cue,bed,selected}
}

it('uses only the stereo approval once with exact late entry, source offset, end and unchanged backing',async()=>{
  const {job,cue,bed}=setup()
  const alternate=job.doc.tracks[2]
  job.doc.tracks.push({...alternate,id:'copy-track',clips:[{...alternate.clips[0],id:'copy-clip',asset:'alias'}]})
  job.media.set('alias',job.media.get('voice')!)
  const before=structuredClone(job.doc)
  const baseline=await new PageMixer(wasm,{doc:bed,media:job.media}).page(cue.from,cue.to)
  const pair=await renderBacking(job)
  expect(pair.sound).toHaveLength(2)
  expect(pair.other).toHaveLength(2)
  for(const [ch,delta] of [.25,-.2].entries()){
    const line=pair.sound[ch],music=pair.other[ch]
    expect(line.length).toBe(cue.to-cue.from)
    expect(music.length).toBe(line.length)
    const expected=(ch?baseline.right:baseline.left)[2000]*.35
    for(const frame of [0,1199,1200,16384,32768,RATE+1199,RATE+1200,line.length-1]){
      expect(music[frame]).toBeCloseTo(expected,6)
      expect(line[frame]-music[frame]).toBeCloseTo(frame>=1200&&frame<1200+RATE?.35*delta:0,6)
    }
  }
  expect(job.doc).toEqual(before)
})

it('supports muted mono ADR and uses the same attenuation for high raw audio on both sides',async()=>{
  const {job}=setup()
  job.doc.tracks[1].muted=true
  job.media.set('voice',[new Float32Array(RATE+9).fill(4)])
  const {sound,other}=await renderBacking(job)
  expect(sound[0][1500]).toBeCloseTo(.35,6)
  expect(sound[1][1500]).toBeCloseTo(sound[0][1500],6)
  expect(other[0][1500]).toBeGreaterThan(0)
  expect(other[0][1500]).toBeCloseTo(sound[0][0],6)
})

it('refuses a silent bed, stale selection, invalid samples and master mute',async()=>{
  const {job}=setup()
  await expect(renderBacking({...job,clipId:'other'})).rejects.toThrow('approved')
  await expect(renderBacking({...job,doc:{...job.doc,masterMuted:true}})).rejects.toThrow('master')
  job.doc.tracks[0].muted=true
  await expect(renderBacking(job)).rejects.toThrow('No audible backing')
  job.doc.tracks[0].muted=false
  job.media.set('voice',[new Float32Array(RATE+9).fill(NaN)])
  await expect(renderBacking(job)).rejects.toThrow('Invalid')
})

it('uses exact resident slices, reuses disk handles, preserves aliases and stops before worker launch on cancellation',async()=>{
  const original=[new Float32Array(1000).subarray(8,16)]
  const disk=diskCopy(original)
  const media:Media=new Map()
  media.set('a',original);media.set('b',original);media.set('disk',disk)
  const ctl=new AbortController()
  const copy=await backingSources(media,ctl.signal)
  expect(copy.get('disk')).toBe(disk)
  expect(copy.get('a')).toBe(copy.get('b'))
  const source=copy.get('a')!
  expect(isDisk(source)&&source.planes[0].size).toBe(32)
  ctl.abort()
  await expect(backingSources(media,ctl.signal)).rejects.toMatchObject({name:'AbortError'})
})

it('excludes unrelated clips without removing channels and cancels during a large single-plane copy',async()=>{
  const {job,cue}=setup()
  const extended=addTake(job.doc,'unused','Later',cue.to,10)
  const source=[new Float32Array(1100000)]
  job.media.set('unused',source)
  const bounded=backingWindow(extended,job.media,cue)
  expect(bounded.media.has('unused')).toBe(false)
  expect(bounded.doc.tracks).toHaveLength(extended.tracks.length)
  expect(bounded.doc.tracks.at(-1)?.clips).toEqual([])
  const ctl=new AbortController()
  const jobCopy=backingSources(job.media,ctl.signal)
  ctl.abort()
  await expect(jobCopy).rejects.toMatchObject({name:'AbortError'})
})
