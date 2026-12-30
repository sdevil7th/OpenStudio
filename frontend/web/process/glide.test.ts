import {it,expect} from 'vitest'
import {glide,glideLimit} from './glide'
import {checkNotes,pitchHop,type Note} from './pitchRecipe'

const note:Note={midi:57,target:61,start:111,stop:6*pitchHop,phase:111,
  curve:[-10,0,5,4,3,-8],bend:[90,40,0,0,40,-20],drift:35,vibrato:90}

it('shapes each edge independently over a phase-offset note without changing the target',()=>{
  const up=glide(note,'in',40,-100)
  const both=glide(up,'out',40,200)
  expect(up.bend).toEqual([-100,-50,0,0,40,-20])
  expect(both.bend).toEqual([-100,-50,0,0,100,200])
  expect(note.bend).toEqual([90,40,0,0,40,-20])
  expect(both.target-both.midi).toEqual(4)
  checkNotes([both],6*pitchHop)
  expect(glideLimit(note)).toBe(100)
  expect(()=>glide(note,'out',120,100)).toThrow()
  expect(()=>glide({...note,bypass:true},'in',40,0)).toThrow()
  expect(()=>glide(note,'in',40,601)).toThrow()
})
