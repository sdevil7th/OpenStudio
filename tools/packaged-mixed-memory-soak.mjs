import { writeFile, appendFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { cacheSnapshot, installMixedFixture, primeRetiredActions } from './packaged-mixed-memory-review.mjs';

const execute = promisify(execFile);

/** Real elapsed-time endurance, not accelerated/fake timers. No device is opened.
 * Requests and frame diagnostics are bounded so the probe cannot grow the app's
 * heap indefinitely. Raw samples are streamed to disk outside the app process. */
export async function reviewMixedMemorySoak(page, cdp, output, media, minutes) {
  const durationMs = minutes * 60000;
  const checkpointMs = Math.min(300000, durationMs / 4);
  const resetMs = Math.min(1200000, Math.max(15000, durationMs / 3));
  const sampleMs = Math.min(60000, checkpointMs);
  const started = Date.now(), checkpoints = [], cycles = [], checks = [];
  let columns = 0, nextSample = started, nextCheckpoint = started + checkpointMs;
  let nextReset = started + resetMs, cycle = 0;
  await cdp.send('HeapProfiler.enable');
  const check = (name, pass) => {
    checks.push({ name, pass: !!pass });
    if (!pass) throw new Error(name);
  };
  const persist = async () => writeFile(path.join(output, 'soak-progress.json'), JSON.stringify({
    startedUTC: new Date(started).toISOString(), requestedMinutes: minutes, elapsedMs: Date.now()-started,
    columns, positions: columns*43, cycle, checkpoints, cycles, checks,
    deadlineQualification: 'pending'
  }, null, 2));
  const sample = async (label, collect = false) => {
    const before = await cdp.send('Runtime.getHeapUsage');
    if (collect) await cdp.send('HeapProfiler.collectGarbage');
    const heap = collect ? await cdp.send('Runtime.getHeapUsage') : before;
    const cache = await page.evaluate(cacheSnapshot);
    const dom = await cdp.send('Memory.getDOMCounters');
    const traffic = await page.evaluate(() => {
      const q=window.__packagedScroll;
      return { requests:q.requestCount??0, retainedRequestRecords:q.requests.length,
        distinctSources:q.requestSources?.size??0, completed:q.completed, active:q.active, maxActive:q.maxActive };
    });
    let processes;
    if (collect) {
      const { stdout } = await execute('powershell.exe', ['-NoProfile','-File',
        fileURLToPath(new URL('./sample-packaged-process-memory.ps1', import.meta.url)),
        '-ReportPath', path.join(output,'app.json')], { windowsHide:true, timeout:30000 });
      processes = JSON.parse(stdout.replace(/^\uFEFF/,''));
    }
    const value = {label,elapsedMs:Date.now()-started,cycle,columns,forcedGC:collect,
      heapBeforeGC:before.usedSize,heapUsed:heap.usedSize,embedderHeapUsed:heap.embedderHeapUsedSize,
      backingStorageSize:heap.backingStorageSize,
      dom,cache,traffic,processes};
    await appendFile(path.join(output,'soak-samples.jsonl'),JSON.stringify(value)+'\n');
    if (collect) checkpoints.push(value);
    if (cache.projectedClips>128 || cache.projectedEvents>65536 || cache.waveformBytes>32*1024*1024
      || cache.active>4 || cache.queued>128 || traffic.retainedRequestRecords>256)
      throw new Error(`Cache or diagnostic retention bound exceeded: ${label}`);
    await persist();
    console.log(JSON.stringify({label,elapsedMinutes:value.elapsedMs/60000,cycle,columns,
      heapMB:heap.usedSize/1e6,forcedGC:collect,privateMB:processes?.totalPrivateBytes/1e6}));
    return value;
  };
  const retire = async () => {
    const actionProbes=await page.evaluate(primeRetiredActions);
    await page.evaluate(cacheSnapshot,'probe-retirement');
    await page.evaluate(async()=>{
      const q=window.__packagedScroll;
      q.retiredTracks=new WeakRef(q.store.getState().tracks);
      q.store.setState({tracks:[],selectedClipIds:[],selectedClipId:null,selectedTrackIds:[],selectedTrackId:null,isModified:false});
      if(!await q.store.getState().newProject())throw new Error('Fixture reset was cancelled');
    });
    // Let the existing two-second waveform retry timers finish before asking
    // whether closed document data is still strongly retained.
    await page.waitForTimeout(2500);
    const retired=await sample(`retired-${cycle}`,true);
    const retained=await page.evaluate(()=>Boolean(window.__packagedScroll.retiredTracks.deref()));
    const waveformBufferRetained=await page.evaluate(()=>Boolean(window.__packagedScroll.retiredWaveformBuffer?.deref()));
    cycles.push({cycle,retiredHeap:retired.heapUsed,retiredTracksRetained:retained,waveformBufferRetained,actionProbes});
    check(`cycle ${cycle}: derived caches and queue retire`,retired.cache.projectedEvents===0
      && retired.cache.waveformEntries===0 && retired.cache.thumbnailIndices===0
      && retired.cache.active===0 && retired.cache.queued===0);
    await persist();
    // Keep an actual retention graph if the large source array survives reset.
    if (retained || waveformBufferRetained) {
      const chunks=[];const capture=({chunk})=>chunks.push(chunk);
      cdp.on('HeapProfiler.addHeapSnapshotChunk',capture);
      try { await cdp.send('HeapProfiler.takeHeapSnapshot',{reportProgress:false}); }
      finally { cdp.off('HeapProfiler.addHeapSnapshotChunk',capture); }
      await writeFile(path.join(output,`retired-${cycle}.heapsnapshot`),chunks.join(''));
    }
    check(`cycle ${cycle}: old document array is collectible`,!retained);
    check(`cycle ${cycle}: old waveform backing buffer is collectible`,!waveformBufferRetained);
  };
  await sample('empty',true);
  const fixture=await page.evaluate(installMixedFixture,media);
  await page.waitForTimeout(2000);
  await sample('loaded-0',true);
  const target=await page.locator('.timeline-canvas-viewport').boundingBox();
  await page.mouse.move(target.x+target.width*.65,target.y+100);
  const activeStarted=Date.now();
  // Sample only the opening minute, including freed objects, to identify churn
  // without keeping a two-hour allocation history inside the renderer.
  await cdp.send('HeapProfiler.startSampling',{samplingInterval:131072,
    includeObjectsCollectedByMajorGC:true,includeObjectsCollectedByMinorGC:true});
  let sampling=true;
  try {
    while(Date.now()-activeStarted<durationMs) {
      await page.evaluate(async column=>{
        const q=window.__packagedScroll;
        for(let row=0;row<256;row+=6) {
          q.store.getState().setScroll(column*24000,row*100);
          await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
          await new Promise(r=>setTimeout(r,35));
        }
      },columns%16);
      columns++;
      if(sampling && Date.now()-activeStarted>=Math.min(60000,durationMs)) {
        const {profile}=await cdp.send('HeapProfiler.stopSampling');sampling=false;
        await writeFile(path.join(output,'opening-allocations.heapprofile'),JSON.stringify(profile));
      }
      if(Date.now()>=nextReset && Date.now()-activeStarted<durationMs-5000) {
        await retire();cycle++;
        await page.evaluate(installMixedFixture,media);
        await page.waitForTimeout(1500);await sample(`loaded-${cycle}`,true);
        nextReset=Date.now()+resetMs;
      } else if(Date.now()>=nextSample) {
        const collect=Date.now()>=nextCheckpoint;
        await sample(`active-${columns}`,collect);
        if(collect)nextCheckpoint=Date.now()+checkpointMs;
        nextSample=Date.now()+sampleMs;
      }
    }
    await page.evaluate(()=>window.__packagedScroll.store.getState().setScroll(0,0));
    if(sampling) {
      const {profile}=await cdp.send('HeapProfiler.stopSampling');sampling=false;
      await writeFile(path.join(output,'opening-allocations.heapprofile'),JSON.stringify(profile));
    }
    await page.waitForTimeout(1000);
    await page.screenshot({path:path.join(output,'soak-settled.png')});
    await sample('final-loaded',true);
    await retire();
    const native=await page.evaluate(async()=>({startup:await window.__JUCE__.backend.getStartupDiagnostics(),
      telemetry:await window.__JUCE__.backend.getRealtimeAudioTelemetry()}));
    check('audio device remained closed',native.telemetry.audioDeviceStartCount===0 && native.telemetry.lastCallbackCounter===0);
    check('requested real elapsed duration completed',Date.now()-activeStarted>=durationMs);
    check('all samples respected derived cache and probe budgets',true);
    await persist();
    return {fixture,requestedMinutes:minutes,elapsedMs:Date.now()-activeStarted,columns,positions:columns*43,
      checkpoints,cycles,checks,native,classification:'diagnostic_only: real elapsed mixed UI endurance; native peaks, no playback graph or audio device',
      deadlineQualification:'pending'};
  } catch(error) {
    await writeFile(path.join(output,'soak-failure.json'),JSON.stringify({error:String(error),elapsedMs:Date.now()-started,columns,cycle},null,2));
    await persist();throw error;
  }
}
