// Offline stereo 48 kHz only. 400 ms K-weighted blocks at 100 ms hops.
// The fractional-delay bank is the same Blackman sinc design as the
// desktop BuiltInPeakReconstruction, evaluated at fourfold sample rate.
const taps=48
const bank=[.25,.5,.75].map(phase=>{
  const c=Float64Array.from({length:taps},(_,k)=>{
    const x=k-24+phase
    const a=Math.PI*x/24
    return Math.sin(Math.PI*x)/(Math.PI*x)*(.42+.5*Math.cos(a)+.08*Math.cos(2*a))
  })
  const sum=c.reduce((a,b)=>a+b)
  return c.map(v=>v/sum)
})
class Weight {
  a=0;b=0;c=0;d=0
  process(x:number){
    const y=1.53512485958697*x+this.a
    this.a=-2.69169618940638*x+1.69065929318241*y+this.b
    this.b=1.19839281085285*x-.73248077421585*y
    const z=y+this.c
    this.c=-2*y+1.99004745483398*z+this.d
    this.d=y-.99007225036621*z
    return z*z
  }
}
const powerDb=(power:number)=>-0.691+10*Math.log10(power)
const amplitudeDb=(value:number)=>20*Math.log10(value)
export class MasterMeter {
  private l=new Weight()
  private r=new Weight()
  private hl=new Float32Array(2*taps)
  private hr=new Float32Array(2*taps)
  private pos=0
  private peak=0
  private block=0
  private count=0
  private hops=new Float64Array(4)
  private energies:number[]=[]
  private reconstruct(left:number,right:number){
    const {hl,hr}=this
    const pos=this.pos=(this.pos+taps-1)%taps
    hl[pos]=hl[pos+taps]=left
    hr[pos]=hr[pos+taps]=right
    this.peak=Math.max(this.peak,Math.abs(left),Math.abs(right))
    for(let j=0;j<bank.length;j++){
      const c=bank[j]
      let a=0,b=0
      for(let k=0;k<taps;k++){a+=c[k]*hl[pos+k];b+=c[k]*hr[pos+k]}
      this.peak=Math.max(this.peak,Math.abs(a),Math.abs(b))
    }
  }
  read(left:number,right:number){
    if(!Number.isFinite(left)||!Number.isFinite(right)) throw Error('Cannot measure a non-finite audio sample.')
    this.reconstruct(left,right)
    this.block+=this.l.process(left)+this.r.process(right)
    if(++this.count%4800===0){
      this.hops[(this.count/4800-1)%4]=this.block
      this.block=0
      if(this.count>=19200)this.energies.push((this.hops[0]+this.hops[1]+this.hops[2]+this.hops[3])/19200)
    }
  }
  finish(){
    for(let i=0;i<taps;i++)this.reconstruct(0,0)
    const mean=(above:number)=>{
      let total=0,n=0
      for(const energy of this.energies)if(powerDb(energy)>above){total+=energy;n++}
      return n?powerDb(total/n):undefined
    }
    const absolute=mean(-70)
    return {integrated:absolute===undefined?undefined:mean(Math.max(-70,absolute-10)),
      peakDb:this.peak>0?amplitudeDb(this.peak):undefined}
  }
}
