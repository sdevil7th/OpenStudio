import { RATE, readFrames, type Source } from '../session'

export const maxPreview = 8 * RATE

// Fill just one short stereo span, reading one stem at a time. Both sides
// of A/B use the same gain, including when only the combined parts peak.
export async function fillPreview(buffer:AudioBuffer,audio:Source[],start:number,active:()=>boolean){
  const count=buffer.length
  if(!audio.length || audio.length>12 || count>maxPreview || count<1 || buffer.numberOfChannels!==2)
    throw Error('Choose up to eight seconds to compare.')
  const left=buffer.getChannelData(0),right=buffer.getChannelData(1)
  for(const part of audio){
    if(!active())return
    const planes=await readFrames(part,start,count)
    if(!active())return
    const a=planes[0],b=planes[1]??a
    for(let i=0;i<count;i++){
      left[i]+=a[i]
      right[i]+=b[i]
    }
  }
  let peak=1
  for(let i=0;i<count;i++)peak=Math.max(peak,Math.abs(left[i]),Math.abs(right[i]))
  if(!Number.isFinite(peak))throw Error('Invalid stem preview.')
  return peak
}

export type Side='input'|'parts'
export function startPreview(ctx:AudioContext,first:AudioBuffer,second:AudioBuffer|undefined,peak:number,end:()=>void) {
  const volume=.5/peak
  function voice(buffer:AudioBuffer,level:number){
    const player=ctx.createBufferSource()
    const gain=ctx.createGain()
    gain.gain.value=level
    player.buffer=buffer
    player.connect(gain).connect(ctx.destination)
    return {player,gain:gain.gain}
  }
  const a=voice(first,volume),b=second && voice(second,0)
  a.player.onended=end
  const when=ctx.currentTime+.04
  a.player.start(when)
  if(!b)return
  b.player.start(when)
  // Complementary short ramps allow rapid changes on one continuous
  // playback clock. Switching never rereads the file or restarts a part.
  return (side:Side)=>{
    const at=ctx.currentTime
    a.gain.setTargetAtTime(side==='input'?volume:0,at,.004)
    b.gain.setTargetAtTime(side==='parts'?volume:0,at,.004)
  }
}
