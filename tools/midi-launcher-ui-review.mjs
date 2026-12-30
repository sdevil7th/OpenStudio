import { createRequire } from 'node:module';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
const require = createRequire(new URL('../frontend/package.json', import.meta.url));
const { chromium } = require('playwright');
const option = name => process.argv[process.argv.indexOf(name) + 1];
const app = option('--app'), output = option('--output'), port = option('--port');
await mkdir(output, { recursive: true });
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
  await page.addLocatorHandler(page.getByRole('dialog',{name:'Recover an interrupted session',exact:true}),async dialog=>{
    await dialog.getByRole('button',{name:'Later',exact:true}).click();
  });
  await page.waitForSelector('[aria-label="Main workspace"]', { timeout: 30000 });
  await page.locator('[data-qa="app-startup-loading"]').waitFor({ state: 'hidden' });
  const setup = await page.evaluate(async ({ bridgeFile, output }) => {
    const app = await import(document.querySelector('script[type="module"][src]').src);
    const store = Object.values(app).find(value => typeof value?.getState === 'function' && Array.isArray(value.getState()?.tracks));
    const modules = await import(new URL(`./assets/${bridgeFile}`,location.href).href);
    const bridge = Object.values(modules).find(value => typeof value?.configureClipLauncher === 'function');
    if (!store || !bridge) throw new Error('Packaged store/native launcher bridge missing');
    window.__midiLauncherUI = {store,bridge};
    store.setState({autoBackupEnabled:false,showGettingStarted:false,inputProfileOnboardingSeen:true});
    store.getState().addTrack({id:'midi-launcher-instrument',name:'A4 instrument',type:'instrument'});
    await new Promise(resolve=>setTimeout(resolve,300));
    if (!await bridge.addTrackBuiltInFX('midi-launcher-instrument','OpenStudio Basic Synth',false)) throw new Error('Stock synth unavailable');
    const preset = await bridge.getBuiltInFXPresetData('OpenStudio Basic Synth','Factory - Starter Clear lead',true);
    if (!preset || !await bridge.setPluginState('midi-launcher-instrument',0,false,preset)) throw new Error('Factory state unavailable');
    const original=store.getState().tracks.find(t=>t.id==='midi-launcher-instrument');
    const source={id:'midi-launcher-source',name:'Launch A4',color:'#38bdf8',startTime:4,duration:1,offset:0,loopEnabled:false,
      events:[{type:'noteOn',timestamp:.05,note:69,velocity:100,channel:1,notePairId:'a4'},
        {type:'cc',timestamp:.1,controller:64,value:127,channel:1},
        {type:'noteOff',timestamp:.45,note:69,velocity:31,releaseVelocity:31,channel:1,notePairId:'a4'},
        {type:'cc',timestamp:.8,controller:64,value:0,channel:1}]};
    store.setState({tracks:[{...original,midiClips:[source]}],selectedClipId:source.id,selectedClipIds:[source.id],
      projectName:'MIDI launcher fixture',projectNotes:'Keep these notes',projectPath:`${output}/session.osproj`,
      tempoMarkers:[{id:'slower',time:1,tempo:60}],transport:{...store.getState().transport,tempo:120,currentTime:0,loopEnabled:false}});
    await bridge.setTempo(120);await bridge.setTempoMarkers([{time:1,tempo:60}]);await store.getState().syncMIDITrackToBackend('midi-launcher-instrument',{debounce:false});
    await store.getState().seekTo(0);
    return {native:bridge.isNative,source:structuredClone(source),preset};
  },{bridgeFile,output});
  check('actual packaged native bridge and stock synth',setup.native===true);
  await page.getByRole('menuitem',{name:'View menu',exact:true}).click();
  await page.getByRole('menuitem',{name:'Clip Launcher (Session View)',exact:true}).click();
  const launcher=page.getByRole('region',{name:'Clip launcher',exact:true});await launcher.waitFor();
  await launcher.getByRole('button',{name:'Add lane',exact:true}).click();
  await launcher.getByRole('button',{name:'Copy selected arrangement clip',exact:true}).click();
  await page.waitForFunction(()=>window.__midiLauncherUI.store.getState().clipLauncher.slots[0][0]?.kind==='midi');
  await launcher.getByLabel('Lane 1 destination',{exact:true}).selectOption('midi-launcher-instrument');
  await page.waitForFunction(()=>{const s=window.__midiLauncherUI.store.getState();return s.launcherRuntime.ready&&s.launcherRuntime.slots[0]?.state!=='error';});
  check('MIDI source snapshot and instrument destination prepare through the UI',await page.evaluate(()=>{
    const s=window.__midiLauncherUI.store.getState();return s.clipLauncher.trackIds[0]==='midi-launcher-instrument'&&s.clipLauncher.slots[0][0].lengthBeats===1;
  }));
  check('MIDI modes exclude toggle and disable follow actions',await launcher.getByLabel('Slot mode',{exact:true}).locator('option').count()===2&&await launcher.getByLabel('Follow action',{exact:true}).isDisabled());
  await launcher.getByLabel('Launch quantize',{exact:true}).selectOption('none');
  const cdp=await page.context().newCDPSession(page);
  for(const width of [480,900,1440]){
    await cdp.send('Emulation.setDeviceMetricsOverride',{width,height:1050,deviceScaleFactor:1,mobile:false});
    await launcher.getByRole('button',{name:'Launch selected slot',exact:true}).scrollIntoViewIfNeeded();
    if(width===480){
      check('onboarding hint is hidden while the compact launcher is open',!(await page.getByRole('button',{name:'Hide essential controls',exact:true}).isVisible()));
      await launcher.getByRole('button',{name:'Capture performance',exact:true}).click({trial:true});
      const device=page.getByRole('button',{name:/^Audio Settings:/});
      check('compact menu keeps audio settings inside the window',await device.evaluate(node=>node.getBoundingClientRect().right<=window.innerWidth));
      await device.click({trial:true});
    }
    await page.screenshot({path:path.join(output,`launcher-${width}.png`)});
    check(`launcher layout ${width}px`,await launcher.evaluate(node=>node.scrollWidth<=node.clientWidth+1));
  }
  await cdp.send('Emulation.clearDeviceMetricsOverride');
  await launcher.getByRole('button',{name:'Capture performance',exact:true}).click();
  await page.waitForFunction(()=>window.__midiLauncherUI.store.getState().launcherRuntime.capturing);
  await launcher.getByRole('button',{name:'Launch selected slot',exact:true}).click();
  check('native launch request is queued without UI-scheduled note calls',await page.evaluate(()=>window.__midiLauncherUI.store.getState().launcherRuntime.slots.some(slot=>slot.state==='queued')));
  const liveFile=path.join(output,'live-stock-synth.wav');
  const simulated=await page.evaluate(async file=>window.__JUCE__.backend.advanceClipLauncherReview(file,128),liveFile);
  check('actual callback route produces stock-instrument PCM',simulated.success&&simulated.peak>.00001&&simulated.frames===131072);
  check('functional callback fixture opens no physical audio interface',simulated.physicalDeviceOpened===false&&simulated.syntheticCallbacks===128);
  check('real native capture preserves note/channel/release and tempo-mapped loop intervals',!simulated.capture.error&&simulated.capture.rows.length>=3
    &&simulated.capture.rows.every(row=>row.kind==='midi')&&simulated.capture.rows.some(row=>row.events.some(e=>e.type==='noteOn'&&e.note===69&&e.channel===1))
    &&simulated.capture.rows.some(row=>row.events.some(e=>e.type==='noteOff'&&e.releaseVelocity===31))
    &&simulated.capture.rows.some(row=>row.duration>.99));
  await page.waitForFunction(()=>window.__midiLauncherUI.store.getState().launcherRuntime.captureReady);
  await launcher.getByRole('button',{name:'Insert captured arrangement',exact:true}).click();
  await page.waitForFunction(()=>!window.__midiLauncherUI.store.getState().historyBusy&&window.__midiLauncherUI.store.getState().tracks[0].midiClips.length>1);
  const inserted=await page.evaluate(()=>structuredClone(window.__midiLauncherUI.store.getState().tracks[0].midiClips));
  check('capture adds ordinary exact-timing MIDI while retaining the source',inserted.some(c=>c.id===setup.source.id)&&inserted.filter(c=>c.id!==setup.source.id).every(c=>c.preserveExactTiming&&!c.loopEnabled));
  await launcher.getByRole('button',{name:'Undo',exact:true}).click();await page.waitForFunction(()=>!window.__midiLauncherUI.store.getState().historyBusy);
  check('one native-confirmed Undo restores arrangement MIDI',await page.evaluate(()=>window.__midiLauncherUI.store.getState().tracks[0].midiClips.length===1));
  await launcher.getByRole('button',{name:'Redo',exact:true}).click();await page.waitForFunction(()=>!window.__midiLauncherUI.store.getState().historyBusy);
  check('Redo retains capture IDs and expressive events',await page.evaluate(expected=>JSON.stringify(window.__midiLauncherUI.store.getState().tracks[0].midiClips)===JSON.stringify(expected),inserted));
  const renderedFile=path.join(output,'captured-stock-synth.wav');
  check('ordinary offline export plays the captured MIDI through the instrument',await page.evaluate(file=>window.__midiLauncherUI.bridge.renderProject({source:'master',startTime:0,endTime:2.73,filePath:file,format:'wav',sampleRate:48000,bitDepth:32,channels:2,normalize:false,addTail:false,tailLength:0}),renderedFile));
  const project=path.join(output,'session.osproj');
  check('real save/reopen retains the MIDI launcher snapshot and capture',await page.evaluate(async({project,inserted})=>{
    const {store}=window.__midiLauncherUI;const snapshot=structuredClone(store.getState().clipLauncher);
    return await store.getState().saveProject()&&await store.getState().loadProject(project)
      &&JSON.stringify(store.getState().clipLauncher)===JSON.stringify(snapshot)
      &&JSON.stringify(store.getState().tracks[0].midiClips.map(c=>c.events))===JSON.stringify(inserted.map(c=>c.events));
  },{project,inserted}));
  const diagnostics=await page.evaluate(()=>window.__midiLauncherUI.bridge.getMidiDiagnostics());
  check('launcher does not open live MIDI inputs',diagnostics.openDevices.length===0);
  check('no uncaught frontend errors',errors.length===0);
  await writeFile(path.join(output,'result.json'),JSON.stringify({checks,errors,setup,simulated,inserted,diagnostics,liveFile,renderedFile,
    appSha256:createHash('sha256').update(await readFile(app)).digest('hex'),deadlineQualification:'pending',subjectiveQuality:'not_asserted',
    callbackQualification:'functional synthetic 48 kHz/1024-sample callbacks; no physical device or deadline qualification'},null,2));
  console.log(JSON.stringify({pass:true,checks:checks.length}));
}catch(error){
  if(page)await page.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});
  const state=page?await page.evaluate(()=>{const s=window.__midiLauncherUI?.store.getState();return s&&{runtime:s.launcherRuntime,doc:s.clipLauncher,history:s.historyError,transport:s.transport};}).catch(()=>null):null;
  await writeFile(path.join(output,'failure.json'),JSON.stringify({checks,errors,state,error:String(error)},null,2));throw error;
}finally{await browser.close();}
