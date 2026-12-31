import {expect,it,vi} from 'vitest'
import {addTake,blank,RATE} from '../session'
import {frameAt,tempoMap} from '../metronome/tempoMap'
import {channels,createChannelInspector,locate,score,tickUnits,type ScoreSettings,type Assignment} from './score'
import {Performance,Ensemble,origin,type Connection} from './transport'
import {bundle,routes} from './routing'

function project(){
  const doc=addTake(blank(),'test','Test',0,96000)
  const track=doc.tracks[0]
  const clip=track.clips[0]
  clip.pattern={version:1,voice:'keys',bars:1,tempo:120,notes:[
    {step:0,pitch:60,length:4,velocity:87},{step:4,pitch:60,length:8,velocity:82}],
    controls:[{step:0,lane:'expression',value:89},{step:1,lane:'bend',value:-1024},{step:4,lane:'expression',value:95}]}
  const a={channel:4,transpose:-5,program:128,externalOnly:false}
  const s:ScoreSettings={tracks:new Map([[track.id,a]]),clock:'off',offset:0}
  return {doc,track,clip,s,a}
}

it('chases trimmed holds, expression and bend and sends releases before a same-key retrigger',()=>{
  const {doc,clip,s}=project()
  clip.offset=3000
  clip.length=40000
  const result=Array.from(score(doc,s,4000,40000).events)
  expect(result.map(e=>[e.frame,...e.data])).toEqual([
    [4000,195,127],[4000,227,0,56],[4000,179,11,89],[4000,147,55,87],
    [21000,131,55,0],[21000,179,11,95],[21000,147,55,82],[40000,131,55,0],
  ])
})

it('restores controller lanes at adjacent clip boundaries before chasing the next clip and ignores future points',()=>{
  const {doc,track,clip,s}=project()
  clip.length=24000
  clip.pattern!.controls=[{step:1,lane:'soft',value:127}]
  track.clips.push({...clip,id:'later',start:24000,pattern:{...clip.pattern!,
    controls:[{step:0,lane:'soft',value:96},{step:3,lane:'modulation',value:80}]}})
  const stream=Array.from(score(doc,s,9000,36000).events)
  expect(stream.filter(p=>p.data[0]===179&&p.data[1]!==11).map(p=>[p.frame,...p.data])).toEqual([
    [9000,179,67,127],[24000,179,67,0],[24000,179,67,96],[36000,179,67,0],
  ])
})

it.each(['stop','mute','panic','before','after'])('cleans only new lanes that reached a scheduled MIDI port on %s',stage=>{
  vi.useFakeTimers()
  try{
    const {doc,track,clip,s}=project()
    clip.pattern!.controls=[
      {step:0,lane:'modulation',value:40},{step:0,lane:'pressure',value:92},
      {step:0,lane:'soft',value:127},{step:0,lane:'timbre',value:5},
    ]
    const port={name:'Test',send:vi.fn(),clear:vi.fn(),close:vi.fn()}
    const run=new Performance({...s,port},doc,0,2880,undefined,vi.fn())
    run.arm({currentTime:0} as AudioContext,stage==='before'?960:0)
    if(stage==='after')vi.advanceTimersByTime(61)
    port.send.mockClear()
    if(stage==='mute'){track.muted=true;run.update(doc)}
    else run.finish(stage==='panic')
    const cleanup=port.send.mock.calls.map(([bytes])=>bytes as number[]).filter(([status,cc])=>
      status>>4===13||status>>4===11&&[1,67,74].includes(cc))
    expect(cleanup).toEqual(stage==='before'||stage==='after'?[]:[[179,1,0],[179,67,0],[179,74,64],[211,0]])
    expect(run.finish()).toBe(true)
  }finally{vi.useRealTimers()}
})

it('cancels a scheduled soft pedal reset even if clear crosses its deadline',()=>{
  vi.useFakeTimers()
  try{
    const {doc,clip,s}=project()
    clip.pattern!.controls=[{step:0,lane:'soft',value:127}]
    const port={name:'Test',send:vi.fn(),clear:()=>vi.advanceTimersByTime(3),close:vi.fn()}
    const run=new Performance({...s,port},doc,0,2880,undefined,vi.fn())
    run.arm({currentTime:0} as AudioContext,0)
    expect(port.send).toHaveBeenCalledWith([179,67,0],60)
    vi.advanceTimersByTime(59)
    port.send.mockClear()
    expect(run.finish()).toBe(true)
    expect(port.send).toHaveBeenCalledWith([179,67,0])
    expect(port.send).not.toHaveBeenCalledWith([179,1,0])
  }finally{vi.useRealTimers()}
})

