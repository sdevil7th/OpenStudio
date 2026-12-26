import { deleteVoiceFixture } from "./voice-fixture-cleanup.mjs";
// Real protected vault, packaged editor, and one bounded Qwen ICL request.

// Uses a permitted artificial formant fixture, never a person's voice.

import {createRequire} from 'node:module';

import {mkdir,readFile,readdir,writeFile,access} from 'node:fs/promises';

import {createHash} from 'node:crypto';

import path from 'node:path';

const require=createRequire(new URL('../frontend/package.json',import.meta.url)),{chromium}=require('playwright');

const arg=n=>process.argv[process.argv.indexOf(n)+1],app=arg('--app'),output=arg('--output'),port=arg('--port'),phase='initial';

const fixture=JSON.parse(await readFile(new URL('../output/review/reference-transcript-fixture/fixture.json',import.meta.url),'utf8'));

await mkdir(output,{recursive:true});

const bridgeFile=(await readdir(path.join(path.dirname(app),'webui/assets'))).find(n=>/^NativeBridge-.*\.js$/.test(n));

let browser,page,ownedReference,fixtureHash;const checks=[],errors=[],check=(name,pass)=>{checks.push({name,pass});if(!pass)throw Error(name);};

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



 check('optional pinned transcription model ready',(await library('speechCloneAsrStatus')).ready===true);
 const modelReadme=path.join(process.env.APPDATA,'OpenStudio/VoiceCloning/qwen3-tts-06b-cpu-v1/reference-asr/model/README.md');
 const intact=await readFile(modelReadme);
 try{const changed=Buffer.from(intact);changed[changed.length-1]^=1;await writeFile(modelReadme,changed);check('damaged model exposes setup again',(await library('speechCloneAsrStatus')).ready===false);}
 finally{await writeFile(modelReadme,intact);}
 check('restored pinned model is ready',(await library('speechCloneAsrStatus')).ready===true);


 const registered=await library('speechCloneAdd',{filePath:fixture.filePath,start:0,duration:fixture.duration,label:'ASR QA artificial reference',rights:'permission',scope:'Private software QA; no human likeness claim.',evidence:fixture.permission,confirmed:true});

 check('real protected reference registered',registered.success&&!!registered.reference.id);ownedReference=registered.reference.id;fixtureHash=registered.reference.sha256;

 await writeFile(path.join(output,'owned-reference.json'),JSON.stringify(registered.reference,null,2));

 await page.getByRole('menuitem',{name:'View menu',exact:true}).click();await page.getByRole('menuitem',{name:/^Speech & Voices/}).click();

 await btn('Voice reference').click();await btn('Refresh voices').click();await field('Saved voice').selectOption(ownedReference);

 await openTranscript();await field('Reference interval transcript').waitFor();

 await btn('Check local transcription').click();await btn('Transcribe reference into draft').waitFor();

 const before=JSON.stringify(await doc());const began=Date.now();

 await btn('Transcribe reference into draft').click();

 await editor().getByText('Automatic draft loaded for review. Your saved transcript has not changed.',{exact:true}).waitFor({timeout:130000});

 const words=await field('Reference interval transcript').inputValue();

 check('real offline model returns an editable nonempty draft',words.trim().length>10&&words.length<=1000);

 check('draft does not change saved reference or project',!(await metadata(ownedReference)).transcript&&JSON.stringify(await doc())===before);

 check('review is required before saving automatic words',!(await field('I checked these words against the exact permitted reference interval').isChecked())&&await btn('Save protected transcript').isDisabled());

 await editor().screenshot({path:path.join(output,'automatic-draft.png')});

 await btn('Discard transcript draft').click();check('discard restores the saved empty transcript',await field('Reference interval transcript').inputValue()==='');

 await field('Reference interval transcript').fill('Unfinished user draft');check('automatic transcription cannot replace an unfinished draft',await btn('Transcribe reference into draft').isDisabled());await btn('Discard transcript draft').click();

 await btn('Transcribe reference into draft').click();await btn('Cancel task').click();await btn('Transcribe reference into draft').waitFor();

 for(let i=0;i<100&&await btn('Transcribe reference into draft').isDisabled();i++)await page.waitForTimeout(100);

 check('cancel returns control without saving or publishing words',await field('Reference interval transcript').inputValue()===''&&!(await metadata(ownedReference)).transcript);

 // Save reviewed fixture words through the real UI; ASR itself never saves them.

 await field('Reference interval transcript').fill(fixture.text);await field('I checked these words against the exact permitted reference interval').check();await btn('Save protected transcript').click();await waitRevision(1);

 check('reviewed transcript still uses protected revisioned save',(await metadata(ownedReference)).transcript.revision===1);

 const vault=await readFile(path.join(process.env.APPDATA,'OpenStudio/VoiceCloning/references',ownedReference+'.voice'));

 check('saved reference contains no plaintext words',!vault.includes(Buffer.from(fixture.text)));

 await writeFile(path.join(output,'diagnostic.json'),JSON.stringify({model:'whisper-tiny-en-cpu-v1',elapsedIncludingUI:Date.now()-began,expectedSyntheticFixture:fixture.text,recognizedSyntheticFixture:words,accuracy:'diagnostic_only',humanSpeech:'not_asserted'},null,2));

 await dialog().getByText('Manage saved voice',{exact:true}).click();await btn('Delete owned reference').click();await btn('Confirm reference deletion').click();await field('Saved voice').locator(`option[value="${ownedReference}"]`).waitFor({state:'detached'});check('owned reference cleaned up',!(await metadata(ownedReference)));ownedReference=undefined;

 check('no uncaught frontend errors',errors.length===0);

 await writeFile(path.join(output,'checks.json'),JSON.stringify({checks,errors,deadlineQualification:'pending'},null,2));console.log(JSON.stringify({pass:true,checks:checks.length}));

 await page.evaluate(()=>window.__transcriptUI.bridge.quitApplication()).catch(()=>{});

}catch(error){if(page){await page.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});await writeFile(path.join(output,'body.txt'),await page.locator('body').innerText()).catch(()=>{});}await writeFile(path.join(output,'failure.json'),JSON.stringify({checks,errors,error:String(error),ownedReference},null,2));throw error;}

finally{
 if(page&&ownedReference){
  const row=await metadata(ownedReference).catch(()=>null);
  if(row?.sha256===fixtureHash && row?.label==='ASR QA artificial reference')await deleteVoiceFixture(library,row).catch(()=>{});
 }
 if(browser)await browser.close().catch(()=>{});
}
