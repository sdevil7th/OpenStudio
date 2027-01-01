import { choice, control, readValues } from './parameters'
import { readMatrix, type Matrix } from './matrix'
import { starters } from './starters'

// Source/AudioEngine.cpp and OpenStudioBasicSynthInstrument::modulationControls.
// Property order is also the fixed synth/BasicSynth.h input layout.
const waves=['Saw','Square','Triangle','Sine']
export const parameters={
  attackMs:control('Attack',.5,2000,.5,'ms'),
  decayMs:control('Decay',1,5000,1,'ms'),
  sustain:control('Sustain'),
  releaseMs:control('Release',5,5000,1,'ms'),
  filterCutoff:control('Cutoff',20,20000,1,'Hz'),
  brightness:control('Brightness'),
  subLevel:control('Sub',0,.8),
  oscillatorBlend:control('A / B blend'),
  oscillatorAShape:choice('Oscillator A',...waves),
  oscillatorBShape:choice('Oscillator B',...waves),
  detuneCents:control('Detune',0,35,.1,'ct'),
  noiseLevel:control('Air',0,.25,.001),
  outputGain:control('Output',-36,0,.1,'dB'),
  filterMode:choice('Filter','Legacy','Low pass','High pass','Band pass'),
  filterQ:control('Resonance',.5,12,.001,'Q'),
  filterKeyTrack:control('Key track'),
  filterEnvelope:control('Envelope',-4,4,.01,'oct'),
  lfoDestination:choice('Destination','Off','Cutoff','Pitch','Amplitude'),
  lfoRate:control('LFO rate',.05,20,.01,'Hz'),
  lfoDepth:control('LFO depth'),
  lfoShape:choice('LFO shape','Sine','Triangle','Saw','Square'),
  filterEnvelopeSource:choice('Envelope source','Amp','Independent'),
  filterAttackMs:control('Filter attack',.1,5000,.1,'ms'),
  filterDecayMs:control('Filter decay',1,5000,1,'ms'),
  filterSustain:control('Filter sustain'),
  filterReleaseMs:control('Filter release',1,10000,1,'ms'),
  filterVelocity:control('Velocity depth'),
}
export type ControlId=keyof typeof parameters
export type Synth=Record<ControlId,number> & {matrix?:Matrix}
export const ids=Object.keys(parameters) as ControlId[]
export const synthPresets=Object.keys(starters).filter(key=>!starters[key].studio && starters[key].family==='Basic Synth')

export function factorySynth(name:string):Synth {
  if (!synthPresets.includes(name)) throw Error('Choose a Basic Synth preset.')
  const [attackMs,decayMs,sustain,releaseMs,filterCutoff,brightness,subLevel,oscillatorBlend]=starters[name].controls
  // The desktop factory stores the cutoff but leaves the filter in Legacy.
  // Brightness controls its one-pole response until a pass filter is chosen.
  return {
    attackMs,decayMs,sustain,releaseMs,filterCutoff,brightness,subLevel,oscillatorBlend,
    oscillatorAShape:0,oscillatorBShape:1,detuneCents:7,noiseLevel:0,outputGain:-15,
    filterMode:0,filterQ:.707,filterKeyTrack:0,filterEnvelope:0,
    lfoDestination:0,lfoRate:1,lfoDepth:0,lfoShape:0,
    filterEnvelopeSource:0,filterAttackMs:10,filterDecayMs:300,filterSustain:.25,filterReleaseMs:250,filterVelocity:0,
  }
}

export function readSynth(input:unknown):Synth {
  if (input && typeof input==='object' && !Array.isArray(input) && Object.prototype.hasOwnProperty.call(input,'matrix')) {
    const {matrix,...values}=input as Record<string,unknown>
    return {...readValues('Basic Synth',parameters,values),matrix:readMatrix(matrix)}
  }
  return readValues('Basic Synth',parameters,input)
}

export type Patch={starter:string; synth:Synth}
export function presetFile({starter,synth}:Patch) {
  if (!synthPresets.includes(starter)) throw Error('Unknown Basic Synth preset.')
  return new Blob([JSON.stringify({format:'openstudio-basic-synth',version:synth.matrix?2:1,starter,synth:readSynth(synth)},null,2)],
    {type:'application/json'})
}

export async function loadPreset(file:Blob):Promise<Patch> {
  if (file.size>8192) throw Error('Choose a Basic Synth JSON file up to 8 KiB.')
  try {
    const data=JSON.parse(await file.text())
    if (data?.format!=='openstudio-basic-synth' || data.version!==(data.synth?.matrix?2:1) || Object.keys(data).length!==4 ||
        !synthPresets.includes(data.starter)) throw Error()
    return {starter:data.starter,synth:readSynth(data.synth)}
  } catch { throw Error('Choose a valid OpenStudio Basic Synth JSON file.') }
}
