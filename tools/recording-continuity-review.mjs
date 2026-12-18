import { createRequire } from "node:module";
import { open, readdir, rm, writeFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
const require = createRequire(new URL("../frontend/package.json", import.meta.url));
const { chromium } = require("playwright");
const args = Object.fromEntries(Array.from({length:(process.argv.length-2)/2}, (_, i) => process.argv.slice(2+i*2, 4+i*2)));
const output = args["--output"], which = args["--case"], inputId = "recording-continuity-input";
const project = path.join(output, "shared.osproj");
const report = {case:which, runs:[], events:[], errors:[], deadlineQualification:"deferred", analogueInput:"not asserted"};
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const write = () => writeFile(path.join(output, "report.json"), JSON.stringify(report,null,2));
const checkpoint = async (name, data) => { report.events.push({name, utc:new Date().toISOString(), data}); await write(); };
const time = () => performance.now();
let browser, page, original;
async function bounded(name, action, timeout=20000) {
  const start=time(); let timer;
  await checkpoint(name+" started");
  try {
    const value=await Promise.race([action(), new Promise((_, reject)=>{timer=setTimeout(()=>reject(Error(name+" timed out")),timeout);})]);
    await checkpoint(name+" returned",{ms:time()-start,result:value});
    return value;
  } finally { clearTimeout(timer); }
}
async function deviceSetup(value) {
  return page.evaluate(async value => {
    const b=window.captureQA.bridge;
    if(value && !await b.setAudioDeviceSetup({type:value.audioDeviceType, inputDevice:value.inputDevice,
      outputDevice:value.outputDevice, sampleRate:value.sampleRate, bufferSize:value.bufferSize})) throw Error("Device rejected requested settings");
    return (await b.getAudioDeviceSetup()).current;
  },value);
}
async function snapshot() {
  return page.evaluate(async () => {
    const {bridge,store}=window.captureQA, s=store.getState();
    const d=await bridge.getAudioDebugSnapshot();
    return {t:d.transportPosition, recording:d.transportRecording, playing:d.transportPlaying,
      callback:d.lastCallbackCounter, buffer:d.blockSize, xruns:d.audioDeviceXRunCount,
      lockMisses:d.recordingWriteLockMissCount,overflow:d.recordingWriterBufferOverflowCount,
      clips:d.playbackClipCount, zoom:s.pixelsPerSecond,x:s.scrollX,y:s.scrollY};
  });
}
async function runPreview() {
  const target=await page.evaluate(async () => {
    const {store}=window.captureQA, s=store.getState();
    const t=s.tracks.find(t=>t.name.toLowerCase().includes("gtr") && t.clips.length);
    if(!t) throw Error("No recorded guitar material");
    const lane=s.addAutomationLane(t.id,"volume","Review volume");
    s.applyAutomationEnvelopeEdit(t.id,lane,[{time:0,value:60/72},{time:400,value:60/72}],"Review envelope");
    s.setAutomationLaneRead(t.id,lane,true); s.setTrackAutomationRead(t.id,true);
    s.setAutomationAutoJoin(true); s.setAutomationWriteBehavior("latch");
    window.captureQA.preview={id:t.id,lane}; const at=t.clips[0].startTime+1;
    await s.seekTo(at); await s.play();
    return {name:t.name, id:t.id, at, lane};
  });
  const invoke=method=>page.evaluate(method=>{
    const {store,preview:p}=window.captureQA; const s=store.getState();
    switch(method) {
      case "enter":return s.beginAutomationPreview(p.id,p.lane);
      case "edit":return s.setAutomationPreviewValue(p.id,"volume",48/72);
      case "punch":return s.punchAutomationPreview();
      case "stop":return s.stop();
      case "cancel":return s.cancelAutomationPreview();
    }
  },method);
  const beats=[];
  let running=true;
  const heartbeat=(async()=>{while(running){const start=time();const sample=await snapshot();beats.push({...sample,roundTripMs:time()-start});await sleep(90);}})();
  try {
    for(const m of ["enter","edit","punch"]) {
      const result=await bounded("preview "+m,()=>invoke(m),9000);
      if(!result)throw Error("Rejected "+m);
      await sleep(200);
    }
    const held=await page.evaluate(()=>{const {bridge,preview}=window.captureQA;return bridge.getAutomationCurrentValue(preview.id,"volume");});
    await bounded("preview stop",()=>invoke("stop")); await bounded("preview cancel",()=>invoke("cancel"));
    const observed=await page.evaluate(()=>{const {store,preview:p}=window.captureQA,s=store.getState();return {
      join:s.automationJoinSession?.time, points:s.tracks.find(t=>t.id===p.id).automationLanes.find(l=>l.id===p.lane).points};});
    const recalled=await bounded("AutoJoin playback",()=>page.evaluate(async({at,join})=>{
      const {store,bridge,preview:p}=window.captureQA;
      await store.getState().seekTo(at);await store.getState().play();
      const deadline=performance.now()+5000;
      while(await bridge.getTransportPosition()<join+.25&&performance.now()<deadline)await new Promise(r=>setTimeout(r,40));
      const position=await bridge.getTransportPosition(), value=await bridge.getAutomationCurrentValue(p.id,"volume");
      const joined=store.getState().automationJoinSession===null;
      await store.getState().stop();store.getState().setAutomationAutoJoin(false);
      return {position,value,joined};
    },{at:target.at,join:observed.join}),10000);
    report.preview={target,held,observed,recalled,beats,passed:Math.abs(held+12)<1e-4&&observed.points.some(p=>Math.abs(p.value-48/72)<1e-6)
      &&recalled.joined&&recalled.position>=observed.join+.25&&Math.abs(recalled.value+12)<1e-4
      && Number.isFinite(observed.join)&&beats.some(b=>b.playing)&&beats.at(-1).callback>beats[0].callback};
  } finally {running=false;await heartbeat;}
}
async function writePressure(control) {
  const file=path.join(output,"competing-writes.tmp"), disk=await open(file,"wx");
  const block=Buffer.alloc(1024*1024,73);let writes=0;const start=time();
  try {while(control.active){await disk.write(block,0,block.length,(writes%16)*block.length);await disk.sync();++writes;await sleep(80);}}
  finally {await disk.close();await rm(file);}
  return {MiB:writes,seconds:(time()-start)/1000,maximumFileMiB:16};
}
async function runCapture(name, cycle, pressure) {
  const start=cycle?20.12525:3, length=cycle?4.001:125;
  const partialPunch=name==="punch-cycle";
  const inPoint=partialPunch?start+1+.25/48000:start;
  const outPoint=partialPunch?start+length-.2+.4/48000:start+length;
  const punchFrame=t=>Math.abs(t*48000-Math.round(t*48000))<1e-6?Math.round(t*48000):Math.ceil(t*48000);
  const captureFrames=punchFrame(outPoint)-punchFrame(inPoint);
  const beforeFiles=new Set(await readdir(output));
  const run={name,start,length,samples:[],begin:await snapshot()};report.runs.push(run);
  await page.evaluate(async({id,start,length,cycle,inPoint,outPoint})=>{
    const {store}=window.captureQA,s=store.getState();
    if(!s.tracks.some(t=>t.id===id))await s.addTrack({id,name:"Continuity reference",type:"audio",inputType:"stereo",inputStartChannel:0,inputChannelCount:2});
    for(const t of store.getState().tracks)if(t.armed!== (t.id===id)) await s.toggleTrackArmed(t.id);
    if(Boolean(store.getState().transport.loopEnabled)!==cycle)s.toggleLoop();
    if(cycle)s.setLoopRegion(start,start+length);
    if(!store.getState().transport.punchEnabled)s.togglePunch();
    s.setPunchRange(inPoint,outPoint);await s.seekTo(cycle?start+.75:start-1);
    store.setState({autoScrollDuringPlayback:false,showGettingStarted:false});
  },{id:inputId,start,length,cycle,inPoint,outPoint});
  const control={active:true},disk=pressure?writePressure(control):null;
  try {
    await bounded(name+" record",()=>page.evaluate(()=>window.captureQA.store.getState().record()),60000);
    const recovery=page.getByRole("dialog",{name:"Recover an interrupted session",exact:true});
    if(await recovery.isVisible()) {
      await recovery.getByRole("button",{name:"Later",exact:true}).click();
      await recovery.waitFor({state:"hidden"});
    }
    const box=await page.locator(".timeline-canvas-viewport").boundingBox();if(!box)throw Error("Timeline hidden");
    const point={x:box.x+box.width*.65,y:box.y+Math.min(100,box.height*.5)};
    // A modal can briefly survive the end of its exit animation. Verify hit ownership
    // before calling wheel events evidence, including if recovery discovery just finished.
    const later=page.getByRole("button",{name:"Later",exact:true});
    for(let n=0;n<20;n++) {
      if(await later.isVisible()) await later.click();
      if(await page.evaluate(({x,y})=>!!document.elementFromPoint(x,y)?.closest(".timeline-canvas-viewport"),point))break;
      await sleep(120);
    }
    await page.waitForFunction(({x,y})=>!!document.elementFromPoint(x,y)?.closest(".timeline-canvas-viewport"),point,{timeout:3000});
    run.wheelTarget=await page.evaluate(({x,y})=>document.elementFromPoint(x,y)?.outerHTML.slice(0,350),point);
    await page.mouse.move(point.x,point.y);
    let wraps=0,prev=start-2, step=0;
    const startWall=time();
    while(time()-startWall < (cycle?36:170)*1000) {
      const roundTrip=time(),s=await snapshot();s.roundTripMs=time()-roundTrip;
      run.samples.push(s);
      if(!s.recording)throw Error(name+" stopped early at "+s.t);
      if(cycle&&s.t<prev-1)++wraps;
      prev=s.t;
      if(cycle?(wraps>=4 && s.t>inPoint+.55):s.t>=start+length+.2) break;
      if(step%5===0) {
        const variant=(Math.floor(step/5)%4);
        const modifier=[null,"Shift","Control","Alt"][variant];
        if(modifier)await page.keyboard.down(modifier);
        try{await page.mouse.wheel(variant===0?140:0,(Math.floor(step/20)%2?-1:1)*170);}
        finally{if(modifier)await page.keyboard.up(modifier);}
      }
      if(++step%20===0)await write();
      await sleep(cycle?125:250);
    }
    run.wraps=wraps;
    await bounded(name+" stop",()=>page.evaluate(()=>window.captureQA.store.getState().stop()),45000);
    run.end=await snapshot();
    run.timeline=await page.evaluate(id=>window.captureQA.store.getState().tracks.find(t=>t.id===id).clips.map(c=>({
      name:c.name,start:c.startTime,duration:c.duration,offset:c.offset,path:c.filePath,takes:c.takes, comp:c.takeComp})),inputId);
    run.pcm=[];
    const files=(await readdir(output)).filter(f=>!beforeFiles.has(f)&&f.toLowerCase().endsWith(".wav")).sort();
    const active=run.timeline.find(t=>files.includes(path.basename(t.path))),timings=active?[...(active.takes??[]),active]:[];
    for(const [index,clip] of timings.entries()){
      const file=clip.filePath??clip.path;
      const count=Math.round(48000*clip.duration);
      const initialSkip=cycle&&!partialPunch&&index===0?36000:0;
      const expectedFrames=cycle&&index===timings.length-1?count:captureFrames-initialSkip;
      const expectedStart=punchFrame(inPoint)+initialSkip;
      const offset=Math.round(48000*clip.offset);
      const measured=spawnSync("python",[fileURLToPath(new URL("./check-recording-continuity.py",import.meta.url)),file,String(expectedStart),String(expectedFrames),
        ...(cycle?["--offset",String(offset),"--length",String(count)]:[])],{encoding:"utf8"});
      if(measured.status!==0)throw Error(measured.stderr);
      run.pcm.push(JSON.parse(measured.stdout));
    }
    const complete=run.pcm.filter(p=>p.passed);
    run.betweenTakeDeviceGaps=complete.slice(1).map((p,i)=>(p.firstDeviceCode-complete[i].lastDeviceCode-1+32768)%32768);
    run.viewportChanged=Object.fromEntries(["x","y","zoom"].map(key=>[key,new Set(run.samples.map(s=>s[key])).size>1]));
    run.expectedBetweenTakeGap=(Math.round(length*48000)-captureFrames)%32768;
    run.passed=complete.length>=(cycle?5:1)&&run.pcm.every(p=>p.passed)&&run.betweenTakeDeviceGaps.every(g=>g===run.expectedBetweenTakeGap)
      && (cycle || run.pcm.length===1) && run.begin.overflow===run.end.overflow && Object.values(run.viewportChanged).every(Boolean);
    if(cycle && active) {
      const saved=await bounded("cycle save/reopen/export",()=>page.evaluate(async({id,file})=>{
        const {store,bridge}=window.captureQA, proj=store.getState().projectPath;
        if(!await store.getState().saveProject()||!await store.getState().loadProject(proj))throw Error("Cycle recall failed");
        const clip=store.getState().tracks.find(t=>t.id===id)?.clips.at(-1);
        if(!clip)throw Error("No recalled cycle");
        const ok=await bridge.renderProject({source:"stem:"+id,startTime:clip.startTime,endTime:clip.startTime+clip.duration,
          filePath:file,format:"wav",sampleRate:48000,bitDepth:32,channels:2,normalize:false,addTail:false,tailLength:0,includedClipIds:[clip.id]});
        return {ok,offset:clip.offset, duration:clip.duration,alternateCount:clip.takes?.length??0};
      },{id:inputId,file:path.join(output,name+"-last-pass-export.wav")}),60000);
      run.recall=saved;
      const match=spawnSync("python",[fileURLToPath(new URL("./compare-cycle-export.py",import.meta.url)),
        path.join(output,name+"-last-pass-export.wav"),active.path,String(Math.round(saved.offset*48000))],{encoding:"utf8"});
      if(match.status!==0)throw Error(match.stderr);
      run.export=JSON.parse(match.stdout);
      run.passed=run.passed&&saved.ok&&saved.alternateCount===4&&saved.offset===active.offset
        &&run.export.passed&&run.export.frames===Math.round(saved.duration*48000);
    }
  } finally {control.active=false;if(disk)run.diskPressure=await disk;await write();}
}
try {
  const web=path.join(path.dirname(args["--app"]),"webui/assets");
  const asset=(await readdir(web)).find(f=>/^NativeBridge-.*\.js$/.test(f));
  for(let i=0;i<150&&!browser;i++){try{browser=await chromium.connectOverCDP("http://127.0.0.1:"+args["--port"]);}catch{await sleep(200);}}
  for(let i=0;i<150&&!page;i++){page=browser?.contexts().flatMap(c=>c.pages()).find(p=>p.url().startsWith("https://juce.backend"));if(!page)await sleep(200);}
  if(!page)throw Error("Packaged WebView missing");
  await page.waitForSelector('[aria-label="Main workspace"]',{timeout:60000});
  await page.locator('[data-qa="app-startup-loading"]').waitFor({state:"hidden",timeout:60000});
  await page.setViewportSize({width:1280,height:850});
  page.on("pageerror",e=>report.errors.push(e.message));
  await page.evaluate(async asset=>{
    const app=await import(document.querySelector('script[type="module"][src]').src);
    const store=Object.values(app).find(v=>typeof v?.getState==="function"&&Array.isArray(v.getState()?.tracks));
    const bridge=Object.values(await import(new URL("./assets/"+asset,location.href).href)).find(v=>typeof v?.productionLibrary==="function");
    if(!store||!bridge?.isNative)throw Error("Expected packaged native bridge");
    store.setState({autoBackupEnabled:false,showGettingStarted:false,inputProfileOnboardingSeen:true});
    window.captureQA={bridge,store};
  },asset);
  original=await deviceSetup();report.original=original;
  const target={...original,sampleRate:48000,bufferSize:256};report.device=await deviceSetup(target);
  if(!report.device.audioDeviceRunning||report.device.numActiveInputChannels<2||report.device.bufferSize!==256||report.device.sampleRate!==48000)throw Error("Unexpected device");
  await bounded("load project",()=>page.evaluate(async project=>{
    const {store}=window.captureQA;if(!await store.getState().loadProject(project))throw Error("Project load failed");
    const s=store.getState();return {tracks:s.tracks.length,clips:s.tracks.reduce((n,t)=>n+t.clips.length,0)};
  },project),90000);
  const actual=await deviceSetup();if(actual.sampleRate!==48000||actual.bufferSize!==256)report.device=await deviceSetup(target);
  for(const f of (which==="all"?["preview","cycle","punch-cycle","sustained"]: [which])){
    if(f==="preview")await runPreview();
    if(f==="cycle")await runCapture("cycle",true,false);
    if(f==="punch-cycle")await runCapture("punch-cycle",true,false);
    if(f==="sustained"){await runCapture("sustained",false,false);await runCapture("storage",false,true);}
  }
  report.passed=(!report.preview||report.preview.passed)&&report.runs.every(r=>r.passed);
} catch(error) {report.failure=String(error);console.error(error);}
finally {
  if(page&&original){
    try{await page.evaluate(async()=>{const {store}=window.captureQA;if(store.getState().transport.isPlaying)await store.getState().stop();});await deviceSetup(original);}
    catch(error){report.restoreError=String(error);}
    await page.evaluate(()=>window.captureQA.bridge.quitApplication()).catch(()=>{});
  }
  if(browser)await browser.close().catch(()=>{});
  await write();console.log(JSON.stringify({passed:report.passed,failure:report.failure,runs:report.runs.map(r=>[r.name,r.passed])}));
}
if(!report.passed||report.restoreError)process.exitCode=1;
