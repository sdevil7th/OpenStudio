import { choice, control, readValues } from './parameters'
import { starters } from './starters'

// The first five parameters are common to both WASM voices. Stored IDs and
// ranges match the mono controls in Source/AudioEngine.cpp.
export const pianoFields={
  model:choice('Model','Studio Grand','Bright Upright','Soft Felt'),
  tone:control('Tone'),body:control('Body'),
  releaseMs:control('Release',80,5000,1,'ms'),outputGain:control('Output',-36,0,.1,'dB'),
  hammer:control('Hammer'),resonance:control('Resonance'),
  velocityCurve:control('Velocity curve',-1,1),strikeColour:control('Strike colour'),
}
export const guitarFields={
  model:choice('Model','T-Style DI','S-Style DI','Clean US Combo','JC-Style Chorus Clean'),
  tone:control('Tone'),body:control('Body'),
  releaseMs:control('Release',40,2000,1,'ms'),outputGain:control('Output',-36,0,.1,'dB'),
  pickNoise:control('Pick'),stringDecay:control('Nominal decay',.2,8,.01,'s'),
  stringDamping:control('String damping'),pickPosition:control('Pick position',.05,.5),
  pickHardness:control('Pick hardness'),pickupPosition:control('Pickup position',.05,.5),
  palmMute:control('Palm mute'),chorusMix:control('Chorus mix'),chorusRate:control('Chorus rate',.05,5,.01,'Hz'),
  chorusDepth:control('Chorus depth',0,6,.1,'ms'),
}
type Piano=Record<keyof typeof pianoFields,number>
type Guitar=Record<keyof typeof guitarFields,number>
export type Acoustic=Piano|Guitar
export type AcousticPatch={starter:string; acoustic:Acoustic}
export const acousticPresets=Object.keys(starters).filter(key=>!starters[key].studio && ['Piano','Clean Guitar'].includes(starters[key].family))

export function readAcoustic(starter:unknown,input:unknown):Acoustic {
  if (typeof starter!=='string' || !acousticPresets.includes(starter)) throw Error('Choose a Piano or Clean Guitar preset.')
  return starters[starter].family==='Piano' ? readValues('Piano',pianoFields,input) : readValues('Clean Guitar',guitarFields,input)
}

export function factoryAcoustic(starter:string):Acoustic {
  if (!acousticPresets.includes(starter)) throw Error('Choose a Piano or Clean Guitar preset.')
  const {family,controls}=starters[starter]
  if (family==='Piano') {
    const [tone,body,hammer,releaseMs,resonance,,model]=controls
    return {model,tone,body,releaseMs,outputGain:-20,hammer,resonance,velocityCurve:0,strikeColour:.7}
  }
  const [model,tone,body,releaseMs,,stringDecay,palmMute,chorusMix]=controls
  return {model,tone,body,releaseMs,outputGain:-20,pickNoise:.32,stringDecay,stringDamping:.35,
    pickPosition:.2,pickHardness:.5,pickupPosition:.15,palmMute,chorusMix,chorusRate:.8,chorusDepth:2.5}
}

export function acousticFile({starter,acoustic}:AcousticPatch) {
  return new Blob([JSON.stringify({format:'openstudio-acoustic',version:1,starter,acoustic:readAcoustic(starter,acoustic)},null,2)],
    {type:'application/json'})
}
export async function loadAcoustic(file:Blob):Promise<AcousticPatch> {
  if (file.size>8192) throw Error('Choose a Piano or Clean Guitar JSON file up to 8 KiB.')
  try {
    const data=JSON.parse(await file.text())
    if (data?.format!=='openstudio-acoustic' || data.version!==1 || Object.keys(data).length!==4) throw Error()
    return {starter:data.starter,acoustic:readAcoustic(data.starter,data.acoustic)}
  } catch { throw Error('Choose a valid OpenStudio Piano or Clean Guitar preset.') }
}
