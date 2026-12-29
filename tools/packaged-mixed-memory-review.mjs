import { writeFile } from 'node:fs/promises';
import path from 'node:path';

export function primeRetiredActions() {
  // Scoped availability requires the timeline to own focus. Startup focus may
  // belong to another panel; exercise the real focus handler before probing.
  const timeline=document.querySelector('[data-workspace-region="timeline"]');
  if(!timeline)throw new Error('Retirement timeline missing');
  timeline.focus();
  const q=window.__packagedScroll, track=q.store.getState().tracks.find(t=>t.clips.length);
  if(!track)throw new Error('Mixed audio fixture missing');
  q.store.setState({selectedClipId:track.clips[0].id,selectedClipIds:[track.clips[0].id]});
  // Keep a real registry alive across reset, as persistent menu/shortcut owners
  // do. Populate its five source-dependent memos without executing an edit.
  q.retiredActions=q.getActions();
  const results={};
  for(const id of ['view.zoomToFit','navigate.nextBoundary','edit.takeComp','edit.drumPattern','edit.splitAtCursor']){
    const action=q.retiredActions.find(a=>a.id===id);
    if(!action?.canHandleShortcut)throw new Error(`Missing availability check: ${id}`);
    results[id]=action.canHandleShortcut();
  }
  if(!results['view.zoomToFit'] || !results['navigate.nextBoundary'] || !results['edit.takeComp'])
    throw new Error(`Retirement action-cache probes did not reach their fixture: ${JSON.stringify(results)}`);
  return results;
}

// Read-only diagnostic introspection of the production React hooks. No shipped
// telemetry hook or product state is added. Fail if the expected owner is absent.
export function cacheSnapshot(action) {
  const el=document.querySelector('.timeline-canvas-viewport');
  let fiber=el?.[Object.keys(el).find(k=>k.startsWith('__reactFiber$'))];
  for(;fiber;fiber=fiber.return) {
    const values=[]; let hook=fiber.memoizedState;
    for(let n=0;hook && n<300;n++,hook=hook.next) if('memoizedState' in hook) values.push(hook.memoizedState);
    const refs=values.filter(v=>v && typeof v==='object' && 'current' in v).map(v=>v.current);
    const queue=refs.find(v=>v && typeof v.activeCount==='number' && typeof v.queuedCount==='number');
    if(!queue)continue;
    const maps=[...new Set([...values,...refs].filter(v=>v instanceof Map))];
    const peaks=maps.find(m=>[...m.keys()].some(k=>typeof k==='string' && k.includes('.wav-')));
    if(action==='probe-retirement'){
      const packed=peaks && [...peaks.values()].find(v=>v?.kind==='packed');
      if(!packed)throw new Error('No packed waveform tile for retirement probe');
      window.__packagedScroll.retiredWaveformBuffer=new WeakRef(packed.samples.buffer);
    }
    const indices=maps.find(m=>[...m.values()].some(v=>v && typeof v.sampleVisible==='function'));
    const clips=window.__packagedScroll.store.getState().tracks.flatMap(t=>t.midiClips);
    let projectedClips=0,projectedEvents=0;
    for(const map of refs.filter(v=>v instanceof WeakMap)) for(const clip of clips) {
      const preview=map.get(clip); if(Array.isArray(preview?.events)){projectedClips++;projectedEvents+=preview.events.length;}
    }
    const boundedPreview=refs.find(v=>v && v.statistics && 'events' in v.statistics);
    if(boundedPreview){projectedClips=boundedPreview.statistics.entries;projectedEvents=boundedPreview.statistics.events;}
    if(action==='probe' && boundedPreview){const q=window.__packagedScroll,original=boundedPreview.get.bind(boundedPreview);
      q.previewBuildCalls=0;boundedPreview.get=clip=>{q.previewBuildCalls++;return original(clip);};
      q.stopPreviewProbe=()=>{boundedPreview.get=original;delete q.stopPreviewProbe;};}
    const waveformEstimateFactor=refs.some(v=>typeof v?.trim==='function' && typeof v?.touch==='function')?2:1;
    return { waveformEntries:peaks?.size??0,waveformEstimateFactor,waveformBytes:peaks?[...peaks.values()].reduce((n,p)=>n+(p.kind==='packed'?p.samples.buffer.byteLength+192:p.length*(32+(p[0]?.channels.length??1)*16)*waveformEstimateFactor),0):0,
      thumbnailIndices:indices?.size??0,projectedClips,projectedEvents,
      recordingKeys:indices?[...indices.keys()]:[],
      active:queue.activeCount,queued:queue.queuedCount,
      shapes:window.Konva.stages.flatMap(s=>s.find('Shape')).length };
  }
  throw new Error('Timeline cache owner not found');
}

