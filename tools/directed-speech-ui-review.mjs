import {createRequire} from "node:module";
import {createHash} from "node:crypto";
import {mkdir,readdir,readFile,writeFile} from "node:fs/promises";
import path from "node:path";
const {chromium}=createRequire(new URL("../frontend/package.json",import.meta.url))("playwright");
const arg=name=>process.argv[process.argv.indexOf(name)+1];
const output=arg("--output"),app=arg("--app"),port=arg("--port");
await mkdir(output,{recursive:true});
const asset=(await readdir(path.join(path.dirname(app),"webui/assets"))).find(n=>/^NativeBridge-.*\.js$/.test(n));
const hash=data=>createHash("sha256").update(data).digest("hex");
function stockPcm(buffer) {
 if(buffer.toString("ascii",0,4)!=="RIFF" || buffer.toString("ascii",8,12)!=="WAVE") throw Error("Expected a stock voice WAV");
 let mono16=false;
 for(let at=12;at+8<=buffer.length;){
   const size=buffer.readUInt32LE(at+4),end=at+8+size,id=buffer.toString("ascii",at,at+4);
   if(end>buffer.length) throw Error("Incomplete stock voice WAV");
   if(id==="fmt " && size>=16)mono16=buffer.readUInt16LE(at+8)===1&&buffer.readUInt16LE(at+10)===1&&buffer.readUInt16LE(at+22)===16;
   if(id==="data"){
     if(!mono16 || size%2) throw Error("Expected mono 16-bit PCM in the stock voice timing fixture");
     return buffer.subarray(at+8,end);
   }
   at=end+(size%2);
 }
 throw Error("Missing stock voice PCM");
}
function quietSeconds(pcm,rate,start,end) {
 const width=Math.round(rate*.01);
 let longest=0,current=0;
 for(let frame=Math.floor(start*rate);frame+width<=Math.floor(end*rate);frame+=width){
   let energy=0;
   for(let i=0;i<width;i++)energy+=pcm.readInt16LE((frame+i)*2)**2;
   current=Math.sqrt(energy/width)<32.768?current+width:0;
   longest=Math.max(current,longest);
 }
 return longest/rate;
}
const stockWords=process.argv.includes("--stock-words");
const script=stockWords?"We lead and lead again.":"The lead pipe.",description="An original synthetic adult voice. Speak softly, with a worried, hesitant delivery.";
const remaining=process.argv.includes("--remaining-languages"),multi=remaining||process.argv.includes("--multilingual");
const examples=remaining?[
  {id:"de",language:"de-DE",name:"German",text:"Der Zug kommt morgen."},
  {id:"fr",language:"fr-FR",name:"French",text:"Le train part demain."},
  {id:"it",language:"it-IT",name:"Italian",text:"La porta è aperta."},
  {id:"pt",language:"pt-PT",name:"Portuguese",text:"O jardim está aberto."},
  {id:"ru",language:"ru-RU",name:"Russian",text:"Завтра мы едем домой."},
  {id:"ko",language:"ko-KR",name:"Korean",text:"문 앞에서 만나요."},
  {id:"zh",language:"zh-CN",name:"Chinese",text:"我们在桥边见。"},
]:[{id:"es",language:"es-ES",name:"Spanish",text:"Buenos días."},{id:"ja",language:"ja-JP",name:"Japanese",text:"おはようございます。"}];
let page,browser,owned;
const checks=[],errors=[];
const check=(name,pass)=>{checks.push({name,pass});if(!pass)throw Error(name);};
const dlg=()=>page.getByRole("dialog",{name:"Speech & Voices",exact:true}),btn=n=>dlg().getByRole("button",{name:n,exact:true}),field=n=>dlg().getByLabel(n,{exact:true});
const lib=(action,options={})=>page.evaluate(({action,options})=>window.__directedQA.bridge.productionLibrary(action,options),{action,options});
try {
 for(let i=0;i<100&&!browser;i++){try{browser=await chromium.connectOverCDP("http://127.0.0.1:"+port);}catch{await new Promise(r=>setTimeout(r,200));}}
 if(!browser)throw Error("Native WebView missing");
 for(let i=0;i<100&&!page;i++){page=browser.contexts().flatMap(c=>c.pages()).find(p=>p.url().startsWith("https://juce.backend"));if(!page)await new Promise(r=>setTimeout(r,200));}
 if(!page)throw Error("Native app page missing");page.on("pageerror",e=>errors.push(e.message));
 await page.waitForSelector('[aria-label="Main workspace"]');await page.locator('[data-qa="app-startup-loading"]').waitFor({state:"hidden"});
 const recovery=page.getByRole("dialog",{name:"Recover an interrupted session",exact:true});
 if(await recovery.waitFor({state:"visible",timeout:3500}).then(()=>true,()=>false)){
   await recovery.getByRole("button",{name:"Later",exact:true}).click();await recovery.waitFor({state:"hidden"});
 }
 const projectId=await page.evaluate(async({asset,output,script,examples,cueEnd})=>{
  const store=Object.values(await import(document.querySelector('script[type="module"][src]').src)).find(v=>typeof v?.getState==="function"&&Array.isArray(v.getState()?.tracks));
  const bridge=Object.values(await import(new URL("./assets/"+asset,location.href).href)).find(v=>typeof v?.productionLibrary==="function");
  if(!bridge?.isNative||!store)throw Error("Missing native bridge");window.__directedQA={store,bridge};
  store.setState({autoBackupEnabled:false,showGettingStarted:false,inputProfileOnboardingSeen:true,projectPath:output+"/directed.osproj",
    productionCueId:"speech",productionDocument:{...store.getState().productionDocument,cues:[{id:"speech",start:1,end:cueEnd,kind:"speech",voiceId:"",text:script,dialogue:{language:"en-US",status:"draft",characterId:"",notes:"",takes:[],accepted:null}}]}});
  if(examples)store.setState({productionCueId:examples[0].id,productionDocument:{...store.getState().productionDocument,cues:examples.map((ex,i)=>({
    id:ex.id,start:1+4*i,end:4+4*i,kind:"speech",voiceId:"",text:ex.text,dialogue:{language:ex.language,status:"draft",characterId:"",notes:"",takes:[],accepted:null}}))}});
  return store.getState().projectPersistentId;
 },{asset,output,script,examples:multi?examples:null,cueEnd:stockWords?4.5:5});
 await page.getByRole("menuitem",{name:"View menu",exact:true}).click();await page.getByRole("menuitem",{name:/^Speech & Voices/}).click();
 if(multi){
   const outputs=[],attempts=[],failures=[];
   const checkpoint=()=>writeFile(path.join(output,"progress.json"),JSON.stringify({attempts,outputs,failures,checks},null,2));
   if(remaining&&await readFile(path.join(output,"progress.json")).then(()=>true,()=>false))throw Error("Choose a fresh output folder to preserve the first attempts.");
   for(const ex of examples){
    try{
     await dlg().getByRole("button",{name:new RegExp(ex.text)}).click();
     await btn("Voice reference").click();
     if(!await btn("Check voice design setup").isVisible())await dlg().getByText("Design an original voice (optional)",{exact:true}).click();
     await btn("Check voice design setup").click();check(ex.name+" local model ready",(await lib("speechDesignStatus")).ready===true);
     await btn("Use saved cue as script").click();
     check(ex.name+" selected from saved cue",await field("Original voice language").inputValue()===ex.id);
     const label="Original "+ex.name+" acceptance "+Date.now();
     await field("Original voice name").fill(label);await field("Voice description").fill(description);
     attempts.push({id:ex.id,language:ex.name,script:ex.text,label});await checkpoint();
     await btn("Generate original voice sample").click();
     await field("I reviewed this original synthetic sample and its intended use").waitFor({timeout:240000});
     const sample=(await lib("speechDesignList")).samples.find(s=>s.label===label);
     check(ex.name+" exact original script, language and direction",sample?.endOfSpeech===true&&sample.language===ex.id
       &&sample.descriptionHash===hash(description)&&sample.scriptHash===hash(ex.text));
     const stale=await lib("speechDesignRetainCue",{projectId,designId:sample.id,sampleSha256:sample.sha256,
       descriptionHash:sample.descriptionHash,text:ex.text,language:ex.name==="French"?"German":"French"});
     check(ex.name+" rejects mismatched language",stale.success===false);
     await field("I reviewed this original synthetic sample and its intended use").check();
     await btn("Retain performance as cue take").click();
     await page.waitForFunction(id=>window.__directedQA.store.getState().productionDocument.voices.some(v=>v.design?.cueId===id),ex.id);
     const source=await page.evaluate(id=>window.__directedQA.store.getState().productionDocument.voices.find(v=>v.design?.cueId===id),ex.id);
     check(ex.name+" durable retained source",source.design.language===ex.id&&source.design.origin.sampleLanguage===ex.name
       &&source.design.text===ex.text&&source.design.origin.scriptHash===hash(ex.text)&&hash(await readFile(source.filePath))===sample.sha256);
     await btn("Delete design preview sample").click();
     await page.waitForFunction(async id=>!(await window.__directedQA.bridge.productionLibrary("speechDesignList",{})).samples.some(s=>s.id===id),sample.id);
     outputs.push({id:ex.id,language:ex.name,text:ex.text,path:source.filePath,sha256:sample.sha256,duration:sample.duration,rate:sample.sampleRate,origin:source.design.origin});
     await checkpoint();
    }catch(error){
      if(!remaining)throw error;
      failures.push({id:ex.id,language:ex.name,error:String(error)});await checkpoint();
    }
   }
   check("reopens every retained language-bound take",await page.evaluate(async ({output,retained})=>{
     const {store}=window.__directedQA,s=store.getState();
     return await s.saveProject() && await store.getState().loadProject(output+"/directed.osproj") &&
       store.getState().productionDocument.cues.every(c=>retained.includes(c.id)?c.dialogue.takes.length===1 &&
         store.getState().productionDocument.voices.some(v=>v.design?.language===c.id&&v.design?.text===c.text):!c.dialogue.takes.length);
   },{output,retained:outputs.map(t=>t.id)}));
   check("descriptions remain private",!(await readFile(path.join(output,"directed.osproj"),"utf8")).includes(description));
   check("no frontend exceptions",errors.length===0);
   await writeFile(path.join(output,"result.json"),JSON.stringify({checks,outputs,attempts,failures,subjectiveQuality:"not_asserted"},null,2));
   if(failures.length)throw Error(failures.length+" language cases failed; see result.json.");
 }else{
 await dlg().getByRole("button",{name:new RegExp(script)}).click();
 const voice=(await lib("speechVoices")).voices.find(v=>v.language==="en-US");if(!voice)throw Error("Installed US English voice required");
 await field("Installed speech voice").selectOption(voice.id);
 await dlg().getByText("Word pronunciation & pauses",{exact:true}).click();
 await field("Spoken word").selectOption("1");
 const results=[];
 for(const ipa of ["lɛd","liːd"]) {
  await field("IPA pronunciation").fill(ipa);
  check("generation waits for reviewed IPA "+ipa,!await btn("Generate saved speech cue").isEnabled());
  await btn("Apply word controls").click();await btn("Generate saved speech cue").click();
  let result;for(let i=0;i<100&&!result;i++){const history=await lib("speechHistory",{projectId});result=history.jobs.find(j=>j.state==="done"&&j.script?.wordCues?.[0].ipa===ipa);if(!result)await new Promise(r=>setTimeout(r,150));}
  check("stock retains IPA "+ipa,!!result&&result.text===script&&result.script.version===2&&result.script.wordCues[0].word==="lead"&&result.script.wordCues[0].occurrence===1);
  const wav=await readFile(result.filePath);check("stock WAV verified "+ipa,hash(wav)===result.sha256&&wav.length>1000);results.push(result);
 }
 const readings=await Promise.all(results.map(async r=>stockPcm(await readFile(r.filePath))));
 check("two requested IPA readings produce different PCM",!readings[0].equals(readings[1]));
 if(stockWords){
   const render=async pauseAfterMs=>{
     await btn("Generate saved speech cue").click();
     for(let i=0;i<100;i++){
       const history=await lib("speechHistory",{projectId});
       const result=history.jobs.find(j=>j.state==="done"&&j.script?.wordCues?.length===2&&j.script.wordCues[1].pauseAfterMs===pauseAfterMs);
       if(result)return result;
       await new Promise(r=>setTimeout(r,150));
     }
     throw Error("Missing generation with two word controls");
   };
   await field("Spoken word").selectOption("3");await field("IPA pronunciation").fill("lɛd");
   await btn("Apply word controls").click();
   const both=await render(undefined);
   check("two separate pronunciations on repeated lead",JSON.stringify(both.script.wordCues)===JSON.stringify([
     {word:"lead",occurrence:1,ipa:"liːd"},{word:"lead",occurrence:2,ipa:"lɛd"}
   ]));
   await field("Pause after word (ms)").fill("600");await btn("Apply word controls").click();
   const paused=await render(600);
   check("result WAV identity matches",hash(await readFile(paused.filePath))===paused.sha256);
   const onset=(r,w)=>r.wordOnsets?.find(e=>e.word.toLowerCase().replace(/[^a-z]/g,"")===w)?.at;
   const beforeDifference=onset(paused,"and")-onset(both,"and"),afterDifference=onset(paused,"again")-onset(both,"again");
   const quiet=async r=>quietSeconds(stockPcm(await readFile(r.filePath)),r.sampleRate,r.wordOnsets[3].at,r.wordOnsets[4].at);
   const baseQuiet=await quiet(both),pauseQuiet=await quiet(paused);
   check("decoded target interval contains the authored pause",pauseQuiet-baseQuiet>.45);
   check("earlier word start unchanged with later pause",Math.abs(beforeDifference)<.02);
   check("next word follows the new pause",afterDifference>.45);
   await field("Pause after word (ms)").fill("1000");await btn("Apply word controls").click();
   const longer=await render(1000),longQuiet=await quiet(longer);
   const addedDuration=onset(longer,"again")-onset(paused,"again");
   check("adding 400 ms to the same pause delays the next word by 400 ms",Math.abs(addedDuration-.4)<.03);
   check("decoded target silence grows by 400 ms",Math.abs((longQuiet-pauseQuiet)-.4)<.03);
   const wordsEditor=dlg().getByText("Word pronunciation & pauses",{exact:true}).locator("..");
   await btn("Remove word controls").click({trial:true});
   await wordsEditor.screenshot({path:path.join(output,"applied-word-controls.png")});
   await btn("Create timing-fit alternative").click();
   let fitted;
   for(let i=0;i<100&&!fitted;i++){
     fitted=(await lib("speechHistory",{projectId})).jobs.find(j=>j.state==="done"&&j.fit?.sourceRequestId===longer.requestId);
     if(!fitted)await new Promise(r=>setTimeout(r,150));
   }
   check("fit preserves controls and source identity",fitted?.fit.sourceSha256===longer.sha256&&fitted.duration===3.5&&JSON.stringify(fitted.script.wordCues)===JSON.stringify(longer.script.wordCues));
   await field("IPA pronunciation").fill("<break/>");
   check("unsupported pronunciation cannot be applied or generated",!await btn("Apply word controls").isEnabled()&&!await btn("Generate saved speech cue").isEnabled());
   await btn("Cancel word edit").click();
   check("cancel restores the applied pronunciation",await field("IPA pronunciation").inputValue()==="lɛd");
   await btn("Remove word controls").click();
   check("removing one working rule keeps the fitted take intact",
     await dlg().getByLabel("Applied word controls").getByRole("listitem").count()===1&&await dlg().getByLabel("Retained word controls").getByRole("listitem").count()===2);
   await btn("Use speech result on original cue").click();
   await page.waitForFunction(id=>window.__directedQA.store.getState().productionDocument.voices.some(v=>v.speech?.requestId===id),fitted.requestId);
   const recalled=await page.evaluate(async output=>{const s=window.__directedQA.store;return await s.getState().saveProject()&&await s.getState().loadProject(output+"/directed.osproj") && s.getState().productionDocument.voices.find(v=>v.speech)?.speech;},output);
   check("per-occurrence controls survive adoption and save/reopen",recalled?.requestId===fitted.requestId&&recalled?.script?.version===2&&JSON.stringify(recalled.script.wordCues)===JSON.stringify(longer.script.wordCues));
   check("no frontend exceptions",!errors.length);
   await writeFile(path.join(output,"result.json"),JSON.stringify({checks,voice:voice.name,script,results:[...results,both,paused,longer].map(r=>({requestId:r.requestId,filePath:r.filePath,sha256:r.sha256,wordCues:r.script.wordCues,seconds:r.duration,wordOnsets:r.wordOnsets})),beforeDifference,afterDifference,addedDuration,quietSeconds:[baseQuiet,pauseQuiet,longQuiet],subjectivePronunciation:"not_asserted",deadline:"deferred"},null,2));
 }else{
 await btn("Voice reference").click();await dlg().getByText("Design an original voice (optional)",{exact:true}).click();
 await btn("Check voice design setup").click();const ready=await lib("speechDesignStatus");check("verified local VoiceDesign weights",ready.ready===true);
 await btn("Use saved cue as script").click();const label="Cue delivery QA "+Date.now();
 await field("Original voice name").fill(label);await field("Voice description").fill(description);await btn("Generate original voice sample").click();
 await field("I reviewed this original synthetic sample and its intended use").waitFor({timeout:360000});
 owned=(await lib("speechDesignList")).samples.find(s=>s.label===label);
 check("directed generation matches prompt and model",owned?.endOfSpeech===true&&owned.descriptionHash===hash(description)&&owned.duration>0);
 check("requires explicit review before attaching",!await btn("Retain performance as cue take").isEnabled());
 await field("I reviewed this original synthetic sample and its intended use").check();await btn("Retain performance as cue take").click();
 await page.waitForFunction(()=>window.__directedQA.store.getState().productionDocument.voices.some(v=>v.design));
 const voiceSource=await page.evaluate(()=>window.__directedQA.store.getState().productionDocument.voices.find(v=>v.design));
 check("take is durable and pins direction fingerprint",voiceSource.design.origin.descriptionHash===hash(description)&&voiceSource.design.text===script&&voiceSource.filePath!==owned.filePath);
 await btn("Delete design preview sample").click();await page.waitForFunction(async id=>!(await window.__directedQA.bridge.productionLibrary("speechDesignList",{})).samples.some(v=>v.id===id),owned.id);
 check("deleting preview preserves identical retained audio",hash(await readFile(voiceSource.filePath))===owned.sha256);
 await btn("Undo").click();await page.waitForFunction(()=>!window.__directedQA.store.getState().productionDocument.voices.length);
 await btn("Redo").click();await page.waitForFunction(()=>window.__directedQA.store.getState().productionDocument.voices.length===1);
 check("save and reopen",await page.evaluate(async output=>{const s=window.__directedQA.store;return await s.getState().saveProject()&&await s.getState().loadProject(output+"/directed.osproj")&&s.getState().productionDocument.cues[0].dialogue.takes.length===1;},output));
 check("private direction stays off project file",!(await readFile(path.join(output,"directed.osproj"),"utf8")).includes(description));
 check("no frontend exceptions",!errors.length);
 await writeFile(path.join(output,"result.json"),JSON.stringify({checks,provider:voice.name,cueScript:script,designDuration:owned.duration,ipaDurations:results.map(r=>r.duration),subjectiveQuality:"not_asserted",deadline:"deferred"},null,2));console.log(JSON.stringify({passed:checks.length}));
 }
 }
 await page.evaluate(()=>window.__directedQA.bridge.quitApplication()).catch(()=>{});
} catch(error) {
 if(page){await page.screenshot({path:path.join(output,"failure.png")}).catch(()=>{});await writeFile(path.join(output,"body.txt"),await page.locator("body").innerText()).catch(()=>{});}
 await writeFile(path.join(output,"failure.json"),JSON.stringify({checks,errors,error:String(error)},null,2));throw error;
} finally {if(browser)await browser.close().catch(()=>{});}
