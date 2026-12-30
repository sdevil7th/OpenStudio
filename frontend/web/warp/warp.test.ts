import { afterEach, expect, it, vi } from 'vitest'
import { meterMap } from '../metronome/meterMap'
import { tempoMap } from '../metronome/tempoMap'
import { gridFrame, type Division } from '../shell/grid'
import { extras, restoreSettings } from '../settings'
import { archiveAsync, desktopArrangement, openSession, unpack } from '../archive'
import { addTake, blank, diskCopy, FRAME_LIMIT, PROJECT_LIMIT, RATE, readFrames, validate } from '../session'
import { drySound, printRack } from '../process/editable'
import { rackDefaults } from '../process/rack'
import { fitBeats, addAnchors, checkMap, maxFrames, minSegment, snapAnchors } from './map'
import { checkEdit, installWarp, renderWarp } from './render'
import { readWarp, recallWarp } from './recipe'
import { stretch, warpAudio } from './stretch'

const zero = {source:0,target:0}
const mapTo = (target:number, source=RATE)=>[zero, {source,target}]
const target = RATE + 1999
const pitched = ()=>Float32Array.from({length:RATE},(_,i)=>Math.sin(2*Math.PI*440*i/RATE)*0.4)
const map = mapTo(target)
const peaks = {before: new Float32Array(0), after:new Float32Array(0)}
function take() {
  const doc = addTake(blank(), 'voice','Voice',800,RATE)
  const clip = doc.tracks[0].clips[0]
  const pcm = pitched()
  const media = new Map([['voice',[pcm]]])
  return {doc,media,clip,pcm}
}

it('copies identity exactly and anchors impulses to arbitrary interior frames on both channels', ()=>{
  const pcm = pitched()
  expect(stretch([pcm],mapTo(RATE))[0].every((x,i)=>x===pcm[i])).toBe(true)
  const pulses = new Float32Array(RATE)
  const from = 21013, to = 25471
  pulses[0]=0.375
  pulses[from-1]=-0.25
  pulses[from]=0.875
  pulses[RATE-1]=-0.125
  const [l,r]=stretch([pulses,pulses.map(v=>-v)], [zero,{source:from,target:to},map[1]])
  expect(l.length).toBe(target)
  expect([l[0],l[to-1],l[to],l[target-1]]).toEqual([0.375,-0.25,0.875,-0.125])
  expect(l.filter(n=>n!==0)).toHaveLength(4)
  expect(l.every((x,i)=>x===-r[i])).toBe(true)
})

it('preserves linked stereo phase and cycle count per second during expansion and compression', ()=>{
  const pcm = pitched(), copy=pcm.slice()
  for (const frames of [RATE/2, RATE*2, target]) {
    const [a,b]=stretch([pcm,pcm.map(x=>-x)],mapTo(frames))
    expect(a.length).toBe(frames)
    expect(a.every((x,i)=>Number.isFinite(x)&&x===-b[i])).toBe(true)
    let cycles=0
    for (let i=1;i<a.length;i++) if (a[i-1]<=0 && a[i]>0) cycles++
    expect(Math.abs(cycles-440*frames/RATE)).toBeLessThanOrEqual(2)
  }
  expect(pcm.every((n,i)=>n===copy[i])).toBe(true)
})

it('keeps channels aligned, including short plateaus and silent spans on irregular segment lengths', ()=>{
  for (const frames of [minSegment,5643,7231,12003]) {
    const dry = new Float32Array(frames).fill(0.375)
    const silent = new Float32Array(frames)
    for (const count of [frames+1,frames*2,Math.max(minSegment,Math.ceil(frames/2))]) {
      const [a,b]=stretch([dry,silent],mapTo(count,frames))
      expect(a.every(x=>x===0.375)).toBe(true)
      expect(b.every(x=>x===0)).toBe(true)
    }
  }
  expect(()=>stretch([new Float32Array(RATE).fill(NaN)],map)).toThrow('finite')
  expect(()=>stretch([pitched(),new Float32Array(20)],map)).toThrow('stereo')
})

