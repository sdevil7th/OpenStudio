import {expect,it} from 'vitest'
import {applyDrumStrokes, drumShape, strokeBudget, strokes} from './DrumRollEditor'
import {emptyPattern, lanes, maxRollStrokes, noteLimit, validatePattern} from './pattern'

function fixture() {
  return validatePattern({...emptyPattern(),voice:'drums',starter:'Acoustic kit',
    notes:[{pitch:38,step:0,length:1,velocity:100,delay:5,hit:{chance:87,gate:50}},
      {pitch:38,step:1,length:1,velocity:63}]})
}

it('fits softer flam and drag strokes before the accent, retaining timing, chance, gate and neighbour',()=>{
  const before=fixture(), original=structuredClone(before), note=before.notes[0]
  const flam=drumShape(strokes(note),120,'flam')
  expect(flam).toEqual([{tick:5,velocity:43},{tick:29,velocity:100}])
  expect(drumShape(flam,60,'flam')[1]).toEqual({tick:17,velocity:100})
  const drag=drumShape(flam,120,'drag')
  expect(drag).toEqual([{tick:5,velocity:43},{tick:27,velocity:57},{tick:49,velocity:100}])
  const {next,changed,focus}=applyDrumStrokes(before,note,drag)
  expect(changed).toEqual([focus])
  expect(focus).toEqual({...note,velocity:43,roll:drag.slice(1)})
  expect(next.notes[1]).toEqual(before.notes[1])
  expect(applyDrumStrokes(next,focus,drumShape(strokes(focus),120,'single')).next).toEqual(original)
  expect(before).toEqual(original)
})

it('keeps all roll hits in the source cell with integral ticks at every legal offset',()=>{
  for(let tick=0;tick<120;tick++){
    const hits=[{tick,velocity:1}]
    for(let count=2;count<=maxRollStrokes;count++) {
      if(tick+count>120) {
        expect(()=>drumShape(hits,120,'roll',count)).toThrow(/earlier/)
        continue
      }
      const roll=drumShape(hits,120,'roll',count)
      const intervals=roll.map((h,i)=>(roll[i+1]?.tick??120)-h.tick)
      expect(roll[0]).toEqual(hits[0])
      expect(Math.max(...intervals)-Math.min(...intervals)).toBeLessThanOrEqual(1)
      expect(roll.every(h=>h.velocity===1&&Number.isInteger(h.tick))&&Math.min(...intervals)>0).toBe(true)
    }
  }
  expect(drumShape([{tick:117,velocity:127}],199.9,'drag').map(h=>h.tick)).toEqual([117,118,119])
})

it('charges existing sub-hits once and frees their capacity for replacement or removal',()=>{
  const pattern=validatePattern({...emptyPattern(),voice:'drums',notes:Array.from({length:16},(_,step)=>({
    pitch:38,step,length:1,velocity:98,
    roll:drumShape([{tick:0,velocity:98}],120,'roll',step?8:2).slice(1),
  }))})
  expect(noteLimit(pattern.bars)).toBe(128)
  const cell=pattern.notes[1]
  expect(strokeBudget(pattern,cell)).toBe(8)
  const full=applyDrumStrokes(pattern,pattern.notes[0],drumShape(strokes(cell),120,'roll',8)).next
  const single=applyDrumStrokes(full,full.notes[0],[{tick:119,velocity:1}]).next
  expect(single.notes[0]).not.toHaveProperty('roll')
  expect(single.notes[0].delay).toBe(119)
  expect(strokeBudget(single,single.notes[0])).toBe(8)
  expect(()=>applyDrumStrokes(full,full.notes[0],[{tick:0,velocity:1},{tick:0,velocity:2}])).toThrow()
  expect(()=>applyDrumStrokes(full,cell,[{tick:0,velocity:2}])).toThrow(/again/)
})

it('caps a busy step by remaining performed hits rather than by visible pads',()=>{
  const pattern=validatePattern({...emptyPattern(),voice:'drums',notes:Array.from({length:127},(_,i)=>({
    pitch:lanes[i%8],step:Math.floor(i/8),length:1,velocity:83,
  }))})
  const cell=pattern.notes[0]
  expect(strokeBudget(pattern,cell)).toBe(2)
  expect(()=>applyDrumStrokes(pattern,cell,drumShape(strokes(cell),120,'drag'))).toThrow(/128/)
  const full=applyDrumStrokes(pattern,cell,drumShape(strokes(cell),120,'flam')).next
  expect(strokeBudget(full,full.notes[0])).toBe(2)
  expect(strokeBudget(full,full.notes[1])).toBe(1)
})
