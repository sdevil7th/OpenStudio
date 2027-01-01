import {PinMeter} from './pinMeter'

declare class AudioWorkletProcessor { port:MessagePort }
declare function registerProcessor(name:string,processor:typeof PinProbe):void

class PinProbe extends AudioWorkletProcessor {
  private meter:PinMeter
  private started=false
  private retired=false
  private readonly width:number
  constructor({processorOptions:{pins,width}}:{processorOptions:{pins:number[];width:number}}){
    super()
    this.width=width
    this.meter=new PinMeter(width,pins)
  }
  process(inputs:Float32Array[][]){
    if(this.retired)return false
    if(!inputs[0]?.length && !this.started) return true
    this.started=true
    // A live MediaStream can retain its old settings after the audio graph
    // loses a channel. Never keep a calibrated patch for the wrong width.
    if(inputs[0]?.length!==this.width){
      this.retired=true
      this.port.postMessage('input-lost')
      return false
    }
    const status=this.meter.add(inputs[0])
    if(status==='invalid'){
      this.retired=true
      this.port.postMessage(null)
      return false
    }
    if(status==='ready'){
      this.port.postMessage(this.meter.peaks)
      this.meter.reset()
    }
    return true
  }
}
registerProcessor('studio-input-check',PinProbe)
