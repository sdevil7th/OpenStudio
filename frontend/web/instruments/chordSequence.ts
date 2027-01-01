import type {ChordTrack} from '../../src/utils/compositionHarmony'
import {RATE} from '../session'
import {frameAt,QUARTER,tempoMap} from '../metronome/tempoMap'
import {arrangeSong,type ArrangementContext,type Sequence} from './arrange'
import {chordPattern,desktopGate,type Shape} from './chordMap'
import type {Player} from './player'

// Reuse the tempo-window compiler and media budget used by MIDI import.
// Steps here are sixteenth notes, including pickups and incomplete bars.
// The conductor belongs to the project. Never readopt a sliced copy of it.
export function chordSequence(context:ArrangementContext,track:ChordTrack,shape:Shape) {
  if(context.frame!==0) throw Error('The chord lane starts at the project origin.')
  const {doc}=context.state
  const {notes,beats}=chordPattern(track,shape)
  const clock=tempoMap(doc.tempo??120,doc.tempoMarkers)
  const frames=frameAt(clock,beats*QUARTER)
  const markers=(doc.tempoMarkers??[]).filter(m=>m.frame>0 && m.frame<frames)
  const meters=doc.meterMarkers?.filter(m=>m.frame<frames)
  const meter=doc.metronome??{numerator:4,denominator:4}
  const voice=shape==='Bass line'?'bass':'keys'
  const part=notes.map(n=>{
    const {step,length,pitch,velocity,releaseTrim}=shape==='Block chords'?desktopGate(n):n
    return {start:step,end:step+length,pitch,velocity,releaseTrim}
  })
  const plan=arrangeSong(context,{
    bars:Math.ceil(beats/4), ppq:4, tempos:[],
    passage:{tempo:clock[0].rate/10,markers,meters,meter,frames},
    parts:[{track:0,channel:0,name:shape,voice,notes:part}],
  },[{index:0,voice}],true)
  plan.lanes[0].name=shape
  return {...plan,first:frameAt(clock,notes[0].step*QUARTER/4)}
}

export const previewSeconds=30
// Preview starts at the first chord. Don't materialize the full project or
// retain one buffer per edit when the user browses many different figures.
export async function previewChords(player:Player,plan:Sequence & {first:number},signal:AbortSignal, stopped?:()=>void) {
  await player.prepareInput()
  signal.throwIfAborted()
  const lane=plan.lanes[0].segments
  const start=plan.first
  const stop=Math.min(start+previewSeconds*RATE,plan.clock!.frames)
  const preview=[new Float32Array(stop-start)]
  for (const segment of lane) {
    if (segment.start>=stop) break
    if (!segment.pattern.notes.length || segment.start+segment.length<=start) continue
    const rendered=await player.renderChannels(segment.pattern)
    signal.throwIfAborted()
    const skip=Math.max(0,start-segment.start)
    const count=Math.min(segment.length,stop-segment.start)
    // Preserve mono material on both sides when a wider segment arrives.
    if(rendered.length===2&&preview.length===1)preview.push(preview[0].slice())
    for(let ch=0;ch<preview.length;ch++){
      const plane=rendered[ch]??rendered[0]
      preview[ch].set(plane.subarray(segment.offset+skip,segment.offset+count),segment.start+skip-start)
    }
  }
  await player.loopAudio(preview.length===1?preview[0]:preview,signal,stopped)
}