it('reserves one channel per overlapping pattern, including muted clips, and rejects collisions',()=>{
  const {doc,track,clip,s,a}=project()
  track.layers=true
  track.clips.push({...clip,id:'again',start:6000})
  expect(channels(doc,s)).toEqual([3,4])
  expect(Array.from(score(doc,s,8000,20000).events).filter(p=>p.data[0]>>4===9)
    .map(p=>p.data[0])).toEqual([147,148])
  a.channel=16
  expect(()=>channels(doc,s)).toThrow(/lower/)
  a.channel=4
  const extra={...track,id:'new'}
  doc.tracks.push(extra)
  expect(()=>channels(doc,{...s,tracks:new Map([[track.id,a],[extra.id,{...a,channel:5}]])})).toThrow(/already/)
  track.muted=true
  expect(Array.from(score(doc,s,0,72000).events)).toEqual([])
})

it('follows tempo including fractional changes without restarting clock for a meter change',()=>{
  const {doc,s}=project()
  doc.tempo=121.7
  doc.tempoMarkers=[{frame:57089,tempo:82.4,id:'b'}]
  doc.meterMarkers=[{frame:42214,id:'seven',numerator:7,denominator:8,accents:[true,false,true,false,true,false,false]}]
  const map=tempoMap(doc.tempo,doc.tempoMarkers)
  s.clock='transport'
  const packets=[...score(doc,s,0,10*RATE).events]
  expect(packets[0].data).toEqual([250])
  const pulses=packets.filter(e=>e.data[0]===248)
  expect(pulses.length).toBeGreaterThan(300)
  expect(pulses.every((p,i)=>p.frame===frameAt(map,i*tickUnits))).toBe(true)
  const later=frameAt(map,190*6*tickUnits)
  expect(locate(map,later)).toEqual([[242,62,1],[251]])
  expect(()=>locate(map,frameAt(map,16384*6*tickUnits))).toThrow(/position|pointer/i)
})

it('uses half-open loops and restarts the external song pointer with notes off before new attacks',()=>{
  const {doc,s}=project()
  s.clock='transport'
  const it=score(doc,s,18000,Number.MAX_SAFE_INTEGER,{from:12000,to:30000}).events
  const first=Array.from({length:105},()=>it.next().value!)
  expect(first.slice(0,3).map(e=>e.data)).toEqual([[242,3,0],[251],[248]])
  for(const at of [30000,48000,66000]){
    const messages=first.filter(e=>e.frame===at).map(e=>e.data[0])
    expect(messages).toEqual([131,252,242,251,248,195,227,179,147])
  }
})

it('schedules by absolute output time, clears on mute, chases on unmute, fails closed after a stall',()=>{
  vi.useFakeTimers()
  try{
    const {doc,s,track}=project()
    const send=vi.fn(),clear=vi.fn(),interrupt=vi.fn()
    const run=new Performance({...s,clock:'transport',port:{name:'Test',send,clear,close:vi.fn()}},doc,0,96000,undefined,interrupt)
    const ctx={currentTime:1,getOutputTimestamp:()=>({contextTime:.98,performanceTime:990})} as AudioContext
    expect(origin(ctx,RATE,1000)).toBeCloseTo(1010)
    run.arm({currentTime:0} as AudioContext,4800)
    expect(send).not.toHaveBeenCalled()
    vi.advanceTimersByTime(45)
    expect(send).toHaveBeenCalledWith([147,55,87],100)
    track.muted=true
    run.update(doc)
    expect(clear).toHaveBeenCalledOnce()
    expect(send).toHaveBeenCalledWith([179,123,0])
    track.muted=false
    vi.advanceTimersByTime(150)
    run.update(doc)
    expect(send).toHaveBeenCalledWith([147,55,87],195)
    run.pump(500)
    expect(interrupt).toHaveBeenCalledOnce()
    expect(send).toHaveBeenCalledWith([252])
    expect(send).toHaveBeenCalledWith([179,120,0])
    const count=send.mock.calls.length
    vi.advanceTimersByTime(500)
    expect(send.mock.calls.length).toBe(count)
  }finally{vi.useRealTimers()}
})

