// Use original IFCASL and UCSB references in the real OpenStudio WebView.
// --conversation also plays the supplied picture and exports a local stock-voice dub.
import {createHash} from "node:crypto";
import {createReadStream} from "node:fs";
import {createRequire} from "node:module";
import {appendFile,copyFile,mkdir,readFile,readdir,writeFile} from "node:fs/promises";
import path from "node:path";
import {movieDialogueEditor} from "./movie-dialogue-review.mjs";

const {chromium}=createRequire(new URL("../frontend/package.json",import.meta.url))("playwright");
const arg=n=>process.argv[process.argv.indexOf(n)+1];
const output=arg("--output"),dir=arg("--fixtures"),source=arg("--source"),app=arg("--app");
const hash=bytes=>createHash("sha256").update(bytes).digest("hex");
async function fileHash(file) {
  const digest=createHash("sha256");
  for await(const block of createReadStream(file))digest.update(block);
  return digest.digest("hex");
}
const movieHash="078c50195568a24e9ce294abb80dd0a01f0d359c97e1fefff114812cef46e5b2";
const fixtures=[
  ["L1German","64b1de8b445a9298d57f914ed7ed559537f0d267c79b8cb9b308904f8fee92f9","e1c79929b515e0a3dae6daf681cf4ffb1847c6b3fa885b3831c59f01b7516a03"],
  ["L1French","24d55b98d112f662f3e6cd8fdaa81c50641e14235135ac1ff8cac11e8499fbcb","30b7e7ff5a97673df26039b4848055b21918b65303cc90ce3900fa43327c0e71"],
];
await mkdir(output,{recursive:true});
const people=[];
for(const [name,audioHash,tierHash] of fixtures){
  const file=path.join(dir,name+"-SpeakingGerman.wav");
  const raw=await readFile(file.replace(/\.wav$/,".TextGrid"));
  if(hash(raw)!==tierHash || hash(await readFile(file))!==audioHash)throw Error("Reference identity mismatch for "+name);
  const encoding=raw[0]===255?"utf-16le":raw[0]===254?"utf-16be":"utf-8";
  const wordTier=new TextDecoder(encoding).decode(raw).split('name = "WordTier"')[1].split("item [")[0];
  const words=[...wordTier.matchAll(/intervals \[\d+\]:\s*xmin = ([\d.]+)\s*xmax = [\d.]+\s*text = "([^"]*)"/g)]
    .filter(m=>m[2] && m[2]!=="#").map(m=>({word:m[2],at:Number(m[1])}));
  if(words.length!==10)throw Error("Incomplete human WordTier");
  const staged=path.join(output,name+"-reference.wav");
  await copyFile(file,staged);
  people.push({name,file:staged,audioHash,words,start:people.length?3.8:3});
}
const checks=[],errors=[];
const check=(name,pass,evidence)=>{checks.push({name,pass,evidence});if(!pass)throw Error(name);console.log(name);};
let browser,page;

async function wordFields(field,name) {
  const word=field(name+" word"), input=field(name+" word start on timeline (seconds)");
  const values=[];
  const count=await word.locator("option").count();
  for(let i=0;i<count;i++){
    await word.selectOption(String(i));
    const value=await input.inputValue();
    values.push(value===""?null:Number(value));
  }
  return values;
}

