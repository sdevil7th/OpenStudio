import { validatePattern, type Pattern, type Control } from './pattern'

// Retain the existing 24-bit ZIP encoding byte-for-byte for ordinary patterns.
// In an extended recipe each note uses four bytes. Controller points use the
// top step bit for bend. With that bit clear, high byte zero still means
// expression. The other whitelisted tags identify one-byte controls.
// Only canonical base64 of bounded values goes into the portable ZIP.
const tags={expression:0,modulation:1,hat:4,damper:64,soft:67,timbre:74,pressure:96} as const
const tagged=Object.entries(tags) as [keyof typeof tags,number][]
export function pack(pattern: Pattern) {
  const { notes, controls, ...header } = pattern
  const timing=notes.flatMap((n,i)=>n.hit?[i,n.hit.chance,n.hit.gate]:[])
  const delays=notes.flatMap((n,i)=>n.delay?[i,n.delay]:[])
  const rolls=notes.flatMap((n,i)=>n.roll?.flatMap(s=>[i,s.tick,s.velocity])??[])
  const trims=notes.flatMap((n,i)=>n.releaseTrim?[i,n.releaseTrim]:[])
  const gestures:number[]=[]
  notes.forEach((n,i)=>n.mpe?.forEach(p=>{
    const bend=p.bend+8192
    // A MIDI data byte has one spare bit. Mark ordinary poly pressure
    // explicitly so reopening it never converts a Glide take to MPE.
    gestures.push(i,p.at>>8,p.at&255,bend>>8,bend&255,p.pressure|(p.keyPressure?128:0),p.slide)
  }))
  if (!rolls.length && !trims.length && !delays.length && !timing.length && !header.rhythm && !gestures.length && !controls && pattern.bars!==8 && notes.every(n=>n.length<=16))
    return { ...header, notes: notes.map(n =>
      (n.pitch << 17) | (n.step << 11) | ((n.length - 1) << 7) | n.velocity) }
  const events = notes.flatMap(n=>[n.pitch,n.step,n.length-1,n.velocity])
  for (const point of controls ?? []) {
    const bend=point.lane==='bend'
    const value=point.value+(bend ? 8192 : 0)
    events.push(point.step | (bend ? 128 : 0), point.lane==='bend'?value>>>7:tags[point.lane], value & 127)
  }
  return { ...header, ...(rolls.length&&{rolls:btoa(String.fromCharCode(...rolls))}),
    ...(trims.length&&{trims:btoa(String.fromCharCode(...trims))}), ...(delays.length&&{delays:btoa(String.fromCharCode(...delays))}), ...(timing.length&&{timing:btoa(String.fromCharCode(...timing))}), ...(gestures.length&&{gestures:btoa(String.fromCharCode(...gestures))}), count:notes.length, events:btoa(String.fromCharCode(...events)) }
}

function check(ok:unknown):asserts ok {
  if (!ok) throw Error('Invalid or unsupported Studio settings.')
}

export function unpack(input: unknown) {
  check(input && typeof input==='object' && !Array.isArray(input))
  const value=input as Record<string, unknown>
  if (Object.prototype.hasOwnProperty.call(value,'events')) {
    const {events,count,gestures,timing,delays,trims,rolls,...header}=value
    check(!Object.prototype.hasOwnProperty.call(header,'notes') && !Object.prototype.hasOwnProperty.call(header,'controls') &&
      typeof events==='string' && events.length<=2392 &&
      typeof count==='number' && Number.isInteger(count) && count>=0 && count<=256)
    const bytes=atob(events)
    check(btoa(bytes)===events && bytes.length>=count*4 && (bytes.length-count*4)%3===0 &&
      bytes.length-count*4<=3*256)
    const notes:import('./pattern').Note[]=Array.from({length:count},(_,i)=>({
      pitch:bytes.charCodeAt(i*4), step:bytes.charCodeAt(i*4+1),
      length:bytes.charCodeAt(i*4+2)+1, velocity:bytes.charCodeAt(i*4+3),
    }))
    for(const [key,field,encoded] of [['delays','delay',delays],['trims','releaseTrim',trims]] as const){
      if(!Object.prototype.hasOwnProperty.call(value,key))continue
      check(typeof encoded==='string' && encoded.length>0 && encoded.length<=684)
      const data=atob(encoded)
      check(btoa(data)===encoded && data.length%2===0)
      let previous=-1
      for(let i=0;i<data.length;i+=2){
        const index=data.charCodeAt(i)
        check(index>previous && index<notes.length)
        notes[index][field]=data.charCodeAt(i+1)
        previous=index
      }
    }
    if(Object.prototype.hasOwnProperty.call(value,'rolls')){
      check(typeof rolls==='string' && rolls.length>0 && rolls.length<=1024 && header.voice==='drums')
      const data=atob(rolls)
      check(btoa(data)===rolls && data.length%3===0)
      let previous=-1
      for(let i=0;i<data.length;i+=3){
        const index=data.charCodeAt(i)
        check(index>=previous && index<notes.length)
        const list=notes[index].roll??=[]
        list.push({tick:data.charCodeAt(i+1),velocity:data.charCodeAt(i+2)})
        previous=index
      }
    }
    if(Object.prototype.hasOwnProperty.call(value,'timing')){
      check(typeof timing==='string' && timing.length>0 && timing.length<=1024 && header.voice==='drums')
      const data=atob(timing)
      check(btoa(data)===timing && data.length%3===0)
      let previous=-1
      for(let i=0;i<data.length;i+=3){
        const index=data.charCodeAt(i)
        check(index>previous&&index<notes.length)
        notes[index].hit={chance:data.charCodeAt(i+1),gate:data.charCodeAt(i+2)}
        previous=index
      }
    }
    if(Object.prototype.hasOwnProperty.call(value,'gestures')){
      check(typeof gestures==='string' && gestures.length>0 && gestures.length<=9560)
      const g=atob(gestures)
      check(btoa(g)===gestures && g.length%7===0 && g.length<=7168)
      let last=-1
      for(let i=0;i<g.length;i+=7){
        const n=g.charCodeAt(i),word=(j:number)=>256*g.charCodeAt(i+j)+g.charCodeAt(i+j+1)
        check(n>=last && n<count)
        last=n
        const list=notes[n].mpe??=[]
        const pressure=g.charCodeAt(i+5)
        list.push({at:word(1),bend:word(3)-8192,pressure:pressure&127,slide:g.charCodeAt(i+6),
          ...(pressure>=128 && {keyPressure:true as const})})
      }
    }
    const controls:Control[]=[]
    for (let i=count*4;i<bytes.length;i+=3) {
      const first=bytes.charCodeAt(i),high=bytes.charCodeAt(i+1),low=bytes.charCodeAt(i+2)
      check(high<128 && low<128)
      const bend=(first & 128)!==0
      const lane=bend?'bend':tagged.find(([,tag])=>tag===high)?.[0]
      check(lane)
      controls.push({lane,step:first&127,value:bend?high*128+low-8192:low})
    }
    return validatePattern({...header,notes,...(controls.length && {controls})})
  }
  check(Object.keys(value).every(k=>['version','voice','tempo','bars','notes','origin','starter','synth','kit','acoustic','studio'].includes(k)))
  check(Array.isArray(value.notes) && value.notes.length <= 128)
  const notes = value.notes.map(n => {
    check(Number.isSafeInteger(n) && n >= 0 && n < 0x1000000)
    return { pitch: n >>> 17, step: (n >>> 11) & 63, length: ((n >>> 7) & 15) + 1, velocity: n & 127 }
  })
  return validatePattern({ ...value, notes })
}