it('drains a positive offset at natural end but releases the key immediately on stop',async()=>{
  vi.useFakeTimers()
  try{
    for(const manual of [true,false]){
      const {doc,s}=project()
      const send=vi.fn(),clear=vi.fn(),interrupt=vi.fn()
      const run=new Performance({...s,offset:40,port:{name:'Test',send,clear,close:vi.fn()}},doc,0,2400,undefined,interrupt)
      run.arm({currentTime:0} as AudioContext,0)
      vi.advanceTimersByTime(50)
      expect(send).toHaveBeenCalledWith([131,55,0],performance.now()+40)
      const done=run.drain()
      expect(clear).not.toHaveBeenCalled()
      if(manual) run.finish()
      else vi.advanceTimersByTime(50)
      expect(await done).toBe(true)
      expect(clear).toHaveBeenCalledOnce()
      expect(send.mock.calls.some(([bytes,stamp])=>bytes[0]===131 && stamp===undefined)).toBe(manual)
      expect(interrupt).not.toHaveBeenCalled()
      expect(vi.getTimerCount()).toBe(0)
    }
  }finally{vi.useRealTimers()}
})

it('retimes four independently offset destinations during Follow and panics both MPE zones',()=>{
  vi.useFakeTimers()
  try{
    const {doc,s,a,track}=project(),interrupt=vi.fn()
    const offsets=[-40,0,10,40]
    const ports=offsets.map((_,i)=>({name:'Output '+i,send:vi.fn(),clear:vi.fn(),close:vi.fn()}))
    const connections:Connection[]=ports.map((port,i)=>({...s,port,offset:offsets[i],
      tracks:new Map([[track.id,{...a,zone:i===2?'lower':i===3?'upper':undefined}]])}))
    const follow={id:'clock',name:'Source',start:'transport' as const}
    expect(()=>bundle({follow},[...connections,{...connections[0],port:{...ports[0]}}])).toThrow(/four/)
    expect(()=>bundle({follow},[connections[0],connections[0]])).toThrow(/different/)
    expect(()=>bundle({follow},[...connections.slice(0,3),{...connections[3],clock:'clock'}])).toThrow(/outgoing/)
    expect(()=>new Ensemble([...connections.slice(0,3),{...connections[3],offset:41}],doc,0,96000,undefined,interrupt)).toThrow()
    const run=new Ensemble(routes(bundle({follow},connections)),doc,0,96000,undefined,interrupt)
    expect(ports.every(p=>p.send.mock.calls.length===0)).toBe(true)
    for(let time=0;time<540;time+=10){
      const fast=time>=200
      const frame=fast?9600+(time-200)*60:time*48
      run.motion({currentTime:time/1000} as AudioContext,time*48,frame,fast?1.25:1)
      vi.advanceTimersByTime(10)
    }
    // The second attack sits at 500 project ms. The last 300 ms play in
    // 240 ms at the new rate. Port offsets are in wall time.
    for(const [i,port] of ports.entries()){
      const attacks=port.send.mock.calls.filter(([d])=>(d[0]>>4)===9)
      expect(attacks).toHaveLength(2)
      expect(attacks[1][0]).toEqual([144+[3,3,1,14][i],55,82])
      expect(attacks[1][1]).toBeCloseTo(440+offsets[i],6)
      expect(port.send.mock.calls.some(([d])=>d[0]===248)).toBe(false)
    }
    expect(run.finish(true)).toBe(true)
    for(const [i,port] of ports.entries()){
      const ch=[3,3,1,14][i]
      expect(port.clear).toHaveBeenCalledOnce()
      expect(port.send).toHaveBeenCalledWith([128+ch,55,0])
      expect(port.send).toHaveBeenCalledWith([176+ch,120,0])
      if(i>=2){
        expect(port.send).toHaveBeenCalledWith([208+ch,0])
        expect(port.send).toHaveBeenCalledWith([176+ch,74,64])
      }
    }
    expect(interrupt).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
  }finally{vi.useRealTimers()}
})

it('limits MPE to the selected receiver size and rejects voice stealing before playback',()=>{
  const {doc,s,track,clip,a}=project()
  const route={...a,zone:'upper' as const,members:2}
  const settings={...s,tracks:new Map([[track.id,route]])}
  clip.pattern!.notes.push({...clip.pattern!.notes[0],pitch:63})
  expect(channels(doc,settings)).toEqual([13,14,15])
  const events=Array.from(score(doc,settings,0,96000).events)
  expect([...new Set(events.filter(e=>e.data[0]>>4===9).map(e=>e.data[0]&15))]).toEqual([14,13])
  route.members=1
  expect(()=>score(doc,settings,0,96000)).toThrow(/free member channel/)
  for (const members of [0,16,3.5]) {
    route.members=members
    expect(()=>channels(doc,settings)).toThrow(/member channels/)
  }
})

