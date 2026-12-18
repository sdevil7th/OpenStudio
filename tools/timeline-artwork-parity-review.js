// Browser canvas checks for the extracted renderer and batched grid. No app
// transport, devices or user media are used. Run in the isolated review session.
async page => {
  await page.addScriptTag({ type: 'module', content: `
    import { TimelineWaveform } from '/src/components/TimelineWaveform.tsx';
    import { TimelineGridLines } from '/src/components/TimelineGridLines.tsx';
    window.__artworkReview = { TimelineWaveform, TimelineGridLines };
  ` });
  await page.waitForFunction(() => Boolean(window.__artworkReview));
  return await page.evaluate(() => {
    const checks = [], qa = window.__artworkReview;
    const check = (name, pass) => { checks.push({ name, pass: !!pass }); if (!pass) throw new Error(name); };
    const props = { clip: { id: 'parity', startTime: 3, duration: 4, offset: 2, volumeDB: 0, fadeIn: 0, fadeOut: 0 },
      width: 400, clipHeight: 90, trackColor: '#4361ee', trackWaveformZoom: 1, pixelsPerSecond: 100,
      fileSR: 44100, cacheSpp: 441, alignedStartSample: 44100, peakScale: 1,
      waveformData: Array.from({ length: 600 }, (_,i) => ({ channels: [
        { min: -(i % 7 + 1) / 10, max: (i % 7 + 1) / 10 }, { min: -.2, max: .4 }] })),
      waveformScaleView: { verticalOffset: 0, spectrogramDbFloor: -60, spectrogramScale: 1 },
      visibleStartPx: 0, visibleEndPx: 400, isSpectral: false };
    const render = value => qa.TimelineWaveform.type(value).props.children;
    const wave = render(props);
    // Exact source window oracle: offset 2s, tile starting at 1s, one peak/pixel.
    check('trimmed 44.1 kHz stereo source maps to the correct peaks', wave.length === 2
      && wave[0].props.points.length === 1600
      && Math.abs(wave[0].props.points[1] - (25 - .3 * 18)) < 1e-9
      && Math.abs(wave[1].props.points[1] - (65 - .4 * 18)) < 1e-9);
    const faded = render({ ...props, clip: { ...props.clip, fadeIn: 1, fadeOut: 1, volumeDB: -6 } });
    check('fade and clip gain affect local geometry', faded[0].props.points[1] === 25
      && Math.abs(faded[0].props.points[201] - 25) < Math.abs(wave[0].props.points[201] - 25));
    const late = render({ ...props, alignedStartSample: 44100 * 4, visibleStartPx: 250, visibleEndPx: 300 });
    check('a tile starting inside a long clip retains source-time alignment', late[0].props.points[0] === 250
      && Math.abs(late[0].props.points[1] - (25 - .2 * 18)) < 1e-9 && late[0].props.points.length === 200);
    const cells = value => { const result = []; let color;
      render({ ...value, isSpectral: true })[0].props.sceneFunc({ setAttr(_key,v) { color=v; },
        fillRect(x,y,width,height) { result.push({ x,y,width,height,color }); } }); return result; };
    const ordinary = cells(props), changed = cells({ ...props,
      waveformScaleView: { verticalOffset: .5, spectrogramDbFloor: -40, spectrogramScale: 2 } });
    check('spectral scale, pan and dB floor remain effective and bounded', ordinary.length > 0 && changed.length > 0
      && changed.some((c,i) => c.y !== ordinary[i]?.y || c.color !== ordinary[i]?.color)
      && changed.every(c => c.y >= 5 && c.y + c.height <= 85));
    const boundary = cells({ ...props, visibleStartPx: 17, visibleEndPx: 39 });
    check('spectral final column cannot overpaint the visible clip edge', boundary.every(c => c.x >= 17 && c.x + c.width <= 39));
    const K = window.Konva, host = document.createElement('div');
    const stage = new K.Stage({ container: host, width: 140, height: 100 });
    try {
      const layer = new K.Layer(); stage.add(layer);
      const lines = [
        { x: 10, stroke: '#fff', strokeWidth: 1, opacity: .15 },
        { x: 30.25, stroke: '#fff', strokeWidth: .5, opacity: .08 },
        { x: 50.25, stroke: '#fff', strokeWidth: .5, opacity: .08 },
        { x: 70, stroke: '#10b981', strokeWidth: .75, opacity: .12, dash: [5,5] },
        { x: 90, stroke: '#10b981', strokeWidth: .75, opacity: .12, dash: [5,5] },
      ];
      for (const element of qa.TimelineGridLines({ lines, height: 100 })) layer.add(new K.Shape(element.props));
      layer.draw();
      const actual = layer.getCanvas().getContext().getImageData(0,0,140,100).data;
      layer.destroyChildren();
      for (const {x,...style} of lines) layer.add(new K.Line({ ...style, points: [x,0,x,100], listening: false }));
      layer.draw();
      const expected = layer.getCanvas().getContext().getImageData(0,0,140,100).data;
      let maxDelta = 0; for (let i=0;i<actual.length;i++) maxDelta = Math.max(maxDelta,Math.abs(actual[i]-expected[i]));
      check('batched solid and dashed grids match individual line pixels', maxDelta <= 1);
    } finally { stage.destroy(); }
    return { checks, nativeWebViewAndAudio: 'not_asserted' };
  });
}
