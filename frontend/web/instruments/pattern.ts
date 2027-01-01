import { isLane, pointLimit, type Lane } from './controllerLanes'
import { releaseFrames } from './matrix'
import { validTempo } from '../metronome/tempo'
import { factoryStudio,starters } from './starters'
import {control,readValues} from './parameters'
import { acousticPresets, factoryAcoustic, readAcoustic, type Acoustic } from './acoustic'
import { kitPresets, lanes, pads, readKit, type Kit } from './kit'
import { isStudioKit, studioKitNames, studioKitPitches } from './studioKit'
import { factorySynth, readSynth, synthPresets, type Synth } from './synth'
// Portable note data only. No URLs, scripts, external sound banks or opaque state.
export const voices = { keys: 'Keys', pluck: 'Pluck', bass: 'Bass', drums: 'Drums',
  organ: 'Organ', pad: 'Pad', lead: 'Lead', bell: 'Bells' }
export type Voice = keyof typeof voices
// at is measured from note-on in 64th notes. Pitch is signed 14-bit MPE.
export interface Gesture {at:number;bend:number;pressure:number;slide:number;keyPressure?:true}
// Drum strokes share the lead's chance, with individual velocities and
// absolute ticks from the beginning of the sixteenth at 480 PPQ.
export interface RollStroke { tick:number; velocity:number }
export const maxRollStrokes=8
export interface Note { roll?:RollStroke[]; releaseTrim?:number; delay?:number; hit?:{chance:number;gate:number}; pitch: number; step: number; length: number; velocity: number; mpe?:Gesture[] }
export type {Lane} from './controllerLanes'
export interface Control { lane: Lane; step: number; value: number }
export function stereoModel(model:number){
  return [2,12,13,14,16,17,18].includes(model)
}
export function stereoPattern(pattern:Pattern){
  return stereoModel(pattern.starter ? starters[pattern.starter]?.studio?.model??0 : 0)
}
export function noteLimit(bars: number) { return bars === 8 ? 256 : 128 }
export const patternSizes = [1,2,4,8] as const
export const studioFields={
  colour:control('Colour'), vibrato:control('Vibrato'), glide:control('Glide',0,400,1,'ms'),
  release:control('Release',20,1800,1,'ms'), gain:control('Gain',-36,0,.1,'dB'),
}
export const atmosphereFields={...studioFields,vibrato:control('Motion'),attack:control('Rise',10,8000,1,'ms'),release:control('Release',20,10000,1,'ms')}
export type StudioSettings=Record<keyof typeof studioFields,number>&{attack?:number}
export interface Pattern { version: 1; studio?:StudioSettings; rhythm?:{swing:number;seed:number}; starter?:string; synth?:Synth; kit?:Kit; acoustic?:Acoustic; origin?: number; voice: Voice; tempo: number; bars: typeof patternSizes[number]; notes: Note[]; controls?: Control[] }

export { lanes, pads }
export const pitches = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B']
export function pitchName(pitch: number, drums: boolean) {
  return drums ? studioKitNames[pitch] : pitches[pitch % 12] + (Math.floor(pitch / 12) - 1)
}
export const sampleRate = 48000
// Quantize each absolute step once, never accumulate a fractional step length.
export const atStep = (tempo: number, step: number) => Math.round(sampleRate * 150 * step / Math.round(tempo * 10))
// The optional step origin carries the fractional grid phase when a long
// sequence is committed as adjacent editable clips. Never accumulate a
// rounded loop length across hundreds of repetitions.
export const localStep = ({tempo, origin = 0}: Pattern, step: number) =>
  atStep(tempo, origin + step) - atStep(tempo, origin)
export const patternFrames = (pattern: Pattern) => localStep(pattern, pattern.bars * 16)

// Resolve without writing factory controls into the portable recipe.
// Budgeting, previews and printing must use exactly the same release.
export function pitchedPatch(starter?:string,synth?:Synth,acoustic?:Acoustic) {
  if(synth || acoustic)return synth??acoustic
  if(starter && synthPresets.includes(starter))return factorySynth(starter)
  if(starter && acousticPresets.includes(starter))return factoryAcoustic(starter)
}

export function emptyPattern(): Pattern {
  return { version: 1, voice: 'keys', bars: 1, tempo: 120, notes: [] }
}

function object(input: unknown, fields: number): Record<string, unknown> {
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).length !== fields)
    throw Error('Invalid instrument pattern structure.')
  return input as Record<string, unknown>
}
function integer(x: unknown, min: number, max: number) {
  if (typeof x !== 'number' || !Number.isInteger(x) || x < min || x > max)
    throw Error('Invalid note, tempo or step.')
  return x
}

