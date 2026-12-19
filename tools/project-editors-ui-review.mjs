import {createRequire} from 'node:module';
import {mkdir,readFile,readdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
const require=createRequire(new URL('../frontend/package.json',import.meta.url)),{chromium}=require('playwright');
const arg=n=>process.argv[process.argv.indexOf(n)+1],app=arg('--app'),output=arg('--output'),source=arg('--source'),port=arg('--port');
await mkdir(output,{recursive:true});const bridgeFile=(await readdir(path.join(path.dirname(app),'webui/assets'))).find(n=>/^NativeBridge-.*\.js$/.test(n));
let browser,page;const checks=[],errors=[],check=(name,pass)=>{checks.push({name,pass});if(!pass)throw Error(name);};
import { openDialogue } from './open-dialogue-review.mjs';
const dialog=()=>page.getByRole('dialog',{name:/^(Dialogue & Dubbing|Speech & Voices|Video & Export|Project Versions & Review|Score Exchange)$/}),btn=n=>dialog().getByRole('button',{name:n,exact:true});
try{
 for(let i=0;i<100;i++){try{browser=await chromium.connectOverCDP(`http://127.0.0.1:${port}`);break;}catch{await new Promise(r=>setTimeout(r,200));}}
 if(!browser)throw Error('Packaged WebView unavailable');for(let i=0;i<100;i++){page=browser.contexts().flatMap(c=>c.pages()).find(p=>p.url().startsWith('https://juce.backend'));if(page)break;await new Promise(r=>setTimeout(r,200));}
 if(!page)throw Error('Native page missing');page.on('pageerror',e=>errors.push(e.message));
 await page.addLocatorHandler(page.getByRole('dialog',{name:'Recover an interrupted session',exact:true}).and(page.locator('[role=dialog]:visible').last()),async d=>{
   // Recovery can finish behind the next modal. Defer it without changing the saved session.
   await d.getByRole('button',{name:'Later',exact:true}).evaluate(button=>button.click());
 });
 await page.waitForSelector('[aria-label="Main workspace"]');await page.locator('[data-qa="app-startup-loading"]').waitFor({state:'hidden'});await page.setViewportSize({width:1440,height:1000});
 await page.evaluate(async({bridgeFile,source})=>{
  const app=await import(document.querySelector('script[type="module"][src]').src),store=Object.values(app).find(v=>typeof v?.getState==='function'&&Array.isArray(v.getState()?.tracks));const bridge=Object.values(await import(new URL(`./assets/${bridgeFile}`,location.href).href)).find(v=>typeof v?.productionLibrary==='function');if(!store||!bridge?.isNative)throw Error('Native bridge missing');
  const qa=window.__editorQA={store,bridge,requests:[],active:0,peakActive:0};
  const read=bridge.productionLibrary.bind(bridge);
  bridge.productionLibrary=async(action,options)=>{
   const batch=action==='videoThumbnailBatch';
   if(!batch && !(action==='videoFrame' && options?.thumbnail))return read(action,options);
   const started=performance.now(), rows=(batch?options.times:[options.time]).map(time=>({time,started,action}));
   qa.requests.push(...rows); ++qa.active; qa.peakActive=Math.max(qa.peakActive,qa.active);
   try{
    const reply=await read(action,options);
    rows.forEach((row,i)=>{row.success=reply.success;row.bytes=(batch?reply.frames?.[i]?.image:reply.image)?.length;});
    return reply;
   }finally{--qa.active;for(const row of rows)row.ms=performance.now()-started;}
  };
  store.setState({autoBackupEnabled:false,showGettingStarted:false,inputProfileOnboardingSeen:true});await store.getState().importExternalMediaAtTimeline({filePath:source,startTime:1});
  const text=["We'll meet at the station.","The last train leaves at nine.","Then we'd better hurry."];
  store.setState(s=>({tracks:s.tracks.map(t=>t.linkedVideoOwner?{...t,height:96}:t),productionDocument:{version:1,voices:[],reviews:[],video:null,characters:[{id:'maya',name:'Maya',language:'en'},{id:'noah',name:'Noah',language:'en'}],cues:text.map((text,i)=>({id:'cue-'+i,start:2+i*5,end:6+i*5,text,voiceId:'',kind:'speech',dialogue:{characterId:i===1?'noah':'maya',language:'en',status:i===0?'ready':'draft',notes:'',takes:[],accepted:null}}))}}));await store.getState().seekTo(1);store.getState().setZoom(5);store.setState({scrollX:0});
 },{bridgeFile,source});
 await page.waitForFunction(()=>window.Konva.stages.some(s=>s.find('.linked-video-thumbnail').length>=2),null,{timeout:30000});
 const initial=await page.evaluate(()=>{const qa=window.__editorQA,s=qa.store.getState(),clip=s.tracks.find(t=>t.linkedVideoOwner).clips[0],stage=window.Konva.stages.find(s=>s.container().closest('.timeline-container'));return {requests:qa.requests,clip,images:stage.find('.linked-video-thumbnail').map(n=>{const image=n.image(),c=document.createElement('canvas');c.width=160;c.height=90;c.getContext('2d').drawImage(image,0,0,160,90);return {width:image.naturalWidth,height:image.naturalHeight,pixels:c.toDataURL()};})};});
 check('real source start and end thumbnails are visible',initial.images.length>=2&&initial.images[0].pixels!==initial.images[1].pixels);check('timeline decodes small thumbnails',initial.images.every(i=>i.width<=160&&i.height<=90));check('only head and tail are decoded initially',initial.requests.length===2);
 await page.getByRole('menuitem',{name:'View menu',exact:true}).click({trial:true});
 await page.screenshot({path:path.join(output,'timeline-head-tail.png')});
 const zooms=[];
 await page.evaluate(()=>{
  const stage=window.Konva.stages.find(s=>s.container().closest('.timeline-container'));
  window.__editorQA.endpointImages={head:stage.findOne('.linked-video-head').image(),tail:stage.findOne('.linked-video-tail').image()};
 });
 for(const zoom of [1,5,25,100,250,500,1000])for(const edge of ['head','tail']){
  await page.evaluate(({zoom,edge})=>{const s=window.__editorQA.store,clip=s.getState().tracks.find(t=>t.linkedVideoOwner).clips[0],stage=window.Konva.stages.find(s=>s.container().closest('.timeline-container'));s.getState().setZoom(zoom);s.setState({scrollX:edge==='head'?Math.max(0,clip.startTime*zoom-20):Math.max(0,(clip.startTime+clip.duration)*zoom-stage.width()+20)});},{zoom,edge});
  const snapshot=await page.waitForFunction(zoom=>{
    const qa=window.__editorQA, state=qa.store.getState(), clip=state.tracks.find(t=>t.linkedVideoOwner).clips[0];
    const stage=window.Konva.stages.find(s=>s.container().closest('.timeline-container'));
    const x=clip.startTime*zoom-state.scrollX, w=clip.duration*zoom;
    const slotWidth=Math.min((state.trackHeight-28)*16/9,Math.max(0,(w-10)/2));
    const startNs=Math.round((clip.linkedVideo.startTimestamp+clip.offset)*1e9);
    const endNs=Math.round((clip.linkedVideo.startTimestamp+clip.offset+clip.duration)*1e9);
    const slots=w>=18?[{role:'head',left:x+4,timeNs:startNs}]:[];
    if(w>=40)slots.push({role:'tail',left:x+w-slotWidth-4,timeNs:endNs-1});
    const expected=slots.filter(slot=>slot.left<stage.width()&&slot.left+slotWidth>0);
    const nodes=stage.find('.linked-video-thumbnail');
    if(nodes.length!==expected.length)return false;
    for(const slot of expected){
      const node=nodes.find(n=>n.hasName('linked-video-'+slot.role));
      if(!node||node.image()!==qa.endpointImages[slot.role])return false;
      const rect=node.getClientRect(), centre=node.x()+node.width()/2;
      if(rect.x>=stage.width()||rect.x+rect.width<=0||Math.abs(centre-slot.left-slotWidth/2)>1||Math.round(node.getAttr('sourceTime')*1e9)!==slot.timeNs)return false;
    }
    return {roles:expected.map(slot=>slot.role),count:nodes.length,requests:qa.requests.length};
  },zoom,{timeout:15000});
  const sample=await snapshot.jsonValue();await snapshot.dispose();
  zooms.push({zoom,edge,...sample});check(`zoom ${zoom} at ${edge}: visible roles, decoded source images and viewport positions match`,true);
 }
 check('zooming to endpoints reuses source-frame images',await page.evaluate(()=>window.__editorQA.requests.length)===2);
 await page.evaluate(()=>{const s=window.__editorQA.store,clip=s.getState().tracks.find(t=>t.linkedVideoOwner).clips[0];s.getState().setZoom(1000);s.setState({scrollX:(clip.startTime+clip.duration/2)*1000});});
 await page.waitForFunction(()=>{
   const s=window.__editorQA.store.getState(),clip=s.tracks.find(t=>t.linkedVideoOwner).clips[0],v=clip.linkedVideo;
   const stage=window.Konva.stages.find(s=>s.container().closest('.timeline-container')),images=stage.find('.linked-video-thumbnail');
   const fps=v.frameRate.numerator/v.frameRate.denominator;
   const expected=v.startTimestamp+Math.floor(((s.scrollX+4)/s.pixelsPerSecond-clip.startTime+clip.offset)*fps+1e-7)/fps;
   return images.length===1&&images[0].hasName('linked-video-visible')&&Math.abs(images[0].getAttr('sourceTime')-expected)<1e-6;
 },null,{timeout:15000});
 check('zoomed interior shows the settled visible source frame',true);
 await openDialogue(page);await page.getByLabel('Dialogue cue sheet',{exact:true}).getByRole('button').first().click();await dialog().getByLabel('Dialogue text',{exact:true}).waitFor();
 const layout=await page.evaluate(()=>{const d=document.querySelector('[role="dialog"][aria-label="Dialogue & Dubbing"]'),left=d.querySelector('.workflow-cues').getBoundingClientRect(),right=d.querySelector('.workflow-editor').getBoundingClientRect();return {width:d.querySelector('[data-modal-panel]').getBoundingClientRect().width,left:left.x,right:right.x,words:d.innerText.split(/\s+/).length};});
 check('dialogue has a task-specific title',await page.getByRole('dialog',{name:'Dialogue & Dubbing',exact:true}).count()===1);check('cue list and selected script sit side by side',layout.width>1000&&layout.right>layout.left+250);check('default dialogue avoids instructional walls of text',layout.words<300);check('cue rows contain both script and metadata without clipping',await dialog().locator('.workflow-cue-row').evaluateAll(rows=>rows.every(row=>row.scrollHeight<=row.clientHeight+1))); await page.screenshot({path:path.join(output,'dialogue-desktop.png')});
 await btn('Help').click();await dialog().getByRole('complementary',{name:'Editor help'}).waitFor();check('detailed guidance is available on demand',await dialog().getByRole('complementary',{name:'Editor help'}).innerText().then(t=>t.includes('Prepare speech cues')));await btn('Help').click();
 await btn('Open speech generation and vocal sources').click();await page.getByRole('dialog',{name:'Speech & Voices',exact:true}).waitFor();check('speech cue rows are not clipped',await dialog().locator('.workflow-cue-row').evaluateAll(rows=>rows.every(row=>row.scrollHeight<=row.clientHeight+1)));check('only the selected speech provider is shown',await dialog().getByRole('region',{name:'Local voice cloning',exact:true}).count()===0);await dialog().getByLabel('Installed speech voice',{exact:true}).waitFor();await page.screenshot({path:path.join(output,'speech-desktop.png')});
 check('speech control explanations live in Help without an empty disclosure',await dialog().locator('summary').filter({hasText:'Available speech controls'}).count()===0);
 await btn('Voice reference').click();check('reference generation is an explicit provider choice',await dialog().getByRole('region',{name:'Local voice cloning',exact:true}).count()===1&&await dialog().getByLabel('Installed speech voice',{exact:true}).count()===0);check('optional original voice design stays collapsed by default',!await dialog().locator('summary').filter({hasText:'Design an original voice (optional)'}).evaluate(el=>el.parentElement.open));await page.screenshot({path:path.join(output,'reference-desktop.png')});
 await btn('Video & Export').click();await page.getByRole('dialog',{name:'Video & Export',exact:true}).waitFor();await dialog().getByRole('img',{name:/^Linked video at/}).waitFor({timeout:30000});await page.screenshot({path:path.join(output,'video-desktop.png')});
 await dialog().locator('summary').filter({hasText:'Edit selected video clip'}).click();
 const trim=await page.evaluate(()=>{const clip=window.__editorQA.store.getState().tracks.find(t=>t.linkedVideoOwner).clips[0],fps=clip.linkedVideo.frameRate.numerator/clip.linkedVideo.frameRate.denominator;window.__editorQA.store.getState().setZoom(5);window.__editorQA.store.setState({scrollX:0});return {offset:30/fps,duration:clip.duration-60/fps,originalOffset:clip.offset};});
 await dialog().getByLabel('Source trim start (seconds)',{exact:true}).fill(String(trim.offset));await dialog().getByLabel('Linked duration (seconds)',{exact:true}).fill(String(trim.duration));await btn('Apply linked move / trim').click();
 await page.waitForFunction(offset=>Math.abs(window.__editorQA.store.getState().tracks.find(t=>t.linkedVideoOwner).clips[0].offset-offset)<1e-6,trim.offset);
 await page.waitForFunction(()=>{
   const qa=window.__editorQA,s=qa.store.getState(),clip=s.tracks.find(t=>t.linkedVideoOwner).clips[0];
   const start=clip.linkedVideo.startTimestamp+clip.offset;
   const boundaries=[Math.round(start*1e9),Math.round((start+clip.duration)*1e9)-1];
   return boundaries.every(ns=>qa.requests.some(r=>Math.round(r.time*1e9)===ns&&r.success))
     &&window.Konva.stages.some(stage=>stage.find('.linked-video-thumbnail').length>=2);
 },null,{timeout:30000});
 check('trimming updates both thumbnails to the new source boundaries',true);const beforeUndo=await page.evaluate(()=>window.__editorQA.requests.length);await btn('Undo').click();await page.waitForFunction(offset=>Math.abs(window.__editorQA.store.getState().tracks.find(t=>t.linkedVideoOwner).clips[0].offset-offset)<1e-6,trim.originalOffset);await page.waitForTimeout(250);check('Undo restores endpoint images from cache',await page.evaluate(()=>window.__editorQA.requests.length)===beforeUndo);
 await dialog().locator('summary').filter({hasText:'Edit selected video clip'}).click();

 for(const width of [800,480])for(const editor of ['Dialogue & Dubbing','Speech & Voices','Video & Export']){
  await page.setViewportSize({width,height:900});await btn(editor).click();if(editor==='Dialogue & Dubbing')check('selected cue survives editor switches',await dialog().getByLabel('Dialogue text',{exact:true}).inputValue()==="We'll meet at the station.");const bounds=await dialog().evaluate(el=>({scroll:el.scrollWidth,client:el.clientWidth}));check(`${width}px: ${editor} has no horizontal overflow`,bounds.scroll<=bounds.client+1);
  if (editor !== 'Video & Export') {
   const dialogue=editor==='Dialogue & Dubbing', label=dialogue?'Choose cue':'Choose or edit cue';
   const chooser=btn(label), sheet=dialog().getByLabel(dialogue?'Dialogue cue sheet':'Timed cues',{exact:true});
   check(`${width}px: ${editor} keeps selected cue compact`,await chooser.getAttribute('aria-expanded')==='false' && !await sheet.isVisible());
   const primary=btn(dialogue?'Rehearse saved cue':'Generate saved speech cue');
   const view=await primary.evaluate(el=>{const box=el.getBoundingClientRect(),scroll=el.closest('[data-modal-panel]')?.getBoundingClientRect();return {top:box.top,bottom:box.bottom,bound:scroll?.bottom ?? innerHeight};});
   check(`${width}px: primary ${editor} action inside visible panel`,view.top>=0&&view.bottom<=Math.min(900,view.bound));
   await chooser.click();check(`${width}px: cue switcher reveals full search/list`,await sheet.isVisible());
   await sheet.getByRole('button').first().click();
   await page.waitForFunction(el=>el.getAttribute('aria-expanded')==='false' && document.activeElement===el,await chooser.elementHandle());
  }
  if(editor==='Video & Export')await dialog().getByRole('img',{name:/^Linked video at/}).waitFor({timeout:15000});
  await page.screenshot({path:path.join(output,`${editor.split(' ')[0].toLowerCase()}-${width}.png`)});
 }
 for(let i=0;i<12;i++){await page.keyboard.press('Tab');check('keyboard focus remains inside the editor',await dialog().evaluate(el=>el.contains(document.activeElement)));}
 await btn('Close').click();await page.setViewportSize({width:1440,height:1000});const tour=await page.evaluate(async()=>{const qa=window.__editorQA,deltas=[];let previous=performance.now();for(let i=0;i<120;i++){await new Promise(requestAnimationFrame);const now=performance.now();deltas.push(now-previous);previous=now;const zoom=[5,25,100,1000][Math.floor(i/10)%4];qa.store.getState().setZoom(zoom);qa.store.setState({scrollX:i*zoom});}return {requests:qa.requests.length,peakActive:qa.peakActive,deltas};});check('native thumbnail decoding stays at two concurrent requests',tour.peakActive<=2);
 check('no uncaught frontend errors',errors.length===0);await writeFile(path.join(output,'result.json'),JSON.stringify({checks,errors,layout,zooms,tour,initial,hardware:'not_asserted',deadlineQualification:'pending'},null,2));console.log(JSON.stringify({pass:true,checks:checks.length,layout,thumbnailRequests:tour.requests,peakActive:tour.peakActive}));await page.evaluate(()=>window.__editorQA.bridge.quitApplication()).catch(()=>{});
}catch(error){if(page){await page.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});await writeFile(path.join(output,'failure-body.txt'),await page.locator('body').innerText()).catch(()=>{});}await writeFile(path.join(output,'failure.json'),JSON.stringify({checks,errors,error:String(error)},null,2));throw error;}
finally{if(browser)await browser.close().catch(()=>{});}