it('adds aligned anchors and refuses crossing, fractional, overlong and unsupported segments', ()=>{
  expect(addAnchors(mapTo(RATE*2))[1]).toEqual({source:RATE/2,target:RATE})
  expect(addAnchors(mapTo(RATE),[1,4800,4900,11000,47999])).toHaveLength(4)
  for (const bad of [mapTo(11000),mapTo(RATE,RATE-1),mapTo(0),mapTo(3.3),
    [zero,{source:34000,target:48001},map[1]], [zero,{source:0,target:1},map[1]],
    [zero,{source:4799,target:5000},map[1]], [zero,{source:4800,target:9999},map[1]]])
    expect(()=>checkMap(bad,RATE)).toThrow()
  expect(()=>checkMap(mapTo(maxFrames+1,maxFrames), maxFrames)).toThrow()
})

it('guards locked items, overlapping neighbors, storage, stale inputs and partial fade spans', ()=>{
  const {doc,clip,media}=take(), state={doc,media}
  const check = ()=>checkEdit(state,clip,map,PROJECT_LIMIT)
  expect(()=>checkEdit(state,clip,map,12)).toThrow('space')
  expect(()=>checkEdit(state,{...clip},map,PROJECT_LIMIT)).toThrow('current')
  expect(()=>checkEdit(state,clip,mapTo(RATE),PROJECT_LIMIT)).toThrow('move')
  doc.desktop={version:1,projectHash:'a'.repeat(64),trackId:doc.tracks[0].id}
  expect(check).toThrow('desktop')
  delete doc.desktop
  clip.locked=true
  expect(check).toThrow('Unlock')
  delete clip.locked
  clip.start=FRAME_LIMIT-RATE
  expect(check).toThrow('30-minute')
  clip.start=0
  doc.tracks[0].clips.push({...clip,start:RATE,id:'next'})
  expect(check).toThrow('overlap')
  doc.tracks[0].clips[1].start=target
  expect(check).not.toThrow()
  clip.level={fadeIn:100,fadeOut:200,skip:33,span:RATE+33,gain:1,muted:false}
  expect(check).toThrow('trimmed')
  delete clip.level
  const result = {clip, map, sound:[new Float32Array(target)], source:[pitched()], ...peaks}
  expect(()=>installWarp(state,clip,result,PROJECT_LIMIT)).toThrow('source changed')
})

it('prints one slice, retains its rack and dry offset in a muted independent take and round-trips the ZIP', async ()=>{
  const state=take()
  state.media.set('voice',[new Float32Array(RATE+12)])
  state.clip.offset=12
  state.clip.groupId='verse'
  state.clip.level={gain:0.7,fadeIn:200,fadeOut:120,skip:0,span:RATE,muted:false}
  const first=printRack(state,state.clip,[state.pcm],{version:1,rack:{...rackDefaults,delay:15}})
  const clip = first.doc.tracks[0].clips[0]
  const source = first.media.get(clip.asset)!
  const sound = stretch(await readFrames(source,0,clip.length),map)
  const next=installWarp(first,clip,{clip,source,map,sound,...peaks},PROJECT_LIMIT)
  validate(next.doc,next.media)
  const reopened=await unpack(await archiveAsync(next.doc,next.media))
  const [edited,original]=reopened.doc.tracks
  expect(edited.clips[0]).toMatchObject({id:clip.id,start:800,length:target,offset:0,groupId:'verse',
    level:{...clip.level,span:target}})
  expect(edited.clips[0].processing).toBeUndefined()
  expect(original.muted).toBe(true)
  expect(original.clips[0].groupId).toBeUndefined()
  expect(original.clips[0].processing).toEqual(clip.processing)
  expect((await drySound(reopened,original.clips[0]))[0].length).toBe(RATE)
  const trimmed={...original.clips[0],offset:12000,length:24000}
  const dry=await drySound(reopened,trimmed)
  expect(dry[0].length).toBe(24000)
  const cropped=recallWarp(trimmed.warpSource!,trimmed.offset,trimmed.length)!
  expect(cropped.map).toEqual(mapTo(Math.round(target*0.75)-Math.round(target*0.25),24000))
  const printed=await readFrames(reopened.media.get(edited.clips[0].asset)!,0,target)
  expect(printed[0].every((v,i)=>v===sound[0][i])).toBe(true)
  expect(first.doc.tracks).toHaveLength(1)
  expect(first.media.size).toBe(2)
  expect(clip.length).toBe(RATE)
})

