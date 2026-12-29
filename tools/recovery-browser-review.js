// Run with playwright-cli once to prepare, inspect a snapshot, then run again.
// All native replies are simulated; this never restores files or installs updates.
async (page) => {
  page.setDefaultTimeout(10000);
  if (!await page.evaluate(() => !!window.__recoveryReview)) {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.locator('[data-qa="app-startup-loading"]').waitFor({ state: 'hidden' });
    const source = await (await page.request.get(new URL('/src/App.tsx', page.url()).href)).text();
    const moduleUrl = name => source.match(new RegExp('from "([^" ]*' + name + '\\.ts[^" ]*)"'))?.[1];
    const storeUrl = moduleUrl('useDAWStore'), bridgeUrl = moduleUrl('NativeBridge');
    const panelUrl = source.match(/from "([^"]*AppUpdatePanel\.tsx[^"]*)"/)?.[1];
    const panelSource = panelUrl ? await (await page.request.get(new URL(panelUrl, page.url()).href)).text() : '';
    const updatesUrl = panelSource.match(/from "([^"]*appUpdateStore\.ts[^"]*)"/)?.[1];
    if (!storeUrl || !bridgeUrl || !updatesUrl) throw new Error('Application module identity missing');
    await page.addScriptTag({ type: 'module', content: `
      import {useDAWStore as store} from ${JSON.stringify(storeUrl)};
      import {nativeBridge} from ${JSON.stringify(bridgeUrl)};
      import {useAppUpdateStore as updates} from ${JSON.stringify(updatesUrl)};
      const qa = window.__recoveryReview = {store, updates, replies:[], restoreCalls:[], installCalls:0,
        hold:false, dismissOK:true, restoreOK:false, restoreReply:null, holdRestore:false};
      qa.entry = name => ({id:name,path:'C:/Recovery/'+name+'.osproj',projectName:name,
        sourcePath:'C:/Sessions/A long project folder with spaces/Interrupted guitar session.osproj',savedAt:1794570000000});
      qa.discover = () => window.dispatchEvent(new Event('openstudio:discover-recovery'));
      nativeBridge.discoverProjectRecovery = async () => qa.hold ? new Promise(resolve => qa.replies.push(resolve)) : [qa.entry('Interrupted session')];
      nativeBridge.workRecovery = async () => [];
      nativeBridge.dismissProjectRecovery = async () => qa.dismissOK;
      nativeBridge.installDownloadedUpdate = async () => {++qa.installCalls;return {status:'cancelled',message:'Simulated cancellation'};};
      store.setState({showGettingStarted:false,inputProfileOnboardingSeen:true,autoBackupEnabled:false,
        isModified:false,isProjectLoading:false,automationRecoveryBusy:false,projectRestoreError:'',
        requestOpenProject:async (path,options) => {qa.restoreCalls.push({path,options});
          return qa.holdRestore ? new Promise(resolve => qa.restoreReply=resolve) : qa.restoreOK;}});
      updates.setState({automatic:false});
      qa.discover();
    ` });
    await page.getByRole('heading', { name: 'Recover an interrupted session' }).waitFor();
    return { prepared: true, next: 'Snapshot the dialog, then run again.' };
  }
  const checks = [];
  const check = (name, pass) => { checks.push({ name, pass }); if (!pass) throw new Error(name); };
  const dialog = page.getByRole('dialog').filter({ has: page.getByRole('heading', { name: 'Recover an interrupted session' }) });
  await page.evaluate(() => { const q=window.__recoveryReview;q.hold=true;q.discover();q.discover(); });
  await page.waitForFunction(() => window.__recoveryReview.replies.length === 2);
  await page.evaluate(() => { const q=window.__recoveryReview;q.replies[1]([q.entry('Newest discovery')]); });
  await dialog.getByText('Newest discovery', { exact: true }).waitFor();
  await page.evaluate(() => { const q=window.__recoveryReview;q.replies[0]([q.entry('Stale discovery')]);q.replies=[]; });
  check('latest_discovery_owns_dialog', await dialog.getByText('Newest discovery', { exact: true }).isVisible()
    && await dialog.getByText('Stale discovery', { exact: true }).count() === 0);
  await page.evaluate(() => window.__recoveryReview.dismissOK=false);
  await dialog.getByRole('button', {name:'Dismiss reminder',exact:true}).click();
  await dialog.getByRole('alert').waitFor();
  check('failed_dismiss_retains_recovery', await dialog.getByText('Newest discovery', {exact:true}).isVisible());
  await page.evaluate(() => {const q=window.__recoveryReview;q.dismissOK=true;q.discover();});
  await page.waitForFunction(() => window.__recoveryReview.replies.length === 1);
  await dialog.getByRole('button', {name:'Dismiss reminder',exact:true}).click();
  await dialog.waitFor({state:'hidden'});
  await page.evaluate(() => {const q=window.__recoveryReview;q.replies.shift()([q.entry('Resurrected reminder')]);q.hold=false;q.discover();});
  await dialog.getByText('Interrupted session', {exact:true}).waitFor();
  check('dismiss_retires_older_discovery', await dialog.getByText('Resurrected reminder', {exact:true}).count() === 0);
  await dialog.getByRole('checkbox').check();
  await page.evaluate(() => window.__recoveryReview.holdRestore=true);
  await dialog.getByRole('button', {name:'Restore copy',exact:true}).click();
  await page.waitForFunction(() => !!window.__recoveryReview.restoreReply);
  await page.keyboard.press('Escape');
  check('restore_keeps_dialog_owned_until_reply', await dialog.isVisible()
    && await dialog.getByRole('button', {name:'Restore copy',exact:true}).isDisabled());
  await page.evaluate(() => {const q=window.__recoveryReview;q.hold=true;q.discover();});
  check('busy_restore_ignores_rediscovery', await page.evaluate(() => window.__recoveryReview.replies.length === 0));
  await page.evaluate(() => {const q=window.__recoveryReview;q.restoreReply(false);q.holdRestore=false;q.hold=false;});
  await dialog.getByRole('alert').filter({hasText:'Recovery could not be opened'}).waitFor();
  check('rejected_restore_remains_retryable', await dialog.getByRole('button', {name:'Restore copy',exact:true}).isEnabled());
  check('troubleshooting_choice_reaches_restore', await page.evaluate(() => {
    const options=window.__recoveryReview.restoreCalls[0].options;return options.recoveryCopy && options.bypassFX;
  }));
  for (const width of [1440,900,480]) {
    await page.setViewportSize({width,height:1000});
    const button=dialog.getByRole('button', {name:'Restore copy',exact:true});
    await button.scrollIntoViewIfNeeded();await button.focus();
    check('recovery_controls_fit_'+width, await button.evaluate(el => {
      const r=el.getBoundingClientRect();return document.activeElement===el&&r.left>=0&&r.right<=innerWidth&&r.height>=24;
    }));
    await page.screenshot({path:'output/playwright/item8-recovery-'+width+'.png'});
  }
  await page.evaluate(() => window.__recoveryReview.restoreOK=true);
  await dialog.getByRole('button', {name:'Restore copy',exact:true}).click();
  await dialog.waitFor({state:'hidden'});
  check('successful_restore_closes_dialog', true);
  await page.evaluate(() => {
    const q=window.__recoveryReview;q.store.setState({projectRestoreError:'Recovery incomplete'});
    q.updates.getState().acceptStatus({status:'download-ready',message:'Verified fixture',version:'2.0.0',platform:'windows'});
    q.updates.getState().setOpen(true);
  });
  const updates=page.getByRole('dialog').filter({has:page.getByRole('heading',{name:'OpenStudio updates'})});
  await updates.getByRole('button',{name:'Install update & close',exact:true}).click();
  await updates.getByRole('alert').filter({hasText:'Finish project loading'}).waitFor();
  check('update_during_recovery_does_not_launch_installer', await page.evaluate(() => window.__recoveryReview.installCalls===0));
  await page.evaluate(() => window.__recoveryReview.store.setState({projectRestoreError:''}));
  await updates.getByRole('button',{name:'Install update & close',exact:true}).click();
  await page.waitForFunction(() => window.__recoveryReview.installCalls === 1);
  check('update_can_retry_after_recovery', true);
  await updates.getByRole('button',{name:'Later',exact:true}).click();
  return {checks,overallPass:checks.every(c=>c.pass),nativeWebViewInstalledUpdateAndHardware:'not_asserted'};
}
