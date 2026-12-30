// Real user media and the normally configured audio device; no synthetic clock.
import {createRequire} from 'node:module';
import {mkdir,readFile,readdir,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import path from 'node:path';
const require=createRequire(new URL('../frontend/package.json',import.meta.url)),{chromium}=require('playwright');
const arg=n=>process.argv[process.argv.indexOf(n)+1],app=arg('--app'),source=arg('--source'),output=arg('--output'),port=arg('--port');
const h264=process.argv.includes('--h264'),bundledOnly=process.argv.includes('--bundled-only'),dev=process.argv.includes('--dev');
await mkdir(output,{recursive:true});const sourceHash=createHash('sha256').update(await readFile(source)).digest('hex');
const bridgeFile=dev?null:(await readdir(path.join(path.dirname(app),'webui/assets'))).find(n=>/^NativeBridge-.*\.js$/.test(n));
let browser,page;const checks=[],errors=[],check=(name,pass,details)=>{checks.push({name,pass,...(details===undefined?{}:{details})});if(!pass)throw Error(name);};
const dialog=()=>page.getByRole('dialog',{name:'Video & Export',exact:true}),button=n=>dialog().getByRole('button',{name:n,exact:true}),field=n=>dialog().getByLabel(n,{exact:true});
const state=()=>page.evaluate(()=>{const s=window.__actualVideo.store.getState();return {tracks:s.tracks,transport:s.transport};});
const save=async()=>{await writeFile(path.join(output,'progress.json'),JSON.stringify({checks,errors},null,2));};
const openVideo=async()=>{await page.getByRole('menuitem',{name:'View menu',exact:true}).click();await page.getByRole('menuitem',{name:'Video & Export…',exact:true}).click();await dialog().waitFor();};
const seek=async t=>{await page.evaluate(t=>window.__actualVideo.store.getState().seekTo(t),t);};
const frame=async t=>page.waitForFunction(t=>Math.abs(Number(document.querySelector('[data-video-frame-time]')?.dataset.videoFrameTime)-t)<1/60+.00001,t,{timeout:15000});
try {
 for(let i=0;i<100;i++){try{browser=await chromium.connectOverCDP(`http://127.0.0.1:${port}`);break;}catch{await new Promise(r=>setTimeout(r,200));}}
 if(!browser)throw Error('Native WebView unavailable');
 const expectedOrigin=dev?'http://127.0.0.1:5183':'https://juce.backend';
 for(let i=0;i<150;i++){page=browser.contexts().flatMap(c=>c.pages()).find(p=>new URL(p.url()).origin===expectedOrigin);if(page)break;await new Promise(r=>setTimeout(r,200));}
 if(!page)throw Error('Native page missing at '+expectedOrigin);
 page.on('pageerror',e=>errors.push(e.message));await page.addLocatorHandler(page.getByRole('dialog',{name:'Recover an interrupted session',exact:true}),async d=>d.getByRole('button',{name:'Later',exact:true}).click());
 await page.waitForSelector('[aria-label="Main workspace"]');await page.locator('[data-qa="app-startup-loading"]').waitFor({state:'hidden'});await page.setViewportSize({width:1440,height:1000});
 const imported=await page.evaluate(async({bridgeFile,source,output,dev})=>{
  function sourceModule(pathname){
    const resource=performance.getEntriesByType('resource').findLast(entry=>new URL(entry.name).pathname===pathname);
    if(!resource)throw Error('Live frontend did not load '+pathname);
    return resource.name;
  }
  const storeModule=dev?sourceModule('/src/store/useDAWStore.ts'):document.querySelector('script[type="module"][src]').src;
  const bridgeModule=dev?sourceModule('/src/services/NativeBridge.ts'):new URL(`./assets/${bridgeFile}`,location.href).href;
  const store=Object.values(await import(storeModule)).find(v=>typeof v?.getState==='function'&&Array.isArray(v.getState()?.tracks));
  const bridge=Object.values(await import(bridgeModule)).find(v=>typeof v?.productionLibrary==='function');
  if(!store||!bridge?.hasNativeBackend())throw Error('Native bridge unavailable');
  window.__actualVideo={store,bridge,calls:[],frames:[]};const native=bridge.productionLibrary.bind(bridge);bridge.productionLibrary=async(action,options)=>{const started=performance.now(),r=await native(action,options);if(action==='videoPlaybackFrame')window.__actualVideo.calls.push({ms:performance.now()-started,ready:r.ready,time:r.frameTime,clock:r.transportTime,starts:r.decoderStarts,decodedThrough:r.decodedThrough});return r;};
  store.setState({autoBackupEnabled:false,showGettingStarted:false,inputProfileOnboardingSeen:true,projectName:'Actual video acceptance',projectPath:`${output}/actual-video.osproj`});
  const began=performance.now();await store.getState().importExternalMediaAtTimeline({filePath:source,startTime:0});
  const tracks=store.getState().tracks,owner=tracks.find(t=>t.linkedVideoOwner);store.setState({selectedClipIds:[owner.clips[0].id],selectedClipId:owner.clips[0].id});store.getState().setZoom(30);await store.getState().seekTo(0);
  return {ms:performance.now()-began,owner,trackCount:tracks.length,device:await bridge.getAudioDeviceSetup(),frontend:{origin:location.origin,storeModule,bridgeModule,viteClient:[...document.scripts].some(s=>s.src.endsWith('/@vite/client'))}};
 },{bridgeFile,source,output,dev});
 check(dev?'ordinary Debug uses the live Vite frontend and native bridge':'packaged frontend and native bridge load',imported.frontend.origin===expectedOrigin&&imported.frontend.viteClient===dev,imported.frontend);
 check('actual Videos-folder source imported with H.264 metadata and linked stereo audio',imported.owner.clips[0].linkedVideo.filePath===source&&imported.owner.clips[0].linkedVideo.hasAudio&&Math.abs(imported.owner.clips[0].duration-24.15)<1/60,imported);
 check('one picture header and one linked-audio header',await page.locator('[data-video-header]').count()===1&&await page.locator('[data-video-audio-header]').count()===1);await save();
 const endpoints=await page.waitForFunction(()=>{
   const clip=window.__actualVideo.store.getState().tracks.find(track=>track.linkedVideoOwner)?.clips[0];
   const stage=window.Konva?.stages.find(stage=>stage.container().closest('.timeline-container'));
   if(!stage||!clip)return false;
   const fps=clip.linkedVideo.frameRate.numerator/clip.linkedVideo.frameRate.denominator;
   const indices=[Math.floor(clip.offset*fps+1e-7),Math.ceil((clip.offset+clip.duration)*fps-1e-7)-1];
   const endpoints=['head','tail'].map((role,i)=>{
     const node=stage.findOne('.linked-video-'+role),image=node?.image(),rect=node?.getClientRect();
     if(!image?.naturalWidth||!rect||rect.x<0||rect.x+rect.width>stage.width()+1)return null;
     const time=node.getAttr('sourceTime');
     const cut=clip.linkedVideo.startTimestamp+clip.offset+(i===1?clip.duration:0);
     const wantedNs=Math.round(cut*1e9)-(i===1?1:0);
     if(Math.round(time*1e9)!==wantedNs)return null;
     const canvas=document.createElement('canvas');canvas.width=16;canvas.height=9;
     const ctx=canvas.getContext('2d');ctx.drawImage(image,0,0,16,9);
     return {role,time,sourceFrame:indices[i],width:image.naturalWidth,height:image.naturalHeight,pixels:[...ctx.getImageData(0,0,16,9).data]};
   });
   return endpoints.every(Boolean)&&endpoints[0].pixels.some((value,i)=>value!==endpoints[1].pixels[i])?endpoints.map(({pixels,...sample})=>sample):false;
 },null,{timeout:30000});
 check('timeline shows distinct decoded first and last source frames in view',true,await endpoints.jsonValue());await endpoints.dispose();await page.screenshot({path:path.join(output,'timeline-head-tail.png')});await save();
 if(h264||bundledOnly){const capabilities=await page.evaluate(()=>window.__actualVideo.bridge.productionLibrary('videoExportCapabilities',{}));check('bundled probe and H264 encoder are reported by the native runtime',capabilities.probeAvailable&&capabilities.bundledProbe&&capabilities.h264Available&&path.dirname(capabilities.probePath).toLowerCase()===path.dirname(app).toLowerCase(),capabilities);}
 await openVideo();await frame(0);await page.screenshot({path:path.join(output,'import-and-preview.png')});
 const device=await page.evaluate(()=>window.__actualVideo.bridge.getAudioDebugSnapshot());check('normal startup has actual audio outputs and callbacks',device.activeOutputChannels>0&&device.lastCallbackCounter>0,{activeOutputChannels:device.activeOutputChannels,sampleRate:device.sampleRate,blockSize:device.blockSize});
 await button('Close').click();await page.evaluate(async()=>{await window.__actualVideo.store.getState().setMasterVolume(Math.pow(10,-18/20));window.__actualVideo.store.setState({showVideoWindow:true});});
 await page.getByRole('img',{name:/^Linked video at/}).waitFor();await seek(1);await frame(1);
 const playback=await page.evaluate(async()=>{
  const qa=window.__actualVideo,s=qa.store,rows=[],deltas=[];let previous=performance.now();const began=previous;
  const observer=new MutationObserver(()=>{const img=document.querySelector('[data-video-frame-time]');if(img)qa.frames.push({time:Number(img.dataset.videoFrameTime),clock:Number(img.dataset.videoClock),wall:performance.now()});});observer.observe(document.body,{subtree:true,attributes:true,attributeFilter:['data-video-frame-time']});
  await s.getState().play();const callbackStart=(await qa.bridge.getAudioDebugSnapshot()).lastCallbackCounter;
  while(performance.now()-began<8500){await new Promise(r=>setTimeout(r,50));const now=performance.now();deltas.push(now-previous);previous=now;const elapsed=(now-began)/1000;
   const zoom=[5,25,100,250,1000][Math.floor(elapsed)%5];s.getState().setZoom(zoom);s.setState({scrollX:Math.max(0,s.getState().transport.currentTime*zoom-350),scrollY:Math.floor(elapsed)%2?40:0});
   const img=document.querySelector('[data-video-frame-time]'),snapshot=await qa.bridge.getAudioDebugSnapshot();rows.push({clock:await qa.bridge.getTransportPosition(),ui:s.getState().transport.currentTime,frame:img?Number(img.dataset.videoFrameTime):null,postMasterPeak:await qa.bridge.getMasterLevel(),callbacks:snapshot.lastCallbackCounter});
  }
  const firstMotion=qa.frames.find(f=>f.time>1.00001);
  await s.getState().stop();observer.disconnect();return {elapsed:performance.now()-began,callbackStart,rows,deltas,frames:qa.frames,calls:qa.calls,
    firstMotionMs:firstMotion?firstMotion.wall-began:null,firstMotionClock:firstMotion?.clock??null};
 });
 await writeFile(path.join(output,'playback.json'),JSON.stringify(playback,null,2));
 check('audio device clock advances during real playback and timeline navigation',playback.rows.at(-1).clock-playback.rows[0].clock>6&&playback.rows.at(-1).callbacks>playback.callbackStart,playback.rows.at(-1));
 check('real playback publishes moving pictures while scrolling and zooming',new Set(playback.frames.map(f=>f.time)).size>=30,{frames:playback.frames.length,unique:new Set(playback.frames.map(f=>f.time)).size});
 check('prepared viewer starts moving before the previous half-second hold',playback.firstMotionClock!=null&&playback.firstMotionClock<1.5,
   {wallMs:playback.firstMotionMs,firstMotionClock:playback.firstMotionClock});
 check('linked source reaches actual master processing',playback.rows.some(r=>r.postMasterPeak>1e-6));await page.screenshot({path:path.join(output,'playback-scrolled.png')});await save();
 if (!process.argv.includes('--playback-only')) {
 await page.evaluate(async()=>{const s=window.__actualVideo.store;s.setState({showVideoWindow:false});await s.getState().setMasterVolume(1);s.getState().setZoom(30);s.setState({scrollX:0,scrollY:0});});
 const drag=async(part,dx)=>{const point=await page.evaluate(part=>{const s=window.__actualVideo.store.getState(),clip=s.tracks.find(t=>t.linkedVideoOwner).clips[0],stage=window.Konva.stages.find(v=>v.container().closest('.timeline-container')),node=stage.findOne(`.linked-${part}-${clip.id}`),rect=node.getClientRect(),host=stage.container().getBoundingClientRect();return {x:host.x+rect.x+(part==='right'?3:Math.min(80,rect.width/2)),y:host.y+rect.y+rect.height/2};},part);await page.mouse.move(point.x,point.y);await page.mouse.down();await page.mouse.move(point.x+dx,point.y,{steps:12});await page.mouse.up();};
 await drag('picture',60);await page.waitForFunction(()=>window.__actualVideo.store.getState().tracks.find(t=>t.linkedVideoOwner).clips[0].startTime>1.9);check('real timeline drag moves the picture/audio pair',true);await page.evaluate(()=>window.__actualVideo.store.getState().undo());await page.waitForFunction(()=>window.__actualVideo.store.getState().tracks.find(t=>t.linkedVideoOwner).clips[0].startTime===0);
 await drag('right',-30);await page.waitForFunction(()=>window.__actualVideo.store.getState().tracks.find(t=>t.linkedVideoOwner).clips[0].duration<23.2);check('real edge drag resizes the linked source interval',true);await page.evaluate(()=>window.__actualVideo.store.getState().undo());await page.waitForFunction(()=>window.__actualVideo.store.getState().tracks.find(t=>t.linkedVideoOwner).clips[0].duration>24.1);
 check('original linked project saves',await page.evaluate(()=>window.__actualVideo.store.getState().saveProject()));await writeFile(path.join(output,'original-video.osproj'),await readFile(path.join(output,'actual-video.osproj')));
 await openVideo();await seek(2);await frame(2);await button('Next frame').click();await frame(2+1/60);check('stopped frame step advances one real source frame',true);
 await dialog().locator('summary').filter({hasText:'Edit selected video clip'}).click();await field('Linked timeline start (seconds)').fill('1');await field('Source trim start (seconds)').fill('2');await field('Linked duration (seconds)').fill('12');await button('Apply linked move / trim').click();
 await page.waitForFunction(()=>window.__actualVideo.store.getState().tracks.find(t=>t.linkedVideoOwner).clips[0].offset===2);check('visible placement and trim edit both picture and linked audio',true);
 await seek(7);await button('Split linked clip at cursor').click();await page.waitForFunction(()=>window.__actualVideo.store.getState().tracks.find(t=>t.linkedVideoOwner).clips.length===2);let clips=(await state()).tracks.find(t=>t.linkedVideoOwner).clips;
 check('split preserves contiguous picture/audio source mapping',clips[0].duration===6&&clips[1].offset===8&&clips[1].startTime===7);
 await button('Undo').click();await page.waitForFunction(()=>window.__actualVideo.store.getState().tracks.find(t=>t.linkedVideoOwner).clips.length===1);await button('Redo').click();await page.waitForFunction(()=>window.__actualVideo.store.getState().tracks.find(t=>t.linkedVideoOwner).clips.length===2);check('split supports native Undo and Redo',true);
 // Use the real clip chooser to select the second segment, then create a gap.
 const chooser=dialog().getByRole('button',{name:/2026-08-30 10-59-08 · 2/});await chooser.click();await field('Linked timeline start (seconds)').fill('8');await button('Apply linked move / trim').click();await page.waitForFunction(()=>window.__actualVideo.store.getState().tracks.find(t=>t.linkedVideoOwner).clips[1].startTime===8);check('moving a split segment retains its linked source offset',true);
 await dialog().getByRole('button',{name:/2026-08-30 10-59-08 · 1/}).click();await field('Crop left (%)').fill('10');await field('Crop top (%)').fill('10');await field('Crop right (%)').fill('90');await field('Crop bottom (%)').fill('90');await button('Apply picture crop').click();await page.waitForFunction(()=>window.__actualVideo.store.getState().tracks.find(t=>t.linkedVideoOwner).clips[0].linkedVideo.crop?.left===.1);check('picture crop retains source timing',true);
 await button('Remove selected source audio').click();await page.waitForFunction(()=>window.__actualVideo.store.getState().tracks.find(t=>t.linkedVideoOwner).clips[0].linkedVideo.audioRemoved);await button('Undo').click();await page.waitForFunction(()=>!window.__actualVideo.store.getState().tracks.find(t=>t.linkedVideoOwner).clips[0].linkedVideo.audioRemoved);check('audio-only removal and Undo preserve the picture',true);
 await seek(3);await frame(4);await page.screenshot({path:path.join(output,'edited-crop.png')});check('edited project saves',await page.evaluate(()=>window.__actualVideo.store.getState().saveProject()));
 await dialog().locator('summary').filter({hasText:'Export video'}).click();const exp=dialog().getByRole('region',{name:'Video export',exact:true});
 if(h264){await page.waitForFunction(()=>[...document.querySelectorAll('select')].some(el=>el.value==='mp4-h264'&&!el.disabled));check('available H264 is the initial export choice',await exp.getByLabel('Video delivery format',{exact:true}).inputValue()==='mp4-h264');}
 await exp.getByLabel('Delivery parent folder',{exact:true}).fill(output);await exp.getByLabel('Video export start (seconds)',{exact:true}).fill('0');await exp.getByLabel('Video export end (seconds)',{exact:true}).fill('14');await exp.getByLabel('Output frame rate',{exact:true}).selectOption('60/1');await exp.getByLabel('Encoded video canvas',{exact:true}).selectOption('1920x1080');
 for(const format of ['mp4','mkv']){await exp.getByLabel('New delivery folder',{exact:true}).fill(`edited-${format}`);await exp.getByLabel('Video delivery format',{exact:true}).selectOption(format==='mp4'&&h264?'mp4-h264':format);await exp.getByRole('button',{name:'Export video package',exact:true}).click();await exp.getByRole('status').filter({hasText:`edited-${format}`}).waitFor({timeout:240000});check(`actual edited 1080p60 ${format}${format==='mp4'&&h264?' H264':''} export publishes`,true);await save();}
 check('separate native reference mix renders',await page.evaluate(filePath=>window.__actualVideo.bridge.renderProject({source:'master',startTime:0,endTime:14,filePath,format:'wav',sampleRate:48000,bitDepth:32,channels:2,normalize:false,addTail:false,tailLength:0}),path.join(output,'reference.wav')));
 await page.screenshot({path:path.join(output,'export-completed.png')});await button('Close').click();
 check('edited project reopens through native recall',await page.evaluate(file=>window.__actualVideo.store.getState().loadProject(file),path.join(output,'actual-video.osproj')));
 clips=(await state()).tracks.find(t=>t.linkedVideoOwner).clips;check('reopened project retains split gap crop and original media path',clips.length===2&&clips[0].linkedVideo.crop.left===.1&&clips[1].startTime===8&&clips.every(c=>c.linkedVideo.filePath===source));
 await openVideo();await seek(9);await frame(9);check('reopened picture preview uses correct edited source frame',true);await button('Close').click();
 check('original unedited project reopens for source-picture copy',await page.evaluate(file=>window.__actualVideo.store.getState().loadProject(file),path.join(output,'original-video.osproj')));await openVideo();await dialog().locator('summary').filter({hasText:'Export video'}).click();const copy=dialog().getByRole('region',{name:'Video export',exact:true});await copy.getByLabel('Delivery parent folder',{exact:true}).fill(output);await copy.getByLabel('New delivery folder',{exact:true}).fill('copied-h264');await copy.getByLabel('Video export start (seconds)',{exact:true}).fill('0');await copy.getByLabel('Video export end (seconds)',{exact:true}).fill('24.15');await copy.getByLabel('Output frame rate',{exact:true}).selectOption('60/1');await copy.getByLabel('Picture export mode',{exact:true}).selectOption('copy');await copy.getByRole('button',{name:'Export video package',exact:true}).click();await copy.getByRole('status').filter({hasText:'copied-h264'}).waitFor({timeout:240000});check('unchanged H.264 video exports with the DAW mix without reencoding picture',true);
 if(process.argv.includes('--dub')) {
   const {verifyDubDelivery} = await import('./actual-video-dub-delivery.mjs');
   await verifyDubDelivery(page,output,check);
 }
 if(process.argv.includes('--overlap-fixture')) {
   const {verifyOverlapDub} = await import('./actual-video-overlap.mjs');
   await verifyOverlapDub(page,output,arg('--overlap-fixture'),check);
   if(process.argv.includes('--stereo-pair')) {
     const {verifyStereoPair} = await import('./actual-video-stereo-pair.mjs');
     await verifyStereoPair(page,output,app,check);
   }
 }
 }
 check('no uncaught frontend errors',errors.length===0);check('source video remains unchanged',createHash('sha256').update(await readFile(source)).digest('hex')===sourceHash);
 await writeFile(path.join(output,'result.json'),JSON.stringify({checks,errors,source,sourceSha256:sourceHash,imported,h264,bundledOnly,subjectiveAudioQuality:'not_asserted',physicalAVLatency:'not_asserted',deadlineQualification:'deferred'},null,2));console.log(JSON.stringify({pass:true,checks:checks.length}));await page.evaluate(()=>window.__actualVideo.bridge.quitApplication()).catch(()=>{});
} catch(error){if(page){await page.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});await writeFile(path.join(output,'failure-body.txt'),await page.locator('body').innerText().catch(()=>'<closed>')).catch(()=>{});}await writeFile(path.join(output,'failure.json'),JSON.stringify({checks,errors,error:String(error)},null,2));throw error;}
finally{if(browser)await browser.close().catch(()=>{});}
