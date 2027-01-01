import type { Clip, Source } from '../session'
import { outputNames,type Choice } from './catalog'
import type { Stereo } from './spectrum'

// In-memory only while the stem panel stays open. Never keep a second copy
// of checkpoint weights or serialize project audio into synced preferences.
export interface Overlap { start:number; tail:Stereo[] }
export interface StemCheckpoint {
  file:File
  choice:Choice
  clip:Clip
  source:Source
  resume:Overlap
  sink:Blob[][][]
  // Observed time includes file verification and engine setup.
  secondsPerWindow:number
}

export const hop=(choice:Choice)=>choice.model==='bs-roformer-sw'?81920:96000
export function windowCount(choice:Choice,frames:number){
  return Math.max(1,Math.ceil(frames/hop(choice))-1)
}
export function remainingTime(count:number,secondsPerWindow:number){
  const seconds=Math.ceil(secondsPerWindow*count)
  return seconds<60?Math.max(1,seconds)+' s':Math.ceil(seconds/60)+' min'
}
export const outputBytes=(choice:Choice,frames:number)=>frames*8*outputNames(choice).length

export function sameJob(saved:StemCheckpoint,clip:Clip,source:Source|undefined,file:File|undefined,choice:Choice) {
  const previous=saved.clip
  return saved.file===file && saved.source===source && saved.choice.model===choice.model &&
    saved.choice.individual===choice.individual && outputNames(saved.choice).join()===outputNames(choice).join() &&
    previous.asset===clip.asset && previous.id===clip.id &&
    previous.offset===clip.offset && previous.start===clip.start && previous.length===clip.length
}

export function checkOverlap(choice:Choice,frames:number,resume:Overlap) {
  const step=hop(choice)
  if(!Number.isSafeInteger(resume.start) || resume.start<step || resume.start%step ||
      resume.start+step>=frames || resume.tail.length!==outputNames(choice).length)
    throw Error('Invalid stem progress. Discard it and start again.')
  for(const pair of resume.tail) {
    if(pair.length!==2) throw Error('Incomplete stem overlap.')
    for(const plane of pair)
      if(!(plane instanceof Float32Array) || plane.length!==step) throw Error('Incomplete stem overlap.')
  }
}

export function outputFits(estimate:StorageEstimate|undefined,bytes:number) {
  // Leave room for the working project and reserve. Browser quota is only
  // a ceiling, never a promise about currently available RAM or GPU memory.
  if(estimate?.quota===undefined) return true
  const usage=estimate.usage??0
  return Number.isFinite(estimate.quota)&&Number.isFinite(usage)&&usage>=0&&
    estimate.quota-usage>=bytes+4*1024*1024
}