// Match StudioPerformance::drumDuration for preview length and render budgets.
const kitLifetime:Record<number,number>={
  22:350,42:350,44:350,37:350,62:350,75:350,76:350,77:350,80:350,
  69:490,70:490,71:490,73:490,78:490,
  38:850,39:850,40:850,35:1050,36:1050,
  41:1450,43:1450,45:1450,47:1450,48:1450,50:1450,72:1450,74:1450,79:1450,
  26:1650,46:1650,55:2200,
  49:3800,51:3800,52:3800,53:3800,57:3800,59:3800,81:3800,
}
export const kitDecayMs=(pitch:number)=>kitLifetime[pitch]??980

// A recording may offer a shorter take when only the render budget fails.
// Shape, timing and controller errors must still reject the whole input.
export class PatternWorkLimit extends Error {}

export function validatePattern(input: unknown): Pattern {
  const has=(key:string)=>!!input && typeof input==='object' && Object.prototype.hasOwnProperty.call(input,key)
  const [phased,preset,automated,patched,configured,acousticVoice]=
    ['origin','starter','controls','synth','kit','acoustic'].map(has)
  const count = [has('studio'),has('rhythm'),phased,preset,automated,patched,configured,acousticVoice].filter(Boolean).length
  const { version, voice, tempo, bars, notes, origin, starter, controls, synth, kit, acoustic } = object(input,5+count)
  const profile = acousticVoice ? readAcoustic(preset && starter,acoustic) : undefined
  if (configured && (!preset || typeof starter!=='string' || !kitPresets.includes(starter)))
    throw Error('Choose a drum kit first.')
  if (patched && (!preset || typeof starter!=='string' || !synthPresets.includes(starter)))
    throw Error('Choose a Basic Synth preset first.')
  const patch = patched ? readSynth(synth) : undefined
  if (preset && (typeof starter!=='string' || !Object.prototype.hasOwnProperty.call(starters,starter) || starters[starter].voice!==voice))
    throw Error('Invalid instrument preset.')
  if (version !== 1 || typeof voice !== 'string' || !Object.prototype.hasOwnProperty.call(voices, voice) ||
      !validTempo(tempo) || (bars !== 1 && bars !== 2 && bars !== 4 && bars !== 8) || !Array.isArray(notes))
    throw Error('Unsupported instrument pattern.')
  if (notes.length > noteLimit(bars)) throw Error('This pattern holds up to '+noteLimit(bars)+' notes.')
  const defaults=typeof starter==='string' && starters[starter].studio ? factoryStudio(starter) : undefined
  if(has('studio')&&!defaults)throw Error('Choose a Studio voice before editing its controls.')
  const studio=has('studio')?readValues('Studio',defaults?.attack ? atmosphereFields : studioFields,(input as Pattern).studio):undefined
  if(studio && defaults && voice==='drums' && (studio.release!==defaults.release || studio.glide!==0 || studio.vibrato!==0))
    throw Error('Use Colour and Gain with the acoustic kit.')
  const automation: Control[] = []
  if (automated) {
    if (!Array.isArray(controls) || !controls.length || controls.length>pointLimit)
      throw Error('Invalid instrument controllers.')
    for (const item of controls) {
      const {lane, value, step} = object(item,3)
      if (!isLane(lane)) throw Error('Unknown MIDI controller.')
      if ((voice==='drums') !== (lane==='hat')) throw Error('Use the hi-hat pedal only with drums and other controllers with pitched instruments.')
      const prior=automation[automation.length-1]
      const current = integer(step,0,bars*16-1)
      if (prior && (prior.step>current || prior.step===current && prior.lane>=lane))
        throw Error('Instrument controllers must be ordered without duplicate points.')
      automation.push({lane,step:current,value:lane==='bend' ? integer(value,-8192,8191) : integer(value,0,127)})
    }
  }
  let rhythm:Pattern['rhythm']
  if(has('rhythm')){
    if(voice!=='drums') throw Error('Swing and chance require drums.')
    const settings=object((input as Pattern).rhythm,2)
    rhythm={swing:integer(settings.swing,0,100),seed:integer(settings.seed,1,2147483647)}
  }
  const expanded = voice==='drums' && typeof starter==='string' && isStudioKit(starter)
  const drumPitches = expanded ? studioKitPitches : lanes
  let points=0,attacks=notes.length
  const events = Array.from(notes, input => {
    const expressed=!!input && Object.prototype.hasOwnProperty.call(input,'mpe')
    const hit=!!input&&Object.prototype.hasOwnProperty.call(input,'hit')
    const shifted=!!input&&Object.prototype.hasOwnProperty.call(input,'delay')
    const rolled=!!input&&Object.prototype.hasOwnProperty.call(input,'roll')
    const short=!!input&&Object.prototype.hasOwnProperty.call(input,'releaseTrim')
    const note = object(input,4+Number(expressed)+Number(hit)+Number(shifted)+Number(short)+Number(rolled))
    const step = integer(note.step, 0, bars * 16 - 1)
    const pitch = integer(note.pitch, expanded ? 22 : 24, 95)
    if (voice === 'drums' && !drumPitches.includes(pitch)) throw Error('Unknown drum pad.')
    const length = integer(note.length, 1, voice === 'drums' ? 1 : bars * 16 - step)
    const event:Note={ pitch, step, length, velocity: integer(note.velocity, 1, 127) }
    if(shifted) event.delay=integer(note.delay,1,119)
    if(rolled){
      if(voice!=='drums'||!Array.isArray(note.roll)||!note.roll.length||note.roll.length>=maxRollStrokes)
        throw Error('Each drum step can hold one hit and up to seven extra strokes.')
      attacks+=note.roll.length
      if(attacks>noteLimit(bars)) throw Error('This pattern holds up to '+noteLimit(bars)+' hits including rolls.')
      let tick=event.delay??0
      event.roll=Array.from(note.roll,stroke=>{
        const extra=object(stroke,2)
        tick=integer(extra.tick,tick+1,119)
        return {tick,velocity:integer(extra.velocity,1,127)}
      })
    }
    if(short){
      if(voice==='drums')throw Error('Use the drum gate for drum hits.')
      event.releaseTrim=integer(note.releaseTrim,1,119)
      if((event.delay??0)+event.releaseTrim>=length*120)throw Error('The release must follow the attack.')
    }
    if(hit){
      if(voice!=='drums') throw Error('Only drum hits can have a chance or gate.')
      const info=object(note.hit,2)
      event.hit={chance:integer(info.chance,0,100),gate:integer(info.gate,0,100)}
    }
    if(expressed){
      if(voice==='drums'||!Array.isArray(note.mpe)||!note.mpe.length||note.mpe.length>length*4||
          (points+=note.mpe.length)>1024) throw Error('Invalid or excessive MPE data. Use up to 1,024 points per pattern.')
      let last=-1
      event.mpe=note.mpe.map(item=>{
        const touch=!!item && Object.prototype.hasOwnProperty.call(item,'keyPressure')
        const p=object(item,touch?5:4),at=integer(p.at,last+1,length*4-1)
        if(touch && (p.keyPressure!==true || p.bend!==0 || p.slide!==64))
          throw Error('Polyphonic key pressure cannot bend or slide a note.')
        last=at
        return {at,bend:integer(p.bend,-8192,8191),pressure:integer(p.pressure,0,127),slide:integer(p.slide,0,127),
          ...(touch && {keyPressure:true as const})}
      })
    }
    return event
  }).sort((a, b) => a.step - b.step || a.pitch - b.pitch)
  const end = new Map<number, number>()
  for (const note of events) {
    if (note.step < (end.get(note.pitch) ?? 0)) throw Error('That note overlaps another note.')
    end.set(note.pitch, note.step + note.length)
  }
  // Keep offline work close to the former worst case (128 notes of one bar at 50 BPM).
  const workload = events.reduce((sum,n)=>sum+n.length+(n.roll?.length??0),0)
  const pitched=pitchedPatch(typeof starter==='string'?starter:undefined,patch,profile)
  const settings=studio??defaults
  let cost=atStep(tempo,workload)+(pitched?releaseFrames(pitched)*events.length:0)
  if(settings){
    const duration=atStep(tempo,bars*16)+1 // fractional origin may add one frame
    // StudioPerformance plays drums as one-shots. Charging cymbal tails for
    // every closed hat rejects ordinary eight-bar patterns on slower songs.
    if(voice==='drums'){
      cost=events.reduce((sum,n)=>{
        const ms=kitDecayMs(n.pitch)
        return sum+(1+(n.roll?.length??0))*Math.min(duration-atStep(tempo,n.step)+1,Math.ceil(ms*sampleRate/1000)+1)
      },0)
    }else if(automation.some(c=>c.lane==='damper' && c.value>0)){
      // Pedalling can keep any strike active through the end of the clip.
      cost=events.reduce((sum,n)=>sum+duration-atStep(tempo,n.step)+1,0)
    }else cost+=Math.ceil(sampleRate*settings.release/1000+1)*events.length
    // No Studio voice renders past the clip or outside the 32-slot pool.
    cost=Math.min(cost,32*duration)
  }
  if (cost>32*1024*1024) throw new PatternWorkLimit('Split these sustained notes into fewer voices or shorter patterns.')
  return { version, voice:voice as Voice, tempo, bars, notes: events,...(rhythm&&{rhythm}),
    ...(studio && {studio}),
    ...(patch && {synth:patch}),
    ...(profile && {acoustic:profile}),
    ...(configured && {kit:readKit(kit)}),
    ...(automated && {controls:automation}),
    ...(typeof starter==='string' && {starter}),
    ...(phased ? { origin:integer(origin, 1, 65535) } : {}) }
}