function zonePair(){
  const {doc,s,track,clip,a}=project()
  track.layers=true
  const pattern=clip.pattern!
  pattern.notes=[{step:0,pitch:60,length:8,velocity:91,mpe:[{at:0,bend:1024,pressure:13,slide:48}]}]
  delete pattern.controls
  const second={...pattern,notes:[{step:0,pitch:61,length:8,velocity:92,mpe:[{at:0,bend:-1024,pressure:15,slide:50}]}]}
  track.clips.push({...clip,id:'other',start:12000,pattern:second})
  const route={...a,zone:'lower' as const,members:2}
  const settings={...s,tracks:new Map([[track.id,route]])}
  return {doc,track,pattern,second,route,settings}
}

it('chases key pressure only on the transposed active key, after its attack and before the trim',()=>{
  const {doc,s,clip,track,a}=project()
  const first=clip.pattern!.notes[0]
  const pressure=(at:number,value:number)=>({at,bend:0,slide:64,pressure:value,keyPressure:true as const})
  first.mpe=[pressure(0,49),pressure(2,50),pressure(6,127)]
  clip.pattern!.notes[1].mpe=[pressure(0,99)]
  const packets=(from:number,to:number)=>[...score(doc,s,from,to).events]
  expect(packets(3000,9000).filter(p=>[147,163].includes(p.data[0])).map(p=>p.data)).toEqual([
    [147,55,87],[163,55,50],
  ])
  expect(packets(4000,27000).filter(p=>p.data[0]===163).map(p=>[p.frame,...p.data])).toEqual([
    [4000,163,55,50],[9000,163,55,127],[24000,163,55,99],
  ])
  expect(packets(0,27000).filter(p=>p.frame===24000).map(p=>p.data[0])).toEqual([131,179,147,163])
  const zone={...s,tracks:new Map([[track.id,{...a,zone:'upper' as const,members:1}]])}
  const stream=[...score(doc,zone,4000,14000).events]
  expect(stream.some(p=>p.data[0]>>4===10)).toBe(false)
  expect(stream.filter(p=>p.data[0]===222).map(p=>p.data)).toEqual([[222,50],[222,127]])
})

it('plays overlapping independent fingers with only one manager program and controller chase',()=>{
  const {doc,settings}=zonePair()
  const stream=[...score(doc,settings,0,96000).events]
  expect(stream.filter(e=>(e.data[0]&15)===0).map(e=>[e.frame,...e.data])).toEqual([
    [0,192,127],[0,224,0,64],[0,176,11,127],
  ])
  expect(stream.filter(e=>e.data[0]>>4===13).map(e=>[e.frame,...e.data])).toEqual([
    [0,209,13],[12000,210,15],
  ])
})

it('coalesces matching absolute controller timelines, including trims, seek and staggered exits',()=>{
  const {doc,settings,pattern,second,track}=zonePair()
  track.clips[0].length=36000
  track.clips[1].offset=6000
  pattern.controls=[{step:1,lane:'soft',value:88},{step:4,lane:'expression',value:40}]
  second.controls=[{step:0,lane:'soft',value:88},{step:3,lane:'expression',value:40}]
  const stream=[...score(doc,settings,15000,72000).events]
  expect(stream.filter(e=>(e.data[0]&15)===0).map(e=>[e.frame,...e.data])).toEqual([
    [15000,192,127],[15000,224,0,64],[15000,176,11,127],[15000,176,67,88],
    [24000,176,11,40],[72000,176,67,0],
  ])
})

it.each(['damper','bend','expression','pressure','modulation','timbre','soft'] as const)(
  'rejects different MPE manager %s values before arming a port',lane=>{
    const {doc,settings,pattern}=zonePair()
    pattern.controls=[{step:4,lane,value:81}]
    const port={name:'Receiver',send:vi.fn(),clear:vi.fn(),close:vi.fn()}
    expect(()=>new Performance({...settings,port},doc,0,96000,undefined,vi.fn()))
      .toThrow(new RegExp(lane+'.*separate track and MPE zone'))
    expect(port.send).not.toHaveBeenCalled()
    expect(()=>score(doc,settings,0,24000)).not.toThrow()
    expect(()=>score(doc,settings,30000,72000)).toThrow(/same manager/)
  })

