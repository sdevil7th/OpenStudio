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
  private keys=new Int16Array(16).fill(-1)
  private bends=new Int16Array(16)
  private pressures=new Uint8Array(16)
  private slides=new Uint8Array(16).fill(64)
  private master=0
  private expression=127
  private zonePressure=0
  private zoneSlide=64
  private zoneWheel=0
  private zoneSoft=0
  constructor({processorOptions}: {processorOptions:Options}) {
    super()
    const {wasm,model,colour,vibrato,glide,release,gain,manager,attack=0}=processorOptions
    this.manager=manager
    this.piano=model===12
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
    } else if (a===121) {
      this.clearGesture(ch)
      if (this.master) this.kernel.studioBend(ch,0,this.master)
      if (this.expression!==127) this.kernel.studioMidi(176|ch,11,this.expression,2)
      if (this.zonePressure) this.kernel.studioMidi(208|ch,this.zonePressure,0,2)
      if (this.zoneSlide!==64) this.kernel.studioMidi(176|ch,74,this.zoneSlide,2)
      if (this.zoneWheel) this.kernel.studioMidi(176|ch,1,this.zoneWheel,2)
      if (this.zoneSoft) this.kernel.studioMidi(176|ch,67,this.zoneSoft,2)
    }
  }
  private midi(status:number,a:number,b:number) {
    const ch=status&15,kind=status>>4
    if (this.manager<0) {
      // A recorded pattern shares its controller lanes. Broadcast screen
      // controls to split keyboards only during ordinary (non-MPE) takes.
      // Other instruments encode sustain locally in note lengths.
      if (this.capture && (kind===14 || kind===13 || kind===11 &&
          (a===1 || a===11 || a===67 || a===74 || (this.piano && (a===64 || a===66))))) {
        for (let i=0;i<16;i++) this.route(i,kind,a,b)
        return
      }
      this.route(ch,kind,a,b)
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
    // Manager bend stays on the channel. The native voice sums this with
    // its independent ±48 member gesture, including during release.
    if (ch===this.manager) {
      if (kind===14) {
        this.master=b*128+a-8192
        for (let i=0;i<16;i++) if (i!==ch) this.kernel.studioBend(i,0,this.master)
        return
      }
      if (kind===11 && a===121) {
        this.master=this.zonePressure=this.zoneWheel=this.zoneSoft=0
        this.expression=127
        this.zoneSlide=64
      }
      if (kind===13) this.zonePressure=a
      if (kind===11 && a===74) this.zoneSlide=b
      if (kind===11 && a===1) this.zoneWheel=b
      if (kind===11 && a===67) this.zoneSoft=b
      if (kind===11 && a===11) this.expression=b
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
