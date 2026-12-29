import { deleteVoiceFixture } from "./voice-fixture-cleanup.mjs";
// Packaged WebView/native generation with an artificial, permitted reference.
// These checks establish language routing and publication, not spoken quality.
import {createRequire} from 'node:module';
import {mkdir,readFile,readdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
const require=createRequire(new URL('../frontend/package.json',import.meta.url)),{chromium}=require('playwright');
const arg=n=>process.argv[process.argv.indexOf(n)+1],app=arg('--app'),output=arg('--output'),port=arg('--port'),phase=arg('--phase');
const fixture=JSON.parse(await readFile(new URL('../output/review/reference-transcript-fixture/fixture.json',import.meta.url),'utf8'));
const cases=[{tag:'es',name:'Spanish',text:'Hola. Esta es una prueba local.'},{tag:'de',name:'German',text:'Hallo. Dies ist ein lokaler Test.'},{tag:'ja',name:'Japanese',text:'こんにちは。これは音声のテストです。'}];
await mkdir(output,{recursive:true});
const bridgeFile=(await readdir(path.join(path.dirname(app),'webui/assets'))).find(n=>/^NativeBridge-.*\.js$/.test(n));
let browser,page,ownedReference,fixtureHash;const checks=[],errors=[],generated=[];
const check=(name,pass)=>{checks.push({name,pass});if(!pass)throw Error(name);};
const dialog=()=>page.getByRole('dialog',{name:/^(Dialogue & Dubbing|Speech & Voices|Video & Export|Project Versions & Review|Score Exchange)$/}),btn=n=>dialog().getByRole('button',{name:n,exact:true}),field=n=>dialog().getByLabel(n,{exact:true});
const doc=()=>page.evaluate(()=>window.__languageUI.store.getState().productionDocument);
const library=(action,options={})=>page.evaluate(({action,options})=>window.__languageUI.bridge.productionLibrary(action,options),{action,options});
const openCue=async i=>{await page.getByLabel('Dialogue cue sheet',{exact:true}).getByRole('button').nth(i).click();await btn('Open speech generation and vocal sources').click();};
try{
 for(let i=0;i<100;i++){try{browser=await chromium.connectOverCDP(`http://127.0.0.1:${port}`);break;}catch{await new Promise(r=>setTimeout(r,200));}}
 if(!browser)throw Error('Packaged WebView unavailable');
 for(let i=0;i<100;i++){page=browser.contexts().flatMap(c=>c.pages()).find(p=>p.url().startsWith('https://juce.backend'));if(page)break;await new Promise(r=>setTimeout(r,200));}
 if(!page)throw Error('Native page missing');page.on('pageerror',e=>errors.push(e.message));
 await page.addLocatorHandler(page.getByRole('dialog',{name:'Recover an interrupted session',exact:true}),async d=>d.getByRole('button',{name:'Later',exact:true}).click());
 await page.waitForSelector('[aria-label="Main workspace"]');await page.locator('[data-qa="app-startup-loading"]').waitFor({state:'hidden'});
 await page.evaluate(async({bridgeFile,output,phase,cases})=>{
  const app=await import(document.querySelector('script[type="module"][src]').src),store=Object.values(app).find(v=>typeof v?.getState==='function'&&Array.isArray(v.getState()?.tracks));
  const bridge=Object.values(await import(new URL(`./assets/${bridgeFile}`,location.href).href)).find(v=>typeof v?.productionLibrary==='function');
  if(!store||!bridge?.isNative)throw Error('Actual native bridge missing');window.__languageUI={store,bridge};
  store.setState({autoBackupEnabled:false,showGettingStarted:false,inputProfileOnboardingSeen:true});
  if(phase==='initial')store.setState({projectName:'Cloning languages QA',projectPath:`${output}/languages.osproj`,productionDocument:{version:1,voices:[],reviews:[],video:null,characters:cases.map(c=>({id:'speaker-'+c.tag,name:c.name,language:c.tag})),cues:cases.map((c,i)=>({id:c.tag,start:1+i*20,end:20+i*20,text:c.text,kind:'speech',voiceId:'',dialogue:{characterId:'speaker-'+c.tag,language:c.tag,status:'draft',notes:'',takes:[],accepted:null}}))}});
 },{bridgeFile,output,phase,cases});
 let saved;
 if(phase==='recall'){
  saved=JSON.parse(await readFile(path.join(output,'fixture.json'),'utf8'));ownedReference=saved.reference.id;
  check('collected project loads in a fresh app',await page.evaluate(file=>window.__languageUI.store.getState().loadProject(file),saved.collection.projectPath));
 }
 await page.getByRole('menuitem',{name:'View menu',exact:true}).click();await page.getByRole('menuitem',{name:/^Dialogue & Dubbing/}).click();
 if(phase==='initial'){
  try {
   const prior=JSON.parse(await readFile(path.join(output,'initial-failure.json'),'utf8'));
   const row=prior.ownedReference && (await library('speechCloneList')).references.find(r=>r.id===prior.ownedReference);
   if (row && row.label==='Language QA artificial reference' && row.sha256===prior.fixtureHash)
    check('prior failed-run test reference deleted',(await deleteVoiceFixture(library,row)).success===true);
  }catch(e){if(e.code!=='ENOENT')throw e;}
  check('pinned runtime ready without setup',(await library('speechCloneStatus')).ready===true);
  const registered=await library('speechCloneAdd',{filePath:fixture.filePath,start:0,duration:fixture.duration,label:'Language QA artificial reference',rights:'permission',scope:'Private multilingual software QA; no human likeness claim.',evidence:fixture.permission,confirmed:true});
  check('protected artificial reference registered',registered.success===true);ownedReference=registered.reference.id;fixtureHash=registered.reference.sha256;
  // Cross-language output with a reviewed English reference transcript.
  const updated=await library('speechCloneSaveTranscript',{referenceId:ownedReference,referenceHash:registered.reference.sha256,transcriptRevision:0,transcriptText:fixture.text,confirmed:true});check('English reference transcript saved',updated.success===true);
  for(let i=0;i<cases.length;i++){
   const c=cases[i];await openCue(i);await btn('Voice reference').click();await btn('Refresh voices').click();await field('Saved voice').selectOption(ownedReference);
   check(`${c.name}: conflicting default output language blocks generation`,!await btn('Generate saved cue with this reference').isEnabled());
   check('ten explicit languages exposed',await field('Output language').locator('option').count()===10);
   await field('Output language').selectOption(c.tag);check(`${c.name}: explicit matching language enables generation`,await btn('Generate saved cue with this reference').isEnabled());
   await btn('Save reference for character').click();await page.waitForFunction(({i,tag})=>window.__languageUI.store.getState().productionDocument.characters[i].voiceBinding?.language===tag,{i,tag:c.tag});
   await btn('Check character voice').click();await dialog().getByRole('region',{name:'Character voice binding'}).getByText(/Protected reference verified/).waitFor();
   await btn('Generate with character voice').click();
   const activeProject=await page.evaluate(()=>window.__languageUI.store.getState().projectPersistentId);
   for(let attempt=0;attempt<300;attempt++){
    const pending=(await library('speechHistory',{projectId:activeProject})).jobs.find(j=>j.cue?.id===c.tag);
    if(pending&&['error','cancelled','interrupted'].includes(pending.state))throw Error(`${c.name}: ${pending.error}`);
    if(pending?.state==='done')break;
    await new Promise(resolve=>setTimeout(resolve,1000));
   }
   await btn('Use speech result on original cue').waitFor({timeout:5000});
   const projectId=await page.evaluate(()=>window.__languageUI.store.getState().projectPersistentId),history=await library('speechHistory',{projectId}),job=history.jobs.find(j=>j.state==='done'&&j.cue.id===c.tag);
   check(`${c.name}: model confirms exact language, EOS and reference-text mode`,job?.language===c.name&&job.endOfSpeech===true&&['qwen-reference-text-seed42-max250-v1','qwen-reference-text-seed43-max250-v1'].includes(job.generationPolicy)&&job.clone.transcript.language==='en'&&job.duration<20&&job.sampleRate===24000);
   generated.push(job);await writeFile(path.join(output,'generation-progress.json'),JSON.stringify(generated,null,2));
   await btn('Use speech result on original cue').click();await page.waitForFunction(n=>window.__languageUI.store.getState().productionDocument.voices.length===n,i+1);
   await btn('Dialogue & Dubbing').click();await page.getByLabel('Dialogue cue sheet',{exact:true}).getByRole('button').nth(i).click();
   const take=(await doc()).cues[i].dialogue.takes[0];await btn(`Accept ${take.label}`).click();await page.waitForFunction(i=>window.__languageUI.store.getState().productionDocument.cues[i].dialogue.status==='approved',i);
  }
  // A real non-English fit, through the same UI and native publication path.
  const j=generated[2];await field('Dialogue end (seconds)').fill(String(j.cue.start+j.duration*.95));await btn('Save dialogue cue').click();await btn('Open speech generation and vocal sources').click();
  await btn('Refresh speech history').click();await field('Speech request history').selectOption(j.requestId);await btn('Inspect completed speech result').click();await btn('Create timing-fit alternative').click();
  await page.waitForFunction(()=>document.querySelector('[aria-label="Speech timing fit"]')?.textContent.includes('alternatives are not stretched repeatedly'),null,{timeout:120000});
  const fits=await library('speechHistory',{projectId:j.projectId});const fit=fits.jobs.find(v=>v.fit?.sourceRequestId===j.requestId);check('Japanese timing alternative preserves language and parent identity',fit?.language==='Japanese'&&fit.fit.sourceSha256===j.sha256&&Math.abs(fit.duration-j.duration*.95)<1/24000);
  check('native project save',await page.evaluate(()=>window.__languageUI.store.getState().saveProject()));await btn('Close').click();
  const json=await readFile(path.join(output,'languages.osproj'),'utf8');check('private reference words excluded from project',!json.includes(fixture.text)&&!json.includes('.voice'));
  const collection=await page.evaluate(({json,output})=>window.__languageUI.bridge.collectProjectMedia(json,`${output}/languages.osproj`,output,'Collected languages'),{json,output});check('collection carries three adopted outputs',collection.success&&collection.copied===3);
  await writeFile(path.join(output,'fixture.json'),JSON.stringify({reference:updated.reference,generated,fit,collection},null,2));
 }else{
  for(let i=0;i<cases.length;i++){
   const c=cases[i],d=await doc();check(`${c.name}: binding and accepted source recall`,d.characters[i].voiceBinding.language===c.tag&&d.voices.find(v=>v.speech?.language===c.name)&&d.cues[i].dialogue.accepted.language===c.tag);
   await openCue(i);await btn('Check character voice').click();await dialog().getByRole('region',{name:'Character voice binding'}).getByText(/Protected reference verified/).waitFor();await btn('Dialogue & Dubbing').click();
  }
  check('owned test reference deleted',(await deleteVoiceFixture(library,saved.reference)).success===true);
  for(const j of saved.generated){const verified=await library('speechGet',{projectId:j.projectId,requestId:j.requestId});check(`${j.language}: audio remains verifiable after reference deletion`,verified.success&&verified.job.sha256===j.sha256&&verified.job.language===j.language);}
 }
 check('no uncaught frontend errors',errors.length===0);await page.screenshot({path:path.join(output,`${phase}.png`)});
 await writeFile(path.join(output,`${phase}-checks.json`),JSON.stringify({checks,errors,pronunciation:'not_asserted',humanLikeness:'not_asserted',nativeSpeakerAcceptance:'pending',deadlineQualification:'pending'},null,2));console.log(JSON.stringify({pass:true,phase,checks:checks.length}));
 await page.evaluate(()=>window.__languageUI.bridge.quitApplication()).catch(e=>{if(!/closed|disconnected|destroyed/i.test(String(e)))throw e;});
}catch(error){if(page){await page.screenshot({path:path.join(output,`${phase}-failure.png`)}).catch(()=>{});await writeFile(path.join(output,`${phase}-body.txt`),await page.locator('body').innerText()).catch(()=>{});}await writeFile(path.join(output,`${phase}-failure.json`),JSON.stringify({checks,errors,error:String(error),ownedReference,fixtureHash},null,2));throw error;}
finally{if(browser)await browser.close().catch(()=>{});}
