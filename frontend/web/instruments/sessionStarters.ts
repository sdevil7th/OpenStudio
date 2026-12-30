import { STARTER_CONTENT, STOCK_SOUNDS, starterMIDI, type StarterEntry } from '../../src/data/starterContent'
import {tempoAtPosition} from '../metronome/tempoMap'
import {canAdoptClock} from './songClock'
import {starters} from './starters'
import {atStep,validatePattern,type Note} from './pattern'
import {patternGroup,type ArrangementContext} from './arrange'

export const starterEntries=STARTER_CONTENT
export function planStarter(context:ArrangementContext,entry:StarterEntry){
  const {state:{doc},frame}=context
  const meter=doc.metronome
  if(doc.meterMarkers?.length || (meter && (meter.numerator!==4 || meter.denominator!==4)))
    throw Error('Choose a 4/4 project without meter changes for this starter.')
  const fresh=canAdoptClock(doc)&&!doc.cues?.length&&!doc.chords?.regions.length
  const tempo=fresh?entry.tempo:tempoAtPosition(doc,frame)
  const stop=frame+atStep(tempo,entry.bars*16)
  if(doc.tempoMarkers?.some(m=>m.frame>frame&&m.frame<stop))
    throw Error('Place the starter in a section at one tempo.')
  const patterns=entry.sounds.map(id=>{
    const sound=STOCK_SOUNDS.find(s=>s.id===id)
    if(!sound || !starters[sound.name]) throw Error('Starter patch unavailable.')
    const notes:Note[]=[]
    const events=starterMIDI(sound.role,entry.bars,tempo)
    // Keep the original pitches and dynamics. Quantize absolute boundaries
    // separately so rounded durations cannot overlap the following onset.
    const releases=new Map(events.filter(e=>e.type==='noteOff').map(e=>[e.notePairId,e.timestamp]))
    const steps=(time:number)=>Math.round(time*tempo/15)
    for(const e of events) if(e.type==='noteOn'){
      const off=releases.get(e.notePairId)
      if(!e.notePairId||off===undefined||e.note===undefined||!e.velocity) throw Error('Incomplete starter note.')
      const step=steps(e.timestamp)
      const length=sound.role==='drums'?1:Math.max(1,steps(off)-step)
      notes.push({pitch:e.note,step,length,velocity:e.velocity})
    }
    return validatePattern({version:1,tempo,bars:entry.bars,voice:starters[sound.name].voice,starter:sound.name,notes})
  })
  return patternGroup(context,patterns)
}
