import { useLayoutEffect, useState } from 'react'
import { currentOutput } from '../live/output'
import type { Pattern } from './pattern'
import type { Player } from './player'
import { starters } from './starters'
import worklet from './studioLive.worklet.ts?worker&url'
import engine from './voices.wasm?url'

// Reuse the bundled voice code, never a live instance or a previous
// session's MIDI state. addModule registers once per AudioContext.
const modules=new WeakMap<AudioContext,Promise<void>>()
let compiled:Promise<WebAssembly.Module>|undefined
function prepare(ctx:AudioContext) {
  if (!ctx.audioWorklet || typeof AudioWorkletNode==='undefined') throw Error('No live audio worklet.')
  let registration=modules.get(ctx)
  if (!registration) {
    registration=ctx.audioWorklet.addModule(worklet).catch(error=>{modules.delete(ctx);throw error})
    modules.set(ctx,registration)
  }
  const wasm=compiled??=fetch(engine).then(async response=>{
    if (!response.ok) throw Error('Local voice bank unavailable.')
    return WebAssembly.compile(await response.arrayBuffer())
  }).catch(error=>{compiled=undefined;throw error})
  return Promise.all([wasm,registration])
}

export interface StudioInput {
  send(bytes:Uint8Array|null,time:number,attack:boolean):boolean
}

// A negative manager is ordinary MIDI. The recorder remains the authority
// for accepting strikes. Never buffer events while waiting for permission,
// WASM compilation or a new output device. Short previews cover that gap.
export function useStudioInput(player:Player,pattern:Pattern,enabled:boolean,manager=-1,connected=false) {
  const preset=pattern.starter ? starters[pattern.starter]?.studio : undefined
  const model=preset?.model
  const {colour,vibrato,glide,release,gain}=pattern.studio??preset??{}
  const [input,setInput]=useState<StudioInput>()
  const [loading,wait]=useState(false)
  useLayoutEffect(()=>{
    setInput(undefined)
    if (!enabled || !model || document.hidden) { wait(false);return }
    wait(true)
    let ended=false,ready=false,pending=0
    let node:AudioWorkletNode|undefined
    let context:AudioContext|undefined
    const timer=setTimeout(stop,5000)
    function close() {
      ended=true
      clearTimeout(timer)
      window.removeEventListener('pagehide',stop)
      document.removeEventListener('visibilitychange',check)
      context?.removeEventListener('statechange',check)
      context?.removeEventListener('sinkchange',check)
      if (node) {
        node.disconnect()
        node.onprocessorerror=null
        node.port.onmessage=null
        node.port.postMessage(-1)
        node.port.close()
        node=undefined
      }
    }
    function stop() {
      if (ended) return
      close()
      setInput(undefined)
      wait(false)
    }
    function check() {
      if (document.hidden || (context && (context.state!=='running' || !currentOutput(context)))) stop()
    }
    window.addEventListener('pagehide',stop)
    document.addEventListener('visibilitychange',check)
    const armed=performance.now()
    // A recorded MPE member owns just one pitch. A replacement attack
    // releases its predecessor even if the controller omitted that key-up.
    const memberKeys=new Int16Array(16).fill(-1)
    const owners=new Int16Array(128).fill(-1)
    function submit(status:number,a:number,b:number) {
      // Bound outstanding work if a device floods the port or rendering
      // stalls. Disconnect the entire node rather than lose a key-up.
      if (!node || pending>=256) { stop();return false }
      node.port.postMessage(status|(a<<8)|(b<<16))
      pending++
      return true
    }
    const listener:StudioInput={send(data,time,attack) {
      if (ended || !ready || !data || !Number.isFinite(time) || time<armed) return false
      check()
      if (ended) return false
      const status=data[0],kind=status>>4,ch=status&15,a=data[1],b=data[2]??0
      if (data.length!==(kind===13?2:3) || a>127 || b>127) return false
      const member=manager>=0 && ch!==manager
      if (kind===8 || kind===9) {
        if (ch===manager || a<24 || a>95) return false
        if (kind===9 && b) {
          if (!attack) return false
          if (member && memberKeys[ch]>=0) {
            if (!submit(128|ch,memberKeys[ch],0)) return false
            owners[memberKeys[ch]]=-1
          }
          // A repeated pitch replaces its previous take note. Explicitly
          // lift it so a single matching release never leaves a stuck key.
          if (owners[a]>=0 && !submit(128|owners[a],a,0)) return false
          owners[a]=ch
          memberKeys[ch]=a
        } else {
          if (owners[a]!==ch) return false
          owners[a]=-1
          if (member) memberKeys[ch]=-1
        }
      } else if (kind===11) {
        // Standard modulation, colour and pressure are monitor-only. The
        // recorder independently stores its normal lanes and MPE points.
        if (a!==64 && a!==120 && a!==121 && a!==123 && a!==1 &&
            !(a===11 && !member) && !(a===74 && ch!==manager)) return false
        if (a===120 || a===123) {
          if (ch===manager) memberKeys.fill(-1)
          else memberKeys[ch]=-1
          for (let i=0;i<owners.length;i++) if (ch===manager || owners[i]===ch) owners[i]=-1
        }
      } else if (kind!==14 && !(kind===13 && ch!==manager) &&
          !(kind===10 && ch!==manager && owners[a]===ch)) return false
      return submit(status,a,b)
    }}
    async function start() {
      const ctx=await player.monitorOutput()
      if (ended) return
      context=ctx
      ctx.addEventListener('statechange',check)
      ctx.addEventListener('sinkchange',check)
      const [wasm]=await prepare(ctx)
      check()
      if (ended) return
      const live=node=new AudioWorkletNode(ctx,'studio-live',{
        numberOfInputs:0,numberOfOutputs:1,outputChannelCount:[1],
        processorOptions:{wasm,model,colour,vibrato,glide,release,gain,manager},
      })
      live.onprocessorerror=stop
      live.port.onmessage=({data})=>{
        if (ended) return
        if (data===32 && pending>=32) { pending-=32;return }
        if (data!==0 || ready) { stop();return }
        clearTimeout(timer)
        ready=true
        setInput(listener)
        wait(false)
      }
      live.connect(ctx.destination)
    }
    void start().catch(stop)
    return close
  },[player,enabled,model,colour,vibrato,glide,release,gain,manager,connected])
  return {input,loading}
}
