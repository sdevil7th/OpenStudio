import type { StudioSettings } from './pattern'

declare class AudioWorkletProcessor { port:MessagePort }
declare function registerProcessor(name:string,processor:typeof StudioLive):void
declare const sampleRate:number
type Options = StudioSettings & { wasm:WebAssembly.Module; model:number; manager:number; capture:boolean }
interface Kernel extends WebAssembly.Exports {
  memory:WebAssembly.Memory
  _initialize():void
  studioLiveStart(rate:number,model:number,colour:number,vibrato:number,glide:number,release:number,gain:number,attack:number):number
  studioMidi(status:number,a:number,b:number,range:number):void
  studioBend(channel:number,memberDelta:number,managerDelta:number):void
  studioGesture(channel:number,key:number,bendDelta:number,pressure:number,slide:number):void
  studioBlock(length:number,stereo?:number):number
}

// Each listening session owns its WASM state. The module is compiled on
// the UI side. Only initialisation may grow memory or create a buffer view.
class StudioLive extends AudioWorkletProcessor {
  private kernel:Kernel
  private samples:Float32Array
  private active=true
  private invalidBlock=new Error('Cannot render the voice output.')
  private count=0
  private manager:number
  private capture:boolean
  private piano:boolean
  private kit:boolean
  private keys=new Int16Array(16).fill(-1)
  private bends=new Int16Array(16)
  private pressures=new Uint8Array(16)
  private slides=new Uint8Array(16).fill(64)
  // Keep each sender's raw values, including the manager at 0 or 15.
  // The voice bank only sees the merged values on its member channels.
  private wheel=new Uint8Array(16)
  private expression=new Uint8Array(16).fill(127)
  private damper=new Uint8Array(16)
  private sostenuto=new Uint8Array(16)
  private soft=new Uint8Array(16)
  constructor({processorOptions}: {processorOptions:Options}) {
    super()
    const {wasm,model,colour,vibrato,glide,release,gain,manager,attack=0}=processorOptions
    this.manager=manager
    this.piano=model===12
    this.kit=model===14
    this.capture=processorOptions.capture
    const kernel=this.kernel=new WebAssembly.Instance(wasm).exports as Kernel
    kernel._initialize()
    if (!kernel.studioLiveStart(sampleRate,model,colour,vibrato,glide,release,gain,attack))
      throw Error('Cannot prepare the Studio voice.')
    const address=kernel.studioBlock(1)
    if (!address) throw Error('Cannot prepare the voice output.')
    this.samples=new Float32Array(kernel.memory.buffer,address,4096)
    this.port.onmessage=({data})=>{
      if (data===-1) {
        this.active=false
        this.port.close()
        return
      }
      this.midi(data & 255,(data>>8)&127,(data>>16)&127)
      if (++this.count===32) { this.port.postMessage(32); this.count=0 }
    }
    this.port.postMessage(0)
  }

