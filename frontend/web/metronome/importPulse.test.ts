import {expect,it,vi} from 'vitest'
import {addTake,blank, RATE} from '../session'
import {archiveAsync,unpack} from '../archive'
import {decideTempo,type PulseEvidence} from '../../src/utils/importTempo'
import {firstImportEligible,importPulse,sameImportPulseInputs} from './importPulse'
import {measurePulse} from './pulse'

const strong:PulseEvidence={name:'Beat',id:'a',bpm:105.5,strength:.81,sections:[105.5,105.4,105.6],varied:false,rival:.45}
it('keeps intentional default BPM distinct from untouched and old sessions',()=>{
  const doc=blank(true)
  expect(firstImportEligible(doc)).toBe(true)
  expect(firstImportEligible({...doc,tempo:120})).toBe(true)
  expect(firstImportEligible(blank())).toBe(false)
  expect(firstImportEligible({...doc,tempo:120,tempoIntent:'manual'})).toBe(false)
  expect(firstImportEligible(addTake(doc,'a','beat',0,1))).toBe(false)
})
it('does not mistake repeated stems for independent confidence',()=>{
  expect(decideTempo([strong])?.safe).toBe(true)
  for(const changes of [{rival:.75},{rival:undefined},{varied:true},{strength:.5},{sections:[52.7,105.5,105.6]}]){
    const weak={...strong,...changes}
    expect(decideTempo([weak,weak,weak])?.safe).toBe(false)
  }
  expect(decideTempo([strong,{...strong,bpm:211}])?.safe).toBe(false)
  expect(decideTempo([strong])?.options).toContain(105.5)
})
it('retains default intent on a portable return',async()=>{
  for(const tempoIntent of ['manual','detected','keep'] as const){
    const doc={...addTake(blank(true),'a','test',0,1000),tempo:120,tempoIntent}
    const returned=await unpack(await archiveAsync(doc,new Map([['a',[new Float32Array(1000)]]])))
    expect(returned.doc.tempoIntent).toBe(tempoIntent)
  }
})
it.each([180,192,200,220])('does not adopt the ambiguous %i BPM pulse',async bpm=>{
  const audio=new Float32Array(24*RATE)
  for(let i=0;i*60/bpm<24;i++) {
    const start=Math.round((.16+i*60/bpm)*RATE)
    for(let j=0;j<750&&start+j<audio.length;j++)audio[start+j]=.5*Math.exp(-j/120)
  }
  const result=await measurePulse([audio],0,audio.length)
  const review=decideTempo([{...result,id:'a',name:'Fast',sections:result.sections.map(s=>s.bpm)}])
  expect(review?.safe).toBe(false)
  expect(review?.options.some(n=>Math.abs(n-bpm)<.3)).toBe(true)
})

it('distinguishes a corrupt analysis window from a clip without a pulse',async()=>{
  const read=async(_start:number,count:number)=>{
    const channel=new Float32Array(count).fill(.1)
    // All the short energy probes succeeded, but a subsequent window is bad.
    if(count>2*RATE)channel[1200]=NaN
    return [channel]
  }
  await expect(measurePulse(undefined,0,24*RATE,undefined,read)).rejects.toThrow('Invalid audio samples')
})

it('retains only the same untouched tempo evidence through mixer updates',()=>{
  const doc=addTake(blank(true),'a','beat',0,3*RATE)
  const media=new Map([['a',[new Float32Array(3*RATE)]]])
  const original={doc,media}
  const mixed={doc:{...doc,tracks:[{...doc.tracks[0],volume:.75}]},media:new Map(media)}
  expect(sameImportPulseInputs(original,mixed)).toBe(true)
  expect(sameImportPulseInputs(original,{...mixed,media:new Map([['a',[new Float32Array(3*RATE)]]])})).toBe(false)
  for(const docChange of [{tempo:121},{tempoIntent:'manual' as const},{id:'another'},
    {tracks:[{...doc.tracks[0],clips:doc.tracks[0].clips.map(c=>({...c,offset:1}))}]}]){
    expect(sameImportPulseInputs(original,{...mixed,doc:{...mixed.doc,...docChange}})).toBe(false)
  }
})

it('keeps the tap fallback without starting a worker for a batch of short clips',()=>{
  const doc=addTake(addTake(blank(true),'a','A',0,2*RATE),'b','B',0,3*RATE-1)
  const worker=vi.fn(function(){return {terminate:vi.fn()}})
  const finish=vi.fn(),progress=vi.fn()
  vi.stubGlobal('Worker',worker)
  try{
    const cancel=importPulse(doc,new Map(),progress,finish)
    cancel()
    expect(worker).not.toHaveBeenCalled()
    expect(progress).not.toHaveBeenCalled()
    expect(finish).toHaveBeenCalledExactlyOnceWith([],false,0,0)
  }finally{vi.unstubAllGlobals()}
})
