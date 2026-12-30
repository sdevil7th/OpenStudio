import { deleteVoiceFixture } from "./voice-fixture-cleanup.mjs";
// Real packaged UI + installed Windows voice. The translation phase explicitly opts into model downloads.
import {createRequire} from 'node:module';
import {mkdir,readFile,readdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
const require=createRequire(new URL('../frontend/package.json',import.meta.url)),{chromium}=require('playwright');
const arg=n=>process.argv[process.argv.indexOf(n)+1],app=arg('--app'),output=arg('--output'),port=arg('--port'),phase=arg('--phase');
await mkdir(output,{recursive:true});const bridgeFile=(await readdir(path.join(path.dirname(app),'webui/assets'))).find(n=>/^NativeBridge-.*\.js$/.test(n));
let browser,page,ownedReference;const checks=[],errors=[],check=(name,pass)=>{checks.push({name,pass});if(!pass)throw Error(name);};
import { openDialogue } from './open-dialogue-review.mjs';
const dialog=()=>page.getByRole('dialog',{name:/^(Dialogue & Dubbing|Speech & Voices|Video & Export|Project Versions & Review|Score Exchange)$/}),btn=n=>dialog().getByRole('button',{name:n,exact:true}),field=n=>dialog().getByLabel(n,{exact:true});
async function setupTranslation(name) {
  await btn("Translation setup in AI Tools").click();
  const hub = page.getByRole("dialog", {name:"AI Tools Setup", exact:true});
  const pack = hub.getByRole("region", {name, exact:true});
  const install = pack.getByRole("button", {name:/^(Download and install model|Verify or repair model)$/});
  await install.waitFor();
  check(name + " requires explicit consent in AI Tools", await install.isDisabled());
  await pack.getByRole("checkbox", {name:/Allow OpenStudio to download/}).check();
  await install.click();
  await pack.getByRole("status").filter({hasText:/^Installed$/}).waitFor({timeout:600000});
  await hub.getByRole("button", {name:"Close", exact:true}).last().click();
  await hub.waitFor({state:"hidden"});
}
const doc=()=>page.evaluate(()=>window.__dubbingUI.store.getState().productionDocument);
const library=(action,options={})=>page.evaluate(({action,options})=>window.__dubbingUI.bridge.productionLibrary(action,options),{action,options});
const section=()=>dialog().getByRole('region',{name:'Dubbing preparation',exact:true});
const detail=async title=>{const parent=dialog().locator('summary').filter({hasText:'Pronunciation, phrases & batches'});if(!await parent.evaluate(el=>el.parentElement.open))await parent.click();const summary=dialog().locator('summary').filter({hasText:title});if(!await summary.evaluate(el=>el.parentElement.open))await summary.click();};
try{
 for(let i=0;i<100;i++){try{browser=await chromium.connectOverCDP(`http://127.0.0.1:${port}`);break;}catch{await new Promise(r=>setTimeout(r,200));}}
 if(!browser)throw Error('Packaged WebView unavailable');
 for(let i=0;i<100;i++){page=browser.contexts().flatMap(c=>c.pages()).find(p=>p.url().startsWith('https://juce.backend'));if(page)break;await new Promise(r=>setTimeout(r,200));}
 if(!page)throw Error('Native page missing');page.on('pageerror',e=>errors.push(e.message));
 await page.addLocatorHandler(page.getByRole('dialog',{name:'Recover an interrupted session',exact:true}).and(page.locator('[role=dialog]:visible').last()),async d=>{
   // Recovery can finish behind the next modal. Defer it without changing the saved session.
   await d.getByRole('button',{name:'Later',exact:true}).evaluate(button=>button.click());
 });
 await page.waitForSelector('[aria-label="Main workspace"]');await page.locator('[data-qa="app-startup-loading"]').waitFor({state:'hidden'});
 await page.evaluate(async({bridgeFile,output,phase})=>{
  const app=await import(document.querySelector('script[type="module"][src]').src),store=Object.values(app).find(v=>typeof v?.getState==='function'&&Array.isArray(v.getState()?.tracks));
  const bridge=Object.values(await import(new URL(`./assets/${bridgeFile}`,location.href).href)).find(v=>typeof v?.productionLibrary==='function');if(!store||!bridge?.isNative)throw Error('Native bridge missing');window.__dubbingUI={store,bridge};store.setState({autoBackupEnabled:false,showGettingStarted:false,inputProfileOnboardingSeen:true});
  if(phase==='translation'){
   store.setState({projectName:'Translation workflow QA',projectPath:`${output}/translation.osproj`,productionDocument:{version:1,voices:[],reviews:[],video:null,cues:['Where is the train station?','Thank you.'].map((text,i)=>({id:'source-'+i,start:1+i*4,end:4+i*4,text,voiceId:'',kind:'speech',dialogue:{characterId:'',language:'en',status:'draft',notes:'',takes:[],accepted:null}}))}});
  }else if(phase==='initial'){
   const voices=await bridge.productionLibrary('speechVoices',{}),voice=voices.voices.find(v=>v.language==='en-US');if(!voice)throw Error('Installed English QA voice required');
   const binding={version:1,provider:'windows-local',voiceId:voice.id,voiceName:voice.name,language:voice.language,rate:1,pitch:1};
   store.setState({projectName:'Dubbing preparation QA',projectPath:`${output}/dubbing.osproj`,productionDocument:{version:1,voices:[],reviews:[],video:null,characters:[{id:'speaker',name:'QA speaker',language:'en',voiceBinding:binding}],cues:['OpenStudio speaks locally.\nOne, two, three.','OpenStudio makes another short phrase.',Array(12).fill('This is a longer script for phrase preparation.').join(' ')].map((text,i)=>({id:`cue-${i}`,start:1+i*20,end:20+i*20,text,voiceId:'',kind:'speech',dialogue:{characterId:'speaker',language:'en',status:'draft',notes:'',takes:[],accepted:null}}))}});
  }
 },{bridgeFile,output,phase});
 let saved;
 if(phase==='recall'){saved=JSON.parse(await readFile(path.join(output,'fixture.json'),'utf8'));check('project opens in fresh app',await page.evaluate(file=>window.__dubbingUI.store.getState().loadProject(file),saved.projectPath));}
 await openDialogue(page);await page.getByLabel('Dialogue cue sheet',{exact:true}).getByRole('button').first().click();
 await detail('Project pronunciation dictionary');
 if(phase==='translation'){
  await detail('Reviewed translation alternative');
  await setupTranslation("OPUS · English to Spanish");
  await dialog().getByRole('status').filter({hasText:'Ready for English to Spanish'}).waitFor({timeout:600000});
  await btn('Draft in Spanish').click();
  const translated = field('Reviewed translation text');
  await page.waitForFunction(el=>el.value.includes('estaci'),await translated.elementHandle(),{timeout:120000});
  const draft = await translated.inputValue();
  check('pinned model translates a known English cue into a Spanish draft', draft==='¿Dónde está la estación de tren?');
  check('review gate preserves the source and prevents automatic acceptance', await btn('Create translated cue alternative').isDisabled() && (await doc()).cues.length===2);
  const sheet=page.getByLabel('Dialogue cue sheet',{exact:true});
  await sheet.getByRole('button').nth(1).click(); await sheet.getByRole('button').first().click();await detail('Reviewed translation alternative');
  check('changing cue preserves the translation draft',await translated.inputValue()===draft);
  await translated.fill('¿Dónde queda la estación de tren?');await field('I reviewed the translation against the saved source cue').check();await btn('Create translated cue alternative').click();
  await page.waitForFunction(()=>window.__dubbingUI.store.getState().productionDocument.cues.length===3);
  const created=(await doc()).cues.find(c=>c.dialogue?.language==='es');
  check('reviewed alternative has original interval, edited text and model revision',created?.text==='¿Dónde queda la estación de tren?'&&created.start===1&&created.end===4&&created.dialogue.notes.includes('4b002a4c')&&!created.voiceId);
  await btn('Undo').click();check('translation Undo preserves original cue',(await doc()).cues.length===2);
  await btn('Redo').click();const reopened=await page.evaluate(async file=>{const s=window.__dubbingUI.store;return await s.getState().saveProject()&&await s.getState().loadProject(file);},path.join(output,'translation.osproj'));
  check('reviewed translation and model attribution survive save and reopen',reopened&&(await doc()).cues.some(c=>c.id===created.id&&c.dialogue.notes===created.dialogue.notes));
  if (!await dialog().isVisible()) { await openDialogue(page); }
  await page.getByLabel('Dialogue cue sheet',{exact:true}).getByRole('button').first().click();await detail('Reviewed translation alternative');
  if (process.argv.includes('--multilingual') && arg('--multilingual')==='1') {
    await field('Translation model').selectOption('m2m100');
    await field('Translation target language').fill('hi');
    await setupTranslation("M2M100 · Multilingual");
    check("AI Tools preserves translation language and provider", await field('Translation target language').inputValue()==='hi' && await field('Translation model').inputValue()==='m2m100');
    await dialog().getByRole('status').filter({hasText:'Multilingual model ready'}).waitFor({timeout:600000});
    await btn('Draft translation').click();
    await page.waitForFunction(el=>/[\u0900-\u097f]/.test(el.value),await translated.elementHandle(),{timeout:120000});
    check('actual multilingual Hindi draft and locked language attribution', (await translated.inputValue()).includes('स्टेशन') && await field('Translation target language').evaluate(el=>el.readOnly));
    await field('I reviewed the translation against the saved source cue').check();
    await btn('Create translated cue alternative').click();
    await page.waitForFunction(()=>window.__dubbingUI.store.getState().productionDocument.cues.length===4);
    const hindi=(await doc()).cues.find(c=>c.dialogue?.language==='hi');
    check('multilingual alternative retains source interval and exact model revision',hindi?.start===1 && hindi.end===4 && hindi.dialogue.notes.includes('9c374f0b'));
    const sourceEs=sheet.getByRole('button').filter({hasText:'¿Dónde queda'});await sourceEs.click();
    // A linked alternative cannot be the source of another translation.
    await btn('Unlink translation').click();
    await detail('Reviewed translation alternative');
    await field('Translation target language').fill('en');await btn('Draft translation').click();
    await page.waitForFunction(el=>/train station/i.test(el.value),await translated.elementHandle(),{timeout:120000});
    check('reverse translation from the unlinked Spanish line',/train station/i.test(await translated.inputValue()));
    await field('I reviewed the translation against the saved source cue').check();await btn('Create translated cue alternative').click();
    await page.waitForFunction(()=>window.__dubbingUI.store.getState().productionDocument.cues.length===5);
    await btn('Undo').click();check('multilingual Undo keeps the Spanish original and Hindi alternative',(await doc()).cues.length===4);
    await btn('Redo').click();const recalled=await page.evaluate(async file=>{const st=window.__dubbingUI.store;return await st.getState().saveProject()&&await st.getState().loadProject(file);},path.join(output,'translation.osproj'));
    check('both reviewed multilingual alternatives survive project reopen',recalled&&(await doc()).cues.filter(c=>c.dialogue?.notes.includes('9c374f0b')).length===2);
    if (!await dialog().isVisible()) {await openDialogue(page);}
    await sheet.getByRole('button').first().click();await detail('Reviewed translation alternative');
  }
 }else if(phase==='initial'){
  await field('Pronunciation dictionary').fill('en | OpenStudio | Open Stoodio');await btn('Save pronunciation dictionary').click();await page.waitForFunction(()=>!!window.__dubbingUI.store.getState().productionDocument.speechPreparation);
  check('dictionary saves exact language and spelling',(await doc()).speechPreparation.dictionary[0].to==='Open Stoodio');await btn('Undo').click();check('dictionary Undo',!(await doc()).speechPreparation);await btn('Redo').click();check('dictionary Redo',(await doc()).speechPreparation.dictionary.length===1);
  await btn('Open speech generation and vocal sources').click();await btn('Load installed voices and history').click();await dialog().locator('summary').filter({hasText:'Find a stock voice'}).click();await field('Stock voice preference').fill('female');await btn('Suggest matching stock voice').click();
  const voiceId=await field('Installed speech voice').inputValue();const catalog=await library('speechVoices');check('suggestion uses an installed matching female voice',catalog.voices.some(v=>v.id===voiceId&&v.gender==='female'&&v.language.startsWith('en')));
  await field('Stock speech emphasis').selectOption('strong');await field('Stock pause between lines (ms)').fill('250');check('spoken preview uses dictionary and preserves line boundary',(await dialog().getByLabel('Stock spoken preview').innerText()).includes('Open Stoodio speaks locally.\nOne, two, three.'));
  await btn('Save stock controls for character').click();await page.waitForFunction(()=>window.__dubbingUI.store.getState().productionDocument.characters[0].voiceBinding.delivery?.pauseMs===250);check('delivery controls saved with character',(await doc()).characters[0].voiceBinding.delivery.emphasis==='strong');
  await btn('Generate saved speech cue').click();await btn('Use speech result on original cue').waitFor({timeout:120000});const projectId=await page.evaluate(()=>window.__dubbingUI.store.getState().projectPersistentId),history=await library('speechHistory',{projectId}),generated=history.jobs.find(j=>j.state==='done');check('real stock SSML output retains original script and spoken controls',generated?.text.startsWith('OpenStudio')&&generated.script.spokenText.startsWith('Open Stoodio')&&generated.script.emphasis==='strong'&&generated.script.pauseMs===250&&generated.duration>0);
  await btn('Use speech result on original cue').click();await page.waitForFunction(()=>window.__dubbingUI.store.getState().productionDocument.voices.length===1);
  const fixture=JSON.parse(await readFile(new URL('../output/review/reference-transcript-fixture/fixture.json',import.meta.url),'utf8'));
  const registered=await library('speechCloneAdd',{filePath:fixture.filePath,start:0,duration:fixture.duration,label:'Spoken spelling QA artificial reference',rights:'permission',scope:'Private software QA only; no human likeness claim.',evidence:fixture.permission,confirmed:true});check('artificial permitted cloning reference registered',registered.success===true);ownedReference=registered.reference;
  await btn('Voice reference').click();await btn('Refresh voices').click();await field('Saved voice').selectOption(ownedReference.id);check('cloning spoken preview uses the same dictionary',(await dialog().getByLabel('Cloning spoken preview').innerText()).includes('Open Stoodio'));
  await btn('Generate saved cue with this reference').click();
  let cloned;
  for(let attempt=0;attempt<180;attempt++){const jobs=(await library('speechHistory',{projectId})).jobs;cloned=jobs.find(j=>j.provider==='qwen3-local');if(cloned&&['error','cancelled','interrupted'].includes(cloned.state))throw Error(cloned.error);if(cloned?.state==='done')break;await new Promise(resolve=>setTimeout(resolve,1000));}
  check('real Qwen pronunciation request confirms EOS and exact spoken text',cloned?.endOfSpeech===true&&cloned.script.spokenText.startsWith('Open Stoodio')&&cloned.text.startsWith('OpenStudio')&&cloned.script.emphasis==='none');check('test reference deleted after generation',(await deleteVoiceFixture(library,ownedReference)).success===true);ownedReference=null;
  await btn('Dialogue & Dubbing').click();
  await page.getByLabel('Dialogue cue sheet',{exact:true}).getByRole('button').nth(2).click();await detail('Editable phrase timing');await btn('Plan speech phrases').click();check('long script has several editable phrase boundaries',await field('Phrase 2 text').count()===1);await field('I reviewed every phrase boundary and preserved the full script').check();await btn('Apply reviewed phrase cues').click();await page.waitForFunction(()=>window.__dubbingUI.store.getState().productionDocument.cues.length>3);const count=(await doc()).cues.length;await btn('Undo').click();check('phrase planning Undo restores full script',(await doc()).cues.length===3);await btn('Redo').click();check('phrase planning Redo restores reviewed cues',(await doc()).cues.length===count);
  await page.getByLabel('Dialogue cue sheet',{exact:true}).getByRole('button').nth(1).click();await detail('Reviewed translation alternative');await field('Translation target language').fill('fr');await field('Reviewed translation text').fill('Bonjour. Voici une autre phrase.');await field('I reviewed the translation against the saved source cue').check();await btn('Create translated cue alternative').click();await page.waitForFunction(()=>window.__dubbingUI.store.getState().productionDocument.cues.some(c=>c.dialogue?.language==='fr'));const translatedDocument = await doc();
  const source = translatedDocument.cues.find(c => c.id === 'cue-1');
  const french = translatedDocument.cues.find(c => c.dialogue?.language === 'fr');
  check('translation retains the original speaker identity without inheriting an English performance',
    source?.text === 'OpenStudio makes another short phrase.' && french?.translation?.source.id === source.id &&
    french.dialogue.characterId === 'speaker' && french.dialogue.characterId === source.dialogue.characterId &&
    !french.voiceOverride && !french.voiceId && !french.dialogue.takes.length && !french.dialogue.accepted);
  await dialog().getByText(/Missing voice.*Needs generation/).first().waitFor();
  await detail('Resumable speech cue batches');const boxes=section().locator('details').filter({has:page.locator('summary').filter({hasText:'Resumable speech cue batches'})}).getByRole('checkbox');await boxes.nth(1).check();await boxes.nth(2).check();await btn('Prepare selected speech batch').click();await btn('Run or resume reviewed batch').waitFor();const batches=await library('speechBatchList',{projectId});const batch=(await library('speechBatchGet',{projectId,batchId:batches.batches[0].batchId})).batch;check('native batch persists two exact queued requests',batch.entries.length===2&&batch.entries.every(e=>e.state==='queued'&&e.options.script.emphasis==='strong'&&e.options.script.spokenText));
  check('project saves dictionary and bindings',await page.evaluate(()=>window.__dubbingUI.store.getState().saveProject()));await writeFile(path.join(output,'fixture.json'),JSON.stringify({projectPath:path.join(output,'dubbing.osproj'),projectId,batchId:batch.batchId,generated},null,2));
 }else{
  check('dictionary and delivery binding recall',(await doc()).speechPreparation.dictionary[0].to==='Open Stoodio'&&(await doc()).characters[0].voiceBinding.delivery.emphasis==='strong');await detail('Resumable speech cue batches');await btn('Refresh speech batches').click();await field('Retained speech batch').selectOption(saved.batchId);await btn('Inspect speech batch').click();await btn('Run or resume reviewed batch').waitFor();
  await detail('Project pronunciation dictionary');await field('Pronunciation dictionary').fill('en | OpenStudio | Changed');await btn('Save pronunciation dictionary').click();await btn('Run or resume reviewed batch').click();await dialog().getByText(/A saved cue, character binding or pronunciation dictionary changed/).waitFor();check('edited dictionary blocks resume without creating speech',(await library('speechHistory',{projectId:saved.projectId})).jobs.length===2);await btn('Undo').click();
  await btn('Run or resume reviewed batch').click();await btn('Use batch result 2 as cue take').waitFor({timeout:120000});const completed=(await library('speechBatchGet',{projectId:saved.projectId,batchId:saved.batchId})).batch;check('resumed batch completes each request',completed.entries.every(e=>e.state==='done'));
  const before=(await library('speechHistory',{projectId:saved.projectId})).jobs;check('each queued request publishes exactly once',before.length===4&&completed.entries.every(e=>before.some(j=>j.requestId===e.options.requestId&&j.script.emphasis==='strong')));await btn('Use batch result 1 as cue take').click();await page.waitForFunction(()=>window.__dubbingUI.store.getState().productionDocument.voices.length===2);check('batch adoption retains original spoken attribution',(await doc()).voices[1].speech.script.emphasis==='strong');
  await btn('Forget batch journal').click();check('forget removes only batch journal',(await library('speechBatchList',{projectId:saved.projectId})).batches.length===0&&(await library('speechHistory',{projectId:saved.projectId})).jobs.length===4);
 }
 await section().scrollIntoViewIfNeeded();await page.setViewportSize({width:800,height:800});check('preparation panel fits narrow viewport',await section().evaluate(el=>el.scrollWidth<=el.clientWidth+1));await page.screenshot({path:path.join(output,`${phase}.png`)});check('no uncaught frontend errors',errors.length===0);
 await writeFile(path.join(output,`${phase}-checks.json`),JSON.stringify({checks,errors,quality:'not_asserted',hardware:'not_asserted',deadlineQualification:'pending'},null,2));console.log(JSON.stringify({pass:true,phase,checks:checks.length}));await page.evaluate(()=>window.__dubbingUI.bridge.quitApplication()).catch(()=>{});
}catch(error){if(page){await page.screenshot({path:path.join(output,`${phase}-failure.png`)}).catch(()=>{});await writeFile(path.join(output,`${phase}-body.txt`),await page.locator('body').innerText()).catch(()=>{});}await writeFile(path.join(output,`${phase}-failure.json`),JSON.stringify({checks,errors,error:String(error)},null,2));throw error;}
finally{if(ownedReference&&page)await deleteVoiceFixture(library,ownedReference).catch(()=>{});if(browser)await browser.close().catch(()=>{});}
