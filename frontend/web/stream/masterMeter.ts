// One measurement contains the most recent 15 completed 20 ms windows.
// Keep it outside peak reset and copy the readings into the existing meter
// message. This is a sample meter, not a true peak or BS.1770 loudness meter.
const bins=15, windowSize=960
export const extraReadings=7
export class MasterMeter {
  private readonly sums=new Float64Array(bins*3)
  private peakL=0
  private peakR=0
  private high=0
  private over=0
  private window=0
  private processed=0
  private slot=0
  private ll=0
  private rr=0
  private lr=0
  private l2=0
  private r2=0
  private both=0

  read(l:number,r:number) {
    const left=Math.abs(l),right=Math.abs(r)
    this.peakL=Math.max(this.peakL,left)
    this.peakR=Math.max(this.peakR,right)
    this.high=Math.max(this.high,left,right)
    if(left>1||right>1) this.over++
    this.ll+=l*l
    this.rr+=r*r
    this.lr+=l*r
    if(++this.window!==windowSize) return
    const i=this.slot, history=this.sums
    this.l2+=this.ll-history[i]
    this.r2+=this.rr-history[i+1]
    this.both+=this.lr-history[i+2]
    history[i]=this.ll
    history[i+1]=this.rr
    history[i+2]=this.lr
    this.window=this.ll=this.rr=this.lr=0
    this.slot=(i+3)%history.length
    this.processed=Math.min(bins*windowSize,this.processed+windowSize)
  }
  publish(packet:Float32Array) {
    const i=packet.length-extraReadings
    packet[i]=this.peakL
    packet[i+1]=this.peakR
    packet[i+2]=Math.sqrt(Math.max(0,this.l2)/Math.max(this.processed,1))
    packet[i+3]=Math.sqrt(Math.max(0,this.r2)/Math.max(this.processed,1))
    packet[i+4]=this.l2>1e-10 && this.r2>1e-10 ?
      Math.min(1,Math.max(-1,this.both/Math.sqrt(this.l2*this.r2))) : 0
    packet[i+5]=this.high
    packet[i+6]=this.over
    this.peakL=this.peakR=0
  }
}
