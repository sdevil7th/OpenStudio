// Run after large-session-browser-review.js in the same isolated CLI session.
async (page) => {
  const checks = [];
  const check = (name, value) => { checks.push({ name, pass: Boolean(value) }); if (!value) throw new Error(name); };
  const source = await (await page.request.get(new URL('/src/App.tsx', page.url()).href)).text();
  const bridgeUrl = source.match(/from "([^"]*NativeBridge\.ts[^"]*)"/)?.[1];
  const timeline = await (await page.request.get(new URL('/src/components/Timeline.tsx', page.url()).href)).text();
  const epochUrl = timeline.match(/from "([^"]*projectLifetime\.ts[^"]*)"/)?.[1];
  if (!bridgeUrl || !epochUrl) throw new Error('Review module identities unavailable');
  await page.addScriptTag({ type: 'module', content: `
    import { nativeBridge } from ${JSON.stringify(bridgeUrl)};
    import { advanceProjectEpoch } from ${JSON.stringify(epochUrl)};
    import { withWorkspaceRegionAvailability, workspaceRegionAvailable } from '/src/utils/workspaceNavigation.ts';
    Object.assign(window.__largeSessionReview, { nativeBridge, advanceProjectEpoch, withWorkspaceRegionAvailability, workspaceRegionAvailable });
  ` });
  const last = page.getByRole('meter', { name: 'Review track 256 meter: audio output', exact: true });
  check('offscreen meter does not subscribe to hot levels', await last.getAttribute('aria-valuenow') === '0');
  await last.evaluate(element => {
    let host = element.parentElement;
    while (host && !(host.scrollWidth > host.clientWidth && /auto|scroll/.test(getComputedStyle(host).overflowX))) host = host.parentElement;
    if (!host) throw new Error('Mixer scroll owner missing'); host.scrollLeft = host.scrollWidth;
  });
  await page.waitForFunction(() => document.querySelector('[aria-label="Review track 256 meter: audio output"]')?.getAttribute('aria-valuenow') === '0.30000000000000004');
  check('revealed meter reads the latest retained level', Number(await last.getAttribute('aria-valuenow')) > .29);
  const memoryBefore = await page.evaluate(() => performance.memory?.usedJSHeapSize ?? null);
  await page.evaluate(() => {
    const qa = window.__largeSessionReview;
    qa.resetCalls = [];
    qa.nativeBridge.resetMeterClip = async id => { qa.resetCalls.push(id); return true; };
    const audio = qa.createDefaultTrack('audio-check', 'Audio check', '#4361ee', 'audio', []);
    audio.clips = [{ id: 'check-clip', filePath: 'check.wav', name: 'Visible waveform', startTime: 0, duration: 30,
      offset: 20, sampleRate: 48000, color: '#4361ee', volumeDB: 0, fadeIn: 0, fadeOut: 0 }];
    const midi = qa.createDefaultTrack('midi-check', 'MIDI check', '#4361ee', 'midi', []); midi.armed = true;
    qa.advanceProjectEpoch();
    qa.store.setState({ tracks: [audio, midi], scrollX: 0, scrollY: 0, selectedClipIds: [], selectedClipId: null,
      selectedTrackId: audio.id, selectedTrackIds: [audio.id], projectRange: { start: 0, end: 30 } });
    qa.store.getState().batchUpdateMeterLevels({ [audio.id]: .4, [midi.id]: 0 }, .2, { [audio.id]: true }, false, { [midi.id]: .8 });
    for (const element of document.querySelectorAll('[aria-label="Mixer"] div'))
      if (element.scrollWidth > element.clientWidth && /auto|scroll/.test(getComputedStyle(element).overflowX)) element.scrollLeft = 0;
  });
  await page.waitForFunction(() => document.querySelector('[aria-label="MIDI check meter: MIDI input activity"]')?.getAttribute('aria-valuenow') === '0.8');
  check('armed MIDI input remains distinct from audio', await page.getByRole('meter', { name: 'MIDI check meter: MIDI input activity' }).getAttribute('data-meter-source') === 'midi_input');
  await page.getByRole('meter', { name: 'Audio check meter: audio output' }).click();
  check('clip reset retains native track identity', await page.evaluate(() => window.__largeSessionReview.resetCalls.includes('audio-check')));
  await page.evaluate(() => window.__largeSessionReview.store.getState().batchUpdateMeterLevels({ 'midi-check': .25 }, .2, {}, false, { 'midi-check': .9 }));
  await page.waitForFunction(() => document.querySelector('[aria-label="MIDI check meter: audio output"]')?.getAttribute('data-meter-source') === 'audio');
  check('real audio takes precedence over MIDI activity', true);
  const level = page.getByRole('textbox', { name: 'Volume in decibels for Audio check', exact: true });
  await level.fill('-6'); await level.press('Enter');
  await page.waitForFunction(() => window.__largeSessionReview.store.getState().tracks[0].volumeDB === -6);
  await page.evaluate(() => window.__largeSessionReview.store.getState().undo());
  await page.waitForFunction(() => window.__largeSessionReview.store.getState().tracks[0].volumeDB === 0);
  check('fader text edit and Undo preserve track data', true);
  for (const width of [1440, 900, 480]) {
    await page.setViewportSize({ width, height: 900 });
    await page.waitForTimeout(250);
    const geometry = await page.getByRole('meter', { name: 'Audio check meter: audio output' }).evaluate(el => {
      const r = el.getBoundingClientRect(), p = el.parentElement.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && r.left >= p.left - 1 && r.right <= p.right + 1 && r.bottom <= p.bottom + 2;
    });
    check(`meter geometry ${width}px`, geometry);
    await level.focus(); check(`level input remains keyboard reachable ${width}px`, await level.evaluate(el => el === document.activeElement));
    await page.screenshot({ path: `output/playwright/item2-meters-${width}.png` });
  }
  check('workspace availability observes insert/remove/inert synchronously', await page.evaluate(() => {
    const qa = window.__largeSessionReview, read = () => qa.withWorkspaceRegionAvailability(() => qa.workspaceRegionAvailable('review-probe'));
    const element = document.createElement('button'); element.dataset.workspaceRegion = 'review-probe'; element.textContent = 'Probe';
    const absent = !read(); document.body.append(element); const added = read(); element.inert = true;
    const inert = !read(); element.inert = false; const restored = read(); element.remove(); const removed = !read();
    return absent && added && inert && restored && removed;
  }));
  await page.setViewportSize({ width: 1440, height: 1000 });
  // Retire pending native requests across a document boundary. Same file and
  // clip IDs deliberately collide: old completions must not publish or clear new guards.
  await page.evaluate(() => {
    const qa = window.__largeSessionReview;
    qa.pending = []; qa.hold = true; qa.activeRequests = 0; qa.maximumActive = 0;
    qa.nativeBridge.getWaveformPeaks = (file, spp, start, count) => {
      qa.activeRequests++; qa.maximumActive = Math.max(qa.maximumActive, qa.activeRequests);
      const payload = Array.from({ length: count }, () => ({ channels: [{ min: -.8, max: .8 }] }));
      return new Promise(resolve => qa.pending.push(() => { qa.activeRequests--; resolve(payload); }));
    };
    qa.advanceProjectEpoch(); qa.store.setState({ tracks: [...qa.store.getState().tracks] });
  });
  await page.waitForFunction(() => window.__largeSessionReview.pending.length > 0);
  const callsBefore = await page.evaluate(() => window.__largeSessionReview.pending.length);
  await page.evaluate(() => {
    const qa = window.__largeSessionReview;
    qa.advanceProjectEpoch(); qa.store.setState({ tracks: [...qa.store.getState().tracks] });
    const old = qa.pending.splice(0); for (const resolve of old) resolve();
  });
  await page.waitForFunction(() => window.__largeSessionReview.pending.length > 0);
  const stale = await page.evaluate(() => {
    const stage = window.Konva.stages.find(s => s.container().closest('.timeline-container'));
    return stage?.find('Line').filter(n => n.closed() && n.opacity() === .6).length ?? 0;
  });
  check('retired document replies cannot repaint old waveforms', stale === 0);
  check('waveform queue keeps four-request pressure bound', await page.evaluate(() => window.__largeSessionReview.maximumActive <= 4));
  await page.evaluate(() => { const qa = window.__largeSessionReview; for (const resolve of qa.pending.splice(0)) resolve(); });
  await page.waitForFunction(() => {
    const stage = window.Konva.stages.find(s => s.container().closest('.timeline-container'));
    return stage?.find('Line').some(n => n.closed() && n.opacity() === .6);
  });
  check('current document replies restore waveforms', callsBefore > 0);
  await page.evaluate(() => {
    const qa = window.__largeSessionReview; qa.advanceProjectEpoch();
    qa.store.setState({ tracks: [], selectedTrackIds: [], selectedTrackId: null, selectedClipIds: [], selectedClipId: null });
    qa.meterPaints = 0; qa.collecting = true;
  });
  await page.waitForTimeout(500);
  const cleanup = await page.evaluate(() => { const qa = window.__largeSessionReview; qa.collecting = false;
    return { paints: qa.meterPaints, meters: document.querySelectorAll('[role="meter"]').length }; });
  check('retired tracks leave no meter nodes or drawing loops', cleanup.meters === 0 && cleanup.paints < 50);
  const client = await page.context().newCDPSession(page);
  await client.send('HeapProfiler.collectGarbage'); await client.detach();
  const memoryAfter = await page.evaluate(() => performance.memory?.usedJSHeapSize ?? null);
  return { checks, memory: { beforeDocumentRetirement: memoryBefore, afterRetirementAndGC: memoryAfter, classification: 'diagnostic_only' },
    bridge: 'simulated', nativeWebViewAndHardware: 'not_asserted' };
}