afterEach(()=>vi.unstubAllGlobals())
it('cancels before dispatch and in progress without detaching shared stereo project audio', async ()=>{
  const {clip,doc,pcm}=take()
  const media = new Map([['voice',diskCopy([pcm,pcm.map(x=>-x)])]])
  const abort = new AbortController(), terminate=vi.fn()
  const post=vi.fn()
  vi.stubGlobal('Worker',class {
    terminate=terminate
    postMessage(data:{sound:Float32Array[]},buffers: ArrayBuffer[]){
      post()
      expect(buffers).toHaveLength(2)
      structuredClone(data,{transfer:buffers})
      abort.abort()
    }
  })
  await expect(renderWarp({doc,media},clip,map,PROJECT_LIMIT,{signal:AbortSignal.abort()})).rejects.toMatchObject({name:'AbortError'})
  expect(post).not.toHaveBeenCalled()
  await expect(renderWarp({doc,media},clip,map,PROJECT_LIMIT,{signal:abort.signal})).rejects.toMatchObject({name:'AbortError'})
  expect(post).toHaveBeenCalledOnce()
  expect(terminate).toHaveBeenCalledOnce()
  expect((await readFrames(media.get('voice')!,0,RATE))[1].every((x,i)=>x===-pcm[i])).toBe(true)
  expect(doc.tracks).toHaveLength(1)
})

it('uses project position and tempo changes for desktop swing and keeps both edges fixed', ()=>{
  const doc = {...blank(), tempo:120, tempoMarkers:[{id:'slower',frame:RATE,tempo:60}]}
  const start=RATE/2
  const points = [zero,{source:45000,target:45000},{source:RATE*2,target:RATE*2}]
  const snap=(strength:number,swing:number)=>snapAnchors(doc,start,points,0.5,strength,swing)
  expect(snap(100,0)).toEqual([zero,{source:45000,target:48000},points[2]])
  expect(snap(50,0)[1].target).toBe(46500)
  expect(snap(100,50)[1].target).toBe(53880)
  expect(snap(0,0)).toEqual(points)
  expect(()=>snap(105,0)).toThrow('strength')
  expect(()=>snapAnchors(blank(),0,[zero,{source:4800,target:4800},map[1]],1,100,0)).toThrow('crowd')
})

it('matches project snap on both sides of a pickup, including the short last interval', ()=>{
  const doc = {...blank(),tempo:120,meterMarkers:[
    {id:'pickup',frame:30000,numerator:3,denominator:4,accents:[true,false,false]},
    {id:'reset',frame:79001,numerator:3,denominator:4,accents:[true,false,false]},
  ],tempoMarkers:[{id:'slow',frame:62000,tempo:90.3}]}
  const map=tempoMap(doc.tempo,doc.tempoMarkers)
  const meters=meterMap(map,undefined,doc.meterMarkers)
  const start=5000, end={source:180000,target:180000}
  const snap=(frame:number,step:number,strength=100,swing=0)=>{
    const local=frame-start
    return start+snapAnchors(doc,start,[zero,{source:local,target:local},end],step,strength,swing)[1].target
  }
  // The preceding quarter is at 24000. Even with swing, the mid-point
  // between that quarter and the next downbeat belongs to the downbeat.
  expect(snap(26999,1)).toBe(24000)
  expect(snap(26999,1,100,100)).toBe(30000)
  expect(snap(27000,1)).toBe(30000)
  expect(snap(27000,1,100,100)).toBe(30000)
  expect(snap(28000,1,50)).toBe(29000)
  expect(snap(54000,1)).toBe(54000)
  expect(snap(42000,.5,100,50)).toBe(44940)
  expect(snap(30000,1,100,100)).toBe(30000)
  const grids:[number,Division][]=[[1,'1/4'],[.5,'1/8'],[.25,'1/16'],[1/3,'1/8T']]
  for (const [step,division] of grids) {
    const grid={map,meters,division,tempo:doc.tempo,meter:meters[0],snap:true,musical:true}
    for (const frame of [26421,27999,30000,30001,54000,63000,79000,79001,99000,111111]) {
      expect(snap(frame,step)).toBe(gridFrame(frame,grid))
    }
  }
})

