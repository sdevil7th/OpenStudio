import { expect,it,vi } from 'vitest'
import { addTake,blank,diskCopy,RATE,TRACK_LIMIT } from '../session'
import { emptyBank } from './padBank'
import { prepareCapture } from './sceneCapture'
import { insertSequence,planSequence,sceneSteps,sequenceSummary } from './sceneSequence'

async function capture(){
  const doc=addTake(blank(),'sample','Sample',0,12000)
  doc.tempo=120
  doc.meterMarkers=[{id:'pickup',frame:12000,numerator:3,denominator:4,accents:[true,false,false]}]
  doc.tempoMarkers=[{id:'slow',frame:36000,tempo:60}]
  const bank=emptyBank()
  for(const index of [0,8,12]) bank[index]={
    id:doc.tracks[0].clips[0].id,shift:0,gain:1,loop:true,cycle:{from:2400,to:12000},
  }
  const state={doc,media:new Map([['sample',[new Float32Array(12000).fill(.1)]]])}
  const starts:number[]=[],stops:number[]=[],disconnected:boolean[]=[]
  const clock={
    currentTime:0,destination:{},
    createBuffer:(_:number,n:number)=>({duration:n/RATE,getChannelData:()=>new Float32Array(n)}),
    createGain:()=>({
      gain:{setValueAtTime(){},linearRampToValueAtTime(){}},
      connect:(out:unknown)=>out,disconnect:()=>disconnected.push(true),
    }),
    createBufferSource:()=>{
      const index=starts.length
      return {connect:(out:unknown)=>out,loopStart:0,loopEnd:0,
        start(time:number){
          expect(this.loopStart).toBe(.05)
          expect(this.loopEnd).toBe(.25)
          starts.push(time)
        },
        stop(time:number){stops[index]=time},
      }
    },
  }
  const ctl=new AbortController()
  const run=await prepareCapture(clock as unknown as AudioContext,state,bank,1,true,ctl.signal)
  return {clock,ctl,state,run,bank,starts,stops,disconnected}
}

it('schedules a sparse reverse run once, keeps only heard bars and aligns inserted starts after tempo and meter changes',async()=>{
  const {clock,ctl,state,run,bank,starts,stops,disconnected}=await capture()
  const plan={action:'previous' as const,count:4}
  expect(run.launch(1,plan)).toBe(true)
  expect(run.launch(4,plan)).toBe(false)
  expect(run.cursor()).toMatchObject({bar:-1,queued:1,waiting:4})
  expect(run.recorded()).toEqual([])
  expect(starts).toEqual([.04,2.54,5.54,8.54])
  expect(stops[0]).toBeCloseTo(2.56)
  expect(stops[1]).toBeCloseTo(5.56)
  clock.currentTime=2.55
  expect(run.cursor()).toMatchObject({bar:1,active:4,queued:3,waiting:2})
  expect(run.recorded()).toEqual([{scene:1,bars:1},{scene:4,bars:1}])
  clock.currentTime=8.55
  expect(run.cursor()).toMatchObject({bar:3,active:1,waiting:0,next:4})
  expect(run.launch(0,plan)).toBe(true)
  clock.currentTime=11.56
  expect(run.cursor().active).toBe(0)
  expect(run.launch(3,{action:'next',count:2})).toBe(true)
  clock.currentTime=17.56
  const heard=run.recorded()
  expect(heard.map(s=>s.scene)).toEqual([1,4,3,1,0,3,4])
  const inserted=await insertSequence(state,bank,1,heard,ctl.signal,true)
  for(const step of sceneSteps(state.doc,1,heard)){
    const attacks=inserted.doc.tracks.slice(1).flatMap(t=>t.clips.filter(c=>c.start===step.from && !c.offset))
    expect(attacks.length).toBe(step.scene===0?0:1)
  }
  ctl.abort()
  expect(disconnected).toEqual([true])
  expect(()=>run.launch(1)).toThrow()
  expect(starts.length).toBe(6)
})

