import { checkIdleLauncher } from "./packaged-decoration-behavior.mjs";
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { cacheSnapshot, installMixedFixture, primeRetiredActions } from './packaged-mixed-memory-review.mjs';

export async function reviewMixedAllocations(page, cdp, output, media) {
  const fixture=await page.evaluate(installMixedFixture,media), passes=[], checks=[];
  await page.waitForTimeout(2500);
  const target=await page.locator('.timeline-canvas-viewport').boundingBox();
  await page.mouse.move(target.x+target.width*.65,target.y+100);
  await cdp.send('HeapProfiler.enable');
  for(let pass=0;pass<2;pass++) {
    await cdp.send('HeapProfiler.collectGarbage');
    const before=await cdp.send('Runtime.getHeapUsage');
    const requestsBefore=await page.evaluate(()=>window.__packagedScroll.requestCount??0);
    await cdp.send('HeapProfiler.startSampling',{samplingInterval:131072,
      includeObjectsCollectedByMajorGC:true,includeObjectsCollectedByMinorGC:true});
    const columns=[],start=Date.now();
    for(let column=0;column<16;column++) {
      await page.evaluate(async column=>{
        for(let row=0;row<256;row+=6) {
          window.__packagedScroll.store.getState().setScroll(column*24000,row*100);
          await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
          await new Promise(r=>setTimeout(r,35));
        }
      },column);
      const heap=await cdp.send('Runtime.getHeapUsage'),cache=await page.evaluate(cacheSnapshot);
      columns.push({column,heap:heap.usedSize,backingStorageSize:heap.backingStorageSize,cache});
    }
    const {profile}=await cdp.send('HeapProfiler.stopSampling');
    await writeFile(path.join(output,`pass-${pass+1}.heapprofile`),JSON.stringify(profile));
    const allocated=profile.samples.reduce((n,s)=>n+s.size,0),elapsedMs=Date.now()-start;
    await cdp.send('HeapProfiler.collectGarbage');
    const retained=await cdp.send('Runtime.getHeapUsage');
    const requests=await page.evaluate(()=>window.__packagedScroll.requestCount??0);
    passes.push({pass:pass+1,positions:688,elapsedMs,sampledAllocationBytes:allocated,
      heapBefore:before.usedSize,retainedHeap:retained.usedSize,
      retainedBackingStorageSize:retained.backingStorageSize,requests:requests-requestsBefore,columns});
    await writeFile(path.join(output,'allocation-progress.json'),JSON.stringify({fixture,passes},null,2));
    console.log(JSON.stringify({...passes.at(-1),columns:undefined}));
  }
  // Separate from allocation sampling: identify which shallow store selections
  // build Object.entries arrays on unrelated updates. Always restore the native
  // function; keep only bounded key/count diagnostics, never selected values.
  const selections = await page.evaluate(async () => {
    const original = Object.entries, counts = new Map();
    Object.entries = function(value) {
      const result = original(value);
      if (result.length && counts.size < 512) {
        const key = result.map(entry => entry[0]).join(',');
        counts.set(key, (counts.get(key) ?? 0) + 1);
      }
      return result;
    };
    try {
      for (let row = 0; row < 256; row += 6) {
        window.__packagedScroll.store.getState().setScroll(0, row * 100);
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        await new Promise(resolve => setTimeout(resolve, 35));
      }
    } finally { Object.entries = original; }
    return [...counts].map(([keys, count]) => ({ keys, count, fields: keys.split(',').length }))
      .sort((a, b) => b.count * b.fields - a.count * a.fields);
  });
  await writeFile(path.join(output, 'selection-census.json'), JSON.stringify(selections, null, 2));
  await page.evaluate(()=>window.__packagedScroll.store.getState().setScroll(0,0));
  await page.waitForTimeout(1000);await page.screenshot({path:path.join(output,'allocation-settled.png')});
  const idleLauncher=await checkIdleLauncher(page);
  await writeFile(path.join(output,'launcher-idle.json'),JSON.stringify(idleLauncher,null,2));
  const actionProbes=await page.evaluate(primeRetiredActions);
  await page.evaluate(cacheSnapshot,'probe-retirement');
  await page.evaluate(async()=>{const q=window.__packagedScroll;
    q.retiredTracks=new WeakRef(q.store.getState().tracks);
    q.store.setState({tracks:[],selectedClipIds:[],selectedClipId:null,selectedTrackIds:[],selectedTrackId:null,isModified:false});
    if(!await q.store.getState().newProject())throw new Error('Document reset failed');
  });
  await page.waitForTimeout(2500);await cdp.send('HeapProfiler.collectGarbage');
  const retired=await cdp.send('Runtime.getHeapUsage'),cache=await page.evaluate(cacheSnapshot);
  const retained=await page.evaluate(()=>Boolean(window.__packagedScroll.retiredTracks.deref()));
  const waveformBufferRetained=await page.evaluate(()=>Boolean(window.__packagedScroll.retiredWaveformBuffer?.deref()));
  await writeFile(path.join(output,'retirement.json'),JSON.stringify({retained,waveformBufferRetained,actionProbes,heap:retired,cache},null,2));
  if(retained || waveformBufferRetained){
    const chunks=[],capture=({chunk})=>chunks.push(chunk);
    cdp.on('HeapProfiler.addHeapSnapshotChunk',capture);
    try{await cdp.send('HeapProfiler.takeHeapSnapshot',{reportProgress:false});}
    finally{cdp.off('HeapProfiler.addHeapSnapshotChunk',capture);}
    await writeFile(path.join(output,'retired.heapsnapshot'),chunks.join(''));
  }
  const check=(name,pass)=>{checks.push({name,pass:!!pass});if(!pass)throw new Error(name);};
  check('unchanged native launcher polls do not publish store updates',idleLauncher.pass);
  check('closed project source array is collectible',!retained);
  check('closed project waveform backing buffer is collectible',!waveformBufferRetained);
  check('retirement empties derived caches and queue',cache.waveformEntries===0&&cache.projectedEvents===0&&cache.active===0&&cache.queued===0);
  check('all viewport checkpoints respect cache and queue budgets',passes.every(p=>p.columns.every(c=>
    c.cache.waveformBytes<=32*1024*1024&&c.cache.projectedEvents<=65536&&c.cache.projectedClips<=128&&c.cache.active<=4&&c.cache.queued<=128)));
  const native=await page.evaluate(async()=>({startup:await window.__JUCE__.backend.getStartupDiagnostics(),
    telemetry:await window.__JUCE__.backend.getRealtimeAudioTelemetry()}));
  check('audio device remained closed',native.telemetry.audioDeviceStartCount===0&&native.telemetry.lastCallbackCounter===0);
  return {fixture,passes,checks,retiredHeap:retired.usedSize,native,
    classification:'diagnostic_only: fixed 2 x 688-position allocation samples with real peaks, offline device',deadlineQualification:'pending'};
}
