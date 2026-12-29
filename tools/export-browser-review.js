// playwright-cli run-code --filename tools/export-browser-review.js
// Run once to prepare, snapshot the real UI, then run again. Simulated native
// replies only: no files, audio device, vendor editor or native WebView opens.
async (page) => {
  page.setDefaultTimeout(10000);
  if (!await page.evaluate(() => !!window.__exportReview)) {
    await page.setViewportSize({width:1440,height:1000});
    await page.locator('[data-qa="app-startup-loading"]').waitFor({state:'hidden'});
    const source=await (await page.request.get(new URL('/src/App.tsx',page.url()).href)).text();
    const moduleUrl=name=>source.match(new RegExp('from "([^" ]*'+name+'\\.ts[^" ]*)"'))?.[1];
    const storeUrl=moduleUrl('useDAWStore'),bridgeUrl=moduleUrl('NativeBridge');
    if(!storeUrl||!bridgeUrl)throw new Error('Application module identity missing');
    await page.addScriptTag({type:'module',content:`
      import {useDAWStore as store,createDefaultRenderDialogOptions} from ${JSON.stringify(storeUrl)};
      import {nativeBridge} from ${JSON.stringify(bridgeUrl)};
      import {advanceProjectEpoch} from '/src/utils/projectLifetime.ts';
      const qa=window.__exportReview={store,advanceProjectEpoch,calls:[],hold:false,release:null,failSecondary:false};
      nativeBridge.clearPitchPreviewRoutesForCorrectedSources=async()=>0;
      nativeBridge.clearAllPitchPreviewRoutes=async()=>true;
      nativeBridge.renderProject=async args=>{qa.calls.push(args);if(qa.hold)return new Promise(resolve=>qa.release=resolve);return !(qa.failSecondary&&args.format==='flac');};
      store.setState({tracks:[],renderQueue:[],showRenderQueue:false,showGettingStarted:false,inputProfileOnboardingSeen:true,
        showMixer:false,autoBackupEnabled:false,projectName:'Review: Mix',syncClipsWithBackend:async()=>{},
        renderDialogOptions:{...createDefaultRenderDialogOptions(),bounds:'custom',startTime:0,endTime:2,directory:'C:/Exports',fileName:'$project',dither:false},
        secondaryOutputEnabled:true,secondaryOutputFormat:'flac',secondaryOutputBitDepth:24,showRenderModal:true});
    `});
    await page.waitForFunction(()=>!!window.__exportReview);
    return {prepared:true,next:'Snapshot, then rerun.'};
  }
  const checks=[];const check=(name,pass)=>{checks.push({name,pass});if(!pass)throw new Error(name);};
  const dialog=page.getByRole('dialog').filter({has:page.getByRole('heading',{name:'Render to File'})});
  await dialog.getByRole('textbox',{name:'Export file name'}).fill('$project');
  check('resolved_filename_sanitizes_project_name',await dialog.getByText('Review_ Mix.wav',{exact:false}).count()>0);
  await dialog.getByRole('button',{name:'Add to Queue',exact:true}).click();
  check('queue_retains_settings',await page.evaluate(()=>window.__exportReview.store.getState().renderQueue[0]?.options.secondaryOutputFormat==='flac'));
  await page.evaluate(()=>window.__exportReview.store.getState().openRenderModal());
  await page.evaluate(()=>window.__exportReview.hold=true);
  await dialog.getByRole('button',{name:'Render 2 files',exact:true}).click();
  await page.waitForFunction(()=>window.__exportReview.calls.length===1&&!!window.__exportReview.release);
  await page.keyboard.press('Escape');
  check('running_export_keeps_dialog_open',await dialog.isVisible());
  await page.evaluate(()=>window.__exportReview.store.getState().executeRenderQueue());
  check('manual_and_queue_cannot_overlap',await page.evaluate(()=>window.__exportReview.calls.length===1));
  await page.evaluate(()=>{const qa=window.__exportReview;qa.advanceProjectEpoch();qa.release(true);qa.hold=false;});
  await page.getByText(/The project changed; the remaining exports were stopped/).waitFor();
  check('replacement_project_stops_secondary_output',await page.evaluate(()=>window.__exportReview.calls.length===1));
  check('retired_project_still_reports_completed_file',await page.getByText(/1 output file was rendered successfully/).count()>0);
  await page.getByRole('button',{name:'OK',exact:true}).click();
  await dialog.getByRole('button',{name:'Cancel',exact:true}).click();
  await page.evaluate(async()=>{
    const qa=window.__exportReview;qa.store.setState({renderQueue:[],showRenderQueue:true});qa.calls=[];qa.failSecondary=true;
    qa.store.getState().addToRenderQueue({...qa.store.getState().renderDialogOptions,projectName:'Review',secondaryOutputEnabled:true,secondaryOutputFormat:'flac',secondaryOutputBitDepth:24});
    await qa.store.getState().executeRenderQueue();
  });
  await page.getByText('1 saved',{exact:true}).waitFor();
  check('partial_queue_failure_reports_saved_output',await page.evaluate(()=>{
    const job=window.__exportReview.store.getState().renderQueue[0];return job.status==='error'&&job.completedFiles.length===1;
  }));
  for(const width of [1440,900,480]) {
    await page.setViewportSize({width,height:1000});
    const saved=page.getByText('1 saved',{exact:true});
    await saved.scrollIntoViewIfNeeded();
    check('saved_output_label_fits_'+width,await saved.evaluate(el=>{const r=el.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth&&r.height>0;}));
    await page.screenshot({path:'output/playwright/items1-8-export-queue-'+width+'.png'});
  }
  await page.getByRole('button',{name:'Close render queue',exact:true}).click();
  return {checks,overallPass:checks.every(c=>c.pass),nativeWebViewVendorEditorsHardwareAndListening:'not_asserted'};
}
