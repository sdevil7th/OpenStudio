import { useLayoutEffect, useState } from 'react'
import { currentOutput } from '../live/output'
import { stereoModel, type Pattern } from './pattern'
import type { Player } from './player'
import type { MidiTake } from './take'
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

// While WASM loads, the first effective CC66 edge for each member
// determines which fingers are caught. One source may lift while the
// other stays down, so keeping just the last event per source is lossy.
export class PendingZonePedals {
  private down=new Uint8Array(16)
  constructor(private manager:number) {}

  update(held:Map<number,number>,ch:number,cc:number,value:number) {
    if (cc!==66 && ch===this.manager) this.down.fill(0)
    else this.down[ch]=Number(cc===66 && value>=64)
    for(let i=0;i<16;i++) if (i!==this.manager && (ch===this.manager || i===ch)) {
      const key=176|i|(66<<8)
      if (!this.down[this.manager] && !this.down[i]) held.delete(key)
      else if (!held.has(key)) held.set(key,key|(127<<16))
    }
    if (cc===66) return
    // The processor starts empty. Remove superseded controls instead
    // of queuing a raw reset that would also clear the inherited edge.
    for (const key of held.keys()) {
      const channel=key&15,kind=(key>>4)&15,a=key>>8
      if ((ch!==this.manager && channel!==ch) || (kind===11 && a===66)) continue
      const finger=channel!==this.manager && (kind===13 || kind===14 || kind===11 && a===74)
      const retired=kind===9 || kind===10 || (kind===11 && a===64) || finger
      if (cc===121 ? kind!==9 : retired) held.delete(key)
    }
  }

  // Transfer ownership without another rising or falling edge. At most
  // 16 additional packets after the bounded 192-entry startup snapshot.
  handoff(post:(packet:number)=>boolean) {
    if (!this.down[this.manager]) return
    if (!post(176|this.manager|(66<<8)|(127<<16))) return
    for(let i=0;i<16;i++) if (!this.down[i] && !post(176|i|(66<<8))) return
  }
}

