import { createRequire } from 'node:module';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
const require = createRequire(new URL('../frontend/package.json', import.meta.url));
const { chromium } = require('playwright');
const arg = name => process.argv[process.argv.indexOf(name) + 1];
const app = arg('--app'), output = arg('--output'), source = arg('--source'), port = arg('--port');
await mkdir(output, { recursive: true });
const bridgeFile = (await readdir(path.join(path.dirname(app), 'webui/assets'))).find(n => /^NativeBridge-.*\.js$/.test(n));
let browser, page;
const checks = [], errors = [], check = (name, pass) => { checks.push({ name, pass }); if (!pass) throw new Error(name); };
const panel = () => page.getByRole('region', { name: 'Linked video tracks', exact: true });
const dialog = () => page.getByRole('dialog', { name: 'Video & Export', exact: true });
async function openPanel() { await page.getByRole('menuitem', { name: 'View menu', exact: true }).click(); await page.getByRole('menuitem', { name: 'Video & Export…', exact: true }).click(); await panel().waitFor(); const edit=panel().locator('summary').filter({hasText:'Edit selected video clip'}); if(await edit.count()&&!await edit.evaluate(el=>el.parentElement.open))await edit.click(); const exp=dialog().locator('summary').filter({hasText:/^Export video$/}); if(!await exp.evaluate(el=>el.parentElement.open))await exp.click(); }
async function state() { return page.evaluate(() => window.__videoQA.store.getState().tracks.filter(t => t.linkedVideoOwner)); }
async function waitClip(field, value) { await page.waitForFunction(({ field, value }) => window.__videoQA.store.getState().tracks[0]?.clips[0]?.[field] === value, { field, value }); }
try {
  for (let i = 0; i < 100; ++i) { try { browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`); break; } catch { await new Promise(r => setTimeout(r, 200)); } }
  if (!browser) throw new Error('Native WebView unavailable');
  for (let i = 0; i < 100; ++i) { page = browser.contexts().flatMap(c => c.pages()).find(p => p.url().startsWith('https://juce.backend')); if (page) break; await new Promise(r => setTimeout(r, 200)); }
  if (!page) throw new Error('Native page missing'); page.on('pageerror', e => errors.push(e.message));
  await page.addLocatorHandler(page.getByRole('dialog', { name: 'Recover an interrupted session', exact: true }), async d => d.getByRole('button', { name: 'Later', exact: true }).click());
  await page.waitForSelector('[aria-label="Main workspace"]', { timeout: 30000 }); await page.locator('[data-qa="app-startup-loading"]').waitFor({ state: 'hidden' });
  await page.evaluate(async ({ bridgeFile, output }) => {
    const appModule = await import(document.querySelector('script[type="module"][src]').src);
    const store = Object.values(appModule).find(v => typeof v?.getState === 'function' && Array.isArray(v.getState()?.tracks));
    const bridgeModule = await import(new URL(`./assets/${bridgeFile}`, location.href).href);
    const bridge = Object.values(bridgeModule).find(v => typeof v?.productionLibrary === 'function');
    if (!store || !bridge?.isNative) throw new Error('Actual native store/bridge missing'); window.__videoQA = { store, bridge };
    store.setState({ autoBackupEnabled: false, showGettingStarted: false, inputProfileOnboardingSeen: true, projectName: 'Linked video QA', projectPath: `${output}/linked.osproj` });
  }, { bridgeFile, output });

  if (process.argv.includes('--minute-delivery')) {
    const {reviewMinuteVideo} = await import('./video-minute-ui-review.mjs');
    await reviewMinuteVideo({page,source,output,check,openPanel,dialog,panel,
      parent:arg('--minute-delivery'),expectRejection:process.argv.includes('--expect-space-rejection')});
  } else if (process.argv.includes('--long-edited')) {
    const {reviewLongEditedVideo} = await import('./video-display-ui-review.mjs');
    await reviewLongEditedVideo({page, source, output, check, openPanel, panel});
  } else if (process.argv.includes('--hdr10')) {
    const {reviewHdr10}=await import('./video-display-ui-review.mjs');
    await reviewHdr10({page,source,output,check,openPanel,dialog,panel});
  } else if (process.argv.includes('--hdr10-edit')) {
    const {reviewHdr10Edit}=await import('./video-hdr10-edit-ui-review.mjs');
    await reviewHdr10Edit({page,source,output,check,openPanel,dialog,panel});
  } else if (process.argv.includes('--hdr10-motion')) {
    const {reviewHdr10Motion}=await import('./video-hdr10-edit-ui-review.mjs');
    await reviewHdr10Motion({page,source,output,check,openPanel});
  } else if (process.argv.includes('--display-geometry')) {
    const {reviewVideoDisplay}=await import('./video-display-ui-review.mjs');
    await reviewVideoDisplay({page,source,output,check,openPanel,dialog,panel});
  } else {
  const fixture = path.dirname(source);
  await page.evaluate(async ({source,fixture})=>{
    const {store,bridge}=window.__videoQA,s=store.getState();
    await s.importExternalMediaAtTimeline({filePath:source,startTime:1});
    await store.getState().importExternalMediaAtTimeline({filePath:`${fixture}/blue.mp4`,startTime:1.5});
    await store.getState().importExternalMediaAtTimeline({filePath:`${fixture}/layer44100.wav`,startTime:.5});
    const tracks=store.getState().tracks;
    await store.getState().toggleTrackMute(tracks[1].id);
    store.setState({selectedClipIds:[tracks[0].clips[0].id],productionDocument:{...store.getState().productionDocument,cues:[{id:'subtitle',voiceId:'',kind:'speech',start:.5,end:1.5,text:'Delivery test'}]}});
  },{source,fixture});
  await openPanel();
  await panel().getByLabel('Source trim start (seconds)',{exact:true}).fill('0.5');await panel().getByLabel('Linked duration (seconds)',{exact:true}).fill('1');
  await panel().getByRole('button',{name:'Apply linked move / trim',exact:true}).click();await waitClip('offset',.5);
  await panel().getByLabel('Crop right (%)',{exact:true}).fill('50');await panel().getByLabel('Crop bottom (%)',{exact:true}).fill('75');await panel().getByRole('button',{name:'Apply picture crop',exact:true}).click();
  await page.waitForFunction(()=>window.__videoQA.store.getState().tracks[0].clips[0].linkedVideo.crop?.right===.5);
  const exp=page.getByRole('region',{name:'Video export',exact:true});
  await exp.getByLabel('Delivery parent folder',{exact:true}).fill(output);
  await exp.getByLabel('New delivery folder',{exact:true}).fill('edited-mkv');
  await exp.getByLabel('Video export start (seconds)',{exact:true}).fill('0');await exp.getByLabel('Video export end (seconds)',{exact:true}).fill('4.1');
  await exp.getByLabel('Video delivery format',{exact:true}).selectOption('mkv');
  await exp.getByLabel('Output frame rate',{exact:true}).selectOption('25/1');
  await exp.getByLabel('Encoded video canvas',{exact:true}).selectOption('640x360');
  await exp.getByLabel(/Include timed cues/).check();
  await exp.locator('summary').click();await exp.getByRole('checkbox',{name:/layer44100/}).check();
  await exp.getByRole('button',{name:'Export video package',exact:true}).click();
  await exp.getByRole('status').filter({hasText:'edited-mkv'}).waitFor({timeout:90000});check('visible edited export publishes package',true);
  check('real renderer produces independent reference',await page.evaluate(filePath=>window.__videoQA.bridge.renderProject({source:'master',startTime:0,endTime:4.12,filePath,format:'wav',sampleRate:48000,bitDepth:32,channels:2,normalize:false,addTail:false,tailLength:0}),path.join(output,'reference.wav')));
  await exp.getByLabel('New delivery folder',{exact:true}).fill('edited-mp4');await exp.getByLabel('Video delivery format',{exact:true}).selectOption('mp4');
  await exp.getByRole('button',{name:'Export video package',exact:true}).click();await exp.getByRole('status').filter({hasText:'edited-mp4'}).waitFor({timeout:90000});check('visible AAC MP4 export publishes package',true);
  await exp.getByRole('button',{name:'Export video package',exact:true}).click();await dialog().getByRole('alert').filter({hasText:/already exists/}).waitFor();check('existing delivery is rejected visibly',true);
  await exp.getByLabel('New delivery folder',{exact:true}).fill('cancelled');await exp.getByLabel('Video export end (seconds)',{exact:true}).fill('60');
  await exp.getByRole('button',{name:'Export video package',exact:true}).click();await dialog().getByRole('button',{name:'Cancel task',exact:true}).click();await dialog().getByRole('alert').filter({hasText:/cancel/i}).waitFor({timeout:30000});check('visible cancel terminates export',true);
  const dirs=await readdir(output);check('cancelled output and staging are absent',!dirs.includes('cancelled')&&!dirs.some(n=>n.startsWith('.openstudio-video-')));
  await dialog().getByRole('button',{name:'Close',exact:true}).click();
  // Keep only the unedited zero-PTS lower picture for the conservative copy path.
  await page.evaluate(()=>{const {store}=window.__videoQA;const s=store.getState();store.setState({tracks:s.tracks.map((t,i)=>i===0?{...t,clips:t.clips.map(c=>({...c,linkedVideo:{...c.linkedVideo,pictureEnabled:false}}))}:t)});});
  await openPanel();const copyPanel=page.getByRole('region',{name:'Video export',exact:true});
  await copyPanel.getByLabel('Delivery parent folder',{exact:true}).fill(output);await copyPanel.getByLabel('New delivery folder',{exact:true}).fill('copied');await copyPanel.getByLabel('Video export start (seconds)',{exact:true}).fill('1.5');await copyPanel.getByLabel('Video export end (seconds)',{exact:true}).fill('3.5');
  await copyPanel.getByLabel('Picture export mode',{exact:true}).selectOption('copy');await copyPanel.getByRole('button',{name:'Export video package',exact:true}).click();await copyPanel.getByRole('status').filter({hasText:'copied'}).waitFor({timeout:90000});check('unchanged picture copy publishes',true);
  await page.screenshot({path:path.join(output,'video-export-panel.png')});
  check('real lookahead limiter added',await page.evaluate(async()=>{const {store,bridge}=window.__videoQA;const id=store.getState().tracks[2].id;if(!await bridge.addTrackBuiltInFX(id,'OpenStudio Limiter',false))return false;await new Promise(r=>setTimeout(r,200));return bridge.setBuiltInPluginParam({trackId:id,chain:'track',fxIndex:0},'lookaheadMs',10);}));
  await copyPanel.getByLabel('Picture export mode',{exact:true}).selectOption('encode');
  await copyPanel.getByLabel('New delivery folder',{exact:true}).fill('fx-mkv');await copyPanel.getByLabel('Video delivery format',{exact:true}).selectOption('mkv');await copyPanel.getByLabel('Video export start (seconds)',{exact:true}).fill('0');await copyPanel.getByLabel('Video export end (seconds)',{exact:true}).fill('4.1');
  await copyPanel.getByLabel('Encoded video canvas',{exact:true}).selectOption('640x360');
  await copyPanel.getByLabel('Output frame rate',{exact:true}).selectOption('25/1');
  await copyPanel.getByRole('button',{name:'Export video package',exact:true}).click();await copyPanel.getByRole('status').filter({hasText:'fx-mkv'}).waitFor({timeout:90000});check('lookahead FX export publishes',true);
  check('independent native render with lookahead FX',await page.evaluate(filePath=>window.__videoQA.bridge.renderProject({source:'master',startTime:0,endTime:4.12,filePath,format:'wav',sampleRate:48000,bitDepth:32,channels:2,normalize:false,addTail:false,tailLength:0}),path.join(output,'fx-reference.wav')));
  await page.setViewportSize({width:800,height:800});await copyPanel.scrollIntoViewIfNeeded();await page.screenshot({path:path.join(output,'video-export-narrow.png')});
  check('narrow export panel has no horizontal overflow',await copyPanel.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  if(process.argv.includes('--hevc50')){
    await dialog().getByRole('button',{name:'Close',exact:true}).click();
    await page.evaluate(async file=>window.__videoQA.store.getState().importExternalMediaAtTimeline({filePath:file,startTime:65}),arg('--hevc50'));
    await openPanel();
    await copyPanel.getByLabel('Video export start (seconds)',{exact:true}).fill('65.1');
    await copyPanel.getByLabel('Video export end (seconds)',{exact:true}).fill('65.5');
    await copyPanel.getByLabel('Picture export mode',{exact:true}).selectOption('copy');
    check('whole-picture Copy shows actual HEVC codec and 50 fps',/HEVC.*50\/1 fps/.test(await copyPanel.getByLabel('Original picture format').textContent()));
    check('Copy fills original bounds and removes encoder settings',(await copyPanel.getByLabel('Video export start (seconds)',{exact:true}).inputValue())==='65'
      &&await copyPanel.getByLabel('Video export end (seconds)',{exact:true}).isDisabled()&&await copyPanel.getByLabel('Video delivery format',{exact:true}).count()===0);
    await copyPanel.getByLabel('Delivery parent folder',{exact:true}).fill(output);
    await copyPanel.getByLabel('New delivery folder',{exact:true}).fill('copied-hevc50');
    await copyPanel.getByRole('button',{name:'Export video package',exact:true}).click();
    await copyPanel.getByRole('status').filter({hasText:'copied-hevc50'}).waitFor({timeout:90000});
    const report=JSON.parse((await readFile(path.join(output,'copied-hevc50','delivery.json'),'utf8')).replace(/^\uFEFF/,''));
    check('copied delivery report records actual HEVC at source rate',report.outputStreams[0].codec_name==='hevc'&&report.outputStreams[0].avg_frame_rate==='50/1'&&report.videoEncoder==='copy');
    check('public delivery report excludes absolute paths and request IDs',!/[a-z]:[\\/]/i.test(JSON.stringify(report))&&!Object.hasOwn(report,'requestId'));
  }
  }
  check('no uncaught frontend errors',errors.length===0);
  const hdrReview = ['--hdr10','--hdr10-edit','--hdr10-motion'].some(flag => process.argv.includes(flag));
  await writeFile(path.join(output,'result.json'),JSON.stringify({checks,errors,hardware:'not_asserted',deadlineQualification:hdrReview?'deferred':'pending'},null,2));
  console.log(JSON.stringify({pass:true,checks:checks.length}));
  await page.evaluate(()=>window.__videoQA.bridge.quitApplication()).catch(e=>{if(!/closed|disconnected|destroyed/i.test(String(e)))throw e;});
} catch(error) {
  if(page){await page.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});await writeFile(path.join(output,'body.txt'),await page.locator('body').innerText()).catch(()=>{});}
  await writeFile(path.join(output,'failure.json'),JSON.stringify({checks,errors,error:String(error)},null,2));throw error;
} finally {if(browser)await browser.close().catch(()=>{});}
