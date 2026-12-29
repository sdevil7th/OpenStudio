import {createRequire} from "node:module";
import {createHash} from "node:crypto";
import {createReadStream} from "node:fs";
import {copyFile,mkdir,readFile,readdir,rename,stat,utimes,writeFile} from "node:fs/promises";
import path from "node:path";
const {chromium}=createRequire(new URL("../frontend/package.json",import.meta.url))("playwright");
const arg=n=>process.argv[process.argv.indexOf(n)+1], app=arg("--app"),output=arg("--output"),port=arg("--port");
const digest=async file=>{const h=createHash("sha256");for await(const chunk of createReadStream(file))h.update(chunk);return h.digest("hex");};
async function moveClosedMedia(file, destination) {
 const deadline=Date.now()+5000;
 for (;;) {
   try { await rename(file,destination); return; }
   catch (error) {
     if (!["EBUSY","EPERM"].includes(error.code) || Date.now()>=deadline) throw error;
     await new Promise(resolve=>setTimeout(resolve,100));
   }
 }
}
await mkdir(output,{recursive:true});
const original=path.join(output,"original.mp4"), relocated=path.join(output,"moved.mp4"), alternate=path.join(output,"replacement.mp4");
await copyFile(arg("--source"),original);await copyFile(original,relocated);await copyFile(arg("--replacement"),alternate);
const stamped=new Date((await stat(original)).mtimeMs-86400000);await utimes(relocated,stamped,stamped);
const project=path.join(output,"repair.osproj"), asset=(await readdir(path.join(path.dirname(app),"webui/assets"))).find(n=>/^NativeBridge-.*\.js$/.test(n));
const checks=[],errors=[],check=(name,pass)=>{checks.push({name,pass});if(!pass)throw Error(name);};
let browser,page,missingWav,backup;
const dlg=()=>page.getByRole("dialog",{name:"Video & Export",exact:true});
const btn=n=>dlg().getByRole("button",{name:n,exact:true});
const missingRow=n=>page.getByText(n).first().locator("../..");
const clipState=()=>page.evaluate(()=>window.__repair.store.getState().tracks[0].clips);
const choose=file=>page.evaluate(file=>{window.__repair.next=file;},file);
const historyIdle=()=>page.waitForFunction(()=>!window.__repair.store.getState().historyBusy,null,{timeout:60000});
const step=async(action)=>{
 await historyIdle();
 const result=await page.evaluate(name=>window.__repair.store.getState()[name](),action);
 await historyIdle();return result;
};
const summary=async text=>{const el=dlg().locator("summary").filter({hasText:text});if(!await el.evaluate(e=>e.parentElement.open))await el.click();};
const open=async()=>{await page.getByRole("menuitem",{name:"View menu",exact:true}).click();await page.getByRole("menuitem",{name:"Video & Export…",exact:true}).click();await summary("Edit selected video clip");};
const reopen=async file=>{const ok=await page.evaluate(p=>window.__repair.store.getState().loadProject(p),file);if(!ok)throw Error("Project could not be reopened");};
const render=async name=>{
 const file=path.join(output,name);const ok=await page.evaluate(filePath=>window.__repair.bridge.renderProject({source:"master",startTime:1,endTime:4,filePath,format:"wav",bitDepth:32,channels:2,sampleRate:48000,normalize:false,addTail:false,tailLength:0}),file);
 if(!ok)throw Error("Could not render "+name);const wav=await readFile(file),data=wav.indexOf("data",12);
 if(data<0)throw Error("No rendered PCM");return createHash("sha256").update(wav.subarray(data+8,data+8+wav.readUInt32LE(data+4))).digest("hex");
};
try {
 for(let i=0;i<100&&!browser;i++){try{browser=await chromium.connectOverCDP("http://127.0.0.1:"+port);}catch{await new Promise(r=>setTimeout(r,200));}}
 if(!browser)throw Error("Packaged WebView unavailable");
 for(let i=0;i<100&&!page;i++){page=browser.contexts().flatMap(c=>c.pages()).find(p=>p.url().startsWith("https://juce.backend"));if(!page)await new Promise(r=>setTimeout(r,200));}
 if(!page)throw Error("Native WebView missing");page.on("pageerror",e=>errors.push(e.message));
 await page.addLocatorHandler(page.getByRole("dialog",{name:"Recover an interrupted session",exact:true}),async d=>d.getByRole("button",{name:"Later",exact:true}).click());
 await page.waitForSelector('[aria-label="Main workspace"]');await page.locator('[data-qa="app-startup-loading"]').waitFor({state:"hidden"});
 await page.evaluate(async({asset,original,project})=>{
   const store=Object.values(await import(document.querySelector('script[type="module"][src]').src)).find(v=>typeof v?.getState==="function"&&Array.isArray(v.getState()?.tracks));
   const bridge=Object.values(await import(new URL("./assets/"+asset,location.href).href)).find(v=>typeof v?.productionLibrary==="function");
   if(!store||!bridge?.isNative)throw Error("Expected native project and media graph.");
   window.__repair={store,bridge,next:""};bridge.showOpenDialog=bridge.browseForFile=async()=>window.__repair.next;
   store.setState({autoBackupEnabled:false,projectPath:project,projectName:"Media repair",showGettingStarted:false,inputProfileOnboardingSeen:true});
   await store.getState().importExternalMediaAtTimeline({filePath:original,startTime:1});
 },{asset,original,project});
 let clips=await clipState();check("new import fingerprints original and prepared source",clips[0].linkedVideo.sourceSha256===await digest(original)&&clips[0].linkedVideo.preparedAudioSha256===await digest(clips[0].filePath));
 await open();await page.evaluate(()=>window.__repair.store.getState().seekTo(5));await btn("Split linked clip at cursor").click();
 await page.waitForFunction(()=>window.__repair.store.getState().tracks[0].clips.length===2);
 await dlg().getByRole("button",{name:/ · 2$/}).click();await btn("Remove selected source audio").click();
 await dlg().getByLabel("Crop left (%)",{exact:true}).fill("10");await btn("Apply picture crop").click();
 await btn("Close").click();clips=await clipState();
 check("split setup retains independently muted/cropped later segment",clips[1].muted&&clips[1].linkedVideo.crop.left===.1&&!clips[0].muted);
 const structural=xs=>xs.map(c=>[c.id,c.startTime,c.offset,c.duration,c.muted,c.linkedVideo.pictureEnabled,c.linkedVideo.crop]);
 const expected=JSON.stringify(structural(clips)),baseline=await render("before.wav");
 check("saved project with both segments",await step("saveProject"));missingWav=clips[0].filePath;
 // Reproduce moving media between sessions. Windows can hold the source open
 // while the visible timeline is still decoding its head and tail pictures.
 check("saved document closes before its media moves",await step("newProject"));
 const importRoot=path.join(process.env.APPDATA,"OpenStudio","VideoImports");
 if(!/^[a-f0-9-]{32,36}[\\/]source-audio\.wav$/i.test(path.relative(importRoot,missingWav)))throw Error("Unexpected test WAV location");
 backup=missingWav+".qa-held";await moveClosedMedia(missingWav,backup);
 await moveClosedMedia(original,original+".qa-held");await reopen(project);
 await page.getByText(/^Missing picture · /).waitFor();await page.getByText(/^Linked source audio · /).waitFor();
 check("reopened project identifies picture and prepared WAV separately",true);
 await missingRow(/^Linked source audio · /).getByRole("button",{name:"Rebuild from picture"}).click();
 await page.getByText(/Locate the original picture first/).waitFor();
 await choose(alternate);await missingRow(/^Missing picture · /).getByRole("button",{name:"Locate",exact:true}).click();
 await page.getByText(/matching original picture could not be verified/).waitFor({timeout:30000});
 check("wrong footage refused under Locate", (await clipState())[0].linkedVideo.filePath===original);
 await choose(relocated);await missingRow(/^Missing picture · /).getByRole("button",{name:"Locate",exact:true}).click();
 await page.waitForFunction(p=>window.__repair.store.getState().tracks[0].clips.every(c=>c.linkedVideo.filePath===p),relocated,{timeout:90000});
 let moved=await clipState();check("identical bytes with new timestamp relocate both split segments",moved[0].linkedVideo.sourceModified!==clips[0].linkedVideo.sourceModified&&JSON.stringify(structural(moved))===expected);
 await step("undo");await page.getByText(/^Missing picture · /).waitFor();
 const retainedMoved=relocated+".verified";
 await rename(relocated,retainedMoved);
 try{
   await copyFile(alternate,relocated);await step("redo");
   await page.waitForFunction(()=>/differs|verified/i.test(window.__repair.store.getState().historyError||""),null,{timeout:15000});
   check("redo refuses a relocated picture replaced with different contents",(await clipState())[0].linkedVideo.filePath===original);
 }finally{await rename(relocated,relocated+".different");await rename(retainedMoved,relocated);}
 await step("redo");
 await missingRow(/^Linked source audio · /).getByRole("button",{name:"Rebuild from picture"}).click();
 await page.waitForFunction(()=>!window.__repair.store.getState().missingMediaFiles.length,null,{timeout:90000});
 let repaired=await clipState();check("rebuild restores verified WAV and native audio without restoring removed audio",repaired[0].filePath!==missingWav&&repaired[1].filePath===repaired[0].filePath&&await digest(repaired[0].filePath)===clips[0].linkedVideo.preparedAudioSha256&&await render("rebuilt.wav")===baseline&&JSON.stringify(structural(repaired))===expected);
 await step("undo");await page.getByText(/^Linked source audio · /).waitFor();await step("redo");
 await page.waitForFunction(()=>!window.__repair.store.getState().missingMediaFiles.length);
 check("undo returns to missing WAV; redo restores native binding",await render("redo.wav")===baseline);
 await open();await summary("Source files");await choose(arg("--short"));await btn("Replace footage…").click();
 await dlg().getByRole("alert").filter({hasText:/shorter than a retained segment/}).waitFor({timeout:30000});check("short conform rejected without changing source", (await clipState())[0].linkedVideo.filePath===relocated);
 await choose(alternate);await btn("Replace footage…").click();await dlg().getByRole("region",{name:"Review replacement footage"}).waitFor({timeout:30000});
 check("inspection leaves current footage intact until confirmed",(await clipState())[0].linkedVideo.filePath===relocated);
 await btn("Apply replacement footage").click();await page.waitForFunction(p=>window.__repair.store.getState().tracks[0].clips[0].linkedVideo.filePath===p,alternate,{timeout:90000});
 const changed=await clipState();
 check("confirmed conform changes picture and sound while preserving both segment edits",changed.every(c=>c.linkedVideo.sourceSha256===changed[0].linkedVideo.sourceSha256)&&changed[0].linkedVideo.sourceSha256===await digest(alternate)&&JSON.stringify(structural(changed))===expected&&await render("conformed.wav")!==baseline);
 await btn("Undo").click();await page.waitForFunction(p=>window.__repair.store.getState().tracks[0].clips[0].linkedVideo.filePath===p,relocated);
 check("replacement undo restores original PCM",await render("before-conform.wav")===baseline);await btn("Redo").click();
 await btn("Close").click();check("conformed project saved",await step("saveProject"));
 const touched=new Date(Date.now()-172800000);await utimes(alternate,touched,touched);await reopen(project);
 await page.getByText(/^Changed picture · /).waitFor();await choose(alternate);
 await missingRow(/^Changed picture · /).getByRole("button",{name:"Locate",exact:true}).click();
 await page.waitForFunction(()=>!window.__repair.store.getState().missingMediaFiles.length,null,{timeout:90000});
 check("same-path timestamp change can be verified and repaired",true);await step("saveProject");
 const json=await readFile(project,"utf8"), collection=await page.evaluate(({json,output,project})=>window.__repair.bridge.collectProjectMedia(json,project,output,"Conformed"),{json,output,project});
 check("collection copies original footage and rebuilt source only once",collection.success&&collection.copied===2);
 await reopen(collection.projectPath);const portable=await clipState();
 check("collected project reopens without missing assets",portable.every(c=>c.filePath.replaceAll("\\","/").includes("/media/")&&c.linkedVideo.filePath.replaceAll("\\","/").includes("/media/"))&&JSON.stringify(structural(portable))===expected);
 await open();await page.evaluate(()=>window.__repair.store.getState().seekTo(2));await dlg().getByRole("img",{name:/^Linked video at/}).waitFor({timeout:30000});
 await page.screenshot({path:path.join(output,"collected-picture.png")});check("collected replacement opens in synchronized viewer",true);
 check("no frontend errors",errors.length===0);
 await writeFile(path.join(output,"result.json"),JSON.stringify({checks,errors,baseline,sourceSha256:clips[0].linkedVideo.sourceSha256,conformedSha256:changed[0].linkedVideo.sourceSha256},null,2));
 console.log(JSON.stringify({pass:true,checks:checks.length}));await page.evaluate(()=>window.__repair.bridge.quitApplication()).catch(()=>{});
}catch(error){if(page){await page.screenshot({path:path.join(output,"failure.png")}).catch(()=>{});await writeFile(path.join(output,"body.txt"),await page.locator("body").innerText()).catch(()=>{});}await writeFile(path.join(output,"failure.json"),JSON.stringify({checks,errors,error:String(error)},null,2));throw error;}
finally{if(backup && await stat(backup).catch(()=>null))await rename(backup,missingWav);if(browser)await browser.close().catch(()=>{});}