it.each([-12,-4,4,12])('applies an exact relative %i semitone request at the original duration',semitones=>{
  const pcm=pitched(), copy=pcm.slice()
  const [a,b]=warpAudio([pcm,pcm.map(x=>-x)],mapTo(RATE),semitones)
  expect(a).toHaveLength(RATE)
  expect(a.every((x,i)=>Number.isFinite(x)&&x===-b[i])).toBe(true)
  let cycles=0
  for(let i=1;i<a.length;i++) if(a[i-1]<=0 && a[i]>0) cycles++
  expect(Math.abs(cycles-440*2**(semitones/12))).toBeLessThan(3)
  expect(pcm.every((n,i)=>n===copy[i])).toBe(true)
})

it('retains a bounded warp map, relative pitch and imported groove only on the original source through ZIP',async()=>{
  const state=take()
  const {clip,media}=state
  const source=media.get(clip.asset)!
  const groove={id:'g',name:'Kick',gridBeats:.5,offsets:[0,.1],velocities:[96,null]}
  const points=[zero,{source:24000,target:24567},map[1]]
  const sound=warpAudio([state.pcm],points,4)
  const next=installWarp(state,clip,{clip,source,map:points,sound,semitones:4,groove,...peaks},PROJECT_LIMIT)
  const reopened=await unpack(await archiveAsync(next.doc,next.media))
  const [printed,original]=reopened.doc.tracks
  expect(printed.clips[0].warpSource).toBeUndefined()
  const recipe=original.clips[0].warpSource!
  expect(recipe).toEqual({offset:0,semitones:4,map:points,groove})
  // A slice may temporarily hide the recipe, but joining source bounds later
  // must still allow recall. Equal values share exactly one ZIP entry.
  const duplicate={...original.clips[0],id:'copy',start:RATE+1000,warpSource:structuredClone(recipe)}
  const settings=extras({...reopened.doc,tracks:[{...original,clips:[original.clips[0],duplicate]}]})!
  expect(settings.warpBank).toEqual([recipe])
  expect(settings.tracks[0].warpSources).toEqual([0,0])
  const fresh=structuredClone(reopened.doc)
  delete fresh.tracks[1].clips[0].warpSource
  const broken=structuredClone(extras(reopened.doc)!)
  broken.tracks.find(t=>t.warpSources)!.warpSources![0]=1
  expect(()=>restoreSettings(fresh,broken)).toThrow(/settings/)
  expect(fresh.tracks[1].clips[0].warpSource).toBeUndefined()
  const rerender=warpAudio([state.pcm],recipe.map,recipe.semitones)
  expect(rerender[0].every((v,i)=>v===sound[0][i])).toBe(true)
  expect(()=>readWarp({...recipe,semitones:13})).toThrow(/semitones/)
  expect(()=>readWarp({...recipe,map:mapTo(2*RATE)})).toThrow(/intermediate/)
  expect(()=>readWarp({...recipe,groove:{...groove,offsets:[1,0]}})).toThrow(/settings/)
  expect(()=>readWarp({...recipe,offset:-1})).toThrow(/settings/)
  expect(()=>readWarp({...recipe,map:[zero,{source:0,target:500},map[1]]})).toThrow()
})

