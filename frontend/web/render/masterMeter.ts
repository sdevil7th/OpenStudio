import {MasterMeter} from '../../src/utils/masterMeter'
import {waveHeader} from '../stream/containers'
export {MasterMeter}
export interface Delivery {goal?:number;ceiling:number;tail?:number}
export function deliveryGain(meter:MasterMeter,delivery:Delivery){
  const {integrated,peakDb}=meter.finish()
  if(!Number.isFinite(delivery.ceiling)||delivery.ceiling>0||delivery.ceiling< -6||
      (delivery.goal!==undefined&&(!Number.isFinite(delivery.goal)||delivery.goal< -24||delivery.goal> -8)))
    throw Error('Check the loudness and peak targets.')
  if(peakDb===undefined||peakDb< -80)throw Error('The mix is silent or too quiet to normalize safely.')
  const peak=delivery.ceiling-peakDb-.001
  const db=delivery.goal===undefined||integrated===undefined?peak:Math.min(peak,delivery.goal-integrated)
  return 10**(db/20)
}
// Check the finished WAV after 24-bit quantization in bounded chunks.
export async function readMaster(file:Blob,progress?:(fraction:number)=>void){
  // Only accept the canonical format emitted by writeAudio. A short payload
  // or a different sample format must not become a successful delivery check.
  const frames=(file.size-44)/6
  const bytes=new Uint8Array(await file.slice(0,44).arrayBuffer())
  if(!Number.isSafeInteger(frames)||frames<1||waveHeader(2,frames,24).some((v,i)=>v!==bytes[i]))
    throw Error('Expected a complete stereo 48 kHz 24-bit master.')
  const meter=new MasterMeter()
  let reported=-1
  for(let at=44;at<file.size;at+=6*32768){
    const bytes=new Uint8Array(await file.slice(at,at+6*32768).arrayBuffer())
    const pcm=(i:number)=>((bytes[i]|bytes[i+1]<<8|bytes[i+2]<<16)<<8>>8)/8388608
    for(let i=0;i<bytes.length;i+=6)meter.read(pcm(i),pcm(i+3))
    const done=at+bytes.length
    const percent=Math.floor(done*100/file.size)
    if(percent>reported && done<file.size){
      progress?.(done/file.size)
      reported=percent
    }
  }
  return meter.finish()
}