it('does not let a resting clip overwrite a sounding manager lane',()=>{
  const {doc,settings,pattern,second}=zonePair()
  pattern.notes[0].length=4
  second.notes[0].step=3
  pattern.controls=[{step:0,lane:'pressure',value:78},{step:6,lane:'pressure',value:80}]
  second.controls=[{step:1,lane:'pressure',value:42}]
  const stream=[...score(doc,settings,0,66000).events]
  expect(stream.filter(e=>e.data[0]===208).map(e=>[e.frame,e.data[1]])).toEqual([
    [0,78],[30000,42],[66000,0],
  ])
})

it('reserves the member of a pedal-held key until damper up, keeping note-off at the original frame',()=>{
  const {doc,track,settings,pattern,route}=zonePair()
  track.clips.pop()
  const first=pattern.notes[0]
  first.length=2
  pattern.notes.push({...first,step:2,pitch:63},{...first,step:4,pitch:65})
  pattern.controls=[{step:0,lane:'damper',value:96},{step:1,lane:'damper',value:127},{step:4,lane:'damper',value:20}]
  const stream=[...score(doc,settings,0,96000).events]
  expect(stream.filter(e=>[8,9].includes(e.data[0]>>4)).map(e=>[e.frame,e.data[0]])).toEqual([
    [0,145],[12000,129],[12000,146],[24000,130],[24000,145],[36000,129],
  ])
  const up=stream.findIndex(e=>e.frame===24000&&e.data[0]===176&&e.data[1]===64)
  expect(up).toBeGreaterThan(0)
  expect(stream[up+1].data[0]).toBe(225)
  route.members=1
  expect(()=>score(doc,settings,0,96000)).toThrow(/damper earlier/)
  expect(()=>score(doc,settings,9000,96000)).toThrow(/damper earlier/)
  pattern.controls=[{step:2,lane:'damper',value:127},{step:4,lane:'damper',value:0}]
  expect(()=>score(doc,settings,0,96000)).not.toThrow()
})

it('prevents a clip-end pedal reset from releasing a neighbouring layer’s sustained pitch',()=>{
  const {doc,track,settings,pattern,second}=zonePair()
  pattern.controls=second.controls=[{step:0,lane:'damper',value:127}]
  track.clips[0].length=36000
  second.notes[0].length=3
  expect(()=>score(doc,settings,0,96000)).toThrow(/damper/)
  second.notes[0].length=5
  const messages=[...score(doc,settings,0,96000).events]
  expect(messages.filter(e=>e.data[0]===176&&e.data[1]===64).map(e=>[e.frame,e.data[2]]))
    .toEqual([[0,127],[36000,0],[36000,127],[96000,0]])
})

it('holds four offset outputs through ten minutes of loops, stops every wire on failure and permits a clean reconnect',()=>{
  vi.useFakeTimers()
  try{
    const {doc,s}=project()
    let dropped=false
    const ports=[-30,0,10,39].map((offset,i)=>{
      const p={attacks:0,last:0,panic:0,clears:0,error:0}
      const port={name:'Port '+i,close(){},clear(){p.clears++;if(i===2 && dropped)throw Error('offline')},
        send(data:number[],time?:number){
          if(i===2&&dropped)throw Error('offline')
          if(data[0]>>4===9){
            const target=Math.floor(p.attacks/2)*2000+(p.attacks%2)*500+100+offset
            p.error=Math.max(p.error,Math.abs(time!-target))
            p.last=time!
            p.attacks++
          }
          if(data[1]===120) p.panic++
        }}
      return {p,route:{...s,offset,port}}
    })
    const interrupt=vi.fn()
    const routes=ports.map(({route})=>route)
    const run=new Ensemble(routes,doc,0,Number.MAX_SAFE_INTEGER,{from:0,to:96000},interrupt)
    run.arm({currentTime:0} as AudioContext,4800)
    vi.advanceTimersByTime(599900)
    for(const {p} of ports){
      expect(p.attacks).toBe(600)
      expect(p.error).toBeLessThan(.001)
    }
    dropped=true
    vi.advanceTimersByTime(300)
    expect(interrupt).toHaveBeenCalledOnce()
    expect(ports.every(({p})=>p.clears===1)).toBe(true)
    expect(ports.every(({p},i)=>i===2||p.panic>0)).toBe(true)
    expect(run.finish(true)).toBe(false)
    expect(vi.getTimerCount()).toBe(0)
    dropped=false
    const retry=new Ensemble(routes,doc,0,96000,undefined,interrupt)
    retry.arm({currentTime:0} as AudioContext,4800)
    vi.advanceTimersByTime(180)
    expect(ports.every(({p})=>p.last>=600200)).toBe(true)
    expect(retry.finish(true)).toBe(true)
    expect(vi.getTimerCount()).toBe(0)
  }finally{vi.useRealTimers()}
},15000)

