import {afterEach,expect,it,vi} from 'vitest'
import {addTake,blank,readFrames} from '../session'
import {render,type Render} from './render'
import {hop,sameJob,outputFits,type Overlap,type StemCheckpoint} from './checkpoint'
import {catalog,type Choice} from './catalog'
import {deviceStems} from './job'
import type {Stereo} from './spectrum'

const bs:Choice={model:'bs-roformer-sw',individual:false,approved:true}
const deformer:Choice={model:'deformer-s',individual:true,approved:true}
const pair=(frames:number,n:number):Stereo=>[new Float32Array(frames).fill(n),new Float32Array(frames).fill(-n)]

it.each([bs,deformer])('restarts $model between windows with the exact overlap and no repeated frames',async choice=>{
  const step=hop(choice),frames=3*step+1,parts=choice.individual?12:6
  const expected:Stereo[][]=[]
  const request:Render={
    frames,choice,progress:vi.fn(),emit:(_,planes)=>{expected.push(planes)},
    read:async(start,count)=>[new Float32Array(count).fill((start/step+1)/10)],
    infer:async ([l])=>Array.from({length:parts},(_,i)=>pair(l.length,l[100]+i*.01)),
  }
  await render(request)
  let overlap:Overlap|undefined
  await expect(render({...request,emit:(start,_,tail)=>{
    overlap={start:start+step,tail:tail!}
    throw Error('Interrupted')
  }})).rejects.toThrow('Interrupted')
  const read=vi.fn(request.read),received:number[]=[]
  await render({...request,read,resume:overlap,emit:(start,planes)=>{
    received.push(start)
    for(const [i,channels] of planes.entries()) for(const [ch,values] of channels.entries()){
      const original=expected[start/step][i][ch]
      expect(values.length).toBe(original.length)
      expect(values.every((v,index)=>v===original[index])).toBe(true)
    }
  }})
  expect(received).toEqual([step,step*2])
  expect(read.mock.calls.map(a=>a[0])).toEqual(received)
  await expect(render({...request,resume:{...overlap!,start:step+1}})).rejects.toThrow(/progress/)
  overlap!.tail[0][0][10]=NaN
  await expect(render({...request,resume:overlap})).rejects.toThrow(/Invalid audio/)
},20000)

afterEach(()=>vi.unstubAllGlobals())

it('keeps one accepted block on storage pressure and resumes all six lanes without duplication',async()=>{
  const step=hop(bs),n=step*2+13
  const doc=addTake(blank(),'music','Private',0,n)
  const source=[new Float32Array(n)]
  const current={doc,media:new Map([['music',source]])}
  const clip=doc.tracks[0].clips[0]
  const file={size:catalog[bs.model].bytes} as File
  const release=vi.fn(),ack=vi.fn()
  const estimate=vi.fn().mockResolvedValueOnce(undefined).mockResolvedValueOnce({quota:100,usage:99}).mockResolvedValue(undefined)
  vi.stubGlobal('navigator',{storage:{estimate}})
  vi.stubGlobal('Worker',class {
    onmessage!:(packet:{data:unknown})=>void
    terminate=release
    postMessage(job:'accepted'|{resume?:Overlap}) {
      if(job==='accepted') {
        ack()
        this.onmessage({data:{done:true}})
      } else if(job.resume) {
        expect(job.resume.start).toBe(step)
        this.onmessage({data:{start:step,parts:Array.from({length:6},(_,i)=>pair(n-step,(i+1)/8))}})
      } else {
        const first=Array.from({length:6},(_,i)=>pair(step,(i+1)/8))
        this.onmessage({data:{start:0,parts:first,tail:first}})
      }
    }
  })
  let previous:StemCheckpoint|undefined
  const run=()=>deviceStems(current,clip,file,bs,new AbortController().signal,vi.fn(),undefined,{
    previous,save:progress=>{previous=progress},
  })
  await expect(run()).rejects.toThrow(/Free device space/)
  expect(ack).not.toHaveBeenCalled()
  expect(release).toHaveBeenCalledOnce()
  expect(previous!.resume.start).toBe(step)
  expect(sameJob(previous!,clip,source,file,bs)).toBe(true)
  expect(sameJob(previous!,{...clip,offset:1},source,file,bs)).toBe(false)
  expect(sameJob(previous!,clip,[source[0].slice()],file,bs)).toBe(false)
  expect(sameJob(previous!,clip,source,{...file},bs)).toBe(false)
  expect(sameJob(previous!,clip,source,file,deformer)).toBe(false)
  expect(sameJob(previous!,clip,source,file,{...bs,outputs:[0]})).toBe(false)
  const result=await run()
  expect(result.parts.map(p=>p.name)).toEqual(['vocals','drums','bass','guitar','piano','other'])
  for(const [i,part] of result.parts.entries()){
    expect(part.audio.frames).toBe(n)
    const [a,b]=await readFrames(part.audio,step-1,2)
    expect([...a]).toEqual([(i+1)/8,(i+1)/8])
    expect([...b]).toEqual([-(i+1)/8,-(i+1)/8])
  }
  expect(ack).toHaveBeenCalledOnce()
  expect(release).toHaveBeenCalledTimes(2)
  expect(doc.tracks).toHaveLength(1)
  expect(current.media.size).toBe(1)
  expect(outputFits({quota:5*1024*1024,usage:0},1024*1024)).toBe(true)
})