async function verifyRecordingForm({dialog,select,button,field,expand}) {
  await select(1);
  const addRecording=async()=>{await expand("Recording takes");await expand("Add recording file or selected clip");};
  await addRecording();
  const defaultRight=await field("Recording usage right").inputValue();
  await field("Take recording label").fill("French actor private rehearsal");
  await field("Recording usage right").selectOption("licensed");
  await field("Recording source / permission details").fill("This test recording right applies only to the French actor.");
  check("completed recording form belongs to the current character",await button("Add take from file").isEnabled());
  await select(0);await addRecording();
  check("switching characters resets label, permission details and recording right",
    !await field("Take recording label").inputValue()&&!await field("Recording source / permission details").inputValue()
    &&defaultRight!=="licensed"&&await field("Recording usage right").inputValue()===defaultRight);
  check("new character cannot attach using the previous character’s entries",
    await button("Add take from file").isDisabled()&&await button("Add selected audio clip as take").isDisabled());
  await field("Take recording label").fill("German actor own take");
  check("a new label alone cannot reuse the prior character’s permission statement",await button("Add take from file").isDisabled());
  const evidence="German actor test recording for this cue.";
  await field("Recording usage right").selectOption("permission");
  await field("Recording source / permission details").fill(evidence);
  const restore=await page.evaluateHandle(file=>{
    const {bridge}=window.__actualVideo,previous=bridge.showOpenDialog;
    bridge.showOpenDialog=async()=>file;
    return ()=>{bridge.showOpenDialog=previous;};
  },people[0].file);
  try{
    await button("Add take from file").click();
    await page.waitForFunction(()=>window.__actualVideo.store.getState().productionDocument.cues[0].dialogue.takes.length===2);
  }finally{await restore.evaluate(f=>f());await restore.dispose();}
  check("Add take imports the private WAV with only the active character’s rights",await page.evaluate(({file,evidence})=>{
    const doc=window.__actualVideo.store.getState().productionDocument;
    const take=doc.cues[0].dialogue.takes[1],voice=doc.voices.find(v=>v.id===take.voiceId);
    return doc.cues[1].dialogue.takes.length===1&&take.label==="German actor own take"&&voice.filePath===file
      &&voice.rights==="permission"&&voice.evidence===evidence;
  },{file:people[0].file,evidence}));
  await button("Undo").click();
  await page.waitForFunction(()=>{const d=window.__actualVideo.store.getState().productionDocument;return d.voices.length===2&&d.cues.every(c=>c.dialogue.takes.length===1);});
  check("one Undo removes the newly attached take and its generated source entry",true);
  await field("Take recording label").fill("Delayed German selection");
  await field("Recording source / permission details").fill(evidence);
  const beforePicker=await page.evaluate(()=>JSON.stringify(window.__actualVideo.store.getState().productionDocument));
  const late=await page.evaluateHandle(()=>{
    const qa=window.__actualVideo,previous=qa.bridge.showOpenDialog;
    qa.bridge.showOpenDialog=()=>new Promise(resolve=>{qa.finishFilePicker=resolve;});
    return ()=>{qa.bridge.showOpenDialog=previous;delete qa.finishFilePicker;};
  });
  try{
    await button("Add take from file").click();
    await page.waitForFunction(()=>typeof window.__actualVideo.finishFilePicker==="function");
    await select(1);
    await page.evaluate(file=>window.__actualVideo.finishFilePicker(file),people[0].file);
    await dialog.getByRole("alert").filter({hasText:/project or cue changed during file selection/i}).waitFor();
    check("late file selection after a cue switch changes neither character nor either source",
      await page.evaluate(prev=>JSON.stringify(window.__actualVideo.store.getState().productionDocument)===prev,beforePicker));
  }finally{await late.evaluate(f=>f());await late.dispose();}
  await select(0);
}

// The corpus marks starts of speech units. Interior word boundaries are not human labels.
const englishExamples=[
    {name:"Lynne",file:"SBC001.wav",sha:"ae064903bc11aab659d308f6b8bf8ff3e3109869dd0a17eee2fbe7259b5717d0",offset:42.84,duration:2.08,start:3,
      text:"and stuff like that but I mean I'm not like",anchors:[[0,42.84],[4,43.66],[7,44.20]]},
    {name:"Kathy",file:"SBC004.wav",sha:"63a4a5fa973b5dc075f5f0c6ed64589d81b606cea40d441c5a78df6b13897c96",offset:948.92,duration:1.8,start:3.4,
      text:"but you don't put one with one You put like",anchors:[[0,948.92],[7,950.27],[9,950.57]]}
];

async function openEnglishRecordings({open,select,button},cases) {
  for(const row of cases){
    row.path=path.resolve(dir,"..",row.file);
    if(await fileHash(row.path)!==row.sha)throw Error("Changed reference window in "+row.file);
  }
  await button("Close").click();
  await page.evaluate(cases=>{
    const store=window.__actualVideo.store,d=store.getState().productionDocument;
    const cues=cases.map(row=>({id:"cue-"+row.name,kind:"speech",voiceId:"voice-"+row.name,text:row.text,start:row.start,end:row.start+row.duration+.1,
      dialogue:{characterId:"character-"+row.name,language:"en",notes:"",status:"recorded",accepted:null,
        takes:[{id:"take-"+row.name,label:row.name,voiceId:"voice-"+row.name,offset:row.offset,duration:row.duration}]}}));
    store.setState({productionCueId:cues[0].id,productionDocument:{...d,cues,characters:cases.map(x=>({id:"character-"+x.name,name:x.name,language:"en"})),
      voices:cases.map(x=>({id:"voice-"+x.name,name:x.name,rights:"permission",filePath:x.path,evidence:"Private software evaluation of UCSB research recordings."}))}});
  },cases);
  await open();await select(0);
}

