import {afterEach,expect,it,vi} from 'vitest'
import {feedbackValues} from './feedback'
import {assign,setCurve,createProfile,decode,Pickup,type Binding} from './mapping'
import {destinations,scaled,threshold} from './targets'
import { EncoderMove, movement, standard, ticks, type Encoder } from './encoder'
import {MixerInput} from './MixerInput'
import type {LearnProps} from './MidiLearn'
import {groups} from '../groups'
import {addTake,blank,type Session} from '../session'

afterEach(()=>{vi.useRealTimers();vi.unstubAllGlobals()})

function project() {
  const d=addTake(addTake(blank(),'a','One',0,100),'b','Two',0,100)
  d.buses=groups(d)
  d.buses[1].output=3
  d.tracks[0].sends=[{bus:1,muted:false,gain:.5,pre:false}]
  return d
}

it('accepts only the selected channel, notes and supported CC data',()=>{
  const message=(...bytes:number[])=>decode(Uint8Array.from(bytes),16)
  for(const n of [0,32,96,97,98,99,100,101,120,123,127,140]) expect(message(0xbf,n,127)).toBeUndefined()
  for(const s of [0x70,0x90,0xef,0xff]) expect(message(s,7,64)).toBeUndefined()
  expect(message(0xbf,7,255)).toBeUndefined()
  expect(message(0xbf,7)).toBeUndefined()
  expect(message(0xbf,7,127)).toEqual({kind:'cc',channel:16,number:7,value:127})
  expect(message(0x8f,55,95)).toEqual({kind:'note',channel:16,number:55,value:0})
  expect(message(0x9f,55,0)).toEqual(message(0x8f,55,95))
})

it('rejects duplicate sources and allows reassignment at capacity',()=>{
  const list:Binding[]=Array.from({length:64},(_,i)=>({target:String(i),kind:'note',channel:1,number:i}))
  expect(()=>assign(list,'0',{...list[1],value:1})).toThrow(/already/)
  expect(()=>assign(list,'new',{...list[1],number:70,value:1})).toThrow(/Remove/)
  expect(assign(list,'0',{...list[1],number:70,value:1})).toHaveLength(64)
})

it('persists valid profile data only for matching project and device and evicts oldest',()=>{
  let stored=''
  vi.stubGlobal('localStorage',{getItem:()=>stored,setItem:(_:string,s:string)=>{stored=s}})
  const b:Binding={target:'master/mute',kind:'note',channel:1,number:9}
  for(let i=1;i<=9;i++) expect(createProfile(String(i),'keys').save([b])).toBe(true)
  expect(createProfile('1','keys').read()).toEqual([])
  expect(createProfile('9','other').read()).toEqual([])
  const p=createProfile('9','keys')
  expect(p.read()).toEqual([b])
  expect(p.save([b,b])).toBe(false)
  stored=stored.replaceAll('"note"','"cc"').replaceAll('"number":9','"number":123')
  expect(p.read()).toEqual([])
  stored='bad json'
  expect(p.read()).toEqual([])
  vi.stubGlobal('localStorage',undefined)
  expect(p.save([b])).toBe(false)
})

it('scales all 128 values bidirectionally and waits until pickup',()=>{
  for(const kind of ['level','balance','width'] as const) {
    for(let i=0;i<128;i++) expect(threshold(kind,scaled(kind,i))).toBe(i)
  }
  expect([0,64,127].map(n=>scaled('balance',n))).toEqual([-1,0,1])
  const pickup=new Pickup()
  expect([96,68,62,100].map(n=>pickup.move(n,64))).toEqual([false,false,true,true])
})

it('resolves strip IDs after reorder and applies each control immutably, including routed returns',()=>{
  const d=project(),before=structuredClone(d)
  const targets=destinations(d)
  for(const item of targets.values()) {
    if(!('read' in item)) continue
    const next=item.write(d,item.read(d)?0:1)
    expect(item.read(next)).not.toBe(item.read(d))
    expect(d).toEqual(before)
  }
  expect(targets.has('bus/3/soloed')).toBe(true)
  expect(targets.has('bus/0/soloed')).toBe(false)
  const id=Array.from(targets.values())[0].id
  const flipped={...d,tracks:d.tracks.slice().reverse()}
  const moved=destinations(flipped).get(id)!
  if(!('write' in moved)) throw Error()
  expect(moved.write(flipped,.5).tracks.map(t=>t.volume)).toEqual([1,.5])
})

