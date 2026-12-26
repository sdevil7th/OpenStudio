import { checkDecorationRaster } from "./packaged-decoration-behavior.mjs";
// Runs after timing. Uses the packaged UI and real native bridge, with the
// diagnostic audio device disabled. Never restores or edits a user project.
export async function checkPackagedScrolling(page, cdp, media) {
  const checks = [];
  const check = (name, pass) => {
    checks.push({ name, pass: !!pass });
    if (!pass) throw new Error(name);
  };
  const hideHelp = page.getByRole('button', { name: 'Hide essential controls', exact: true });
  if (await hideHelp.isVisible()) await hideHelp.click();
  check('real native peak crop preserves stereo bins and exact source boundaries', await page.evaluate(async file => {
    const bridge = window.__packagedScroll.bridge, stride = 512, start = 144033, end = 264111;
    const aligned = Math.floor(start / stride) * stride;
    const old = await bridge.getWaveformPeaks(file, stride, 0, 4096, start, end);
    const cropped = await bridge.getWaveformPeaks(file, stride, aligned, Math.ceil((end-aligned)/stride), start, end);
    return cropped.length === Math.ceil((end-aligned)/stride) && cropped[0].channels.length === 2
      && JSON.stringify(cropped) === JSON.stringify(old.slice(aligned/stride))
      && cropped.some(p => p.channels.some(c => c.max > .1));
  }, media[0]));
  check('compact timeline peaks exactly match default bridge values and source bounds', await page.evaluate(async file => {
    const bridge=window.__packagedScroll.bridge, start=144033, end=264111, stride=512;
    const aligned=Math.floor(start/stride)*stride, count=Math.ceil((end-aligned)/stride);
    const legacy=await bridge.getWaveformPeaks(file,stride,aligned,count,start,end);
    const packed=await bridge.getWaveformPeaks(file,stride,aligned,count,start,end,true);
    return packed.kind==='packed' && packed.samples instanceof Float32Array
      && packed.length===legacy.length && packed.channels===2
      && legacy.every((peak,i)=>peak.channels.every((channel,ch)=>
        Object.is(channel.min,packed.samples[(i*2+ch)*2]) && Object.is(channel.max,packed.samples[(i*2+ch)*2+1])));
  },media[0]));
  await page.evaluate(async () => {
    const qa = window.__packagedScroll;
    await qa.bridge.addTrack('review-0');
    qa.store.getState().setScroll(0, 0);
  });
  await page.waitForTimeout(600);
  check('compact waveform polygons preserve Line raster at fractional translation', await page.evaluate(() => {
    const K=window.Konva, sources=K.stages.flatMap(s=>s.find('.clip-waveform')).slice(0,12);
    if(!sources.length)return false;
    const host=document.createElement('div'); host.style.cssText='position:fixed;left:-10000px;top:0'; document.body.append(host);
    const stage=new K.Stage({container:host,width:1440,height:160}), layer=new K.Layer(); stage.add(layer);
    try {
      for(const source of sources) {
        const points=[], vertex=(x,y)=>points.push(x,y);
        source.sceneFunc()({beginPath(){},moveTo:vertex,lineTo:vertex,closePath(){},fillStrokeShape(){}});
        if(points.length<8 || !points.every(Number.isFinite))return false;
        layer.add(source.clone({x:.25,y:.5})); layer.draw();
        const canvas=layer.getCanvas(), actual=canvas.getContext().getImageData(0,0,canvas.width,canvas.height).data;
        layer.destroyChildren();
        layer.add(new K.Line({points,x:.25,y:.5,closed:true,fill:source.fill(),stroke:source.stroke(),strokeWidth:1,
          opacity:.6,lineCap:'round',lineJoin:'round',perfectDrawEnabled:false,listening:false}));
        layer.draw(); const expected=canvas.getContext().getImageData(0,0,canvas.width,canvas.height).data;
        if(!actual.some(v=>v) || !actual.every((v,i)=>v===expected[i]))return false;
        layer.destroyChildren();
      }
      return true;
    } finally { stage.destroy(); host.remove(); }
  }));
  check('simple timeline shapes preserve pixels without redundant buffer checks', await page.evaluate(() => {
    const K=window.Konva, source=K.stages.find(s=>s.container().closest('.timeline-container'));
    const host=document.createElement('div');host.style.cssText='position:fixed;left:-10000px;top:0';document.body.append(host);
    const stage=new K.Stage({container:host,width:source.width(),height:source.height()});let count=0;
    try {
      for(const original of source.getLayers()) {
        const layer=original.clone();stage.add(layer);layer.draw();const c=layer.getCanvas();
        const actual=c.getContext().getImageData(0,0,c.width,c.height).data;
        for(const node of layer.find('Shape')) {
          if(!['Rect','Text','Line','Circle'].includes(node.getClassName()) || node.perfectDrawEnabled()!==false
            || (node.hasFill() && node.hasStroke()) || node.hasShadow())continue;
          node.perfectDrawEnabled(true);count++;
          if(node._useBufferCanvas())return false;
        }
        layer.draw();const expected=c.getContext().getImageData(0,0,c.width,c.height).data;
        if(!actual.every((v,i)=>v===expected[i]))return false;
        layer.destroy();
      }
      return count>20;
    }finally{stage.destroy();host.remove();}
  }));
  check('batched audio decoration preserves Rect pixels, opacity and narrow corners', await page.evaluate(checkDecorationRaster,'audio-background'));
  const fader = page.getByRole('slider', { name: /^Volume fader for Review track 1:/ });
  await fader.focus(); await fader.press('ArrowDown');
  check('keyboard fader edits refresh shared controls', await page.evaluate(() => {
    const s = window.__packagedScroll.store.getState();
    return Math.abs(s.tracks[0].volumeDB + .1) < 1e-6 && s.canUndo;
  }));
  check('fader retains focus across scroll updates', await page.evaluate(async () => {
    const qa = window.__packagedScroll, before = document.activeElement;
    for (let i=0;i<10;i++) { qa.store.getState().setScroll(i*30, 0); await new Promise(r=>requestAnimationFrame(r)); }
    return document.activeElement === before;
  }));
  await page.evaluate(() => window.__packagedScroll.store.getState().undo());
  await page.waitForTimeout(150);
  check('fader Undo refreshes its displayed value', Number(await fader.getAttribute('aria-valuenow')) === 0
    && await page.evaluate(() => window.__packagedScroll.store.getState().tracks[0].volumeDB === 0));
  const name = page.locator('[data-track-name-input="review-0"]').first();
  await name.fill('Renamed review track'); await name.press('Enter');
  check('track rename reaches the mixer', await page.getByRole('slider', { name: /^Volume fader for Renamed review track:/ }).count() === 1);
  await page.evaluate(() => window.__packagedScroll.store.getState().undo());
  await page.waitForTimeout(150);
  check('rename Undo refreshes both control surfaces', await name.inputValue() === 'Review track 1' && await fader.count() === 1);
  // Resize the actual embedded browser, then drag its scrollbar. Checking the
  // final geometry catches stale ResizeObserver widths as well as thumb drift.
  const thumb = page.locator('.timeline-container .cursor-grab');
  for (const width of [900, 480, 1440]) {
    await cdp.send('Emulation.setDeviceMetricsOverride', { width, height: 1000, deviceScaleFactor: 1, mobile: false });
    await page.evaluate(() => window.__packagedScroll.store.getState().setScroll(0, 0));
    await page.waitForTimeout(400);
    const box = await thumb.boundingBox(), track = await thumb.locator('..').boundingBox();
    await page.mouse.move(box.x + box.width/2, box.y + box.height/2);
    await page.mouse.down(); await page.mouse.move(track.x + track.width + 50, box.y + box.height/2, { steps: 8 }); await page.mouse.up();
    await page.waitForTimeout(200);
    const after = await thumb.boundingBox();
    check(`scrollbar follows resize and drag at ${width}px`, after.x >= track.x - 1
      && Math.abs(after.x + after.width - track.x - track.width) <= 2
      && await page.evaluate(() => window.__packagedScroll.store.getState().scrollX > 100));
  }
  await page.evaluate(() => window.__packagedScroll.store.getState().setScroll(25, 0));
  await page.waitForTimeout(400);
  const viewport = await page.locator('.timeline-canvas-viewport').boundingBox();
  await page.mouse.click(viewport.x + 380, viewport.y + 35);
  check('waveform remains selectable after cropped-tile scroll', await page.evaluate(() =>
    window.__packagedScroll.store.getState().selectedClipIds.includes('clip-0-1')));
  // Hold real responses across an actual document reset, deliberately reusing
  // the same clip/path identities. Completed old-document data must not paint.
  await page.evaluate(async () => {
    const qa = window.__packagedScroll, store = qa.store;
    qa.retirementTrack = { ...store.getState().tracks[0], clips: [store.getState().tracks[0].clips[0]] };
    store.setState({ tracks: [], selectedClipId: null, selectedClipIds: [] });
    if (!await store.getState().newProject()) throw new Error('Could not reset diagnostic document');
    qa.originalPeaks = qa.bridge.getWaveformPeaks.bind(qa.bridge);
    qa.pending = []; qa.active = 0; qa.maxActive = 0;
    qa.bridge.getWaveformPeaks = async (...args) => {
      qa.active++; qa.maxActive = Math.max(qa.maxActive, qa.active);
      const data = await qa.originalPeaks(...args);
      return new Promise(resolve => qa.pending.push(() => { qa.active--; resolve(data); }));
    };
    store.setState({ tracks: [qa.retirementTrack], pixelsPerSecond: 100, scrollX: 0, scrollY: 0 });
  });
  await page.waitForFunction(() => window.__packagedScroll.pending.length > 0);
  await page.evaluate(async () => {
    const qa = window.__packagedScroll;
    if (!await qa.store.getState().newProject()) throw new Error('Could not retire diagnostic document');
    qa.store.setState({ tracks: [qa.retirementTrack], pixelsPerSecond: 100, scrollX: 0, scrollY: 0 });
    for (const release of qa.pending.splice(0)) release();
  });
  await page.waitForFunction(() => window.__packagedScroll.pending.length > 0);
  check('retired native responses cannot repaint the replacement document', await page.evaluate(() => {
    const stage = window.Konva.stages.find(s => s.container().closest('.timeline-container'));
    return stage && stage.find('.clip-waveform').length === 0;
  }));
  check('delayed requests preserve the four-request bound', await page.evaluate(() => window.__packagedScroll.maxActive <= 4));
  await page.evaluate(() => {
    const qa = window.__packagedScroll; qa.bridge.getWaveformPeaks = qa.originalPeaks;
    for (const release of qa.pending.splice(0)) release();
  });
  await page.waitForFunction(() => window.Konva.stages.some(s =>
    s.container().closest('.timeline-container') && s.find('.clip-waveform').length > 0));
  check('replacement document publishes its own native waveform', true);
  check('shorter document realigns native controls and retires old waveform nodes', await page.evaluate(async () => {
    const store = window.__packagedScroll.store;
    store.getState().setScroll(0, 20000);
    await new Promise(r=>setTimeout(r,100));
    store.setState({ tracks: [], selectedTrackId: null, selectedTrackIds: [], selectedClipId: null, selectedClipIds: [] });
    await new Promise(r=>setTimeout(r,400));
    return store.getState().scrollY === 0 && document.querySelector('.workspace').scrollTop === 0
      && !document.querySelector('[data-track-name-input="review-0"]');
  }));
  return checks;
}
