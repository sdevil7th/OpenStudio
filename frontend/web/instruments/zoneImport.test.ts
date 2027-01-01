import {it,expect} from 'vitest'
import {readMidi,excerptFor,midiPattern,writeMidi} from './midi'
import {sessionMidi,arrangeSong,type ArrangementContext} from './arrange'
import {blank,addTake,PROJECT_LIMIT} from '../session'
import {emptyPattern,type Pattern} from './pattern'
import {zoneSetup} from './zoneImport'

const held={pitch:60,velocity:84,step:0,length:32,mpe:[
  {at:0,bend:512,pressure:11,slide:80},{at:62,bend:8191,pressure:42,slide:91},
  {at:69,bend:-4096,pressure:79,slide:0}]}
const pattern:Pattern={...emptyPattern(),tempo:120,bars:2,voice:'bass',notes:[held,
  {...held,pitch:64,mpe:[{at:0,bend:-8192,pressure:92,slide:23}]}],
  controls:[{lane:'bend',step:0,value:-100},{lane:'expression',step:1,value:67}]}
const context:ArrangementContext={state:{doc:blank(),media:new Map()},budget:PROJECT_LIMIT,frame:0,commit:async()=>{}}

function smf(...tracks:number[][]){
  const data=[77,84,104,100,0,0,0,6,0,tracks.length>1?1:0,0,tracks.length,1,224]
  for(const events of tracks){
    const bytes=[...events,0,255,47,0]
    data.push(77,84,114,107,0,0,bytes.length>>8,bytes.length&255,...bytes)
  }
  return new Blob([Uint8Array.from(data)])
}
it('reopens an expressive format 0 chord with both manager lanes and chases the second bar',async()=>{
  const song=await readMidi(writeMidi(pattern))
  expect(song.parts).toHaveLength(1)
  expect(song.parts[0]).toMatchObject({zone:'lower',channel:1,voice:'bass'})
  expect(midiPattern(song,{...excerptFor(song,0),bars:2}).pattern).toEqual(pattern)
  const cut=midiPattern(song,{...excerptFor(song,0),first:2,bars:1}).pattern
  expect(cut.notes[0].mpe).toEqual([{...held.mpe[1],at:0},{...held.mpe[2],at:5}])
  const split=arrangeSong(context,song,[{index:0,voice:'keys'}],false)
  expect(split.lanes[0].segments.flatMap(s=>s.pattern.notes).find(n=>n.step===16)?.mpe)
    .toEqual(cut.notes[0].mpe)
})
it('reimports format 1 manager and voice events separately across mixed logical ports',async()=>{
  let doc=blank()
  for(let i=0;i<3;i++){
    doc=addTake(doc,'take'+i,'Layer '+i,0,192000)
    doc.tracks[i].clips[0].pattern={...pattern,notes:i===0?[{pitch:71,velocity:90,step:0,length:1}]:
      [{...held,mpe:[{...held.mpe[0],slide:i}]}],controls:[{lane:'expression',step:0,value:11*i}]}
  }
  const file=await readMidi(sessionMidi(doc))
  expect(file.parts.map(p=>p.port??0)).toEqual([0,1,2])
  for(let i=0;i<3;i++){
    const restored=midiPattern(file,excerptFor(file,i)).pattern
    expect(restored.controls?.[0].value).toBe(11*i)
    expect(restored.notes[0].mpe?.[0].slide).toBe(i||undefined)
  }
})
it('reads split-track upper members including channel 10, scales pitch and accepts pressure running status',async()=>{
  const upper=zoneSetup.map(x=>x===176?191:x)
  const track=[0,185,101,0,0,185,100,0,0,185,6,12,0,233,0,96,0,153,63,95,
    30,217,15,30,53,0,185,74,11,60,137,63,0]
  const file=smf(upper,track)
  const auto=await readMidi(file)
  expect(auto.parts[0]).toMatchObject({zone:'upper',voice:'keys',channel:16})
  expect(auto.parts[0].notes[0].mpe).toEqual([{at:0,bend:1024,pressure:0,slide:64},
    {at:1,bend:1024,pressure:15,slide:64},{at:2,bend:1024,pressure:53,slide:11}])
  expect((await readMidi(file,'standard')).parts[0].voice).toBe('drums')
  expect((await readMidi(smf(track),'upper')).parts[0].notes).toEqual(auto.parts[0].notes)
})
it('keeps undeclared files ordinary and refuses ambiguous member ownership or zone changes',async()=>{
  const chord=[0,145,60,95,0,145,63,84,120,129,60,0,0,129,63,0]
  expect((await readMidi(smf(chord))).parts[0].notes).toHaveLength(2)
  await expect(readMidi(smf(chord),'lower')).rejects.toThrow(/overlapping/)
  await expect(readMidi(smf([...chord,...zoneSetup]))).rejects.toThrow(/Changing MPE/)
  await expect(readMidi(smf([...zoneSetup,...zoneSetup.map(x=>x===176?191:x),...chord]))).rejects.toThrow(/overlap/)
})

