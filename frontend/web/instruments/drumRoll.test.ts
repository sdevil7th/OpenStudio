import {readFileSync} from 'node:fs'
import {describe,expect,it} from 'vitest'
import {performed,tripletHits} from './drumTiming'
import {emptyPattern,validatePattern,type Note,type Pattern} from './pattern'
import {pack,unpack} from './recipe'
import {VoiceBank} from './render'
import {MidiTake,TakeFull} from './take'
import {transform} from './transform'

const snare:Note={pitch:38,step:1,length:1,velocity:36,delay:8,roll:[{tick:24,velocity:55},{tick:92,velocity:124}]}
const roll:Pattern={...emptyPattern(),starter:'Acoustic kit',voice:'drums',notes:[snare]}

describe('drum flams and rolls',()=>{
  it('records a loose grace and full strike in one cell then preserves the next hit and the packed recipe',()=>{
    const take=new MidiTake(roll)
    take.quantize=false
    for (const [tick,v] of [[0,77],[128,36],[144,55],[212,124],[240,91]]) {
      take.receive(Uint8Array.of(153,38,v),tick*125/120)
    }
    const p=take.finish(600)
    expect(take.count).toBe(5)
    expect(p.notes).toHaveLength(3)
    expect(p.notes[1]).toEqual(snare)
    expect(unpack(pack(p))).toEqual(p)
    expect(performed(p).map(n=>[Math.round(n.step*120),n.velocity])).toEqual([[0,77],[128,36],[144,55],[212,124],[240,91]])
  })
  it('rounds absolute loose strike ticks once even across a half-tick boundary',()=>{
    const take=new MidiTake(roll)
    take.align(0)
    take.quantize=false
    for(const tick of [10.4,10.7])take.receive(Uint8Array.of(153,38,86),tick*125/120)
    expect(performed(take.finish(500)).map(n=>Math.round(n.step*120))).toEqual([10,11])
  })
  it('keeps the spacing of snapped doubles straddling the rounding boundary and combines only simultaneous strikes',()=>{
    const take=new MidiTake(roll)
    for(const [ms,v] of [[0,52],[0,68],[46,105],[83,117],[132,89]])take.receive(Uint8Array.of(153,38,v),ms)
    expect(take.joined).toBe(1)
    const p=take.finish(300)
    expect(performed(p).map(n=>[Math.round(n.step*120),n.velocity])).toEqual([[0,68],[44,105],[80,117],[120,89]])
  })
  it('retains up to eight independent strokes without exceeding the total strike limit',()=>{
    const take=new MidiTake(roll)
    for(let i=0;i<8;i++)take.receive(Uint8Array.of(153,36,80+i),i*10)
    expect(()=>take.receive(Uint8Array.of(153,36,90),88)).toThrow(TakeFull)
    const saved=take.finish(300)
    expect(performed(saved)).toHaveLength(8)
    const notes=Array.from({length:16},(_,step)=>({...saved.notes[0],step}))
    expect(performed(validatePattern({...roll,notes}))).toHaveLength(128)
    expect(()=>validatePattern({...roll,notes:[...notes,{pitch:38,step:0,length:1,velocity:100}]})).toThrow(/128 hits/)
  })
  it('resolves chance once, applies swing and shortens each gate before the next attack',()=>{
    const make=(chance:number,gate=100)=>validatePattern({...roll,rhythm:{swing:90,seed:17},
      notes:[{...snare,hit:{chance,gate}}]})
    expect(performed(make(0))).toHaveLength(0)
    const hits=performed(make(100)),half=performed(make(100,50))
    expect(hits).toHaveLength(3)
    expect(hits[0].step).toBeGreaterThan(1+8/120)
    for(const [i,hit] of hits.entries()){
      expect(hit.roll).toBeUndefined()
      expect(hit.delay).toBeUndefined()
      expect(hit.step+hit.length).toBeCloseTo(hits[i+1]?.step??2)
      expect(half[i].length).toBeCloseTo(hit.length/2)
    }
    expect(()=>tripletHits(roll,new Set([snare]))).toThrow(/roll/)
  })
  it('retains distinct MIDI ticks for dense rolls at the end of a swung step',()=>{
    const p=validatePattern({...roll,rhythm:{swing:100,seed:1},notes:[{...snare,delay:112,
      roll:Array.from({length:7},(_,i)=>({tick:113+i,velocity:100}))}]})
    expect(performed(p).map(n=>Math.round(n.step*120))).toEqual([232,233,234,235,236,237,238,239])
  })
  it('applies relative velocity change to the whole roll and keeps source velocities intact',()=>{
    const result=transform(roll,{first:1,last:1,steps:1,semitones:0,velocity:12,copy:true})
    expect(performed(result.next).map(n=>n.velocity)).toEqual([36,55,124,48,67,127])
    expect(snare.roll?.[0].velocity).toBe(55)
    const clipped={...roll,notes:[{...snare,velocity:127}]}
    const louder=transform(clipped,{first:1,last:1,steps:0,semitones:0,velocity:10,copy:false})
    expect(performed(louder.next).map(n=>n.velocity)).toEqual([127,65,127])
  })
  it('rejects duplicate, backwards, out of cell and invalid packed hits, including non-drum rolls',()=>{
    const p=pack(roll)
    for(const r of [[],[{tick:8,velocity:50}],[{tick:119,velocity:1},{tick:118,velocity:2}],
        [{tick:34,velocity:0}],[{tick:120,velocity:50}],[{tick:44,velocity:128}]]){
      expect(()=>validatePattern({...roll,notes:[{...snare,roll:r}]})).toThrow()
    }
    expect(()=>validatePattern({...emptyPattern(),notes:[snare]})).toThrow()
    for(const raw of ['',String.fromCharCode(0,9),String.fromCharCode(1,12,30),String.fromCharCode(0,44,80,0,44,105)])
      expect(()=>unpack({...p,rolls:btoa(raw)})).toThrow()
  })
  it('prints real follow-up strikes after the identical lead in each drum instrument',()=>{
    const bank=new VoiceBank(new WebAssembly.Module(readFileSync(new URL('./voices.wasm',import.meta.url))))
    for(const starter of ['Acoustic kit','Studio kit','Electronic kit',undefined]){
      const {roll:_,...lead}=snare
      const p=validatePattern({...roll,...(starter?{starter}:{starter:'Studio kit'})})
      if(!starter)delete p.starter
      const a=bank.renderPattern(p), b=bank.renderPattern({...p,notes:[lead]})
      const from=Math.floor((1+24/120)*6000)
      // The classic kits fade a hit into its next strike. Only the Studio
      // bank lets its whole tail overlap without anticipatory damping.
      const until=starter==='Acoustic kit'?from:from-640
      const first=a.findIndex(sample=>sample!==0)
      expect(first,starter).toBe(b.findIndex(sample=>sample!==0))
      expect(first).toBeGreaterThanOrEqual(6400)
      expect(a.subarray(0,until).some(x=>x!==0)).toBe(true)
      if(starter==='Acoustic kit')expect(a.subarray(0,from)).toEqual(b.subarray(0,from))
      expect(a.subarray(from).some((sample,i)=>Math.abs(sample-b[i+from])>.001)).toBe(true)
      expect(a.every(Number.isFinite)).toBe(true)
    }
  })
})
