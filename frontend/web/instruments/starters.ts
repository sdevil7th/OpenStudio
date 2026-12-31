// CC0 controls from Source/BuiltInInstrumentFactoryPresets.h. The parity test
// checks every value. The portable voice implementation is intentionally mono.
import type { Voice, StudioSettings } from './pattern'
import {studioVoices,type StudioVoice} from '../../src/data/studioVoices'

export type Starter = { family:string; voice:Voice; controls:number[]; studio?:StudioVoice }
export const starters: Record<string, Starter> = {
  'Round bass': { family:'Basic Synth', voice:'bass', controls:[4, 180, .55, 100, 850, .35, .38, .2] },
  'Soft pad': { family:'Basic Synth', voice:'pad', controls:[450, 600, .8, 1100, 2300, .45, .08, .5] },
  'Glass pluck': { family:'Basic Synth', voice:'pluck', controls:[2, 230, .12, 160, 6500, .8, 0, .65] },
  'Clear lead': { family:'Basic Synth', voice:'lead', controls:[8, 280, .75, 200, 5200, .68, .08, .4] },
  'Studio keys': { family:'Piano', voice:'keys', controls:[.58, .65, .42, 650, .28, .55, 0, 1] },
  'Felt sketch': { family:'Piano', voice:'keys', controls:[.32, .7, .2, 1000, .32, .6, 2, 1] },
  'Bright keys': { family:'Piano', voice:'keys', controls:[.8, .5, .65, 500, .18, .5, 1, 1] },
  'Clean pick': { family:'Clean Guitar', voice:'pluck', controls:[0, .63, .4, 240, 1, 2.4, 0, 0] },
  'Muted pulse': { family:'Clean Guitar', voice:'pluck', controls:[1, .5, .35, 120, 1, .8, .7, 0] },
  'Wide chorus': { family:'Clean Guitar', voice:'pluck', controls:[3, .58, .45, 350, 1, 3, 0, .22] },
  'Studio kit': { family:'Drums', voice:'drums', controls:[0, 0, .12, .75, .5, .65, 0, 1] },
  'Electronic kit': { family:'Drums', voice:'drums', controls:[2, -1, .05, .85, .7, .6, 0, 1] },
}
for (const studio of studioVoices) {
  const {name,role,family,model,colour,vibrato,glide,release,gain}=studio
  starters[name]={family,voice:role==='guitar'?'pluck':role,studio,
    controls:[model,colour,vibrato,glide,release,gain,'attack' in studio?studio.attack:0,0]}
}
export function factoryStudio(name:string):StudioSettings {
  const entry=Object.prototype.hasOwnProperty.call(starters,name)&&starters[name].studio
  if (!entry) throw Error('Choose a Studio voice first.')
  const {colour,vibrato,glide,release,gain}=entry
  return {colour,vibrato,glide,release,gain,...('attack' in entry&&{attack:entry.attack})}
}

// Called on a freshly rendered mono note, before summing voices. Do not retain
// the input, which is the WASM kernel's shared scratch buffer.
export function shapeStarter(note: Float32Array, name:string, pitch:number, velocity:number) {
  const { family, controls:c } = starters[name]
  const rate=48000, hz=440 * 2 ** ((pitch-69)/12), omega=hz*2*Math.PI/rate
  const gain=velocity/127
  const ramp=(frame:number,ms:number)=>Math.min(1,(note.length-frame-1)/(Math.min(note.length*.3,rate*ms/1000)))
  if (family==='Basic Synth') {
    const [attack,decay,sustain,release,cutoff,brightness,sub,blend]=c
    const alpha=1-Math.exp(-2*Math.PI*cutoff/rate)
    let y=0
    for (let i=0;i<note.length;i++) {
      const ms=i*1000/rate
      const envelope=ms<attack ? ms/attack : sustain+(1-sustain)*Math.max(0,1-(ms-attack)/decay)
      const p=i*omega
      let oscillator=Math.sin(p)+sub*Math.sin(p*.5)
      for (let h=2;h<=6 && h*hz<rate*.47;h++) {
        oscillator+=brightness*(h%2 ? 1:blend)*Math.sin(h*p)/h
      }
      y+=alpha*(oscillator-y)
      note[i]=.31*y*gain*envelope*ramp(i,release)
    }
  } else if (family==='Piano') {
    const [tone,body,hammer,release,resonance,,model]=c
    for (let i=0;i<note.length;i++) {
      const t=i/rate, p=omega*i
      const strike=Math.exp(-t*24)*hammer*gain*Math.sin(p*4.018)
      const sound=note[i]*(.65+body*.5)+gain*.16*(strike+tone*Math.sin(2.006*p)*Math.exp(-t*(4+model))+
        resonance*Math.sin(p*(1.001+model*.0005))*Math.exp(-t*2))
      note[i]=sound*ramp(i,release)*Math.min(1,i/(26+model*26))
    }
  } else if (family==='Clean Guitar') {
    const [,tone,body,release,,seconds,mute,chorus]=c
    const period=Math.round(rate/hz)
    let filtered=0
    const damping=Math.exp(-(5/seconds+mute*23)/hz)
    for (let i=0;i<note.length;i++) {
      if (i<period) {
        const p=omega*i
        note[i]=gain*.3*(Math.sin(p)+body*Math.sin(2*p)*.5+tone*Math.sin(3*p)*.35)
      } else {
        const delayed=note[i-period]
        filtered+=(delayed-filtered)*(.35+tone*.55)
        note[i]=damping*(delayed*.6+filtered*.4)
      }
    }
    for (let i=note.length-1;i>=0;i--) {
      const j=i-680-Math.round(72*Math.sin(i*4/rate))
      note[i]=(note[i]+(j>=0?chorus*note[j]:0))*ramp(i,release)*Math.min(1,i/15)
    }
  } else {
    const [kit,tuning,room,tight,punch]=c
    const speed=2**(tuning/12)
    // Resample backwards when the destination is longer than its source.
    for(let i=note.length-1;i>=0;i--) {
      const at=i*speed, from=Math.floor(at)
      const x=note[from]+((note[from+1] ?? 0)-note[from])*(at-from)
      const t=i/rate
      const hit=x*(1+punch*Math.exp(-t*70))*(pitch===42||pitch===46 ? Math.exp(-t*tight*5) : 1)
      note[i]=(kit===2 ? Math.tanh(hit*2)*.7 : hit)*ramp(i,8)
    }
    for(let i=note.length-1;i>=1051;i--) note[i]+=room*note[i-1051]*ramp(i,8)
  }
  return note
}