it('aborting a pending worker terminates it and keeps the project unchanged',async()=>{
  const doc=addTake(blank(),'music','Short',0,48000)
  const current={doc,media:new Map([['music',[new Float32Array(48000)]]])}
  const ctrl=new AbortController()
  const terminate=vi.fn()
  vi.stubGlobal('navigator',{})
  vi.stubGlobal('Worker',class {
    terminate=terminate
    postMessage(){ctrl.abort()}
  })
  const file={size:catalog[bs.model].bytes} as File
  await expect(deviceStems(current,doc.tracks[0].clips[0],file,bs,ctrl.signal,vi.fn())).rejects.toMatchObject({name:'AbortError'})
  expect(terminate).toHaveBeenCalledOnce()
  expect(doc.tracks).toHaveLength(1)
})

it.each([
  {base:bs,outputs:[0,3],native:[3,4],names:['vocals','guitar']},
  {base:deformer,outputs:[0,5,9],native:[2,5,9],names:['vocals','electric guitar','sitar']},
  {base:{...deformer,model:'deformer-m' as const},outputs:[1,11],native:[0,11],names:['drums','strings']},
])('keeps only requested stereo outputs in native order through progressive recovery',async({base,outputs,native,names})=>{
  const {outputNames}=await import('./catalog')
  const {outputBytes}=await import('./checkpoint')
  const choice={...base,outputs}
  const step=hop(choice),frames=step*2+101
  const lanes=base.individual?12:6
  let parts:Stereo[]=[]
  let resume:Overlap|undefined
  const request:Render={frames,choice,progress:vi.fn(),
    read:async(_,n)=>[new Float32Array(n)],infer:async ([l])=>Array.from({length:lanes},(_,i)=>pair(l.length,(i+1)/16)),
    emit:(_,current,tail)=>{parts=current;if(tail){resume={start:step,tail};throw Error('paused')}}}
  await expect(render(request)).rejects.toThrow(/paused/)
  expect(parts).toHaveLength(names.length)
  expect(resume?.tail).toHaveLength(names.length)
  await render({...request,resume})
  expect(outputNames(choice)).toEqual(names)
  expect(outputBytes(choice,frames)).toBe(frames*names.length*8)
  expect(parts.map(p=>p[0].length)).toEqual(names.map(()=>step+101))
  parts.forEach(([l,r],index)=>{
    expect(l[3000]).toBeCloseTo((native[index]+1)/16,4)
    expect(r[3000]).toBeCloseTo(-(native[index]+1)/16,4)
  })
  for(const invalid of [[],[1,1],[2,0],[-1],[.5],[lanes]]) expect(()=>outputNames({...choice,outputs:invalid})).toThrow()
})

function windowFixture(base:Choice){
  const choice={...base,outputs:[0]}
  const step=hop(choice),frames=2*step+5
  const doc=addTake(blank(),'a','Test',0,frames)
  const current={doc,media:new Map([['a',[new Float32Array(frames)]]])}
  const clip=doc.tracks[0].clips[0]
  const file={size:catalog[choice.model].bytes} as File
  return {current,clip,file,choice,step,frames}
}

