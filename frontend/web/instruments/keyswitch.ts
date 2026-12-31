import type {ArticulationEntry} from '../../src/utils/midiArticulations'
import {laneForCC} from './controllerLanes'
import {usesMembers} from './mpe'
import type {Pattern} from './pattern'

// Keep defaults pure for MIDI writers. keyswitchMap tests check the desktop stock map.
export const guitarSwitches=['Sustain','Palm mute','Harmonic','Hammer / pull','Legato slide',
  'Slide in','Slide out','Dead note','Pop']
export type Keyswitch=Pick<ArticulationEntry,'number'|'value'|'leadMs'|'durationMs'>&{step:number;pitch:number;type?:ArticulationEntry['type'];name?:string}
export function initialSwitch(pattern:Pattern,index:number){
  const {step,pitch}=pattern.notes[index]
  const used=new Set(pattern.notes.map(n=>n.pitch))
  const available=guitarSwitches.findIndex((_,i)=>!used.has(i+24))
  // A custom pitch below the playable range stays free if the whole stock bank is taken.
  const base={step,pitch,number:available<0?23:24+available,value:100,leadMs:20,durationMs:10}
  try{prepareSwitches(pattern,[base]);return base}
  catch{return {...base,leadMs:0}}
}

function integer(n:number,lo:number,hi:number,label:string){
  if(!Number.isInteger(n)||n<lo||n>hi)throw Error(label+' must be an integer from '+lo+' to '+hi+'.')
}

// The portable SMF writer uses 480 PPQ. Bake triggers only into an explicit
// export. They must never sound as extra pitches in the portable instrument.
export function validateTrigger(s:Pick<ArticulationEntry,'number'|'value'|'leadMs'|'durationMs'|'type'>) {
  const kind=s.type
  if(!['keyswitch','program','cc'].includes(kind))throw Error('Unsupported articulation type.')
  integer(s.number,0,kind==='cc'?119:127,kind==='keyswitch'?'Switch key':kind==='cc'?'Controller':'Program')
  integer(s.value,kind==='keyswitch'?1:0,127,kind==='keyswitch'?'Velocity':'Value')
  integer(s.leadMs,0,500,'Lead time')
  integer(s.durationMs,10,200,'Duration')
  if(kind==='cc'&&[64,66,69].includes(s.number))
    throw Error('Use a controller other than sustain, sostenuto or hold (64, 66, 69).')
}

export function prepareSwitches(pattern:Pattern,switches:readonly Keyswitch[]){
  if(!switches.length)return []
  if(pattern.voice==='drums'||pattern.notes.some(usesMembers))
    throw Error('Use a pitched pattern without MPE for channel 1 articulations.')
  if(switches.length>64)throw Error('Use at most 64 articulations in one export.')
  const micros=Math.round(60000000/pattern.tempo)
  const ticks=(ms:number)=>Math.round(ms*480000/micros)
  const pitched=new Set(pattern.notes.map(n=>n.pitch))
  const result=switches.map(s=>{
    const type=s.type??'keyswitch'
    validateTrigger({...s,type})
    const lane=type==='cc'&&laneForCC(s.number)
    if(lane&&pattern.controls?.some(p=>p.lane===lane))
      throw Error('CC'+s.number+' already controls '+lane+' in this pattern. Choose a different controller.')
    if(type==='keyswitch'&&pitched.has(s.number))throw Error('The pattern already plays that switch key. Choose an unused pitch.')
    const note=pattern.notes.find(n=>n.step===s.step&&n.pitch===s.pitch)
    if(!note)throw Error('Choose a note in the current pattern.')
    const attack=note.step*120+(note.delay??0)
    const start=attack-ticks(s.leadMs),end=type==='keyswitch'?start+Math.max(1,ticks(s.durationMs)):start
    if(start<0)throw Error('This switch would start before the pattern. Reduce the lead time or select a later note.')
    if(pattern.notes.some(n=>{
      const at=n.step*120+(n.delay??0)
      return at>=start&&at<attack
    }))throw Error('The lead crosses another note. Reduce the lead time so only the intended chord changes.')
    if(end>pattern.bars*16*120)throw Error('This switch would end after the pattern. Shorten its duration.')
    return {start,end,attack,type,key:s.number,velocity:s.value}
  }).sort((a,b)=>a.start-b.start)
  for(let i=1;i<result.length;i++){
    const prior=result[i-1],next=result[i]
    if(next.start<prior.end||next.start<=prior.attack)
      throw Error('Two switches compete for the same notes. Use one switch per chord and leave room between triggers.')
  }
  return result
}
