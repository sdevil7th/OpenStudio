import { expect,it } from 'vitest'
import { emptyPattern } from './pattern'
import { noteKeys, position, toggleKey } from './grid'
import { transform } from './transform'

const chord = { ...emptyPattern(), notes: [
  { step:1, length:2, pitch:65, velocity:80 }, { step:1,length:1,pitch:72,velocity:127 },
  { step:8,length:1,pitch:65,velocity:40 },
] }
const options = { first:1, last:1, steps:3, semitones:-2, velocity:12, copy:true }
it('copies a chord, retains unselected notes and clamps velocity without mutating the source', () => {
  const result = transform(chord, options)
  expect(result.count).toBe(2)
  expect(result.next.notes).toHaveLength(5)
  expect(result.next.notes.slice(2,4)).toEqual([
    {step:4,length:2,pitch:63,velocity:92},{step:4,length:1,pitch:70,velocity:127},
  ])
  expect(chord.notes[0].pitch).toBe(65)
})
it('targets one pitch and rejects collisions and overhangs as one edit', () => {
  expect(transform(chord,{...options,pitch:72,copy:false}).count).toBe(1)
  expect(() => transform(chord,{...options,steps:7,semitones:0})).toThrow(/overlap/)
  expect(() => transform(chord,{...options,steps:14})).toThrow(/outside/)
  expect(() => transform(chord,{...options,pitch:45})).toThrow(/No notes/)
})

it('keeps a noncontiguous selection through validation, edits only those notes and catches stale selections',()=>{
  const picks=noteKeys([chord.notes[0],chord.notes[2]])
  const selection=toggleKey(toggleKey(picks,chord.notes[1]),chord.notes[1])
  const change={...options,first:0,last:8,selection,copy:false}
  const result=transform(chord,change)
  expect(picks).toEqual(selection)
  expect(result.next.notes).toEqual([
    chord.notes[1],{pitch:63,length:2,velocity:92,step:4},{pitch:63,length:1,velocity:52,step:11},
  ])
  expect(noteKeys(result.changed)).toEqual(new Set(['63/4','63/11']))
  expect(()=>transform(chord,{...change,last:2})).toThrow(/changed/)
})

it('draws a time-weighted velocity ramp across chord onsets in either direction',()=>{
  const pattern={...chord,notes:[...chord.notes.slice(0,2),{...chord.notes[0],step:3},chord.notes[2]]}
  const edits={first:0,last:15,steps:0,semitones:0,velocity:0,copy:false,operation:'ramp' as const}
  const ramp={from:30,to:100}
  expect(transform(pattern,{...edits,ramp}).next.notes.map(n=>n.velocity)).toEqual([30,30,50,100])
  expect(transform(pattern,{...edits,ramp:{from:100,to:30}}).next.notes.map(n=>n.velocity)).toEqual([100,100,80,30])
  expect(()=>transform(pattern,{...edits,ramp,last:1})).toThrow(/different steps/)
  expect(()=>transform(pattern,{...edits,ramp:{from:0,to:30}})).toThrow(/velocities/)
  expect(pattern.notes[0].velocity).toBe(80)
})

it('places bar and beat accents on exact sixteenth boundaries without extending saved patterns',()=>{
  const meter={numerator:3,denominator:8,accents:[true,false,true]}
  expect(position(4,meter)).toMatchObject({bar:1,beat:3,accent:true,downbeat:false})
  expect(position(6,meter)).toMatchObject({bar:2,beat:1,accent:true,downbeat:true})
  expect(position(16)).toMatchObject({bar:2,beat:1,downbeat:true})
  expect(position(2,{...meter,denominator:32})).toMatchObject({bar:2,beat:2,downbeat:false})
  const pattern={...emptyPattern(),voice:'drums' as const,notes:[1,2,5,6].map(step=>({pitch:36,velocity:96,step,length:1}))}
  const result=transform(pattern,{first:0,last:15,steps:0,semitones:0,velocity:0,copy:false,operation:'accent',meter})
  expect(result.next.notes.map(n=>n.velocity)).toEqual([96,112,96,112])
  expect(result.next).not.toHaveProperty('meter')
})

it('replaces chord release timing only when explicitly changing the length',()=>{
  const pattern={...emptyPattern(),notes:[{step:0,length:16,pitch:63,velocity:82,releaseTrim:96}]}
  const select={...options,first:0,last:15,steps:0,copy:false}
  expect(transform(pattern,select).next.notes[0].releaseTrim).toBe(96)
  expect(transform(pattern,{...select,operation:'legato'}).next.notes[0]).not.toHaveProperty('releaseTrim')
  const note=transform(pattern,{...select,operation:'length',length:1}).next.notes[0]
  expect(note.length).toBe(1)
  expect(note).not.toHaveProperty('releaseTrim')
  expect(pattern.notes[0].releaseTrim).toBe(96)
})

it('strums a range in both directions, preserving loose releases, velocity and a lone pickup',()=>{
  const p={...emptyPattern(),tempo:120,notes:[
    {step:0,length:3,pitch:40,velocity:96},
    {step:0,length:2,pitch:47,velocity:93,releaseTrim:5},
    {step:0,length:2,pitch:56,velocity:72},
    {step:3,length:1,pitch:45,velocity:44},
    {step:4,length:3,pitch:40,velocity:100,delay:17},
    {step:4,length:3,pitch:52,velocity:110,delay:17},
  ]}
  const next=transform(p,{operation:'strum',first:0,last:5,steps:0,semitones:0,copy:false,velocity:0,
    strum:{direction:'alternate',spreadMs:50,velocityDrop:12}}).next
  expect(next.notes.map(n=>n.delay??0)).toEqual([0,25,48,0,65,17])
  expect(next.notes.map(n=>n.velocity)).toEqual([96,87,60,44,88,110])
  expect(next.notes.map(n=>(n.step+n.length)*120-(n.releaseTrim??0))).toEqual([360,235,240,480,840,840])
  expect(p.notes[1].delay).toBeUndefined()
})

it('moves a long stroke over a step boundary, keeping releases and trimming expired gestures',()=>{
  const p={...emptyPattern(),tempo:250,notes:[{step:0,pitch:64,length:4,velocity:90},
    {step:0,pitch:77,length:4,velocity:90,mpe:[0,4,9].map(at=>({at,bend:0,pressure:88,slide:64}))}]}
  const next=transform(p,{operation:'strum',first:0,last:0,steps:0,semitones:0,copy:false,velocity:0,
    strum:{direction:'down',spreadMs:120,velocityDrop:0}}).next
  expect(next.notes[1]).toMatchObject({step:2,length:2,pitch:77,velocity:90})
  expect(next.notes[1].delay).toBeUndefined()
  expect(next.notes[1].mpe?.map(p=>p.at)).toEqual([0,4])
})

it('does not collapse a fast stroke into a single tick, truncate an attack, or move lone notes',()=>{
  const plan={first:1,last:1,steps:0,semitones:0,copy:false,velocity:0,operation:'strum' as const}
  const notes=[{...chord.notes[0],pitch:56},...chord.notes]
  expect(()=>transform({...chord,notes},{...plan,strum:{direction:'down',spreadMs:1,velocityDrop:0}})).toThrow(/Increase/)
  expect(()=>transform(chord,{...plan,pitch:65})).toThrow(/start together/)
  expect(()=>transform({...chord,tempo:200},{...plan,strum:{direction:'down',spreadMs:110,velocityDrop:0}})).toThrow(/release/)
  expect(()=>transform(chord,{...plan,strum:{direction:'up',spreadMs:10,velocityDrop:-1}})).toThrow()
})
