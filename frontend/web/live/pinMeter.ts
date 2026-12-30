// The worklet reads only the pins selected for this take. No PCM leaves
// the audio thread. Keep a bounded, reusable accumulator for each window.
export class PinMeter {
  readonly peaks:Float32Array
  private frames=0
  constructor(private readonly width:number,private readonly pins:number[]){
    this.peaks=new Float32Array(pins.length)
  }
  add(channels:Float32Array[]){
    const block=channels[0]?.length
    if(!block || channels.length!==this.width) return 'invalid'
    for(let i=0;i<this.pins.length;i++){
      const source=channels[this.pins[i]-1]
      if(!source || source.length!==block) return 'invalid'
      let peak=this.peaks[i]
      for(let j=0;j<block;j++){
        const sample=Math.abs(source[j])
        if(!Number.isFinite(sample)) return 'invalid'
        if(sample>peak) peak=sample
      }
      this.peaks[i]=peak
    }
    this.frames+=block
    return this.frames>=4096?'ready':'more'
  }
  reset(){
    this.peaks.fill(0)
    this.frames=0
  }
}

// One rehearsal summarizes observed peaks only. An active neighbor could
// contain a second instrument, so never infer physical channel isolation.
export function comparePins(pins:number[],peaks:number[],expected?:number) {
  if(pins.length<2 || pins.length!==peaks.length) return
  const order=pins.map((pin,i)=>({pin,peak:peaks[i]})).sort((a,b)=>b.peak-a.peak)
  const [first,second]=order
  if(!first.peak) return 'No signal on these inputs. Check the cable and input gain.'
  const leader='Input '+first.pin
  if(expected!==undefined&&pins.includes(expected)){
    if(first.peak<.001)return 'All selected inputs peaked below −60 dBFS. Check the test signal and input gain.'
    if(first.peak>=1)return 'Clipping can hide differences. Lower the input gain and check again.'
    if(second.peak && 20*Math.log10(first.peak/second.peak)<1)
      return 'Inputs '+first.pin+' and '+second.pin+' peaked within 1 dB. Test one source at a time.'
    return expected===first.pin?leader+' had the highest peak, as expected.':
      'Expected input '+expected+'. '+leader+' had the highest peak. Check your cables and recording order.'
  }
  if(!second.peak) return leader+' was the only input with a signal.'
  const gap=20*Math.log10(first.peak/second.peak)
  return gap<1 ? 'Inputs '+first.pin+' and '+second.pin+' peaked within 1 dB. Try one source at a time.'
    : leader+' peaked '+Math.round(gap)+' dB above input '+second.pin+'.'
}
