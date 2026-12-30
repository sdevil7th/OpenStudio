import {chordNotes,parseChordTrack,type ChordTrack} from '../../src/utils/compositionHarmony'
import {validatePattern,type Pattern,type Note} from './pattern'
import {frameAt,QUARTER,tempoMap} from '../metronome/tempoMap'
import type {Session} from '../session'

export const shapes=['Block chords','Broken chords','Bass line','Offbeats'] as const
export type Shape=typeof shapes[number]
export const chordBeats=256
export const chordLimit=128

export function chordMap(value:unknown) {
  const track=parseChordTrack(value)
  if(track.regions.length>chordLimit || track.regions.some(r=>!Number.isInteger(r.startBeat*4)||!Number.isInteger(r.lengthBeats*4)||
    r.startBeat+r.lengthBeats>chordBeats||r.rootNote<36||r.rootNote>71))
    throw Error('Use up to 128 chords on the sixteenth-note grid, roots from C2 to B4 and up to 256 beats.')
  return track
}
export function chordTimes(doc:Session) {
  const map=tempoMap(doc.tempo??120,doc.tempoMarkers)
  return doc.chords?.regions.map(r=>({region:r,from:frameAt(map,r.startBeat*QUARTER),
    to:frameAt(map,(r.startBeat+r.lengthBeats)*QUARTER)}))??[]
}
export function chordPattern(input:ChordTrack,shape:Shape) {
  const track=chordMap(input)
  if(!track.regions.length) throw Error('Add a chord first.')
  const notes:Note[]=[]
  let beats=0
  for(const chord of track.regions){
    const tones=chordNotes(chord,track)
    const step=chord.startBeat*4,length=chord.lengthBeats*4,velocity=chord.velocity
    beats=chord.startBeat+chord.lengthBeats
    if(shape==='Block chords') for(const pitch of tones) notes.push({pitch,step,length,velocity})
    if(shape==='Broken chords') for(let i=0;i<length;i+=2)
      notes.push({step:step+i,length:Math.min(2,length-i),velocity,pitch:tones[(i/2)%tones.length]})
    if(shape==='Offbeats') for(let i=2;i<length;i+=4)
      for(const pitch of tones) notes.push({step:step+i,length:Math.min(2,length-i),velocity,pitch})
    if(shape==='Bass line') for(let i=0;i<length;i+=4)
      notes.push({step:step+i,length:Math.min(3,length-i),velocity,pitch:chord.rootNote-12})
  }
  if (!notes.length) throw Error('No notes fit this figure. Choose a longer chord or another idea.')
  return {notes,beats}
}

// Desktop plays block chords for 95% of their musical duration. Keep
// editable sixteenth cells and store the key-up inside the final cell.
// Each step has 120 ticks, so the five percent gap is exact.
export function desktopGate(note:Note):Note {
  const ticks=note.length*114
  const length=Math.ceil(ticks/120)
  const releaseTrim=length*120-ticks
  return {...note,length,...(releaseTrim&&{releaseTrim})}
}

export function voiceChords(input:ChordTrack,tempo:number,shape:Shape):Pattern {
  const {notes,beats}=chordPattern(input,shape)
  if (beats>32) throw Error('Use a new track for chords beyond one eight-bar pattern.')
  return validatePattern({version:1,tempo,voice:shape==='Bass line'?'bass':'keys',
    bars:beats>16?8:beats>8?4:beats>4?2:1,notes:shape==='Block chords'?notes.map(desktopGate):notes})
}