it.each([bs,deformer])('measures one $model window and keeps the exact overlap before requesting the next',async base=>{
  const {current,clip,file,choice,step,frames}=windowFixture(base)
  const signal=new AbortController().signal
  const release=vi.fn(),ack=vi.fn()
  vi.stubGlobal('navigator',{})
  vi.stubGlobal('Worker',class {
    terminate=release
    onmessage!:(e:{data:unknown})=>void
    postMessage(msg:'accepted'|{resume?:Overlap}){
      if(msg==='accepted'){ack();this.onmessage({data:{done:true}})}
      else if(msg.resume){
        expect(msg.resume.start).toBe(step)
        expect(msg.resume.tail[0][1][0]).toBe(-.25)
        this.onmessage({data:{start:step,parts:[pair(frames-step,.375)]}})
      }else this.onmessage({data:{start:0,parts:[pair(step,.125)],tail:[pair(step,.25)]}})
    }
  })
  await expect(deviceStems(current,clip,file,{...choice,approved:false},signal,vi.fn(),undefined,{oneWindow:true})).rejects.toThrow(/terms/)
  const saved=await deviceStems(current,clip,file,choice,signal,vi.fn(),undefined,{oneWindow:true})
  expect(saved.secondsPerWindow).toBeGreaterThan(0)
  expect(saved.sink[0][1][0].size).toBe(step*4)
  expect(ack).not.toHaveBeenCalled()
  expect(release).toHaveBeenCalledOnce()
  const result=await deviceStems(current,clip,file,choice,signal,vi.fn(),undefined,{previous:saved,save:vi.fn()})
  const [left,right]=await readFrames(result.parts[0].audio,step-1,2)
  expect(Array.from(left)).toEqual([.125,.375])
  expect(Array.from(right)).toEqual([-.125,-.375])
  expect(ack).toHaveBeenCalledOnce()
  expect(release).toHaveBeenCalledTimes(2)
  expect(current.doc.tracks).toHaveLength(1)
})

it('stops on zero quota, a hung estimate or cancellation before allocating a worker',async()=>{
  const {current,clip,file,choice}=windowFixture(bs)
  const ctrl=new AbortController(),allocated=vi.fn()
  const estimate=vi.fn().mockResolvedValueOnce({quota:0}).mockImplementation(()=>new Promise(()=>{}))
  vi.stubGlobal('navigator',{storage:{estimate}})
  vi.stubGlobal('Worker',allocated)
  const run=()=>deviceStems(current,clip,file,choice,ctrl.signal,vi.fn())
  await expect(run()).rejects.toThrow(/Free device space/)
  vi.useFakeTimers()
  try{
    const timed=expect(run()).rejects.toThrow(/check storage/)
    await vi.advanceTimersByTimeAsync(8001)
    await timed
    const cancel=expect(run()).rejects.toMatchObject({name:'AbortError'})
    ctrl.abort()
    await cancel
    expect(vi.getTimerCount()).toBe(0)
  }finally{vi.useRealTimers()}
  expect(allocated).not.toHaveBeenCalled()
  expect(outputFits({quota:0,usage:0},10)).toBe(false)
  expect(outputFits({quota:Infinity,usage:0},10)).toBe(false)
})

it.each(['pagehide','visibilitychange'])('retires the worker and ignores late results after %s',async event=>{
  const {current,clip,file,choice,step}=windowFixture(bs)
  const tab=Object.assign(new EventTarget(),{hidden:false})
  const release=vi.fn(),save=vi.fn(),progress=vi.fn()
  vi.stubGlobal('navigator',{})
  vi.stubGlobal('document',tab)
  vi.stubGlobal('window',tab)
  vi.stubGlobal('Worker',class {
    onmessage!:(e:{data:unknown})=>void
    terminate=release
    postMessage(){
      tab.hidden=event==='visibilitychange'
      tab.dispatchEvent(new Event(event))
      this.onmessage({data:{start:0,parts:[pair(step,.125)],tail:[pair(step,.25)]}})
    }
  })
  await expect(deviceStems(current,clip,file,choice,new AbortController().signal,progress,undefined,{save})).rejects.toThrow(/foreground/)
  expect(release).toHaveBeenCalledOnce()
  expect(save).not.toHaveBeenCalled()
  expect(progress).not.toHaveBeenCalled()
})

