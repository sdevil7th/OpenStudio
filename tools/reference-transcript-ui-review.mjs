// Real protected vault, packaged editor, and one bounded Qwen ICL request.
// Uses a permitted artificial formant fixture, never a person's voice.
import {createRequire} from 'node:module';
import {mkdir,readFile,readdir,writeFile,access} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import path from 'node:path';
const require=createRequire(new URL('../frontend/package.json',import.meta.url)),{chromium}=require('playwright');
const arg=n=>process.argv[process.argv.indexOf(n)+1],app=arg('--app'),output=arg('--output'),port=arg('--port'),phase=arg('--phase');
const fixture=JSON.parse(await readFile(new URL('../output/review/reference-transcript-fixture/fixture.json',import.meta.url),'utf8'));
await mkdir(output,{recursive:true});
const bridgeFile=(await readdir(path.join(path.dirname(app),'webui/assets'))).find(n=>/^NativeBridge-.*\.js$/.test(n));
let browser,page,ownedReference;const checks=[],errors=[],check=(name,pass)=>{checks.push({name,pass});if(!pass)throw Error(name);};
const dialog=()=>page.getByRole('dialog',{name:/^(Dialogue & Dubbing|Speech & Voices|Video & Export|Project Versions & Review|Score Exchange)$/}),btn=n=>dialog().getByRole('button',{name:n,exact:true}),field=n=>dialog().getByLabel(n,{exact:true});
const editor=()=>dialog().getByRole('region',{name:'Protected reference transcript',exact:true});
const doc=()=>page.evaluate(()=>window.__transcriptUI.store.getState().productionDocument);
const library=(action,options={})=>page.evaluate(({action,options})=>window.__transcriptUI.bridge.productionLibrary(action,options),{action,options});
const metadata=async id=>(await library('speechCloneList')).references.find(r=>r.id===id);
const waitRevision=async n=>page.waitForFunction(n=>document.querySelector('[aria-label="Protected reference transcript"]')?.textContent.includes(`revision ${n}`),n);
async function openTranscript(){
  const load=btn('Load saved reference transcript');
  if(!await load.isVisible())await dialog().getByText('Reference transcript (optional)',{exact:true}).click();
  await load.click();
}
try{
 for(let i=0;i<100;i++){try{browser=await chromium.connectOverCDP(`http://127.0.0.1:${port}`);break;}catch{await new Promise(r=>setTimeout(r,200));}}
 if(!browser)throw Error('Packaged WebView unavailable');
 for(let i=0;i<100;i++){page=browser.contexts().flatMap(c=>c.pages()).find(p=>p.url().startsWith('https://juce.backend'));if(page)break;await new Promise(r=>setTimeout(r,200));}
 if(!page)throw Error('Native page missing');page.on('pageerror',e=>errors.push(e.message));
 await page.addLocatorHandler(page.getByRole('dialog',{name:'Recover an interrupted session',exact:true}),async d=>d.getByRole('button',{name:'Later',exact:true}).click());
 await page.waitForSelector('[aria-label="Main workspace"]');await page.locator('[data-qa="app-startup-loading"]').waitFor({state:'hidden'});
 await page.evaluate(async({bridgeFile,output,phase})=>{
   const app=await import(document.querySelector('script[type="module"][src]').src),store=Object.values(app).find(v=>typeof v?.getState==='function'&&Array.isArray(v.getState()?.tracks));
   const bridge=Object.values(await import(new URL(`./assets/${bridgeFile}`,location.href).href)).find(v=>typeof v?.productionLibrary==='function');
   if(!store||!bridge?.isNative)throw Error('Actual native bridge missing');window.__transcriptUI={store,bridge};
   store.setState({autoBackupEnabled:false,showGettingStarted:false,inputProfileOnboardingSeen:true});
   if(phase==='initial')store.setState({projectName:'Protected transcripts QA',projectPath:`${output}/transcripts.osproj`,productionDocument:{version:1,voices:[],reviews:[],video:null,characters:[{id:'speaker',name:'QA artificial speaker',language:'en'}],cues:[{id:'cue',start:1,end:21,text:'Open Studio speaks locally. One, two, three.',kind:'speech',voiceId:'',dialogue:{characterId:'speaker',language:'en',status:'draft',notes:'',takes:[],accepted:null}}]}});
 },{bridgeFile,output,phase});
 let saved;
 if(phase==='recall'){
   saved=JSON.parse(await readFile(path.join(output,'fixture.json'),'utf8'));ownedReference=saved.reference.id;
   check('new app loads collected project',await page.evaluate(file=>window.__transcriptUI.store.getState().loadProject(file),saved.collection.projectPath));
 }
 await page.getByRole('menuitem',{name:'View menu',exact:true}).click();await page.getByRole('menuitem',{name:'Dialogue & Dubbing…',exact:true}).click();
 await page.getByLabel('Dialogue cue sheet',{exact:true}).getByRole('button').first().click();await btn('Open speech generation and vocal sources').click();
 await btn('Voice reference').click();await btn('Refresh voices').click();
 if(phase==='initial'){
   check('existing pinned runtime ready without setup/download',(await library('speechCloneStatus')).ready===true);
   const registered=await library('speechCloneAdd',{filePath:fixture.filePath,start:0,duration:fixture.duration,label:'Transcript QA artificial reference',rights:'permission',scope:'Private software QA; no human likeness claim.',evidence:fixture.permission,confirmed:true});
   check('real protected reference registration succeeds',registered.success&&!!registered.reference.id);ownedReference=registered.reference.id;await writeFile(path.join(output,'owned-reference.json'),JSON.stringify(registered.reference,null,2));
   await btn('Voice reference').click();await btn('Refresh voices').click();await field('Saved voice').selectOption(ownedReference);
   await btn('Save reference for character').click();await page.waitForFunction(()=>!!window.__transcriptUI.store.getState().productionDocument.characters[0].voiceBinding);
   const originalBinding=(await doc()).characters[0].voiceBinding;
   await openTranscript();await field('Reference interval transcript').waitFor();check('legacy reference opens empty transcript',await field('Reference interval transcript').inputValue()==='');
   await field('Reference interval transcript').fill(fixture.text);check('save requires explicit transcript review',!await btn('Save protected transcript').isEnabled());
   await field('I checked these words against the exact permitted reference interval').check();await btn('Save protected transcript').click();await waitRevision(1);
   let reference=await metadata(ownedReference);check('saved transcript is fingerprint-only in catalogue',reference.transcript.revision===1&&!JSON.stringify(reference).includes(fixture.text)&&!('text' in reference.transcript));
   const vault=path.join(process.env.APPDATA,'OpenStudio/VoiceCloning/references',`${ownedReference}.voice`);check('vault has no plaintext transcript',!(await readFile(vault)).includes(Buffer.from(fixture.text)));
   await btn('Check character voice').click();await dialog().getByText(/saved protected reference is missing, changed/).waitFor();check('transcript edit invalidates old character binding',JSON.stringify((await doc()).characters[0].voiceBinding)===JSON.stringify(originalBinding)&&!await btn('Generate with character voice').isEnabled());
   await btn('Save reference for character').click();await btn('Check character voice').click();await dialog().getByRole('region',{name:'Character voice binding'}).getByText(/Protected reference verified/).waitFor();
   await btn('Generate with character voice').click();await Promise.race([
     btn('Use speech result on original cue').waitFor({timeout:900000}),
     dialog().getByRole('alert').waitFor({timeout:900000}).then(async()=>{throw Error(await dialog().getByRole('alert').innerText());})
   ]);
   const projectId=await page.evaluate(()=>window.__transcriptUI.store.getState().projectPersistentId),history=await library('speechHistory',{projectId}),generated=history.jobs.find(j=>j.state==='done');
   check('real generation uses transcript mode and confirms end of speech',['qwen-reference-text-seed42-max250-v1','qwen-reference-text-seed43-max250-v1'].includes(generated?.generationPolicy)&&generated.endOfSpeech===true&&generated.clone.transcript.sha256===reference.transcript.sha256&&generated.clone.transcript.revision===1);
   const journal=await readFile(path.join(path.dirname(generated.filePath),'job.json'),'utf8');check('generation history excludes private transcript words',!journal.includes(fixture.text)&&!journal.includes('transcriptText'));
   await btn('Use speech result on original cue').click();await page.waitForFunction(()=>window.__transcriptUI.store.getState().productionDocument.voices.length===1);
   await btn('Dialogue & Dubbing').click();await page.getByLabel('Dialogue cue sheet',{exact:true}).getByRole('button').first().click();await btn(`Accept ${(await doc()).cues[0].dialogue.takes[0].label}`).click();await page.waitForFunction(()=>window.__transcriptUI.store.getState().productionDocument.cues[0].dialogue.status==='approved');const accepted=(await doc()).cues[0].dialogue.accepted.takeId;
   await btn('Open speech generation and vocal sources').click();await btn('Voice reference').click();await btn('Refresh voices').click();await field('Saved voice').selectOption(ownedReference);await openTranscript();await field('Reference interval transcript').waitFor();
   check('editor reload retains exact private words',await field('Reference interval transcript').inputValue()===fixture.text);
   await field('Reference interval transcript').fill('Unsaved draft is not used.');await btn('Discard transcript draft').click();check('discard restores saved transcript without a vault mutation',await field('Reference interval transcript').inputValue()===fixture.text&&(await metadata(ownedReference)).transcript.revision===1);
   await btn('Clear saved reference transcript').click();await editor().getByText(/Enter the exact words spoken/).waitFor();reference=await metadata(ownedReference);check('clear keeps audio and advances revision',reference.sha256===registered.reference.sha256&&reference.transcript.revision===2&&reference.transcript.sha256==='');
   const stale=await library('speechCloneSaveTranscript',{referenceId:ownedReference,referenceHash:reference.sha256,transcriptRevision:1,transcriptText:'Stale editor words',confirmed:true});check('stale writer cannot overwrite newer vault state',stale.success===false&&/changed/.test(stale.error));
   await field('Reference interval transcript').fill(fixture.text);await field('I checked these words against the exact permitted reference interval').check();await btn('Save protected transcript').click();await waitRevision(3);await btn('Save reference for character').click();
   check('transcript changes preserve accepted take and original generation identity',(await doc()).cues[0].dialogue.accepted.takeId===accepted&&(await doc()).cues[0].dialogue.status==='approved'&&(await doc()).voices[0].speech.clone.transcript.revision===1);
   await editor().scrollIntoViewIfNeeded();await page.screenshot({path:path.join(output,'transcript.png')});await page.setViewportSize({width:800,height:800});await editor().scrollIntoViewIfNeeded();await page.screenshot({path:path.join(output,'transcript-narrow.png')});check('editor fits narrow viewport',await editor().evaluate(el=>el.scrollWidth<=el.clientWidth+1));
   check('native project save succeeds',await page.evaluate(()=>window.__transcriptUI.store.getState().saveProject()));await btn('Close').click();
   const json=await readFile(path.join(output,'transcripts.osproj'),'utf8');check('project carries hashes and revisions without private transcript words',!json.includes(fixture.text)&&!json.includes('transcriptText')&&!json.includes('.voice'));
   const collection=await page.evaluate(({json,output})=>window.__transcriptUI.bridge.collectProjectMedia(json,`${output}/transcripts.osproj`,output,'Collected transcripts'),{json,output});check('collection carries generated speech only',collection.success&&collection.copied===1);
   await writeFile(path.join(output,'fixture.json'),JSON.stringify({reference:await metadata(ownedReference),generated,accepted,collection},null,2));
 }else{
   await field('Saved voice').selectOption(ownedReference);await openTranscript();await field('Reference interval transcript').waitFor();
   check('protected transcript survives full app restart',await field('Reference interval transcript').inputValue()===fixture.text&&(await metadata(ownedReference)).transcript.revision===3);
   check('accepted result retains earlier transcript revision',(await doc()).voices[0].speech.clone.transcript.revision===1&&(await doc()).cues[0].dialogue.accepted.takeId===saved.accepted);
   await dialog().getByText('Manage saved voice',{exact:true}).click();await btn('Delete owned reference').click();await btn('Confirm reference deletion').click();await field('Saved voice').locator(`option[value="${ownedReference}"]`).waitFor({state:'detached'});
   check('delete removes transcript and reference together',!(await metadata(ownedReference)));await access(fixture.filePath);await access(saved.generated.filePath);
   const verified=await library('speechGet',{projectId:saved.generated.projectId,requestId:saved.generated.requestId});check('generated audio remains verifiable after reference deletion',verified.success&&verified.job.sha256===saved.generated.sha256&&verified.job.clone.transcript.revision===1);
 }
 check('no uncaught frontend errors',errors.length===0);
 await writeFile(path.join(output,`${phase}-checks.json`),JSON.stringify({checks,errors,hardware:'not_asserted',speechQuality:'not_asserted',humanLikeness:'not_asserted',deadlineQualification:'pending'},null,2));console.log(JSON.stringify({pass:true,phase,checks:checks.length}));
 await page.evaluate(()=>window.__transcriptUI.bridge.quitApplication()).catch(e=>{if(!/closed|disconnected|destroyed/i.test(String(e)))throw e;});
}catch(error){if(page){await page.screenshot({path:path.join(output,`${phase}-failure.png`)}).catch(()=>{});await writeFile(path.join(output,`${phase}-body.txt`),await page.locator('body').innerText()).catch(()=>{});}await writeFile(path.join(output,`${phase}-failure.json`),JSON.stringify({checks,errors,error:String(error),ownedReference},null,2));throw error;}
finally{if(browser)await browser.close().catch(()=>{});}
