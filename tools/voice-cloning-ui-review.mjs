import {createRequire} from 'node:module';
import {mkdir,readFile,readdir,writeFile,access} from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
const require=createRequire(new URL('../frontend/package.json',import.meta.url));const {chromium}=require('playwright');
const option=name=>process.argv[process.argv.indexOf(name)+1];
const app=option('--app'),output=option('--output'),port=option('--port'),phase=option('--phase'),referencePath=option('--reference');
await mkdir(output,{recursive:true});const assets=await readdir(path.join(path.dirname(app),'webui/assets'));const bridgeFile=assets.find(name=>/^NativeBridge-.*\.js$/.test(name));
let browser,page;for(let i=0;i<100;i++){try{browser=await chromium.connectOverCDP(`http://127.0.0.1:${port}`);break;}catch{await new Promise(resolve=>setTimeout(resolve,200));}}
if(!browser)throw new Error('Native packaged WebView unavailable');const checks=[],errors=[];const check=(name,pass)=>{checks.push({name,pass});if(!pass)throw new Error(name);};
try{
  for(let i=0;i<100;i++){page=browser.contexts().flatMap(c=>c.pages()).find(p=>p.url().startsWith('https://juce.backend'));if(page)break;await new Promise(resolve=>setTimeout(resolve,200));}
  if(!page)throw new Error('Packaged page unavailable');page.on('pageerror',error=>errors.push(error.message));
  await page.addLocatorHandler(page.getByRole('dialog',{name:'Recover an interrupted session',exact:true}),async dialog=>{await dialog.getByRole('button',{name:'Later',exact:true}).click();});
  await page.waitForSelector('[aria-label="Main workspace"]',{timeout:30000});await page.locator('[data-qa="app-startup-loading"]').waitFor({state:'hidden'});
  await page.evaluate(async({bridgeFile,output})=>{
    const app=await import(document.querySelector('script[type="module"][src]').src);const store=Object.values(app).find(v=>typeof v?.getState==='function'&&Array.isArray(v.getState()?.tracks));
    const modules=await import(new URL(`./assets/${bridgeFile}`,location.href).href);const bridge=Object.values(modules).find(v=>typeof v?.productionLibrary==='function');if(!store||!bridge?.isNative)throw new Error('Actual native store/bridge missing');
    window.__speechUI={store,bridge};store.setState({autoBackupEnabled:false,showGettingStarted:false,inputProfileOnboardingSeen:true,projectName:'Cloning QA (artificial reference)',projectPath:`${output}/cloning.osproj`});
  },{bridgeFile,output});
  let fixture,generated,reference,source,clip;
  if(phase==='recall'){
    fixture=JSON.parse(await readFile(path.join(output,'fixture.json'),'utf8'));({generated,reference,source,clip}=fixture);
    check('fresh process loads accepted cloning result/provenance',await page.evaluate(file=>window.__speechUI.store.getState().loadProject(file),fixture.project));
  }
  await page.getByRole('menuitem',{name:'View menu',exact:true}).click();await page.getByRole('menuitem',{name:'Speech & Voices…',exact:true}).click();
  const dialog=page.getByRole('dialog',{name:/^(Dialogue & Dubbing|Speech & Voices|Video & Export|Project Versions & Review|Score Exchange)$/});await dialog.waitFor();
  const speech=dialog.getByRole('region',{name:'Local speech synthesis',exact:true}),cloning=dialog.getByRole('region',{name:'Local voice cloning',exact:true});
  if(phase==='initial'){
    await dialog.getByRole('button',{name:'New cue at cursor',exact:true}).click();await dialog.getByLabel('Cue kind',{exact:true}).selectOption('speech');await dialog.getByLabel('Cue start (seconds)',{exact:true}).fill('1');await dialog.getByLabel('Cue end (seconds)',{exact:true}).fill('21');await dialog.getByLabel('Cue text',{exact:true}).fill('Open Studio speaks locally. One, two, three.');await dialog.getByRole('button',{name:'Save cue',exact:true}).click();
    await cloning.getByRole('button',{name:'Refresh voices',exact:true}).click();await cloning.getByText(/Local cloning ready/).waitFor();
    const nativeStatus=await page.evaluate(()=>window.__speechUI.bridge.productionLibrary('speechCloneStatus',{}));await writeFile(path.join(output,`${phase}-status.json`),JSON.stringify(nativeStatus,null,2));check('actual native runtime status is available without prewarming the UI',nativeStatus.success===true&&nativeStatus.ready===true);
    await cloning.getByRole('button',{name:'Record or import a voice'}).click();
    await cloning.getByRole('button',{name:'Import WAV'}).click();
    check('an empty WAV selection cannot be saved',await cloning.getByRole('button',{name:'Save voice',exact:true}).count()===0);
    await cloning.getByRole('button',{name:'Cancel adding voice'}).click();
    // Actual native vault registration. The OS file picker is not automated or mocked.
    const added=await page.evaluate(async file=>{
      const {bridge}=window.__speechUI;const options={filePath:file,start:0,duration:7,label:'Artificial formant QA reference (no human identity)',rights:'permission',scope:'Private software protocol/inference QA only; no human likeness claim.',evidence:'Original artificial eSpeak formant speech generated for this QA run; no recorded speaker. GPL-3.0-or-later engine, output distinguished by section 2; original test text.',confirmed:true};
      const denied=await bridge.productionLibrary('speechCloneAdd',{...options,confirmed:false});const short=await bridge.productionLibrary('speechCloneAdd',{...options,duration:2});
      const added=await bridge.productionLibrary('speechCloneAdd',options);return{denied,short,added};
    },referencePath);
    check('native permission and short-reference rejection are enforced',added.denied.success===false&&added.short.success===false);check('real native registration creates an encrypted bounded reference',added.added.success===true&&added.added.reference.duration===7);reference=added.added.reference;
    await cloning.getByRole('button',{name:'Refresh voices',exact:true}).click();await cloning.getByLabel('Saved voice',{exact:true}).locator(`option[value="${reference.id}"]`).waitFor({state:'attached'});await cloning.getByLabel('Saved voice',{exact:true}).selectOption(reference.id);
    check('reference identity, interval and use scope are visible',await cloning.getByText(/source interval 0.000–7.000/).isVisible());
    await cloning.getByRole('button',{name:'Generate saved cue with this reference',exact:true}).click();await dialog.getByRole('button',{name:'Cancel task',exact:true}).waitFor();await dialog.getByRole('button',{name:'Cancel task',exact:true}).click();await dialog.getByRole('button',{name:'Cancel task',exact:true}).waitFor({state:'detached',timeout:15000});
    check('cancelled clone task retains durable history and no implicit edits',await page.evaluate(async()=>{const {store,bridge}=window.__speechUI;const h=await bridge.productionLibrary('speechHistory',{projectId:store.getState().projectPersistentId});return h.jobs.some(j=>j.state==='cancelled')&&store.getState().productionDocument.voices.length===0;}));
    const began=Date.now();await cloning.getByRole('button',{name:'Generate saved cue with this reference',exact:true}).click();
    await speech.getByRole('button',{name:'Use speech result on original cue',exact:true}).waitFor({state:'visible',timeout:915000});
    const data=await page.evaluate(async()=>{const {store,bridge}=window.__speechUI;const h=await bridge.productionLibrary('speechHistory',{projectId:store.getState().projectPersistentId});return{jobs:h.jobs,voices:store.getState().productionDocument.voices.length,tracks:store.getState().tracks.length};});
    generated=data.jobs.find(j=>j.state==='done');check('real pinned local inference creates bounded complete audio without editing the arrangement',generated?.provider==='qwen3-local'&&generated.endOfSpeech===true&&['qwen-default-seed42-max250-v1','qwen-default-seed43-max250-v1'].includes(generated.generationPolicy)&&generated.duration>0&&generated.duration<20&&generated.sampleRate===24000&&generated.clone.sha256===reference.sha256&&data.voices===0&&data.tracks===0);await access(generated.filePath);
    await writeFile(path.join(output,'inference.json'),JSON.stringify({elapsedSeconds:(Date.now()-began)/1000,generated,quality:'not_asserted',referenceKind:'artificial formant speech, no human identity'},null,2));
    await speech.getByRole('button',{name:'Use speech result on original cue',exact:true}).click();await page.waitForFunction(()=>window.__speechUI.store.getState().productionDocument.voices.length===1);source=await page.evaluate(()=>structuredClone(window.__speechUI.store.getState().productionDocument.voices[0]));
    check('explicit adoption records cloned synthetic source and permission/model provenance',source.rights==='synthetic'&&source.speech.clone.id===reference.id&&source.speech.modelRevision===generated.modelRevision);
    await dialog.getByRole('button',{name:'Undo',exact:true}).click();await page.waitForFunction(()=>window.__speechUI.store.getState().productionDocument.voices.length===0);await dialog.getByRole('button',{name:'Redo',exact:true}).click();await page.waitForFunction(()=>window.__speechUI.store.getState().productionDocument.voices.length===1);check('adoption supports one Undo and Redo',true);
    await dialog.getByRole('button',{name:"Insert saved cue's vocal audio",exact:true}).click();await page.waitForFunction(()=>window.__speechUI.store.getState().tracks[0]?.clips.length===1);clip=await page.evaluate(()=>structuredClone(window.__speechUI.store.getState().tracks[0].clips[0]));check('ordinary native-confirmed insertion retains cloned source provenance',clip.speechSynthesis.clone.id===reference.id&&clip.startTime===1);
    await dialog.getByRole('button',{name:'Undo',exact:true}).click();await page.waitForFunction(()=>window.__speechUI.store.getState().tracks.length===0);await dialog.getByRole('button',{name:'Redo',exact:true}).click();await page.waitForFunction(()=>window.__speechUI.store.getState().tracks[0]?.clips.length===1);check('inserted clone supports one Undo and Redo',true);
    const cdp=await page.context().newCDPSession(page);for(const width of [480,900,1440]){
      await cdp.send('Emulation.setDeviceMetricsOverride',{width,height:1050,deviceScaleFactor:1,mobile:false});await cloning.scrollIntoViewIfNeeded();await page.screenshot({path:path.join(output,`cloning-${width}.png`)});check(`cloning UI has no horizontal overflow at ${width}px`,await cloning.evaluate(node=>node.scrollWidth<=node.clientWidth+1));
    }await cdp.send('Emulation.clearDeviceMetricsOverride');
    check('generated clone exposes enabled explicit preview',await speech.getByRole('button',{name:'Replay audio preview',exact:true}).isEnabled());check('saved project retains the accepted synthetic source',await page.evaluate(()=>window.__speechUI.store.getState().saveProject()));
    const end=1+generated.duration,exported=path.join(output,'exported.wav');check('ordinary offline export renders cloned speech',await page.evaluate(({file,end})=>window.__speechUI.bridge.renderProject({source:'master',startTime:0,endTime:end,filePath:file,format:'wav',sampleRate:48000,bitDepth:32,channels:2,normalize:false,addTail:false,tailLength:0}),{file:exported,end}));
    fixture={generated,reference,source,clip,exported,end,project:path.join(output,'cloning.osproj')};await writeFile(path.join(output,'fixture.json'),JSON.stringify(fixture,null,2));
  }else{
    check('recalled clip and vocal source retain cloning provenance',await page.evaluate(id=>{const s=window.__speechUI.store.getState();return s.tracks[0].clips[0].speechSynthesis.clone.id===id&&s.productionDocument.voices[0].speech.clone.id===id;},reference.id));
    await cloning.getByRole('button',{name:'Refresh voices',exact:true}).click();await cloning.getByLabel('Saved voice',{exact:true}).locator(`option[value="${reference.id}"]`).waitFor({state:'attached'});await cloning.getByLabel('Saved voice',{exact:true}).selectOption(reference.id);check('encrypted reference survives fresh app/profile restart',true);
    await cloning.getByText('Manage saved voice',{exact:true}).click();await cloning.getByRole('button',{name:'Delete owned reference',exact:true}).click();await cloning.getByRole('button',{name:'Confirm reference deletion',exact:true}).click();await cloning.getByLabel('Saved voice',{exact:true}).locator(`option[value="${reference.id}"]`).waitFor({state:'detached'});await access(referencePath);await access(generated.filePath);check('explicit reference deletion preserves original fixture and accepted output',true);
    const inspected=await page.evaluate(async requestId=>{const {bridge,store}=window.__speechUI;return bridge.productionLibrary('speechGet',{projectId:store.getState().projectPersistentId,requestId});},generated.requestId);check('accepted request remains verifiable after reference deletion',inspected.success===true&&inspected.job.sha256===generated.sha256);
    const failed=await page.evaluate(async reference=>{
      const {bridge,store}=window.__speechUI,requestId=crypto.randomUUID(),cue=store.getState().productionDocument.cues[0];const reply=await bridge.sessionInterchange('start',{mode:'speechSynthesize',provider:'qwen3-local',requestId,projectId:store.getState().projectPersistentId,cue,text:cue.text.trim(),voiceId:reference.id,rate:1,referenceId:reference.id,referenceHash:reference.sha256});if(!reply.started)throw new Error('Task did not start');for(let i=0;i<100;i++){const r=await bridge.sessionInterchange('status',{requestId});if(r.state!=='running')return r;await new Promise(done=>setTimeout(done,100));}throw new Error('Deleted reference request did not finish');
    },reference);check('new generation with a deleted reference fails explicitly',failed.state==='error'&&/reference is missing/.test(failed.error));
    const recalled=path.join(output,'recalled.wav');check('recalled accepted speech exports independently of the reference/runtime',await page.evaluate(({file,end})=>window.__speechUI.bridge.renderProject({source:'master',startTime:0,endTime:end,filePath:file,format:'wav',sampleRate:48000,bitDepth:32,channels:2,normalize:false,addTail:false,tailLength:0}),{file:recalled,end:fixture.end}));
    check('saved project contains no owned reference audio or vault path',!/(?:\.voice|VoiceCloning|"audio"\s*:)/.test(await readFile(fixture.project,'utf8')));await writeFile(path.join(output,'recall-artifacts.json'),JSON.stringify({recalled,generated},null,2));
  }
  check('no uncaught frontend errors',errors.length===0);await writeFile(path.join(output,`${phase}.json`),JSON.stringify({checks,errors,generated,reference,appSha256:createHash('sha256').update(await readFile(app)).digest('hex'),subjectiveQuality:'not_asserted',humanSpeakerLikeness:'not_asserted',hardware:'not_asserted',deadlineQualification:'pending'},null,2));console.log(JSON.stringify({phase,pass:true,checks:checks.length}));
  await page.evaluate(()=>window.__speechUI.bridge.quitApplication()).catch(e=>{if(!/closed|disconnected|destroyed/i.test(String(e)))throw e;});
}catch(error){if(page){await page.screenshot({path:path.join(output,`${phase}-failure.png`)}).catch(()=>{});await writeFile(path.join(output,`${phase}-body.txt`),await page.locator('body').innerText()).catch(()=>{});}await writeFile(path.join(output,`${phase}-failure.json`),JSON.stringify({checks,errors,error:String(error)},null,2));throw error;}finally{await browser.close().catch(()=>{});}