it.each([bs,deformer,{...deformer,model:'deformer-m' as const}])('advances $model one window at a time without losing the last safe checkpoint',async base=>{
  const choice={...base,outputs:[0]},step=hop(choice),frames=3*step+1
  const doc=addTake(blank(),'a','Test',0,frames)
  const current={doc,media:new Map([['a',[new Float32Array(frames)]]])}
  const clip=doc.tracks[0].clips[0],file={size:catalog[choice.model].bytes} as File
  const signal=new AbortController().signal
  const release=vi.fn()
  let quota=4*1024*1024+2*step*8
  vi.stubGlobal('navigator',{storage:{estimate:async()=>({quota})}})
  vi.stubGlobal('Worker',class {
    terminate=release
    onmessage!:(e:{data:unknown})=>void
    postMessage(msg:'accepted'|{resume?:Overlap}){
      if(msg==='accepted')throw Error('Advanced beyond the requested window')
      const start=msg.resume?.start??0
      this.onmessage({data:{start,parts:[pair(step,start ? .25 : .125)],tail:[pair(step,.5)]}})
    }
  })
  const stepOnce=(previous?:StemCheckpoint)=>deviceStems(current,clip,file,choice,signal,vi.fn(),undefined,{oneWindow:true,previous})
  const first=await stepOnce()
  const exact={...clip,length:3*step}
  const cropped={...current,doc:{...doc,tracks:[{...doc.tracks[0],clips:[exact]}]}}
  await expect(deviceStems(cropped,exact,file,choice,signal,vi.fn(),undefined,
    {oneWindow:true,previous:{...first,clip:exact}})).rejects.toThrow(/one window remains/)
  await expect(stepOnce(first)).rejects.toThrow(/Free device space/)
  expect(release).toHaveBeenCalledOnce()
  quota+=step*8
  const second=await stepOnce(first)
  expect(first.sink[0][0]).toHaveLength(1)
  expect(second.resume.start).toBe(2*step)
  expect(second.sink[0][0]).toHaveLength(2)
  expect(second.sink[0][0][0]).toBe(first.sink[0][0][0])
  await expect(stepOnce(second)).rejects.toThrow(/one window remains/)
  expect(release).toHaveBeenCalledTimes(2)
  expect(doc.tracks).toHaveLength(1)
})

it.each([bs,deformer])('pauses $model at an accepted overlap, including while checking quota',async model=>{
  const choice={...model,outputs:[0]},step=hop(choice),frames=step*3+4
  const doc=addTake(blank(),'audio','Clip',0,frames)
  const current={doc,media:new Map([['audio',[new Float32Array(frames)]]])}
  const file={size:catalog[choice.model].bytes} as File
  const saved:StemCheckpoint[]=[]
  const released=vi.fn(),accepted=vi.fn()
  const pause=new AbortController(),signal=new AbortController().signal
  const estimate=vi.fn().mockResolvedValue({}).mockImplementationOnce(async()=>({})).mockImplementationOnce(()=>{
    pause.abort()
    return Promise.resolve({})
  })
  vi.stubGlobal('navigator',{storage:{estimate}})
  vi.stubGlobal('Worker',class {
    terminate=released
    onmessage!:(e:{data:unknown})=>void
    postMessage(msg:'accepted'|{resume?:Overlap}){
      if(msg==='accepted'){accepted();this.onmessage({data:{done:true}});return}
      const start=msg.resume?.start??0
      const last=frames-start<=step*2
      this.onmessage({data:{start,parts:[pair(last?frames-start:step,.25)],tail:last?undefined:[pair(step,.5)]}})
    }
  })
  const run=(previous?:StemCheckpoint)=>deviceStems(current,doc.tracks[0].clips[0],file,choice,signal,vi.fn(),undefined,
    {previous,pause:pause.signal,save:checkpoint=>saved.push(checkpoint)})
  const first=await run()
  if(!('resume' in first))throw Error('Expected a complete first window')
  expect(saved).toEqual([first])
  expect(first.resume.start).toBe(step)
  const second=await run(first)
  if(!('resume' in second))throw Error('Expected a complete second window')
  expect(second.resume.start).toBe(step*2)
  expect(second.sink[0][0]).toHaveLength(2)
  expect(first.sink[0][0]).toHaveLength(1)
  expect(released).toHaveBeenCalledTimes(2)
  expect(accepted).not.toHaveBeenCalled()
  const final=await run(second)
  if(!('parts' in final))throw Error('Final output should open review')
  expect(final.parts[0].audio.planes[0].size).toBe(frames*4)
  expect(accepted).toHaveBeenCalledOnce()
  expect(released).toHaveBeenCalledTimes(3)
  expect(doc.tracks).toHaveLength(1)
})

it.each([bs,deformer])('rejects suspended storage admission before allocating $model',async model=>{
  const {current,clip,file,choice}=windowFixture(model)
  const allocated=vi.fn(function(){throw Error('Stale allocation')})
  vi.useFakeTimers()
  vi.stubGlobal('Worker',allocated)
  vi.stubGlobal('navigator',{storage:{estimate:async()=>{
    vi.setSystemTime(Date.now()+9000)
    return {usage:0,quota:1024**3}
  }}})
  try {
    await expect(deviceStems(current,clip,file,choice,new AbortController().signal,vi.fn())).rejects.toThrow(/check storage/)
    expect(allocated).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
  } finally {vi.useRealTimers()}
})
