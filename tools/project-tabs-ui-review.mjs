import {createRequire} from 'node:module';
import {mkdir,readFile,readdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
const require=createRequire(new URL('../frontend/package.json',import.meta.url));
const {chromium}=require('playwright');
const option=name=>process.argv[process.argv.indexOf(name)+1];
const output=option('--output'),app=option('--app'),phase=option('--phase'),port=option('--port');
await mkdir(output,{recursive:true});
const names=await readdir(path.join(path.dirname(app),'webui/assets')),bridgeFile=names.find(name=>/^NativeBridge-.*\.js$/.test(name));
let browser,page;
for(let i=0;i<100;++i){try{browser=await chromium.connectOverCDP(`http://127.0.0.1:${port}`);break;}catch{await new Promise(resolve=>setTimeout(resolve,200));}}
if(!browser)throw new Error('Native WebView unavailable');
const checks=[],errors=[],artifacts={};
const check=(name,pass)=>{checks.push({name,pass});if(!pass)throw new Error(name);};
try{
  for(let i=0;i<100;++i){page=browser.contexts().flatMap(context=>context.pages()).find(item=>item.url().startsWith('https://juce.backend'));if(page)break;await new Promise(resolve=>setTimeout(resolve,200));}
  if(!page)throw new Error('Packaged main window missing');page.on('pageerror',error=>errors.push(error.message));
  await page.addLocatorHandler(page.getByRole('dialog',{name:'Recover an interrupted session',exact:true}),async dialog=>{await dialog.getByRole('button',{name:'Later',exact:true}).click();});
  await page.waitForSelector('[aria-label="Main workspace"]',{timeout:30000});await page.locator('[data-qa="app-startup-loading"]').waitFor({state:'hidden'});
  const later=page.getByRole('button',{name:'Later',exact:true});if(await later.isVisible())await later.click();
  await page.evaluate(async({bridgeFile,output})=>{
    const app=await import(document.querySelector('script[type="module"][src]').src);
    const store=Object.values(app).find(value=>typeof value?.getState==='function'&&Array.isArray(value.getState()?.tracks));
    const modules=await import(new URL(`./assets/${bridgeFile}`,location.href).href);
    const bridge=Object.values(modules).find(value=>typeof value?.setProjectDocumentContext==='function');
    if(!store||!bridge?.isNative)throw new Error('Actual packaged store/native bridge missing');
    const pending=new Map();
    window.__JUCE__.backend=new Proxy(window.__JUCE__.backend,{get(target,key){
      const method=Reflect.get(target,key);
      if(typeof method!=='function'||typeof key!=='string'||key.endsWith('EventListener'))return method;
      return (...args)=>{
        const result=method.apply(target,args);
        if(result&&typeof result.then==='function'){
          pending.set(result,key);
          void result.finally(()=>pending.delete(result)).catch(()=>{});
        }
        return result;
      };
    }});
    window.__tabsReview={store,bridge,output,pending};store.setState({autoBackupEnabled:false,showGettingStarted:false,inputProfileOnboardingSeen:true});
    window.__seedTab=async second=>{
      const name=second?'Project B':'Project A',label=second?'b':'a';
      await store.getState().addTrack({id:'shared-audio',name:`${name} audio`,type:'audio'});
      await store.getState().addTrack({id:'shared-midi',name:`${name} synth`,type:'instrument'});
      if(!await bridge.addTrackBuiltInFX('shared-midi','OpenStudio Basic Synth',false))throw new Error('Stock synth unavailable');
      const preset=await bridge.getBuiltInFXPresetData('OpenStudio Basic Synth',second?'Factory - Starter Soft pad':'Factory - Starter Clear lead',true);
      if(!preset||!await bridge.setPluginState('shared-midi',0,false,preset))throw new Error('Stock preset failed');
      const clip={id:'shared-clip',name:`${name} source`,filePath:`${output}/source-${label}.wav`,startTime:0,duration:1,offset:0,color:'#38bdf8',volumeDB:0,fadeIn:0,fadeOut:0,sampleRate:48000};
      const midi={id:'shared-midi-clip',name:`${name} notes`,color:'#34d399',startTime:0,duration:1,offset:0,loopEnabled:false,events:[{type:'noteOn',timestamp:.05,note:second?72:69,velocity:100,channel:1,notePairId:'note'},{type:'noteOff',timestamp:.5,note:second?72:69,velocity:0,releaseVelocity:31,channel:1,notePairId:'note'}]};
      store.setState(state=>({tracks:state.tracks.map(track=>track.id==='shared-audio'?{...track,clips:[clip]}:{...track,midiClips:[midi],trackFxCount:1}),
        projectName:name,projectPath:`${output}/project-${label}.osproj`,selectedClipId:clip.id,selectedClipIds:[clip.id],selectedTrackId:'shared-audio',selectedTrackIds:['shared-audio'],
        scrollX:second?40:17,pixelsPerSecond:second?130:80,transport:{...state.transport,tempo:second?93:120,currentTime:second?.7:.25}}));
      await bridge.setTempo(second?93:120);await store.getState().syncClipsWithBackend();await store.getState().syncMIDITrackToBackend('shared-midi',{debounce:false});
      await bridge.setTransportPosition(second?.7:.25);store.getState().setClipVolume('shared-clip',second?-9:-3);
      if(second){await store.getState().addTrackSend('shared-midi','shared-audio');await store.getState().setTrackMasterSendEnabled('shared-midi',false);}
      return {preset,state:await bridge.getPluginState('shared-midi',0,false)};
    };
  },{bridgeFile,output});
  const hide=page.getByRole('button',{name:'Hide essential controls',exact:true});if(await hide.isVisible())await hide.click();
  artifacts.dismissedOwnedRecoveryReminders=await page.evaluate(async()=>{
    const {bridge,output}=window.__tabsReview;const entries=await bridge.discoverProjectRecovery();
    const normalize=value=>value.replace(/\\/g,'/').toLowerCase(), ownedPaths=new Set(['project-a.osproj','project-b.osproj','missing.osproj'].map(name=>`${normalize(output)}/${name}`));
    const sessions=new Set(entries.filter(entry=>ownedPaths.has(normalize(entry.sourcePath))).map(entry=>entry.id.split('/')[0]));let count=0;
    for(const entry of entries)if(sessions.has(entry.id.split('/')[0])){if(!await bridge.dismissProjectRecovery(entry.id))throw new Error('Could not retire an owned review recovery reminder');++count;}
    return count;
  });
  const recoveryLater=page.getByRole('button',{name:'Later',exact:true});if(await recoveryLater.isVisible())await recoveryLater.click();
  check('real packaged main-window project-tab controls',await page.getByRole('tablist',{name:'Project tabs'}).isVisible());
  if(phase==='initial'){
    const a=await page.evaluate(()=>window.__seedTab(false));artifacts.a=a;
    check('save original project without clearing executable Undo',await page.evaluate(async()=>{const {store}=window.__tabsReview;return await store.getState().saveProject()&&store.getState().canUndo;}));
    artifacts.before=path.join(output,'project-a-before.wav');
    check('original stock-instrument and media graph renders',await page.evaluate(file=>window.__tabsReview.bridge.renderProject({source:'master',startTime:0,endTime:1,filePath:file,format:'wav',sampleRate:48000,bitDepth:32,channels:2,normalize:false,addTail:false,tailLength:0}),artifacts.before));
    // Stock instruments use detached WebViews, rather than JUCE plugin editors.
    const editorSession=await page.evaluate(async()=>{const {bridge}=window.__tabsReview;const session=JSON.stringify({address:{trackId:'shared-midi',chain:'track',fxIndex:0},title:'Project A synth',fallbackName:'OpenStudio Basic Synth'});if(!await bridge.openBuiltInPluginEditorWindow(session))throw new Error('Detached stock editor did not open');return session;});
    await page.waitForFunction(async session=>await window.__tabsReview.bridge.getPluginEditorReadiness({sessionId:session})==='ready',editorSession,{timeout:30000});
    check('detached stock WebView reaches frontend ready',true);
    check('detached mixer opens',await page.evaluate(()=>window.__tabsReview.bridge.openMixerWindow()));
    await page.waitForFunction(async()=>{const state=await window.__tabsReview.bridge.getMixerWindowState();return state.isOpen&&state.frontendStartupState==='ready';},undefined,{timeout:30000});
    check('detached mixer reaches frontend ready',true);
    await page.getByRole('button',{name:'New project tab',exact:true}).click();
    await page.waitForFunction(()=>{const s=window.__tabsReview.store.getState();return s.projectTabs.length===2&&!s.projectTabBusy;});
    check('new tab has an empty independent document and history',await page.evaluate(()=>{const s=window.__tabsReview.store.getState();return s.tracks.length===0&&!s.canUndo&&!s.isModified&&s.projectPath===null;}));
    check('old plugin editors retire before graph replacement',await page.evaluate(async()=> (await window.__tabsReview.bridge.getProjectPluginWindows()).length===0));
    check('detached document mixer retires on switch',await page.evaluate(async()=> !(await window.__tabsReview.bridge.getMixerWindowState()).isOpen));
    artifacts.b=await page.evaluate(()=>window.__seedTab(true));
    check('second document owns a distinct native send route',await page.evaluate(async()=>{const {store,bridge}=window.__tabsReview;return store.getState().tracks.find(track=>track.id==='shared-midi').masterSendEnabled===false&&(await bridge.getTrackSends('shared-midi'))[0]?.destTrackId==='shared-audio';}));
    await page.getByRole('tab',{name:'Project A',exact:true}).click();await page.waitForFunction(()=>!window.__tabsReview.store.getState().projectTabBusy&&window.__tabsReview.store.getState().projectName==='Project A');
    check('same native IDs restore the correct media, tempo, FX and view',await page.evaluate(async expected=>{const {store,bridge}=window.__tabsReview,s=store.getState();return s.tracks.length===2&&s.tracks[0].clips[0].filePath.endsWith('source-a.wav')&&s.transport.tempo===120&&s.tracks[0].clips[0].volumeDB===-3&&s.selectedClipId==='shared-clip'&&s.pixelsPerSecond===80&&s.projectPath.endsWith('project-a.osproj')&&await bridge.getPluginState('shared-midi',0,false)===expected;},a.state));
    check('first document does not inherit the other document routing',await page.evaluate(async()=>{const {store,bridge}=window.__tabsReview;return store.getState().tracks.find(track=>track.id==='shared-midi').masterSendEnabled!==false&&(await bridge.getTrackSends('shared-midi')).length===0;}));
    await page.getByRole('button',{name:'Undo',exact:true}).click();await page.waitForFunction(()=>window.__tabsReview.store.getState().tracks[0].clips[0].volumeDB===0);
    check('Undo remains executable in the returning document',await page.evaluate(()=>window.__tabsReview.store.getState().canRedo));
    await page.getByRole('button',{name:'Redo',exact:true}).click();await page.waitForFunction(()=>window.__tabsReview.store.getState().tracks[0].clips[0].volumeDB===-3);
    check('native bypass edit enters its document history',await page.evaluate(async()=>{const {bridge}=window.__tabsReview;const slot=(await bridge.getTrackFX('shared-midi'))[0];return bridge.setBuiltInPluginState({trackId:'shared-midi',chain:'track',fxIndex:0,instanceId:slot.instanceId},{hostBypassed:true});}));
    await page.waitForFunction(async()=> (await window.__tabsReview.bridge.getTrackFX('shared-midi'))[0].bypassed);
    await page.getByRole('tab',{name:'Project B (unsaved)',exact:true}).click();await page.waitForFunction(()=>!window.__tabsReview.store.getState().projectTabBusy&&window.__tabsReview.store.getState().projectName==='Project B');
    await page.getByRole('tab',{name:'Project A (unsaved)',exact:true}).click();await page.waitForFunction(()=>!window.__tabsReview.store.getState().projectTabBusy&&window.__tabsReview.store.getState().projectName==='Project A');
    await page.getByRole('button',{name:'Undo',exact:true}).click();await page.waitForFunction(async()=>!window.__tabsReview.store.getState().historyBusy&&!(await window.__tabsReview.bridge.getTrackFX('shared-midi'))[0].bypassed);
    check('instance-bound bypass Undo follows only its restored document FX',await page.evaluate(()=>window.__tabsReview.store.getState().tracks[0].clips[0].volumeDB===-3));
    artifacts.after=path.join(output,'project-a-after.wav');
    check('returning graph renders through restored stock FX',await page.evaluate(file=>window.__tabsReview.bridge.renderProject({source:'master',startTime:0,endTime:1,filePath:file,format:'wav',sampleRate:48000,bitDepth:32,channels:2,normalize:false,addTail:false,tailLength:0}),artifacts.after));
    await page.getByRole('tab',{name:'Project B (unsaved)',exact:true}).click();await page.waitForFunction(()=>!window.__tabsReview.store.getState().projectTabBusy&&window.__tabsReview.store.getState().projectName==='Project B');
    check('other document retains its media, edits, tempo and independent FX state',await page.evaluate(async expected=>{const {store,bridge}=window.__tabsReview,s=store.getState();return s.tracks[0].clips[0].filePath.endsWith('source-b.wav')&&s.tracks[0].clips[0].volumeDB===-9&&s.transport.tempo===93&&s.isModified&&await bridge.getPluginState('shared-midi',0,false)===expected;},artifacts.b.state));
    artifacts.second=path.join(output,'project-b.wav');
    check('second graph renders its own media and stock preset',await page.evaluate(file=>window.__tabsReview.bridge.renderProject({source:'master',startTime:0,endTime:1,filePath:file,format:'wav',sampleRate:48000,bitDepth:32,channels:2,normalize:false,addTail:false,tailLength:0}),artifacts.second));
    await page.getByRole('button',{name:'Close Project A tab',exact:true}).click();await page.getByRole('button',{name:'Cancel',exact:true}).click();
    check('closing inactive dirty document selects it and Cancel retains both',await page.evaluate(()=>{const s=window.__tabsReview.store.getState();return s.projectName==='Project A'&&s.projectTabs.length===2&&!s.showUnsavedChangesDialog;}));
    // A failed target cannot silently replace the current sound.
    check('missing destination media rolls back to the active graph',await page.evaluate(async()=>{const {store,bridge,output}=window.__tabsReview,s=store.getState(),count=s.projectTabs.length;const bad=JSON.parse(await store.getState().captureProjectSnapshot());bad.projectName='Missing destination';bad.tracks[0].clips[0].filePath=`${output}/does-not-exist.wav`;const file=`${output}/missing.osproj`;return await bridge.saveProjectToFile(file,JSON.stringify(bad),false,1)&&!await store.getState().openProjectTab(file)&&store.getState().projectName==='Project A'&&store.getState().projectTabs.length===count&&!store.getState().projectRestoreError;}));
    check('switch blocks while transport is active',await page.evaluate(async()=>{const {store}=window.__tabsReview;const prior=store.getState().activeTabId;store.setState(state=>({transport:{...state.transport,isPlaying:true}}));const result=await store.getState().addProjectTab();store.setState(state=>({transport:{...state.transport,isPlaying:false}}));return result===false&&store.getState().activeTabId===prior;}));
    // Explicit native suspension also rejects raw transport and produces silence.
    artifacts.paused=path.join(output,'paused.wav');
    const paused=await page.evaluate(async file=>{const {bridge}=window.__tabsReview;const ok=await bridge.setProjectDocumentContext('review-paused',true);const debug=await bridge.getAudioDebugSnapshot();const rendered=await window.__JUCE__.backend.advanceClipLauncherReview(file,2);await bridge.setProjectDocumentContext('review-resumed',false);return{ok,debug,rendered};},artifacts.paused);
    check('native transition silence and transport guard',paused.ok&&paused.debug.projectTransitionSuspended&&paused.rendered.success&&paused.rendered.peak===0&&!paused.rendered.physicalDeviceOpened);
    const cdp=await page.context().newCDPSession(page);
    for(const width of [480,900,1440]){await cdp.send('Emulation.setDeviceMetricsOverride',{width,height:1000,deviceScaleFactor:1,mobile:false});await page.screenshot({path:path.join(output,`tabs-${width}.png`)});check(`tab controls remain scrollable without page overflow at ${width}px`,await page.getByRole('tablist',{name:'Project tabs'}).evaluate(node=>node.getBoundingClientRect().width<=document.documentElement.clientWidth+1));}
    await cdp.send('Emulation.clearDeviceMetricsOverride');
    await page.getByRole('button',{name:'Save tab session',exact:true}).click();await page.waitForFunction(()=>!window.__tabsReview.store.getState().projectTabBusy);
    check('checked session contains both complete project snapshots and views',await page.evaluate(async()=>{const value=JSON.parse(await window.__tabsReview.bridge.readProjectTabSession());return value.documents.length===2&&value.documents.every(tab=>tab.data.tracks.length===2&&tab.view.selectedClipId==='shared-clip')&&value.documents.some(tab=>tab.data.tracks[0].clips[0].filePath.endsWith('source-b.wav'));}));
  }else{
    await page.getByRole('button',{name:'Restore tab session',exact:true}).click();await page.waitForFunction(()=>!window.__tabsReview.store.getState().projectTabBusy&&window.__tabsReview.store.getState().projectTabs.length===2);
    check('native session recalls both tabs after a fresh app and WebView profile',await page.evaluate(()=>{const s=window.__tabsReview.store.getState();return s.projectName==='Project A'&&s.tracks[0].clips[0].filePath.endsWith('source-a.wav')&&s.selectedClipId==='shared-clip'&&!s.canUndo&&!s.canRedo;}));
    await page.getByRole('tab',{name:'Project B (unsaved)',exact:true}).click();await page.waitForFunction(()=>!window.__tabsReview.store.getState().projectTabBusy&&window.__tabsReview.store.getState().projectName==='Project B');
    check('inactive recalled tab loads its own media, tempo and saved plugin state',await page.evaluate(async()=>{const {store,bridge}=window.__tabsReview,s=store.getState(),saved=JSON.parse(await bridge.readProjectTabSession()),b=saved.documents.find(tab=>tab.name==='Project B');return s.transport.tempo===93&&s.tracks[0].clips[0].filePath.endsWith('source-b.wav')&&s.tracks[0].clips[0].volumeDB===-9&&s.isModified&&await bridge.getPluginState('shared-midi',0,false)===b.data.tracks[1].trackFXStates[0];}));
    check('recalled send route stays with its document',await page.evaluate(async()=>{const {store,bridge}=window.__tabsReview;return store.getState().tracks.find(track=>track.id==='shared-midi').masterSendEnabled===false&&(await bridge.getTrackSends('shared-midi'))[0]?.destTrackId==='shared-audio';}));
    artifacts.recalled=path.join(output,'project-b-recalled.wav');
    check('recalled graph produces offline stock-instrument output',await page.evaluate(file=>window.__tabsReview.bridge.renderProject({source:'master',startTime:0,endTime:1,filePath:file,format:'wav',sampleRate:48000,bitDepth:32,channels:2,normalize:false,addTail:false,tailLength:0}),artifacts.recalled));
  }
  const diagnostics=await page.evaluate(()=>window.__tabsReview.bridge.getAudioDebugSnapshot());
  check('transition processing is resumed',diagnostics.projectTransitionSuspended===false);
  check('no uncaught frontend errors',errors.length===0);
  await writeFile(path.join(output,`${phase}.json`),JSON.stringify({checks,errors,artifacts,diagnostics,appSha256:createHash('sha256').update(await readFile(app)).digest('hex'),deadlineQualification:'pending',subjectiveQuality:'not_asserted',hardware:'not_asserted'},null,2));
  console.log(JSON.stringify({phase,pass:true,checks:checks.length}));
  // A normal application exit marks this review's recovery session clean.
  await page.evaluate(()=>window.__tabsReview.bridge.quitApplication()).catch(error=>{if(!/closed|disconnected|destroyed/i.test(String(error)))throw error;});
}catch(error){
  if(page)await page.screenshot({path:path.join(output,`${phase}-failure.png`)}).catch(()=>{});
  const state=page?await page.evaluate(()=>{const qa=window.__tabsReview,s=qa?.store.getState();return s&&{tabs:s.projectTabs,active:s.activeTabId,name:s.projectName,error:s.projectTabError,restoreError:s.projectRestoreError,busy:s.projectTabBusy,history:s.historyError,transport:s.transport,pending:[...qa.pending.values()]};}).catch(()=>null):null;
  await writeFile(path.join(output,`${phase}-failure.json`),JSON.stringify({checks,errors,state,error:String(error)},null,2));throw error;
}finally{await browser.close().catch(()=>{});}
