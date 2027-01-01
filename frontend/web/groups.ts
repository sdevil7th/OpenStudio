import type { Send } from './channels'
import type { Bus, Session, Track } from './session'

export function groups(doc: Session): Bus[] {
  return doc.buses ?? Array.from({length:4}, (_, i) => ({ name:'Group ' + (i+1), gain:1, pan:0, muted:false }))
}

const validIndex = (i:number) => Number.isInteger(i) && i >= 0 && i < 4

// Four groups with exactly one output apiece. A bit per group identifies the
// complete signal path for the meter, group solo and isolated renders.
export function groupPath(doc:Pick<Session,'buses'>, index?:number) {
  let mask=0, gain=1, left=1, right=1, muted=false, soloed=false
  while(index!==undefined) {
    const bus:Bus|undefined=doc.buses?.[index]
    if (!bus || !validIndex(index)) throw Error('Invalid mixer group.')
    if (mask & (1<<index)) throw Error('This route would create feedback.')
    mask |= 1<<index
    gain *= bus.gain
    left *= 1-Math.max(0,bus.pan)
    right *= 1+Math.min(0,bus.pan)
    muted ||= bus.muted
    soloed ||= !!bus.soloed
    index=bus.output
  }
  return {mask,gain,left,right,muted:muted || (!soloed && !!doc.buses?.some(b=>b.soloed))}
}

export function checkGroups(buses:unknown):asserts buses is Bus[] {
  const valid=(n:unknown,min=0)=>typeof n==='number' && n>=min && n<=1
  if (!Array.isArray(buses) || buses.length!==4 || Array.from(buses).some(b=>
    !b || typeof b!=='object' || Array.isArray(b) || typeof b.name!=='string' ||
    !b.name.trim() || b.name.length>80 || /[\x00-\x1f\x7f]/.test(b.name) ||
    !valid(b.gain) || !valid(b.pan,-1) || typeof b.muted!=='boolean' ||
    (b.soloed!==undefined && typeof b.soloed!=='boolean') ||
    (b.output!==undefined && !validIndex(b.output)) ||
    Object.keys(b).some(k=>!['name','gain','pan','muted','soloed','output'].includes(k))))
    throw Error('Invalid mixer group.')
  buses.forEach((_,i)=>groupPath({buses},i))
}

export function routeTrack(doc: Session, channel: Track, bus?: number): Session {
  if (!doc.tracks.includes(channel) || (bus !== undefined && !validIndex(bus)))
    throw Error('Invalid mixer destination.')
  if (bus!==undefined && channel.sends?.some(s=>s.bus===bus))
    throw Error('Remove this group send before using it as the main output.')
  return { ...doc, buses:groups(doc), tracks:doc.tracks.map(t => t === channel ? { ...t, bus } : t) }
}

export function routeGroup(doc: Session, source:number, output?:number):Session {
  if (!validIndex(source)) throw Error('Invalid mixer group.')
  const buses=groups(doc).map((b,i)=>i===source ? {...b,output} : b)
  checkGroups(buses)
  return {...doc,buses}
}

export function feedsGroup(doc: Session, index:number) {
  return doc.tracks.some(t=>(groupPath(doc,t.bus).mask & (1<<index)) ||
    t.sends?.some(s=>groupPath(doc,s.bus).mask & (1<<index)))
}

// Solo Safe exempts only this track from another track's solo. Explicit
// mutes, group isolation and send routing still apply to every path.
export function excludedBySolo(t:Track,solo:boolean) {
  return solo && !t.soloed && !t.soloSafe
}

// Compile the linear controls once per mix edit, outside the audio callback.
// Pan is a stereo balance, so opposite moves on successive stages attenuate
// both channels rather than cancelling each other.
export function signalPath(doc:Session,t:Track,solo:boolean,send?:Send) {
  const group=groupPath(doc,send?.bus ?? t.bus)
  const pre=!!send?.pre
  const pan=pre?0:t.pan??0, balance=send?.pan??0
  const muted=doc.masterMuted || t.muted || excludedBySolo(t,solo) || group.muted || (send?send.muted:t.mainOff)
  const sign=!!t.phase!==!!send?.phase ? -1 : 1
  const gain=muted?0:sign*(pre?1:t.volume)*(send?.gain??1)*group.gain*(doc.master??1)
  return {
    mask:group.mask, pre, gain,
    left:(1-Math.max(0,pan))*(1-Math.max(0,balance))*group.left,
    right:(1+Math.min(0,pan))*(1+Math.min(0,balance))*group.right,
  }
}

export function audibleTrack(doc: Session, t: Track, solo: boolean) {
  const audible=(send?:Send)=>{
    const path=signalPath(doc,t,solo,send)
    return !!path.gain && !!(path.left || path.right)
  }
  return audible() || !!t.sends?.some(audible)
}

// The desktop interchange descriptor has one main output per track. Preserve
// the original channel controls in the editable ZIP and validate both sides.
export function mainOutput(doc:Session,channel:Pick<Track,'bus'|'volume'|'muted'|'mainOff'>) {
  const path=groupPath(doc,channel.bus)
  return {volume:channel.volume*path.gain, muted:channel.muted || !!channel.mainOff || path.muted}
}

// A main route and several sends can all converge on one group. Keep each
// matching contribution exactly once and preserve the global clock and solo.
export function groupMix(doc: Session, bus: number): Session {
  if (!validIndex(bus) || !doc.buses?.[bus] || !feedsGroup(doc,bus)) throw Error('Choose an assigned group.')
  const through=(index?:number)=>!!(groupPath(doc,index).mask & (1<<bus))
  return { ...doc, tracks:doc.tracks.map(t => {
    const sends=t.sends?.filter(s=>through(s.bus))
    return {...t, mainOff:!!t.mainOff || !through(t.bus), sends:sends?.length?sends:undefined}
  }) }
}
