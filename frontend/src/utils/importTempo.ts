// Timing intent belongs to the project. The level of assistance belongs to the device.
export type TempoIntent = 'unset' | 'manual' | 'detected' | 'keep' | 'inherited'
export function isTempoIntent(x:unknown): x is TempoIntent {
  return x==='unset'||x==='manual'||x==='detected'||x==='keep'||x==='inherited'
}
export type TempoPolicy = 'ask' | 'auto' | 'off'
const key='openstudio.importTempo.v1'
export function tempoPolicy():TempoPolicy {
  try {
    const value=localStorage.getItem(key)
    if(value==='auto'||value==='off') return value
  } catch { /* Private browsing may disable storage. */ }
  return 'ask'
}
export function storePolicy(value:TempoPolicy) {
  try { localStorage.setItem(key,value); return true } catch { return false }
}
export interface PulseEvidence {
  id:string
  name:string
  bpm:number
  strength:number
  sections:number[]
  varied:boolean
  // Largest competing raw score divided by the winner, before tempo weighting.
  rival?:number
}
export const roundBpm=(value:number)=>Math.round(value*10)/10

export function decideTempo(sources:PulseEvidence[],selectedId?:string) {
  const reliable=sources.filter(x=>Number.isFinite(x.bpm)&&x.bpm>=20&&x.bpm<=300&&x.strength>=.35)
    .sort((a,b)=>b.strength-a.strength)
  const lead=sources.find(x=>x.id===selectedId && Number.isFinite(x.bpm) && x.bpm>=20 && x.bpm<=300)??reliable[0]
  if(!lead) return
  const bpm=roundBpm(lead.bpm)
  // Independent agreement can veto a candidate. Duplicate files never increase confidence.
  const conflict=reliable.some(s=>Math.abs(s.bpm-bpm)>.3)
  const variable=sources.some(s=>s.varied)
  const rival=reliable.some(s=>s.rival===undefined||!Number.isFinite(s.rival)||s.rival>=.70||
    s.sections.some(b=>!Number.isFinite(b)||Math.abs(b-s.bpm)>.35))
  const weak=!Number.isFinite(lead.strength)||lead.strength<.76||lead.sections.length<3
  const reason=conflict?'Clips disagree':variable?'Tempo varies':rival?'Check the beat division':weak?'Check the pulse':'Steady pulse'
  const options=Array.from(new Set([bpm,roundBpm(bpm/2),roundBpm(bpm*2),...reliable.map(s=>roundBpm(s.bpm))]))
    .filter(b=>b>=20&&b<=300)
  return {bpm,lead,options,reason,safe:!conflict&&!variable&&!rival&&!weak}
}

// Sparse analysis windows can be minutes apart. Folding their peaks onto an
// approximate beat before correcting its drift biases the result towards the
// starting estimate. Search only the existing ±0.35 BPM neighbourhood. Require
// the beat and its subdivision to agree independently, never switch octaves.
function refineLongPulse(bpm:number,attacks:number[]) {
  if(attacks.length<48||attacks.length>2048)return bpm
  let beat=0,division=0,beatOffset=0,divisionOffset=0
  for(let step=-35;step<=35;step++){
    const omega=(bpm+step/100)*Math.PI/30
    let x=0,y=0,xx=0,yy=0
    for(const t of attacks){
      const c=Math.cos(omega*t),s=Math.sin(omega*t)
      x+=c; y+=s
      xx+=c*c-s*s; yy+=2*c*s
    }
    const a=x*x+y*y,b=xx*xx+yy*yy
    if(a>beat){beat=a;beatOffset=step}
    if(b>division){division=b;divisionOffset=step}
  }
  const threshold=Math.max(.2*attacks.length,2.25*Math.sqrt(attacks.length))
  if(Math.min(beat,division)<threshold*threshold || Math.abs(beatOffset-divisionOffset)>5 ||
     Math.max(Math.abs(beatOffset),Math.abs(divisionOffset))===35)return bpm
  const result=bpm+(beatOffset+divisionOffset)/200
  return result>=20&&result<=300?roundBpm(result):bpm
}

// Fit a period to observed attacks rather than rounding a correlation lag.
// The selected metrical level is fixed. A good fit cannot resolve half time.
// Requiring one phase over several windows rejects sparse or drifting grids.
export function refinePulse(bpm:number,attacks:number[]) {
  if(attacks.length<10||!(bpm>=20&&bpm<=300))return bpm
  let earliest=Infinity,latest=0
  for(const time of attacks){
    if(!Number.isFinite(time)||time<0)return bpm
    earliest=Math.min(earliest,time)
    latest=Math.max(latest,time)
  }
  if(latest-earliest>90)return refineLongPulse(bpm,attacks)
  const period=60/bpm
  const bins=new Float64Array(64)
  for(const t of attacks){
    const bin=Math.round(t/period*64)%64
    for(let d=-3;d<=3;d++) bins[(bin+d+64)%64]+=4-Math.abs(d)
  }
  const origin=bins.indexOf(Math.max(...bins))*period/64
  const beats=new Map<number,number>()
  for(const t of attacks){
    const index=Math.round((t-origin)/period)
    const center=origin+index*period
    if(Math.abs(t-center)>Math.min(.05,.12*period))continue
    const prev=beats.get(index)
    if(prev===undefined||Math.abs(center-prev)>Math.abs(center-t))beats.set(index,t)
  }
  if(beats.size<10)return bpm
  let x=0,y=0,xx=0,xy=0,first=Infinity,last=0
  for(const [i,time] of beats){
    x+=i;y+=time;xx+=i*i;xy+=i*time
    first=Math.min(first,time);last=Math.max(last,time)
  }
  if(last-first<8)return bpm
  const slope=(xy-x*y/beats.size)/(xx-x*x/beats.size)
  const offset=(y-slope*x)/beats.size
  let squared=0
  for(const [i,time] of beats)squared+=(time-offset-i*slope)**2
  const refined=60/slope
  if(!Number.isFinite(refined)||Math.abs(refined-bpm)>.35||squared/beats.size>.00009)return bpm
  return roundBpm(refined)
}
