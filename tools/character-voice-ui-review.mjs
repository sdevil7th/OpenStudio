// Actual packaged Windows stock generation/recall; controlled catalogue faults and
// clone records exercise binding UI only. No cloning inference or model downloads.
import {createRequire} from 'node:module';
import {mkdir,readFile,readdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
const require=createRequire(new URL('../frontend/package.json',import.meta.url)),{chromium}=require('playwright');
const arg=n=>process.argv[process.argv.indexOf(n)+1],app=arg('--app'),output=arg('--output'),port=arg('--port'),phase=arg('--phase');
await mkdir(output,{recursive:true});
const bridgeFile=(await readdir(path.join(path.dirname(app),'webui/assets'))).find(n=>/^NativeBridge-.*\.js$/.test(n));
let browser,page;const checks=[],errors=[],check=(name,pass)=>{checks.push({name,pass});if(!pass)throw Error(name);};
const dialog=()=>page.getByRole('dialog',{name:/^(Dialogue & Dubbing|Speech & Voices|Video & Export|Project Versions & Review|Score Exchange)$/}),btn=n=>dialog().getByRole('button',{name:n,exact:true}),field=n=>dialog().getByLabel(n,{exact:true});
const bindingPanel=()=>dialog().getByRole('region',{name:'Character voice binding',exact:true});
const doc=()=>page.evaluate(()=>window.__characterUI.store.getState().productionDocument);
const binding=async()=>(await doc()).characters[0].voiceBinding;
const history=()=>page.evaluate(async()=>{const{store,bridge}=window.__characterUI;return(await bridge.productionLibrary('speechHistory',{projectId:store.getState().projectPersistentId})).jobs;});
const selectDialogue=async(index=0)=>{await btn('Dialogue & Dubbing').click();await page.getByLabel('Dialogue cue sheet',{exact:true}).getByRole('button').nth(index).click();};
const generation=async(index=0)=>{await selectDialogue(index);await btn('Open speech generation and vocal sources').click();};
const waitBinding=async present=>page.waitForFunction(p=>!!window.__characterUI.store.getState().productionDocument.characters[0].voiceBinding===p,present);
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
   if(!store||!bridge?.isNative)throw Error('Actual native bridge missing');window.__characterUI={store,bridge};
   store.setState({autoBackupEnabled:false,showGettingStarted:false,inputProfileOnboardingSeen:true});
   if(phase==='initial')store.setState({projectName:'Character voices QA',projectPath:`${output}/characters.osproj`,productionDocument:{version:1,voices:[],reviews:[],video:null,characters:[{id:'mira',name:'Mira',language:'en'},{id:'ravi',name:'Ravi',language:'hi'}],cues:[0,1].map(i=>({id:`cue-${i}`,start:1+i*15,end:11+i*15,text:`This is character cue ${i+1}. Open Studio makes this speech locally.`,kind:'speech',voiceId:'',dialogue:{characterId:'mira',language:'en',status:'draft',notes:'',takes:[],accepted:null}}))}});
 },{bridgeFile,output,phase});
 if(phase==='recall'){
   const saved=JSON.parse(await readFile(path.join(output,'initial-result.json'),'utf8'));
   check('new app process loads collected project',await page.evaluate(file=>window.__characterUI.store.getState().loadProject(file),saved.collection.projectPath));
   check('restart restores exact binding and accepted take',JSON.stringify(await binding())===JSON.stringify(saved.stockBinding)&&(await doc()).cues[1].dialogue.accepted.takeId===saved.accepted);
   await page.getByRole('menuitem',{name:'View menu',exact:true}).click();await page.getByRole('menuitem',{name:'Dialogue & Dubbing…',exact:true}).click();await generation(1);
   check('recall does not generate or select substitute automatically',!await btn('Generate with character voice').isEnabled()&&(await history()).length===1);
   await btn('Load character stock controls').click();await btn('Generate with character voice').waitFor();await page.waitForFunction(()=>document.querySelector('[aria-label="Character voice binding"]')?.textContent.includes('Available:'));
   check('fresh app resolves actual installed voice and controls',await field('Installed speech voice').inputValue()===saved.stockBinding.voiceId&&Number(await field('Speech rate').inputValue())===saved.stockBinding.rate&&Number(await field('Stock speech pitch').inputValue())===saved.stockBinding.pitch);
 }else{
   await page.getByRole('menuitem',{name:'View menu',exact:true}).click();await page.getByRole('menuitem',{name:'Dialogue & Dubbing…',exact:true}).click();await generation();
   await btn('Load installed voices and history').click();await field('Installed speech voice').locator('option').nth(1).waitFor({state:'attached'});
   const languages=await field('Speech language filter').locator('option').evaluateAll(opts=>opts.map(o=>o.value));
   const language=languages.includes('en-IN')?'en-IN':'en-US';await field('Speech language filter').selectOption(language);
   await field('Speech rate').selectOption('1.25');await field('Stock speech pitch').fill('0.95');await btn('Save stock controls for character').click();await waitBinding(true);
   const stockBinding=await binding();check('saves exact installed stock voice and controls on one character',stockBinding.provider==='windows-local'&&stockBinding.language===language&&stockBinding.rate===1.25&&stockBinding.pitch===.95&&!(await doc()).characters[1].voiceBinding);
   await btn('Undo').click();await waitBinding(false);await btn('Redo').click();await waitBinding(true);check('save supports Undo and Redo',JSON.stringify(await binding())===JSON.stringify(stockBinding));
   await field('Speech rate').selectOption('1');await field('Stock speech pitch').fill('0.8');await btn('Load character stock controls').click();await page.waitForFunction(()=>document.querySelector('[aria-label="Character voice binding"]')?.textContent.includes('Available:'));
   check('explicit loading restores saved controls without generation',Number(await field('Speech rate').inputValue())===1.25&&Number(await field('Stock speech pitch').inputValue())===.95&&(await history()).length===0);
   await generation(1);await btn('Check character voice').click();await page.waitForFunction(()=>document.querySelector('[aria-label="Character voice binding"]')?.textContent.includes('Available:'));await btn('Generate with character voice').click();await btn('Use speech result on original cue').waitFor({timeout:30000});
   const generated=(await history())[0];check('second cue uses same exact voice with native generation provenance',generated.state==='done'&&generated.cue.id==='cue-1'&&generated.cue.assignment.characterId==='mira'&&generated.voiceId===stockBinding.voiceId&&generated.rate===1.25&&generated.pitch===.95&&generated.language===language);
   await btn('Use speech result on original cue').click();await page.waitForFunction(()=>window.__characterUI.store.getState().productionDocument.voices.length===1);
   await selectDialogue(1);await btn(`Accept ${(await doc()).cues[1].dialogue.takes[0].label}`).click();await page.waitForFunction(()=>window.__characterUI.store.getState().productionDocument.cues[1].dialogue.status==='approved');const accepted=(await doc()).cues[1].dialogue.accepted.takeId;
   await btn('Open speech generation and vocal sources').click();await btn('Load character stock controls').click();await field('Installed speech voice').locator('option').nth(1).waitFor({state:'attached'});await field('Speech rate').selectOption('1');await btn('Save stock controls for character').click();await page.waitForFunction(()=>window.__characterUI.store.getState().productionDocument.characters[0].voiceBinding.rate===1);
   check('replacing defaults preserves accepted take and other cue', (await doc()).cues[1].dialogue.accepted.takeId===accepted&&(await doc()).cues[1].dialogue.status==='approved'&&(await doc()).cues[0].dialogue.takes.length===0);
   await btn('Undo').click();await page.waitForFunction(()=>window.__characterUI.store.getState().productionDocument.characters[0].voiceBinding.rate===1.25);
   await btn('Clear character voice').click();await waitBinding(false);await btn('Undo').click();await waitBinding(true);check('clearing and restoring preserves accepted audio', (await doc()).cues[1].dialogue.accepted.takeId===accepted);
   // Controlled catalogue faults, with all generation/job calls left native.
   await page.evaluate(()=>{const x=window.__characterUI;x.originalLibrary=x.bridge.productionLibrary.bind(x.bridge);x.bridge.productionLibrary=(action,options)=>action==='speechVoices'?Promise.resolve({success:true,available:false,reason:'Controlled missing voice',voices:[]}):x.originalLibrary(action,options);});
   await btn('Check character voice').click();await dialog().getByText(/saved character voice is unavailable here/).waitFor();
   check('missing voice has no substitution or automatic generation',!await btn('Generate with character voice').isEnabled()&&(await history()).length===1&&JSON.stringify(await binding())===JSON.stringify(stockBinding));
   await page.evaluate(()=>{const x=window.__characterUI;x.bridge.productionLibrary=x.originalLibrary;});
   // Controlled reference identity and runtime readiness; no private vault mutation.
   await page.evaluate(()=>{const x=window.__characterUI;x.ref={id:'a'.repeat(32),sha256:'b'.repeat(64),label:'Controlled QA reference',rights:'permission',scope:'UI fixture only',evidence:'Synthetic catalogue fixture; no voice is cloned',createdAt:1,start:0,duration:5,sampleRate:24000};x.bridge.productionLibrary=(action,options)=>action==='speechCloneList'?Promise.resolve({success:true,references:[x.ref],issues:[]}):action==='speechCloneStatus'?Promise.resolve({success:true,available:true,ready:false,reason:'Controlled unavailable runtime'}):x.originalLibrary(action,options);});
   await btn('Voice reference').click();await btn('Refresh voices').click();await field('Saved voice').selectOption('a'.repeat(32));await btn('Save reference for character').click();await page.waitForFunction(()=>window.__characterUI.store.getState().productionDocument.characters[0].voiceBinding.provider==='qwen3-local');
   const cloneBinding=await binding();check('clone binding pins ID hash and permission signature without private records',cloneBinding.voiceId==='a'.repeat(32)&&cloneBinding.referenceHash==='b'.repeat(64)&&cloneBinding.referenceSignature.length===64&&!JSON.stringify(cloneBinding).includes('UI fixture only'));
   await btn('Check character voice').click();await bindingPanel().getByText('Controlled unavailable runtime',{exact:true}).waitFor();check('unready cloning runtime disables generation without setup',!await btn('Generate with character voice').isEnabled()&&(await history()).length===1);
   await page.evaluate(()=>{window.__characterUI.ref={...window.__characterUI.ref,scope:'Changed permission'};});await btn('Check character voice').click();await dialog().getByText(/saved protected reference is missing, changed/).waitFor();check('changed permission requires explicit replacement',!await btn('Generate with character voice').isEnabled());
   await page.evaluate(()=>{const x=window.__characterUI;x.bridge.productionLibrary=x.originalLibrary;});await btn('Undo').click();await page.waitForFunction(()=>window.__characterUI.store.getState().productionDocument.characters[0].voiceBinding.provider==='windows-local');
   await selectDialogue();await dialog().getByText('Characters and subtitle defaults',{exact:true}).click();await field('Character to edit / assign on import').selectOption('mira');await field('Character name').fill('Mira renamed');await btn('Save character').click();await page.waitForFunction(()=>window.__characterUI.store.getState().productionDocument.characters[0].name==='Mira renamed');check('editing character name retains binding',JSON.stringify(await binding())===JSON.stringify(stockBinding));
   await btn('Open speech generation and vocal sources').click();await btn('Check character voice').click();await bindingPanel().getByText(/Available:/).waitFor();await bindingPanel().scrollIntoViewIfNeeded();await page.screenshot({path:path.join(output,'character-voice.png')});
   await page.setViewportSize({width:800,height:800});await bindingPanel().scrollIntoViewIfNeeded();await page.screenshot({path:path.join(output,'character-voice-narrow.png')});check('character controls fit narrow layout',await bindingPanel().evaluate(el=>el.scrollWidth<=el.clientWidth+1));
   check('native project save succeeds',await page.evaluate(()=>window.__characterUI.store.getState().saveProject()));await btn('Close').click();
   const json=await readFile(path.join(output,'characters.osproj'),'utf8');const collection=await page.evaluate(({json,output})=>window.__characterUI.bridge.collectProjectMedia(json,`${output}/characters.osproj`,output,'Collected characters'),{json,output});check('collection carries adopted audio, not installed voice identity as media',collection.success&&collection.copied===1);
   const collected=JSON.parse(await readFile(collection.projectPath,'utf8'));check('collection preserves binding and accepted take',JSON.stringify(collected.productionDocument.characters[0].voiceBinding)===JSON.stringify(stockBinding)&&collected.productionDocument.cues[1].dialogue.accepted.takeId===accepted);
   await writeFile(path.join(output,'initial-result.json'),JSON.stringify({stockBinding,cloneBinding,accepted,generated,collection},null,2));
 }
 check('no uncaught frontend errors',errors.length===0);
 await writeFile(path.join(output,`${phase}-checks.json`),JSON.stringify({checks,errors,hardware:'not_asserted',speechQuality:'not_asserted',cloneInference:'not_asserted',deadlineQualification:'pending'},null,2));console.log(JSON.stringify({pass:true,phase,checks:checks.length}));
 await page.evaluate(()=>window.__characterUI.bridge.quitApplication()).catch(e=>{if(!/closed|disconnected|destroyed/i.test(String(e)))throw e;});
}catch(error){if(page){await page.screenshot({path:path.join(output,`${phase}-failure.png`)}).catch(()=>{});await writeFile(path.join(output,`${phase}-body.txt`),await page.locator('body').innerText()).catch(()=>{});}await writeFile(path.join(output,`${phase}-failure.json`),JSON.stringify({checks,errors,error:String(error)},null,2));throw error;}
finally{if(browser)await browser.close().catch(()=>{});}
