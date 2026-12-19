import {createRequire} from "node:module";
import {readFile,writeFile} from "node:fs/promises";
import path from "node:path";
const {chromium}=createRequire(new URL("../frontend/package.json",import.meta.url))("playwright");
const arg=n=>process.argv[process.argv.indexOf(n)+1],source=arg("--source"),out=arg("--output"),port=arg("--port");
const project=JSON.parse((await readFile(source,"utf8")).replace(/^\uFEFF/,""));
const vendor="VST3-AmpliTube 5-203de07c-64d69c5c";
const track=project.tracks.find(t=>t.trackFXPaths?.includes(vendor));
if(!track)throw Error("The selected project has no matching vendor slot");
const slot=track.trackFXPaths.indexOf(vendor),identifier=track.id;
// Preserve the exact original outside the review. The companion project
// removes the other processors only to enable direct reference-host comparison.
for(const key of ["trackFXPaths","trackFXTypes","trackFXStates","trackFXSidechains","trackFXBypassed","trackFXForceFloat"])
  if(Array.isArray(track[key]))track[key]=[track[key][slot]];
for(const key of ["inputFXPaths","inputFXTypes","inputFXStates","automationLanes","sends"])track[key]=[];
Object.assign(track,{automationReadEnabled:false,automationWriteEnabled:false,automationEnabled:false,suspendedAutomationState:undefined,
 masterSendEnabled:true,volumeDB:0,pan:0,phaseInverted:false,stereoWidth:100});
const isolated=path.join(out,"isolated-vendor.osproj");
await writeFile(isolated,JSON.stringify(project),{flag:"wx"});
let browser,page;
const results=[];
try {
  for(let i=0;i<80&&!browser;i++){try{browser=await chromium.connectOverCDP("http://127.0.0.1:"+port);}catch{await new Promise(r=>setTimeout(r,250));}}
  if(!browser)throw Error("Packaged WebView unavailable");
  for(let i=0;i<80&&!page;i++){page=browser.contexts().flatMap(c=>c.pages()).find(p=>p.url().startsWith("https://juce.backend"));if(!page)await new Promise(r=>setTimeout(r,250));}
  await page.waitForSelector('[aria-label="Main workspace"]',{timeout:30000});
  await page.locator('[data-qa="app-startup-loading"]').waitFor({state:"hidden"});
  await page.evaluate(async()=>{
    const app=await import(document.querySelector('script[type="module"][src]').src);
    const store=Object.values(app).find(x=>typeof x?.getState==="function"&&Array.isArray(x.getState()?.tracks));
    const url=performance.getEntriesByType("resource").find(x=>/\/NativeBridge-[^/]+\.js$/.test(x.name))?.name;
    if(!url)throw Error("Loaded native bridge module not found");
    const bridge=Object.values(await import(url)).find(x=>typeof x?.renderProject==="function");
    if(!store||!bridge?.isNative)throw Error("Native app store and bridge are required");
    window.__vendorQA={store,bridge};
    store.setState({autoBackupEnabled:false,showGettingStarted:false,inputProfileOnboardingSeen:true});
  });
  for(const [name,file] of [["project",source],["isolated",isolated]]) {
    const graph=await page.evaluate(async({file,id})=>{
      const {store,bridge}=window.__vendorQA;
      if(!await store.getState().loadProject(file))throw Error(store.getState().projectRestoreError||store.getState().toastMessage);
      await store.getState().syncClipsWithBackend();
      const fx=await bridge.getTrackFX(id);
      return {fx:fx.map(x=>({name:x.name,bypassed:x.bypassed,pluginPath:x.pluginPath})),missing:store.getState().missingMediaFiles.length,
        time:store.getState().transport.currentTime};
    },{file,id:identifier});
    if(graph.missing||!graph.fx.some(x=>x.name?.includes("AmpliTube")&&!x.bypassed))throw Error("Vendor graph did not restore: "+JSON.stringify(graph));
    for(const pass of ["cold","repeat"]) {
      const result=await page.evaluate(async({id,file})=>{
        const {store,bridge}=window.__vendorQA,began=performance.now();
        const ok=await bridge.renderProject({source:"stem:"+id,startTime:5,endTime:13,filePath:file,format:"wav",sampleRate:44100,bitDepth:32,channels:2,normalize:false,addTail:false,tailLength:0});
        return {ok,elapsedMs:performance.now()-began,transport:store.getState().transport.currentTime};
      },{id:identifier,file:path.join(out,name+"-"+pass+".wav")});
      results.push({name,pass,graph,result});
      if(!result.ok||result.transport!==graph.time)throw Error("Render or transport restoration failed");
    }
  }
  await writeFile(path.join(out,"result.json"),JSON.stringify(results,null,2));
  await page.evaluate(()=>window.__vendorQA.bridge.quitApplication()).catch(e=>{if(!/closed|disconnect|destroy/i.test(String(e)))throw e;});
}catch(e){
  await writeFile(path.join(out,"failure.json"),JSON.stringify({error:String(e),results},null,2));throw e;
}finally{await browser?.close().catch(()=>{});}
