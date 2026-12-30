import { expect,it } from 'vitest'
import { levelAt, TouchWrite } from './touchWrite'
import { LanePlayer } from './stream/lanePlayer'
import { FRAME_LIMIT } from './session'

it('preserves the existing ramp outside the pass, collapses holds and keeps the last change in a tick',()=>{
  const line=[{frame:0,gain:.1},{frame:60000,gain:.7}]
  const run=new TouchWrite('automation',line)
  run.write(1000,.2)
  run.write(1000,.6)
  for(let i=1;i<=240;i++) run.write(1000+i*200,.6)
  const saved=run.finish(50000)
  expect(run.points.length).toBe(2)
  for(const t of [0,1,512,999,50001,55000,60000,61000])
    expect(levelAt(saved,'automation',t)).toBeCloseTo(levelAt(line,'automation',t),12)
  expect(levelAt(saved,'automation',12000)).toBe(.6)
  expect(line).toHaveLength(2)
})
it('preserves the end of a hold when the current clock tick first extends and then breaks the line',()=>{
  const run=new TouchWrite('automation',undefined)
  for(const frame of [1000,1500,2000,3000])run.write(frame,.5)
  run.write(3000,.6)
  run.write(3000,.5)
  run.write(3000,0)
  const line=run.finish(4000)
  expect(levelAt(line,'automation',2000)).toBe(.5)
  expect(levelAt(line,'automation',2500)).toBe(.25)
  expect(levelAt(line,'automation',3000)).toBe(0)
})
it('rejects loop wraps, malformed changes and point overflow without damaging source lanes',()=>{
  const run=new TouchWrite('panLine',undefined)
  run.write(40,-.75)
  expect(()=>run.write(41,-1.2)).toThrow()
  expect(()=>run.write(1,0)).toThrow()
  expect(()=>run.write(FRAME_LIMIT+1,0)).toThrow()
  const full=Array.from({length:128},(_,i)=>({frame:i,gain:i%2}))
  const edit=new TouchWrite('automation',full)
  edit.write(500,.4)
  expect(()=>edit.finish(4000)).toThrow(/128/)
  expect(full).toHaveLength(128)
})
it('does not write an impulse when a gesture starts and ends on the same clock tick',()=>{
  const original=[{frame:25,gain:.2}]
  const run=new TouchWrite('automation',original)
  run.write(25,.99)
  expect(()=>run.finish(25)).toThrow(/longer/)
  expect(original).toEqual([{frame:25,gain:.2}])
})
it('transitions to a live balance value and follows the original envelope again after release and seek',()=>{
  const line=[{frame:40,gain:.25},{frame:700,gain:-.5}]
  const pan=new LanePlayer(line,0)
  for(let i=0;i<100;i++) pan.read(i)
  pan.touch(-1)
  for(let i=100;i<339;i++) expect(pan.read(i)).toBeGreaterThan(-1)
  expect(pan.read(339)).toBe(-1)
  pan.touch(null)
  for(let i=340;i<579;i++) pan.read(i)
  expect(pan.read(579)).toBeCloseTo(levelAt(line,'panLine',579),10)
  expect(pan.read(20)).toBe(.25)
})
