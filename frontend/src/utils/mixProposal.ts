import {sameStrip,type AssistedMix,type ChannelStripSettings,type Role,type Spectrum} from './assistedStrip'
export type {Role} from './assistedStrip'

export interface Analysis {
  id:string;name:string;db:number;pan:number;rms:number;peak:number;ceiling:number
  previous?:AssistedMix
  spectrum?:Spectrum
  // Only held during the review. Equality of immutable clip arrays guards
  // against applying measurements from before a trim, replace or source edit.
  source?:readonly unknown[]
}
export interface Suggestion extends Analysis {
  role:Role;pin:boolean;allowPan:boolean;eq:boolean;compress:boolean;manual:boolean
}
const near=(a:number,b:number)=>Math.abs(a-b)<1e-6
function suggestedRole(t:Analysis):Role {
  return t.previous?.role??(/backing|harmony|bgv/i.test(t.name)?'Backing':/lead|vocal|voice/i.test(t.name)?'Lead':
    /kick|drum|snare/i.test(t.name)?'Drums':/bass/i.test(t.name)?'Bass':'Music')
}
export function suggest(t:Analysis):Suggestion {
  const old=t.previous,role=suggestedRole(t)
  const manual=!!old&&(!near(old.appliedDb,t.db)||!near(old.appliedPan,t.pan))
  return {...t,role,pin:manual,manual,allowPan:false,eq:!!(old?.strip?.low||old?.strip?.high),compress:!!old?.strip?.compression}
}

function move(from:number,toward:number,limit:number) {
  return from+Math.max(-limit,Math.min(limit,toward-from))
}

// Motion is bounded against the original settings, even after a saved
// project is reanalyzed. A deliberate fader edit starts a new baseline only
// when the user explicitly releases the pin in the review.
export function channelAdvice(t:Suggestion):ChannelStripSettings {
  const lead=t.role==='Lead'||t.role==='Backing'
  const low=t.spectrum?.low??.25,high=t.spectrum?.high??.08
  const crest=20*Math.log10(t.peak/t.rms)
  return {
    low:lead?(low>.4?-2:-1):t.role==='Bass'?(low>.9?-1:.5):low>.6?-1.5:low<.06?.5:0,
    high:high>.35?-1.5:lead?(high<.1?1.5:.5):t.role==='Bass'?-.5:high<.025?1:0,
    compression:(lead?.35:t.role==='Drums'?.15:.2)+(crest>14?.25:crest>9?.1:0)
  }
}

export function proposal(t:Suggestion,clarity:boolean,index:number){
  const target=t.role==='Lead'?(clarity?-17:-19):t.role==='Backing'?-24:t.role==='Drums'?-20:-21
  const base=t.manual?undefined:t.previous
  const originalDb=base?.originalDb??t.db,originalPan=base?.originalPan??t.pan
  const advice=channelAdvice(t)
  const low=t.eq?advice.low:0,high=t.eq?advice.high:0,compression=t.compress?advice.compression:0
  const strip=t.pin?t.previous?.strip:low||high||compression?{low,high,compression}:undefined
  const desired=Math.max(-60,Math.min(t.ceiling,target-20*Math.log10(t.rms),-6-20*Math.log10(t.peak)-Math.max(0,low,high)))
  const goal=move(originalDb,desired,3)
  const db=t.pin||near(goal,t.db)?t.db:move(t.db,goal,3)
  const aim=t.role==='Backing'?(index%2?.3:-.3):0
  const pan=t.pin||!t.allowPan||t.role==='Music'?t.pan:move(t.pan,move(originalPan,aim,.15),.15)
  const changed=!t.pin&&(db!==t.db||pan!==t.pan||!sameStrip(strip,t.previous?.strip)||
    t.role!==suggestedRole(t))
  const assistedMix:AssistedMix|undefined=changed?{version:1,originalDb,originalPan,appliedDb:db,appliedPan:pan,role:t.role,
    ...(strip&&{strip})}:t.previous
  return {id:t.id,db,pan,strip,changed,assistedMix}
}

export function inputTrim(rows:Suggestion[],clarity:boolean){
  // A conservative sum of sampled peaks. The printed file still needs metering.
  const bound=rows.reduce((s,t,i)=>{
    const {db,strip}=proposal(t,clarity,i)
    return s+t.peak*10**((db+Math.max(0,strip?.low??0,strip?.high??0))/20)
  },0)
  return bound>0 ? Math.min(6,Math.max(-12,Math.floor(-3-20*Math.log10(bound)))) : 0
}

export function beforeBalanceName(snapshots:ReadonlyArray<{name:string}> = []) {
  const existing=new Set(snapshots.map(row=>row.name))
  let i=1
  while(existing.has('Before balance '+i))i++
  return 'Before balance '+i
}
