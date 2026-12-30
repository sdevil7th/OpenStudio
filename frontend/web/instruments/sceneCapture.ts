import type {Snapshot} from '../library'
import {RATE} from '../session'
import {checkBank,hits,samplePlan,scene,type PadBank} from './padBank'
import {followSteps,sceneSteps,transitionFrames,type Follow,type Launch} from './sceneSequence'

interface Tap {scene:number;index:number}
export interface LiveFollow {action:Follow;count:number}

export function capturedBars(taps:Tap[],count:number):Launch[]{
  const heard=taps.filter(t=>t.index<count)
  const steps=heard.map(({scene,index},i)=>({scene,bars:(heard[i+1]?.index??count)-index}))
  while(steps.length&&!steps.at(-1)!.scene) steps.pop()
  return steps
}

// Schedule from the audio clock. The UI timer only displays state. Even if
// a callback stalls or the page is hidden, all voices have a finite deadline.
export async function prepareCapture(context:AudioContext,state:Snapshot,bank:PadBank,start:number,
  crossfade:boolean,signal:AbortSignal){
  let grid:ReturnType<typeof sceneSteps>
  try{grid=sceneSteps(state.doc,start,Array.from({length:16},()=>({scene:1,bars:1})))}
  catch{throw Error('Leave 16 full bars after the playhead for live capture, or queue a shorter part manually.')}
  const buffers=new Map<number,{buffer:AudioBuffer;loop:boolean;offset:number}[]>()
  signal.throwIfAborted()
  checkBank(bank)
  samplePlan(state,bank.flatMap(p=>p?[p]:[]))
  for(let i=0;i<4;i++){
    const ready=[]
    for(const pad of scene(bank,4*i)){
      const [hit]=await hits(state,[pad],signal)
      signal.throwIfAborted()
      const buffer=context.createBuffer(hit.sound.length,hit.sound[0].length,RATE)
      hit.sound.forEach((channel,i)=>buffer.getChannelData(i).set(channel))
      ready.push({buffer,loop:hit.loop,offset:(hit.loopStart??0)/RATE})
    }
    if(ready.length) buffers.set(i+1,ready)
  }
  const taps:Tap[]=[]
  let first=Infinity
  let voices:{node:AudioBufferSourceNode;level:GainNode}[]=[]
  // One output for the complete run. Closing the editor disconnects every
  // scheduled launch at once, including notes that have not yet started.
  signal.throwIfAborted()
  const output=context.createGain()
  output.connect(context.destination)
  signal.addEventListener('abort',()=>output.disconnect(),{once:true})
  const deadline=()=>first+(grid.at(-1)!.to-grid[0].from)/RATE
  const at=(index:number)=>first+(grid[index].from-grid[0].from)/RATE
  const cursor=()=>{
    const now=context.currentTime
    let bar=-1
    while(bar+1<grid.length && at(bar+1)<=now) bar++
    let played=0
    while(played<taps.length && taps[played].index<=bar) played++
    const waiting=taps.length-played
    const next=!taps.length?0:waiting?-1:grid.findIndex((_,i)=>at(i)>=now+.04)
    return {bar,next,waiting,from:grid[0].from,played:capturedBars(taps,bar+1),queued:taps[played]?.scene,done:now>=deadline(),active:taps[played-1]?.scene}
  }
  function schedule(number:number,index:number){
    const when=at(index)
    const fade=crossfade?transitionFrames(bank,taps.at(-1)?.scene??0,number,grid[index].to-grid[index].from)/RATE:0
    for(const {node,level} of voices){
      if(node.loop&&fade){
        level.gain.setValueAtTime(.175,when)
        level.gain.linearRampToValueAtTime(0,when+fade)
        node.stop(when+fade)
      }else node.stop(when)
    }
    voices=[]
    for(const {buffer,loop,offset} of buffers.get(number)??[]){
      const node=context.createBufferSource()
      node.buffer=buffer
      node.loop=loop
      node.loopStart=offset
      if(loop) node.loopEnd=buffer.duration
      const level=context.createGain()
      level.gain.setValueAtTime(fade?0:.175,when)
      if(fade) level.gain.linearRampToValueAtTime(.175,when+fade)
      node.connect(level).connect(output)
      node.start(when)
      node.stop(deadline())
      voices.push({node,level})
    }
    taps.push({index,scene:number})
  }
  function launch(number:number,follow?:LiveFollow){
    signal.throwIfAborted()
    const index=cursor().next
    if(index<0 || (!buffers.has(number) && (!taps.length || number!==0))) return false
    if(follow && !['next','previous','repeat'].includes(follow.action)) throw Error('Choose a live follow action.')
    const steps=number && follow ? followSteps(bank,number,1,follow.count,follow.action) : [{scene:number}]
    // Never truncate a requested run or allow a second tap to double a
    // scheduled voice. The performer can stop and keep only heard bars.
    if(index+steps.length>grid.length) return false
    if(!taps.length) first=context.currentTime+.04
    for(const [i,step] of steps.entries()) schedule(step.scene,index+i)
    return true
  }
  return {cursor,launch,recorded:()=>capturedBars(taps,cursor().bar+1)}
}
