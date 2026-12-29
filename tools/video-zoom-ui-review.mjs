// Bounded real packaged WebView preview/zoom review; synthetic video only.
import {createRequire} from 'node:module';
import {mkdir,readdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
const require=createRequire(new URL('../frontend/package.json',import.meta.url)),{chromium}=require('playwright');
const arg=n=>process.argv[process.argv.indexOf(n)+1],app=arg('--app'),output=arg('--output'),source=arg('--source'),port=arg('--port');
await mkdir(output,{recursive:true});
const bridgeFile=(await readdir(path.join(path.dirname(app),'webui/assets'))).find(n=>/^NativeBridge-.*\.js$/.test(n));
let browser,page;const checks=[],errors=[],check=(name,pass)=>{checks.push({name,pass});};
try {
 for(let i=0;i<100;i++){try{browser=await chromium.connectOverCDP(`http://127.0.0.1:${port}`);break;}catch{await new Promise(r=>setTimeout(r,200));}}
 if(!browser)throw Error('No packaged WebView');
 for(let i=0;i<100;i++){page=browser.contexts().flatMap(c=>c.pages()).find(p=>p.url().startsWith('https://juce.backend'));if(page)break;await new Promise(r=>setTimeout(r,200));}
 page.on('pageerror',e=>errors.push(e.message));
 await page.addLocatorHandler(page.getByRole('dialog',{name:'Recover an interrupted session',exact:true}),async d=>d.getByRole('button',{name:'Later',exact:true}).click());
 await page.waitForSelector('[aria-label="Main workspace"]');await page.locator('[data-qa="app-startup-loading"]').waitFor({state:'hidden'});
 await page.evaluate(async({bridgeFile,source})=>{
   const app=await import(document.querySelector('script[type="module"][src]').src),store=Object.values(app).find(v=>typeof v?.getState==='function'&&Array.isArray(v.getState()?.tracks));
   const bridge=Object.values(await import(new URL(`./assets/${bridgeFile}`,location.href).href)).find(v=>typeof v?.productionLibrary==='function');
   window.__videoQA={store,bridge,calls:[],intervalTicks:0};
   const original=bridge.productionLibrary.bind(bridge);bridge.productionLibrary=async(action,options)=>{const begin=performance.now(),entry={action,at:begin};if(action.startsWith('videoPlayback'))window.__videoQA.calls.push(entry);const r=await original(action,options);Object.assign(entry,{ms:performance.now()-begin,ready:r.ready,frame:r.frameTime,clock:r.transportTime,starts:r.decoderStarts});return r;};
   const interval=window.setInterval;window.setInterval=(fn,delay,...args)=>interval(typeof fn==='function'&&Math.abs(delay-1000/30)<.1?()=>{window.__videoQA.intervalTicks++;fn(...args);}:fn,delay,...args);
   store.setState({autoBackupEnabled:false,showGettingStarted:false,inputProfileOnboardingSeen:true});
   await store.getState().importExternalMediaAtTimeline({filePath:source,startTime:1});
   await store.getState().seekTo(10);store.setState({showVideoWindow:true});
 },{bridgeFile,source});
 await page.getByRole('img',{name:/^Linked video at/}).waitFor({timeout:30000});
 check('one video header and no audio header for a silent source',await page.locator('[data-video-header]').count()===1&&await page.locator('[data-video-audio-header]').count()===0);
 const snapshot=()=>page.evaluate(()=>({calls:window.__videoQA.calls.length,ticks:window.__videoQA.intervalTicks,time:Number(document.querySelector('[data-video-frame-time]')?.dataset.videoFrameTime)}));
 const idleBefore=await snapshot();await page.waitForTimeout(7000);const idleAfter=await snapshot();
 await page.getByRole('button',{name:'Next frame',exact:true}).click();
 await page.waitForFunction(t=>Number(document.querySelector('[data-video-frame-time]')?.dataset.videoFrameTime)>t,idleAfter.time,{timeout:15000});
 check('frame stepping resumes after seven seconds paused',true);
 const zooms=[1,5,25,100,250,500,1000],samples=[];
 for(const zoom of zooms){
   await page.evaluate(zoom=>{const s=window.__videoQA.store;s.getState().setZoom(zoom);s.setState({scrollX:Math.max(0,10*zoom-300)});},zoom);
   await page.waitForTimeout(200);
   const result=await page.evaluate(()=>{const s=window.__videoQA.store.getState(),stage=window.Konva.stages.find(v=>v.container().closest('.timeline-container')),clip=s.tracks.find(t=>t.linkedVideoOwner).clips[0],node=stage.findOne('.linked-picture-'+clip.id);return{zoom:s.pixelsPerSecond,width:stage.width(),nodeWidth:node.width(),frame:Number(document.querySelector('[data-video-frame-time]').dataset.videoFrameTime),titleX:stage.findOne('.linked-title-'+clip.id)?.x(),titleWidth:stage.findOne('.linked-title-'+clip.id)?.width(),requests:window.__videoQA.calls.length};});
   samples.push({zoom,...result});if(!output.includes('baseline'))check(`zoom ${zoom} bounds the visible clip label`,result.titleX>=0&&result.titleWidth<=result.width);check(`zoom ${zoom} keeps decoded source frame`,Math.abs(result.frame-(idleAfter.time+1/30))<.001);
   await page.screenshot({path:path.join(output,`zoom-${zoom}.png`)});
 }
 const touring=await page.evaluate(async()=>{
   const qa=window.__videoQA,s=qa.store,times=[],long=[];let observer;
   try{observer=new PerformanceObserver(list=>long.push(...list.getEntries().map(e=>e.duration)));observer.observe({entryTypes:['longtask']});}catch{}
   const began=performance.now(),calls=qa.calls.length;let previous=began;
   for(let i=0;i<180;i++){await new Promise(requestAnimationFrame);const now=performance.now();times.push(now-previous);previous=now;const zoom=[1,5,25,100,250,500,1000][Math.floor(i/9)%7];s.getState().setZoom(zoom);s.setState({scrollX:Math.max(0,(i%30)*zoom-250)});}
   observer?.disconnect();times.sort((a,b)=>a-b);return{duration:performance.now()-began,median:times[Math.floor(times.length*.5)],p95:times[Math.floor(times.length*.95)],max:times.at(-1),longTasks:long,extraRequests:qa.calls.length-calls};
 });
 check('zoom and scrolling do not request additional picture decoding',touring.extraRequests===0);
 // A steady run of real native seeks tests decoder reuse without claiming hardware latency.
 const coldSeekStart=Date.now();
 await page.evaluate(()=>window.__videoQA.store.getState().seekTo(12));
 await page.waitForFunction(()=>Math.abs(Number(document.querySelector('[data-video-frame-time]')?.dataset.videoFrameTime)-11)<.001,null,{timeout:5000});
 const coldSeekMs=Date.now()-coldSeekStart;check('large seek publishes the requested frame within five seconds',true);
 const rows=[];
 for(let i=0;i<24;i++){await page.evaluate(t=>window.__videoQA.store.getState().seekTo(t),12+i/30);await page.waitForTimeout(45);rows.push(await snapshot());}
 check('steady native progression after initial seek delivers distinct source pictures',new Set(rows.map(r=>r.time)).size>=16);
 await page.evaluate(()=>{Object.defineProperty(document,'hidden',{configurable:true,value:true});document.dispatchEvent(new Event('visibilitychange'));});await page.waitForTimeout(150);const hiddenBefore=await snapshot();await page.waitForTimeout(1200);const hiddenAfter=await snapshot();
 await page.evaluate(()=>{delete document.hidden;document.dispatchEvent(new Event('visibilitychange'));});await page.getByRole('img',{name:/^Linked video at/}).waitFor({timeout:15000});
 await page.getByRole('button',{name:'Close video reference window',exact:true}).click();await page.waitForTimeout(150);const closedBefore=await snapshot();await page.waitForTimeout(500);const closedAfter=await snapshot();check('closed viewer stops all native frame requests',closedAfter.calls===closedBefore.calls);
 check('no uncaught frontend errors',errors.length===0);
 await writeFile(path.join(output,'result.json'),JSON.stringify({checks,errors,zooms:samples,touring,coldSeekMs,progression:rows,idleTicks:idleAfter.ticks-idleBefore.ticks,hiddenCalls:hiddenAfter.calls-hiddenBefore.calls,calls:await page.evaluate(()=>window.__videoQA.calls),hardware:'not_asserted',deadlineQualification:'pending'},null,2));
 console.log(JSON.stringify({pass:checks.every(c=>c.pass),checks:checks.length,touring,idleTicks:idleAfter.ticks-idleBefore.ticks,hiddenCalls:hiddenAfter.calls-hiddenBefore.calls}));
 await page.evaluate(()=>window.__videoQA.bridge.quitApplication()).catch(()=>{});if(checks.some(c=>!c.pass)&&!output.includes('baseline'))throw Error('One or more video checks failed');
}catch(e){if(page)await page.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});await writeFile(path.join(output,'failure.json'),JSON.stringify({checks,errors,error:String(e)},null,2));throw e;}finally{if(browser)await browser.close().catch(()=>{});}
