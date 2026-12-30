import { createRequire } from 'node:module';
import { readdir, readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
const require = createRequire(new URL('../frontend/package.json', import.meta.url));
const { chromium } = require('playwright');
const option = key => process.argv[process.argv.indexOf(key) + 1];
const app = option('--app'), output = option('--output'), source = option('--source'), port = option('--port');
await mkdir(output, { recursive: true });
const names = await readdir(path.join(path.dirname(app), 'webui/assets'));
const bridgeFile = names.find(name => /^NativeBridge-.*\.js$/.test(name));
let browser;
for (let attempt = 0; attempt < 100; ++attempt) {
  try { browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`); break; }
  catch { await new Promise(resolve => setTimeout(resolve, 200)); }
}
if (!browser) throw new Error('Native WebView CDP unavailable');
const checks = [], errors = []; let currentPage;
const check = (name, pass) => { checks.push({ name, pass }); if (!pass) throw new Error(name); };
try {
  let page;
  for (let attempt = 0; attempt < 100; ++attempt) {
    page = browser.contexts().flatMap(context => context.pages()).find(p => p.url().startsWith('https://juce.backend'));
    if (page) break;
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  if (!page) throw new Error('Packaged main page missing');
  currentPage = page;
  page.on('pageerror', error => errors.push(error.message));
  await page.waitForSelector('[aria-label="Main workspace"]', { timeout: 30000 });
  await page.locator('[data-qa="app-startup-loading"]').waitFor({ state: 'hidden' });
  const later = page.getByRole('button', { name: 'Later', exact: true });
  if (await later.isVisible()) await later.click();
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1100, deviceScaleFactor: 1, mobile: false });
  const setup = await page.evaluate(async ({ bridgeFile, source, output }) => {
    const entry = document.querySelector('script[type="module"][src]').src;
    const exports = await import(entry);
    const store = Object.values(exports).find(value => typeof value?.getState === 'function' && Array.isArray(value.getState()?.tracks));
    const bridges = await import(new URL(`./assets/${bridgeFile}`, location.href).href);
    const bridge = Object.values(bridges).find(value => typeof value?.bounceTakeComp === 'function');
    if (!store || !bridge) throw new Error('Packaged store/bridge missing');
    store.getState().addTrack({ id: 'comp-ui', name: 'Comp review', type: 'audio' });
    await new Promise(resolve => setTimeout(resolve, 300));
    const track = store.getState().tracks.find(value => value.id === 'comp-ui');
    if (!track) throw new Error('Native track was not admitted');
    const clip = { id: 'main', name: 'Main take', filePath: source, startTime: .1, duration: .75, offset: 0,
      sampleRate: 48000, color: '#38bdf8', volumeDB: 0, fadeIn: 0, fadeOut: 0 };
    clip.takes = [{ ...clip, id: 'alternate', name: 'Alternate take', offset: .2 }];
    store.setState({ tracks: [{ ...track, clips: [clip] }], projectSampleRate: 48000,
      projectPath: `${output}/session.osproj`, selectedClipId: 'main', selectedClipIds: ['main'],
      autoBackupEnabled: false, showGettingStarted: false, inputProfileOnboardingSeen: true,
      pixelsPerSecond: 500, scrollX: 0, scrollY: 0, trackHeight: 100 });
    await store.getState().syncClipsWithBackend();
    const qa = window.__compUI = { store, bridge, calls: [] };
    const original = bridge.bounceTakeComp.bind(bridge);
    bridge.bounceTakeComp = async (...args) => {
      const call = { args }; qa.calls.push(call); call.result = await original(...args); return call.result;
    };
    store.getState().openTakeCompEditor('main');
    return { entry, native: bridge.isNative };
  }, { bridgeFile, source, output });
  check('actual native bridge is active', setup.native === true);
  const dialog = page.getByRole('dialog', { name: /^Take lanes & comping/ });
  await dialog.waitFor();
  await dialog.getByLabel('Take', { exact: true }).selectOption('1');
  await dialog.getByLabel('Comp range start').fill('0.2');
  await dialog.getByLabel('Comp range end').fill('0.5');
  await dialog.getByRole('button', { name: 'Use range', exact: true }).click();
  await dialog.getByLabel('Playlist name').fill('Version A');
  await dialog.getByRole('button', { name: 'Save new playlist', exact: true }).click();
  const firstId = await page.evaluate(() => window.__compUI.store.getState().tracks[0].takeComps[0].activePlaylistId);
  await dialog.getByRole('button', { name: 'Use entire take 1', exact: true }).click();
  await dialog.getByLabel('Playlist name').fill('Version B');
  await dialog.getByRole('button', { name: 'Save new playlist', exact: true }).click();
  await dialog.getByLabel('Comp playlist', { exact: true }).selectOption(firstId);
  check('playlist selection restores three intended regions', await page.evaluate(() => {
    const comp = window.__compUI.store.getState().tracks[0].takeComps[0];
    return JSON.stringify(comp.regions.map(r => [r.source, r.start, r.end])) === JSON.stringify([[0, 0, .2], [1, .2, .5], [0, .5, .75]])
      && comp.playlists.length === 2 && comp.sources.length === 2;
  }));
  for (const [width, height, deviceScaleFactor] of [[480, 800, 1], [1280, 720, 1.5], [2560, 1440, 1.5]]) {
    await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor, mobile: false });
    await dialog.getByLabel('Playlist name').scrollIntoViewIfNeeded();
    const fits = await dialog.evaluate(node => {
      const panel = node.querySelector('[data-modal-panel]');
      const bounds = panel.getBoundingClientRect();
      const fields = [...panel.querySelectorAll('input, select, button')];
      const overlaps = fields.some((field, index) => {
        const a = field.getBoundingClientRect();
        return fields.slice(index + 1).some(other => {
          const b = other.getBoundingClientRect();
          return Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 &&
            Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1;
        });
      });
      return bounds.left >= -1 && bounds.right <= innerWidth + 1 &&
        panel.scrollWidth <= panel.clientWidth + 1 && !overlaps;
    });
    await dialog.getByRole('button', { name: 'Use range', exact: true }).click({ trial: true });
    await page.screenshot({ path: path.join(output, `playlists-${width}.png`) });
    check(`comp editor fits ${width}px`, fits);
  }
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1100, deviceScaleFactor: 1, mobile: false });
  await dialog.getByRole('button', { name: 'Show timeline lanes', exact: true }).click();
  await dialog.waitFor({ state: 'hidden' });
  const inline = page.locator('[data-qa="inline-take-stack"]'); await inline.waitFor();
  const lane = page.getByRole('img', { name: 'Timeline take 2: Alternate take', exact: true });
  const box = await lane.boundingBox();
  await page.mouse.move(box.x + box.width * .1, box.y + box.height * .5);
  await page.mouse.down(); await page.mouse.move(box.x + box.width * .4, box.y + box.height * .5, { steps: 5 }); await page.mouse.up();
  check('inline swipe commits without opening a modal', await page.evaluate(() => {
    const state = window.__compUI.store.getState(), comp = state.tracks[0].takeComps[0];
    return !state.takeCompTarget && comp.regions.some(r => r.source === 1 && r.start < .1);
  }));
  await page.screenshot({ path: path.join(output, 'inline-lanes.png') });
  await page.evaluate(() => window.__compUI.store.getState().undo());
  check('inline swipe has one ordinary Undo', await page.evaluate(() => window.__compUI.store.getState().tracks[0].takeComps[0].regions[1].start === .2));
  const project = `${output}/session.osproj`;
  check('project with playlists and expanded lanes saves and reopens', await page.evaluate(async project => {
    const store = window.__compUI.store;
    if (!await store.getState().saveProject() || !await store.getState().loadProject(project)) return false;
    const track = store.getState().tracks[0]; return track.takeLaneClipId === 'main' && track.takeComps[0].playlists.length === 2;
  }, project));
  await page.locator('[data-qa="inline-take-stack"]').getByRole('button', { name: 'Edit comp / playlists…' }).click();
  await dialog.waitFor();
  const before = path.join(output, 'before-bounce.wav'), after = path.join(output, 'after-bounce.wav');
  const render = async filePath => page.evaluate(async filePath => window.__compUI.bridge.renderProject({
    source: 'stem:comp-ui', startTime: .1, endTime: .85, filePath, format: 'wav', sampleRate: 48000, bitDepth: 32,
    channels: 2, normalize: false, addTail: false, tailLength: 0,
  }), filePath);
  await page.evaluate(() => window.__compUI.store.getState().closeTakeCompEditor());
  check('real graph renders before bounce', await render(before));
  check('reopening publishes each of the three comp pieces once', JSON.parse(await readFile(path.join(output, 'before-bounce_render_route_report.json'), 'utf8')).clipCount === 3);
  await page.evaluate(() => { const state = window.__compUI.store.getState(); state.openTakeCompEditor(state.tracks[0].takeComps[0].clipIds[0]); });
  await dialog.waitFor();
  await writeFile(path.join(output, 'before-bounce-state.json'), JSON.stringify(await page.evaluate(() => {
    const state = window.__compUI.store.getState(); return { target: state.takeCompTarget, tracks: state.tracks, text: document.body.innerText.slice(-8000) };
  }), null, 2));
  await dialog.getByRole('button', { name: 'Bounce comp to one file', exact: true }).click();
  await page.waitForFunction(() => {
    const state = window.__compUI.store.getState(); return state.tracks[0].takeComps[0].bounced && !state.takeCompBounceJob;
  }, { timeout: 60000 });
  check('UI invokes real dry native bounce and keeps two source/playlist owners', await page.evaluate(() => {
    const qa = window.__compUI, track = qa.store.getState().tracks[0];
    return qa.calls.length === 1 && qa.calls[0].result.success && track.clips.length === 1 && track.takeComps[0].sources.length === 2 && track.takeComps[0].playlists.length === 2;
  }));
  check('real graph renders after bounce', await render(after));
  check('bounced graph has one playback source', JSON.parse(await readFile(path.join(output, 'after-bounce_render_route_report.json'), 'utf8')).clipCount === 1);
  function pcm(data) {
    let cursor = 12;
    while (cursor + 8 <= data.length) {
      const size = data.readUInt32LE(cursor + 4);
      if (data.toString('ascii', cursor, cursor + 4) === 'data') return data.subarray(cursor + 8, cursor + 8 + size);
      cursor += 8 + size + size % 2;
    }
    throw new Error('Missing PCM data');
  }
  const a = pcm(await readFile(before)), b = pcm(await readFile(after)); let error = 0;
  check('before/after bounce output retains frame count', a.length === b.length && a.length === 36000 * 2 * 4);
  for (let i = 0; i < a.length; i += 4) error = Math.max(error, Math.abs(a.readFloatLE(i) - b.readFloatLE(i)));
  check('before/after graph PCM agrees within float tolerance', Number.isFinite(error) && error < .000003);
  await dialog.getByRole('button', { name: 'Undo', exact: true }).click();
  await page.waitForFunction(() => !window.__compUI.store.getState().historyBusy && !window.__compUI.store.getState().tracks[0].takeComps[0].bounced);
  check('bounce Undo restores ordinary comp pieces', await page.evaluate(() => window.__compUI.store.getState().tracks[0].clips.length === 3));
  await dialog.getByRole('button', { name: 'Redo', exact: true }).click();
  await page.waitForFunction(() => !window.__compUI.store.getState().historyBusy && window.__compUI.store.getState().tracks[0].takeComps[0].bounced);
  check('bounce Redo republishes the retained file', await page.evaluate(() => window.__compUI.store.getState().tracks[0].clips.length === 1));
  check('bounced project saves and reopens with retained banks and playlists', await page.evaluate(async project => {
    const store = window.__compUI.store;
    if (!await store.getState().saveProject() || !await store.getState().loadProject(project)) return false;
    const track = store.getState().tracks[0], comp = track.takeComps[0];
    return track.clips.length === 1 && comp.bounced && comp.sources.length === 2 && comp.playlists.length === 2;
  }, project));
  check('reopened bounced graph renders once', await render(after)
    && JSON.parse(await readFile(path.join(output, 'after-bounce_render_route_report.json'), 'utf8')).clipCount === 1);
  const native = await page.evaluate(() => window.__compUI.bridge.getAudioDebugSnapshot());
  check('no audio device/callback opens', native.audioDeviceStartCount === 0 && native.lastCallbackCounter === 0);
  check('no uncaught frontend errors', errors.length === 0);
  await writeFile(path.join(output, 'result.json'), JSON.stringify({ checks, errors, setup, native, maximumPCMError: error,
    bounceResults: await page.evaluate(() => window.__compUI.calls.map(call => call.result)),
    appSha256: createHash('sha256').update(await readFile(app)).digest('hex'), subjectiveQuality: 'not_asserted', deadlineQualification: 'pending' }, null, 2));
  console.log(JSON.stringify({ pass: true, checks: checks.length, maximumPCMError: error }));
} catch (error) {
  if (currentPage) await currentPage.screenshot({ path: path.join(output, 'failure.png') }).catch(() => {});
  await writeFile(path.join(output, 'failure.json'), JSON.stringify({ checks, errors, error: String(error) }, null, 2)); throw error;
} finally { await browser.close(); }
