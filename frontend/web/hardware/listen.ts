import {requestInputs} from '../instruments/controllerInput'
import {connectClock} from './clockPort'
import {ClockTracker,type Follow} from './follow'
import {origin} from './transport'

export async function listen(input:Follow,ctx:AudioContext,output:MessagePort,signal:AbortSignal,
  stop:(message?:string)=>void,status:(message:string)=>void){
  const ports=await requestInputs(signal,true)
  signal.throwIfAborted()
  const port=ports.inputs.get(input.id)
  if(!port || port.state!=='connected') throw Error('Clock source unavailable. Check Hardware routing.')
  const tracker=new ClockTracker(input.start)
  const timeout='No MIDI clock received. Press Play to rearm.'
  const waitMs=30000
  let ready=false,reported=-Infinity,wall=0,armed=0
  let timer:ReturnType<typeof setTimeout>|undefined
  signal.addEventListener('abort',()=>clearTimeout(timer),{once:true})
  const finish=(reason?:string)=>{
    clearTimeout(timer)
    if(!ready) return
    ready=false
    stop(reason)
  }
  const verify=await connectClock(ports,port,signal,(bytes,time)=>{
    if(!ready || bytes?.length!==1) return
    if(timer!==undefined && (Date.now()-wall>=waitMs || performance.now()-armed>=waitMs)) return finish(timeout)
    try{
      const reading=tracker.receive(bytes[0],time)
      if(!reading) return
      if(reading==='stop') return finish()
      if(reading==='restart') return finish('Clock restarted. Press Play to rearm.')
      clearTimeout(timer)
      timer=undefined
      const now=performance.now(),frame=ctx.currentTime*48000
      const sample=frame+(time-origin(ctx,frame,now))*48
      output.postMessage({type:'pulse',tick:reading.tick,period:reading.period,sample})
      if(now-reported>=200){status('External · '+reading.bpm.toFixed(1)+' BPM');reported=now}
    }catch{finish('Unstable MIDI clock. Check the source and rearm.')}
  },finish)
  return ()=>{
    if(signal.aborted) return
    if(!verify()) return stop('MIDI clock source changed. Check Hardware routing.')
    ready=true
    status(input.start==='transport'?'Waiting for MIDI Start or Continue…':'Waiting for MIDI clock…')
    wall=Date.now()
    armed=performance.now()
    timer=setTimeout(()=>finish(timeout),waitMs)
  }
}
