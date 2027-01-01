import type {Session} from '../session'
import {threshold,type Destination} from './targets'
import type {Binding} from './mapping'
import type {Output} from '../hardware/ports'

// Match MidiSender.feedback. Exclude switches (many latch on echoed edges),
// notes, bank selection, pedals and relative encoders.
export function feedbackValues(doc:Session,targets:Map<string,Destination>,bindings:Binding[],channel:number){
  const values=new Map<number,number>()
  for(const b of bindings){
    if(channel && channel!==b.channel || b.encoder || b.kind!=='cc') continue
    const n=b.number
    if(!(n===7 || n===10 || n>=16 && n<=31 || n>=70 && n<=83 || n>=102 && n<=119)) continue
    const d=targets.get(b.target)
    if(!d || d.kind==='switch' || !('read' in d)) continue
    const value=threshold(d.kind,d.read(doc),b.curve)
    if(Number.isFinite(value)) values.set((b.channel-1)*128+n,Math.max(0,Math.min(127,value)))
  }
  return values
}

export class Surface{
  private sent=new Map<number,number>()
  private recent=new Map<number,number>()
  private incoming=new Map<number,number>()
  constructor(readonly output:Output){}
  // Suppress the return of a value just sent, including devices that echo
  // via the input immediately inside send(). Never swallow unrelated input.
  echo(data:Uint8Array|null,now:number){
    if(!data || data.length!==3 || data[0]>>4!==11) return false
    const key=(data[0]&15)*128+data[1]
    const stamp=this.recent.get(key*128+data[2])
    if(stamp!==undefined && now-stamp<=120) return true
    this.incoming.set(key,data[2])
    return false
  }
  flush(values:Map<number,number>,now:number){
    for(const [k,when] of this.recent) if(now-when>120) this.recent.delete(k)
    for(const k of this.sent.keys()) if(!values.has(k)) this.sent.delete(k)
    let left=8
    for(const [key,value] of values){
      if(this.sent.get(key)===value) continue
      if(this.incoming.get(key)===value){
        this.sent.set(key,value)
        continue
      }
      if(!left--) break
      this.sent.set(key,value)
      this.recent.set(key*128+value,now)
      this.output.send([176|(key>>7),key&127,value])
    }
    this.incoming.clear()
  }
}
