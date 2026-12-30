import { pitchHop, type Note } from './pitchRecipe'

// Mirrors the desktop distinction between slow drift and 3–8 Hz vibrato.
// The portable contour is sampled at 50 Hz. Run the smoother forward and
// backward so the displayed correction does not lead or lag the detection.
function smooth(input:number[], cutoff:number) {
  const alpha=1-Math.exp(-2*Math.PI*cutoff/50)
  const result=input.slice()
  for (let i=1;i<result.length;i++) result[i]=result[i-1]+(result[i]-result[i-1])*alpha
  for (let i=result.length-2;i>=0;i--) result[i]=result[i+1]+(result[i]-result[i+1])*alpha
  return result
}

export function contourShift(note:Note) {
  const raw=note.curve ?? [0]
  const low=smooth(raw,3), high=smooth(raw,8)
  return low.map((x,i)=>(
    (note.bend?.[i]??0) - (note.drift??0)/100*x + ((note.vibrato??100)/100-1)*(high[i]-x)
  )/100)
}

const limit = (n:number)=>Math.max(-6,Math.min(6,n))
export function displayedCurve(n:Note,strength:number) {
  const adjust=contourShift(n)
  return adjust.map((delta,i)=>n.midi+(n.curve?.[i]??0)/100 +
    (n.bypass?0:limit(n.target-n.midi+delta)*strength/100))
}

// Stereo-linked pitch marks for edited contours. Accumulate source and
// target periods independently, then align each target to its nearest source
// mark. Retain just the active marks while traversing the output samples.
export function moveContour(n:Note,strength:number,planes:Float32Array[],rate:number) {
  const input=n.curve!, adjust=contourShift(n), length=n.stop-n.start
  const sample=(data:number[],at:number)=>{
    const x=Math.max(0,Math.min(data.length-1,(at+(n.phase??0))/pitchHop))
    const left=Math.floor(x)
    return data[left]+((data[left+1]??data[left])-data[left])*(x-left)
  }
  const period=(at:number,tuned:boolean)=>{
    const shift=tuned ? limit(n.target-n.midi+sample(adjust,at))*strength/100 : 0
    return (rate/440)*2**((69-n.midi-sample(input,at)/100-shift)/12)
  }
  const blend=(n.blend??10)*rate/1000
  const maxRadius=Math.ceil((rate/440)*2**((69-n.midi+12)/12)*1.5)
  const marks:{at:number;delta:number;radius:number}[]=[]
  const source=planes.map(plane=>plane.slice(n.start,n.stop))
  let before=0, after=period(0,false), target=0, head=0
  for (let i=0;i<length;i++) {
    while (target<=i+maxRadius) {
      while (after < target) {
        before=after
        after+=period(before,false)
      }
      const origin=target-before<after-target ? before : after
      marks.push({at:target,delta:origin-target,radius:period(origin,false)*1.5})
      target+=period(target,true)
    }
    while (head<marks.length && marks[head].at<i-maxRadius) head++
    if (head>=128) { marks.splice(0,head); head=0 }
    let norm=0,left=0,right=0
    for (let j=head;j<marks.length;j++) {
      const mark=marks[j], distance=(i-mark.at)/mark.radius
      if (Math.abs(distance)>=1) continue
      const at=i+mark.delta, pos=Math.floor(at)
      if (pos<0 || pos+1>=length) continue
      const weight=0.5+0.5*Math.cos(Math.PI*distance)
      const part=at-pos
      left+=weight*(source[0][pos]*(1-part)+source[0][pos+1]*part)
      if (source[1]) right+=weight*(source[1][pos]*(1-part)+source[1][pos+1]*part)
      norm+=weight
    }
    if (norm<=0.001) continue
    const mix=blend ? Math.min(1,i/blend,(length-i-1)/blend) : 1
    planes[0][n.start+i]=source[0][i]+mix*(left/norm-source[0][i])
    if (source[1]) planes[1][n.start+i]=source[1][i]+mix*(right/norm-source[1][i])
  }
}
