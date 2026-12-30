import { validEncoder, type Encoder } from './encoder'

// The mapper consumes channel voice messages only. Bank select, relative
// data entry, RPN/NRPN and channel-mode messages must never move a fader.
interface Source { kind:'cc'|'note'; channel:number; number:number }
export const curves={linear:'Linear',fine:'Fine near zero',coarse:'Fine near maximum'}
export type Curve=keyof typeof curves
export interface Binding extends Source { target:string; encoder?:Encoder; curve?:Curve }
export interface Message extends Source { value:number }

export function allowed(n:number) {
  return Number.isInteger(n) && n>=1 && n<=119 && n!==32 && (n<96 || n>101)
}
export function decode(bytes:Uint8Array|null,channel:number):Message|undefined {
  if(bytes?.length!==3 || bytes[1]>127 || bytes[2]>127) return
  const [status,number,value]=bytes
  const input=(status&15)+1
  if(channel && input!==channel) return
  switch(status&240) {
    case 0xb0:return allowed(number) ? {kind:'cc',channel:input,number,value} : undefined
    case 0x90:return {kind:'note',channel:input,number,value}
    case 0x80:return {kind:'note',channel:input,number,value:0}
  }
}
export const bindingName=(s:Source)=>'Ch '+s.channel+' · '+(s.kind==='note'?'Note ':'CC ')+s.number
export const down=(m:Message)=>m.value>=(m.kind==='cc'?64:1)
// Transport and button bindings must never treat a relative CC as a press.
function supportsEncoder(target:string) {
  return target==='master/volume' || /^bus\/[0-3]\/(gain|pan)$/.test(target) ||
    /^track\/".*"\/(volume|pan|width|drive|mix|send\/[0-3]\/(gain|pan))$/.test(target)
}
export function assign(bindings:Binding[],target:string,message:Message,encoder?:Encoder):Binding[] {
  if(encoder!==undefined && (message.kind!=='cc' || !supportsEncoder(target) || !validEncoder(encoder)))
    throw Error('Select a continuous control and a valid encoder format.')
  const {kind,channel,number}=message
  const next=bindings.filter(b=>b.target!==target)
  if(next.some(b=>bindingName(b)===bindingName(message)))
    throw Error(bindingName(message)+' is already assigned. Remove it first.')
  if(next.length>=64) throw Error('Remove an assignment before learning another.')
  return [...next,{kind,channel,number,target,...(encoder?{encoder}:{})}]
}

export function setCurve(bindings:Binding[],target:string,curve:Curve) {
  if (!Object.hasOwn(curves,curve)) throw Error('Choose a supported response curve.')
  return bindings.map(binding=>{
    if (binding.target!==target) return binding
    if (binding.kind!=='cc' || binding.encoder || !supportsEncoder(target))
      throw Error('Curves require an absolute CC on a continuous control.')
    const updated={...binding}
    if (curve==='linear') delete updated.curve
    else updated.curve=curve
    return updated
  })
}

function valid(list:unknown):list is Binding[] {
  return Array.isArray(list) && list.length<=64 && list.every(b=>b && typeof b==='object'
    && typeof b.target==='string' && b.target.length>0 && b.target.length<=320
    && (Object.hasOwn(b,'encoder')
      ? Object.keys(b).length===5 && b.kind==='cc' && supportsEncoder(b.target) && validEncoder(b.encoder)
      : Object.hasOwn(b,'curve')
        ? Object.keys(b).length===5 && b.kind==='cc' && supportsEncoder(b.target) &&
          typeof b.curve==='string' && Object.hasOwn(curves,b.curve)
        : Object.keys(b).length===4)
    && Number.isInteger(b.channel) && b.channel>=1 && b.channel<=16
    && (b.kind==='cc'?allowed(b.number):b.kind==='note' && Number.isInteger(b.number) && b.number>=0 && b.number<=127))
    && new Set(list.map(b=>b.target)).size===list.length && new Set(list.map(bindingName)).size===list.length
}
const key='openstudio.midi.mixer.v1'
interface Record { id:string; list:Binding[] }
// Copy only continuous controls. Switches (including transport) always
// require a new Learn gesture, even if the controller looks the same.
function continuous(list:Binding[]) {
  return list.filter(b=>b.kind==='cc' && supportsEncoder(b.target))
}
export interface Layout {
  controls:Binding[]
  skipped:number
  copy():boolean
}
// Settings are private to this origin. Keep at most eight recent profiles.
// Never use local storage data as an object key or as an arbitrary patch.
export function createProfile(project:string,port:string) {
  const id=JSON.stringify([project,port])
  function readAll(strict=false):Record[] {
    const text=localStorage.getItem(key)
    if(!text || text.length>400000) return []
    const data=JSON.parse(text)
    if(!Array.isArray(data) || data.length>8) return []
    const rows:Record[]=data.filter(row=>row && typeof row.id==='string' && row.id.length<=1024 && valid(row.list))
    if(strict && (rows.length!==data.length || new Set(rows.map(r=>r.id)).size!==rows.length))return []
    return rows
  }
  function write(data:Record[]) {
    const text=JSON.stringify(data.slice(0,8))
    if(text.length>400000)return false
    localStorage.setItem(key,text)
    return true
  }
  function compatible(row:Record) {
    try{
      const pair=JSON.parse(row.id)
      return Array.isArray(pair) && pair.length===2 && pair[0]===project &&
        typeof pair[1]==='string' && pair[1]!==port && JSON.stringify(pair)===row.id
    }catch{return false}
  }
  return {
    layouts:():Layout[]=>{
      try {
        const rows=readAll(true)
        if(rows.some(row=>row.id===id)||id.length>1024)return []
        const options:Layout[]=[]
        for(const source of rows){
          if(!compatible(source))continue
          const controls=continuous(source.list)
          if(!controls.length)continue
          const original=JSON.stringify(source.list)
          options.push({controls,skipped:source.list.length-controls.length,copy(){
            // Read again on confirmation. Never overwrite a new assignment
            // or copy a profile that changed underneath the preview.
            try{
              const current=readAll(true)
              const matches=current.filter(row=>row.id===source.id)
              if(current.some(row=>row.id===id) || matches.length!==1 ||
                JSON.stringify(matches[0].list)!==original)return false
              const list=continuous(matches[0].list)
              if(JSON.stringify(controls)!==JSON.stringify(list))return false
              // Keep the source profile even when it was eighth in the cache.
              return write([{id,list},matches[0],...current.filter(row=>row.id!==source.id)])
            }catch{return false}
          }})
        }
        return options
      }catch{return []}
    },
    read:():Binding[]=>{
      try {return readAll().find(row=>row.id===id)?.list??[]} catch {return []}
    },
    save:(list:Binding[])=>{
      if(id.length>1024 || !valid(list)) return false
      try {
        const data=readAll().filter(row=>row.id!==id)
        if(list.length) data.unshift({id,list})
        return write(data)
      } catch {return false}
    },
  }
}

export class Pickup {
  private previous?:number
  private active=false
  // Quantize only the pickup threshold. Once engaged, consume all 128
  // steps. Re-arm after an external change, e.g. an Undo or snapshot.
  move(value:number,threshold:number) {
    const from=this.previous
    this.previous=value
    if(value===threshold || (from!==undefined && (value-threshold)*(from-threshold)<=0)) this.active=true
    return this.active
  }
}