it('keeps a failed mute reset visible even if the hard panic retry succeeds',()=>{
  vi.useFakeTimers()
  try{
    const {doc,s,track}=project()
    const clear=vi.fn().mockImplementationOnce(()=>{throw Error('queue did not clear')})
    const interrupt=vi.fn(),send=vi.fn()
    const run=new Ensemble([{...s,port:{name:'wire',send,clear,close(){}}}],doc,0,96000,undefined,interrupt)
    run.arm({currentTime:0} as AudioContext,0)
    track.muted=true
    run.update(doc)
    expect(clear).toHaveBeenCalledTimes(2)
    expect(interrupt).toHaveBeenCalledOnce()
    expect(send).toHaveBeenCalledWith([179,120,0])
    expect(run.finish(true)).toBe(false)
    expect(vi.getTimerCount()).toBe(0)
  }finally{vi.useRealTimers()}
})

it('plays two disjoint MPE zones on one output and rejects overlapping channels in either order',()=>{
  const {doc,s,track,a}=project()
  const second=project().track
  doc.tracks.push(second)
  const lower={...a,zone:'lower' as const,members:7}
  const upper={...a,zone:'upper' as const,members:7}
  const paired={...s,tracks:new Map<string,Assignment>([[track.id,lower],[second.id,upper]])}
  expect(channels(doc,paired)).toHaveLength(16)
  const attacks=Array.from(score(doc,paired,0,96000).events).filter(e=>e.frame===0 && e.data[0]>>4===9)
  expect(attacks.map(e=>e.data[0]&15)).toEqual([1,14])
  expect(()=>channels(doc,{...paired,tracks:new Map([[track.id,lower],[second.id,lower]])})).toThrow(/overlap/)
  const port={name:'Split',send:vi.fn(),clear:vi.fn(),close:vi.fn()}
  const run=new Performance({...paired,port},doc,0,96000,undefined,vi.fn())
  run.motion({currentTime:0} as AudioContext,0,0,1)
  expect(run.finish(true)).toBe(true)
  for(const ch of [1,14]){
    expect(port.send).toHaveBeenCalledWith([208+ch,0])
    expect(port.send).toHaveBeenCalledWith([176+ch,120,0])
  }
  upper.members++
  expect(()=>channels(doc,paired)).toThrow(/overlap/)
  expect(()=>channels(doc,{...paired,tracks:new Map([...paired.tracks].reverse())})).toThrow(/overlap/)
  expect(()=>channels(doc,{...paired,tracks:new Map([[track.id,a],[second.id,upper]])})).toThrow(/separate output/)
})

it('keeps a valid output timestamp and estimates from safe base timing when absent or stale',()=>{
  const ctx={
    currentTime:1,baseLatency:.012,
    get outputLatency(){throw Error('Blocking driver query')},
  }
  const stale=Object.assign(Object.create(ctx),{getOutputTimestamp:()=>({contextTime:1,performanceTime:100})})
  expect(origin(ctx as unknown as AudioContext,RATE,1000)).toBeCloseTo(1012)
  expect(origin(stale as AudioContext,RATE,1000)).toBeCloseTo(1012)
  stale.getOutputTimestamp=()=>({contextTime:.95,performanceTime:999})
  expect(origin(stale as AudioContext,RATE,1000)).toBeCloseTo(1049)
  ctx.baseLatency=NaN
  expect(origin(ctx as unknown as AudioContext,RATE,1000)).toBe(1000)
})