function fixture(){
  vi.useFakeTimers()
  vi.stubGlobal('document',{hidden:false})
  vi.stubGlobal('requestAnimationFrame',(callback:FrameRequestCallback)=>setTimeout(callback,16))
  vi.stubGlobal('cancelAnimationFrame',clearTimeout)
  const doc=project()
  const panel={disconnect:vi.fn(),probe:vi.fn(),arm:vi.fn(),preview:vi.fn(),save:vi.fn(),report:vi.fn()}
  const commit=vi.fn<(d:Session,reason:string)=>void>()
  const preview=vi.fn()
  const stop=vi.fn()
  const props:LearnProps={doc,update:vi.fn(),blocked:false,live:{preview,commit,saving:false},
    transport:{stop,play:vi.fn(),playing:true,busy:true,recording:false,running:true,duration:100}}
  const bindings:Binding[]=[
    {kind:'cc',number:7,target:'master/volume',channel:1},
    {kind:'note',number:50,target:'master/mute',channel:1},
    {kind:'note',number:51,target:'stop',channel:1},
  ]
  const engine=new MixerInput(props,bindings,panel)
  const send=(...bytes:number[])=>engine.receive(new Uint8Array(bytes),performance.now())
  const sweep=()=>[127,111,100,77].forEach(v=>send(0xb0,7,v))
  return {send,sweep,engine,preview,commit,props,panel,stop}
}

it('previews once per frame, debounces combined gestures and keeps switch edges',()=>{
  const {send,sweep,preview,commit}=fixture()
  sweep()
  send(0x90,50,20)
  send(0x90,50,126)
  vi.advanceTimersByTime(349)
  expect(commit).not.toHaveBeenCalled()
  expect(preview).toHaveBeenCalledTimes(1)
  vi.advanceTimersByTime(1)
  expect(commit).toHaveBeenCalledTimes(1)
  expect(commit.mock.calls[0][0]).toMatchObject({masterMuted:true,master:77/127})
})
it('cancels pending edits on document changes, manual gestures and disconnect',()=>{
  const {sweep,preview,props,commit,engine}=fixture()
  sweep()
  const next={...props,doc:project()}
  engine.sync(next,destinations(next.doc),false)
  expect(preview).toHaveBeenLastCalledWith(next.doc)
  sweep()
  engine.manual(true)
  engine.manual(false)
  sweep()
  engine.close()
  vi.advanceTimersByTime(480)
  expect(commit).not.toHaveBeenCalled()
})
it('does not replace another live preview while the command manager is saving',()=>{
  const {sweep,props,preview,commit,engine}=fixture()
  sweep()
  engine.sync({...props,live:{...props.live!,saving:true}},destinations(props.doc),true)
  vi.advanceTimersByTime(500)
  expect(commit).not.toHaveBeenCalled()
  expect(preview).not.toHaveBeenCalled()
})
it('flushes a live gesture before Stop and disconnects on overload',()=>{
  const {send,sweep,stop,panel,commit}=fixture()
  sweep()
  send(0x90,51,120)
  expect(stop).toHaveBeenCalledTimes(1)
  expect(commit).toHaveBeenCalledTimes(1)
  for(let i=0;i<2100;i++) send(0xb0,8,100)
  expect(panel.disconnect).toHaveBeenCalledTimes(1)
})

it('decodes relative CC formats and handles neutral, reverse and device acceleration explicitly',()=>{
  const values=[0,1,2,63,64,65,66,125,126,127]
  const decoded=(format:Encoder['format'])=>values.map(value=>ticks(format,value))
  expect(decoded('offset')).toEqual([-64,-63,-62,-1,0,1,2,61,62,63])
  expect(decoded('twos')).toEqual([0,1,2,63,-64,-63,-62,-3,-2,-1])
  expect(decoded('signed')).toEqual([0,1,2,63,0,-1,-2,-61,-62,-63])
  expect(decoded('ones')).toEqual([0,1,2,63,-63,-62,-61,-2,-1,0])
  expect(movement(standard,92)).toBe(1)
  expect(movement({...standard,reverse:true},64)).toBe(0)
  expect(movement({...standard,accelerated:true,reverse:true,step:.5},92)).toBe(-14)
})

