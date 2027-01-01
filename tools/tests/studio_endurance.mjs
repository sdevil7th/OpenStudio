// Node 26. Exercise the portable live ABI without opening an audio device.
// node tools/tests/studio_endurance.mjs [seconds per voice] [--paced]
// Redirect stdout to a new JSONL log for an audit trail. Two complete passes
// run over all voices. Timing includes dispatch and may include OS preemption.
// The assertions cover signal and memory consistency only.
import {studioVoices} from '../../frontend/src/data/studioVoices.ts'
import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {strict as assert} from 'node:assert'
import {performance} from 'node:perf_hooks'

const args=process.argv.slice(2)
const paced=args.at(-1)==='--paced'
if(paced)args.pop()
const seconds=Number(args[0]??4)
if(args.length>1 || !Number.isInteger(seconds) || seconds<4 || seconds>3600 || seconds%4)
  throw Error('Use a multiple of 4 seconds between 4 and 3600 per voice, optionally followed by --paced.')
const rate=48000,frames=128,quantum=1000*frames/rate,blocks=seconds*rate/frames,cycles=2
const patch=[...studioVoices].sort((a,b)=>a.model-b.model)
assert.deepEqual(patch.map(p=>p.model),Array.from({length:18},(_,i)=>i+1))
const bytes=readFileSync(new URL('../../frontend/web/instruments/voices.wasm',import.meta.url))
const digest=createHash('sha256').update(bytes).digest('hex')
const wasm=new WebAssembly.Module(bytes)
assert.equal(WebAssembly.Module.imports(wasm).length,0)
const e=new WebAssembly.Instance(wasm).exports
e._initialize()
const initialBytes=e.memory.buffer.byteLength
function configure(p){assert.equal(e.studioLiveStart(rate,p.model,p.colour,p.vibrato,p.glide,p.release,p.gain,p.attack??0),1)}
configure(patch[0])
const addr=e.studioBlock(1,0), mem=e.memory.buffer, fixedBytes=mem.byteLength
assert(addr>0 && addr+4*4096<=fixedBytes)
const L=new Float32Array(mem,addr,frames), R=new Float32Array(mem,addr+2048*4,frames)
const LB=Buffer.from(mem,L.byteOffset,L.byteLength), RB=Buffer.from(mem,R.byteOffset,R.byteLength)
const stereo=new Set([2,12,13,14,16,17,18])
const waitWord=new Int32Array(new SharedArrayBuffer(4))
const clock=()=>performance.now()
const firstMs=Date.now(),cpu=process.cpuUsage(),start=clock()
let global=0,rebase=0,rebases=0,greatestGap=0,maxRss=0
const results=[],controller={},stats={}
const emit=record=>console.log(JSON.stringify(record))
// Keep bounded timing summaries. Values above 30 ms use the final bin.
// maxMs and the five slowest samples retain the full elapsed time.
const hist=()=>({count:0,sum:0,max:0,exceeded:0,bins:new Uint32Array(30001),largest:[]})
for(const name of ['kernel','includingQA','wakeLag','finishLag'])stats[name]=hist()
function observe(h,ms,model,pass,b){
 h.count++;h.sum+=ms;h.bins[Math.min(h.bins.length-1,Math.max(0,Math.trunc(ms*1000)))]++
 if(ms>quantum)h.exceeded++
 if(ms>h.max)h.max=ms
 if(h.largest.length<5||ms>h.largest[4].ms){
   h.largest.push({ms,model,pass,block:b,global,utc:new Date().toISOString()})
   h.largest.sort((a,b)=>b.ms-a.ms)
   if(h.largest.length>5)h.largest.length=5
 }
}
function snapshot(h){
 const result={count:h.count,meanMs:h.sum/h.count,maxMs:h.max,overQuantum:h.exceeded,slowest:h.largest}
 for(const p of [50,90,99,99.9,99.99]){
   let n=0
   for(let i=0;i<h.bins.length;i++){n+=h.bins[i];if(n>=p*h.count/100){result['p'+p+'us']=i;break}}
 }
 return result
}
function pace(target){
 if(!paced)return
 for(;;){
   const left=target-clock()
   if(left<=0)return
   Atomics.wait(waitWord,0,0,left)
 }
}
function midi(kind,ch,a,b=0){
 e.studioMidi(kind|ch,a,b,2)
 const id=kind===176?'cc'+a:kind.toString(16)
 controller[id]=(controller[id]??0)+1
}
// Four-second cells. Overlap repeated keys on two channels, change pedal
// ownership, exercise both bend limits, then check silence on final panic.
function events(model,b){
 const batch=Math.floor(b/1500),k=b%1500
 const ch=batch%16,other=(ch+9)%16
 const key=model===14?[49,54,58,69,70,73,74,81,79,63][batch%10]:model===9?40:60,alt=model===14?[46,46,46,46,46,46,46,80,78,62][batch%10]:key+12
 if(b===blocks-1){for(let c=0;c<16;c++)midi(176,c,120);return}
 switch(k){
  case 0:midi(176,ch,121);midi(176,other,121);midi(176,ch,67,batch%2?127:0);midi(144,ch,key,43+(batch*29+61)%85);break
  case 8:midi(160,ch,key,94);break
  case 33:midi(176,ch,74,99);break
  case 45:midi(208,ch,85);break
  case 59:midi(176,ch,1,64);break
  case 74:midi(176,ch,66,127);break
  case 68:if(model>=16){midi(176,ch,1,127);midi(176,ch,74,0)};break
  case 125:if(model>=16){midi(176,ch,1,0);midi(176,ch,74,127)};break
  case 75:if(model===14)midi(176,ch,4,batch*27%128);break
  case 130:if(model===14&&batch%2)midi(176,ch,4,127);break
  case 76:midi(144,ch,alt,89);break
  case 123:midi(224,ch,127,127);break
  case 168:midi(144,other,key,110);break
  case 203:midi(224,ch,0,64);break
  case 234:midi(176,other,64,127);break
  case 280:midi(128,ch,alt);break
  case 334:midi(128,ch,key);break
  case 349:midi(176,ch,11,79);break
  case 372:midi(128,other,key);break
  case 388:midi(144,other,alt,80);break
  case 411:midi(160,other,alt,34);break
  case 470:midi(128,other,alt);break
  case 501:midi(176,ch,66,0);break
  case 575:midi(176,other,64,0);break
  case 631:midi(176,ch,121);break
  case 639:midi(176,other,121);break
  case 650:midi(144,ch,key,127);break
  case 689:midi(144,other,alt,106);break
  case 786:midi(176,ch,64,78);break
  case 887:midi(176,ch,64,127);break
  case 991:midi(128,ch,key);break
  case 1047:midi(128,other,alt);break
  case 1175:midi(176,ch,64,0);break
  case 1250:midi(176,ch,123);midi(176,other,123);break
  case 1410:midi(176,ch,121);midi(176,other,121);break
 }
 if(k>=168 && k<=368 && k%4===0){
   const x=k===168?-8192:k===368?8191:Math.trunc((k-268)*81.91)
   e.studioGesture(other,key,x,(k*7)%128,(k*13)%128)
   controller.gesture=(controller.gesture??0)+1
 }
 if(k>=690 && k<=990 && k%5===0){
   const x=k===690?8191:k===990?-8192:Math.trunc((840-k)*54.6)
   e.studioBend(ch,x,x)
   e.studioBend(other,0,x)
   controller.bend=(controller.bend??0)+2
 }
}
const meta={type:'start',startUTC:new Date(firstMs).toISOString(),paced,node:process.version,digest,
 rate,frames,quantum,blocksPerModel:blocks,plannedSeconds:blocks*cycles*patch.length*frames/rate,
 initialBytes,fixedBytes,addr,stereoModels:[...stereo],imports:0}
