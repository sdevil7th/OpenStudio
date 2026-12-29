import { checkDecorationRaster } from "./packaged-decoration-behavior.mjs";
export async function checkLargeSession(page, mode, media, output) {
  const checks = [];
  const check = (name, pass) => { checks.push({name, pass:!!pass}); if (!pass) throw new Error(name); };
  check('bounded native request concurrency', await page.evaluate(() => window.__packagedScroll.maxActive <= 4));
  if (mode === 'unique') {
    check('tour visits hundreds of independent sources and receives real peaks', await page.evaluate(() => {
      const q = window.__packagedScroll;
      return new Set(q.requests.filter(r=>r.length>0).map(r=>r.file)).size >= 700 && q.active === 0;
    }));
    await page.evaluate(()=>window.__packagedScroll.store.getState().setScroll(0,0));
    await page.waitForFunction(()=>{
      const stage=window.Konva.stages.find(s=>s.container().closest('.timeline-container'));
      return stage && !stage.find('Text').some(n=>n.text().startsWith('Loading waveform'))
        && stage.find('.clip-waveform').length > 0;
    });
    check('settled viewport replaces loading placeholders with native waveforms',true);
    await page.screenshot({path:`${output}/settled-workspace.png`});
    check('native mono/stereo and 44.1/48 kHz trim queries retain exact boundaries', await page.evaluate(async media => {
      const bridge = window.__packagedScroll.bridge;
      for (const source of media.slice(0,4)) {
        const start = Math.round(source.sampleRate * .125), end = Math.round(source.sampleRate * 2.625), spp = 256;
        const aligned = Math.floor(start/spp)*spp;
        const old = await bridge.getWaveformPeaks(source.file,spp,0,1024,start,end);
        const crop = await bridge.getWaveformPeaks(source.file,spp,aligned,Math.ceil((end-aligned)/spp),start,end);
        if (crop.length !== Math.ceil((end-aligned)/spp) || crop[0]?.channels.length !== source.channels
          || JSON.stringify(crop) !== JSON.stringify(old.slice(aligned/spp))
          || !crop.some(p=>p.channels.some(c=>c.max>.1))) return false;
      }
      return true;
    },media));
  } else {
    await page.evaluate(() => window.__packagedScroll.store.getState().setScroll(0,0));
    await page.waitForTimeout(400);
    // Exercise the per-track selector without opening or sending to a device.
    await page.evaluate(() => {
      const q = window.__packagedScroll;
      q.routeBefore = q.store.getState().tracks[0];
      q.store.setState({ tracks: q.store.getState().tracks.map((track, i) => i ? track
        : { ...track, midiChannel: 7, midiOutputDevice: '__review_missing_output__' }) });
    });
    const midiRow = page.locator('[data-track-id="review-0"]');
    await page.waitForFunction(() => document.querySelector('[data-track-id="review-0"] select[title="Channel: 7"]')?.value === '7');
    check('MIDI selector refreshes changed channel and preserves unavailable output',
      await midiRow.locator('select').evaluateAll(selects => selects.some(s => s.value === '__review_missing_output__'
        && s.selectedOptions[0].disabled)));
    await page.evaluate(() => {
      const q = window.__packagedScroll;
      q.store.setState({ tracks: q.store.getState().tracks.map((track, i) => i ? track : q.routeBefore) });
      delete q.routeBefore;
    });
    await page.waitForFunction(() => document.querySelector('[data-track-id="review-0"] select[title="No MIDI output"]')?.value === '');
    check('MIDI selector refreshes restored routing', true);
    check('one batched thumbnail per visible MIDI clip', await page.evaluate(() => {
      const stages = window.Konva.stages, shapes=stages.flatMap(s=>s.find('.timeline-midi-thumbnail'));
      return shapes.length > 0 && shapes.length < 30 && stages.flatMap(s=>s.find('Shape')).length < 300;
    }));
    check('batched notes preserve rectangle raster, translation and per-note opacity', await page.evaluate(() => {
      const K=window.Konva, source=K.stages.flatMap(s=>s.find('.timeline-midi-thumbnail'))[0], rects=[];
      let color;
      source.sceneFunc()({setAttr:(k,v)=>{if(k==='fillStyle')color=v;},fillRect:(...r)=>rects.push(r)});
      const host=document.createElement('div'); host.style.cssText='position:fixed;left:-10000px;top:0'; document.body.append(host);
      const stage=new K.Stage({container:host,width:1200,height:120}), layer=new K.Layer(); stage.add(layer);
      try {
        layer.add(source.clone({x:.25,y:.5})); layer.draw();
        const actual=layer.getCanvas().getContext().getImageData(0,0,layer.getCanvas().width,layer.getCanvas().height).data;
        layer.destroyChildren();
        for(const [x,y,width,height] of rects) layer.add(new K.Rect({x:x+.25,y:y+.5,width,height,fill:color,opacity:source.opacity(),listening:false}));
        layer.draw(); const expected=layer.getCanvas().getContext().getImageData(0,0,layer.getCanvas().width,layer.getCanvas().height).data;
        return rects.length > 20 && actual.every((v,i)=>Math.abs(v-expected[i])<=1);
      } finally { stage.destroy(); host.remove(); }
    }));
    check('batched MIDI frame preserves Rect pixels, selected/muted caps and narrow corners', await page.evaluate(checkDecorationRaster,'midi-frame'));
    // An edited note changes its relative height; Undo must restore the cached
    // preview even when the clip ID is reused. Also exercise an offset loop.
    await page.evaluate(() => {
      const q=window.__packagedScroll, s=q.store.getState(), t=s.tracks[0];
      const events=[{type:'noteOn',timestamp:0,note:60,velocity:100,channel:1},
        {type:'noteOff',timestamp:.75,note:60,velocity:0,channel:1},
        {type:'noteOn',timestamp:1,note:72,velocity:100,channel:2},
        {type:'noteOff',timestamp:1.5,note:72,velocity:0,channel:2}];
      q.store.setState({tracks:[{...t,midiClips:[{...t.midiClips[0],events,duration:4,offset:.5,sourceLength:2,loopLength:2,loopEnabled:true}]}],scrollX:0,scrollY:0});
      q.readBars=()=>{const shape=window.Konva.stages.flatMap(s=>s.find('.timeline-midi-thumbnail'))[0];const bars=[];
        shape?.sceneFunc()({setAttr:()=>{},fillRect:(...r)=>bars.push(r)});return bars;};
    });
    await page.waitForTimeout(250);
    check('trimmed loop thumbnails preserve clipped and repeated note times',await page.evaluate(()=>{
      const bars=window.__packagedScroll.readBars();
      return JSON.stringify(bars.map(r=>[r[0],r[2]]))===JSON.stringify([[0,25],[50,50],[150,75],[250,50],[350,50]]);
    }));
    // Actual UI selection continues through the clip hit target.
    const viewport=await page.locator('.timeline-canvas-viewport').boundingBox();
    await page.mouse.click(viewport.x+100,viewport.y+40);
    check('MIDI clip remains selectable over preview notes',await page.evaluate(()=>window.__packagedScroll.store.getState().selectedClipIds.includes('midi-0-0')));
    await page.evaluate(async ()=>{const q=window.__packagedScroll;
      await q.bridge.addTrack('review-0');
      q.store.setState({pianoRollTrackId:'review-0'});
      q.beforeBars=q.readBars();q.store.getState().transposeMIDINotes('midi-0-0',2);});
    await page.waitForTimeout(200);
    check('MIDI edit replaces cached source events and is undoable',await page.evaluate(()=>{
      const s=window.__packagedScroll.store.getState();return s.tracks[0].midiClips[0].events[0].note===62 && s.canUndo;
    }));
    await page.evaluate(()=>window.__packagedScroll.store.getState().undo());
    await page.waitForTimeout(200);
    check('Undo restores original MIDI data and thumbnail',await page.evaluate(()=>{
      const q=window.__packagedScroll;return q.store.getState().tracks[0].midiClips[0].events[0].note===60
        && JSON.stringify(q.readBars())===JSON.stringify(q.beforeBars);
    }));
    await page.evaluate(()=>window.__packagedScroll.store.getState().setMIDIClipSourceWindow('midi-0-0',{offset:1}));
    await page.waitForTimeout(200);
    check('source-window edit refreshes cached note placement',await page.evaluate(()=>{
      const bars=window.__packagedScroll.readBars();
      return JSON.stringify(bars.map(r=>[r[0],r[2]]))===JSON.stringify([[0,50],[100,75],[200,50],[300,75]]);
    }));
    await page.evaluate(()=>window.__packagedScroll.store.getState().undo());
    await page.waitForTimeout(200);
    check('source-window Undo restores clipped loop preview',await page.evaluate(()=>{
      const q=window.__packagedScroll;return JSON.stringify(q.readBars())===JSON.stringify(q.beforeBars);
    }));
  }
  return checks;
}
