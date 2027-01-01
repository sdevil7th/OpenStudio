import {BandProfile,type Spectrum} from '../src/utils/assistedStrip'
import type {Snapshot} from './library'
import {RATE,readFrames,type Session} from './session'
import {rampAt} from './clipLevel'

export interface Trim {id:string;name:string;gain:number;peak:number;rms:number;before:number;spectrum?:Spectrum}
export async function planBalance({doc,media}:Snapshot,signal:AbortSignal,assisted=false){
  const proposals:Trim[]=[]
  if(doc.tracks.some(t=>t.soloed)||doc.buses?.some(b=>b.soloed)) throw Error('Clear solo before balancing tracks.')
  let lastYield=performance.now()
  for(const t of doc.tracks){
    if(!assisted&&t.assistedMix?.strip) continue
    if(t.duck||t.panLine?.length||t.sendLines?.length||t.recordSafe||t.volume<.001||t.clips.some(c=>c.locked)) continue
    if(t.id===doc.desktop?.trackId||t.layers||t.muted||!t.volume||t.mainOff||t.automation?.length||
      t.sends?.length||t.bus!==undefined||t.inserts&&!t.inserts.bypass) continue
    // Sample a bounded set of windows distributed over the playable media.
    // This measures the clip contribution, never a certification of mix peaks.
    const clips=t.clips.filter(c=>!c.level?.muted)
    const profile=assisted?new BandProfile(RATE):undefined
    let n=0,squares=0,peak=0,prior=0
    const total=clips.reduce((s,c)=>s+c.length,0)
    const budget=Math.min(total,RATE*8)
    for(const c of clips){
      const size=Math.round((prior+c.length)*budget/total)-Math.round(prior*budget/total)
      prior+=c.length
      const windows=Math.ceil(size/12000)
      for(let i=0;i<windows;i++){
        // Memory-backed reads may resolve entirely in microtasks. Let the
        // browser deliver Cancel and repaint during longer in-memory scans.
        if(performance.now()-lastYield>14){
          await new Promise(done=>setTimeout(done,0))
          lastYield=performance.now()
        }
        signal.throwIfAborted()
        const count=Math.min(12000,size-i*12000)
        const at=budget===total?i*12000:Math.floor((c.length-count)*(i+.5)/windows)
        const pcm=await readFrames(media.get(c.asset)!,c.offset+at,count)
        for(const channel of pcm){
          for(let j=0;j<count;j++){
            const value=channel[j]*(c.level?c.level.gain*rampAt(c.level,at+j):1)
            if(!Number.isFinite(value)) throw Error('Cannot measure non-finite audio.')
            peak=Math.max(peak,Math.abs(value))
            squares+=value*value
            n++
            // readFrames returns a copy. Respect trim and fades during band analysis.
            if(profile)channel[j]=value
          }
          profile?.channel(channel)
        }
      }
    }
    const rms=Math.sqrt(squares/Math.max(1,n))
    if(rms<.0001) continue
    const gain=Math.min(t.volume,.5/peak,.1/rms)
    if(assisted||gain<t.volume-.0001) proposals.push({id:t.id,name:t.name,gain,peak,rms,before:t.volume,...(profile&&{spectrum:profile.read()})})
  }
  return proposals
}
export function balance(doc:Session,trims:Trim[]){
  return {...doc,tracks:doc.tracks.map(t=>{
    const trim=trims.find(p=>p.id===t.id)
    if(!trim) return t
    if(trim.before!==t.volume||!(trim.gain>=0&&trim.gain<=t.volume)) throw Error('The mix has changed. Analyze again.')
    return {...t,volume:trim.gain}
  })}
}
