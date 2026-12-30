// Exercise actual thumbnail readers and the visible viewer on the 30 fps single-tick fixtures.
// Pixel ID verification is independent (verify-video-clock-ui.py).
import {createHash} from 'node:crypto';
import {mkdir, readFile, readdir, writeFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import path from 'node:path';

const {chromium}=createRequire(new URL('../frontend/package.json',import.meta.url))('playwright');
const arg=name=>process.argv[process.argv.indexOf(name)+1];
const app=arg('--app'), output=arg('--output'), input=path.dirname(arg('--source'));
const bridgeAsset=(await readdir(path.join(path.dirname(app),'webui/assets'))).find(n=>/^NativeBridge-.*\.js$/.test(n));
const rows=[], files={}, sources={}, errors=[];
const times=[1/30,2/30-0.0002,2/30,.0708,.071,.1,.1708,.171];
const pause=ms=>new Promise(r=>setTimeout(r,ms));
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const evidence=()=>writeFile(path.join(output,'samples.json'),JSON.stringify({appSha256,errors,sources,rows},null,2));
const appSha256=digest(await readFile(app));
await mkdir(path.join(output,'frames'),{recursive:true});
const retain=async(kind,role,sample)=>{
  const {image,...rest}=sample, bytes=Buffer.from(image.split(',')[1],'base64'), hash=digest(bytes);
  if(!files[hash]){files[hash]=true;await writeFile(path.join(output,'frames',hash+'.jpg'),bytes);}
  rows.push({kind,role,...rest,hash});
};
let browser,page;
try{
  for(let i=0;i<100&&!browser;i++){try{browser=await chromium.connectOverCDP('http://127.0.0.1:'+arg('--port'));}catch{await pause(200);}}
  if(!browser)throw Error('Native WebView unavailable.');
  for(let i=0;i<125&&!page;i++){page=browser.contexts().flatMap(c=>c.pages()).find(p=>p.url().startsWith('https://juce.backend'));if(!page)await pause(200);}
  if(!page)throw Error('Native document unavailable.');
  page.on('pageerror',e=>errors.push(e.message));
  await page.addLocatorHandler(page.getByRole('dialog',{name:'Recover an interrupted session',exact:true}),async d=>d.getByRole('button',{name:'Later',exact:true}).click());
  await page.waitForSelector('[aria-label="Main workspace"]');
  await page.locator('[data-qa="app-startup-loading"]').waitFor({state:'hidden'});
  await page.evaluate(async({bridgeAsset,output})=>{
    const app=await import(document.querySelector('script[type="module"][src]').src);
    const store=Object.values(app).find(m=>typeof m?.getState==='function'&&Array.isArray(m.getState()?.tracks));
    const bridge=Object.values(await import(new URL('./assets/'+bridgeAsset,location.href).href)).find(m=>typeof m?.productionLibrary==='function');
    if(!store||!bridge?.hasNativeBackend())throw Error('Native document unavailable.');
    const native=bridge.productionLibrary.bind(bridge);
    window.clockQA={store,bridge,reads:0};
    bridge.productionLibrary=(action,options)=>{if(action==='videoPlaybackFrame')window.clockQA.reads++;return native(action,options);};
    store.setState({autoBackupEnabled:false,showGettingStarted:false,inputProfileOnboardingSeen:true,projectName:'Video clock QA',projectPath:output+'/source-clock.osproj'});
  },{bridgeAsset,output});
  for(const [i,kind] of ['cfr','vfr'].entries()){
    const source=path.join(input,kind+'.mkv'), start=3*i;
    const meta=await page.evaluate(async({source,start})=>{
      const {store}=window.clockQA;await store.getState().importExternalMediaAtTimeline({filePath:source,startTime:start});
      return store.getState().tracks.flatMap(t=>t.clips).find(c=>c.linkedVideo?.filePath===source)?.linkedVideo;
    },{source,start});
    if(!meta||meta.frameRate.numerator/meta.frameRate.denominator!==30)throw Error('Expected 30 fps linked import '+kind);
    sources[kind]={source,sha256:digest(await readFile(source)),start,rate:meta.frameRate,duration:meta.duration};
    const thumbnails=await page.evaluate(async({meta,times})=>{
      const {bridge}=window.clockQA;
      const base={filePath:meta.filePath,stream:meta.videoStream,sourceBytes:meta.sourceBytes,sourceModified:meta.sourceModified};
      const batch=await bridge.productionLibrary('videoThumbnailBatch',{...base,requestId:crypto.randomUUID(),times});
      if(!batch.success||batch.frames.length!==times.length)throw Error('Batched thumbnail: '+batch.error);
      const singles=[];
      for(const time of times){
        const single=await bridge.productionLibrary('videoFrame',{...base,time,thumbnail:true,absoluteTimestamp:true});
        if(!single.success)throw Error('Single thumbnail: '+single.error);
        singles.push({time,image:single.image});
      }
      return {singles,batch:batch.frames};
    },{meta,times});
    for(const r of thumbnails.singles)await retain(kind,'single',{time:r.time,image:r.image});
    for(const r of thumbnails.batch)await retain(kind,'batch',{time:r.time,image:r.image});
    await evidence();
  }
  await page.getByRole('menuitem',{name:'View menu',exact:true}).click();
  await page.getByRole('menuitem',{name:'Video & Export…',exact:true}).click();
  await page.getByRole('region',{name:'Synchronized video preview'}).waitFor();
  const seek=t=>page.evaluate(async at=>window.clockQA.store.getState().seekTo(at),t);
  for(const [kind,{start}] of Object.entries(sources)){
    for(const time of [...times,sources[kind].duration-.0005]){
      // Come from a different frame each time so a stopped deduplication cannot
      // confuse a new seek with an old DOM image.
      await seek(start+.6);
      await page.waitForFunction(t=>Math.abs(Number(document.querySelector('[data-video-clock]')?.dataset.videoClock)-t)<.00003,start+.6,{timeout:12000});
      await seek(start+time);
      await page.waitForFunction(t=>Math.abs(Number(document.querySelector('[data-video-clock]')?.dataset.videoClock)-t)<.00003,start+time,{timeout:12000});
      const stopped=await page.locator('[data-video-clock]').evaluate(img=>({clock:+img.dataset.videoClock,grid:+img.dataset.videoFrameTime,image:img.src}));
      await retain(kind,'stopped',{...stopped,time});
    }
    for(const time of [.0708,.071,.0708]){
      await seek(start+time);
      await page.waitForFunction(t=>Math.abs(Number(document.querySelector('[data-video-clock]')?.dataset.videoClock)-t)<.00003,start+time,{timeout:12000});
      const stopped=await page.locator('[data-video-clock]').evaluate(img=>({clock:+img.dataset.videoClock,grid:+img.dataset.videoFrameTime,image:img.src}));
      await retain(kind,'neighbor-stop',{...stopped,time});
    }
    const settledCount=await page.evaluate(()=>window.clockQA.reads);
    await pause(220);
    if(await page.evaluate(()=>window.clockQA.reads)!==settledCount)throw Error('The settled viewer continued polling.');
    await seek(start);
    await page.waitForFunction(t=>Math.abs(Number(document.querySelector('[data-video-clock]')?.dataset.videoClock)-t)<.00003,start,{timeout:12000});
    const moving=await page.evaluate(async start=>{
      const {store,bridge}=window.clockQA;
      const before=await bridge.getAudioDebugSnapshot(), frames=new Map(), deadline=performance.now()+6500;
      await store.getState().play();
      while(performance.now()<deadline){
        await new Promise(requestAnimationFrame);
        const image=document.querySelector('[data-video-clock]');
        if(image){const clock=+image.dataset.videoClock,time=+image.dataset.videoFrameTime;
          if(clock>start&&clock<start+1.7&&!frames.has(time))frames.set(time,{clock,grid:time,image:image.src});
          if(clock>start+1.3)break;}
      }
      await store.getState().stop();
      const after=await bridge.getAudioDebugSnapshot();
      return {frames:[...frames.values()],callbacks:after.lastCallbackCounter-before.lastCallbackCounter,sampleRate:after.sampleRate};
    },start);
    if(moving.frames.length<8||moving.callbacks<1)throw Error('Native transport failed to show enough moving frames.');
    sources[kind].callbacks=moving.callbacks;sources[kind].sampleRate=moving.sampleRate;
    for(const r of moving.frames)await retain(kind,'moving',r);
    await evidence();
  }
  await page.getByRole('dialog',{name:'Video & Export',exact:true}).getByRole('button',{name:'Close',exact:true}).click();
  await page.evaluate(async start=>{
    const {store}=window.clockQA;
    const track=store.getState().tracks.find(t=>t.linkedVideoOwner&&Math.abs(t.clips[0].startTime-start)<1e-6);
    store.getState().splitClipAtPosition(track.clips[0].id,start+.071);
    store.getState().setZoom(1000);store.setState({scrollX:start*1000-100});
  },sources.vfr.start);
  const handle=await page.waitForFunction(start=>{
    const track=window.clockQA.store.getState().tracks.find(t=>t.linkedVideoOwner&&Math.abs(t.clips[0].startTime-start)<1e-6);
    const stage=window.Konva.stages.find(s=>s.container().closest('.timeline-container'));
    if(track.clips.length!==2||!stage)return false;
    const frames=[['tail',track.clips[0]],['head',track.clips[1]]].map(([role,c])=>{
      const node=stage.findOne('.linked-clip-'+c.id)?.findOne('.linked-video-'+role);
      return node?.image()?.complete?{role,time:node.getAttr('sourceTime'),image:node.image().src}:null;
    });
    return frames.every(Boolean)?frames:false;
  },sources.vfr.start,{timeout:25000});
  for(const {role,...r} of await handle.jsonValue())await retain('vfr','split-'+role,r);
  await handle.dispose();await evidence();
  if(errors.length)throw Error('Uncaught packaged UI error.');
  await page.evaluate(()=>window.clockQA.bridge.quitApplication()).catch(()=>{});
}catch(error){errors.push(String(error));await evidence();throw error;}
finally{await browser?.close().catch(()=>{});}
