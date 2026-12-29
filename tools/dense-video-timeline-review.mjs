// A single real, hardware-free tour of the 24.15 s / 60 fps acceptance source.
import {createRequire} from 'node:module';
import {copyFile, mkdir, readFile, readdir, writeFile} from 'node:fs/promises';
import {constants} from 'node:fs';
import {createHash} from 'node:crypto';
import path from 'node:path';

const {chromium}=createRequire(new URL('../frontend/package.json',import.meta.url))('playwright');
const arg=key=>process.argv[process.argv.indexOf(key)+1];
const output=arg('--output'),app=arg('--app'),recall=process.argv.includes('--recall');
const shortRecall=recall&&!process.argv.includes('--full-recall');
const formatsOnly=process.argv.includes('--formats-only');
const source=recall||formatsOnly?arg('--source'):path.join(output,'source.mp4');
if(!recall&&!formatsOnly)await copyFile(arg('--source'),source,constants.COPYFILE_EXCL);
const mediaHash=createHash('sha256').update(await readFile(source)).digest('hex');
const bridgeFile=(await readdir(path.join(path.dirname(app),'webui/assets'))).find(n=>/^NativeBridge-.*\.js$/.test(n));
const project=recall?arg('--recall'):path.join(output,'dense-picture.osproj'),savedImages=path.join(output,'visible-endpoints');
await mkdir(savedImages);
let browser,page;
const checks=[],errors=[],stops=[],seeks=[];
const check=(name,pass)=>{checks.push({name,pass});if(!pass)throw Error(name);};
const visible=new Map();
async function view(zoom,center) {
  await page.evaluate(({zoom,center})=>{
    const q=window.denseQA;
    q.store.getState().setZoom(zoom);
    q.store.setState({scrollX:Math.max(0,center*zoom-q.stage().width()/2)});
  },{zoom,center});
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
}
async function capture(zoom,center) {
  await view(zoom,center);
  const start=Date.now();
  const handle=await page.waitForFunction(()=>{
    const q=window.denseQA,stage=q.stage(),s=q.store.getState(),owner=s.tracks.find(t=>t.linkedVideoOwner);
    const rows=[];
    for(const [index,c] of owner.clips.entries()){
      const left=c.startTime*s.pixelsPerSecond-s.scrollX,width=c.duration*s.pixelsPerSecond;
      if(left<0||left+width>stage.width())continue;
      const group=stage.findOne('.linked-clip-'+c.id);
      if(!group)return false;
      const expected=width<18?[]:width<40?['head']:['head','tail'];
      const nodes=group.find('.linked-video-thumbnail');
      if(nodes.length!==expected.length)return false;
      for(const role of expected){
        const node=group.findOne('.linked-video-'+role);
        if(!node?.image()?.complete)return false;
        const sourceStart=c.linkedVideo.startTimestamp;
        const cut=sourceStart+c.offset+(role==='tail'?c.duration:0);
        rows.push({index,role,cut,sourceStart,time:node.getAttr('sourceTime'),jpeg:node.image().src.split(',')[1]});
      }
    }
    return {rows,scroll:s.scrollX,visibleCount:owner.clips.filter(c=>c.startTime*s.pixelsPerSecond-s.scrollX>=0&&(c.startTime+c.duration)*s.pixelsPerSecond-s.scrollX<=stage.width()).length};
  },null,{timeout:60000});
  const data=await handle.jsonValue();await handle.dispose();
  check('visible group and inclusive head / exclusive tail at '+zoom+' px/s near '+center+' s',data.visibleCount>0&&data.rows.every(row=>{
    const cutNs=Math.round(row.cut*1e9);
    const expected=Math.max(Math.round(row.sourceStart*1e9),cutNs-(row.role==='tail'?1:0));
    return Math.round(row.time*1e9)===expected;
  }));
  for(const row of data.rows){
    const jpeg=Buffer.from(row.jpeg,'base64');
    const digest=createHash('sha256').update(jpeg).digest('hex');
    const slot=row.index+'-'+row.role;
    if(visible.has(slot)&&visible.get(slot)!==digest)throw Error('The same segment endpoint changed between settled views.');
    if(!visible.has(slot))await writeFile(path.join(savedImages,slot+'.jpg'),jpeg);
    visible.set(slot,digest);
    row.digest=digest;delete row.jpeg;
  }
  stops.push({zoom,center,settleMs:Date.now()-start,...data});
}
try {
  for(let i=0;i<100&&!browser;i++){try{browser=await chromium.connectOverCDP('http://127.0.0.1:'+arg('--port'));}catch{await new Promise(r=>setTimeout(r,200));}}
  if(!browser)throw Error('Packaged WebView unavailable.');
  for(let i=0;i<100&&!page;i++){page=browser.contexts().flatMap(c=>c.pages()).find(p=>p.url().startsWith('https://juce.backend'));if(!page)await new Promise(r=>setTimeout(r,200));}
  if(!page)throw Error('Packaged document unavailable.');
  page.on('pageerror',e=>errors.push(e.message));
  await page.addLocatorHandler(page.getByRole('dialog',{name:'Recover an interrupted session',exact:true}),async d=>d.getByRole('button',{name:'Later',exact:true}).click());
  await page.waitForSelector('[aria-label="Main workspace"]');await page.locator('[data-qa="app-startup-loading"]').waitFor({state:'hidden'});
  await page.setViewportSize({width:1440,height:960});
  if(formatsOnly){
    await page.evaluate(async asset=>{
      const bridge=Object.values(await import(new URL('./assets/'+asset,location.href).href)).find(v=>typeof v?.productionLibrary==='function');
      if(!bridge?.isNative)throw Error('Missing native bridge.');window.denseQA={bridge};
    },bridgeFile);
  }else{
  await page.evaluate(async({bridgeFile,source,project,recall})=>{
    const app=await import(document.querySelector('script[type="module"][src]').src);
    const store=Object.values(app).find(v=>typeof v?.getState==='function'&&Array.isArray(v.getState()?.tracks));
    const bridge=Object.values(await import(new URL('./assets/'+bridgeFile,location.href).href)).find(v=>typeof v?.productionLibrary==='function');
    if(!store||!bridge?.isNative)throw Error('Missing actual package bridge.');
    const q=window.denseQA={store,bridge,active:0,peak:0,generation:0,calls:[],cancels:[],stage:()=>window.Konva.stages.find(s=>s.container().closest('.timeline-container'))};
    const read=bridge.productionLibrary.bind(bridge);
    bridge.productionLibrary=async(action,options)=>{
      if(action==='videoThumbnailBatchCancel'){q.cancels.push(options.requestId);return read(action,options);}
      if(action!=='videoThumbnailBatch'&&!options?.thumbnail)return read(action,options);
      const row={time:options.time,times:options.times||[options.time],id:options.requestId,action,start:performance.now(),generation:q.generation,phase:q.phase||'import'};q.calls.push(row);q.active++;q.peak=Math.max(q.peak,q.active);
      try{const result=await read(action,options);row.success=result.success;row.error=result.error;return result;}catch(e){row.error=String(e);throw e;}
      finally{row.end=performance.now();row.generationAtEnd=q.generation;q.active--;}
    };
    store.setState({autoBackupEnabled:false,showGettingStarted:false,inputProfileOnboardingSeen:true,projectPath:project});
    store.getState().setZoom(1);
    if(recall){if(!await store.getState().loadProject(project))throw Error('Dense project did not reopen.');return;}
    await store.getState().importExternalMediaAtTimeline({filePath:source,startTime:.25});
    const track=store.getState().tracks.find(t=>t.linkedVideoOwner),c=track?.clips[0];
    if(!c||c.duration!==24.15||!c.linkedVideo.hasAudio||c.linkedVideo.frameRate.numerator/c.linkedVideo.frameRate.denominator!==60)throw Error('Fixture requires the 24.15 s / 60 fps source with audio.');
  },{bridgeFile,source,project,recall});
  if(!recall){
  await page.locator('[data-video-header]').first().getByRole('button',{name:'Edit video',exact:true}).click();
  const panel=page.getByRole('region',{name:'Linked video tracks',exact:true}),detail=panel.locator('summary').filter({hasText:'Edit selected video clip'});
  if(!await detail.evaluate(el=>el.parentElement.open))await detail.click();
  await panel.getByLabel('Source trim start (seconds)',{exact:true}).fill('0.1');
  await panel.getByLabel('Linked duration (seconds)',{exact:true}).fill('24');
  await panel.getByRole('button',{name:'Apply linked move / trim',exact:true}).click();
  await page.waitForFunction(()=>window.denseQA.store.getState().tracks.find(t=>t.linkedVideoOwner).clips[0].offset===.1);
  await page.getByRole('dialog',{name:'Video & Export',exact:true}).getByRole('button',{name:'Close',exact:true}).click();
  check('ordinary linked split commands create 36 segments, then project saves and reopens',await page.evaluate(async project=>{
    const s=window.denseQA.store;
    for(let i=1;i<36;i++){
      const track=s.getState().tracks.find(t=>t.linkedVideoOwner);
      s.getState().splitClipAtPosition(track.clips.at(-1).id,.25+i*2/3+(i%3===0?.005:0));
      const end=performance.now()+3500;
      while(s.getState().tracks.find(t=>t.linkedVideoOwner).clips.length!==i+1){
        if(performance.now()>=end)throw Error('Split did not commit at '+i);
        await new Promise(r=>setTimeout(r,15));
      }
    }
    if(!await s.getState().saveProject())return false;
    window.denseQA.generation++;
    if(!await s.getState().loadProject(project))return false;
    const clips=s.getState().tracks.find(t=>t.linkedVideoOwner).clips;
    return clips.length===36&&clips.every((c,i)=>c.linkedVideo.hasAudio&&!c.muted&&Math.abs(c.offset-.1-(c.startTime-.25))<1e-8&&(!i||Math.abs(clips[i-1].startTime+clips[i-1].duration-c.startTime)<1e-8));
  },project));}
  check('one picture header and one linked-audio header after reopen',await page.locator('[data-video-header]').count()===1&&await page.locator('[data-video-audio-header]').count()===1);
  if(!shortRecall){await capture(1,12);await capture(25,12);}
  const nav=await page.evaluate(async count=>{
    const q=window.denseQA,intervals=[],long=[];let last=performance.now();q.phase='navigation';
    const observer=new PerformanceObserver(entries=>long.push(...entries.getEntries().map(e=>e.duration)));observer.observe({entryTypes:['longtask']});
    for(let i=0;i<count;i++){
      await new Promise(requestAnimationFrame);const now=performance.now();intervals.push(now-last);last=now;
      const zoom=[1000,300,85,600][i%4],center=[.7,23.5,12,3,18.5][i%5];
      q.store.getState().setZoom(zoom);q.store.setState({scrollX:Math.max(0,center*zoom-q.stage().width()/2)});
    }
    observer.disconnect();intervals.sort((a,b)=>a-b);
    return {frames:intervals.length,medianMs:intervals[Math.floor(intervals.length*.5)],p95Ms:intervals[Math.floor(intervals.length*.95)],maxMs:intervals.at(-1),longTasksMs:long};
  },shortRecall?24:80);
  await page.evaluate(()=>{window.denseQA.phase='settled';});
  for(const center of (shortRecall?[12]:[3,12,23]))await capture(85,center);
  if(!shortRecall)for(const [zoom,center] of [[45,12],[300,3],[1000,12],[600,22.7]])await capture(zoom,center);
  if(!shortRecall)check('all 36 saved segments present both endpoints across the tour',
    Array.from({length:36},(_,i)=>visible.has(i+'-head')&&visible.has(i+'-tail')).every(Boolean));
  await page.screenshot({path:path.join(output,'dense-timeline.png')});
  if(!shortRecall){for(const time of [1.21,22.11,4.57]){
    const before=Date.now(),expected=time-.25+.1;
    await page.evaluate(async time=>{const q=window.denseQA;await q.store.getState().seekTo(time);q.store.setState({showVideoWindow:true});},time);
    const shown=await page.waitForFunction(expected=>{const d=document.querySelector('[data-video-frame-time]')?.dataset;return d&&Math.abs(Number(d.videoFrameTime)-expected)<1e-6?{frame:Number(d.videoFrameTime),starts:Number(d.videoDecoderStarts)}:false;},expected,{timeout:12000});
    const result=await shown.jsonValue();await shown.dispose();seeks.push({time,expected,...result,ms:Date.now()-before});
  }
  await page.getByRole('button',{name:'Close video reference window',exact:true}).click();
  check('three stopped viewer seeks publish at the requested source positions',seeks.length===3);}
  const reset=await page.evaluate(async project=>{
    const q=window.denseQA;q.phase='reopen';q.generation++;
    if(!await q.store.getState().loadProject(project))throw Error('Could not reopen for retirement check.');
    q.store.getState().setZoom(85);q.store.setState({scrollX:0});
    const until=performance.now()+5000;
    while(q.active===0){if(performance.now()>until)throw Error('No live thumbnail requests.');await new Promise(requestAnimationFrame);}
    const at=performance.now(),busy=q.active;q.phase='reset';q.generation++;
    if(!await q.store.getState().newProject())throw Error('Reset failed.');
    const stop=performance.now()+15000;let staleNodes=0,frames=0;
    do{
      await new Promise(requestAnimationFrame);frames++;staleNodes+=q.stage().find('.linked-video-thumbnail').length;
    }while((q.active||frames<60)&&performance.now()<stop);
    return {busy,staleNodes,frames,active:q.active,linked:q.store.getState().tracks.some(t=>t.linkedVideoOwner),pendingReplies:q.calls.filter(c=>c.start<=at&&c.end>at).length};
  },project);
  check('real in-flight replies cannot repopulate the reset project',reset.busy>0&&reset.pendingReplies>0&&!reset.linked&&reset.active===0&&reset.staleNodes===0);
  const requests=await page.evaluate(()=>({peak:window.denseQA.peak,calls:window.denseQA.calls,cancels:window.denseQA.cancels}));
  const frameCount=requests.calls.reduce((n,r)=>n+r.times.length,0);
  check('real thumbnail transactions stay within two slots and eight bounded frames',requests.peak===2&&frameCount>=20&&requests.calls.every(r=>r.times.length<=8&&Math.max(...r.times)-Math.min(...r.times)<=4.000000001));
  checks.push({name:'thumbnail requests succeed or explicitly retire on project replacement',
    pass:requests.calls.every(r=>r.success===true||(r.generationAtEnd>r.generation&&r.error==='Error: The project activation changed; its old native reply was retired.')
      ||(requests.cancels.includes(r.id)&&['Video thumbnail request retired.','Production task cancelled.','Error: The project activation changed; its old native reply was retired.'].includes(r.error)))});
  checks.push({name:'no uncaught WebView errors',pass:errors.length===0});
  await writeFile(path.join(output,'result.json'),JSON.stringify({checks,errors,sourceSha256:mediaHash,stops,nav,seeks,reset,requests,deadlineQualification:'deferred'},null,2));
  if(checks.some(c=>!c.pass))throw Error('Dense timeline acceptance failed; consult result.json.');
  }
  if(process.argv.includes('--fixtures')){
    const fixtures=JSON.parse(await readFile(arg('--fixtures'),'utf8'));
    const formats=await page.evaluate(async({fixtures,source})=>{
      const bridge=window.denseQA.bridge,checks=[];
      for(const f of fixtures){
        const stat=await bridge.productionLibrary('linkedPictureStat',{filePath:f.filePath});
        const options={filePath:f.filePath,stream:0,sourceBytes:stat.sourceBytes,sourceModified:stat.sourceModified};
        const batch=await bridge.productionLibrary('videoThumbnailBatch',{...options,times:f.times,requestId:crypto.randomUUID()});
        if(!batch.success)throw Error(f.name+': '+batch.error);
        const frames=[];
        for(const [index,time] of f.times.entries()){
          const single=await bridge.productionLibrary('videoFrame',{...options,thumbnail:true,absoluteTimestamp:true,time});
          frames.push({time,exact:single.success===true&&batch.frames[index]?.time===time&&batch.frames[index].image===single.image});
        }
        checks.push({name:f.name,frames,pass:frames.every(v=>v.exact)});
      }
      const stat=await bridge.productionLibrary('linkedPictureStat',{filePath:source});
      const base={filePath:source,stream:0,sourceBytes:stat.sourceBytes,sourceModified:stat.sourceModified};
      const requestId=crypto.randomUUID(),pending=bridge.productionLibrary('videoThumbnailBatch',{...base,requestId,times:[19.5,20,20.5,21,21.5,22,22.5,23]});
      await new Promise(resolve=>setTimeout(resolve,100));
      const began=performance.now(),ack=await bridge.productionLibrary('videoThumbnailBatchCancel',{requestId}),reply=await pending;
      checks.push({name:'running cancellation returns without publishing frames',ms:performance.now()-began,ack,error:reply.error,
        pass:ack===true&&reply.success===false&&!reply.frames&&!!reply.error});
      const after=await bridge.productionLibrary('videoThumbnailBatch',{...base,requestId:crypto.randomUUID(),times:[.2,.25]});
      checks.push({name:'a subsequent live batch succeeds',pass:after.success===true&&after.frames.length===2});
      return checks;
    },{fixtures,source});
    await writeFile(path.join(output,'format-and-cancel.json'),JSON.stringify(formats,null,2));
    if(formats.some(c=>!c.pass))throw Error('A format or cancellation check failed.');
  }
  await page.evaluate(()=>window.denseQA.bridge.quitApplication()).catch(()=>{});
}catch(e){
  await page?.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});
  const requests=await page?.evaluate(()=>window.denseQA?.calls).catch(()=>null);
  await writeFile(path.join(output,'failure.json'),JSON.stringify({error:String(e),checks,errors,sourceSha256:mediaHash,stops,seeks,requests,view:page?await page.locator('body').innerText().catch(()=>''):null},null,2));
  throw e;
}finally{await browser?.close().catch(()=>{});}