emit(meta)
for(let pass=1;pass<=cycles;pass++)for(const p of patch){
 const model=p.model,h=createHash('sha256')
 configure(p)
 let peak=0,left=0,right=0,width=0,subnormals=0,maxCompute=0
 for(let b=0;b<blocks;b++,global++){
   const target=start+global*quantum+rebase
   pace(target)
   const t0=clock()
   events(model,b)
   const base=e.studioBlock(frames,1)
   const t1=clock()
   if(base!==addr||e.memory.buffer!==mem||mem.byteLength!==fixedBytes)throw Error('WASM memory moved or grew')
   for(let j=0;j<frames;j++){
     const x=L[j],y=R[j],ax=Math.abs(x),ay=Math.abs(y)
     if(!(ax<=1&&ay<=1))throw Error('Bad sample '+[pass,model,b,j,x,y])
     if((ax>0&&ax<1.1754943508222875e-38)||(ay>0&&ay<1.1754943508222875e-38))subnormals++
     if(b===blocks-1 && (ax!==0||ay!==0))throw Error('Panic left tails '+[model,b,j])
     left+=x*x;right+=y*y;width+=(x-y)*(x-y);peak=Math.max(peak,ax,ay)
   }
   h.update(LB);h.update(RB)
   const t2=clock()
   maxCompute=Math.max(maxCompute,t1-t0)
   observe(stats.kernel,t1-t0,model,pass,b)
   observe(stats.includingQA,t2-t0,model,pass,b)
   if(paced){
    observe(stats.wakeLag,t0-target,model,pass,b)
    observe(stats.finishLag,t2-target,model,pass,b)
    if(t0-target>100){rebases++;rebase+=t0-target;greatestGap=Math.max(greatestGap,t0-target)}
   }
 }
 const sha256=h.digest('hex')
 assert(left>1&&right>1,'silent output '+model)
 assert.equal(width>0,stereo.has(model),'width '+model)
 assert.equal(subnormals,0,'subnormals '+model)
 if(pass===2)assert.equal(sha256,results[model-1].sha256,'repeat '+model)
 const rss=process.memoryUsage().rss
 maxRss=Math.max(maxRss,rss)
 // Elapsed and over-budget counters are cumulative. Separate scheduler
 // and QA lag from the measured kernel plus event dispatch.
 const result={type:'patch',pass,model,name:p.name,sha256,peak,left,right,width,subnormals,maxCompute,rss,
  elapsed:(clock()-start)/1000,global,rebase,rebases,finishLate:paced?stats.finishLag.exceeded:null,kernelOver:stats.kernel.exceeded}
 results.push(result);emit(result)
}
pace(start+global*quantum+rebase)
const used=process.cpuUsage(cpu),wall=clock()-start
const end={type:'complete',pass:true,endUTC:new Date().toISOString(),wallMs:wall,elapsedDateMs:Date.now()-firstMs,cpuMs:(used.user+used.system)/1000,maxRss,
 global,totalFrames:global*frames,totalSamples:global*frames*2,fixedBytes:mem.byteLength,controller,rebase,rebases,greatestGap,
 stats:Object.fromEntries(Object.entries(stats).filter(([k,h])=>h.count).map(([k,h])=>[k,snapshot(h)]))}
if(paced)assert(wall>=meta.plannedSeconds*1000)
emit({...end,timing:'diagnostic_only',listening:'not_asserted'})