it('rejects relative modes for switches, unsupported CCs and malformed or non-finite settings',()=>{
  let text=''
  vi.stubGlobal('localStorage',{getItem:()=>text,setItem:(_:string,s:string)=>{text=s}})
  const profile=createProfile('p','m')
  const cc={kind:'cc' as const,number:20,channel:1,value:65}
  const absolute=assign([],'master/volume',cc)
  for(const dest of destinations(project()).values()) {
    if(!('read' in dest) || dest.kind==='switch') {
      expect(()=>assign([],dest.id,cc,standard)).toThrow()
      expect(profile.save([{...absolute[0],target:dest.id,encoder:standard}])).toBe(false)
    } else {
      const list=assign([],dest.id,cc,standard)
      expect(profile.save(list)).toBe(true)
      expect(profile.read()).toEqual(list)
    }
  }
  expect(()=>assign([],'master/volume',{...cc,kind:'note'},standard)).toThrow()
  expect(profile.save([{...absolute[0],number:96,encoder:standard}])).toBe(false)
  const list=assign(absolute,'bus/0/pan',{...cc,number:21},standard)
  expect(profile.save(list)).toBe(true)
  const valid=text
  for(const bad of [{reverse:0},{accelerated:1},{step:.01},{step:Infinity},{format:'constructor'},
    {format:{}},{more:true}]) {
    text=valid.replace(JSON.stringify(standard),JSON.stringify({...standard,...bad}))
    expect(profile.read()).toEqual([])
  }
  text=valid
  expect(profile.read()).toEqual(list)
  expect(profile.save(absolute)).toBe(true)
  expect(profile.read()).toEqual(absolute)
})

it('retains the original floating point precision, clamps, and reverses immediately at both edges',()=>{
  const initial=17/127
  const turn=new EncoderMove(initial)
  for(let i=0;i<777;i++) turn.move('width',.1)
  for(let i=0;i<776;i++) turn.move('width',-.1)
  expect(turn.move('width',-.1)).toBe(initial)
  expect(turn.move('width',255)).toBe(2)
  expect(turn.move('width',-1)).toBe(1.99)
  const pan=new EncoderMove(0)
  expect(pan.move('balance',-130)).toBe(-1)
  expect(pan.move('balance',1)).toBe(-.99)
  expect(pan.move('balance',200)).toBe(1)
})

it('only assigns after confirming, ignores learning motion and aggregates encoder changes with buttons',()=>{
  const {engine,panel,props,send,commit,preview}=fixture()
  const target=destinations(props.doc).get('master/volume')!
  engine.learn(target,true)
  send(0xb0,10,63)
  send(0xb0,10,65)
  send(0xb0,11,64)
  send(0xb1,10,60)
  vi.advanceTimersByTime(390)
  expect(panel.probe).toHaveBeenCalledTimes(1)
  expect(panel.probe).toHaveBeenCalledWith({kind:'cc',channel:1,number:10,value:65})
  expect(panel.save).not.toHaveBeenCalled()
  expect(preview).not.toHaveBeenCalled()
  engine.confirm(standard)
  expect(panel.save).toHaveBeenCalledTimes(1)
  send(0xb0,10,63)
  vi.advanceTimersByTime(501)
  expect(commit).not.toHaveBeenCalled()
  send(0xb0,10,65) // Already at maximum.
  send(0xb0,10,63)
  send(0xb0,10,60)
  send(0x90,50,90)
  vi.advanceTimersByTime(350)
  expect(preview).toHaveBeenCalledTimes(1)
  expect(commit).toHaveBeenCalledTimes(1)
  expect(commit.mock.calls[0][0]).toMatchObject({master:.98,masterMuted:true})
  expect(commit.mock.calls[0][1]).toBe('MIDI · mix gesture')
})

