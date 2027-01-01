import {compileDrumPattern, type DrumPattern} from '../../src/utils/drumPatterns'
import {lanes} from './kit'
import {isStudioKit,studioKitPitches} from './studioKit'
import type {Note,Pattern} from './pattern'

// Chance depends on the compiler row, not the MIDI pitch. Keep the original
// twelve rows and assign the remaining pitches in a stable order independent
// of the visible pad banks. The desktop compiler accepts at most 32 rows.
const allRows=[...lanes,...studioKitPitches.filter(n=>!lanes.includes(n)).sort((a,b)=>a-b)]
const kitPages=[allRows.slice(0,32),allRows.slice(32)]

// Resolve once per pattern render or export. The desktop compiler handles
// swing, tempo-independent gate lengths and reproducible per-lane chance.
// At 60 BPM, one second is one beat and a sixteenth is exactly .25 s.
// Share attack timing between rendered PCM, hardware playback and both
// MIDI writers. Preserve each release and never cross the next cell.
export function performed(pattern:Pattern):Note[] {
  const grid=scheduled(pattern)
  const notes=grid.some(n=>n.roll) ? grid.flatMap(expandRoll).sort((a,b)=>a.step-b.step||a.pitch-b.pitch) : grid
  if(!notes.some(n=>n.delay||n.releaseTrim))return notes
  return notes.map(n=>{
    if(!n.delay&&!n.releaseTrim)return n
    const shift=Math.min((n.delay??0)/120,Math.max(0,n.length-1/120),Math.max(0,Math.floor(n.step)+119/120-n.step))
    return {...n,step:n.step+shift,length:n.length-shift-(n.releaseTrim??0)/120}
  }).sort((a,b)=>a.step-b.step||a.pitch-b.pitch)
}
// Chance resolves once for the group. Keep all strokes inside the swung
// cell. A gate can never extend past the next contact on the same pad.
function expandRoll(note:Note):Note[] {
  if(!note.roll)return [note]
  const {roll,delay,...hit}=note
  const strokes=[{tick:delay??0,velocity:note.velocity},...roll]
  const start=Math.floor(note.step)
  const swing=Math.round(120*(note.step-start))
  // Reserve a full MIDI tick for every later stroke, including tick 119.
  // Otherwise a tight flam plus swing can produce two simultaneous attacks.
  let next=swing
  const ticks=strokes.map(({tick},i)=>{
    const target=swing+Math.round(tick*(120-swing)/120)
    const at=Math.min(120-strokes.length+i,Math.max(next,target))
    next=at+1
    return at
  })
  return strokes.map(({velocity},i)=>{
    const span=(ticks[i+1]??120)-ticks[i]
    return {...hit,velocity,step:start+ticks[i]/120,length:span*(note.hit?.gate||100)/12000}
  })
}

function scheduled(pattern:Pattern):Note[] {
  if(pattern.voice!=='drums'||(!pattern.rhythm&&!pattern.notes.some(n=>n.hit))) return pattern.notes
  const result:Note[]=[]
  const steps=pattern.bars*16
  const pages=isStudioKit(pattern.starter) && pattern.notes.some(n=>!lanes.includes(n.pitch)) ? kitPages : [lanes]
  for(let base=0;base<steps;base+=64){
    const size=Math.min(64,steps-base)
    const cells=new Map(pattern.notes.filter(n=>n.step>=base&&n.step<base+size)
      .map(n=>[n.pitch*128+n.step-base,n]))
    for(const [page,pitches] of pages.entries()){
      const rows=pitches.map(pitch=>Array.from({length:size},(_,i)=>cells.get(pitch*128+i)))
      if(!rows.some(row=>row.some(Boolean)))continue
      const drum:DrumPattern={
        id:'portable',name:'Drums',channel:10,pitchCount:pitches.length,notes:pitches,
        stepSize:'1/16',stepCount:size,swing:pattern.rhythm?.swing??0,
        // Independent chance streams for equal row/column pairs on page 2.
        seed:((pattern.rhythm?.seed??1)-1+base/64+page*0x40000000)%2147483647+1,
        laneNames:pitches.map(p=>'Pad '+p),mutedRows:pitches.map(()=>false),
        steps:rows.map(row=>row.map(Boolean)),
        velocities:rows.map(row=>row.map(n=>n?.velocity??1)),
        probabilities:rows.map(row=>row.map(n=>n?.hit?.chance??100)),
        gates:rows.map(row=>row.map(n=>n?.hit?.gate||100)),
      }
      const active=new Map<number,Note>()
      for(const e of compileDrumPattern(drum,0,60,[]).events){
        if(e.note===undefined) continue
        const step=e.timestamp*4
        if(e.type==='noteOn'){
          const original=cells.get(e.note*128+Math.floor(step))
          if(!original) throw Error('Could not match a scheduled drum hit.')
          const note={...original,step:base+step}
          result.push(note)
          active.set(e.note,note)
        } else if(e.type==='noteOff'){
          const note=active.get(e.note)
          if(!note) throw Error('Unexpected drum gate.')
          note.length=base+step-note.step
          active.delete(e.note)
        }
      }
      if(active.size) throw Error('Unclosed drum gate.')
    }
  }
  return result.sort((a,b)=>a.step-b.step||a.pitch-b.pitch)
}

// Fit three eighth-note triplets into one quarter using the existing
// 120-tick subdivisions. Preserve the anchor hit and reject collisions.
export function tripletHits(pattern:Pattern, selected:ReadonlySet<Note>) {
  if (pattern.voice!=='drums' || !selected.size) throw Error('Choose drum hits to expand.')
  if (pattern.rhythm?.swing) throw Error('Set swing to zero for straight triplets.')
  const result:Note[]=[]
  const occupied=new Set(pattern.notes.map(n=>n.pitch*128+n.step))
  const changed=new Set<number>()
  for (const note of pattern.notes) {
    result.push(note)
    if (!selected.has(note)) continue
    if (note.roll) throw Error('Clear the roll before expanding a hit into triplets.')
    if (note.delay || (note.hit?.gate && note.hit.gate!==100) || (note.hit?.chance??100)!==100)
      throw Error('Choose on-grid hits with 100% chance and gates set to 0 or 100%.')
    if (note.step+4>pattern.bars*16) throw Error('Leave a full beat after each triplet start.')
    changed.add(note.pitch*128+note.step)
    for(const i of [1,2]) {
      const step=note.step+i, key=note.pitch*128+step
      if (occupied.has(key)) throw Error('Triplets need two empty steps after each selected hit on its lane.')
      occupied.add(key)
      changed.add(key)
      result.push({...note,step,delay:i*40})
    }
  }
  return {notes:result.sort((a,b)=>a.step-b.step||a.pitch-b.pitch),changed}
}
