// Run after large-session-browser-review.js; this preserves the fixture for the
// existing large-session-behavior-review.js retirement/meter/accessibility checks.
async page => {
  const checks = [];
  const check = (name, pass) => { checks.push({ name, pass: !!pass }); if (!pass) throw new Error(name); };
  await page.evaluate(() => window.__largeSessionReview.store.getState().setScroll(0, 0));
  await page.waitForTimeout(800);
  check('grid uses at most five batched paths', await page.evaluate(() => {
    const stage = window.Konva.stages.find(s => s.container().closest('.timeline-container'));
    return stage.find('.timeline-grid-lines').length > 0 && stage.find('.timeline-grid-lines').length <= 5;
  }));
  check('scroll translates reused stereo geometry without mutating source points', await page.evaluate(async () => {
    const qa = window.__largeSessionReview, stage = window.Konva.stages.find(s => s.container().closest('.timeline-container'));
    const waves = stage.find('Line').filter(n => n.closed() && n.opacity() === .6 && n.getAbsolutePosition().x === 300);
    if (waves.length < 2) return false;
    const first = waves[0], points = first.points(), position = first.getAbsolutePosition();
    qa.store.getState().setScroll(25, 0);
    await new Promise(resolve => setTimeout(resolve, 100));
    return first.getStage() === stage && first.points() === points
      && first.getAbsolutePosition().x === position.x - 25 && waves[1].points().length === points.length;
  }));
  check('clip gain invalidates waveform geometry and Undo restores it', await page.evaluate(async () => {
    const qa = window.__largeSessionReview, store = qa.store, stage = window.Konva.stages.find(s => s.container().closest('.timeline-container'));
    const wave = () => stage.find('Line').find(n => n.closed() && n.opacity() === .6 && n.getAbsolutePosition().x === 275);
    const before = [...wave().points()];
    store.getState().beginClipVolumeEdit('clip-0-1'); store.getState().setClipVolume('clip-0-1', -6);
    store.getState().commitClipVolumeEdit('clip-0-1');
    await new Promise(resolve => setTimeout(resolve, 100));
    const changed = wave().points().some((v,i) => v !== before[i]);
    await store.getState().undo();
    await new Promise(resolve => setTimeout(resolve, 100));
    return changed && wave().points().every((v,i) => Math.abs(v - before[i]) < 1e-9);
  }));
  const viewport = page.locator('.timeline-canvas-viewport');
  const rect = await viewport.boundingBox();
  await page.mouse.click(rect.x + 380, rect.y + 35);
  check('translated clip remains selectable through waveform', await page.evaluate(() => window.__largeSessionReview.store.getState().selectedClipIds.includes('clip-0-1')));
  await page.mouse.move(rect.x + 380, rect.y + 35);
  await page.mouse.down(); await page.mouse.move(rect.x + 480, rect.y + 35, { steps: 8 }); await page.mouse.up();
  await page.waitForTimeout(100);
  check('drag after scrolling creates undoable clip movement', await page.evaluate(async () => {
    const store = window.__largeSessionReview.store;
    const moved = store.getState().tracks[0].clips.find(c => c.id === 'clip-0-1').startTime !== 3;
    await store.getState().undo();
    return moved && store.getState().tracks[0].clips.find(c => c.id === 'clip-0-1').startTime === 3;
  }));
  await page.mouse.move(rect.x + 700, rect.y + 150);
  await page.mouse.wheel(0, 450);
  await page.waitForTimeout(200);
  check('vertical wheel keeps controls and timeline on the same scroll offset', await page.evaluate(() => {
    const state = window.__largeSessionReview.store.getState(), owner = document.querySelector('.workspace');
    return state.scrollY > 0 && Math.abs(owner.scrollTop - state.scrollY) < 2;
  }));
  await page.mouse.wheel(300, 0); await page.waitForTimeout(200);
  check('horizontal wheel moves viewport', await page.evaluate(() => window.__largeSessionReview.store.getState().scrollX > 25));
  // Stress a single hour-long clip: rendering remains bounded to the viewport,
  // and switching visual modes must retain the actual source/window and hit area.
  await page.evaluate(() => {
    const store = window.__largeSessionReview.store;
    store.setState({ tracks: store.getState().tracks.map((t,i) => i ? t : { ...t, spectralView: true,
      clips: [{ ...t.clips[0], duration: 3600, offset: 120 }] }), scrollX: 180000, scrollY: 0, selectedClipIds: [] });
  });
  await page.waitForTimeout(900);
  check('programmatic jump realigns native track controls', await page.evaluate(() =>
    document.querySelector('.workspace').scrollTop === 0 && window.__largeSessionReview.store.getState().scrollY === 0));
  check('hour-long spectral clip stays bounded and paints the visible source', await page.evaluate(() => {
    const stage = window.Konva.stages.find(s => s.container().closest('.timeline-container'));
    const shapes = stage.find('.clip-spectral-preview');
    if (shapes.length !== 1 || stage.find('Shape').length > 100) return false;
    const cells = [];
    shapes[0].sceneFunc()({ setAttr() {}, fillRect(...args) { cells.push(args); } }, shapes[0]);
    return cells.length > 0 && cells.length <= stage.width() * 8
      && cells.every(([x,,w]) => x >= 180000 && x + w <= 180000 + stage.width() + 1);
  }));
  await page.screenshot({ path: 'output/review/timeline-scrolling-20261114/long-spectral.png' });
  const retained = await page.evaluate(async () => {
    const qa = window.__largeSessionReview, store = qa.store;
    qa.retainedTracks = store.getState().tracks;
    store.getState().setScroll(0, 10000000);
    await new Promise(resolve => setTimeout(resolve, 150));
    const clamped = store.getState().scrollY < 10000000
      && Math.abs(document.querySelector('.workspace').scrollTop - store.getState().scrollY) < 2;
    store.setState({ tracks: [] });
    await new Promise(resolve => setTimeout(resolve, 150));
    const retired = store.getState().scrollY === 0 && document.querySelector('.workspace').scrollTop === 0;
    store.setState({ tracks: qa.retainedTracks }); delete qa.retainedTracks;
    return { clamped, retired };
  });
  check('out-of-range vertical navigation is clamped', retained.clamped);
  check('smaller document retires the old vertical offset', retained.retired);
  // Restore the fixture's first track and position for the existing checks.
  await page.evaluate(() => {
    const store = window.__largeSessionReview.store;
    store.setState({ tracks: store.getState().tracks.map((t,i) => i ? t : { ...t, spectralView: false,
      clips: Array.from({ length: 128 }, (_,j) => ({ ...t.clips[0], id: `clip-0-${j}`, name: `Clip ${j}`,
        duration: 2.5, offset: j * 3, startTime: j * 3 })) }), scrollX: 0, scrollY: 0 });
  });
  return { checks, nativeWebViewAndAudioContinuity: 'not_asserted' };
}
