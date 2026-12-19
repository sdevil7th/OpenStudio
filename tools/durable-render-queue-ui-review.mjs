import {createRequire} from 'node:module';
import {mkdir,readFile,readdir,writeFile,unlink,rename,access} from 'node:fs/promises';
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
  await page.addLocatorHandler(page.getByRole('dialog',{name:'Recover an interrupted session',exact:true}),async dialog=>{
    // Discovery can finish behind the render dialog that this fixture opens programmatically.
    await dialog.getByRole('button',{name:'Later',exact:true}).evaluate(button=>button.click());
  });
  await page.waitForSelector('[aria-label="Main workspace"]',{timeout:30000});await page.locator('[data-qa="app-startup-loading"]').waitFor({state:'hidden'});
  await page.evaluate(async({bridgeFile,output})=>{
    const app=await import(document.querySelector('script[type="module"][src]').src);
    const store=Object.values(app).find(value=>typeof value?.getState==='function'&&Array.isArray(value.getState()?.tracks));
    const modules=await import(new URL(`./assets/${bridgeFile}`,location.href).href);
    const bridge=Object.values(modules).find(value=>typeof value?.setProjectDocumentContext==='function');
    if(!store||!bridge?.isNative)throw new Error('Actual packaged store/native bridge missing');
    window.__tabsReview={store,bridge,output};store.setState({autoBackupEnabled:false,showGettingStarted:false,inputProfileOnboardingSeen:true});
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
  artifacts.dismissedOwnedReviewRecovery=await page.evaluate(async()=>{
    const {bridge,output}=window.__tabsReview,normalize=value=>value.replace(/\\/g,'/').toLowerCase();
    const roots=[normalize(output),...['durable-queue-20261116','dq-20261116-final'].map(name=>normalize(output).replace(/\/[^/]+$/,`/${name}`))];
    const paths=new Set(roots.flatMap(root=>['project-a.osproj','project-b.osproj'].map(name=>`${root}/${name}`)));
    const entries=await bridge.discoverProjectRecovery(),sessions=new Set(entries.filter(entry=>paths.has(normalize(entry.sourcePath))).map(entry=>entry.id.split('/')[0]));let count=0;
    for(const entry of entries)if(sessions.has(entry.id.split('/')[0])){if(await bridge.dismissProjectRecovery(entry.id))++count;}
    return count;
  });
  const getJob=async name=>page.evaluate(name=>window.__tabsReview.store.getState().renderQueue.find(job=>job.options.fileName===name),name);
  const queue=async(name,end=1,secondary='flac')=>page.evaluate(async({name,end,secondary})=>{
    const {store,output}=window.__tabsReview;
    return store.getState().addToRenderQueue({...store.getState().renderDialogOptions,bounds:'custom',startTime:0,endTime:end,directory:output,fileName:name,format:'wav',sampleRate:48000,bitDepth:32,channels:'stereo',normalize:false,dither:false,addTail:false,secondaryOutputEnabled:!!secondary,secondaryOutputFormat:secondary,secondaryOutputBitDepth:24,oggQuality:4});
  },{name,end,secondary});
  const render=async name=>{
    await page.evaluate(()=>{const {store}=window.__tabsReview;store.setState({showRenderQueue:true});});
    await page.getByRole('button',{name:/^Render \d+ Job/}).click();
    await page.waitForFunction(name=>{const s=window.__tabsReview.store.getState();return !s.renderQueueBusy&&s.renderQueue.find(j=>j.options.fileName===name)?.status!=='pending';},name,{timeout:120000});
    return getJob(name);
  };
  const capture=async file=>page.evaluate(file=>window.__tabsReview.bridge.renderProject({source:'master',startTime:0,endTime:1,filePath:file,format:'wav',sampleRate:48000,bitDepth:32,channels:2,normalize:false,addTail:false,tailLength:0}),file);
  if(phase==='initial'){
    artifacts.a=await page.evaluate(()=>window.__seedTab(false));artifacts.aReference=path.join(output,'reference-a.wav');
    check('reference A renders native audio and stock synth',await capture(artifacts.aReference));
    await page.evaluate(()=>{const {store,output}=window.__tabsReview;store.setState({renderMetadata:{enabled:true,title:'Queued বাংলা 🎸',artist:'Queue Artist',album:'',genre:'Rock',year:'2026',description:'Captured before later edits',isrc:'GB-AAA-26-12345'},
      renderDialogOptions:{...store.getState().renderDialogOptions,bounds:'custom',startTime:0,endTime:1,directory:output,fileName:'captured-a',format:'wav',sampleRate:48000,bitDepth:32,channels:'stereo',normalize:false,dither:false,addTail:false},secondaryOutputEnabled:true,secondaryOutputFormat:'flac',secondaryOutputBitDepth:24,showRenderModal:true});});
    await page.getByRole('button',{name:'Add to Queue',exact:true}).click();
    await page.waitForFunction(()=>!window.__tabsReview.store.getState().renderQueueBusy&&window.__tabsReview.store.getState().renderQueue.length===1,{},{timeout:120000});
    check('Render dialog captures durable project and copied options',!!(await getJob('captured-a'))?.durable);
    const compactQueue=await page.context().newCDPSession(page);
    await compactQueue.send('Emulation.setDeviceMetricsOverride',{width:480,height:1000,deviceScaleFactor:1,mobile:false});
    await page.getByRole('heading',{name:'Render Queue (1)',exact:true}).waitFor();
    check('the compact queue confirms capture in its header without a duplicate toast',!(await page.getByText('Captured project added to the durable render queue',{exact:true}).isVisible()));
    await page.getByRole('button',{name:/^Render 1 Job/}).click({trial:true});
    await page.screenshot({path:path.join(output,'queue-captured-480.png')});
    await compactQueue.send('Emulation.clearDeviceMetricsOverride');
    check('queued selections/settings do not follow later live edits',await page.evaluate(async()=>{const {store,bridge}=window.__tabsReview;store.getState().setClipVolume('shared-clip',-30);await bridge.setPluginState('shared-midi',0,false,await bridge.getBuiltInFXPresetData('OpenStudio Basic Synth','Factory - Starter Soft pad',true));return await store.getState().newProject()&&store.getState().renderQueue.length===1;}));
    await unlink(path.join(output,'source-a.wav'));
    artifacts.b=await page.evaluate(()=>window.__seedTab(true));
    await page.evaluate(()=>window.__tabsReview.store.getState().setClipVolume('shared-clip',-12));
    artifacts.bReference=path.join(output,'reference-b.wav');check('reference B renders its own graph',await capture(artifacts.bReference));
    artifacts.beforeB=await page.evaluate(async()=>{const {store,bridge}=window.__tabsReview,s=store.getState();return {path:s.projectPath,tempo:s.transport.tempo,view:s.pixelsPerSecond,fx:await bridge.getPluginState('shared-midi',0,false),canUndo:s.canUndo};});
    const rendered=await render('captured-a');
    const job = page.getByRole('group', { name: 'Render job captured-a', exact: true });
    const saved = job.locator('summary').filter({ hasText: /^2 saved$/ });
    await saved.press('Enter');
    const paths = job.locator('details[open] li bdi');
    await paths.first().waitFor({ state: 'visible' });
    check('keyboard details show the exact saved output paths',
      JSON.stringify(await paths.allTextContents()) === JSON.stringify(rendered.completedFiles));
    await page.screenshot({ path: path.join(output, 'saved-paths.png') });
    await saved.press('Enter');
    await paths.first().waitFor({ state: 'hidden' });
    check('captured A exports after A closed and original media removed',rendered.status==='done'&&rendered.completedFiles.length===2);artifacts.aQueued=rendered.completedFiles.find(file=>file.endsWith('.wav'));artifacts.aSecondary=rendered.completedFiles.find(file=>file.endsWith('.flac'));
    check('active B path, view, FX, routing and dirty state restore',await page.evaluate(async before=>{const {store,bridge}=window.__tabsReview,s=store.getState();return s.projectName==='Project B'&&s.projectPath===before.path&&s.transport.tempo===before.tempo&&s.pixelsPerSecond===before.view&&s.isModified&&s.canUndo&&s.tracks[0].clips[0].volumeDB===-12&&await bridge.getPluginState('shared-midi',0,false)===before.fx&&(await bridge.getTrackSends('shared-midi'))[0]?.destTrackId==='shared-audio';},artifacts.beforeB));
    await page.getByRole('button',{name:'Undo',exact:true}).click();await page.waitForFunction(()=>window.__tabsReview.store.getState().tracks[0].clips[0].volumeDB===-9);
    check('B executable Undo remains independent after queue execution',true);
    await page.getByRole('button',{name:'Redo',exact:true}).click();await page.waitForFunction(()=>window.__tabsReview.store.getState().tracks[0].clips[0].volumeDB===-12);
    artifacts.bAfter=path.join(output,'restored-b.wav');check('restored B renders through its own native graph',await capture(artifacts.bAfter));
    check('long queued render can be captured',await queue('cancelled',3600,''));
    await page.getByRole('button',{name:/^Render \d+ Job/}).click();
    await page.getByRole('button',{name:'Cancel queued render',exact:true}).waitFor({state:'visible',timeout:30000});
    const cancelJob=await getJob('cancelled');
    for(let i=0;i<600;i++){try{await access(path.join(output,'render-queue',cancelJob.id,'work','master.wav'));break;}catch{await new Promise(resolve=>setTimeout(resolve,50));}}
    await page.getByRole('button',{name:'Cancel queued render',exact:true}).click();
    await page.waitForFunction(()=>!window.__tabsReview.store.getState().renderQueueBusy,undefined,{timeout:120000});
    check('cooperative cancellation restores B and retains cancelled status',(await getJob('cancelled')).status==='cancelled'&&await page.evaluate(()=>window.__tabsReview.store.getState().projectName==='Project B'));
    check('cancellation does not publish partial destination',await access(path.join(output,'cancelled.wav')).then(()=>false,()=>true));
    check('missing-media test snapshot captured',await queue('missing',1,''));const missing=await getJob('missing');
    const manifestPath=path.join(output,'render-queue',missing.id,'job.json'),manifest=JSON.parse(await readFile(manifestPath,'utf8'));
    const copied=path.join(path.dirname(manifestPath),manifest.dependencies.find(dep=>dep.managed).path),held=copied+'.review-held';await rename(copied,held);
    check('missing captured media rejects before project replacement',(await render('missing')).status==='error'&&await page.evaluate(()=>window.__tabsReview.store.getState().projectName==='Project B'));
    await rename(held,copied);await page.getByRole('group',{name:'Render job missing',exact:true}).getByRole('button',{name:'Retry',exact:true}).click();
    await page.waitForFunction(()=>window.__tabsReview.store.getState().renderQueue.find(job=>job.options.fileName==='missing')?.status==='pending');
    check('explicit Retry revalidates restored dependencies',true);await page.evaluate(id=>window.__tabsReview.store.getState().removeFromRenderQueue(id),missing.id);
    check('collision test snapshot captured',await queue('collision',1,''));const collision=await getJob('collision');const collisionFile=path.join(output,'collision.wav');await writeFile(collisionFile,'existing user output');
    check('existing destination fails closed',(await render('collision')).status==='error'&&await readFile(collisionFile,'utf8')==='existing user output');
    await page.evaluate(id=>window.__tabsReview.store.getState().removeFromRenderQueue(id),collision.id);
    check('removing a queue job preserves completed/existing outputs',await readFile(collisionFile,'utf8')==='existing user output');
    await page.evaluate(()=>window.__tabsReview.store.setState({showRenderQueue:true}));const cdp=await page.context().newCDPSession(page);
    for(const width of [480,900,1440]){await cdp.send('Emulation.setDeviceMetricsOverride',{width,height:1000,deviceScaleFactor:1,mobile:false});await page.screenshot({path:path.join(output,`queue-${width}.png`)});check(`queue fits viewport at ${width}px`,await page.getByRole('heading',{name:/Render Queue/}).evaluate(node=>node.closest('.shadow-lg').getBoundingClientRect().width<=document.documentElement.clientWidth));}
    await cdp.send('Emulation.clearDeviceMetricsOverride');
    await page.evaluate(()=>window.__tabsReview.store.setState({renderMetadata:{enabled:true,title:'Restart বাংলা 🎸',artist:'Queue Artist',album:'',genre:'Rock',year:'2026',description:'Restart snapshot',isrc:'GB-AAA-26-12345'}}));
    check('restart job captured with independent secondary encoding',await queue('restart',1,'ogg'));const restart=await getJob('restart');artifacts.restartId=restart.id;
    const prepared=await page.evaluate(id=>window.__tabsReview.bridge.durableRenderQueue('prepare',{id}),restart.id);
    check('native running checkpoint is durable before induced process interruption',prepared.job.status==='rendering');
    await unlink(path.join(output,'source-b.wav'));
  }else{
    await page.evaluate(()=>{window.__tabsReview.store.setState({showRenderQueue:true});});
    await page.waitForFunction(()=>window.__tabsReview.store.getState().renderQueue.some(job=>job.status==='interrupted'),undefined,{timeout:30000});
    const restart=await getJob('restart');check('fresh app/profile discovers interrupted work without automatic rendering',restart.status==='interrupted'&&!restart.completedFiles.length);
    check('previous completed outputs and cancelled state survive restart',(await getJob('captured-a')).status==='done'&&(await getJob('cancelled')).status==='cancelled');
    await page.getByRole('group',{name:'Render job restart',exact:true}).getByRole('button',{name:'Retry',exact:true}).click();
    await page.waitForFunction(()=>window.__tabsReview.store.getState().renderQueue.find(job=>job.options.fileName==='restart')?.status==='pending');
    check('Retry accepts copied media after original B was removed',true);
    const result=await render('restart');check('recovered snapshot renders both outputs',result.status==='done'&&result.completedFiles.length===2);artifacts.restarted=result.completedFiles.find(file=>file.endsWith('.wav'));artifacts.restartedSecondary=result.completedFiles.find(file=>file.endsWith('.ogg'));
    check('fresh empty active document remains empty after recovered work',await page.evaluate(()=>{const s=window.__tabsReview.store.getState();return s.tracks.length===0&&!s.isModified&&!s.canUndo&&s.projectPath===null&&!s.projectRestoreError;}));
  }
  const diagnostics=await page.evaluate(()=>window.__tabsReview.bridge.getAudioDebugSnapshot());check('native graph processing resumes after the transaction',diagnostics.projectTransitionSuspended===false);
  check('no uncaught frontend errors',errors.length===0);
  await writeFile(path.join(output,`${phase}.json`),JSON.stringify({checks,errors,artifacts,diagnostics,appSha256:createHash('sha256').update(await readFile(app)).digest('hex'),deadlineQualification:'pending',subjectiveQuality:'not_asserted',hardware:'not_asserted'},null,2));
  console.log(JSON.stringify({phase,pass:true,checks:checks.length}));
  if(phase==='recall')await page.evaluate(()=>window.__tabsReview.bridge.quitApplication()).catch(error=>{if(!/closed|disconnected|destroyed/i.test(String(error)))throw error;});
}catch(error){
  if(page)await page.screenshot({path:path.join(output,`${phase}-failure.png`)}).catch(()=>{});
  const state=page?await page.evaluate(()=>{const s=window.__tabsReview?.store.getState();return s&&{name:s.projectName,error:s.renderQueueError,restoreError:s.projectRestoreError,busy:s.projectTabBusy,queueBusy:s.renderQueueBusy,jobs:s.renderQueue};}).catch(()=>null):null;
  await writeFile(path.join(output,`${phase}-failure.json`),JSON.stringify({checks,errors,state,error:String(error)},null,2));throw error;
}finally{await browser.close().catch(()=>{});}
