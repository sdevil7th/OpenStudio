import { reviewMixedMemory } from './packaged-mixed-memory-review.mjs';
import { reviewMixedMemorySoak } from './packaged-mixed-memory-soak.mjs';
import { reviewMixedAllocations } from './packaged-mixed-allocations.mjs';
import { createRequire } from 'node:module';
import { readFile, writeFile, mkdir, readdir } from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { checkPackagedScrolling } from './packaged-scrolling-behavior.mjs';
import { profilePackagedVertical } from './packaged-vertical-profile.mjs';
import { createUniqueMedia, installSessionFixture } from './packaged-session-fixtures.mjs';
import { profileSessionTour } from './packaged-session-tour.mjs';
import { checkLargeSession } from './packaged-session-behavior.mjs';
import { checkVerticalControls } from './packaged-vertical-behavior.mjs';
const require = createRequire(new URL('../frontend/package.json', import.meta.url));
const { chromium } = require('playwright');
const { TraceMap, originalPositionFor } = require('@jridgewell/trace-mapping');
const option = (key, fallback) => {
  const index = process.argv.indexOf(key);
  return index >= 0 ? process.argv[index + 1] : fallback;
};
const fixture = option('--session-fixture', 'shared');
const soakMinutes = Number(option('--memory-soak-minutes', '0'));
const allocationProfile = process.argv.includes('--allocation-profile');
if (!Number.isFinite(soakMinutes) || soakMinutes < 0 || soakMinutes > 720 || (soakMinutes > 0 && fixture !== 'mixed'))
  throw new Error('Invalid mixed memory soak duration');