it('rejects a run that does not fit instead of silently truncating or rescheduling it',async()=>{
  const {clock,run,starts}=await capture()
  expect(run.launch(0)).toBe(false)
  expect(run.launch(2)).toBe(false)
  expect(run.launch(1,{action:'repeat',count:15})).toBe(true)
  clock.currentTime=starts.at(-1)!+.1
  expect(run.launch(3,{action:'next',count:2})).toBe(false)
  expect(starts).toHaveLength(15)
  expect(run.launch(4)).toBe(true)
  expect(starts).toHaveLength(16)
  clock.currentTime=100
  expect(run.cursor()).toMatchObject({bar:15,done:true,next:-1,active:4})
  expect(run.recorded().length).toBe(16)
})

it('quotes the played bars only, reusing launch envelopes and shifted loop offsets through a meter change and ZIP',async()=>{
  const {archiveAsync,unpack}=await import('../archive')
  const {state,run,bank,clock,ctl}=await capture()
  run.launch(1,{action:'next',count:4})
  clock.currentTime=2.6
  const heard=run.cursor().played
  expect(heard).toEqual([{scene:1,bars:1},{scene:3,bars:1}])
  ctl.abort()
  const edited=bank.map(p=>p&&{...p,shift:3})
  const {rows,steps,clips,bytes}=planSequence(state,edited,1,heard,true)
  expect(steps.map(s=>s.from)).toEqual([12000,132000])
  expect(rows).toHaveLength(2)
  const length=Math.round(12000/2**.25),offset=Math.round(2400/2**.25)
  expect(bytes).toBe(2*length*4)
  const next=await insertSequence(state,edited,1,heard,new AbortController().signal,true)
  const {doc}=await unpack(await archiveAsync(next.doc,next.media))
  expect(doc.tracks.flatMap(t=>t.clips)).toHaveLength(1+clips)
  expect(doc.tracks[1].clips[1]).toMatchObject({start:12000+length,offset,length:length-offset})
  expect(doc.tracks[1].clips.at(-1)?.level).toMatchObject({fadeOut:960,span:120960})
  expect(doc.tracks[2].clips[0]).toMatchObject({start:132000,offset:0,level:{fadeIn:960}})
  expect(doc.pads).toEqual(edited)
  expect(state.doc.tracks).toHaveLength(1)
})

it('checks repeat, track and combined sample limits before reading PCM, including a later unplayable launch',async()=>{
  const signal=new AbortController().signal
  const src=diskCopy([new Float32Array(25*RATE)])
  const read=vi.spyOn(src.planes[0],'slice')
  const state={doc:addTake(blank(),'original','Source',0,48000),media:new Map([['original',src]])}
  const bank=emptyBank()
  const id=state.doc.tracks[0].clips[0].id
  bank[0]={id,shift:0,gain:1,loop:true}
  bank[4]={id,shift:0,gain:1,loop:true,cycle:{from:0,to:48}}
  const two=[{scene:1,bars:1},{scene:2,bars:1}]
  await expect(insertSequence(state,bank,0,two,signal)).rejects.toThrow(/512/)
  expect(sequenceSummary(state,bank,0,two,false).error).toContain('512')
  expect(sequenceSummary(state,bank,0,two.slice(0,1),false).text).toBe('1 new track · 2 clips')
  bank[4]={...bank[0]}
  const empty=Array.from({length:TRACK_LIMIT-2},(_,i)=>({...state.doc.tracks[0],id:String(i),clips:[]}))
  const full={...state,doc:{...state.doc,tracks:[...state.doc.tracks,...empty]}}
  await expect(insertSequence(full,bank,0,two,signal)).rejects.toThrow(/track/)
  state.doc.tracks[0].clips[0].length=25*RATE
  await expect(insertSequence(state,bank,0,two,signal)).rejects.toThrow(/48 seconds/)
  await expect(prepareCapture({} as AudioContext,state,bank,0,false,signal)).rejects.toThrow(/48 seconds/)
  expect(read).not.toHaveBeenCalled()
  read.mockRestore()
})
