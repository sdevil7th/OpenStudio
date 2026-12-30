// Run with playwright-cli run-code --filename tools/large-session-browser-review.js.
// Development React + simulated bridge: timings are diagnostic, not WebView/hardware qualification.
async (page) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.addInitScript(() => {
    if (window.__largeSessionReview) return;
    localStorage.setItem('openstudio.inputProfiles.v1', JSON.stringify({ schemaVersion: 1,
      keyboardProfileId: 'openstudio', mouseProfileId: 'openstudio', onboardingSeen: true }));
    const qa = window.__largeSessionReview = { counts: {}, meterPaints: 0, requests: [], collecting: false };
    const names = new Set(['App', 'Timeline', 'MixerPanel', 'ChannelStrip', 'TrackHeader', 'PeakMeter', 'TrackActivityMeter', 'ChannelMeter']);
    const starts = new WeakMap();
    window.__REACT_DEVTOOLS_GLOBAL_HOOK__ = { supportsFiber: true, renderers: new Map(),
      inject(renderer) { this.renderers.set(1, renderer); return 1; },
      onCommitFiberRoot(_id, root) {
        const visit = node => { for (let f = node; f; f = f.sibling) {
          const name = f.type?.displayName || f.type?.name;
          if (names.has(name)) {
            if (qa.collecting && (f.flags & 1) && f.actualStartTime >= 0 && starts.get(f) !== f.actualStartTime)
              qa.counts[name] = (qa.counts[name] || 0) + 1;
            starts.set(f, f.actualStartTime);
            if (f.alternate) starts.set(f.alternate, f.actualStartTime);
          }
          if (f.child) visit(f.child);
        } };
        visit(root.current);
      }, onCommitFiberUnmount() {}, onPostCommitFiberRoot() {},
    };
    const clear = CanvasRenderingContext2D.prototype.fillRect;
    CanvasRenderingContext2D.prototype.fillRect = function (...args) {
      if (qa.collecting && this.canvas.width < 100 && args[0] === 0 && args[1] === 0 && args[2] === this.canvas.width && args[3] === this.canvas.height) qa.meterPaints++;
      return clear.apply(this, args);
    };
  });
  await page.goto('http://127.0.0.1:5183/?platform=windows&windowChrome=native');
  await page.locator('[data-qa="app-startup-loading"]').waitFor({ state: 'hidden', timeout: 30000 });
  const source = await (await page.request.get(new URL('/src/App.tsx', page.url()).href)).text();
  const moduleUrl = name => source.match(new RegExp('from "([^" ]*' + name + '\\.ts[^" ]*)"'))?.[1];
  const storeUrl = moduleUrl('useDAWStore'), bridgeUrl = moduleUrl('NativeBridge');
  if (!storeUrl || !bridgeUrl) throw new Error('Application modules missing');
  await page.addScriptTag({ type: 'module', content: `
    import { useDAWStore as store, createDefaultTrack } from ${JSON.stringify(storeUrl)};
    import { nativeBridge } from ${JSON.stringify(bridgeUrl)};
    const qa = window.__largeSessionReview;
    qa.store = store; qa.createDefaultTrack = createDefaultTrack;
    nativeBridge.getWaveformPeaks = async (file, spp, start, count, first = 0, last = -1) => {
      qa.requests.push({ file, spp, start, count, first, last });
      return Array.from({ length: Math.max(0, Math.min(count, Math.ceil(((last < 0 ? 48000 * 7200 : last) - start) / spp))) },
        () => ({ channels: [{ min: -0.3, max: 0.3 }, { min: -0.6, max: 0.6 }] }));
    };
    const tracks = Array.from({ length: 256 }, (_, i) => {
      const track = createDefaultTrack('large-' + i, 'Review track ' + (i + 1), '#4361ee', 'audio', []);
      track.clips = Array.from({ length: 128 }, (_, j) => ({ id: 'clip-' + i + '-' + j,
        name: 'Clip ' + j, filePath: 'review-' + (i % 8) + '.wav', sampleRate: 48000,
        startTime: j * 3, duration: 2.5, offset: j * 3, color: '#4361ee', volumeDB: 0, fadeIn: 0, fadeOut: 0 }));
      return track;
    });
    store.setState({ tracks, selectedTrackId: null, selectedTrackIds: [], selectedClipIds: [],
      showMixer: true, showGettingStarted: false, showPianoRoll: false, showPitchEditor: false,
      showMasterTrackInTCP: false, inputProfileOnboardingSeen: true, pixelsPerSecond: 100, scrollX: 0, scrollY: 0,
      trackHeight: 100, autoBackupEnabled: false, autoScrollDuringPlayback: false,
      projectRange: { start: 0, end: 384 }, meterLevels: {}, peakLevels: {}, clippingStates: {}, midiInputLevels: {},
      transport: { ...store.getState().transport, currentTime: 0, isPlaying: false, isRecording: false } });
  ` });
  await page.waitForFunction(() => window.__largeSessionReview.requests.length > 0);
  await page.waitForTimeout(1000);
  const result = await page.evaluate(async () => {
    const qa = window.__largeSessionReview, store = qa.store;
    const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
    const summarize = values => { const sorted = [...values].sort((a, b) => a - b);
      return { p50: sorted[Math.floor(sorted.length * .5)], p95: sorted[Math.floor(sorted.length * .95)], max: sorted.at(-1) }; };
    const measure = async (count, update) => {
      qa.counts = {}; qa.meterPaints = 0; qa.collecting = true;
      const costs = [], frames = [], before = qa.requests.length;
      for (let index = 0; index < count; index++) {
        const start = performance.now(); update(index); costs.push(performance.now() - start);
        await frame(); frames.push(performance.now() - start);
      }
      await frame(); qa.collecting = false;
      return { updates: count, updateMs: summarize(costs), nextFrameMs: summarize(frames),
        renders: { ...qa.counts }, meterPaints: qa.meterPaints, waveformRequests: qa.requests.length - before };
    };
    const refs = store.getState().tracks;
    const meters = await measure(24, i => {
      const level = .1 + (i % 3) * .1;
      const levels = Object.fromEntries(refs.map(t => [t.id, level]));
      store.getState().batchUpdateMeterLevels(levels, level, {}, false);
    });
    const tracksStable = store.getState().tracks === refs;
    const clock = await measure(60, i => store.getState().setCurrentTime(i / 60));
    const scroll = await measure(24, i => store.getState().setScroll(1000 + i * 100, 0));
    await new Promise(resolve => setTimeout(resolve, 500));
    const vertical = await measure(24, i => store.getState().setScroll(3400, i * 100));
    await new Promise(resolve => setTimeout(resolve, 500));
    const stage = window.Konva.stages.find(s => s.height() > 50 && s.container().closest('.timeline-container'));
    return { tracks: refs.length, clips: refs.reduce((n,t) => n + t.clips.length, 0), tracksStable,
      meters, clock, scroll, vertical, waveformCalls: qa.requests.length,
      stage: { width: stage?.width(), height: stage?.height(), shapes: stage?.find('Shape').length },
      timing: 'diagnostic_only', nativeWebViewAndHardware: 'not_asserted' };
  });
  await page.screenshot({ path: 'output/playwright/large-session-review.png' });
  await page.evaluate(result => { window.__largeSessionReview.result = result; }, { ...result, errors });
  if (!result.tracksStable || errors.length) throw new Error('Large-session state/browser contract failed');
  return { ...result, errors };
}