async function requestPair({button,field,expand}) {
  await expand("Overlapping speakers");
  await field("Each take contains only its assigned speaker").check();
  await button("Review speaker timings").click();
  const apply=button("Apply both timings");
  await apply.waitFor({timeout:150000});
  return apply;
}

async function reviewEnglishWindows(editor) {
  const {field,button}=editor;
  const cases=englishExamples;
  await openEnglishRecordings(editor,cases);
  const apply=await requestPair(editor);
  const timeline=[];
  for(const row of cases){
    const choose=field(row.name+" word"),input=field(row.name+" word start on timeline (seconds)");
    for(const [index,anchor] of row.anchors){
      await choose.selectOption(String(index));
      const estimated=Number(await input.inputValue()),reference=row.start+anchor-row.offset;
      timeline.push({speaker:row.name,index,estimated,reference,errorMs:Math.round(1000*(estimated-reference))});
    }
    const at=Number(await input.inputValue());
    await button("Seek "+row.name+" word").click();
    await page.waitForFunction(at=>Math.abs(window.__actualVideo.store.getState().transport.currentTime-at)<.0001,at);
  }
  const order=key=>timeline.toSorted((a,b)=>a[key]-b[key]).map(r=>r.speaker+r.index).join("|");
  check("two human estimates preserve cross-speaker picture ordering at all six labelled speech unit starts",order("estimated")===order("reference"),timeline);
  await apply.click();
  await page.waitForFunction(()=>window.__actualVideo.store.getState().productionDocument.cues.every(c=>c.dialogue.takes[0].alignment));
  const maps=await page.evaluate(()=>window.__actualVideo.store.getState().productionDocument.cues.map(c=>c.dialogue.takes[0].alignment));
  for(const [i,row] of cases.entries()){
    const map=maps[i];
    check(row.name+" timing is bound to the original recording, source window, language and script",map.sourceSha256===row.sha&&map.text===row.text&&map.language==="en"
      &&map.words.length===10&&map.sourceStartFrame===Math.round(row.offset*map.sourceSampleRate)&&map.sourceFrameCount===Math.round(row.duration*map.sourceSampleRate));
  }
  check("corpus recordings stay out of the video arrangement",await page.evaluate(()=>window.__actualVideo.store.getState().tracks.every(t=>t.clips.every(c=>!/(SBC001|SBC004)\.wav$/i.test(c.filePath??"")))));
}

