import type { Curve } from './mapping'
import { clean } from '../channels'
import { feedsGroup } from '../groups'
import type { Session, Track } from '../session'

type Scale='level'|'balance'|'width'
type Kind=Scale|'switch'|'play'|'stop'
interface Target { id:string; title:string; group:string; label:string }
export type Destination=Target & (
  {kind:Scale|'switch'; read(doc:Session):number; write(doc:Session,n:number):Session}
  | {kind:'play'|'stop'}
)
// Response is symmetric around the center of a pan knob. Invert the same
// curve for motor feedback and soft takeover so pickup never jumps.
function response(value:number,curve:Curve,inverse:boolean) {
  if(curve==='linear') return value
  const x=Math.min(1,Math.abs(value))
  const adjust=(n:number)=>inverse?Math.sqrt(n):n*n
  return Math.sign(value)*(curve==='fine'?adjust(x):1-adjust(1-x))
}
export function threshold(kind:Kind,value:number,curve:Curve='linear') {
  if(kind==='balance') return Math.round(64+response(value,curve,true)*(value<0?64:63))
  return Math.round(response(value/(kind==='width'?2:1),curve,true)*127)
}
export function scaled(kind:Kind,n:number,curve:Curve='linear') {
  if(kind==='balance') return response((n-64)/(n<64?64:63),curve,false)
  return response(n/127,curve,false)*(kind==='width'?2:1)
}

// IDs address project objects instead of visible strip positions. Rebuild
// these callbacks on document change, and patch only the current gesture.
export function destinations(doc:Session) {
  const targets=new Map<string,Destination>()
  function strip(group:string,title:string) {
    const add=(name:string,label:string,kind:Scale|'switch',read:(d:Session)=>number,
               write:(d:Session,n:number)=>Session)=>{
      const id=group+'/'+name
      targets.set(id,{id,title,group,label,kind,read,write})
    }
    return add
  }
  doc.tracks.forEach((t,i)=>{
    const add=strip('track/'+JSON.stringify(t.id),(i+1)+' · '+t.name)
    function field(name:string,label:string,kind:Scale|'switch',
                   get:(t:Track)=>number,patch:(t:Track,n:number)=>Partial<Track>) {
      add(name,label,kind,d=>get(d.tracks[i]),(d,n)=>({
        ...d,tracks:d.tracks.map(track=>track.id===t.id ? {...track,...patch(track,n)} : track)
      }))
    }
    field('volume','Volume','level',t=>t.volume,(_,volume)=>({volume}))
    field('pan','Balance','balance',t=>t.pan??0,(_,pan)=>({pan}))
    field('mute','Mute','switch',t=>+t.muted,(_,n)=>({muted:!!n}))
    field('solo','Solo','switch',t=>+t.soloed,(_,n)=>({soloed:!!n}))
    field('phase','Invert polarity','switch',t=>+!!t.phase,(_,n)=>({phase:!!n}))
    field('main','Disable main output','switch',t=>+!!t.mainOff,(_,n)=>({mainOff:!!n}))
    for(const [name,label,kind] of [
      ['width','Stereo width','width'],['drive','Saturation','level'],
      ['mix','FX mix','level'],['bypass','Bypass FX','switch'],
    ] as const) field(name,label,kind,t=>+(t.inserts??clean)[name],(t,n)=>({
      inserts:{...(t.inserts??clean),[name]:kind==='switch'?!!n:n},
    }))
    for(const s of t.sends??[]) {
      for(const [name,label,kind] of [
        ['gain','Level','level'],['pan','Balance','balance'],
        ['muted','Mute','switch'],['phase','Invert polarity','switch'],
      ] as const) field('send/'+s.bus+'/'+name,'Send '+(s.bus+1)+' · '+label,kind,
        t=>+(t.sends?.find(x=>x.bus===s.bus)?.[name]??0),
        (t,n)=>({sends:t.sends?.map(send=>send.bus!==s.bus?send:{
          ...send,[name]:kind==='switch'?!!n:n,
        })}))
    }
  })
  doc.buses?.forEach((b,i)=>{
    if(!feedsGroup(doc,i)) return
    const add=strip('bus/'+i,'Bus '+(i+1)+' · '+b.name)
    for(const [name,label,kind] of [
      ['gain','Volume','level'],['pan','Balance','balance'],
      ['muted','Mute','switch'],['soloed','Solo','switch'],
    ] as const) add(name,label,kind,d=>+(d.buses?.[i][name]??0),(d,n)=>({
      ...d,buses:d.buses?.map((bus,index)=>index!==i?bus:{...bus,[name]:kind==='switch'?!!n:n}),
    }))
  })
  const master=strip('master','Master')
  master('volume','Volume','level',d=>d.master??1,(d,n)=>({...d,master:n}))
  master('mute','Mute','switch',d=>+!!d.masterMuted,(d,n)=>({...d,masterMuted:!!n}))
  master('mono','Mono','switch',d=>+!!d.masterMono,(d,n)=>({...d,masterMono:!!n}))
  for(const [kind,label] of [['play','Play / pause'],['stop','Stop']] as const)
    targets.set(kind,{id:kind,group:'transport',title:'Transport',kind,label})
  return targets
}
