import {initialChain,type Branch} from './chain'
import {devices,limits} from './devices'
import {rackBounds,readPreset,type Preset} from './preset'
import {rackDefaults} from './rack'

const fields=Object.keys(rackDefaults) as (keyof typeof rackDefaults)[]
const controls:Record<keyof typeof rackDefaults,string>={
  bass:'100 Hz',mid:'1.2 kHz',treble:'7.5 kHz',threshold:'Threshold',ratio:'Ratio',
  delay:'Delay send',time:'Time',feedback:'Feedback',room:'Reverb mix',decay:'Decay',output:'Rack output',
}
const switches=new Set(['mode','type','detector','shape','voices'])
const ends=(path?:Branch)=>path&&[path.first,path.last]

// A macro may move continuous controls, never swap assets, change modes,
// reconnect paths or re-enable bypassed processors.
function layout(preset:Preset){
  const {rack,amp,cabinet}=readPreset(preset)
  const chain=preset.chain??initialChain(rack)
  return JSON.stringify([amp?.hash,cabinet?.hash,chain.order,[...chain.bypassed].sort(),
    ends(chain.branch),ends(chain.nested),devices.map(k=>{
      const device:Record<string,number>|undefined=rack[k]
      return device&&Array.from(switches,key=>device[key])
    })])
}

export interface Target {
  id:string; name:string; from:number; to:number
  min:number; max:number; step:number; curve:number
}
export type Curves=Readonly<Record<string,number>>
export interface Macro {
  changed:readonly string[]
  targets:readonly Target[]
  curves:Curves
  at(amount:number):Preset
  assign(id:string,from:number,to:number,curve:number):Macro
  hold(id:string,amount:number):Macro
}

function interpolate(lo:number,hi:number,step:number,curve:number,amount:number){
  if(!Number.isInteger(amount)||amount<0||amount>100)throw Error('Choose a macro position from 0 to 100.')
  if(lo===hi||amount===0)return lo
  if(amount===100)return hi
  const fraction=curve===1?amount/100:(amount/100)**curve
  // Preserve the original linear rounding order for existing pairs.
  const delta=curve===1?(hi-lo)*amount/100:(hi-lo)*fraction
  const value=Math.round((lo+delta)/step)*step
  return Math.max(Math.min(lo,hi),Math.min(Math.max(lo,hi),Number(value.toFixed(2))))
}
function checkCurve(curve:number){
  if(!Number.isFinite(curve)||curve<.25||curve>4)throw Error('Choose a curve from 0.25 to 4.')
}

export function rackMacro(a:Preset,b:Preset,current?:Preset,shape:Curves={}):Macro{
  const graph=layout(a)
  if(current&&layout(current)!==graph)
    throw Error('Match the saved inserts, bypasses, modes, parallel paths and NAM or cabinet files before recalling this pair.')
  if(graph!==layout(b))
    throw Error('Keep the same inserts, bypasses, modes, parallel paths and NAM files for both positions.')
  if(!shape||typeof shape!=='object'||Array.isArray(shape)||Object.keys(shape).length>64)
    throw Error('Invalid macro curves.')
  const changed:string[]=[],targets:Target[]=[]
  const curves=Object.freeze({...shape})
  const start=structuredClone(a),finish=structuredClone(b)
  // The only writable controls are the knobs visited here. Never resolve
  // arbitrary property paths from storage or from a UI selection.
  function position(amount:number,collect=false,override?:{id:string;value:number}):Preset{
    const result=structuredClone(start)
    function link(id:string,name:string,lo:number,hi:number,min:number,max:number,step=1){
      if(id===override?.id)return override.value
      const curve=Object.hasOwn(curves,id)?curves[id]:1
      if(collect){
        checkCurve(curve)
        if(lo!==hi)changed.push(name)
        targets.push({id,name,from:lo,to:hi,min,max,step,curve})
      }
      return interpolate(lo,hi,step,curve,amount)
    }
    for(const key of fields)
      result.rack[key]=link('rack.'+key,controls[key],start.rack[key],finish.rack[key],...rackBounds[key],key==='decay'?.1:key==='time'?5:1)
    for(const k of devices){
      const device:Record<string,number>|undefined=result.rack[k]
      if(!device)continue
      const target:Record<string,number>=finish.rack[k]!
      for(const [field,[min,max,step]] of Object.entries(limits[k])){
        if(!switches.has(field))device[field]=link(k+'.'+field,k[0].toUpperCase()+k.slice(1)+' '+field.replace(/[A-Z]/g,c=>' '+c.toLowerCase()),device[field],target[field],min,max,step)
      }
    }
    for(const key of ['branch','nested'] as const){
      const path=result.chain?.[key]
      if(path)path.wet=link(key+'.wet',key+' mix',path.wet,finish.chain![key]!.wet,0,100)
    }
    if(result.amp){
      result.amp.drive=link('amp.drive','Input drive',result.amp.drive,finish.amp!.drive,-24,24)
      result.amp.trim=link('amp.trim','Output trim',result.amp.trim,finish.amp!.trim,-36,12)
    }
    if(result.cabinet)result.cabinet.mix=link('cabinet.mix','Cabinet mix',result.cabinet.mix,finish.cabinet!.mix,0,100)
    const blend=link('blend','Rack blend',start.blend??100,finish.blend??100,0,100)
    if(blend===100)delete result.blend
    else result.blend=blend
    return readPreset(result)
  }
  position(50,true)
  if(!changed.length)throw Error('Adjust at least one rack control before capturing B.')
  for(const id of Object.keys(curves)){
    if(!targets.some(t=>t.id===id&&t.from!==t.to&&t.curve!==1))throw Error('Invalid macro curve target.')
  }
  function target(id:string){
    const item=targets.find(t=>t.id===id)
    if(!item)throw Error('Choose a continuous control in this rack.')
    return item
  }
  function assign(id:string,from:number,to:number,curve:number){
    const item=target(id)
    checkCurve(curve)
    for(const value of [from,to]){
      const ticks=(value-item.min)/item.step
      // Previously captured fractional values must remain usable, including
      // when reversing them. Newly entered values follow the device step.
      if(!Number.isFinite(value)||value<item.min||value>item.max||
        (value!==item.from&&value!==item.to&&Math.abs(Math.round(ticks)-ticks)>1e-6))
        throw Error('Choose values from '+item.min+' to '+item.max+' in steps of '+item.step+'.')
    }
    if(from===to&&item.from!==item.to&&changed.length===1)throw Error('Keep one linked control or clear the macro.')
    const next={...curves}
    if(from===to||curve===1)delete next[id]
    else next[id]=curve
    return rackMacro(position(0,false,{id,value:from}),position(100,false,{id,value:to}),undefined,next)
  }
  function hold(id:string,amount:number){
    const t=target(id)
    const value=interpolate(t.from,t.to,t.step,t.curve,amount)
    return assign(id,value,value,1)
  }
  return {changed,targets,curves,at:amount=>position(amount),assign,hold}
}
