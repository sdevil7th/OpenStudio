import {expect,it} from 'vitest'
import {shapeController,shapes,type ShapeSettings,type Shape} from './controllerShape'
import {level} from './expression'
import {emptyPattern,type Control,validatePattern} from './pattern'
import {excerptFor,midiPattern,readMidi,writeMidi} from './midi'

const settings:ShapeSettings={mode:'linear',first:0,last:120,cycles:1,curve:50,
  tilt:0,offset:0,scale:100,tolerance:0}
const source:Control[]=[{step:0,lane:'expression',value:5},{step:1,lane:'bend',value:-1600},
  {step:4,lane:'expression',value:115},{step:11,lane:'expression',value:80}]

it('draws each supported controller shape without changing held values outside the window or the other lane',()=>{
  for(const mode of Object.keys(shapes) as Shape[]){
    const {points}=shapeController(source,'expression',16,2,6,{...settings,mode})
    for(let i=0;i<16;i++){
      if(i<2||i>6)expect(level(points,'expression',i)).toBe(level(source,'expression',i))
      expect(level(points,'bend',i)).toBe(level(source,'bend',i))
    }
    expect(validatePattern({...emptyPattern(),controls:points}).controls).toEqual(points)
    expect(source).toHaveLength(4)
  }
  const values=(mode:Shape)=>shapeController(source,'expression',16,2,6,{...settings,mode}).values
  expect(values('linear')).toEqual([0,30,60,90,120])
  expect(values('reverse')).toEqual([115,115,115,5,5])
  expect(values('sine')).toEqual([60,120,60,0,60])
  expect(values('triangle')).toEqual([0,60,120,60,0])
  expect(values('step')).toEqual([0,0,0,0,120])
})

it('scales around neutral, offsets, tilts, preserves limits and bounds thinning error on held steps',()=>{
  const shift={...settings,mode:'transform' as const,scale:-200,offset:32,tilt:120}
  expect(shapeController(source,'expression',16,2,6,shift).values).toEqual([127,127,0,0,0])
  expect(shapeController(source,'bend',16,1,3,shift).values).toEqual([3352,3232,3112])
  const linear=shapeController(source,'expression',16,2,6,settings)
  const thin=shapeController(linear.points,'expression',16,2,6,{...settings,mode:'thin',tolerance:35})
  expect(thin.values).toEqual([0,0,60,60,120])
  expect(thin.points.length).toBeLessThan(linear.points.length)
})

it('refuses invalid ranges and impossible waves or single-step tilt',()=>{
  for(const end of [0,5.2,16,Infinity])expect(()=>shapeController(source,'bend',16,2,end,settings)).toThrow()
  for(const bad of [{first:128},{last:NaN},{mode:'sine' as const,cycles:2},
    {mode:'transform' as const,offset:-128}])
    expect(()=>shapeController(source,'expression',16,2,6,{...settings,...bad})).toThrow()
  expect(()=>shapeController(source,'expression',16,2,2,{...settings,mode:'transform',tilt:1})).toThrow(/tilt/)
})

it('preserves exact CC11 and signed bend endpoints on a MIDI round trip',async()=>{
  const expression=shapeController([],'expression',16,0,5,settings)
  const bend=shapeController(expression.points,'bend',16,0,5,{...settings,first:-8192,last:8191})
  const file=writeMidi({...emptyPattern(),notes:[{step:0,pitch:60,length:16,velocity:90}],controls:bend.points})
  const song=await readMidi(file)
  expect(midiPattern(song,excerptFor(song,0)).pattern.controls).toEqual(bend.points)
})
