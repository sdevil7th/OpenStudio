// Build finish_probe.cpp with C++17 or newer and pass the executable path.
// Run with Node 26 LTS or a newer Node that supports TypeScript type stripping.
import {spawnSync} from 'node:child_process'
import assert from 'node:assert/strict'
import {styles,preset,finishParameters,StereoFinish} from '../../frontend/src/utils/masterFinish.ts'
import {MasterMeter} from '../../frontend/src/utils/masterMeter.ts'

const settings=Object.keys(styles).map(style=>({...preset(style),hiss:50}))
const native=spawnSync(process.argv[2],[],{
  input:settings.map(t=>finishParameters(t,105.5).join(' ')).join('\n')+'\n',maxBuffer:16<<20
})
assert.equal(native.status,0,native.stderr?.toString())
const frames=96000
assert.equal(native.stdout.length,frames*2*4*settings.length)
settings.forEach((t,k)=>{
  const filter=new StereoFinish(t,105.5)
  let max=0
  for(let i=0;i<frames;i++){
    filter.sample(Math.fround(.33*Math.sin(.103*i)+.36*Math.cos(.021*i)),Math.fround(.58*Math.sin(.045*i)))
    const offset=4*(k*2*frames+i)
    max=Math.max(max,Math.abs(native.stdout.readFloatLE(offset)-filter.left),
      Math.abs(native.stdout.readFloatLE(offset+frames*4)-filter.right))
  }
  console.log(t.style,'maximum sample difference',max)
  assert(max<.00001)
})
// Independent reference for the shared desktop preview and file meters.
// Always feed identical stereo float samples to both implementations.
function compare(name,signal){
  const meter=new MasterMeter(),pcm=new Float32Array(48000*2*4)
  for(let i=0;i<pcm.length/2;i++){
    const fade=Math.min(1,i/4800,(pcm.length/2-i)/4800)
    const [left,right]=signal(i,i/48000)
    pcm[2*i]=left*fade
    pcm[2*i+1]=right*fade
    meter.read(pcm[2*i],pcm[2*i+1])
  }
  const result=spawnSync('ffmpeg',['-hide_banner','-f','f32le','-ar','48000','-ac','2','-i','pipe:',
    '-af','ebur128=peak=true','-f','null','-'],{input:Buffer.from(pcm.buffer)})
  assert.equal(result.status,0)
  const summary=result.stderr.toString().split('Summary:').pop()
  const lufs=Number(summary.match(/I:\s+(-?[\d.]+) LUFS/)[1])
  const peak=Number(summary.match(/Peak:\s+(-?[\d.]+) dBFS/)[1])
  const measured=meter.finish()
  console.log(name,measured,'FFmpeg',lufs,peak)
  assert(Math.abs(measured.integrated-lufs)<.1&&Math.abs(measured.peakDb-peak)<.1)
}
const sine=(f,t)=>Math.sin(Math.PI*.25+2*Math.PI*f*t)
for(const f of [37,997,1000,12000]) compare(f+' Hz',(_,t)=>{
  const x=sine(f,t)*.5
  return [x,x]
})
compare('right only',(_,t)=>[0,sine(880,t)*.3])
compare('opposite phases',(_,t)=>[sine(330,t)*.5,-sine(330,t)*.5])
compare('absolute gate',(_,t)=>[sine(440,t)*(t<2?.4:.00001),0])
compare('relative gate',(_,t)=>[sine(440,t)*(t<2?.4:.02),sine(330,t)*(t<2?.1:.01)])
compare('moving stereo levels',(_,t)=>[sine(550,t)*(.2+.19*Math.sin(t*7)),sine(900,t)*.25*Math.cos(t*3)])

// A second independent reference uses FFmpeg's high-order 16x resampler.
// Isolate the pulse away from the resampler's leading and trailing padding.
for(const [name,pulse] of [['overshoot',[.8,.8]],['asymmetric',[.24,-.7,-.8,.41,.4]],['full scale',[1]]]){
  const pcm=new Float32Array(4096)
  pcm.set(pulse,2000)
  const meter=new MasterMeter()
  for(const sample of pcm) meter.read(0,sample)
  const result=spawnSync('ffmpeg',['-hide_banner','-f','f32le','-ar','48000','-ac','1','-i','pipe:',
    '-af','aresample=768000:filter_size=128:cutoff=0.99','-f','f32le','pipe:'],{input:Buffer.from(pcm.buffer)})
  assert.equal(result.status,0,result.stderr?.toString())
  const samples=result.stdout
  assert.equal(samples.length,pcm.length*16*4)
  let max=0
  for(let i=0;i<samples.length;i+=4) max=Math.max(max,Math.abs(samples.readFloatLE(i)))
  const expected=20*Math.log10(max)
  const {peakDb}=meter.finish()
  console.log(name,peakDb,'FFmpeg 16x',expected)
  assert(Math.abs(peakDb-expected)<.15)
}