  // Store pre-note member gestures until their strike. Once attached to
  // the key, a released or sustained note keeps its own final gesture.
  private gesture(ch:number) {
    if (this.keys[ch]>=0)
      this.kernel.studioGesture(ch,this.keys[ch],this.bends[ch],this.pressures[ch],this.slides[ch])
  }
  private clearGesture(ch:number) {
    this.bends[ch]=this.pressures[ch]=0
    this.slides[ch]=64
  }
  private route(ch:number,kind:number,a:number,b:number) {
    this.kernel.studioMidi((kind<<4)|ch,a,b,2)
    if (kind!==11) return
    if (a===120 || a===123) {
      this.keys[ch]=-1
      this.clearGesture(ch)
      // MidiTake ends the pedal along with the held notes on panic.
      this.kernel.studioMidi(176|ch,64,0,2)
    } else if (a===121) this.clearGesture(ch)
  }
  // Match StudioMidiRouting::sendControl. In particular, a second high
  // sostenuto source must not latch fingers struck after the first edge.
  private merge(ch:number,cc:number,source:Uint8Array) {
    const local=source[ch],global=source[this.manager]
    const value=cc===1 ? Math.min(127,global+local)
      : cc===11 ? Math.floor((global*local+63)/127)
      : cc===64 ? Math.max(global,local)
      : (global>=64 || local>=64 ? 127 : 0)
    this.kernel.studioMidi(176|ch,cc,value,2)
  }
  private zoneControl(ch:number,cc:number,value:number) {
    const manager=ch===this.manager
    const source=cc===1?this.wheel:cc===11?this.expression:cc===64?this.damper:
      cc===66?this.sostenuto:cc===67?this.soft:undefined
    if (source) {
      source[ch]=value
      if (!manager) this.merge(ch,cc,source)
      else for(let i=0;i<16;i++) if(i!==ch) this.merge(i,cc,source)
      return true
    }
    if (cc!==120 && cc!==121 && cc!==123) return false
    for (let i=0;i<16;i++) if (manager || i===ch) {
      this.damper[i]=this.sostenuto[i]=0
      if (cc===121) {
        this.wheel[i]=this.soft[i]=0
        this.expression[i]=127
      }
      if (i===this.manager) continue
      if (manager || cc!==121) this.route(i,11,cc,0)
      else {
        // Sending CC121 then restoring the manager would damp sustained
        // notes and re-latch the wrong chord. Leave global bend, pressure
        // and colour in the bank and reset only this finger's gesture.
        this.clearGesture(i)
        this.gesture(i)
        this.merge(i,1,this.wheel)
        this.merge(i,11,this.expression)
        this.merge(i,67,this.soft)
      }
      if (!manager) {
        this.merge(i,64,this.damper)
        this.merge(i,66,this.sostenuto)
      }
    }
    return true
  }
  private midi(status:number,a:number,b:number) {
    const ch=status&15,kind=status>>4
    if (this.manager<0) {
      // Hats share one choke group in the printed kit, even across
      // hardware and screen inputs. Only CC4 has a saved drum lane.
      if (this.kit) {
        if (!this.capture || kind===8 || kind===9 ||
            (kind===11 && (a===4 || a===120 || a===121 || a===123))) this.route(0,kind,a,b)
        return
      }
      // A recorded pattern shares its controller lanes. Broadcast screen
      // controls to split keyboards only during ordinary (non-MPE) takes.
      // Other instruments encode sustain locally in note lengths.
      if (this.capture && (kind===14 || kind===13 || kind===11 &&
          (a===1 || a===11 || a===67 || a===74 || (this.piano && (a===64 || a===66))))) {
        for (let i=0;i<16;i++) this.route(i,kind,a,b)
        return
      }
      this.route(ch,kind,a,b)
      if (this.capture && this.piano && kind===11 && (a===120 || a===123)) {
        // MidiTake clears the single damper lane, but the panic and its
        // sostenuto release belong only to the sending keyboard.
        for (let i=0;i<16;i++) if (i!==ch) this.kernel.studioMidi(176|i,64,0,2)
      }
      if (this.capture && kind===11 && a===121) {
        // Do not clear polyphonic pressure or channel-local holds.
        for (let i=0;i<16;i++) if (i!==ch) {
          this.kernel.studioMidi(224|i,0,64,2)
          this.kernel.studioMidi(176|i,11,127,2)
          this.kernel.studioMidi(176|i,1,0,2)
          this.kernel.studioMidi(176|i,67,0,2)
          this.kernel.studioMidi(176|i,74,64,2)
          this.kernel.studioMidi(208|i,0,0,2)
          if (this.piano) {
            this.kernel.studioMidi(176|i,64,0,2)
            this.kernel.studioMidi(176|i,66,0,2)
          }
        }
      }
      return
    }
    if (kind===11 && this.zoneControl(ch,a,b)) return
    // Manager bend stays on the channel. The native voice sums this with
    // its independent ±48 member gesture, including during release.
    if (ch===this.manager) {
      if (kind===14) {
        for (let i=0;i<16;i++) if (i!==ch) this.kernel.studioBend(i,0,b*128+a-8192)
        return
      }
      for (let i=0;i<16;i++) if (i!==ch) this.route(i,kind,a,b)
      return
    }
    if (kind===10 && this.keys[ch]===a) {
      this.pressures[ch]=b
      this.gesture(ch)
      return
    }
    if (kind===14 || kind===13 || kind===11 && a===74) {
      if (kind===14) this.bends[ch]=b*128+a-8192
      else if (kind===13) this.pressures[ch]=a
      else this.slides[ch]=b
      this.gesture(ch)
      return
    }
    this.route(ch,kind,a,b)
    if (kind===9 && b) {
      this.keys[ch]=a
      this.gesture(ch)
    } else if ((kind===8 || kind===9) && this.keys[ch]===a) {
      this.keys[ch]=-1
      this.clearGesture(ch)
    }
  }
  process(_inputs:Float32Array[][],outputs:Float32Array[][]) {
    if (!this.active) return false
    const out=outputs[0][0]
    const right=outputs[0][1]
    if (this.kernel.studioBlock(out.length,right?1:0)!==this.samples.byteOffset) throw this.invalidBlock
    for (let i=0;i<out.length;i++) out[i]=this.samples[i]
    // Two fixed 2048-frame planes live outside the offline sample arena.
    if(right)for(let i=0;i<right.length;i++)right[i]=this.samples[2048+i]
    return true
  }
}
registerProcessor('studio-live',StudioLive)
