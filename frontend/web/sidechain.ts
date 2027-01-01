import { end, RATE, type Session, type Media, type Point, type Track } from './session'
import { checkDuck, KeyFilter, type Duck } from './ducking'
import { PageMixer } from './stream/render'
import type { Span } from './stream/range'

export type DuckSettings=Omit<Duck,'key'>
export interface DuckInput extends DuckSettings { doc:Session; media:Media; span:Span }
export interface DuckResult { points:Point[]; phrases:number }

// Isolate the key before inserts, track mute, volume, automation or routing.
// Only current printed sources and their clip gains/fades are needed. No
// portable state, private notes, routing graph or file links enter the worker.
export function duckInput(doc:Session, media:Media, key:Track, target:Track,
    settings:DuckSettings, span:Span={from:0,to:end(doc)},listen=false):DuckInput {
  if (!doc.tracks.includes(key) || !doc.tracks.includes(target) || key===target ||
      target.id===doc.desktop?.trackId || (!listen && (target.automation?.length || target.bypassAutomation)))
    throw Error('Choose two different tracks and an empty, enabled volume lane.')
  if (![span.from,span.to].every(Number.isSafeInteger) || span.from<0 || span.from>=span.to || span.to>end(doc))
    throw Error('Choose a range inside the song.')
  if(listen){
    const first=key.clips.reduce((start,c)=>!c.level?.muted && c.start+c.length>span.from?
      Math.min(start,Math.max(span.from,c.start)):start,span.to)
    span={from:first,to:Math.min(first+3*RATE,span.to)}
  }
  const sources:Media=new Map()
  const clips=key.clips.filter(c=>!c.level?.muted && c.start<span.to && c.start+c.length>span.from)
    .map(({id,asset,start,offset,length,level})=>{
      const source=media.get(asset)
      if(!source) throw Error('The sidechain source is missing.')
      sources.set(asset,source)
      return {id,name:'Key',asset,start,offset,length,level}
    })
  if(!clips.length) throw Error('No active source clips in this range.')
  const track:Track={id:key.id,name:'Key',clips,color:key.color,muted:false,soloed:false,volume:1,layers:key.layers}
  return {...settings,span:{from:span.from,to:span.to},doc:{id:doc.id,name:'Key',tracks:[track]},media:sources}
}

// Pass explicit clip IDs to avoid master clipping the dry sum before filtering.
// The filter and mixer carry history across all pages of this request.
async function *keyPages(wasm:WebAssembly.Module,input:DuckInput){
  const {threshold,depth,release,highPass,span:{from,to}}=input
  checkDuck({key:'key',threshold,depth,release,highPass},'target')
  const filter=highPass?new KeyFilter(highPass):undefined
  const mixer=new PageMixer(wasm,input)
  const output={from,to,name:'',bytes:0,ids:new Set(input.doc.tracks[0].clips.map(c=>c.id))}
  for(let cursor=from;cursor<to;){
    const page=await mixer.page(cursor,to,output)
    if(filter)for(let i=0;i<page.left.length;i++){
      filter.sample(page.left[i],page.right[i])
      page.left[i]=filter.left;page.right[i]=filter.right
    }
    yield page
    cursor+=page.left.length
  }
}

export interface KeyPreview {left:Float32Array;right:Float32Array}
export async function previewKey(wasm:WebAssembly.Module,input:DuckInput):Promise<KeyPreview>{
  const {from,to}=input.span, n=to-from
  if(!Number.isSafeInteger(n)||n<=0||n>3*RATE)throw Error('Choose a shorter key preview.')
  const left=new Float32Array(n),right=new Float32Array(n)
  let peak=0
  for await(const page of keyPages(wasm,input)){
    left.set(page.left,page.start-from);right.set(page.right,page.start-from)
    for(let i=0;i<page.left.length;i++)peak=Math.max(peak,Math.abs(page.left[i]),Math.abs(page.right[i]))
  }
  if(!Number.isFinite(peak)||!peak)throw Error('No signal at the start of the key. Select a range with audio.')
  // Attenuate only. Never boost a quiet key or send full-scale transients.
  const gain=Math.min(.5,.25/peak)
  let audible=false
  for(let i=0;i<n;i++){
    const g=gain*Math.min(1,i/240,(n-1-i)/240)
    left[i]*=g;right[i]*=g
    if(left[i]||right[i])audible=true
  }
  if(!audible)throw Error('Select a longer passage with audio.')
  return {left,right}
}

export async function analyzeKey(wasm:WebAssembly.Module,input:DuckInput):Promise<DuckResult>{
  const {threshold,depth,release,span:{from,to}}=input
  const floor=10**(threshold/10)
  const gain=10**(-depth/20)
  const attack=RATE/100, recovery=release*RATE/1000, window=RATE/50
  // A single continuous passage produces a flat plateau. Keep each channel
  // independent in the detector, including opposite-polarity stereo sources.
  const runs:Span[]=[]
  let left=0,right=0,count=0
  for await(const page of keyPages(wasm,input)){
    const cursor=page.start
    for(let i=0;i<page.left.length;i++){
      left+=page.left[i]**2
      right+=page.right[i]**2
      count++
      const frame=cursor+i+1
      if(count<window && frame<to) continue
      if(Math.max(left,right)>=count*floor){
        const last=runs.at(-1)
        if(last && frame-count<=last.to+attack+recovery) last.to=frame
        else {
          if(runs.length>=32) throw Error('More than 32 phrases. Increase release or select a shorter range.')
          runs.push({from:frame-count,to:frame})
        }
      }
      count=left=right=0
    }
  }
  if(!runs.length) throw Error('No signal over the threshold. Lower it or choose a different key track.')
  const points:Point[]=[]
  for(const run of runs){
    const start=Math.max(from,run.from-attack), finish=Math.min(to,run.to+recovery)
    if(finish-start<attack*2+1) throw Error('Choose a longer range for the fade.')
    // If the selection cuts through the key, keep both ramps within
    // the selection instead of snapping between levels in one sample.
    const down=start+attack, up=Math.max(down+1,Math.min(finish-attack,run.to))
    points.push({frame:start,gain:1},{frame:down,gain},{frame:up,gain},{frame:finish,gain:1})
  }
  return {points,phrases:runs.length}
}