it('splits gesture-heavy parts into editable windows without discarding a held curve',()=>{
  const song={bars:8,ppq:480,tempos:[],parts:[{track:1,channel:1,name:'MPE',voice:'keys' as const,
    notes:Array.from({length:3},(_,i)=>({pitch:60+i,velocity:85,start:0,end:15360,
      mpe:Array.from({length:512},(_,at)=>({at,bend:at,pressure:0,slide:64}))}))}]}
  const plan=arrangeSong(context,song,[{index:0,voice:'keys'}],true)
  const clips=plan.lanes[0].segments
  expect(clips).toHaveLength(2)
  expect(clips[1].pattern.notes[0].mpe?.[0]).toEqual({at:0,bend:256,pressure:0,slide:64})
  expect(clips[1].pattern.notes[0].mpe?.at(-1)?.bend).toBe(511)
})

it('resizes a declared MPE zone across silent member windows, resetting expression on re-entry',async()=>{
  function zone(members:number,delay=0) {
    const bytes=[...zoneSetup]
    bytes[0]=delay
    bytes[11]=members
    return bytes
  }
  const song=await readMidi(smf([
    ...zone(2),0,210,90,0,146,62,87,120,130,62,0,
    ...zone(1),0,210,77,0,145,64,90,120,129,64,0,
    ...zone(2),0,146,65,89,60,210,44,60,130,65,0,
  ]))
  expect(song.parts).toHaveLength(1)
  expect(song.parts[0].notes.map(n=>[n.start,n.pitch,n.mpe?.[0].pressure]))
    .toEqual([[0,62,90],[120,64,0],[240,65,0]])
  expect(song.parts[0].notes[2].mpe?.[1]).toMatchObject({at:2,pressure:44})
  await expect(readMidi(smf([...zone(2),0,146,60,80,...zone(1,60),60,130,60,0])))
    .rejects.toThrow(/held note/)
  await expect(readMidi(smf([...zone(2),0,176,64,127,0,146,60,80,60,130,60,0,
    ...zone(1,60),60,176,64,0]))).rejects.toThrow(/sustain/)
})

it('starts a forced zone after a silent pickup and ignores a pedal pressed after release',async()=>{
  const notes=[60,145,60,96,60,129,60,0]
  const delayed=await readMidi(smf(notes),'lower')
  expect(delayed.parts[0].notes[0]).toMatchObject({pitch:60,start:60,mpe:[{at:0,pressure:0}]})
  const disable=[...zoneSetup]
  disable[0]=60
  disable[11]=0
  const changed=await readMidi(smf([...zoneSetup,...notes,60,176,64,127,...disable]))
  expect(changed.parts[0].notes).toHaveLength(1)
})

it('separates expressive unisons, reuses a released lane and round-trips both layers through a session MIDI file',async()=>{
  const source=smf([...zoneSetup,
    0,176,11,91,0,209,24,0,145,60,90,0,210,52,0,146,60,96,
    30,177,74,78,0,178,74,97,30,225,0,96,0,226,0,32,
    60,129,60,0,0,177,121,0,0,145,60,77,120,129,60,0,0,130,60,0])
  const file=await readMidi(source)
  expect(file.parts.map(p=>p.layer)).toEqual([1,2])
  const first=midiPattern(file,excerptFor(file,0)).pattern
  const second=midiPattern(file,excerptFor(file,1)).pattern
  expect(first.notes).toHaveLength(2)
  expect(second.notes).toHaveLength(1)
  expect(first.notes[0]).toMatchObject({pitch:60,length:1,velocity:90,mpe:[
    {at:0,pressure:24,slide:64,bend:0},{at:1,pressure:24,slide:78,bend:0},{at:2,pressure:24,slide:78,bend:4096}]})
  expect(first.notes[1]).toMatchObject({pitch:60,step:1,velocity:77,mpe:[{at:0,pressure:0,slide:64,bend:0}]})
  expect(second.notes[0]).toMatchObject({pitch:60,length:2,velocity:96,mpe:[
    {at:0,pressure:52,slide:64,bend:0},{at:1,pressure:52,slide:97,bend:0},{at:2,pressure:52,slide:97,bend:-4096}]})
  expect(second.controls).toEqual([{lane:'expression',step:0,value:91}])
  expect(first.controls).toEqual(second.controls)
  const plan=arrangeSong(context,file,file.parts.map(({voice},index)=>({index,voice})),true)
  expect(plan.lanes).toHaveLength(2)
  let doc=blank()
  for(const [index,lane] of plan.lanes.entries()){
    const {start,length,pattern}=lane.segments[0]
    expect(pattern.notes).toEqual(index?second.notes:first.notes)
    doc=addTake(doc,'audio'+index,lane.name,start,length)
    doc.tracks[index].clips[0].pattern=pattern
  }
  const reopened=await readMidi(sessionMidi(doc))
  expect(reopened.parts.map(p=>p.port)).toEqual([1,2])
  for(const [i,expected] of [first,second].entries()){
    const actual=midiPattern(reopened,excerptFor(reopened,i)).pattern
    expect(actual.notes).toEqual(expected.notes)
    expect(actual.controls).toEqual(expected.controls)
  }
})

