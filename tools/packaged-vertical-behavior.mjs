export async function checkVerticalControls(page, output) {
  const checks = [];
  const check = (name, pass) => { checks.push({ name, pass:!!pass }); if (!pass) throw new Error(name); };
  const hideHelp = page.getByRole('button', { name:'Hide essential controls', exact:true });
  if (await hideHelp.isVisible()) await hideHelp.click();
  await page.evaluate(async () => {
    const qa=window.__packagedScroll;
    await qa.bridge.addTrack('review-0'); await qa.bridge.addTrack('review-1');
    qa.store.getState().setScroll(0,0);
  });
  await page.waitForTimeout(350);
  check('settled visible meters do not repaint during silence',await page.evaluate(async()=>{
    const proto=CanvasRenderingContext2D.prototype,original=proto.fillRect;let paints=0;
    proto.fillRect=function(...args){if(this.canvas.hasAttribute('data-meter-source'))paints++;return original.apply(this,args);};
    try{await new Promise(r=>setTimeout(r,350));return paints===0;}finally{proto.fillRect=original;}
  }));
  const name = page.locator('[data-track-name-input="review-0"]').first();
  await name.focus();
  check('track controls remain mounted and focused across vertical navigation', await page.evaluate(async () => {
    const qa=window.__packagedScroll, focused=document.activeElement;
    qa.store.getState().setScroll(0,2300); await new Promise(r=>setTimeout(r,150));
    return document.activeElement===focused && focused.isConnected && document.querySelectorAll('[data-track-id]').length>=256;
  }));
  await page.evaluate(() => window.__packagedScroll.store.getState().setScroll(0,0));
  await page.waitForTimeout(250);
  const row = page.locator('[data-track-id="review-0"]');
  let box=await row.boundingBox();
  await page.mouse.click(box.x+box.width-14,box.y+box.height-8,{button:'right'});
  const menu=page.getByRole('menu').last();
  await menu.waitFor({state:'visible'});
  check('track context menu remains above the isolated panel', await menu.evaluate(el=>{
    const box=el.getBoundingClientRect(), hit=document.elementFromPoint(box.x+10,box.y+10);
    return el.contains(hit);
  }));
  await page.keyboard.press('Escape');
  box=await row.boundingBox();
  await page.mouse.move(box.x+box.width-14,box.y+box.height-8); await page.mouse.down();
  await page.mouse.move(box.x+box.width+120,box.y+box.height+30,{steps:8});
  const overlay=page.locator('[data-track-drag-copy]');
  await overlay.waitFor({state:'visible'});
  check('track drag preview can cross the timeline above its controls',await overlay.evaluate(el=>{
    const box=el.getBoundingClientRect(),hit=document.elementFromPoint(box.x+10,box.y+10);
    return !el.closest('.track-control-panel') && el.contains(hit);
  }));
  await page.screenshot({path:`${output}/track-drag.png`});
  await page.keyboard.press('Escape'); await page.mouse.up();
  check('cancelled drag preserves track order',await page.evaluate(()=>window.__packagedScroll.store.getState().tracks[0].id==='review-0'));
  box=await row.boundingBox();
  const second=await page.locator('[data-track-id="review-1"]').boundingBox();
  await page.mouse.move(box.x+box.width-14,box.y+box.height-8); await page.mouse.down();
  await page.mouse.move(box.x+box.width-14,second.y+second.height-8,{steps:10}); await page.mouse.up();
  await page.waitForFunction(()=>window.__packagedScroll.store.getState().tracks[0].id==='review-1');
  await page.evaluate(()=>window.__packagedScroll.store.getState().undo());
  check('track sorting remains undoable after stack isolation',await page.evaluate(()=>window.__packagedScroll.store.getState().tracks[0].id==='review-0'));
  // Parent and child meters share one observation, but hidden meters must still
  // reveal current retained audio/clipping state without subscribing offscreen.
  await page.evaluate(()=>{
    const qa=window.__packagedScroll;
    // This is a display-state fixture. The hardware-free native engine's empty
    // meter events otherwise clear the injected clipping flag between frames.
    qa.meterFixtureValues={audio:.6,midi:0,clipping:true};
    const publish=()=>qa.store.getState().batchUpdateMeterLevels({'review-255':qa.meterFixtureValues.audio},.2,
      {'review-255':qa.meterFixtureValues.clipping},false,{'review-255':qa.meterFixtureValues.midi});
    publish();qa.meterFixture=setInterval(publish,30);
  });
  const last=page.getByRole('meter',{name:'Review track 256 meter: audio output',exact:true});
  check('offscreen meter retains cold subscription',await last.getAttribute('aria-valuenow')==='0');
  await last.evaluate(el=>{
    let host=el.parentElement;
    while(host && !(host.scrollWidth>host.clientWidth && /auto|scroll/.test(getComputedStyle(host).overflowX)))host=host.parentElement;
    if(!host)throw new Error('Mixer scroll owner missing');host.scrollLeft=host.scrollWidth;
  });
  await page.waitForFunction(()=>document.querySelector('[aria-label="Review track 256 meter: audio output"]')?.getAttribute('aria-valuenow')==='0.6');
  // Canvas painting is intentionally throttled; the accessible value updates
  // at React commit and can precede the first resumed drawing frame.
  await page.waitForFunction(()=>{
    const el=document.querySelector('[aria-label="Review track 256 meter: audio output"]');
    const pixel=el?.getContext('2d')?.getImageData(2,1,1,1).data;
    return el?.getAttribute('aria-valuenow')==='0.6' && pixel && pixel[0]>150 && pixel[1]<120;
  });
  // The predicate above observes both conditions in the same frame. A second
  // read can land between the fixture pulse and an offline native zero event.
  check('revealed meter receives retained level and draws clipping',true);
  await page.evaluate(()=>{
    const qa=window.__packagedScroll;
    qa.meterTrack=qa.store.getState().tracks.find(t=>t.id==='review-255');
    qa.store.setState({tracks:qa.store.getState().tracks.map(t=>t.id==='review-255'?{...t,type:'midi',armed:true}:t)});
    qa.meterFixtureValues={audio:0,midi:.8,clipping:false};
  });
  await page.waitForFunction(()=>document.querySelector('[aria-label="Review track 256 meter: MIDI input activity"]')?.getAttribute('aria-valuenow')==='0.8');
  check('shared visibility wakes MIDI input display',true);
  await page.evaluate(()=>{window.__packagedScroll.meterFixtureValues={audio:.25,midi:.8,clipping:false};});
  await page.waitForFunction(()=>document.querySelector('[aria-label="Review track 256 meter: audio output"]')?.getAttribute('aria-valuenow')==='0.25');
  check('audio still takes precedence over MIDI activity',true);
  await last.evaluate(el=>{
    let host=el.parentElement;while(host && !(host.scrollWidth>host.clientWidth && /auto|scroll/.test(getComputedStyle(host).overflowX)))host=host.parentElement;
    host.scrollLeft=0;
  });
  await page.waitForFunction(()=>document.querySelector('[aria-label="Review track 256 meter: audio output"]')?.getAttribute('aria-valuenow')==='0');
  check('hidden meter returns to a cold subscription',true);
  await page.evaluate(()=>{
    const qa=window.__packagedScroll;clearInterval(qa.meterFixture);
    qa.store.setState({tracks:qa.store.getState().tracks.map(t=>t.id==='review-255'?qa.meterTrack:t)});
    qa.store.getState().batchUpdateMeterLevels({'review-255':0},0,{},false,{});
  });
  return checks;
}