it('chases a trimmed single voice, combines simultaneous wheel and gesture changes once and resets on same-key retrigger',()=>{
  const {doc,track,clip,s,a}=project()
  const route={...s,tracks:new Map([[track.id,{...a,monoRange:24}]])}
  clip.pattern!.notes[0].mpe=[
    {at:0,bend:0,pressure:22,slide:10},
    {at:4,bend:-2048,pressure:42,slide:58},
    {at:8,bend:0,pressure:77,slide:23},
  ]
  clip.offset=3000
  clip.length=40000
  const result=Array.from(score(doc,route,4000,40000).events)
  // The clip's -1024 wheel is -0.25 st on top of -12 st per note.
  const bend=(value:number)=>[227,(value+8192)&127,(value+8192)>>7]
  const at=(frame:number)=>result.filter(p=>p.frame===frame).map(p=>p.data)
  expect(at(4000)).toEqual([[195,127],bend(-4181),[211,42],[179,74,58],[179,11,89],[147,55,87]])
  expect(at(9000)).toEqual([bend(-85),[211,77],[179,74,23]])
  expect(at(21000)).toEqual([[131,55,0],bend(-85),[211,0],[179,74,64],[179,11,95],[147,55,82]])
  expect(at(40000)).toEqual([[131,55,0]])
  expect(Array.from(score(doc,s,4000,40000).events).some(p=>p.data[0]===211)).toBe(false)
})

it('matches rounded ±12 and ±24 member bends exactly and rejects the next tick on each side',()=>{
  for(const range of [12,24]){
    for(const direction of [-1,1]){
      const {doc,track,clip,s,a}=project()
      const route={...s,tracks:new Map([[track.id,{...a,monoRange:range}]])}
      const bend=direction*range*8192/48
      clip.pattern!.controls=[]
      const point={at:0,bend,pressure:17,slide:42}
      clip.pattern!.notes[0].mpe=[point]
      const pitch=Array.from(score(doc,route,0,96000).events).find(e=>e.data[0]===227)
      expect(pitch?.data).toEqual(direction<0?[227,0,0]:[227,127,127])
      point.bend+=direction
      expect(()=>channels(doc,route)).toThrow(/combined bend/)
    }
  }
})

it('combines pressure and colour at a trimmed mono attack, simultaneous changes and an unexpressed retrigger',()=>{
  const {doc,track,clip,s,a}=project()
  const route={...s,tracks:new Map([[track.id,{...a,monoRange:24}]])}
  clip.pattern!.controls=[
    {step:0,lane:'pressure',value:88},{step:0,lane:'timbre',value:26},
    {step:2,lane:'pressure',value:43},{step:2,lane:'timbre',value:88},
    {step:3,lane:'pressure',value:8},
  ]
  clip.pattern!.notes[0].mpe=[
    {at:4,bend:0,pressure:52,slide:22},{at:8,bend:0,pressure:30,slide:120},
  ]
  clip.offset=3000
  clip.length=40000
  const stream=Array.from(score(doc,route,4000,40000).events)
  const combined=stream.filter(({data})=>data[0]===211||data[0]===179&&data[1]===74)
  expect(combined.map(({frame,data})=>[frame,...data])).toEqual([
    [4000,211,127],[4000,179,74,0],
    [9000,211,73],[9000,179,74,127],[15000,211,38],
    [21000,211,8],[21000,179,74,88],
    [40000,211,0],[40000,179,74,64],
  ])
})

it('rejects unsafe monophonic overlaps, unsupported modes and bend overflow before output; preserves a same-frame cancellation',()=>{
  const {doc,track,clip,s,a}=project()
  const mono={...a,monoRange:2}
  const route={...s,tracks:new Map([[track.id,mono]])}
  for(const n of [0,1,6,NaN,Infinity])expect(()=>channels(doc,{...s,tracks:new Map([[track.id,{...a,monoRange:n}]])})).toThrow(/bend range/)
  expect(()=>channels(doc,{...s,tracks:new Map([[track.id,{...mono,zone:'lower'}]])})).toThrow(/or MPE/)
  clip.pattern!.notes[0].mpe=[{at:4,bend:510,pressure:12,slide:1}]
  clip.pattern!.controls=[{step:1,lane:'bend',value:-8192}]
  // Both controls change on the same sample. Alone the note bend exceeds two semitones.
  expect(Array.from(score(doc,route,0,96000).events).filter(e=>e.frame===6000&&e.data[0]===227)).toHaveLength(1)
  clip.pattern!.controls=[]
  const port={name:'not opened',send:vi.fn(),clear:vi.fn(),close:vi.fn()}
  expect(()=>new Performance({...route,port},doc,0,96000,undefined,vi.fn())).toThrow(/combined bend/)
  expect(port.send).not.toHaveBeenCalled()
  mono.monoRange=12
  clip.pattern!.notes.push({step:1,length:1,pitch:68,velocity:92})
  expect(()=>score(doc,route,0,96000)).toThrow(/overlap/)
  clip.pattern!.voice='drums'
  expect(()=>channels(doc,route)).toThrow(/pitched instrument/)
})