const port = option('--port', '9337'), output = option('--output'), app = option('--app');
if (!output || !app) throw new Error('Expected --output and --app');
await mkdir(output, { recursive: true });
const webui = path.join(path.dirname(app), 'webui');
const assetNames = await readdir(path.join(webui, 'assets'));
const bridgeFile = assetNames.find(n => /^NativeBridge-.*\.js$/.test(n));
const mediaRoot = path.join(path.dirname(output), 'media');
await mkdir(mediaRoot, { recursive: true });
const media = Array.from({ length: 8 }, (_, i) => path.join(mediaRoot, `source-${i}.wav`));
// Real stereo PCM with a nonconstant envelope: identical source data, eight
// native cache keys. The fixture is not an audio-device or storage benchmark.
const sr = 48000, seconds = 390, frames = sr * seconds;
const header = Buffer.alloc(44); header.write('RIFF'); header.writeUInt32LE(36 + frames * 4, 4);
header.write('WAVEfmt ', 8); header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20);
header.writeUInt16LE(2, 22); header.writeUInt32LE(sr, 24); header.writeUInt32LE(sr * 4, 28);
header.writeUInt16LE(4, 32); header.writeUInt16LE(16, 34); header.write('data', 36); header.writeUInt32LE(frames * 4, 40);
const { open, link, stat } = await import('node:fs/promises');
try { await stat(media[0]); } catch {
  const file = await open(media[0], 'wx');
  try {
    await file.write(header);
    const second = Buffer.alloc(sr * 4);
    for (let i = 0; i < sr; i++) {
      const envelope = .4 + .2 * Math.sin(i / sr * Math.PI * 2);
      second.writeInt16LE(Math.round(Math.sin(i / sr * Math.PI * 440) * envelope * 30000), i * 4);
      second.writeInt16LE(Math.round(Math.sin(i / sr * Math.PI * 660) * envelope * 20000), i * 4 + 2);
    }
    for (let i = 0; i < seconds; i++) await file.write(second);
  } finally { await file.close(); }
}
for (const target of media.slice(1)) { try { await stat(target); } catch { await link(media[0], target); } }
const uniqueMedia = ['unique','mixed'].includes(fixture) ? await createUniqueMedia(path.join(path.dirname(output), 'independent-media')) : [];
let browser;
for (let attempt = 0; attempt < 100; attempt++) {
  try { browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`); break; }
  catch { await new Promise(resolve => setTimeout(resolve, 200)); }
}
if (!browser) throw new Error('Native WebView CDP endpoint unavailable');
const errors = [];
try {
  let page;
  for (let attempt = 0; attempt < 100; attempt++) {
    page = browser.contexts().flatMap(c => c.pages()).find(p => p.url().startsWith('https://juce.backend'));
    if (page) break;
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  if (!page) throw new Error('Packaged WebView page missing');
  page.on('pageerror', e => errors.push(e.message));
  await page.waitForSelector('[aria-label="Main workspace"]', { timeout: 30000 });
  await page.locator('[data-qa="app-startup-loading"]').waitFor({ state: 'hidden', timeout: 30000 });
  await page.waitForTimeout(2000);
  // Recovery is real user state. Close the reminder without dismissing,
  // restoring or importing any entry before sending input to the timeline.
  const later = page.getByRole('button', { name: 'Later', exact: true });
  if (await later.isVisible()) await later.click();
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
  const setup = await page.evaluate(async ({ media, bridgeFile, fixture, soakMinutes, allocationProfile }) => {
    const entry = document.querySelector('script[type="module"][src]').src;
    const exports = await import(entry);
    const store = Object.values(exports).find(v => typeof v?.getState === 'function' && Array.isArray(v.getState()?.tracks));
    if (!store) throw new Error('Packaged store export missing');
    const bridgeExports = await import(new URL(`./assets/${bridgeFile}`, location.href).href);
    const bridge = Object.values(bridgeExports).find(v => typeof v?.getWaveformPeaks === 'function');
    if (!bridge) throw new Error('Packaged bridge export missing');
    const qa = window.__packagedScroll = { store, bridge, requests: [], completed: 0, receivedPeaks: 0, active: 0, maxActive: 0 };
    if (fixture==='mixed' && (allocationProfile || soakMinutes>0)) {
      // Find the existing minified registry export by its stable action IDs.
      // Invoke only this identified factory, never arbitrary module exports.
      const candidates=Object.values(exports).filter(v=>typeof v==='function'
        && v.toString().includes('navigate.nextBoundary') && v.toString().includes('transport.play'));
      if(candidates.length!==1)throw new Error('Packaged action registry export missing or ambiguous');
      qa.getActions=candidates[0];
    }
    const original = bridge.getWaveformPeaks.bind(bridge);
    bridge.getWaveformPeaks = async (...args) => {
      const request = { file: args[0], time: performance.now(), pixels: args[3] };
      qa.requests.push(request); qa.active++; qa.maxActive = Math.max(qa.maxActive, qa.active);
      if (soakMinutes > 0 || allocationProfile) {
        qa.requestCount = (qa.requestCount ?? 0) + 1;
        qa.requestSources ??= new Set(); qa.requestSources.add(args[0]);
        if (qa.requests.length > 256) qa.requests.splice(0, qa.requests.length - 256);
      }
      try { const data = await original(...args); qa.completed++; qa.receivedPeaks += data.length; request.ms = performance.now() - request.time; request.length = data.length; return data; }
      finally { qa.active--; }
    };
    store.getState().addTrack({ id: 'template', name: 'Review template', type: 'audio', color: '#4361ee' });
    const template = store.getState().tracks.find(t => t.id === 'template');
    if (!template) throw new Error('Default track creation failed');
    const tracks = Array.from({ length: 256 }, (_, i) => ({ ...template, id: `review-${i}`, name: `Review track ${i + 1}`,
      clips: Array.from({ length: fixture === 'shared' ? 128 : 0 }, (_, j) => ({ id: `clip-${i}-${j}`, name: `Clip ${j}`, filePath: media[i % media.length],
        sampleRate: 48000, startTime: j * 3, offset: j * 3, duration: 2.5, volumeDB: 0, fadeIn: 0, fadeOut: 0, color: '#4361ee' })) }));
    store.setState({ tracks, selectedTrackId: null, selectedTrackIds: [], selectedClipIds: [], selectedClipId: null,
      showMixer: true, showGettingStarted: false, showPianoRoll: false, showPitchEditor: false, showMasterTrackInTCP: false,
      inputProfileOnboardingSeen: true, pixelsPerSecond: 100, scrollX: 0, scrollY: 0, trackHeight: 100,
      autoBackupEnabled: false, autoScrollDuringPlayback: false, projectRange: { start: 0, end: 384 },
      transport: { ...store.getState().transport, currentTime: 0, isPlaying: false, isRecording: false } });
    return { origin: location.origin, entry, tracks: tracks.length, clips: tracks.length * 128,
      viewport:{width:innerWidth,height:innerHeight,pixelRatio:devicePixelRatio} };
  }, { media, bridgeFile, fixture, soakMinutes, allocationProfile });
  if (fixture === 'mixed') {
    const result = allocationProfile ? await reviewMixedAllocations(page, cdp, output, uniqueMedia)
      : soakMinutes > 0 ? await reviewMixedMemorySoak(page, cdp, output, uniqueMedia, soakMinutes)
      : await reviewMixedMemory(page, cdp, output, uniqueMedia);
    Object.assign(setup, { mode:fixture, clips:result.fixture.audioClips+result.fixture.midiClips,
      midiEvents:result.fixture.midiEvents, independentSources:result.fixture.media });
    Object.assign(result, { setup, errors,
      appSha256:createHash('sha256').update(await readFile(app)).digest('hex'),
      entrySha256:createHash('sha256').update(await readFile(path.join(webui,'assets',setup.entry.split('/').at(-1)))).digest('hex') });
    await writeFile(path.join(output,'result.json'),JSON.stringify(result,null,2));
    if (errors.length) throw new Error('Uncaught mixed-session frontend errors');
  } else {
  let cold;
  if (fixture !== 'shared') {
    await cdp.send('Profiler.enable'); await cdp.send('Profiler.setSamplingInterval', { interval: 500 });
    await cdp.send('Profiler.start');
    Object.assign(setup, await page.evaluate(installSessionFixture, { mode: fixture, media: uniqueMedia }));
    cold = await page.evaluate(async () => {
      const start = performance.now(); await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      return { initialFramesMs: performance.now() - start };
    });
    await page.waitForTimeout(1800);
    const { profile } = await cdp.send('Profiler.stop');
    await writeFile(path.join(output, 'cold.cpuprofile'), JSON.stringify(profile));
  }
  if (fixture !== 'midi') await page.waitForFunction(() => window.__packagedScroll.completed >= 8, { timeout: 30000 });
  await page.waitForTimeout(1500);
  if (process.argv.includes('--vertical-profile') || fixture !== 'shared') {
    const target = await page.locator('.timeline-canvas-viewport').boundingBox();
    await page.mouse.move(target.x + target.width * .65, target.y + 100);
    await page.waitForTimeout(250);
  }
  const measure = async () => page.evaluate(async () => {
    const qa = window.__packagedScroll, store = qa.store;
    const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
    const summary = a => { a.sort((x,y)=>x-y); return { p50:a[Math.floor(a.length*.5)],p95:a[Math.floor(a.length*.95)],max:a.at(-1) }; };
    const result = {};
    for (const axis of ['horizontal', 'vertical']) {
      store.getState().setScroll(0,0); await frame();
      const sync = [], nextFrame = [], before = qa.requests.length;
      for (let i=0;i<48;i++) {
        const start = performance.now();
        store.getState().setScroll(axis === 'horizontal' ? 1000 + (i%24)*100 : 3400, axis === 'vertical' ? (i%24)*100 : 0);
        sync.push(performance.now()-start); await frame(); nextFrame.push(performance.now()-start);
      }
      await new Promise(resolve => setTimeout(resolve,500));
      result[axis] = { sync:summary(sync), nextFrame:summary(nextFrame), requests:qa.requests.length-before };
    }
    return result;
  });
  const runs = [];
  for (let i=0;i<3;i++) runs.push(await measure());
  await cdp.send('Profiler.enable'); await cdp.send('Profiler.setSamplingInterval', { interval:500 });
  await cdp.send('Profiler.start'); await measure(); const {profile} = await cdp.send('Profiler.stop');
  await writeFile(path.join(output,'scroll.cpuprofile'),JSON.stringify(profile));
  const maps = new Map(), counts = new Map();
  for (const node of profile.nodes) {
    const f=node.callFrame, file=f.url.split('/').at(-1); let label=`${f.functionName} ${file}:${f.lineNumber+1}`;
    if (assetNames.includes(file)) {
      if (!maps.has(file)) { try { maps.set(file,new TraceMap(JSON.parse(await readFile(path.join('frontend/debug-symbols/assets',file+'.map'),'utf8')))); } catch { maps.set(file,null); } }
      if (maps.get(file)) { const original=originalPositionFor(maps.get(file),{line:f.lineNumber+1,column:f.columnNumber}); label=`${original.name || f.functionName} ${original.source}:${original.line}`; }
    }
    counts.set(label,(counts.get(label)||0)+(node.hitCount||0));
  }
  const native = await page.evaluate(async () => ({ startup: await window.__JUCE__.backend.getStartupDiagnostics(), telemetry:await window.__JUCE__.backend.getRealtimeAudioTelemetry(),
    maxActive:window.__packagedScroll.maxActive, distinctSources:new Set(window.__packagedScroll.requests.map(r=>r.file)).size, requests:window.__packagedScroll.requests.length, completed:window.__packagedScroll.completed, receivedPeaks:window.__packagedScroll.receivedPeaks,
    scrollY:window.__packagedScroll.store.getState().scrollY, nativeScrollY:document.querySelector('.workspace').scrollTop }));
  const wheel = {};
  const viewport = await page.locator('.timeline-canvas-viewport').boundingBox();
  for (const axis of ['horizontal', 'vertical']) {
    await page.evaluate(() => window.__packagedScroll.store.getState().setScroll(0,0));
    await page.waitForTimeout(300);
    await page.mouse.move(viewport.x + viewport.width * .65, viewport.y + 100);
    await page.evaluate(() => {
      const qa=window.__packagedScroll; qa.wheelFrames=[]; qa.wheelRunning=true;
      let last=performance.now(); const tick=now=>{ if(!qa.wheelRunning)return; qa.wheelFrames.push(now-last);last=now;requestAnimationFrame(tick); };
      requestAnimationFrame(tick);
    });
    for(let i=0;i<36;i++) { await page.mouse.wheel(axis==='horizontal'?100:0,axis==='vertical'?75:0); await page.waitForTimeout(16); }
    wheel[axis] = await page.evaluate(() => {
      const qa=window.__packagedScroll;qa.wheelRunning=false;
      const a=qa.wheelFrames.slice(1).sort((x,y)=>x-y),s=qa.store.getState();
      return { frames:a.length,p50:a[Math.floor(a.length*.5)],p95:a[Math.floor(a.length*.95)],max:a.at(-1),
        scrollX:s.scrollX,scrollY:s.scrollY,nativeScrollY:document.querySelector('.workspace').scrollTop };
    });
    if ((axis === 'horizontal' ? wheel[axis].scrollX : wheel[axis].scrollY) < 100)
      throw new Error(`${axis} wheel did not move the timeline`);
    if (Math.abs(wheel[axis].scrollY - wheel[axis].nativeScrollY) > 1)
      throw new Error('Track headers and timeline did not scroll together');
  }
  await page.screenshot({path:path.join(output,'workspace.png')});
  await writeFile(path.join(output,'timing.json'),JSON.stringify({setup,runs,wheel,native,errors},null,2));
  const verticalProfile = process.argv.includes('--vertical-profile') ? await profilePackagedVertical(page, cdp, output) : undefined;
  if (native.telemetry.audioDeviceStartCount !== 0 || native.telemetry.lastCallbackCounter !== 0)
    throw new Error('UI diagnostic unexpectedly opened the audio device');
  const tour = fixture !== 'shared' ? await profileSessionTour(page, cdp, output) : undefined;
  const timingOnly = process.argv.includes('--timing-only');
  const verticalChecks = !timingOnly && process.argv.includes('--vertical-profile') ? await checkVerticalControls(page, output) : [];
  const checks = timingOnly ? [] : fixture !== 'shared' ? await checkLargeSession(page, fixture, uniqueMedia, output)
    : [...verticalChecks, ...await checkPackagedScrolling(page, cdp, media)];
  const result = { setup, cold, runs, wheel, tour, checks, checksPolicy:timingOnly?'not_run_timing_only':'required', verticalProfile, top:[...counts].sort((a,b)=>b[1]-a[1]).slice(0,40), native, errors,
    appSha256:createHash('sha256').update(await readFile(app)).digest('hex'),
    entrySha256:createHash('sha256').update(await readFile(path.join(webui,'assets',setup.entry.split('/').at(-1)))).digest('hex'),
    classification:'diagnostic_only: packaged WebView2 UI with native peaks, synthetic arrangement, offline device', deadlineQualification:'pending' };
  await writeFile(path.join(output,'result.json'),JSON.stringify(result,null,2));
  console.log(JSON.stringify({setup,runs,wheel,checks,top:result.top.slice(0,12),errors}));
  if (errors.length) throw new Error('Uncaught packaged frontend errors');
  }
} finally { await browser.close(); }