export function installMixedFixture(media) {
  const q=window.__packagedScroll;
  if(!q.store.getState().tracks.length)
    q.store.getState().addTrack({id:'template',name:'Review template',type:'audio',color:'#4361ee'});
  const template=q.store.getState().tracks[0];
  const tracks=Array.from({length:256},(_,i)=>({...template,id:`mixed-${i}`,name:`Mixed ${i+1}`,type:i%2?'midi':'audio',
    clips:i%2?[]:Array.from({length:128},(_,j)=>{const source=media[(i/2*17+j)%media.length];return {
      id:`audio-${i}-${j}`,name:`Source ${(i/2*17+j)%media.length}`,filePath:source.file,sampleRate:source.sampleRate,
      startTime:j*3,duration:2.5,offset:.125,volumeDB:0,fadeIn:.05,fadeOut:.05,color:'#4361ee'};}),
    midiClips:i%2?Array.from({length:16},(_,j)=>({id:`midi-${i}-${j}`,name:`MIDI ${j}`,startTime:j*24,duration:24,offset:0,
      events:Array.from({length:256},(_,n)=>[{type:'noteOn',note:36+(i+n*7)%60,velocity:90,channel:1+n%4,timestamp:n*.09},
        {type:'noteOff',note:36+(i+n*7)%60,velocity:0,channel:1+n%4,timestamp:n*.09+.08}]).flat()})):[]}));
  q.store.setState({tracks,pixelsPerSecond:1000,scrollX:0,scrollY:0,trackHeight:100,
    autoBackupEnabled:false,autoScrollDuringPlayback:false});
  return {tracks:256,audioClips:16384,midiClips:2048,midiEvents:1048576,media:media.length};
}

