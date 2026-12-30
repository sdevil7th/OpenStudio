import {chordNotes,type ChordTrack} from '../../src/utils/compositionHarmony'
import {locked} from '../shell/clipPolicy'
import {RATE,type Clip,type Session} from '../session'
import {frameAt,QUARTER,tempoMap} from '../metronome/tempoMap'
import {atStep,localStep,patternFrames,patternSizes,validatePattern,type Note} from './pattern'
import {chordMap,chordPattern,chordTimes,voiceChords,type Shape} from './chordMap'

export type Idea='new'|'fill'|'extend'|'revoice'
const overlaps=(a:Note,b:Note)=>a.step<b.step+b.length && b.step<a.step+a.length

export function suggest(doc:Session,clip:Clip|undefined,lane:ChordTrack,shape:Shape,action:Idea){
  const mapped=!!doc.tempoMarkers?.length
  if(mapped && action==='new') throw Error('Use a sequence of patterns for this tempo map.')
  const tempo=doc.tempo??120
  const chords=chordMap(lane)
  if(action==='new') return voiceChords(chords,tempo,shape)
  const p=clip?.pattern
  const channel=doc.tracks.find(t=>clip && t.clips.includes(clip))
  if(!channel||!clip||!p||p.voice==='drums'||clip.offset||clip.length!==patternFrames(p)||
    clip.groupId||locked(clip)||channel.id===doc.desktop?.trackId)
    throw Error('Select a whole unlocked pitched pattern outside a clip group.')
  const first=Math.round(clip.start*tempo/(15*RATE))
  if(!mapped && (p.tempo!==tempo||Math.abs(clip.start-atStep(tempo,first))>1))
    throw Error('Align the pattern to the project tempo and sixteenth-note grid.')
  if(action==='revoice'){
    // Keep timing and per-note gestures. Resolve simultaneous voices against
    // the nearest unused chord tones, retaining notes outside the chord lane.
    const times=chordTimes({...doc,chords})
    const notes:Note[]=[]
    for(const n of p.notes){
      const attack=clip.start+localStep(p,n.step+(n.delay??0)/120)
      const chord=times.find(({from,to})=>attack>=from&&attack<to)?.region
      if(!chord){ notes.push(n);continue }
      const pcs=new Set(chordNotes(chord,chords).map(x=>x%12))
      const options=Array.from({length:72},(_,i)=>24+i).filter(x=>pcs.has(x%12)&&
        !notes.some(prev=>prev.pitch===x&&overlaps(prev,n))&&
        !p.notes.some(other=>other!==n&&other.step>n.step&&other.pitch===x&&overlaps(other,n)))
      options.sort((a,b)=>Math.abs(a-n.pitch)-Math.abs(b-n.pitch)||a-b)
      if(!options.length) throw Error('Too many overlapping voices for the chosen chords.')
      notes.push({...n,pitch:options[0]})
    }
    if(notes.every((n,i)=>n.pitch===p.notes[i].pitch)) throw Error('The notes already match or are outside these chords.')
    return validatePattern({...p,notes})
  }
  const limit=16*p.bars
  // Existing patterns have a single clock. Project both ends independently
  // so rounding a new note cannot accumulate drift across subsequent beats.
  const map=tempoMap(tempo,doc.tempoMarkers)
  const stepAt=(step:number)=>mapped
    ? Math.round((frameAt(map,step*QUARTER/4)-clip.start)*Math.round(p.tempo*10)/(150*RATE))
    : step-first
  const extra:Note[]=[]
  for(const n of chordPattern(chords,shape).notes){
    const step=stepAt(n.step), end=stepAt(n.step+n.length)
    if(action==='fill'?step<0||end>limit:step<limit) continue
    if(step===end) throw Error('This figure is too fast for the selected grid. Choose longer notes or a new track.')
    const note={...n,step,length:end-step}
    if(action==='extend'||!p.notes.some(old=>overlaps(note,old))) extra.push(note)
  }
  if(!extra.length) throw Error(action==='fill'?'No empty steps fit this idea. Choose a shorter figure.':'Add chords after the end of this pattern.')
  const size=Math.max(limit,...extra.map(n=>n.step+n.length))
  const bars=patternSizes.find(n=>16*n>=size)
  if(!bars) throw Error('The idea exceeds eight bars.')
  const next=validatePattern({...p,bars,notes:[...p.notes,...extra]})
  if(bars!==p.bars && channel.clips.some(c=>c!==clip && c.start<clip.start+patternFrames(next)&&
    c.start+c.length>clip.start+clip.length)) throw Error('The extension would overlap another clip. Move it or use a new track.')
  return next
}
