import { createRequire } from 'node:module';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
const require = createRequire(new URL('../frontend/package.json', import.meta.url));
const { chromium } = require('playwright');
const option = name => process.argv[process.argv.indexOf(name) + 1];
const app = option('--app'), output = option('--output'), port = option('--port');
await mkdir(output, { recursive: true });
const pcm=Buffer.alloc(44+53141*4);pcm.write('RIFF');pcm.writeUInt32LE(pcm.length-8,4);pcm.write('WAVEfmt ',8);pcm.writeUInt32LE(16,16);pcm.writeUInt16LE(1,20);pcm.writeUInt16LE(2,22);pcm.writeUInt32LE(44100,24);pcm.writeUInt32LE(44100*4,28);pcm.writeUInt16LE(4,32);pcm.writeUInt16LE(16,34);pcm.write('data',36);pcm.writeUInt32LE(pcm.length-44,40);
for(let i=0;i<53141;i++){const t=i/44100-.1,sample=t>=0&&t<1.005?Math.round(5000*Math.sin(2*Math.PI*440*t)):25000;pcm.writeInt16LE(sample,44+i*4);pcm.writeInt16LE(sample,46+i*4);}await writeFile(path.join(output,'source.wav'),pcm);
const names = await readdir(path.join(path.dirname(app), 'webui/assets'));
const bridgeFile = names.find(name => /^NativeBridge-.*\.js$/.test(name));
let browser, page;
for (let i = 0; i < 100; ++i) {
  try { browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`); break; }
  catch { await new Promise(resolve => setTimeout(resolve, 200)); }
}
if (!browser) throw new Error('Native WebView unavailable');
const checks = [], errors = [];
const check = (name, pass) => { checks.push({ name, pass }); if (!pass) throw new Error(name); };
try {
  for (let i = 0; i < 100; ++i) {
    page = browser.contexts().flatMap(context => context.pages()).find(p => p.url().startsWith('https://juce.backend'));
    if (page) break; await new Promise(resolve => setTimeout(resolve, 200));
  }
  if (!page) throw new Error('Packaged page missing');
  page.on('pageerror', error => errors.push(error.message));
  await page.addLocatorHandler(page.getByRole('dialog',{name:'Recover an interrupted session',exact:true}),async dialog=>{await dialog.getByRole('button',{name:'Later',exact:true}).click();});
  await page.waitForSelector('[aria-label="Main workspace"]', { timeout: 30000 });
  await page.locator('[data-qa="app-startup-loading"]').waitFor({ state: 'hidden' });
  const later = page.getByRole('button', { name: 'Later', exact: true }); if (await later.isVisible()) await later.click();
  const setup=await page.evaluate(async({bridgeFile,output})=>{
    const app=await import(document.querySelector('script[type="module"][src]').src),store=Object.values(app).find(v=>typeof v?.getState==='function'&&Array.isArray(v.getState()?.tracks));
    const modules=await import(new URL(`./assets/${bridgeFile}`,location.href).href),bridge=Object.values(modules).find(v=>typeof v?.configureClipLauncher==='function');if(!store||!bridge?.isNative)throw new Error('Actual packaged store/bridge missing');
    window.__stretchUI={store,bridge};store.setState({autoBackupEnabled:false,showGettingStarted:false,inputProfileOnboardingSeen:true});
    store.getState().addTrack({id:'stretch-audio',name:'Stretch audio',type:'audio'});await new Promise(resolve=>setTimeout(resolve,200));
    const clip={id:'original',name:'Trimmed 440 Hz loop',filePath:`${output}/source.wav`,startTime:4,duration:1.005,offset:.1,sampleRate:44100,volumeDB:-3,fadeIn:0,fadeOut:0,color:'#38bdf8'};
    store.setState(s=>({tracks:s.tracks.map(t=>t.id==='stretch-audio'?{...t,clips:[clip]}:t),selectedClipId:clip.id,selectedClipIds:[clip.id],projectName:'Stretch review',projectPath:`${output}/session.osproj`,transport:{...s.transport,tempo:120,currentTime:0,loopEnabled:false}}));
    await bridge.setTempo(120);await bridge.setTempoMarkers([]);await store.getState().syncClipsWithBackend();await store.getState().seekTo(0);return{source:clip,native:bridge.isNative};
  },{bridgeFile,output});check('actual native source and audio destination',setup.native);
  await page.getByRole('menuitem',{name:'View menu',exact:true}).click();await page.getByRole('menuitem',{name:'Clip Launcher (Session View)',exact:true}).click();
  const launcher=page.getByRole('region',{name:'Clip launcher',exact:true});await launcher.waitFor();await launcher.getByRole('button',{name:'Add lane',exact:true}).click();await launcher.getByRole('button',{name:'Copy selected arrangement clip',exact:true}).click();await launcher.getByLabel('Lane 1 destination',{exact:true}).selectOption('stretch-audio');
  await page.waitForFunction(()=>window.__stretchUI.store.getState().launcherRuntime.ready);
  check('existing slots default to source speed',await launcher.getByLabel('Audio timing',{exact:true}).inputValue()==='source');
  await launcher.getByLabel('Audio timing',{exact:true}).selectOption('tempo');await launcher.getByLabel('Loop quarter beats',{exact:true}).fill('2');await launcher.getByLabel('Loop quarter beats',{exact:true}).press('Enter');
  await launcher.getByLabel('Downbeat source seconds',{exact:true}).fill('0.123');await launcher.getByLabel('Downbeat source seconds',{exact:true}).press('Enter');
  await page.waitForFunction(()=>{const s=window.__stretchUI.store.getState();return s.launcherRuntime.ready&&s.clipLauncher.slots[0][0].stretch?.downbeatSeconds===.123;});
  check('experimental mode exposes bounds and restricts mode/follows',await launcher.getByText(/Experimental: one lane\/slot/).isVisible()&&await launcher.getByLabel('Slot mode',{exact:true}).isDisabled()&&await launcher.getByLabel('Follow action',{exact:true}).isDisabled());
  await launcher.getByRole('button',{name:'Undo',exact:true}).click();await page.waitForFunction(()=>window.__stretchUI.store.getState().clipLauncher.slots[0][0].stretch.downbeatSeconds===0);
  await launcher.getByRole('button',{name:'Redo',exact:true}).click();await page.waitForFunction(()=>window.__stretchUI.store.getState().clipLauncher.slots[0][0].stretch.downbeatSeconds===.123&&window.__stretchUI.store.getState().launcherRuntime.ready);
  check('downbeat edit Undo/Redo restores the saved slot',true);await launcher.getByLabel('Launch quantize',{exact:true}).selectOption('none');
  await page.waitForFunction(()=>window.__stretchUI.store.getState().launcherRuntime.ready);
  const cdp=await page.context().newCDPSession(page);for(const width of [480,900,1440]){await cdp.send('Emulation.setDeviceMetricsOverride',{width,height:1050,deviceScaleFactor:1,mobile:false});await launcher.getByLabel('Audio timing',{exact:true}).scrollIntoViewIfNeeded();await page.screenshot({path:path.join(output,`stretch-${width}.png`)});check(`stretch controls fit at ${width}px`,await launcher.evaluate(node=>node.scrollWidth<=node.clientWidth+1));}await cdp.send('Emulation.clearDeviceMetricsOverride');
  await launcher.getByRole('button',{name:'Capture performance',exact:true}).click();await page.waitForFunction(()=>window.__stretchUI.store.getState().launcherRuntime.capturing);
  await launcher.getByRole('button',{name:'Launch selected slot',exact:true}).click();await page.waitForFunction(()=>window.__stretchUI.store.getState().launcherRuntime.slots[0]?.state==='queued');
  const prepared=await page.evaluate(()=>window.__stretchUI.store.getState().launcherRuntime.slots[0]);check('native worker primes and queues with measured lookahead',prepared.stretchLatencySamples>0&&prepared.stretchLatencySamples<=9600&&prepared.stretchPayloadBytes<24*1048576);
  const liveFile=path.join(output,'live.wav');const simulated=await page.evaluate(file=>window.__JUCE__.backend.advanceClipLauncherReview(file,128),liveFile);
  check('synthetic real callbacks produce stretched output without a physical interface',simulated.success&&simulated.peak>.001&&simulated.frames===131072&&simulated.physicalDeviceOpened===false);
  check('capture prints pre-FX PCM with source/beat/downbeat provenance',!simulated.capture.error&&simulated.capture.rows.length===1&&simulated.capture.rows[0].clip.launcherStretch.beats===2&&simulated.capture.rows[0].clip.launcherStretch.downbeatSeconds===.123&&simulated.capture.rows[0].clip.volumeDB===0&&simulated.capture.rows[0].clip.offset===0&&simulated.capture.rows[0].clip.sampleRate===48000);
  await page.waitForFunction(()=>window.__stretchUI.store.getState().launcherRuntime.captureReady);await launcher.getByRole('button',{name:'Insert captured arrangement',exact:true}).click();
  await page.waitForFunction(()=>!window.__stretchUI.store.getState().historyBusy&&window.__stretchUI.store.getState().tracks[0].clips.some(c=>c.launcherStretch));
  const inserted=await page.evaluate(()=>structuredClone(window.__stretchUI.store.getState().tracks[0].clips));check('insertion keeps the later original and adds ordinary printed audio',inserted.length===2&&inserted.some(c=>c.id==='original')&&inserted.some(c=>c.launcherStretch&&c.filePath!==setup.source.filePath));
  await launcher.getByRole('button',{name:'Undo',exact:true}).click();await page.waitForFunction(()=>!window.__stretchUI.store.getState().historyBusy&&window.__stretchUI.store.getState().tracks[0].clips.length===1);
  check('one native-confirmed Undo restores the arrangement',true);await launcher.getByRole('button',{name:'Redo',exact:true}).click();await page.waitForFunction(()=>!window.__stretchUI.store.getState().historyBusy&&window.__stretchUI.store.getState().tracks[0].clips.length===2);
  check('Redo reuses the exact retained print and clip identities',await page.evaluate(clips=>JSON.stringify(window.__stretchUI.store.getState().tracks[0].clips)===JSON.stringify(clips),inserted));
  const renderedFile=path.join(output,'rendered.wav');check('ordinary offline export renders the print',await page.evaluate(file=>window.__stretchUI.bridge.renderProject({source:'master',startTime:0,endTime:131072/48000,filePath:file,format:'wav',sampleRate:48000,bitDepth:32,channels:2,normalize:false,addTail:false,tailLength:0}),renderedFile));
  const project=path.join(output,'session.osproj');check('project save/reopen retains slot timing and printed source',await page.evaluate(async project=>{const {store}=window.__stretchUI,snapshot=JSON.stringify(store.getState().clipLauncher);return await store.getState().saveProject()&&await store.getState().loadProject(project)&&JSON.stringify(store.getState().clipLauncher)===snapshot&&store.getState().tracks[0].clips.some(c=>c.launcherStretch?.beats===2);},project));
  const recalledFile=path.join(output,'recalled.wav');check('recalled printed media renders without another stretch pass',await page.evaluate(file=>window.__stretchUI.bridge.renderProject({source:'master',startTime:0,endTime:131072/48000,filePath:file,format:'wav',sampleRate:48000,bitDepth:32,channels:2,normalize:false,addTail:false,tailLength:0}),recalledFile));
  check('no uncaught frontend errors',errors.length===0);
  await writeFile(path.join(output,'result.json'),JSON.stringify({checks,errors,setup,prepared,simulated,inserted,liveFile,renderedFile,recalledFile,project,appSha256:createHash('sha256').update(await readFile(app)).digest('hex'),deadlineQualification:'pending',subjectiveQuality:'not_asserted',hardware:'not_asserted'},null,2));console.log(JSON.stringify({pass:true,checks:checks.length}));
  await page.evaluate(()=>window.__stretchUI.bridge.quitApplication()).catch(error=>{if(!/closed|disconnected|destroyed/i.test(String(error)))throw error;});
}catch(error){
 if(page)await page.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});const state=page?await page.evaluate(()=>{const s=window.__stretchUI?.store.getState();return s&&{runtime:s.launcherRuntime,doc:s.clipLauncher,history:s.historyError,restoreError:s.projectRestoreError,transport:s.transport};}).catch(()=>null):null;
 await writeFile(path.join(output,'failure.json'),JSON.stringify({checks,errors,state,error:String(error)},null,2));throw error;
}finally{await browser.close();}