export async function reviewMixedMemory(page, cdp, output, media) {
  const retirementOnly=process.argv.includes('--retired-heap');
  const checksOnly=process.argv.includes('--memory-checks-only');
  const checkpoints=[],passes=[];
  await cdp.send('Performance.enable'); await cdp.send('HeapProfiler.enable');
  const snapshot=async label=>{
    await page.waitForTimeout(250);
    const beforeGC=await cdp.send('Runtime.getHeapUsage');
    await cdp.send('HeapProfiler.collectGarbage');
    const heap=await cdp.send('Runtime.getHeapUsage'),dom=await cdp.send('Memory.getDOMCounters');
    const cache=await page.evaluate(cacheSnapshot);
    const traffic=await page.evaluate(()=>{const q=window.__packagedScroll;return {requests:q.requests.length,maxActive:q.maxActive,
      distinctSources:new Set(q.requests.map(r=>r.file)).size,nonempty:q.requests.filter(r=>r.length>0).length};});
    const value={label,heapBeforeGC:beforeGC.usedSize,heapAfterGC:heap.usedSize,embedderHeapUsedSize:heap.embedderHeapUsedSize,dom,cache,traffic};
    checkpoints.push(value); await writeFile(path.join(output,'memory-progress.json'),JSON.stringify({checkpoints,passes},null,2));
    console.log(JSON.stringify(value)); return value;
  };
  await snapshot('empty');
  const fixture=await page.evaluate(installMixedFixture,media);
  await page.waitForTimeout(2500);await snapshot('loaded');
  const viewport=await page.locator('.timeline-canvas-viewport').boundingBox();
  await page.mouse.move(viewport.x+viewport.width*.65,viewport.y+100);
  const hot=checksOnly?undefined:await page.evaluate(async file=>{
    const q=window.__packagedScroll;
    const settle=async(x,y)=>{q.store.getState().setScroll(x,y);await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));await new Promise(r=>setTimeout(r,45));};
    await settle(0,0);await new Promise(r=>setTimeout(r,500));
    const before=q.requests.filter(r=>r.file===file).length;
    for(let step=0;step<172;step++){
      await settle(Math.floor(step/43)*24000,(step%43)*600);
      if(step%4===3)await settle(0,0);
    }
    await settle(0,0);await new Promise(r=>setTimeout(r,500));
    return {firstSourceExtraQueries:q.requests.filter(r=>r.file===file).length-before,positions:172};
  },media[0].file);
  if(hot)await snapshot('hot-revisit-pressure');
  await cdp.send('HeapProfiler.startSampling',{samplingInterval:32768});
  for(let pass=0;pass<(retirementOnly||checksOnly?0:3);pass++) {
    const start=Date.now();
    for(let column=0;column<16;column++) {
      await page.evaluate(async ({column,pass})=>{
        const q=window.__packagedScroll,frames=[];
        for(let row=0;row<256;row+=6){const start=performance.now();
          q.store.getState().setScroll(column*24000,row*100);
          await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
          frames.push(performance.now()-start);await new Promise(r=>setTimeout(r,35));
        }
        q.memoryFrames??=[];q.memoryFrames.push({column,pass,p95:frames.sort((a,b)=>a-b)[Math.floor(frames.length*.95)]});
      },{column,pass});
      if(column===7 || column===15)await snapshot(`pass-${pass+1}-column-${column+1}`);
    }
    passes.push({pass:pass+1,elapsedMs:Date.now()-start});
  }
  const {profile}=await cdp.send('HeapProfiler.stopSampling');
  await writeFile(path.join(output,'retained-allocations.heapprofile'),JSON.stringify(profile));
  await page.evaluate(()=>window.__packagedScroll.store.getState().setScroll(0,0));
  await page.waitForTimeout(2500);await page.screenshot({path:path.join(output,'mixed-settled.png')});
  await snapshot('revisited-start');
  await page.evaluate(async()=>{const q=window.__packagedScroll;
    // Retire through the real document action; clear fixture selection before
    // reset so no user prompt, save, media, or user project is involved.
    q.retiredTracks=new WeakRef(q.store.getState().tracks);
    q.store.setState({tracks:[],selectedClipIds:[],selectedClipId:null,selectedTrackIds:[],selectedTrackId:null,isModified:false});
    if(!await q.store.getState().newProject())throw new Error('Fixture retirement failed');
  });
  await page.waitForTimeout(2500);await snapshot('retired');
  let retiredTracksRetained;
  if(retirementOnly){
    retiredTracksRetained=await page.evaluate(()=>Boolean(window.__packagedScroll.retiredTracks.deref()));
    const chunks=[];const collect=({chunk})=>chunks.push(chunk);
    cdp.on('HeapProfiler.addHeapSnapshotChunk',collect);
    await cdp.send('HeapProfiler.takeHeapSnapshot',{reportProgress:false});
    cdp.off('HeapProfiler.addHeapSnapshotChunk',collect);
    await writeFile(path.join(output,'retired.heapsnapshot'),chunks.join(''));
  }
  const checks=[];
  const check=(name,pass)=>{checks.push({name,pass:!!pass});if(!pass)throw new Error(name);};
  // Acceptance checks are for the fixed implementation; the baseline remains
  // diagnostic evidence even though its historical preview policy is unbounded.
  const fixed=checkpoints.find(c=>c.label==='loaded').cache.waveformEstimateFactor===2;
  if(fixed && !retirementOnly){
    check('historical MIDI event and entry budgets hold at every checkpoint',checkpoints.every(c=>c.cache.projectedClips<=128 && c.cache.projectedEvents<=65536));
    check('waveform estimate and native queue remain bounded',checkpoints.every(c=>c.cache.waveformBytes<=32*1024*1024 && c.cache.active<=4 && c.cache.queued<=128));
    if(hot)check('frequently revisited source survives turnover without another native query',hot.firstSourceExtraQueries===0);
    check('retirement clears derived caches and pending requests',checkpoints.at(-1).cache.projectedEvents===0
      && checkpoints.at(-1).cache.waveformEntries===0 && checkpoints.at(-1).cache.active===0 && checkpoints.at(-1).cache.queued===0);
    await page.evaluate(cacheSnapshot,'probe');
    await page.evaluate(()=>{const q=window.__packagedScroll;q.store.getState().addTrack({id:'preview-test',name:'Preview test',type:'midi',color:'#4361ee'});
      const template=q.store.getState().tracks[0];
      const events=Array.from({length:40000},(_,i)=>[{type:'noteOn',timestamp:i*.01,note:48+i%36,velocity:90},
        {type:'noteOff',timestamp:i*.01+.005,note:48+i%36,velocity:0}]).flat();
      q.store.setState({tracks:[{...template,midiClips:[{id:'oversized',name:'Oversized',events,startTime:0,duration:401,sourceLength:401,color:'#4361ee'}]}],
        pixelsPerSecond:100,scrollX:0,scrollY:0});
    });
    await page.waitForTimeout(500);
    await page.evaluate(async()=>{const q=window.__packagedScroll;for(let i=0;i<24;i++){q.store.getState().setScroll(i*20,0);await new Promise(r=>requestAnimationFrame(r));}});
    check('oversized visible preview is prepared once across pans',await page.evaluate(()=>window.__packagedScroll.previewBuildCalls===1));
    check('oversized preview does not enter retained history',(await page.evaluate(cacheSnapshot)).projectedEvents===0);
    await page.evaluate(async()=>{const q=window.__packagedScroll;q.stopPreviewProbe();
      // Use the offline native clock too: its regular transport events otherwise
      // reset a frontend-only time to zero and remove the zero-width preview.
      await q.bridge.setTransportPosition(5);
      q.originalRecordingPreviews=q.bridge.getActiveRecordingMIDIPreviews;q.bridge.getActiveRecordingMIDIPreviews=async()=>[];
      q.previewTrack=q.store.getState().tracks[0];q.store.setState({tracks:[{...q.previewTrack,midiClips:[]}],scrollX:0,scrollY:0,
        transport:{...q.store.getState().transport,isRecording:true,currentTime:5},recordingClips:[{trackId:'preview-test',startTime:0}]});
    });
    for(let generation=1;generation<=4;generation++){
      await page.evaluate(generation=>{const q=window.__packagedScroll;q.store.setState({recordingMIDIPreviews:{'preview-test':{
        generation,recordingStartTime:0,totalEventCount:2,events:[{type:'noteOn',timestamp:0,note:60,velocity:90},{type:'noteOff',timestamp:1,note:60,velocity:0}],activeNotes:[]}}});},generation);
      await page.waitForTimeout(120);
      await page.waitForFunction(()=>window.Konva.stages.some(s=>s.find('.timeline-recording')
        .some(layer=>layer.find('.timeline-midi-thumbnail').length>0)));
      const cache=await page.evaluate(cacheSnapshot);
      await writeFile(path.join(output,`recording-generation-${generation}.json`),JSON.stringify({cache,state:await page.evaluate(()=>{
        const s=window.__packagedScroll.store.getState();return {isRecording:s.transport.isRecording,clips:s.recordingClips,
          generations:Object.entries(s.recordingMIDIPreviews).map(([id,p])=>[id,p.generation])};})},null,2));
      // An asynchronous preview may be between retirement and its next paint;
      // it may retain zero entries, but never an earlier generation's history.
      check(`recording preview generation ${generation} retires earlier indices`,cache.thumbnailIndices<=1
        && cache.recordingKeys.every(key=>key===`recording:preview-test:${generation}`));
      check(`recording preview generation ${generation} keeps visible note artwork`,true);
    }
    await page.evaluate(async()=>{const q=window.__packagedScroll;await q.bridge.setTransportPosition(0);q.store.setState({recordingClips:[],recordingMIDIPreviews:{},
      transport:{...q.store.getState().transport,isRecording:false,currentTime:0}});q.bridge.getActiveRecordingMIDIPreviews=q.originalRecordingPreviews;delete q.previewTrack;});
    await page.waitForTimeout(150);
    check('finished recording previews release their indices',(await page.evaluate(cacheSnapshot)).thumbnailIndices===0);
  }
  const native=await page.evaluate(async()=>({startup:await window.__JUCE__.backend.getStartupDiagnostics(),
    telemetry:await window.__JUCE__.backend.getRealtimeAudioTelemetry()}));
  if(native.telemetry.audioDeviceStartCount!==0 || native.telemetry.lastCallbackCounter!==0)throw new Error('Unexpected audio device');
  return {fixture,checkpoints,passes,hot,checks,retiredTracksRetained,native,frames:await page.evaluate(()=>window.__packagedScroll.memoryFrames),
    classification:`diagnostic_only: ${passes.length} sweeps of a synthetic mixed UI arrangement with real native peaks and forced GC checkpoints; no audio device`,deadlineQualification:'pending'};
}