it('reserves a channel per overlapping expressive layer and limits pressure and slide resets to those channels',()=>{
  const {doc,track,clip,s,a}=project()
  const other=project().track
  doc.tracks.push(other)
  track.layers=true
  track.clips.push({...clip,id:'layer',start:3000})
  const routes=new Map<string,Assignment>([[track.id,{...a,monoRange:48}],[other.id,{...a,channel:7}]])
  const settings={...s,tracks:routes}
  const {used,expression,events}=score(doc,settings,9000,21000)
  expect(used).toEqual([3,4,6])
  expect([...expression]).toEqual([3,4])
  const packets=Array.from(events)
  expect(packets.filter(p=>p.data[0]>>4===13).map(p=>p.data)).toEqual([[211,0],[212,0]])
  const port={name:'mixed',send:vi.fn(),clear:vi.fn(),close:vi.fn()}
  const player=new Performance({...settings,port},doc,9000,21000,undefined,vi.fn())
  player.arm({currentTime:0} as AudioContext,0)
  expect(player.finish(true)).toBe(true)
  for(const channel of [3,4]){
    expect(port.send).toHaveBeenCalledWith([208|channel,0])
    expect(port.send).toHaveBeenCalledWith([176|channel,74,64])
    expect(port.send).toHaveBeenCalledWith([128|channel,55,0])
  }
  expect(port.send).not.toHaveBeenCalledWith([214,0])
  expect(port.send).not.toHaveBeenCalledWith([182,74,64])
})

it('falls back to the audio clock if a driver throws on timestamp lookup',()=>{
  const ctx={currentTime:1,baseLatency:.007,getOutputTimestamp(){throw Error('driver')}}
  expect(origin(ctx as unknown as AudioContext,RATE,1000)).toBeCloseTo(1007)
})

it('checks expressive points once per immutable clip and range on fader changes but always rechecks output',()=>{
  const {doc,track,clip,s,a}=project()
  const inspect=createChannelInspector()
  const points=vi.fn(()=>[{at:0,bend:4096,pressure:20,slide:64}])
  Object.defineProperty(clip.pattern!.notes[0],'mpe',{get:points})
  clip.pattern!.controls=[]
  const route=(range:number,channel=4)=>({...s,tracks:new Map([[track.id,{...a,channel,monoRange:range}]])})
  expect(inspect(doc,route(48)).used).toEqual([3])
  expect(points).toHaveBeenCalledOnce()
  const moved={...doc,tracks:[{...track,volume:.5,pan:.1}]}
  for(let i=0;i<20;i++)expect(inspect(moved,route(48,7)).used).toEqual([6])
  expect(points).toHaveBeenCalledOnce()
  expect(()=>inspect(moved,route(48,17))).toThrow(/channel/)
  expect(inspect(moved,route(24)).used).toEqual([3])
  expect(inspect(moved,route(48)).used).toEqual([3])
  expect(points).toHaveBeenCalledTimes(2)
  for(let i=0;i<2;i++)expect(()=>inspect(moved,route(12))).toThrow(/combined bend/)
  expect(points).toHaveBeenCalledTimes(4)
  const packets=Array.from(score(moved,route(48),0,96000).events)
  expect(packets.some(e=>e.data[0]===211&&e.data[1]===20)).toBe(true)
  expect(points.mock.calls.length).toBeGreaterThan(4)
  points.mockClear()
  createChannelInspector()(doc,route(48))
  expect(points).toHaveBeenCalledOnce()
})

it('rejects same-ID replacements when a clip extension or a pattern edit exposes an overlap',()=>{
  const {doc,track,clip,s,a}=project()
  const inspect=createChannelInspector()
  const route={...s,tracks:new Map([[track.id,{...a,monoRange:48}]])}
  const pattern=clip.pattern!
  const replacement={...pattern,notes:[...pattern.notes,{step:6,length:1,pitch:62,velocity:82}]}
  const short={...clip,length:36000,pattern:replacement}
  const session=(c:typeof clip)=>({...doc,tracks:[{...track,clips:[c]}]})
  expect(inspect(doc,route).used).toEqual([3])
  expect(inspect(session(short),route).used).toEqual([3])
  expect(()=>inspect(session({...short,length:36001}),route)).toThrow(/overlap/)
  expect(()=>inspect(session({...short,offset:1}),route)).toThrow(/overlap/)
  expect(()=>inspect(session({...clip,pattern:replacement}),route)).toThrow(/overlap/)
  expect(inspect(session(short),route).used).toEqual([3])
})
