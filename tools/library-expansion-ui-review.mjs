import { createRequire } from 'node:module';
import { mkdir, readFile, readdir, writeFile, copyFile, unlink, utimes, rmdir } from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
const require = createRequire(new URL('../frontend/package.json', import.meta.url));
const { chromium } = require('playwright');
const option = name => process.argv[process.argv.indexOf(name) + 1];
const app = option('--app'), source = option('--source'), output = option('--output'), port = option('--port');
const phase = option('--phase'), catalog = option('--catalog');
await mkdir(output, { recursive: true });
const names = await readdir(path.join(path.dirname(app), 'webui/assets'));
const bridgeFile = names.find(name => /^NativeBridge-.*\.js$/.test(name));
let browser, page;
for (let i = 0; i < 100; ++i) {
  try { browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`); break; }
  catch { await new Promise(resolve => setTimeout(resolve, 200)); }
}
if (!browser) throw new Error('Native WebView unavailable');
const checks = [], errors = [];
const check = (name, pass) => { checks.push({ name, pass }); if (!pass) throw new Error(name); };
try {
  for (let i = 0; i < 100; ++i) {
    page = browser.contexts().flatMap(context => context.pages()).find(p => p.url().startsWith('https://juce.backend'));
    if (page) break; await new Promise(resolve => setTimeout(resolve, 200));
  }
  if (!page) throw new Error('Packaged page missing');
  page.on('pageerror', error => errors.push(error.message));
  await page.addLocatorHandler(page.getByRole('dialog', { name: 'Recover an interrupted session', exact: true }), async dialog => {
    await dialog.getByRole('button', { name: 'Later', exact: true }).click();
  });
  await page.waitForSelector('[aria-label="Main workspace"]', { timeout: 30000 });
  await page.locator('[data-qa="app-startup-loading"]').waitFor({ state: 'hidden' });
  const later = page.getByRole('button', { name: 'Later', exact: true }); if (await later.isVisible()) await later.click();
  const root = path.join(output, 'audio-folders'), nested = path.join(root, 'nested');
  const first = path.join(root, 'user-alpha.wav'), second = path.join(nested, 'সুর.wav'), project = path.join(output, 'library.osproj');
  if (phase === 'initial') {
    await mkdir(nested, { recursive: true }); await copyFile(source, first); await copyFile(source, second);
    await writeFile(path.join(root, 'ignored.mid'), 'not part of this audio index');
  }
  const setup = await page.evaluate(async ({ bridgeFile, output }) => {
    const modules = await import(document.querySelector('script[type="module"][src]').src);
    const store = Object.values(modules).find(value => typeof value?.getState === 'function' && Array.isArray(value.getState()?.tracks));
    const bridgeModules = await import(new URL(`./assets/${bridgeFile}`, location.href).href);
    const bridge = Object.values(bridgeModules).find(value => typeof value?.userLibraryRequest === 'function');
    if (!store || !bridge) throw new Error('Store/library bridge unavailable');
    const qa = window.__libraryUI = { store, bridge, folder: '', chooserCalls: [] };
    bridge.browseForFolder = async title => { qa.chooserCalls.push(title); return qa.folder; };
    store.setState({ autoBackupEnabled: false, showGettingStarted: false, inputProfileOnboardingSeen: true, isModified: false });
    return { native: bridge.isNative };
  }, { bridgeFile, output });
  check('actual packaged native library bridge', setup.native === true);
  const open = async () => {
    await page.getByRole('menuitem', { name: 'File menu', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Starter Library / Stock Sounds…', exact: true }).click();
  };
  const dialog = page.getByRole('dialog', { name: 'Starter Library', exact: true });
  const query = async input => page.evaluate(input => window.__libraryUI.bridge.userLibraryRequest(input), input);
  const idle = async () => page.waitForFunction(() => !window.__libraryUI.store.getState().historyBusy);
  let recalled;
  if (phase === 'initial') {
    await page.evaluate(async ({ output }) => {
      const { store, bridge } = window.__libraryUI;
      store.getState().addTrack({ id: 'library-original', name: 'Original audio', type: 'audio' });
      await new Promise(resolve => setTimeout(resolve, 300));
      if (!await bridge.addTrackBuiltInFX('library-original', 'OpenStudio Saturator', false)) throw new Error('Original FX unavailable');
      window.__libraryUI.originalFX = await bridge.getPluginState('library-original', 0, false);
      store.setState({ projectName: 'Keep this project', projectNotes: 'Keep my notes', projectPath: `${output}/library.osproj`,
        selectedTrackId: 'library-original', selectedTrackIds: ['library-original'], tempoMarkers: [{ id: 'slower', time: 11, tempo: 60 }],
        transport: { ...store.getState().transport, currentTime: 10, tempo: 120 } });
    }, { output });
    await open(); await dialog.getByRole('button', { name: 'Your audio folders', exact: true }).click();
    await dialog.getByText('No matching files.', { exact: false }).waitFor();
    for (const folder of [root, root, nested]) {
      await page.evaluate(folder => { window.__libraryUI.folder = folder; }, folder);
      await dialog.getByRole('button', { name: 'Add folder…', exact: true }).click();
      await page.waitForFunction(async () => (await window.__libraryUI.bridge.userLibraryRequest({ action: 'query' })).roots.length > 0);
      await dialog.getByRole('button', { name: 'Add folder…', exact: true }).waitFor({ state: 'visible' });
      await page.waitForTimeout(100);
    }
    check('duplicate chosen folders collapse to one root', (await query({ action: 'query' })).roots.length === 2);
    const temporaryRoot = path.join(root, 'temporary-root'); await mkdir(temporaryRoot, { recursive: true });
    await query({ action: 'addRoot', path: temporaryRoot }); await rmdir(temporaryRoot);
    check('an unavailable chosen root is reported explicitly', (await query({ action: 'query' })).roots.find(item => item.path === temporaryRoot)?.available === false);
    await query({ action: 'removeRoot', path: temporaryRoot });
    check('removing an unavailable root preserves other folders and media', (await query({ action: 'query' })).roots.length === 2 && (await readFile(second)).length > 0);
    await dialog.getByRole('button', { name: 'Rescan folders', exact: true }).click();
    await page.waitForFunction(async () => { const s = await window.__libraryUI.bridge.userLibraryRequest({ action: 'query' }); return !s.scanning && s.total === 2; });
    await dialog.getByRole('button', { name: /সুর.wav · ready/ }).click();
    check('overlapping roots index each supported file path once', (await query({ action: 'query' })).indexedCount === 2);
    await dialog.getByLabel('File tags (comma separated)').fill('Drums, Quiet, বাংলা');
    await dialog.getByRole('button', { name: 'Save tags', exact: true }).click();
    await dialog.getByRole('button', { name: 'Add favourite', exact: true }).click();
    await dialog.getByRole('button', { name: 'Remove favourite', exact: true }).waitFor();
    await dialog.getByLabel('Search your audio library').fill('drums quiet');
    await dialog.getByRole('button', { name: 'Favourites only', exact: true }).click();
    await dialog.getByRole('button', { name: /সুর.wav · ready/ }).waitFor();
    check('tag search and favourites return the Unicode file', (await query({ action: 'query', query: 'drums quiet', favoritesOnly: true })).total === 1);
    await utimes(second, new Date(), new Date(Date.now() + 10000));
    check('file change is detected without an automatic rescan', (await query({ action: 'query', path: second })).entries[0].status === 'changed');
    await dialog.getByRole('button', { name: 'Rescan folders', exact: true }).click();
    await page.waitForFunction(async path => { const s = await window.__libraryUI.bridge.userLibraryRequest({ action: 'query', path }); return !s.scanning && s.entries[0]?.status === 'ready'; }, second);
    check('rescan preserves annotations while accepting new file identity', (await query({ action: 'query', path: second })).entries[0].tags.length === 3);
    await unlink(first);
    check('removed audio remains visible as missing', (await query({ action: 'query', path: first })).entries[0].status === 'missing');
    await dialog.getByLabel('Search your audio library').fill('');
    await dialog.getByRole('button', { name: 'Favourites only', exact: true }).click();
    await dialog.getByRole('button', { name: /সুর.wav · ready/ }).click();
    const cdp = await page.context().newCDPSession(page);
    for (const width of [480, 900, 1440]) {
      await cdp.send('Emulation.setDeviceMetricsOverride', { width, height: 1050, deviceScaleFactor: 1, mobile: false });
      await page.screenshot({ path: path.join(output, `library-${width}.png`) });
      check(`library layout ${width}px`, await dialog.evaluate(node => { const panel = node.querySelector('[data-modal-panel]'), r = panel.getBoundingClientRect(); return r.left >= -1 && r.right <= innerWidth + 1 && panel.scrollWidth <= panel.clientWidth + 1; }));
    }
    await cdp.send('Emulation.clearDeviceMetricsOverride');
    await dialog.getByRole('button', { name: 'Stock sounds (12)', exact: true }).click();
    await dialog.getByRole('button', { name: /^Round bass/ }).click();
    await page.evaluate(() => window.__libraryUI.store.getState().seekTo(10));
    await dialog.getByRole('button', { name: 'Insert into current project', exact: true }).click();
    await idle(); await dialog.waitFor({ state: 'hidden' });
    recalled = await page.evaluate(async () => {
      const { store, bridge, originalFX } = window.__libraryUI, state = store.getState();
      const inserted = state.tracks.filter(track => track.id !== 'library-original');
      return { tracks: JSON.parse(JSON.stringify(inserted)), preserved: state.projectName === 'Keep this project' && state.projectNotes === 'Keep my notes'
        && state.transport.tempo === 120 && state.tempoMarkers[0].time === 11 && await bridge.getPluginState('library-original', 0, false) === originalFX,
        fx: await bridge.getTrackFX(inserted[0].id), pluginState: await bridge.getPluginState(inserted[0].id, 0, false) };
    });
    check('existing project tempo/notes and native FX are preserved', recalled.preserved);
    check('new native instrument has a complete captured state', recalled.tracks.length === 1 && recalled.fx.length === 1 && recalled.pluginState.length > 0);
    check('phrase follows the tempo map from the nonzero playhead', recalled.tracks[0].midiClips[0].startTime === 10 && Math.abs(recalled.tracks[0].midiClips[0].duration - 15) < 1e-8);
    check('new track starts disarmed with monitoring off', !recalled.tracks[0].armed && !recalled.tracks[0].monitorEnabled);
    await page.evaluate(() => window.__libraryUI.store.getState().undo()); await idle();
    check('one Undo removes the new native/UI track', await page.evaluate(async id => window.__libraryUI.store.getState().tracks.length === 1 && (await window.__libraryUI.bridge.getTrackFX(id)).length === 0, recalled.tracks[0].id));
    await page.evaluate(() => window.__libraryUI.store.getState().redo()); await idle();
    check('Redo restores the same phrase and captured plugin state', await page.evaluate(async expected => {
      const { store, bridge } = window.__libraryUI, track = store.getState().tracks.find(item => item.id === expected.tracks[0].id);
      return JSON.stringify(track.midiClips) === JSON.stringify(expected.tracks[0].midiClips) && await bridge.getPluginState(track.id, 0, false) === expected.pluginState;
    }, recalled));
    check('inserted content saves through the ordinary project writer', await page.evaluate(() => window.__libraryUI.store.getState().saveProject()));
    await open(); await dialog.getByRole('button', { name: 'Your audio folders', exact: true }).click();
    await dialog.getByRole('button', { name: /সুর.wav · ready/ }).click();
    await dialog.getByRole('button', { name: 'Open folder in Media Explorer', exact: true }).click();
    check('indexed audio opens the existing browser without inserting a clip', await page.evaluate(nested => {
      const s = window.__libraryUI.store.getState(); return s.showMediaExplorer && s.mediaExplorerPath === nested && s.tracks.length === 2 && s.tracks.every(track => track.clips.length === 0);
    }, nested));
  } else {
    const initial = JSON.parse(await readFile(path.join(output, 'result-initial.json'), 'utf8'));
    const result = await query({ action: 'query', query: 'drums quiet', favoritesOnly: true });
    check('real process restart recalls chosen roots, tags and favourites', result.roots.length === 2 && result.entries.length === 1 && result.entries[0].tags.length === 3);
    check('real process restart retains missing paths', (await query({ action: 'query', path: first })).entries[0].status === 'missing');
    check('inserted project reloads in a fresh app process', await page.evaluate(project => window.__libraryUI.store.getState().loadProject(project), project));
    check('reopened project retains phrase identities and captured factory state', await page.evaluate(async expected => {
      const { store, bridge } = window.__libraryUI, track = store.getState().tracks.find(item => item.id === expected.tracks[0].id);
      return track && JSON.stringify(track.midiClips[0].events) === JSON.stringify(expected.tracks[0].midiClips[0].events) && await bridge.getPluginState(track.id, 0, false) === expected.pluginState;
    }, initial.recalled));
    await open(); await dialog.getByRole('button', { name: 'Stock sounds (12)', exact: true }).click();
    await dialog.getByRole('button', { name: /^Soft pad/ }).click();
    await dialog.getByLabel('Include original MIDI pattern when inserting').uncheck();
    await dialog.getByRole('button', { name: 'Insert into current project', exact: true }).click(); await idle();
    check('sound-only insertion adds an instrument without MIDI', await page.evaluate(() => {
      const s = window.__libraryUI.store.getState(); return s.tracks.length === 3 && s.tracks[2].midiClips.length === 0 && !s.tracks[2].armed && !s.tracks[2].monitorEnabled;
    }));
  }
  const native = await page.evaluate(() => window.__libraryUI.bridge.getAudioDebugSnapshot());
  const diagnostics = await page.evaluate(() => window.__libraryUI.bridge.getMidiDiagnostics());
  check('no audio hardware device or callback started', native.audioDeviceStartCount === 0 && native.lastCallbackCounter === 0);
  check('no live MIDI input opened', diagnostics.openDevices.length === 0);
  check('no uncaught frontend errors', errors.length === 0);
  await writeFile(path.join(output, `result-${phase}.json`), JSON.stringify({ checks, errors, setup, native, diagnostics, recalled,
    catalog, appSha256: createHash('sha256').update(await readFile(app)).digest('hex'), pickerInteraction: 'bypassed_with_known_fixture_paths',
    deadlineQualification: 'pending', subjectiveQuality: 'not_asserted' }, null, 2));
  console.log(JSON.stringify({ phase, pass: true, checks: checks.length }));
} catch (error) {
  if (page) await page.screenshot({ path: path.join(output, `failure-${phase}.png`) }).catch(() => {});
  const state = page ? await page.evaluate(() => { const s = window.__libraryUI?.store.getState(); return s && { transport: s.transport, tracks: s.tracks.map(t => ({ id: t.id, clips: t.midiClips.map(c => ({ startTime: c.startTime, duration: c.duration })) })) }; }).catch(() => null) : null;
  await writeFile(path.join(output, `failure-${phase}.json`), JSON.stringify({ checks, errors, state, error: String(error) }, null, 2)); throw error;
} finally { await browser.close(); }
