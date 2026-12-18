// Bounded packaged P1.1 interaction review. Native media/transport bridge, isolated profile.
import { createRequire } from 'node:module';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
const require = createRequire(new URL('../frontend/package.json', import.meta.url));
const { chromium } = require('playwright');
const arg = name => process.argv[process.argv.indexOf(name) + 1];
const app = arg('--app'), output = arg('--output'), source = arg('--source'), port = arg('--port');
await mkdir(output, { recursive: true });
const bridgeFile = (await readdir(path.join(path.dirname(app), 'webui/assets'))).find(n => /^NativeBridge-.*\.js$/.test(n));
const srt = path.join(output, 'scene.srt'), recording = path.join(output, 'take.wav'), alternative = path.join(output, 'alternative.wav');
await writeFile(srt, '1\n00:00:00,000 --> 00:00:01,000\nFirst scene\n\n2\n00:00:02,000 --> 00:00:03,000\nSecond scene\n');
// A gated tone makes source-window placement independently measurable after native rendering.
const rate=48000, frames=rate*3, wav=Buffer.alloc(44+frames*2);
wav.write('RIFF');wav.writeUInt32LE(wav.length-8,4);wav.write('WAVEfmt ',8);wav.writeUInt32LE(16,16);wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);wav.writeUInt32LE(rate,24);wav.writeUInt32LE(rate*2,28);wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34);wav.write('data',36);wav.writeUInt32LE(frames*2,40);
for(let i=0;i<frames;i++)wav.writeInt16LE(i>=.7*rate&&i<.9*rate?Math.round(8192*Math.sin(2*Math.PI*440*i/rate)):0,44+i*2);
await writeFile(recording,wav);await writeFile(alternative,wav);
let browser,page;
const checks=[],errors=[],check=(name,pass)=>{checks.push({name,pass});if(!pass)throw new Error(name);};
const dialog=()=>page.getByRole('dialog',{name:/^(Dialogue & Dubbing|Speech & Voices|Video & Export|Project Versions & Review|Score Exchange)$/});
const button=name=>dialog().getByRole('button',{name,exact:true});
const field=name=>dialog().getByLabel(name,{exact:true});
const open=async()=>{await page.getByRole('menuitem',{name:'View menu',exact:true}).click();await page.getByRole('menuitem',{name:'Dialogue & Dubbing…',exact:true}).click();await button('New dialogue at cursor').waitFor();};
const select=async()=>{await page.getByLabel('Dialogue cue sheet',{exact:true}).getByRole('button').first().click();};
const wait=async fn=>page.waitForFunction(fn);
const cue=()=>page.evaluate(()=>window.__dialogueQA.store.getState().productionDocument.cues[0]);
try{
  for(let i=0;i<100;i++){try{browser=await chromium.connectOverCDP(`http://127.0.0.1:${port}`);break;}catch{await new Promise(r=>setTimeout(r,200));}}
  if(!browser)throw new Error('Native WebView unavailable');
  for(let i=0;i<100;i++){page=browser.contexts().flatMap(c=>c.pages()).find(p=>p.url().startsWith('https://juce.backend'));if(page)break;await new Promise(r=>setTimeout(r,200));}
  if(!page)throw new Error('Native page missing');page.on('pageerror',e=>errors.push(e.message));
  await page.addLocatorHandler(page.getByRole('dialog',{name:'Recover an interrupted session',exact:true}),async d=>d.getByRole('button',{name:'Later',exact:true}).click());
  await page.waitForSelector('[aria-label="Main workspace"]',{timeout:30000});await page.locator('[data-qa="app-startup-loading"]').waitFor({state:'hidden'});
  await page.evaluate(async({bridgeFile,output,source,recording})=>{
    const appModule=await import(document.querySelector('script[type="module"][src]').src);
    const store=Object.values(appModule).find(v=>typeof v?.getState==='function'&&Array.isArray(v.getState()?.tracks));
    const bridge=Object.values(await import(new URL(`./assets/${bridgeFile}`,location.href).href)).find(v=>typeof v?.productionLibrary==='function');
    if(!store||!bridge?.isNative)throw new Error('Actual native store/bridge missing');window.__dialogueQA={store,bridge};
    store.setState({autoBackupEnabled:false,showGettingStarted:false,inputProfileOnboardingSeen:true,projectName:'Dialogue QA',projectPath:`${output}/dialogue.osproj`});
    await store.getState().importExternalMediaAtTimeline({filePath:source,startTime:0});
    await store.getState().toggleTrackMute(store.getState().tracks[0].id);
    await store.getState().importExternalMediaAtTimeline({filePath:recording,startTime:0});
    const t=store.getState().tracks[1];await store.getState().toggleTrackMute(t.id);
    // Arrange an existing trimmed recording fixture; the new UI must retain this exact window.
    store.setState(s=>({selectedClipIds:[t.clips[0].id],tracks:s.tracks.map(x=>x.id===t.id?{...x,clips:x.clips.map(c=>({...c,offset:.25,duration:1}))}:x)}));
  },{bridgeFile,output,source,recording});
  await open();await dialog().getByText('Characters and subtitle defaults',{exact:true}).click();
  await field('Character name').fill('Mira');await field('Character / import language tag').fill('hi');await button('Save character').click();
  await wait(()=>window.__dialogueQA.store.getState().productionDocument.characters?.length===1);
  await field('Subtitle timeline offset (seconds)').fill('1');await page.evaluate(file=>{window.__dialogueQA.bridge.showOpenDialog=async()=>file;},srt);await button('Import speech SRT').click();
  await wait(()=>window.__dialogueQA.store.getState().productionDocument.cues.length===2);
  check('speech SRT import applies character, language and offset',(await cue()).kind==='speech'&&(await cue()).start===1&&(await cue()).dialogue.language==='hi');
  await select();await dialog().getByText('Add recording file or selected clip',{exact:true}).click();
  await field('Take recording label').fill('Window take');await field('Recording source / permission details').fill('Generated QA tone');await button('Add selected audio clip as take').click();
  await button('Accept Window take').waitFor();await button('Accept Window take').click();await wait(()=>window.__dialogueQA.store.getState().productionDocument.cues[0].dialogue.status==='approved');
  check('selected recording retains source offset and length',(await cue()).dialogue.takes[0].offset===.25&&(await cue()).dialogue.takes[0].duration===1);
  await button('Audition Window take').click();await dialog().getByRole('alert').filter({hasText:/No audio output is available/}).waitFor();await button('Stop take audition').click();check('native take audition reports unavailable output honestly',true);
  await field('Take recording label').fill('Alternative');await page.evaluate(file=>{window.__dialogueQA.bridge.showOpenDialog=async()=>file;},alternative);await button('Add take from file').click();await button('Accept Alternative').waitFor();
  check('adding an alternative preserves acceptance',(await cue()).dialogue.takes.length===2&&(await cue()).dialogue.accepted.takeId===(await cue()).dialogue.takes[0].id);
  await field('Dialogue text').fill('Revised scene');await button('Save dialogue cue').click();await wait(()=>window.__dialogueQA.store.getState().productionDocument.cues[0].dialogue.status==='needs-review');check('script change retains accepted audio for review',!!(await cue()).dialogue.accepted);
  await button('Undo').click();await wait(()=>window.__dialogueQA.store.getState().productionDocument.cues[0].dialogue.status==='approved');check('Undo restores accepted script',(await cue()).text==='First scene');
  await button('Place on timeline').click();await wait(()=>window.__dialogueQA.store.getState().tracks.length===3);
  check('accepted insertion retains source window',await page.evaluate(()=>{const c=window.__dialogueQA.store.getState().tracks[2].clips[0];return c.startTime===1&&c.offset===.25&&c.duration===1;}));
  await button('Undo').click();await wait(()=>window.__dialogueQA.store.getState().tracks.length===2);await button('Redo').click();await wait(()=>window.__dialogueQA.store.getState().tracks.length===3);check('native insertion Undo/Redo preserves one voice',true);
  check('native renderer exports accepted take',await page.evaluate(filePath=>window.__dialogueQA.bridge.renderProject({source:'master',startTime:0,endTime:4,filePath,format:'wav',sampleRate:48000,bitDepth:32,channels:2,normalize:false,addTail:false,tailLength:0}),path.join(output,'accepted.wav')));
  const rendered=await readFile(path.join(output,'accepted.wav'));let pcm,fmt;
  for(let o=12;o+8<=rendered.length;){const tag=rendered.toString('ascii',o,o+4),n=rendered.readUInt32LE(o+4);if(tag==='data')pcm=rendered.subarray(o+8,o+8+n);if(tag==='fmt ')fmt=rendered.subarray(o+8,o+8+n);o+=8+n+(n%2);}
  check('export format and duration are exact',fmt?.readUInt16LE(0)===3&&fmt.readUInt16LE(2)===2&&fmt.readUInt32LE(4)===48000&&pcm?.length===4*48000*8);
  const peak=(a,b)=>{let p=0;for(let i=Math.round(a*48000)*8;i<Math.round(b*48000)*8;i+=4)p=Math.max(p,Math.abs(pcm.readFloatLE(i)));return p;};
  check('decoded tone honors take offset and timeline placement',peak(0,1.44)<1e-6&&peak(1.46,1.64)>.01&&peak(1.66,4)<1e-6);
  await button('Accept Alternative').click();await wait(()=>window.__dialogueQA.store.getState().productionDocument.cues[0].voiceId===window.__dialogueQA.store.getState().productionDocument.cues[0].dialogue.takes[1].voiceId);
  await button('Replace placed take').click();await dialog().getByRole('alert').filter({hasText:/longer than the cue/}).waitFor();check('long speech is rejected without timeline mutation',await page.evaluate(()=>window.__dialogueQA.store.getState().tracks.length===3));
  await button('Extend cue to accepted take').click();await wait(()=>window.__dialogueQA.store.getState().productionDocument.cues[0].end===4);check('explicit extension requires reacceptance',(await cue()).dialogue.status==='needs-review');
  await button('Undo').click();await wait(()=>window.__dialogueQA.store.getState().productionDocument.cues[0].end===2);await button('Accept Window take').click();
  await field('Pre-roll seconds').fill('1');await field('Post-roll seconds').fill('1');await button('Rehearse saved cue').click();await dialog().getByRole('status',{exact:false}).filter({hasText:/^Pre-roll$/}).waitFor();
  await page.evaluate(()=>window.__dialogueQA.bridge.setTransportPosition(1.5));await dialog().getByRole('status').filter({hasText:/^Cue$/}).waitFor();await page.getByRole('img',{name:/^Linked video at/}).waitFor();
  await page.getByLabel('Dialogue rehearsal',{exact:true}).scrollIntoViewIfNeeded();await page.screenshot({path:path.join(output,'rehearsal.png')});
  await page.evaluate(()=>window.__dialogueQA.bridge.setTransportPosition(2.5));await dialog().getByRole('status').filter({hasText:/^Post-roll$/}).waitFor();
  await page.evaluate(()=>window.__dialogueQA.bridge.setTransportPosition(3.1));await dialog().getByRole('status').filter({hasText:/^Rehearsal complete$/}).waitFor();check('controlled native clock passes pre/cue/post and stop',await page.evaluate(()=>!window.__dialogueQA.store.getState().transport.isPlaying));
  await button('Rehearse saved cue').click();await button('Stop rehearsal').click();await wait(()=>!window.__dialogueQA.store.getState().transport.isPlaying);check('explicit rehearsal stop works',true);
  const exported=path.join(output,'speech.srt');await page.evaluate(file=>{window.__dialogueQA.bridge.showSaveDialog=async()=>file;},exported);await button('Export speech SRT').click();
  for(let i=0;i<50;i++){try{if((await readFile(exported,'utf8')).includes('First scene'))break;}catch{}await new Promise(r=>setTimeout(r,100));}
  check('speech SRT exports saved timing/text',(await readFile(exported,'utf8')).includes('00:00:01,000 --> 00:00:02,000'));
  check('native save succeeds',await page.evaluate(()=>window.__dialogueQA.store.getState().saveProject()));await button('Close').click();
  check('native reopen retains character and accepted alternatives',await page.evaluate(async file=>{const s=window.__dialogueQA.store;if(!await s.getState().loadProject(file))return false;const d=s.getState().productionDocument;return d.characters[0].name==='Mira'&&d.cues[0].dialogue.takes.length===2&&d.cues[0].dialogue.status==='approved';},path.join(output,'dialogue.osproj')));
  const json=await readFile(path.join(output,'dialogue.osproj'),'utf8');const collection=await page.evaluate(({json,output})=>window.__dialogueQA.bridge.collectProjectMedia(json,`${output}/dialogue.osproj`,output,'Dialogue collected'),{json,output});check('native collection succeeds',collection.success);
  check('collected project retains both take files and source windows',await page.evaluate(async file=>{const s=window.__dialogueQA.store;if(!await s.getState().loadProject(file))return false;const d=s.getState().productionDocument;return d.voices.length===2&&d.voices.every(v=>v.filePath.replaceAll('\\','/').includes('/media/'))&&d.cues[0].dialogue.takes[0].offset===.25;},collection.projectPath));
  await open();await select();await page.setViewportSize({width:800,height:800});await page.getByLabel('Dialogue rehearsal',{exact:true}).scrollIntoViewIfNeeded();await page.screenshot({path:path.join(output,'rehearsal-narrow.png')});
  check('narrow dialogue editor has no horizontal overflow',await page.getByLabel('Dialogue cue editor',{exact:true}).evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  check('no uncaught frontend errors',errors.length===0);
  await writeFile(path.join(output,'result.json'),JSON.stringify({checks,errors,transportClock:'controlled through native bridge',hardware:'not_asserted',listening:'not_asserted',deadlineQualification:'pending'},null,2));console.log(JSON.stringify({pass:true,checks:checks.length}));
  await page.evaluate(()=>window.__dialogueQA.bridge.quitApplication()).catch(e=>{if(!/closed|disconnected|destroyed/i.test(String(e)))throw e;});
}catch(error){if(page){await page.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});await writeFile(path.join(output,'body.txt'),await page.locator('body').innerText()).catch(()=>{});}await writeFile(path.join(output,'failure.json'),JSON.stringify({checks,errors,error:String(error)},null,2));throw error;}
finally{if(browser)await browser.close().catch(()=>{});}