it('restarts an encoder from externally changed values and avoids no-op commands',()=>{
  const {engine,props,send,commit}=fixture()
  engine.learn(destinations(props.doc).get('master/volume'),true)
  send(0xb0,7,65)
  engine.confirm({...standard,step:.1})
  vi.advanceTimersByTime(301)
  send(0xb0,7,63)
  send(0xb0,7,65)
  vi.advanceTimersByTime(400)
  expect(commit).not.toHaveBeenCalled()
  send(0xb0,7,63)
  const next={...props,doc:{...props.doc,master:.42}}
  engine.sync(next,destinations(next.doc),false)
  send(0xb0,7,65)
  vi.advanceTimersByTime(400)
  expect(commit).toHaveBeenCalledTimes(1)
  expect(commit.mock.calls[0][0].master).toBeCloseTo(.421,8)
})

it('aborts a pending encoder probe on document replacement and preserves the previous mapping',()=>{
  const {engine,props,send,panel,commit}=fixture()
  engine.learn(destinations(props.doc).get('master/volume'),true)
  send(0xb0,8,65)
  const next={...props,doc:project()}
  engine.sync(next,destinations(next.doc),false)
  vi.advanceTimersByTime(30)
  expect(panel.probe).toHaveBeenCalledExactlyOnceWith()
  engine.confirm(standard)
  expect(panel.save).not.toHaveBeenCalled()
  send(0xb0,7,127)
  send(0xb0,7,51)
  vi.advanceTimersByTime(400)
  expect(commit.mock.calls[0][0].master).toBe(51/127)
})

it('preserves separate learn pauses and commits a routed send, a bus and an absolute control together',()=>{
  const {engine,props,send,commit}=fixture()
  const targets=destinations(props.doc)
  const sendTarget=Array.from(targets.values()).find(t=>t.id.endsWith('/send/1/pan'))!
  engine.learn(sendTarget,true)
  send(0xb0,7,65) // This CC is in use by the master.
  send(0xb0,11,65)
  engine.confirm({...standard,format:'ones',step:2,accelerated:true})
  engine.learn(targets.get('bus/1/gain'),true)
  send(0xb0,12,63)
  engine.confirm(standard)
  send(0xb0,11,126)
  send(0xb0,12,63)
  vi.advanceTimersByTime(360)
  expect(commit).not.toHaveBeenCalled()
  send(0xb0,11,124)
  send(0xb0,12,63)
  send(0xb0,7,127)
  send(0xb0,7,88)
  vi.advanceTimersByTime(355)
  expect(commit).toHaveBeenCalledTimes(1)
  const [next,reason]=commit.mock.calls[0]
  expect(reason).toBe('MIDI · mix gesture')
  expect(next.tracks[0].sends?.[0].pan).toBeCloseTo(-.06,8)
  expect(next.buses?.[1].gain).toBeCloseTo(.99,8)
  expect(next.master).toBe(88/127)
  expect(props.doc.tracks[0].sends?.[0].pan).toBeUndefined()
})

it('inverts every absolute response for pickup and surface feedback, with centered pan',()=>{
  for(const curve of ['linear','fine','coarse'] as const) {
    for(const scale of ['balance','level','width'] as const) {
      for(let n=0;n<=127;n++) expect(threshold(scale,scaled(scale,n,curve),curve)).toBe(n)
    }
    expect(scaled('balance',64,curve)).toBe(0)
    const doc=project()
    doc.master=.25
    const bindings=setCurve([{target:'master/volume',kind:'cc',number:7,channel:1}],'master/volume',curve)
    expect(feedbackValues(doc,destinations(doc),bindings,0).get(7)).toBe(threshold('level',.25,curve))
  }
  expect(()=>setCurve([{target:'stop',kind:'cc',channel:1,number:7}],'stop','fine')).toThrow()
})

