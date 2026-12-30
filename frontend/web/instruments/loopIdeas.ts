import { addTake, RATE, sourceBytes, storageBytes, uid, validate, type ProjectKey, type Session } from '../session'
import { frameAt, tempoMap, unitsAt, validMarkerTempo } from '../metronome/tempoMap'
import { decodeWav } from '../longfiles/wav'
import { installWarp,renderWarp } from '../warp/render'
import { checkMap, pitchMap, type Anchor } from '../warp/recipe'
import type { ArrangementContext } from './arrange'

export const sections=['Intro','Verse','Chorus','Bridge']
export const keys=['C','C#','D','D#','E','F','F#','G','G#','A','A#','B']
export const keyNames=['major','minor'].flatMap(scale=>keys.map(k=>k+' '+scale))
export const keyIndex=(key?:ProjectKey)=>key?key.root+(key.scale==='minor'?12:0):-1
export interface Loop {
  id:string
  file:File
  bpm:string
  key:number
  section:number
}
export function tags(filename:string) {
  const title=filename.replace(/\.wav$/i,'').replace(/[_-]+/g,' ')
  const bpm=Number(/(?:^|\s)(\d{2,3}(?:\.\d)?)\s*bpm\b/i.exec(title)?.[1])
  const note=/(?:^|\s)([a-g])([#b]?)\s*(major|maj|minor|min|m)(?=\s|$)/i.exec(title)
  let key=-1
  if(note) {
    const pitch=keys.indexOf(note[1].toUpperCase())+(note[2]==='#'?1:note[2]?-1:0)
    key=(pitch+12)%12+(/^m(in|$)/i.test(note[3])?12:0)
  }
  return {bpm:validMarkerTempo(bpm)?String(bpm):'',key}
}

export function loopMap(doc:Session,start:number,length:number,loop:Loop,targetKey:number) {
  const from=Number(loop.bpm)
  if(loop.bpm && !validMarkerTempo(from)) throw Error('Enter 10–300 BPM in steps of 0.1, or leave blank for original timing.')
  let semitones=0
  if(loop.key>=0 && targetKey>=0) {
    if(Math.floor(loop.key/12)!==Math.floor(targetKey/12))
      throw Error('Transposing cannot switch between major and minor. Choose the same mode or keep the original key.')
    semitones=((targetKey-loop.key+18)%12)-6
  }
  const tempo=tempoMap(doc.tempo??120,doc.tempoMarkers)
  const origin=unitsAt(tempo,start)
  const rate=Math.round(from*10)
  const end=rate?frameAt(tempo,origin+length*rate):start+length
  const map:Anchor[]=[{source:0,target:0}]
  if(rate) for(const marker of tempo) {
    if(marker.frame<=start || marker.frame>=end) continue
    map.push({source:Math.round((marker.units-origin)/rate),target:marker.frame-start})
  }
  map.push({source:length,target:end-start})
  checkMap(map,length)
  pitchMap(map,semitones)
  return {map,semitones,changed:semitones!==0 || map.some(p=>p.source!==p.target)}
}

// Each chosen phrase gets its own editable lane. If stretched or transposed,
// keep the full dry WAV on the existing muted Warp source path for revision.
export async function arrangeLoops(context:ArrangementContext,selection:Loop[],targetKey:number,
  signal:AbortSignal,progress:(status:string)=>void) {
  if(!selection.length || selection.length>8 || selection.some(loop=>!sections[loop.section]))
    throw Error('Choose one to eight loops and a section for each.')
  let next=context.state
  const selected:string[]=[]
  let at=context.frame
  for(const [section,title] of sections.entries()) {
    let end=at
    for(const item of selection.filter(value=>value.section===section)){
      signal.throwIfAborted()
      const name=(title+' · '+item.file.name.replace(/\.wav$/i,'')).slice(0,100)
      progress('Preparing '+name)
      const source=await decodeWav(item.file,signal,false,RATE*30)
      if(!source) throw Error('Choose a PCM or float WAV loop.')
      if(sourceBytes(source)+storageBytes(next.media)>context.budget) throw Error('Not enough space for these loops.')
      const {map,semitones,changed}=loopMap(next.doc,at,source.frames,item,targetKey)
      const id=uid()
      const doc=addTake(next.doc,id,name,at,source.frames)
      const media=new Map(next.media).set(id,source)
      validate(doc,media)
      next={doc,media}
      const clip=doc.tracks.at(-1)!.clips[0]
      if(changed) {
        const result=await renderWarp(next,clip,map,context.budget,{signal},semitones)
        signal.throwIfAborted()
        next=installWarp(next,clip,result,context.budget)
      }
      selected.push(clip.id)
      end=Math.max(end,at+map.at(-1)!.target)
    }
    at=end
  }
  signal.throwIfAborted()
  return {snapshot:next,selected}
}