it('fits a steady source to a changing clock with a nonzero start and redundant markers',()=>{
  const start=1345
  const doc={tempo:120,tempoMarkers:[{id:'a',frame:start+1,tempo:120},
    {id:'b',frame:start+RATE,tempo:90},{id:'c',frame:start+112000,tempo:110}]}
  expect(fitBeats(doc,start,2*RATE,4)).toEqual([zero,{source:RATE,target:RATE},{source:2*RATE,target:112000}])
  expect(fitBeats({tempo:120},start,2*RATE,3.5)).toEqual(mapTo(84000,2*RATE))
  expect(()=>fitBeats(doc,start+RATE-1,2*RATE,4)).toThrow()
  expect(()=>fitBeats(doc,start,2*RATE,4.1)).toThrow(/quarter notes/)
  expect(()=>fitBeats(doc,FRAME_LIMIT-1,2*RATE,4)).toThrow(/30 minutes/)
})

it('prints a pitched steady loop once across a tempo change and keeps private groove intent in the editable ZIP',async()=>{
  const state=take(), {clip,doc,media}=state
  doc.tempo=120
  doc.tempoMarkers=[{id:'change',frame:clip.start+RATE/2,tempo:90}]
  const points=fitBeats(doc,clip.start,clip.length,2)
  const groove={id:'g',name:'Private groove',gridBeats:.5,offsets:[0,.1],velocities:[96,null]}
  const sound=warpAudio([state.pcm],points,4)
  const next=installWarp(state,clip,{clip,source:media.get(clip.asset)!,map:points,sound,semitones:4,groove,...peaks},PROJECT_LIMIT)
  const backup=await unpack(await archiveAsync(next.doc,next.media))
  expect(backup.doc.tracks[1].clips[0].warpSource).toMatchObject({map:points,semitones:4,groove})
  const bundle=await desktopArrangement(backup.doc,backup.media)
  expect(Buffer.from(await bundle.arrayBuffer()).includes(groove.name)).toBe(false)
  const reopened=await openSession(bundle)
  const [printed,source]=reopened.doc.tracks
  const rendered=printed.clips[0]
  expect(reopened.doc.tempoMarkers).toEqual(doc.tempoMarkers)
  expect(rendered).toMatchObject({start:clip.start,length:56000,offset:0})
  expect(source.muted).toBe(true)
  expect(source.clips[0].warpSource).toBeUndefined()
  const [samples]=await readFrames(reopened.media.get(rendered.asset)!,0,rendered.length)
  expect(samples.every((v,i)=>v===sound[0][i])).toBe(true)
})

it('projects trimmed boundaries on the saved clock and preserves the original map for untrim',()=>{
  const saved=readWarp({offset:72,semitones:-4,map:[zero,{source:48000,target:48960},{source:96000,target:96000}]})
  const recalled=recallWarp(saved,12072,72000)!
  expect(recalled).toEqual({offset:12072,semitones:-4,map:[zero,{source:36000,target:36720},{source:72000,target:72000}]})
  expect(recallWarp(saved,48072,48000)!.map).toEqual(mapTo(47040))
  expect(recallWarp(saved,72,96000)).toBe(saved)
  expect(saved.map[1]).toEqual({source:48000,target:48960})
  expect(recallWarp(saved,71,48000)).toBeUndefined()
  expect(recallWarp(saved,72,96001)).toBeUndefined()
  expect(recallWarp(saved,48071,48000)).toBeUndefined()
  expect(recallWarp(saved,72,300)).toBeUndefined()
})

it('rounds absolute targets only and refuses a pitch-shifted interval shorter than 100 ms',()=>{
  const saved=readWarp({offset:0,semitones:4,map:mapTo(50000)})
  expect(recallWarp(saved,11,20020)!.map).toEqual(mapTo(20855,20020))
  expect(recallWarp(saved,0,5000)).toBeUndefined()
})
