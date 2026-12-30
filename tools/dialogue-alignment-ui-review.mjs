import {createRequire} from "node:module";
import {createHash} from "node:crypto";
import {appendFile, copyFile, mkdir, readFile, readdir, writeFile} from "node:fs/promises";
import path from "node:path";
const {chromium}=createRequire(new URL("../frontend/package.json",import.meta.url))("playwright");
const arg=n=>process.argv[process.argv.indexOf(n)+1];
const output=arg("--output"), app=arg("--app"), port=arg("--port");
const fixtures=JSON.parse((await readFile(arg("--fixtures"),"utf8")).replace(/^\uFEFF/,""));
const multilingual=Array.isArray(fixtures);
const fixtureFor=language=>{
 const match=fixtures.find(row=>row.request.language===language && row.response.success);
 if(!match)throw Error("A successful real recorded fixture is required for "+language);
 return {...match.request,sha256:match.response.sourceSha256};
};
const independent=multilingual?fixtureFor("es"):fixtures["Meet me at the station."];
const clone=multilingual?fixtureFor("de"):fixtures["Good morning."];
const languages=multilingual?["es","de"]:["en","en"];
const words=text=>text.toLowerCase().match(/[\p{L}]+(?:['’][\p{L}]+)*/gu).join(" ");
const hash=data=>createHash("sha256").update(data).digest("hex");
await mkdir(output,{recursive:true});
for(const file of [independent,clone])if(hash(await readFile(file.filePath))!==file.sha256)throw Error("Alignment fixture changed");
const cloneJob=multilingual?null:JSON.parse(await readFile(path.join(path.dirname(clone.filePath),"job.json"),"utf8"));
if(!multilingual && (cloneJob.provider!=="qwen3-local"||cloneJob.sha256!==clone.sha256))throw Error("Expected verified local cloned fixture");
const independentPath=path.join(output,"independent.wav"), clonePath=path.join(output,"cloned.wav");
await copyFile(independent.filePath,independentPath);await copyFile(clone.filePath,clonePath);
const asset=(await readdir(path.join(path.dirname(app),"webui/assets"))).find(n=>/^NativeBridge-.*\.js$/.test(n));
let browser,page;
const checks=[],errors=[];
const check=(name,pass)=>{checks.push({name,pass});if(!pass)throw Error(name);};
const dialog=()=>page.getByRole("dialog",{name:"Dialogue & Dubbing",exact:true});
const btn=n=>dialog().getByRole("button",{name:n,exact:true}), field=n=>dialog().getByLabel(n,{exact:true});
const expand=async text=>{
 const summary=dialog().locator("summary").filter({hasText:text});
 if(!await summary.evaluate(el=>el.parentElement.open))await summary.click();
};
const open=async()=>{
 await page.getByRole("menuitem",{name:"View menu",exact:true}).click();
 await page.getByRole("menuitem",{name:"Dialogue & Dubbing…",exact:true}).click();
};
const select=async text=>{
 await page.getByLabel("Dialogue cue sheet",{exact:true}).getByRole("button").filter({hasText:text}).click();
 await expand("Recording takes");
};
const firstTake=async index=>page.evaluate(i=>window.__alignQA.store.getState().productionDocument.cues[i].dialogue.takes[0],index);
const scripts=[independent.text,clone.text];
try {
 for(let i=0;i<100&&!browser;i++){try{browser=await chromium.connectOverCDP("http://127.0.0.1:"+port);}catch{await new Promise(r=>setTimeout(r,200));}}
 if(!browser)throw Error("Packaged WebView unavailable.");
 for(let i=0;i<100&&!page;i++){page=browser.contexts().flatMap(c=>c.pages()).find(p=>p.url().startsWith("https://juce.backend"));if(!page)await new Promise(r=>setTimeout(r,200));}
 if(!page)throw Error("Native app page unavailable.");page.on("pageerror",e=>errors.push(e.message));
 await page.addLocatorHandler(page.getByRole("dialog",{name:"Recover an interrupted session",exact:true}),async d=>d.getByRole("button",{name:"Later",exact:true}).click());
 await page.waitForSelector('[aria-label="Main workspace"]');await page.locator('[data-qa="app-startup-loading"]').waitFor({state:"hidden"});
 await page.evaluate(async({asset,independentPath,clonePath,cloneJob,output,languages,scripts})=>{
   const store=Object.values(await import(document.querySelector('script[type="module"][src]').src)).find(v=>typeof v?.getState==="function"&&Array.isArray(v.getState()?.tracks));
   const bridge=Object.values(await import(new URL("./assets/"+asset,location.href).href)).find(v=>typeof v?.productionLibrary==="function");
   if(!store||!bridge?.isNative)throw Error("Real native application required.");
   window.__alignQA={store,bridge};bridge.showOpenDialog=async()=>independentPath;
   const cues=scripts.map((text,i)=>({id:"cue-"+i,text,kind:"speech",voiceId:"",start:2+i*12,end:12+i*12,
     dialogue:{language:languages[i],characterId:"",status:"draft",notes:"",takes:[],accepted:null}}));
   const {state,projectId,filePath,...speech}=cloneJob??{};
   store.setState({autoBackupEnabled:false,showGettingStarted:false,inputProfileOnboardingSeen:true,projectName:"Alignment QA",
     projectPath:output+"/align.osproj",productionDocument:{version:1,cues,video:null,reviews:[],voices:[{id:"clone",name:"QA synthetic voice",
       filePath:clonePath,rights:cloneJob?"synthetic":"licensed",evidence:cloneJob?"Existing permitted artificial QA recording.":"Public FLEURS dev recording, Google, CC BY 4.0.",...(cloneJob?{speech}:{})}]}});
 },{asset,independentPath,clonePath,cloneJob,output,languages,scripts});
 await open();await select(independent.text);await expand("Add recording file");
 if(multilingual)await field("Recording usage right").selectOption("licensed");
 await field("Take recording label").fill("Independent recording");await field("Recording source / permission details").fill(multilingual?"Public FLEURS dev recording, Google, CC BY 4.0.":"Locally generated QA speech.");
 await btn("Add take from file").click();await expand("Word timing");await btn("Align words to recording").click();
 if(multilingual){
   const hub = page.getByRole("dialog", {name:"AI Tools Setup", exact:true});
   const pack = hub.getByRole("region", {name:"Whisper · Spanish and German", exact:true});
   await Promise.race([pack.waitFor({timeout:20000}),btn("Cancel task").waitFor({timeout:20000})]);
   if(await pack.isVisible()){
     await pack.getByRole("checkbox", {name:/Allow OpenStudio to download/}).check();
     await pack.getByRole("button",{name:"Download and install model"}).click();
     await pack.getByRole("status").filter({hasText:/^Installed$/}).waitFor({timeout:600000});
     await hub.getByRole("button", {name:"Close", exact:true}).last().click();
     await hub.waitFor({state:"hidden"});
     check("explicit multilingual model setup completes in the packaged editor",true);
     await btn("Align words to recording").click();
   }
 }
 await btn("Cancel task").click();await btn("Cancel task").waitFor({state:"hidden",timeout:30000});
 check("cancelled analysis preserves its take without partial word starts",!(await firstTake(0)).alignment && hash(await readFile(independentPath))===independent.sha256);
 await btn("Align words to recording").click();
 await field("Recorded word").waitFor({timeout:90000});
 const original=(await firstTake(0)).alignment;
 check("independent WAV aligns all reviewed words against the actual source",original.sourceSha256===independent.sha256&&original.words.map(w=>w.word.toLowerCase()).join(" ")===words(independent.text)&&original.language===languages[0]);
 check("uncertain first word visibly asks for review",await dialog().getByText(/Low-confidence estimate/).isVisible());
 await field("Recorded word").selectOption("1");const edited=(original.words[0].at+original.words[1].at)/2;
 await field("Start in take (seconds)").fill(String(edited));await btn("Save word start").click();
 await page.waitForFunction(v=>window.__alignQA.store.getState().productionDocument.cues[0].dialogue.takes[0].reviewedWordStarts?.[1]===v,edited);
 await btn("Locate word").click();await page.waitForFunction(v=>Math.abs(window.__alignQA.store.getState().transport.currentTime-2-v)<.0001,edited);
 await btn("Undo").click();await page.waitForFunction(()=>!window.__alignQA.store.getState().productionDocument.cues[0].dialogue.takes[0].reviewedWordStarts);
 await btn("Redo").click();await page.waitForFunction(v=>window.__alignQA.store.getState().productionDocument.cues[0].dialogue.takes[0].reviewedWordStarts?.[1]===v,edited);
 check("estimated word edit, source-verified timeline locate and Undo/Redo work",true);
 const sidebar=await dialog().locator(".workflow-cues").evaluate(el=>{
   const body=el.closest('[role="dialog"]'), bounds=body.getBoundingClientRect(), box=el.getBoundingClientRect();
   return {wide:getComputedStyle(el.parentElement).flexDirection==="row",inside:box.top>=bounds.top && box.bottom<=bounds.bottom};
 });
 if(sidebar.wide)check("cue list stays on screen while reviewing lower word timing controls",sidebar.inside);
 await page.screenshot({path:path.join(output,"independent-word-review.png")});
 await field("Dialogue text").fill(multilingual?independent.text.replace("expertos","autores"):"A different person crossed the bridge.");await btn("Save dialogue cue").click();
 await btn("Align words to recording").click();await dialog().getByRole("alert").filter({hasText:/script|transcript|words|speech/i}).waitFor({timeout:90000});
 check("wrong-script attempt preserves the previous alignment and edits",(await firstTake(0)).alignment.text===independent.text&&(await firstTake(0)).reviewedWordStarts[1]===edited);
 await field("Dialogue text").fill(independent.text);await btn("Save dialogue cue").click();
 await select(clone.text);await field("Existing vocal source for take").selectOption("clone");await btn("Attach vocal source as take").click();
 await expand("Word timing");await btn("Align words to recording").click();await field("Recorded word").waitFor({timeout:90000});
 const cloned=(await firstTake(1)).alignment;
 check(multilingual?"second recorded language aligns with its own checked script and source digest":"retained English cloned take aligns to its verified source digest",cloned.sourceSha256===clone.sha256&&cloned.words.map(w=>w.word.toLowerCase()).join(" ")===words(clone.text)&&cloned.language===languages[1]);
 await btn("Undo").click();await page.waitForFunction(()=>!window.__alignQA.store.getState().productionDocument.cues[1].dialogue.takes[0].alignment);
 await btn("Redo").click();await field("Recorded word").waitFor();check("alignment publication supports Undo/Redo",true);
 check("project saved",await page.evaluate(()=>window.__alignQA.store.getState().saveProject()));await btn("Close").click();
 const json=await readFile(path.join(output,"align.osproj"),"utf8");
 const collected=await page.evaluate(({json,output})=>window.__alignQA.bridge.collectProjectMedia(json,output+"/align.osproj",output,"Aligned"),{json,output});
 check("collection copied retained WAVs",collected.success&&collected.copied===2);
 check("collected project reopens",await page.evaluate(file=>window.__alignQA.store.getState().loadProject(file),collected.projectPath));
 await open();await select(independent.text);await expand("Word timing");await field("Recorded word").waitFor();
 const recalled=await firstTake(0);
 check("reviewed starts and model attribution survive reopen",recalled.alignment.modelRevision===original.modelRevision
   && Math.abs(recalled.reviewedWordStarts[1]-edited)<1/original.sourceSampleRate);
 const suspect=await page.evaluate(()=>{const d=window.__alignQA.store.getState().productionDocument;return d.voices.find(v=>v.id===d.cues[0].dialogue.takes[0].voiceId).filePath;});
 const relative=path.relative(output,suspect);if(!relative||path.isAbsolute(relative)||relative.startsWith(".."))throw Error("Expected private collected test source");
 const saved=await readFile(suspect);try{
  await page.evaluate(()=>window.__alignQA.store.getState().seekTo(8));
  await appendFile(suspect,Buffer.from([0]));await btn("Locate word").click();
  await dialog().getByRole("alert").filter({hasText:/changed|match|identity|relink|modified/i}).waitFor();
  check("replaced recording refuses stale word seek",Math.abs((await firstTake(0)).reviewedWordStarts[1]-edited)<1/original.sourceSampleRate
    &&await page.evaluate(()=>Math.abs(window.__alignQA.store.getState().transport.currentTime-8)<.0001));
 }finally{await writeFile(suspect,saved);}
 check("no uncaught frontend errors",errors.length===0);
 await writeFile(path.join(output,"result.json"),JSON.stringify({checks,errors,original,cloned,edited},null,2));
 console.log(JSON.stringify({pass:true,checks:checks.length}));await page.evaluate(()=>window.__alignQA.bridge.quitApplication()).catch(()=>{});
}catch(error){if(page){await page.screenshot({path:path.join(output,"failure.png")}).catch(()=>{});await writeFile(path.join(output,"body.txt"),await page.locator("body").innerText()).catch(()=>{});}await writeFile(path.join(output,"failure.json"),JSON.stringify({checks,errors,error:String(error)},null,2));throw error;}
finally{if(browser)await browser.close().catch(()=>{});}