// A negative manager is ordinary MIDI. Re-arming a take must discard the
// previous surface's live controllers even when its manager is unchanged.
export function useStudioInput(player:Player,pattern:Pattern,enabled:boolean,manager=-1,connected=false,captureSession?:MidiTake) {
  const preset=pattern.starter ? starters[pattern.starter]?.studio : undefined
  const model=preset?.model
  const {colour,vibrato,glide:configured,release,gain}=pattern.studio??preset??{}
  // The recorder may be replacing an ordinary pattern with an MPE take.
  // Every member owns a pitch, including during a quick retrigger.
  const glide=manager>=0?0:configured
  const attack=pattern.studio?.attack??(preset&&'attack' in preset?preset.attack:0)
  const [input,setInput]=useState<StudioInput>()
  const [loading,wait]=useState(false)
  useLayoutEffect(()=>{
    setInput(undefined)
    if (!enabled || !model) { wait(false);return }
    if (document.hidden || typeof AudioWorkletNode==='undefined') { wait(false);return player.shortPreviews() }
    wait(true)
    let ended=false,ready=false,pending=0
    let clearFallback:(()=>void)|undefined
    let node:AudioWorkletNode|undefined
    let context:AudioContext|undefined
    const held=new Map<number,number>()
    const zonePedals=manager>=0?new PendingZonePedals(manager):undefined
    const timer=setTimeout(stop,5000)
    function close() {
      ended=true
      held.clear()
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
      clearFallback=player.shortPreviews()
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
    function post(packet:number) {
      // Bound outstanding work if a device floods the port or rendering
      // stalls. Disconnect the entire node rather than lose a key-up.
      if (!node || pending>=256) { stop();return false }
      node.port.postMessage(packet)
      pending++
      return true
    }
    function submit(status:number,a:number,b:number) {
      const packet=status|(a<<8)|(b<<16)
      if (ready) return post(packet)
      // Cold startup retains only the current hand position. Never replay
      // a tap, a finished gesture, a previous take or a burst of wheel data.
      const ch=status&15,kind=status>>4
      if (kind===8 || kind===9 && !b) {
        held.delete(144|ch|(a<<8))
        held.delete(160|ch|(a<<8))
        if (manager>=0) {
          held.delete(224|ch)
          held.delete(208|ch)
          held.delete(176|ch|(74<<8))
        }
        return true
      }
      if (zonePedals && kind===11 && (a===66 || a===120 || a===121 || a===123)) {
        zonePedals.update(held,ch,a,b)
        if (held.size>192) { stop();return false }
        return true
      }
      if (kind===11 && (a===120 || a===121 || a===123)) {
        for (const key of held.keys()) {
          if (ch!==manager && (key&15)!==ch) continue
          const type=(key>>4)&15
          if (type===11 && (key>>8)===66) held.delete(key)
          if (a===121) continue
          if (type===9 || type===10) held.delete(key)
        }
      }
      // Replace in chronological order so later resets and split-channel
      // CC11/bend values win. Channel pressure and bend use both data bytes.
      const key=kind===13 || kind===14 ? status : status|(a<<8)
      // Sostenuto latches only notes down at its first rising edge. Keep
      // that edge before later key presses when a pedal repeats its value.
      if (kind===11 && a===66 && b>=64 && ((held.get(key)??0)>>16)>=64) return true
      held.delete(key)
      if (held.size>=192) { stop();return false }
      held.set(key,packet)
      return true
    }
    const listener:StudioInput={send(data,time,attack) {
      if (ended || !data || !Number.isFinite(time) || time<armed) return false
      check()
      if (ended) return false
      // The recorder owns one drum kit. Coalesce split-channel notes and
      // pedals before startup so a panic also clears queued hardware hits.
      const status=model===14 && manager<0 ? data[0]&240 : data[0]
      const kind=status>>4,ch=status&15,a=data[1],b=data[2]??0
      if (data.length!==(kind===13?2:3) || a>127 || b>127) return false
      const member=manager>=0 && ch!==manager
      if (kind===8 || kind===9) {
        if (ch===manager || (a<24 && !(model===14 && a===22)) || a>95) return false
        if (kind===9 && b) {
          if (!attack) return false
          if (member && memberKeys[ch]>=0) {
            if (!submit(128|ch,memberKeys[ch],0)) return false
          }
          // A repeated pitch replaces its previous take note. Explicitly
          // lift it so a single matching release never leaves a stuck key.
          // Two different strings can sound the same note. MPE note-off
          // belongs to the finger's channel even when the pitch is shared.
          if (member) memberKeys[ch]=a
          else {
            if (owners[a]>=0 && !submit(128|owners[a],a,0)) return false
            owners[a]=ch
          }
        } else {
          if (member) {
            if (memberKeys[ch]!==a) return false
            memberKeys[ch]=-1
          } else {
            if (owners[a]!==ch) return false
            owners[a]=-1
          }
        }
      } else if (kind===11) {
        // Channel controls and MPE finger gestures are captured separately.
        if (!(a===4 && model===14) && a!==64 && a!==66 && a!==120 && a!==121 && a!==123 && a!==1 && a!==67 &&
            !(a===11 && !member) && a!==74) return false
        if (a===120 || a===123) {
          if (ch===manager) memberKeys.fill(-1)
          else memberKeys[ch]=-1
          for (let i=0;i<owners.length;i++) if (ch===manager || owners[i]===ch) owners[i]=-1
        }
      } else if (kind!==14 && kind!==13 &&
          !(kind===10 && ch!==manager && (member?memberKeys[ch]===a:owners[a]===ch))) return false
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
        numberOfInputs:0,numberOfOutputs:1,outputChannelCount:[stereoModel(model??0)?2:1],
        processorOptions:{wasm,model,colour,vibrato,glide,release,gain,manager,attack,capture:!!captureSession},
      })
      live.onprocessorerror=stop
      live.port.onmessage=({data})=>{
        if (ended) return
        if (data===32 && pending>=32) { pending-=32;return }
        if (data!==0 || ready) { stop();return }
        check()
        if (ended) return
        clearTimeout(timer)
        ready=true
        for (const packet of held.values()) if (!post(packet)) return
        zonePedals?.handoff(post)
        held.clear()
        wait(false)
      }
      live.connect(player.previewInput(ctx))
    }
    setInput(listener)
    void start().catch(stop)
    return ()=>{close();clearFallback?.()}
  },[player,enabled,model,colour,vibrato,glide,release,gain,manager,connected,attack,captureSession])
  return {input,loading}
}
