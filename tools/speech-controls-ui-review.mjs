import {createRequire} from 'node:module';
import {mkdir,readFile,readdir,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import path from 'node:path';
const require=createRequire(new URL('../frontend/package.json',import.meta.url)),{chromium}=require('playwright');
const arg=n=>process.argv[process.argv.indexOf(n)+1],app=arg('--app'),output=arg('--output'),port=arg('--port');
await mkdir(output,{recursive:true});
const bridgeFile=(await readdir(path.join(path.dirname(app),'webui/assets'))).find(n=>/^NativeBridge-.*\.js$/.test(n));
let browser,page;const checks=[],errors=[],check=(name,pass)=>{checks.push({name,pass});if(!pass)throw Error(name);};
const dialog=()=>page.getByRole('dialog',{name:/^(Dialogue & Dubbing|Speech & Voices|Video & Export|Project Versions & Review|Score Exchange)$/}),btn=n=>dialog().getByRole('button',{name:n,exact:true}),field=n=>dialog().getByLabel(n,{exact:true});
const speech=()=>dialog().getByRole('region',{name:'Local speech synthesis',exact:true});
const cue=()=>page.evaluate(()=>window.__speechUI.store.getState().productionDocument.cues[0]);
const history=()=>page.evaluate(async()=>{const {store,bridge}=window.__speechUI;return(await bridge.productionLibrary('speechHistory',{projectId:store.getState().projectPersistentId})).jobs;});
const selectDialogue=async()=>{await btn('Dialogue & Dubbing').click();await page.getByLabel('Dialogue cue sheet',{exact:true}).getByRole('button').first().click();};
const expand = async text => {
 const summary = dialog().locator('summary').filter({hasText: text});
 if (!await summary.evaluate(el => el.parentElement.open)) await summary.click();
};
try{
 for(let i=0;i<100;i++){try{browser=await chromium.connectOverCDP(`http://127.0.0.1:${port}`);break;}catch{await new Promise(r=>setTimeout(r,200));}}
 if(!browser)throw Error('Packaged WebView unavailable');
 for(let i=0;i<100;i++){page=browser.contexts().flatMap(c=>c.pages()).find(p=>p.url().startsWith('https://juce.backend'));if(page)break;await new Promise(r=>setTimeout(r,200));}
 if(!page)throw Error('Native page missing');page.on('pageerror',e=>errors.push(e.message));
 await page.addLocatorHandler(page.getByRole('dialog',{name:'Recover an interrupted session',exact:true}),async d=>d.getByRole('button',{name:'Later',exact:true}).click());
 await page.waitForSelector('[aria-label="Main workspace"]');await page.locator('[data-qa="app-startup-loading"]').waitFor({state:'hidden'});
 await page.evaluate(async({bridgeFile,output})=>{
   const app=await import(document.querySelector('script[type="module"][src]').src),store=Object.values(app).find(v=>typeof v?.getState==='function'&&Array.isArray(v.getState()?.tracks));
   const bridge=Object.values(await import(new URL(`./assets/${bridgeFile}`,location.href).href)).find(v=>typeof v?.productionLibrary==='function');
   if(!store||!bridge?.isNative)throw Error('Actual native bridge missing');window.__speechUI={store,bridge};
   store.setState({autoBackupEnabled:false,showGettingStarted:false,inputProfileOnboardingSeen:true,projectName:'Speech controls QA',projectPath:`${output}/speech.osproj`,productionDocument:{version:1,voices:[],reviews:[],video:null,cues:[{id:'cue',start:1,end:11,text:'Open Studio makes this speech locally. One, two, three.',kind:'speech',voiceId:'',dialogue:{characterId:'',language:'en',status:'draft',notes:'',takes:[],accepted:null}}]}});
 },{bridgeFile,output});
 await page.getByRole('menuitem',{name:'View menu',exact:true}).click();await page.getByRole('menuitem',{name:'Dialogue & Dubbing…',exact:true}).click();await selectDialogue();await btn('Open speech generation and vocal sources').click();
 check('dialogue opens generation with its selected cue',await field('Cue text').inputValue()===(await cue()).text);
 await btn('Load installed voices and history').click();await field('Installed speech voice').locator('option').nth(1).waitFor({state:'attached'});
 const langs=await field('Speech language filter').locator('option').evaluateAll(opts=>opts.map(o=>o.value));
 const language=langs.includes('en-IN')?'en-IN':'en-US';await field('Speech language filter').selectOption(language);
 check('language filter only shows matching installed voices',await field('Installed speech voice').locator('option').evaluateAll((opts,language)=>opts.filter(o=>o.value).every(o=>o.textContent.endsWith(language)),language));
 await field('Speech rate').selectOption('1.25');await field('Stock speech pitch').fill('0.95');await btn('Generate saved speech cue').click();await btn('Use speech result on original cue').waitFor({timeout:30000});
 const original=(await history()).find(j=>j.state==='done'&&!j.fit);check('real generation records selected controls and language',original?.rate===1.25&&original.pitch===.95&&original.language===language);
 const hash=b=>createHash('sha256').update(b).digest('hex'),originalBytes=await readFile(original.filePath);check('real original audio hash matches provenance',hash(originalBytes)===original.sha256);
 await btn('Use speech result on original cue').click();await page.waitForFunction(()=>window.__speechUI.store.getState().productionDocument.voices.length===1);
 const words=original.wordOnsets;
 check('installed stock voice supplies measured word starts in the rendered WAV',Array.isArray(words)&&words.length>=8
   &&words.map(w=>w.word.toLowerCase()).slice(0,4).join(' ')==='open studio makes this'
   &&words.every((w,i)=>w.at>=0&&w.at<original.duration&&(!i||w.at>words[i-1].at)));
 await selectDialogue();await expand('Recording takes');await expand('Word timing');await field('Recorded word').selectOption('1');
 const reviewed=Math.round((words[0].at+words[1].at)*500)/1000;
 await field('Start in take (seconds)').fill(String(reviewed));await btn('Save word start').click();
 await page.waitForFunction(t=>window.__speechUI.store.getState().productionDocument.cues[0].dialogue.takes[0].reviewedWordStarts?.[1]===t,reviewed);
 await btn('Locate word').click();await page.waitForFunction(t=>Math.abs(window.__speechUI.store.getState().transport.currentTime-(1+t))<.0001,reviewed);
 await btn('Undo').click();await page.waitForFunction(()=>!window.__speechUI.store.getState().productionDocument.cues[0].dialogue.takes[0].reviewedWordStarts);
 await btn('Redo').click();await page.waitForFunction(t=>window.__speechUI.store.getState().productionDocument.cues[0].dialogue.takes[0].reviewedWordStarts?.[1]===t,reviewed);
 check('reviewing a word seeks to its timeline position and supports Undo/Redo',true);
 await page.screenshot({path:path.join(output,'reviewed-word-timing.png')});
 const label=(await cue()).dialogue.takes[0].label;await btn(`Accept ${label}`).click();await page.waitForFunction(()=>window.__speechUI.store.getState().productionDocument.cues[0].dialogue.status==='approved');
 const accepted=(await cue()).dialogue.accepted.takeId,target=original.duration*.9;
 await expand('Timing & review notes');
 await field('Dialogue end (seconds)').fill(String(1+target));await btn('Save dialogue cue').click();await page.waitForFunction(()=>window.__speechUI.store.getState().productionDocument.cues[0].dialogue.status==='needs-review');
 await btn('Open speech generation and vocal sources').click();await btn('Load installed voices and history').click();await expand('Generated takes');await field('Speech request history').selectOption(original.requestId);await btn('Inspect completed speech result').click();await btn('Create timing-fit alternative').waitFor();
 check('measured fit is available for the current saved timing',await btn('Create timing-fit alternative').isEnabled());
 await btn('Create timing-fit alternative').click();await speech().getByRole('status').filter({hasText:'Choose the original generation to fit again'}).waitFor({timeout:30000});
 const fitted=(await history()).find(j=>j.fit&&j.state==='done');check('fitted duration matches cue within one source sample',fitted.duration<=target+1e-9&&target-fitted.duration<1/fitted.sampleRate);
 check('no original word measurements are claimed for the stretched audio',fitted.wordOnsets===undefined);
 check('fit retains original identity and leaves original bytes unchanged',fitted.fit.sourceRequestId===original.requestId&&fitted.fit.sourceSha256===original.sha256&&hash(await readFile(original.filePath))===original.sha256);
 check('fitted output is independently owned and cannot be chained',fitted.filePath!==original.filePath&&!await btn('Create timing-fit alternative').isEnabled());
 check('creating a fit did not edit accepted takes',(await cue()).dialogue.takes.length===1&&(await cue()).dialogue.accepted.takeId===accepted);
 await btn('Use speech result on original cue').click();await page.waitForFunction(()=>window.__speechUI.store.getState().productionDocument.voices.length===2);check('adopting fitted alternative keeps prior acceptance',(await cue()).dialogue.takes.length===2&&(await cue()).dialogue.accepted.takeId===accepted);
 await btn('Undo').click();await page.waitForFunction(()=>window.__speechUI.store.getState().productionDocument.voices.length===1);await btn('Redo').click();await page.waitForFunction(()=>window.__speechUI.store.getState().productionDocument.voices.length===2);check('fit adoption Undo and Redo retain both files',true);
 await speech().getByRole('region',{name:'Speech timing fit',exact:true}).scrollIntoViewIfNeeded();await page.screenshot({path:path.join(output,'speech-fit.png')});
 await page.setViewportSize({width:800,height:800});await speech().getByRole('region',{name:'Speech timing fit',exact:true}).scrollIntoViewIfNeeded();await page.screenshot({path:path.join(output,'speech-fit-narrow.png')});check('timing controls fit narrow layout',await speech().evaluate(el=>el.scrollWidth<=el.clientWidth+1));
 await selectDialogue();await expand('Recording takes');const fittedLabel=(await cue()).dialogue.takes[1].label;await btn(`Accept ${fittedLabel}`).click();await btn('Place on timeline').click();await page.waitForFunction(()=>window.__speechUI.store.getState().tracks.length===1);
 check('explicitly accepted fit inserts full measured audio',await page.evaluate(duration=>{const c=window.__speechUI.store.getState().tracks[0].clips[0];return c.startTime===1&&c.offset===0&&c.duration===duration&&!!c.speechSynthesis.fit;},fitted.duration));
 const render=path.join(output,'inserted.wav');check('real native render of fitted dialogue succeeds',await page.evaluate(({filePath,endTime})=>window.__speechUI.bridge.renderProject({source:'master',startTime:0,endTime,filePath,format:'wav',sampleRate:48000,bitDepth:32,channels:2,normalize:false,addTail:false,tailLength:0}),{filePath:render,endTime:2+fitted.duration}));
 check('native project save succeeds',await page.evaluate(()=>window.__speechUI.store.getState().saveProject()));await btn('Close').click();
 const json=await readFile(path.join(output,'speech.osproj'),'utf8'),collection=await page.evaluate(({json,output})=>window.__speechUI.bridge.collectProjectMedia(json,`${output}/speech.osproj`,output,'Collected speech'),{json,output});check('collection retains original and fitted audio',collection.success&&collection.copied===2);
 check('native reopen retains accepted fitted take and parent attribution',await page.evaluate(async file=>{const s=window.__speechUI.store;if(!await s.getState().loadProject(file))return false;const d=s.getState().productionDocument;return d.voices.length===2&&d.cues[0].dialogue.status==='approved'&&d.voices[1].speech.fit.sourceRequestId===d.voices[0].speech.requestId&&d.voices.every(v=>v.filePath.replaceAll('\\','/').includes('/media/'));},collection.projectPath));
 check('collected project retains measured and reviewed starts independently',await page.evaluate(({measured,reviewed})=>{
  const d=window.__speechUI.store.getState().productionDocument;
  return d.voices[0].speech.wordOnsets[1].at===measured&&d.cues[0].dialogue.takes[0].reviewedWordStarts[1]===reviewed;
 },{measured:words[1].at,reviewed}));
 check('no uncaught frontend errors',errors.length===0);
 await writeFile(path.join(output,'result.json'),JSON.stringify({checks,errors,original,fitted,render,hardware:'not_asserted',speechQuality:'not_asserted',deadlineQualification:'pending'},null,2));console.log(JSON.stringify({pass:true,checks:checks.length}));
 await page.evaluate(()=>window.__speechUI.bridge.quitApplication()).catch(e=>{if(!/closed|disconnected|destroyed/i.test(String(e)))throw e;});
}catch(error){if(page){await page.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});await writeFile(path.join(output,'body.txt'),await page.locator('body').innerText()).catch(()=>{});}await writeFile(path.join(output,'failure.json'),JSON.stringify({checks,errors,error:String(error)},null,2));throw error;}
finally{if(browser)await browser.close().catch(()=>{});}