it('keeps independent pedal-held unisons and resolves short repeated strikes colliding after grid snap',async()=>{
  const file=await readMidi(smf([...zoneSetup,0,176,64,127,
    0,145,65,92,60,146,65,86,60,129,65,0,60,130,65,0,60,176,64,0]))
  expect(file.parts.flatMap(part=>part.notes.map(n=>n.heldUntil))).toEqual([240,240])
  const repeated=await readMidi(smf([...zoneSetup,0,145,61,64,10,129,61,0,0,145,61,98,10,129,61,0]))
  expect(repeated.parts.map((_,i)=>midiPattern(repeated,excerptFor(repeated,i)).pattern.notes[0].velocity)).toEqual([64,98])
  const tooMany=Array.from({length:16},()=>[0,145,60,80,1,129,60,0]).flat()
  await expect(readMidi(smf([...zoneSetup,...tooMany]))).rejects.toThrow(/15 expressive voices/)
})

it('allocates adjacent strikes held by the zone pedal to independent named timeline layers',async()=>{
  const file=await readMidi(smf([...zoneSetup,0,176,64,127,
    0,145,60,90,120,129,60,0,0,146,60,86,120,130,60,0,120,176,64,0]))
  expect(file.parts.map(p=>p.notes[0].heldUntil)).toEqual([360,360])
  const plan=arrangeSong(context,file,file.parts.map(({voice},index)=>({index,voice})),true)
  expect(plan.lanes.map(lane=>lane.name)).toEqual([expect.stringMatching(/Layer 1$/),expect.stringMatching(/Layer 2$/)])
  expect(plan.lanes.map(lane=>lane.segments[0].pattern.notes[0])).toMatchObject([
    {step:0,length:3,velocity:90},{step:1,length:2,velocity:86}])
})

function divideZones(lower:number,upper:number,delay=0){
  const low=[...zoneSetup],high=zoneSetup.map(n=>n===176?191:n)
  low[0]=delay
  low[11]=lower
  high[11]=upper
  return [...low,...high]
}

for(const zone of ['lower','upper'] as const)it('resets only '+zone+' member gestures and selectors on manager CC121',async()=>{
  const lower=zone==='lower',member=lower?1:14,idle=lower?2:13,other=15-member,manager=lower?0:15
  const file=await readMidi(smf([...divideZones(2,2),
    0,176+member,101,0,0,176+member,100,0,0,176+member,6,12,
    0,208+member,29,0,176+member,74,22,0,224+member,0,96,
    0,208+idle,88,0,208+other,110,0,144+member,60,95,0,144+other,55,91,
    30,160+member,60,105,30,176+manager,121,0,0,144+idle,61,90,
    30,176+member,6,36,0,224+member,0,96,0,176+other,74,98,
    30,128+member,60,0,0,128+other,55,0,0,128+idle,61,0]))
  const owner=file.parts.find(p=>p.zone===zone)!
  expect(owner.notes.map(n=>n.mpe)).toEqual([
    [{at:0,bend:1024,pressure:29,slide:22},{at:1,bend:1024,pressure:105,slide:22},
      {at:2,bend:0,pressure:0,slide:64},{at:3,bend:1024,pressure:0,slide:64}],
    [{at:0,bend:0,pressure:0,slide:64}],
  ])
  expect(file.parts.find(p=>p.zone!==zone)!.notes[0].mpe).toEqual([
    {at:0,bend:0,pressure:110,slide:64},{at:3,bend:0,pressure:110,slide:98},
  ])
})

