import {parsePitchCorrectorPreset} from '../../src/components/pitchCorrectorPresets'
import {NOTE_NAMES} from '../../src/utils/pianoRollPitch'
import {scaleMask} from '../pitchClasses'
import {parseTuning,responses} from './vocalProfile'

// Desktop PitchMapper::getScaleNotes order. Preserve its additional scales
// as absolute custom targets, without changing the project's key or scale.
const degrees=[
  'chromatic','major','minor',[0,2,3,5,7,8,11],[0,2,3,5,7,9,11],
  'pentatonic_major','pentatonic_minor','blues','dorian','mixolydian',
  [0,2,4,6,7,9,11],[0,1,3,5,7,8,10],[0,1,3,5,6,8,10],[0,2,4,6,8,10],
  [0,2,3,5,6,8,9,11],'chromatic',
] as const
const maxBytes=64*1024

export function desktopTuning(data:unknown) {
  const {name,params:p}=parsePitchCorrectorPreset(data)
  if(name.length>100||/[\p{Cc}\p{Cs}\p{Bidi_Control}]/u.test(name)||
      !name.replace(/\p{Default_Ignorable_Code_Point}/gu,'').trim())
    throw Error('Choose a Pitch Correct preset with a short, plain name.')
  if(p.bypass)throw Error('This preset bypasses tuning. Choose an active Pitch Correct preset.')
  if(p.transpose)throw Error('This preset transposes notes. Use desktop Pitch Correct to keep the transposition.')
  if(p.key===undefined||p.scale===undefined||((!p.signalPath||p.scale===15)&&!p.noteEnables))
    throw Error('Save a complete Pitch Correct preset with a key, scale and note switches on desktop.')
  const root=p.key,source:string|readonly number[]=degrees[p.scale]
  const scale=typeof source==='string'?source:'chromatic'
  const base=scaleMask(root,scale)
  const notes=typeof source==='string'?base:source.reduce<number>((m,n)=>m|(1<<((n+root)%12)),0)
  let mask=0
  for(let index=0;index<12;index++){
    const bit=1<<index
    // Legacy switches are relative to the tonic. Corrected mode ignores
    // them for named scales and uses absolute pitch classes for Custom.
    const enabled=p.signalPath ? p.scale!==15||p.noteEnables![index] : p.noteEnables![(index-root+12)%12]
    if(enabled&&(notes&bit))mask|=bit
  }
  if(!mask)throw Error('This preset has no enabled target notes.')
  const amount=Math.round(p.correctionStrength*100)/100
  if(!amount)throw Error('Choose a preset with at least 1% correction.')
  const mix=Math.round(p.mix*100)/100
  const responseMs=responses.reduce((best,n)=>Math.abs(n-p.retuneSpeed)<Math.abs(best-p.retuneSpeed)?n:best)
  const tuning=parseTuning(JSON.stringify({version:1,root,scale,amount,mix,responseMs,mask:mask===base?undefined:mask}))
  return {name,tuning,targets:NOTE_NAMES.filter((_,i)=>mask&(1<<i)).join(' · '),
    originalMs:p.retuneSpeed,custom:p.scale===15||typeof source!=='string'||mask!==base}
}

export async function readDesktopTuning(file:Blob,signal:AbortSignal) {
  if(!file.size||file.size>maxBytes)throw Error('Choose a desktop Pitch Correct preset up to 64 KiB.')
  signal.throwIfAborted()
  const bytes=await file.arrayBuffer()
  signal.throwIfAborted()
  if(bytes.byteLength!==file.size)throw Error('Incomplete preset. Select the original file again.')
  let parsed:unknown
  try{parsed=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes))}
  catch{throw Error('Choose a valid desktop Pitch Correct preset.')}
  return desktopTuning(parsed)
}