async function reviewConversation(editor) {
  const {button,field,select,expand,open}=editor;
  // This script and its three human-labelled landmarks are fixed across runs.
  const row={name:"Harold",file:"SBC002.wav",sha:"e6fa26ba15da98d8bc244755d0d2027d66abf3b02e5b81c5424f57f3ead8a990",
    offset:277.08,duration:3.6,start:3,text:"I went out one morning and I saw it all around and it was like on the back bumper of the Honda",
    anchors:[[0,277.08],[5,277.93],[11,278.78]]};
  const other=englishExamples[1];
  await openEnglishRecordings(editor,[row,other]);
  await expand("Recording takes");await expand("Word timing");
  const original=await page.evaluate(()=>JSON.stringify(window.__actualVideo.store.getState().productionDocument));
  await button("Review conversational timing").click();
  const oneApply=button("Apply word timings");
  await oneApply.waitFor({timeout:150000});
  const oneProposal=await wordFields(field,row.name);
  check("ordinary single-take review proposes words and requires its remaining starts",
    oneProposal.some(Number.isFinite)&&oneProposal.includes(null)&&await oneApply.isDisabled(),{oneProposal});
  await button("Discard review").click();
  check("discarding single-take suggestions leaves the project untouched",
    await page.evaluate(()=>JSON.stringify(window.__actualVideo.store.getState().productionDocument))===original);
  const apply=await requestPair(editor);
  const proposed=await wordFields(field,row.name);
  check("single take and overlapping-cue review return the same word proposals",JSON.stringify(proposed)===JSON.stringify(oneProposal));
  const landmarks=row.anchors.map(([i,sourceAt])=>({index:i,reference:row.start+sourceAt-row.offset,proposed:proposed[i]}));
  const index=landmarks.find(v=>v.index>0&&v.proposed!==null)?.index??proposed.findIndex(Number.isFinite);
  const missing=proposed.findIndex(at=>at===null);
  check("previously refused conversational take has recording-based proposals and editable gaps",index>=0&&missing>=0
    &&proposed.length===row.text.split(" ").length&&await apply.isDisabled(),{proposed,landmarks});
  const complete=await wordFields(field,other.name);
  check("complete reference lane retains its full independently recognized phrase",complete.length===10&&complete.every(Number.isFinite));
  const word=field(row.name+" word"),input=field(row.name+" word start on timeline (seconds)");
  await word.selectOption(String(missing));
  check("an unsupported word has no seekable time",await input.inputValue()===""&&await button("Seek "+row.name+" word").isDisabled());
  await word.selectOption(String(index));
  await button("Seek "+row.name+" word").click();
  const wanted=proposed[index];
  await page.waitForFunction(t=>Math.abs(window.__actualVideo.store.getState().transport.currentTime-t)<.0001,wanted);
  check("proposed word seeks to its position on the supplied video timeline",true,{index,wanted});

  // Exercise editor entry for unresolved words. The interim values are deliberate
  // test-editor input, never used as reference labels or alignment results.
  const marks=[...proposed];
  for(let i=0;i<marks.length;i++){
    if(marks[i]!==null)continue;
    const end=marks.findIndex((v,j)=>j>i&&v!==null);
    const stop=end<0?row.start+row.duration:marks[end],first=i;
    const from=first?marks[first-1]:row.start, count=(end<0?marks.length:end)-first;
    for(let j=0;j<count;j++){
      const at=from+(stop-from)*(j+1)/(count+1);
      marks[first+j]=at;
      await word.selectOption(String(first+j));await input.fill(String(at));
    }
    i=first+count-1;
  }
  check("completing every missing start enables one Apply",await apply.isEnabled());
  await apply.click();
  const takeMaps=()=>page.evaluate(()=>window.__actualVideo.store.getState().productionDocument.cues
    .map(c=>({partial:c.dialogue.takes[0].manualWordTiming??null,complete:c.dialogue.takes[0].alignment??null})));
  await page.waitForFunction(()=>window.__actualVideo.store.getState().productionDocument.cues[0].dialogue.takes[0].manualWordTiming);
  const saved=await takeMaps(), mixed=saved[0].partial;
  check("the committed map retains the recording identity and separates suggestions from editorial marks",
    mixed.sourceSha256===row.sha&&mixed.sourceStartFrame===Math.round(row.offset*mixed.sourceSampleRate)
    &&mixed.starts.every((at,i)=>Math.abs(at+row.start-marks[i])<1e-6)
    &&mixed.suggestions.words.length===proposed.filter(Number.isFinite).length
    &&mixed.suggestions.words.every(s=>proposed[s.index]!==null&&Math.abs(s.at+row.start-proposed[s.index])<1e-6)
    &&saved[1].complete.sourceSha256===other.sha);
  await button("Undo").click();
  await page.waitForFunction(()=>window.__actualVideo.store.getState().productionDocument.cues.every(c=>!c.dialogue.takes[0].manualWordTiming&&!c.dialogue.takes[0].alignment));
  await button("Redo").click();
  await page.waitForFunction(()=>window.__actualVideo.store.getState().productionDocument.cues[0].dialogue.takes[0].manualWordTiming);
  check("one Undo and Redo restore the full and mixed maps",JSON.stringify(saved)===JSON.stringify(await takeMaps()));
  await button("Close").click();
  const project=path.join(output,"conversational-review.osproj");
  const {saveAndReopen}=movieDialogueEditor(page,output,check);
  await saveAndReopen(project);
  check("suggested and explicitly completed starts retain provenance through project recall",JSON.stringify(saved)===JSON.stringify(await takeMaps()));
  await open();await select(0);await expand("Recording takes");await expand("Word timing");
  await field("Recorded word").selectOption(String(index));await button("Locate word").click();
  await button("Video & Export").click();
  await page.waitForFunction(at=>{const f=document.querySelector("[data-video-frame-time]");return f?.naturalWidth>0&&Math.abs(Number(f.dataset.videoFrameTime)-at)<1/60+.00001;},wanted);
  check("recalled conversational mark displays the matching picture frame",true,{wanted});
  check("source-only master renders before the stock dub is inserted",await page.evaluate(filePath=>window.__actualVideo.bridge.renderProject({
    source:"master",startTime:0,endTime:24.15,filePath,format:"wav",sampleRate:48000,bitDepth:32,channels:2,
    normalize:false,addTail:false,tailLength:0}),path.join(output,"reference-source.wav")));
  const {verifyDubDelivery}=await import("./actual-video-dub-delivery.mjs");
  await verifyDubDelivery(page,output,check,wanted);
  check("corpus audio stays out of the export arrangement",await page.evaluate(()=>{
    const s=window.__actualVideo.store.getState(),sources=new Set(s.productionDocument.voices.filter(v=>!v.speech).map(v=>v.filePath));
    return s.tracks.every(t=>t.clips.every(c=>!sources.has(c.filePath)));
  }));
}
try{
  for(let i=0;i<100&&!browser;i++)try{browser=await chromium.connectOverCDP("http://127.0.0.1:"+arg("--port"));}catch{await new Promise(r=>setTimeout(r,200));}
  if(!browser)throw Error("Native WebView unavailable.");
  for(let i=0;i<100&&!page;i++){
    page=browser.contexts().flatMap(c=>c.pages()).find(p=>p.url().startsWith("https://juce.backend"));
    if(!page)await new Promise(r=>setTimeout(r,200));
  }
  if(!page)throw Error("Missing packaged app.");
  page.on("pageerror",e=>errors.push(e.message));
  await page.addLocatorHandler(page.getByRole("dialog",{name:"Recover an interrupted session",exact:true}),d=>d.getByRole("button",{name:"Later",exact:true}).click());
  await page.waitForSelector('[aria-label="Main workspace"]');
  await page.locator('[data-qa="app-startup-loading"]').waitFor({state:"hidden"});
  await page.setViewportSize({width:1440,height:1000});
  const bridgeFile=(await readdir(path.join(path.dirname(app),"webui/assets"))).find(n=>/^NativeBridge-.*\.js$/.test(n));
  const projectFile=path.join(output,"manual-overlap.osproj");
  const imported=await page.evaluate(async({source,projectFile,bridgeFile,people})=>{
    const store=Object.values(await import(document.querySelector('script[type="module"][src]').src)).find(v=>typeof v?.getState==="function"&&Array.isArray(v.getState()?.tracks));
    const bridge=Object.values(await import(new URL("./assets/"+bridgeFile,location.href).href)).find(v=>typeof v?.productionLibrary==="function");
    if(!store||!bridge?.isNative)throw Error("Native bridge required");
    window.__actualVideo={store,bridge};
    store.setState({autoBackupEnabled:false,showGettingStarted:false,inputProfileOnboardingSeen:true,projectPath:projectFile,projectName:"Manual dialogue timing"});
    await store.getState().importExternalMediaAtTimeline({filePath:source,startTime:0});
    const picture=store.getState().tracks.find(t=>t.linkedVideoOwner)?.clips[0];
    if(!picture)throw Error("No linked picture after import");
    const voices=[],characters=[],cues=[];
    for(const p of people){
      const info=await bridge.importMediaFile(p.file);
      if(!info?.duration || !info.sampleRate)throw Error("Native recording import failed");
      const voiceId="voice-"+p.name;
      voices.push({id:voiceId,name:p.name,filePath:p.file,rights:"permission",evidence:"Local IFCASL research demonstration sample used for private workflow verification."});
      characters.push({id:p.name,name:p.name,language:"de"});
      cues.push({id:"cue-"+p.name,text:p.words.map(w=>w.word).join(" "),kind:"speech",voiceId,start:p.start,end:p.start+info.duration+.15,
        dialogue:{characterId:p.name,language:"de",notes:"",status:"recorded",accepted:null,takes:[{id:"take-"+p.name,label:p.name,voiceId,offset:0,duration:info.duration}]}});
    }
    store.setState({selectedClipId:picture.id,selectedClipIds:[picture.id],productionCueId:cues[0].id,productionDocument:{...store.getState().productionDocument,cues,voices,characters}});
    return {file:picture.linkedVideo.filePath,duration:picture.duration};
  },{source,projectFile,bridgeFile,people});
  check("original picture and two distinct isolated sources",imported.file===source&&Math.abs(imported.duration-24.15)<.001&&people[0].audioHash!==people[1].audioHash);
  const {dialog,button,field,expand,checkNarrow}=movieDialogueEditor(page,output,check);
  const open=async()=>{await page.getByRole("menuitem",{name:"View menu",exact:true}).click();await page.getByRole("menuitem",{name:"Dialogue & Dubbing…",exact:true}).click();};
  const select=i=>page.getByLabel("Dialogue cue sheet",{exact:true}).getByRole("button").nth(i).click();
  const takeMaps=()=>page.evaluate(()=>window.__actualVideo.store.getState().productionDocument.cues.map(c=>c.dialogue.takes[0].manualWordTiming??null));
  await open();
  if(process.argv.includes("--conversation")){
    await button("Video & Export").click();
    await page.evaluate(async()=>{const s=window.__actualVideo.store.getState();await s.seekTo(.5);await s.play();});
    try {
      await page.waitForFunction(()=>{const frame=document.querySelector("[data-video-frame-time]");return frame?.naturalWidth>0
        &&Number(frame.dataset.videoFrameTime)>.9&&window.__actualVideo.store.getState().transport.isPlaying;},undefined,{timeout:10000});
      const deviceTime=await page.evaluate(()=>window.__actualVideo.bridge.getTransportPosition());
      check("supplied picture plays from its linked soundtrack on the configured audio device",Number.isFinite(deviceTime)&&deviceTime>.8,{deviceTime});
    }finally{await page.evaluate(()=>window.__actualVideo.store.getState().pause());}
    await button("Dialogue & Dubbing").click();
  }
  await verifyRecordingForm({dialog,select,button,field,expand});
  await expand("Overlapping speakers");
  const before=await page.evaluate(()=>JSON.stringify(window.__actualVideo.store.getState().productionDocument));
  await field("Each take contains only its assigned speaker").check();
  await button("Review speaker timings").click();
  const apply=button("Apply both timings");
  await apply.waitFor({timeout:150000});
  const verifiedGerman=await wordFields(field,people[0].name);
  const uncertainGerman=await wordFields(field,people[1].name);
  check("independently recognized German speaker keeps all ten timings when the other recording is ambiguous",
    verifiedGerman.length===10&&verifiedGerman.every(Number.isFinite)&&uncertainGerman.length===10
    &&uncertainGerman.every(at=>at===null)&&await apply.isDisabled(),{verifiedGerman,uncertainGerman});
  check("uncommitted pair review leaves both characters and project unchanged",await page.evaluate(old=>JSON.stringify(window.__actualVideo.store.getState().productionDocument)===old,before));
  await button("Discard review").click();
  await field("Each take contains only its assigned speaker").check();
  await button("Mark words manually").click();
  await apply.waitFor();
  for(const person of people) {
    const word=field(person.name+" word"),input=field(person.name+" word start on timeline (seconds)");
    for(let i=0;i<person.words.length;i++){
      await word.selectOption(String(i));
      if(await input.inputValue()!=="")throw Error("Unreviewed manual start was prefilled");
    }
    check(person.name+" starts with all ten times blank",await apply.isDisabled());
  }
  for(const person of people){
    const word=field(person.name+" word"),input=field(person.name+" word start on timeline (seconds)");
    for(const [i,mark] of person.words.entries()){
      await word.selectOption(String(i));
      const at=person.start+mark.at;
      if(i===0){
        await page.evaluate(t=>window.__actualVideo.store.getState().seekTo(t),at);
        await button("Mark "+person.name+" word at playhead").click();
        check(person.name+" playhead mark advances to word two",await word.inputValue()==="1");
      }else{
        await input.fill(String(at));
      }
    }
  }
  check("both complete manual rows enable one Apply",await apply.isEnabled());
  await checkNarrow(apply.locator("xpath=ancestor::details[1]"),"manual-word-review",apply);
  const privateFile=people[1].file,original=await readFile(privateFile);
  try{
    await appendFile(privateFile,Buffer.from([0]));
    await apply.click();
    await dialog.getByRole("alert").filter({hasText:/changed|identity|match|modified/i}).waitFor();
    check("changed second file blocks both manual writes",(await takeMaps()).every(v=>v===null));
  }finally{await writeFile(privateFile,original);}
  await apply.click();
  await page.waitForFunction(()=>window.__actualVideo.store.getState().productionDocument.cues.every(c=>c.dialogue.takes[0].manualWordTiming));
  const saved=await takeMaps();
  for(const [index,person] of people.entries()){
    const map=saved[index];
    const maxError=Math.max(...person.words.map((w,i)=>Math.abs(w.at-map.starts[i])));
    check(person.name+" retains all ten human word onsets and its own source identity",map.characterId===person.name && map.sourceSha256===person.audioHash&&map.language==="de"&&maxError<=1/44100,{maxError});
  }
  await button("Undo").click();
  await page.waitForFunction(()=>window.__actualVideo.store.getState().productionDocument.cues.every(c=>!c.dialogue.takes[0].manualWordTiming));
  await button("Redo").click();
  await page.waitForFunction(()=>window.__actualVideo.store.getState().productionDocument.cues.every(c=>c.dialogue.takes[0].manualWordTiming));
  check("single Undo and Redo restore the pair together",JSON.stringify(saved)===JSON.stringify(await takeMaps()));
  await button("Close").click();
  check("save and reopen both character maps",await page.evaluate(async file=>{const s=window.__actualVideo.store;return await s.getState().saveProject()&&await s.getState().loadProject(file);},projectFile)&&JSON.stringify(saved)===JSON.stringify(await takeMaps()));
  await open();
  for(const [i,person] of people.entries()){
    await select(i);await expand("Recording takes");await expand("Word timing");
    await dialog.getByText("Manually marked on the picture timeline",{exact:true}).waitFor();
    await field("Recorded word").selectOption("2");
    await button("Locate word").click();
    const wanted=person.start+person.words[2].at;
    await page.waitForFunction(at=>Math.abs(window.__actualVideo.store.getState().transport.currentTime-at)<.0001,wanted);
    await button("Video & Export").click();
    await page.waitForFunction(at=>{const frame=document.querySelector("[data-video-frame-time]");return frame?.naturalWidth>0&&Math.abs(Number(frame.dataset.videoFrameTime)-at)<1/60+.00001;},wanted);
    check(person.name+" individual word seek displays the expected picture time",true,{timeline:wanted});
    await button("Dialogue & Dubbing").click();
  }
  await select(1);
  await field("Dialogue text").fill("Ein anderes Skript.");
  await button("Save dialogue cue").click();
  await expand("Recording takes");await expand("Word timing");
  await dialog.getByRole("status").filter({hasText:/saved script, language or speaker has changed/i}).waitFor();
  check("changed script hides stale times and prevents locating them",!await button("Locate word").isVisible()&&JSON.stringify(saved)===JSON.stringify(await takeMaps()));
  await reviewEnglishWindows({open,select,button,field,expand});
  if(process.argv.includes("--conversation"))await reviewConversation({open,select,button,field,expand});
  check("source video and private references unchanged",await fileHash(source)===movieHash&&(await Promise.all(people.map(async p=>await fileHash(p.file)===p.audioHash))).every(Boolean));
  check("no uncaught WebView errors",!errors.length);
  const binaries={};
  for(const [name,file] of Object.entries({app,frontend:path.join(path.dirname(app),"webui","index.html"),
    worker:path.join(path.dirname(app),"scripts","dialogue_alignment.py"),wordReview:path.join(path.dirname(app),"scripts","dialogue_alignment_review.py")})){
    binaries[name]=await fileHash(file);
  }
  await writeFile(path.join(output,"result.json"),JSON.stringify({checks,errors,binaries,sourceSha256:movieHash,deadline:"deferred"},null,2));
  console.log(JSON.stringify({passed:checks.length,marks:people.reduce((n,p)=>n+p.words.length,0)}));
  await page.evaluate(()=>window.__actualVideo.bridge.quitApplication()).catch(()=>{});
}catch(error){
  if(page){await page.screenshot({path:path.join(output,"failure.png")}).catch(()=>{});await writeFile(path.join(output,"body.txt"),await page.locator("body").innerText()).catch(()=>{});}
  await writeFile(path.join(output,"failure.json"),JSON.stringify({checks,errors,error:String(error)},null,2));
  throw error;
}finally{if(browser)await browser.close().catch(()=>{});}
