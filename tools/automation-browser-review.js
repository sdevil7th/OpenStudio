// playwright-cli run-code --filename tools/automation-browser-review.js
// Run once to prepare the real UI with a simulated bridge; snapshot it, then
// run again for the checks. Does not open hardware or a native plugin editor.
async (page) => {
  page.setDefaultTimeout(10000);
  if (!await page.evaluate(() => !!window.__automationReview)) {
    await page.setViewportSize({width:1440,height:1000});
    await page.locator('[data-qa="app-startup-loading"]').waitFor({state:'hidden'});
    const source=await (await page.request.get(new URL('/src/App.tsx',page.url()).href)).text();
    const moduleUrl=name=>source.match(new RegExp('from "([^" ]*'+name+'\\.ts[^" ]*)"'))?.[1];
    const storeUrl=moduleUrl('useDAWStore'),bridgeUrl=moduleUrl('NativeBridge');
    if(!storeUrl||!bridgeUrl)throw new Error('Application module identity missing');
    await page.addScriptTag({type:'module',content:`
      import {useDAWStore as store,createDefaultTrack} from ${JSON.stringify(storeUrl)};
      import {nativeBridge} from ${JSON.stringify(bridgeUrl)};
      const qa=window.__automationReview={store,sets:[],clears:0,value:0};
      nativeBridge.getAutomationCurrentValue=async()=>qa.value;
      nativeBridge.setAutomationPreview=async(_id,_param,value)=>{qa.value=value;qa.sets.push(value);return true;};
      nativeBridge.clearAutomationPreviews=async()=>{qa.clears++;return true;};
      nativeBridge.punchAutomationPreviews=async()=>store.getState().transport.currentTime;
      nativeBridge.setAutomationWriteHold=async()=>true;
      nativeBridge.clearAutomationWriteHold=async()=>true;
      nativeBridge.setAutomationPoints=async()=>true;
      nativeBridge.replaceAutomationPointsInRange=async()=>true;
      nativeBridge.setAutomationMode=async()=>true;
      store.setState({tracks:[createDefaultTrack('review','Automation review','#4361ee','audio')],
        showGettingStarted:false,inputProfileOnboardingSeen:true,showMixer:false,autoBackupEnabled:false,
        metronomePracticeEnabled:true,
        transport:{...store.getState().transport,isPlaying:false,isRecording:false,currentTime:0},timeSelection:{start:1,end:2}});
      const lane=store.getState().addAutomationLane('review','volume','Review volume');qa.lane=lane;
      store.getState().applyAutomationEnvelopeEdit('review',lane,[{time:0,value:60/72},{time:12,value:60/72}],'Review baseline');
      store.setState({selectedAutomationTarget:{kind:'track',trackId:'review',laneId:lane},showEnvelopeManager:true,envelopeManagerTrackId:'review'});
    `});
    await page.waitForFunction(()=>!!window.__automationReview?.lane);
    return {prepared:true,next:'Take a snapshot, then rerun this file.'};
  }
  const checks=[];
  const check=(name,pass)=>{checks.push({name,pass});if(!pass)throw new Error(name);};
  const dialog=page.getByRole('dialog');
  await dialog.getByText('Audible Preview & Capture',{exact:true}).click();
  await dialog.getByRole('button',{name:'Audition selected envelope',exact:true}).click();
  await dialog.getByRole('slider',{name:'Preview Review volume'}).waitFor();
  await dialog.getByRole('slider',{name:'Preview Review volume'}).press('End');
  await page.waitForFunction(()=>window.__automationReview.value===12);
  check('keyboard_preview_updates_audition',await dialog.getByText('Preview is active; envelope points are unchanged.',{exact:true}).isVisible());
  await dialog.getByRole('button',{name:'Capture values',exact:true}).click();
  check('capture_does_not_mutate_curve',await page.evaluate(()=>window.__automationReview.store.getState().tracks[0].automationLanes[0].points.every(p=>p.value===60/72)));
  await dialog.getByRole('button',{name:'Commit captured range',exact:true}).click();
  await page.waitForFunction(()=>window.__automationReview.store.getState().automationCapturedPreview===null);
  check('range_commit_is_one_undoable_edit',await page.evaluate(()=>{
    const state=window.__automationReview.store.getState();state.undo();
    const restored=window.__automationReview.store.getState().tracks[0].automationLanes[0].points.every(p=>p.value===60/72);
    state.redo();const filled=window.__automationReview.store.getState().tracks[0].automationLanes[0].points.some(p=>p.time===1&&p.value===1);
    state.undo();return restored&&filled;
  }));
  await dialog.getByText('Writing & AutoJoin',{exact:true}).click();
  await dialog.getByRole('checkbox',{name:'AutoJoin latched controls'}).check();
  await page.evaluate(()=>{const {store}=window.__automationReview;store.setState({transport:{...store.getState().transport,isPlaying:true,currentTime:6}});});
  await dialog.getByRole('button',{name:'Audition selected envelope',exact:true}).click();
  await page.evaluate(()=>window.__automationReview.store.getState().setAutomationPreviewValue('review','volume',48/72));
  await dialog.getByRole('button',{name:'Punch Preview',exact:true}).click();
  await page.waitForFunction(()=>window.__automationReview.store.getState().automationPreviewSession?.phase==='writing');
  check('punch_keeps_ordinary_write_disarmed',await page.evaluate(()=>{
    const state=window.__automationReview.store.getState();return state.automationPreviewSession?.phase==='writing'&&!state.tracks[0].automationWriteEnabled;
  }));
  await page.evaluate(async()=>{
    const {store}=window.__automationReview;
    store.setState({transport:{...store.getState().transport,isPlaying:false,currentTime:6}});
    store.getState().endAutomationWriteSession(8);await store.getState().cancelAutomationPreview();
  });
  await page.waitForFunction(()=>document.querySelector('[role="dialog"]')?.textContent.includes('AutoJoin ready at 8.000 s'));
  check('native_stop_boundary_is_shown',true);
  check('autojoin_survives_no_intermediate_frame',await page.evaluate(async()=>{
    const {store}=window.__automationReview;
    if(!await store.getState().prepareAutomationAutoJoin(6))return false;
    store.setState({transport:{...store.getState().transport,isPlaying:false,currentTime:6}});
    store.getState().endAutomationWriteSession(8.5);
    return store.getState().automationJoinSession?.time===8.5&&store.getState().tracks[0].automationLanes[0].points.some(p=>p.time===8.5&&Math.abs(p.value-48/72)<1e-8);
  }));
  for(const width of [1440,900,480]) {
    await page.setViewportSize({width,height:1000});
    const fit=await dialog.evaluate(el=>[...el.querySelectorAll('button,input,select')].filter(e=>e.getBoundingClientRect().width>0).every(e=>{
      // A checkbox's enclosing label is its actual clickable target.
      const target=e.type==='checkbox' ? e.closest('label') ?? e : e;
      const r=target.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth&&r.width>=16&&r.height>=16;
    }));
    check('controls_fit_'+width,fit);
    await page.screenshot({path:'output/playwright/item6-automation-'+width+'.png'});
  }
  await dialog.getByRole('button',{name:'Audition selected envelope',exact:true}).click();
  await page.keyboard.press('Escape');
  await page.waitForFunction(()=>window.__automationReview.store.getState().automationPreviewSession===null);
  check('closing_dialog_cancels_preview',await page.evaluate(()=>window.__automationReview.clears>0));
  return {checks,overallPass:checks.every(c=>c.pass),nativeWebViewVendorEditorsHardwareAndListening:'not_asserted'};
}
