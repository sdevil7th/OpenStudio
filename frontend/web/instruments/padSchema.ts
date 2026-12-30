// Shared through the desktop archive reader. Keep this schema independent of browser storage and rendering.
export interface KeyRange {root:number;low:number;high:number;soft:number;hard:number}
export interface Pad {id:string;shift:number;gain:number;loop:boolean;keys?:KeyRange;cycle?:{from:number;to:number}}
export type PadBank=(Pad|null)[]
export const emptyBank=():PadBank=>Array(16).fill(null)
export function checkBank(value:unknown):asserts value is PadBank{
  if(!Array.isArray(value)||value.length!==16) throw Error('Invalid sample bank.')
  const zones:KeyRange[]=[]
  for(const p of value){
    if(p===null) continue
    if(!p||typeof p!=='object'||Array.isArray(p)||Object.keys(p).length!==4+Number(p.keys!==undefined)+Number(p.cycle!==undefined)||
       typeof p.id!=='string'||!p.id||p.id.length>128||!Number.isInteger(p.shift)||Math.abs(p.shift)>12||
       !Number.isFinite(p.gain)||p.gain<0||p.gain>1||typeof p.loop!=='boolean') throw Error('Invalid sample pad.')
    if(p.cycle!==undefined){
      const r=p.cycle
      if(!r||typeof r!=='object'||Array.isArray(r)||Object.keys(r).length!==2||
         !Number.isInteger(r.from)||!Number.isInteger(r.to)||r.from<0||r.to>30*48000||r.to-r.from<48)
        throw Error('Loop markers must be at least 1 ms apart within a 30-second sample.')
    }
    if (p.keys!==undefined) {
      const z=p.keys as KeyRange
      if (!z || typeof z!=='object' || Array.isArray(z) || Object.keys(z).length!==5 ||
          ![z.low,z.high,z.root,z.soft,z.hard].every(n=>Number.isInteger(n) && n>=0 && n<=127) ||
          z.low>z.root || z.root>z.high || z.soft<1 || z.soft>z.hard || z.root-z.low>12 || z.high-z.root>12)
        throw Error('Keep the root in the key range, within one octave of each edge. Velocity runs from 1 to 127.')
      if (zones.some(o=>z.low<=o.high && z.high>=o.low && z.soft<=o.hard && z.hard>=o.soft))
        throw Error('This key and velocity range overlaps another pad. Separate the notes or velocities.')
      zones.push(z)
    }
  }
}