it('copies continuous controls within the project, keeps the source at capacity and omits transport and switches',()=>{
  let stored=''
  vi.stubGlobal('localStorage',{getItem:()=>stored,setItem:(_:string,s:string)=>{stored=s}})
  const source=createProfile('mix','old')
  const target=createProfile('mix','replacement')
  const list:Binding[]=[
    {target:'master/volume',kind:'cc',channel:3,number:1,curve:'fine'},
    {target:'bus/1/pan',kind:'cc',channel:3,number:2,encoder:standard},
    {target:'master/mute',kind:'cc',channel:3,number:3},
    {target:'play',kind:'note',channel:3,number:60},
    {target:'stop',kind:'cc',channel:3,number:4},
  ]
  expect(source.save(list)).toBe(true)
  for(let i=0;i<7;i++)createProfile('other',String(i)).save(list)
  const options=target.layouts()
  expect(options).toHaveLength(1)
  expect(options[0].skipped).toBe(3)
  expect(options[0].controls).toEqual(list.slice(0,2))
  expect(target.read()).toEqual([])
  expect(options[0].copy()).toBe(true)
  expect(target.read()).toEqual(list.slice(0,2))
  expect(source.read()).toEqual(list)
  expect(target.layouts()).toEqual([])
  expect(options[0].copy()).toBe(false)
  expect(createProfile('third','replacement').layouts()).toEqual([])
})

it('refuses a changed profile, stale replacement, duplicate storage or altered preview with no write',()=>{
  let stored=''
  vi.stubGlobal('localStorage',{getItem:()=>stored,setItem:(_:string,s:string)=>{stored=s}})
  const source=createProfile('mix','old')
  const target=createProfile('mix','replacement')
  const b:Binding={target:'master/volume',kind:'cc',channel:1,number:1}
  source.save([b])
  const stale=target.layouts()[0]
  source.save([{...b,number:8}])
  expect(stale.copy()).toBe(false)
  const changed=target.layouts()[0]
  changed.controls[0].number=6
  expect(changed.copy()).toBe(false)
  const pending=target.layouts()[0]
  target.save([b])
  expect(pending.copy()).toBe(false)
  expect(target.read()).toEqual([b])
  target.save([])
  const row=JSON.parse(stored)[0]
  stored=JSON.stringify([row,row])
  expect(target.layouts()).toEqual([])
  stored=JSON.stringify([row,{id:'broken',list:[b,b]}])
  expect(target.layouts()).toEqual([])
  expect(pending.copy()).toBe(false)
})

it('loads only onto empty idle inputs, validates the current mixer and requires a pause and fresh pickup',()=>{
  const {props,panel,commit}=fixture()
  const engine=new MixerInput(props,[],panel)
  const copy=vi.fn(()=>true)
  const b:Binding={target:'master/volume',kind:'cc',channel:1,number:7}
  const layout={copy,controls:[b],skipped:0}
  expect(engine.copy(layout)).toBe(false)
  const stopped={...props,transport:{...props.transport,playing:false,busy:false,running:false}}
  engine.sync(stopped,destinations(props.doc),false)
  for(const target of ['play','master/mute','track/"missing"/volume'])
    expect(engine.copy({...layout,controls:[{...b,target}]})).toBe(false)
  expect(copy).not.toHaveBeenCalled()
  expect(engine.copy(layout)).toBe(true)
  expect(engine.copy(layout)).toBe(false)
  const send=(n:number)=>engine.receive(Uint8Array.from([176,7,n]),performance.now())
  send(127)
  send(10)
  vi.advanceTimersByTime(500)
  send(10)
  vi.advanceTimersByTime(500)
  expect(commit).not.toHaveBeenCalled()
  send(127)
  send(50)
  vi.advanceTimersByTime(500)
  expect(commit).toHaveBeenCalledTimes(1)
  expect(commit.mock.calls[0][0].master).toBe(50/127)
  expect(copy).toHaveBeenCalledTimes(1)
  expect(panel.save).not.toHaveBeenCalled()
})

it('rolls back a live move on input System Reset and ignores queued controls until reconnect',()=>{
  const {sweep,preview,props,commit,send,panel,stop}=fixture()
  sweep()
  vi.advanceTimersByTime(17)
  expect(preview).toHaveBeenCalledOnce()
  send(255)
  expect(preview).toHaveBeenLastCalledWith(props.doc)
  expect(panel.disconnect).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/system reset/i))
  send(0x90,51,127)
  sweep()
  vi.advanceTimersByTime(600)
  expect(stop).not.toHaveBeenCalled()
  expect(commit).not.toHaveBeenCalled()
})