it('moves a released member between managers, resetting wheel and pressure without crossing CC11 lanes',async()=>{
  // Ch 8 initially belongs to lower (1 + 7), moves to upper (16 - 8),
  // then returns to lower. Both RPN declarations apply at the same tick.
  const song=await readMidi(smf([
    ...divideZones(7,7),0,176,11,51,0,191,11,93,
    0,215,59,0,231,0,96,0,151,65,75,120,135,65,0,
    ...divideZones(6,8),0,151,65,94,60,215,86,60,135,65,0,
    ...divideZones(7,7),0,151,65,82,120,135,65,0
  ]))
  expect(song.parts.map(p=>p.zone)).toEqual(['lower','upper'])
  const [low,high]=song.parts.map((_,i)=>midiPattern(song,excerptFor(song,i)).pattern)
  expect(low.controls).toEqual([{step:0,lane:'expression',value:51}])
  expect(high.controls).toEqual([{step:0,lane:'expression',value:93}])
  expect(low.notes).toMatchObject([
    {step:0,velocity:75,mpe:[{bend:4096,pressure:59}]},
    {step:2,velocity:82,mpe:[{bend:0,pressure:0}]}])
  expect(high.notes).toMatchObject([{step:1,velocity:94,mpe:[{at:0,bend:0,pressure:0},{at:2,pressure:86}]}])
  const plan=arrangeSong(context,song,song.parts.map(({voice},index)=>({index,voice})),true)
  let doc=blank()
  for(const [i,lane] of plan.lanes.entries()){
    const {start,length,pattern}=lane.segments[0]
    doc=addTake(doc,'audio'+i,lane.name,start,length)
    doc.tracks[i].clips[0].pattern=pattern
  }
  const reopened=await readMidi(sessionMidi(doc))
  expect(reopened.parts).toHaveLength(2)
  for(const [i,part] of [low,high].entries()){
    const result=midiPattern(reopened,excerptFor(reopened,i)).pattern
    expect(result.notes).toEqual(part.notes)
    expect(result.controls).toEqual(part.controls)
  }
})

it('refuses held, sustained and manager channel exchanges even when the final zones do not overlap',async()=>{
  await expect(readMidi(smf([...divideZones(7,7),0,151,60,90,...divideZones(6,8,60),60,135,60,0]))).rejects.toThrow(/held note/)
  await expect(readMidi(smf([...divideZones(6,8),0,191,64,127,0,151,60,90,60,135,60,0,
    ...divideZones(7,7,60),60,191,64,0]))).rejects.toThrow(/sustain/)
  await expect(readMidi(smf([...divideZones(15,0),0,151,60,90,60,135,60,0,...divideZones(0,7)]))).rejects.toThrow(/manager channel/)
})

it('keeps the opposite end channel under a full zone and does not turn it into a manager after shrink',async()=>{
  const strike=[0,208,89,0,144,60,81,120,128,60,0]
  for(const song of [await readMidi(smf(strike),'upper'),await readMidi(smf([...divideZones(0,15),...strike]))]){
    expect(song.parts).toHaveLength(1)
    expect(song.parts[0]).toMatchObject({zone:'upper',notes:[{pitch:60,mpe:[{pressure:89}]}]})
  }
  const highest=[0,159,61,81,120,143,61,0]
  const full=await readMidi(smf([...divideZones(15,0),...highest]))
  expect(full.parts[0].notes[0]).toMatchObject({pitch:61,mpe:[{at:0}]})
  await expect(readMidi(smf([...divideZones(15,0),...highest,...divideZones(14,0),...highest])))
    .rejects.toThrow(/ordinary and expressive/)
})

for(const upper of [false,true]) it('distinguishes manager program zero from an absent program in the '+(upper?'upper':'lower')+' MPE zone',async()=>{
  const setup=zoneSetup.map(n=>upper && n===176?191:n)
  const member=upper?14:1
  const part=async(program?:number)=>{
    const manager=program===undefined?[]:[0,upper?207:192,program]
    const file=smf([...setup,0,192+member,32,...manager,0,144+member,60,90,120,128+member,60,0])
    return (await readMidi(file)).parts[0].voice
  }
  expect(await part()).toBe('bass')
  expect(await part(0)).toBe('keys')
  expect(await part(16)).toBe('organ')
})
