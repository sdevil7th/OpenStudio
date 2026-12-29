import {createRequire} from "node:module";
import {mkdir,readdir,readFile,writeFile} from "node:fs/promises";
import path from "node:path";
const require=createRequire(new URL("../frontend/package.json",import.meta.url));
const {chromium}=require("playwright");
const arg=name=>process.argv[process.argv.indexOf(name)+1];
const app=arg("--app"),output=arg("--output"),source=arg("--source"),port=arg("--port");
await mkdir(output,{recursive:true});
const asset=(await readdir(path.join(path.dirname(app),"webui/assets"))).find(n=>/^NativeBridge-.*\.js$/.test(n));
let browser,page,device;
const checks=[],errors=[],record=(name,ok)=>{checks.push({name,pass:ok});if(!ok)throw Error(name);};
const dialog=()=>page.getByRole("dialog",{name:/^(Dialogue & Dubbing|Speech & Voices)$/});
const btn=n=>dialog().getByRole("button",{name:n,exact:true});
const fld=n=>dialog().getByLabel(n,{exact:true});
function decodeWave(data) {
  let format,pcm;
  for(let i=12;i+8<=data.length;) {
    const tag=data.toString("ascii",i,i+4),size=data.readUInt32LE(i+4);
    if(tag==="fmt ")format=data.subarray(i+8,i+8+size);
    if(tag==="data")pcm=data.subarray(i+8,i+8+size);
    i+=8+size+(size%2);
  }
  if(!format||!pcm)throw Error("Incomplete WAV");
  const channels=format.readUInt16LE(2),rate=format.readUInt32LE(4),bits=format.readUInt16LE(14),bytes=bits/8;
  const type=format.readUInt16LE(0)===65534?format.readUInt16LE(24):format.readUInt16LE(0);
  if(![16,24,32].includes(bits)||(type!==1&&!(type===3&&bits===32)))throw Error("Unrecognized WAV encoding");
  return {rate,channels,frames:pcm.length/(channels*bytes),at(i,ch) {
    const offset=(i*channels+ch)*bytes;
    return type===3?pcm.readFloatLE(offset):pcm.readIntLE(offset,bytes)/(2**(bits-1));
  }};
}
try {
  for(let i=0;i<100&&!browser;i++){try{browser=await chromium.connectOverCDP("http://127.0.0.1:"+port);}catch{await new Promise(r=>setTimeout(r,200));}}
  if(!browser)throw Error("Native WebView did not connect");
  for(let i=0;i<100&&!page;i++){page=browser.contexts().flatMap(c=>c.pages()).find(p=>p.url().startsWith("https://juce.backend"));if(!page)await new Promise(r=>setTimeout(r,200));}
  if(!page)throw Error("Native app page missing");
  page.on("pageerror",e=>errors.push(e.message));
  await page.addLocatorHandler(page.getByRole("dialog",{name:"Recover an interrupted session",exact:true}),async d=>d.getByRole("button",{name:"Later",exact:true}).click());
  await page.waitForSelector('[aria-label="Main workspace"]',{timeout:45000});
  await page.locator('[data-qa="app-startup-loading"]').waitFor({state:"hidden"});
  await page.setViewportSize({width:1000,height:840});
  device=await page.evaluate(async({asset,source,output})=>{
    const mod=await import(document.querySelector('script[type="module"][src]').src);
    const store=Object.values(mod).find(v=>typeof v?.getState==="function"&&Array.isArray(v.getState()?.tracks));
    const bridge=Object.values(await import(new URL("./assets/"+asset,location.href).href)).find(v=>typeof v?.productionLibrary==="function");
    if(!store||!bridge?.isNative)throw Error("Native bridge missing");
    window.__adrQA={store,bridge};
    store.setState({autoBackupEnabled:false,showGettingStarted:false,inputProfileOnboardingSeen:true,projectName:"ADR acceptance",projectPath:output+"/adr.osproj"});
    const setup=(await bridge.getAudioDeviceSetup()).current;
    const s=store.getState();if(s.transport.loopEnabled)await s.toggleLoop();
    await s.importExternalMediaAtTimeline({filePath:source,startTime:0});
    await s.addTrack({id:"adr-mic",name:"ADR microphone",type:"audio",inputType:"mono",inputStartChannel:0});
    await s.seekTo(1);return {type:setup.audioDeviceType,input:setup.inputDevice,outputs:setup.numActiveOutputChannels,inputs:setup.numActiveInputChannels,sampleRate:setup.sampleRate,inputLatencySamples:setup.inputLatencySamples,running:setup.audioDeviceRunning};
  },{asset,source,output});
  record("real linked video imported",await page.evaluate(()=>window.__adrQA.store.getState().tracks.some(t=>t.linkedVideoOwner)));
  await page.getByRole("menuitem",{name:"View menu",exact:true}).click();await page.getByRole("menuitem",{name:"Dialogue & Dubbing…",exact:true}).click();
  await btn("New dialogue at cursor").click();
  await fld("Dialogue text").fill("One more take.");
  await btn("Open speech generation and vocal sources").click();await btn("Stay").click();
  record("Stay retains edited script",await fld("Dialogue text").inputValue()==="One more take.");
  await btn("Open speech generation and vocal sources").click();await btn("Save and continue").click();
  record("Speech receives the saved cue",await fld("Cue text").inputValue()==="One more take.");
  await btn("Dialogue & Dubbing").click();await fld("Dialogue text").fill("Discard this revision.");
  await btn("Open speech generation and vocal sources").click();await btn("Discard and continue").click();
  record("Discard opens speech on last saved script",await fld("Cue text").inputValue()==="One more take.");
  await btn("Dialogue & Dubbing").click();await fld("Dialogue text").fill("A retained draft.");
  await btn("Speech & Voices").click();record("Direct tab switch retains draft",await fld("Cue text").inputValue()==="A retained draft.");
  await btn("Dialogue & Dubbing").click();await btn("Discard draft").click();
  await dialog().getByText("Timing & review notes",{exact:true}).click();await fld("Dialogue end (seconds)").fill("2");await btn("Save dialogue cue").click();
  await dialog().getByText("Record dialogue to picture",{exact:true}).click();
  await fld("ADR input track").selectOption("adr-mic");await btn("Arm input track").click();
  await fld("Visual count-in (seconds)").fill("2");await fld("Performer or permission details").fill("Local device recording acceptance.");
  await page.screenshot({path:path.join(output,"record-setup.png")});
  record("audio input is running",device.running===true&&device.inputs>0);
  await btn("Record cue").click();
  await dialog().getByRole("status").filter({hasText:/Count-in/}).waitFor({timeout:8000});
  await dialog().getByRole("status").filter({hasText:"Take added to cue"}).waitFor({timeout:20000});
  const capture=await page.evaluate(async()=>{
    const {store,bridge}=window.__adrQA,s=store.getState(),cue=s.productionDocument.cues[0],voice=s.productionDocument.voices[0],info=await bridge.importMediaFile(voice.filePath);
    return {frames:Math.round(info.duration*info.sampleRate),rate:info.sampleRate,duration:cue.dialogue.takes[0].duration,retained:cue.dialogue.takes.length,timeline:s.tracks.find(t=>t.id==="adr-mic").clips.length};
  });
  record("captured exactly one second of device frames and one retained take",capture.frames===capture.rate&&capture.duration===1&&capture.retained===1&&capture.timeline===0);
  if(!await dialog().locator("summary").filter({hasText:"Recording takes"}).evaluate(el=>el.parentElement.open))await dialog().locator("summary").filter({hasText:"Recording takes"}).click();await btn("Accept ADR take 1").click();await btn("Place on timeline").click();
  const waitForCount = async expected => { await page.waitForFunction(n => { const s=window.__adrQA.store.getState();return s.tracks.flatMap(t=>t.clips).filter(c=>c.filePath===s.productionDocument.voices[0].filePath).length===n; },expected,{timeout:8000}); return true; };
  record("accepted take inserted once",await waitForCount(1));
  await btn("Undo").click();record("Undo removes inserted clip",await waitForCount(0));await btn("Redo").click();record("Redo restores one clip",await waitForCount(1));
  record("project saved",await page.evaluate(()=>window.__adrQA.store.getState().saveProject()));
  await btn("Close").click();record("saved cue and recording reopen",await page.evaluate(async output=>{const {store}=window.__adrQA;return await store.getState().loadProject(output+"/adr.osproj")&&store.getState().productionDocument.cues[0].dialogue.status==="approved";},output));
  const files=await page.evaluate(async output=>{
    const {store,bridge}=window.__adrQA,s=store.getState(),source=s.productionDocument.voices[0].filePath;
    const track=s.tracks.find(t=>t.clips.some(c=>c.filePath===source));
    if(!track || track.muted)throw Error("Inserted track not available after reopen");
    const render=async name=>{
      const filePath=output+"/"+name+".wav";
      const ok=await bridge.renderProject({source:"master",startTime:0,endTime:3,filePath,format:"wav",sampleRate:48000,bitDepth:32,channels:2,normalize:false,addTail:false,tailLength:0});
      if(!ok)throw Error("Native mix export failed");return filePath;
    };
    const withTake=await render("with-recording");
    await s.toggleTrackMute(track.id);
    try{return {source,withTake,withoutTake:await render("without-recording")};}
    finally{await store.getState().toggleTrackMute(track.id);}
  },output);
  const [input,mix,base]=await Promise.all([files.source,files.withTake,files.withoutTake].map(async f=>decodeWave(await readFile(f))));
  if(mix.rate!==48000||base.rate!==48000||input.rate!==48000||mix.frames!==144000||base.frames!==144000||input.frames!==48000)throw Error("Unexpected export range");
  let outside=0,xy=0,xx=0,yy=0;
  for(let i=0;i<mix.frames;i++)for(let ch=0;ch<2;ch++){
    const diff=mix.at(i,ch)-base.at(i,ch);
    if(i<input.rate||i>=2*input.rate){outside=Math.max(outside,Math.abs(diff));continue;}
    const sample=input.at(i-input.rate,Math.min(ch,input.channels-1));
    xx+=sample*sample;yy+=diff*diff;xy+=sample*diff;
  }
  const mixCheck={outside,correlation:xy/Math.sqrt(xx*yy),gain:xy/xx};
  record("exported mix adds the live recording only at the saved cue",outside<1e-6 && mixCheck.correlation>.99 && mixCheck.gain>.01);
  record("no uncaught frontend error",errors.length===0);
  await writeFile(path.join(output,"result.json"),JSON.stringify({checks,device,capture,mixCheck,errors,listening:"not_asserted",deadline:"deferred"},null,2));
  console.log(JSON.stringify({passed:checks.length,device,capture,mixCheck}));
  await page.evaluate(()=>window.__adrQA.bridge.quitApplication()).catch(e=>{if(!/closed|destroyed|disconnected/i.test(String(e)))throw e;});
} catch(e) {
  if(page){await page.screenshot({path:path.join(output,"failure.png")}).catch(()=>{});await writeFile(path.join(output,"body.txt"),await page.locator("body").innerText()).catch(()=>{});}
  await writeFile(path.join(output,"failure.json"),JSON.stringify({checks,device,errors,error:String(e)},null,2));throw e;
} finally { if(browser)await browser.close().catch(()=>{}); }
