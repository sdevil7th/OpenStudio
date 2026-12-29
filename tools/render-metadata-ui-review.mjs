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
const checks = [], errors = [], files = [];
const check = (name, pass) => { checks.push({ name, pass }); if (!pass) throw new Error(name); };
try {
  let page;
  for (let attempt = 0; attempt < 100; ++attempt) {
    page = browser.contexts().flatMap(context => context.pages()).find(p => p.url().startsWith('https://juce.backend'));
    if (page) break;
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  if (!page) throw new Error('Packaged main page missing');
  page.on('pageerror', error => errors.push(error.message));
  await page.waitForSelector('[aria-label="Main workspace"]', { timeout: 30000 });
  await page.locator('[data-qa="app-startup-loading"]').waitFor({ state: 'hidden' });
  const later = page.getByRole('button', { name: 'Later', exact: true });
  if (await later.isVisible()) await later.click();
  const setup = await page.evaluate(async ({ bridgeFile, source, output }) => {
    const entry = document.querySelector('script[type="module"][src]').src;
    const exports = await import(entry);
    const store = Object.values(exports).find(value => typeof value?.getState === 'function' && Array.isArray(value.getState()?.tracks));
    const bridges = await import(new URL(`./assets/${bridgeFile}`, location.href).href);
    const bridge = Object.values(bridges).find(value => typeof value?.renderProject === 'function');
    if (!store || !bridge) throw new Error('Packaged store/bridge missing');
    store.getState().addTrack({ id: 'metadata-ui', name: 'Metadata review', type: 'audio' });
    await new Promise(resolve => setTimeout(resolve, 300));
    const track = store.getState().tracks.find(value => value.id === 'metadata-ui');
    if (!track || !await bridge.addPlaybackClip(track.id, source, 0, .5, 0, 0, 0, 0, 'metadata-clip'))
      throw new Error('Native review source was not admitted');
    const qa = window.__metadataUI = { store, bridge, calls: [], original: bridge.renderProject.bind(bridge) };
    bridge.renderProject = async options => {
      const call = { options }; qa.calls.push(call);
      call.success = await qa.original(options); return call.success;
    };
    store.setState({ tracks: [{ ...track, clips: [{ id: 'metadata-clip', name: 'Metadata source', filePath: source,
      startTime: 0, duration: .5, offset: 0, sampleRate: 48000, volumeDB: 0, fadeIn: 0, fadeOut: 0 }] }],
      autoBackupEnabled: false, showGettingStarted: false, inputProfileOnboardingSeen: true,
      showRenderModal: true, secondaryOutputEnabled: false, projectRange: { start: 0, end: .5 },
      renderDialogOptions: { ...store.getState().renderDialogOptions, bounds: 'custom', startTime: 0, endTime: .5,
        directory: output, fileName: 'ui-wav', format: 'wav', sampleRate: 48000, bitDepth: 24, dither: false, addTail: false } });
    return { entry, native: bridge.isNative };
  }, { bridgeFile, source, output });
  check('actual native bridge is active', setup.native === true);
  const dialog = page.getByRole('dialog', { name: 'Render to File' });
  await dialog.waitFor();
  await dialog.getByLabel('Embed file metadata').check();
  await dialog.getByLabel('Title', { exact: true }).fill('Song স🎸');
  await dialog.getByLabel('Artist', { exact: true }).fill('UI Artist');
  await dialog.getByLabel('Album', { exact: true }).fill('UI Album');
  await dialog.getByLabel('Genre', { exact: true }).fill('Rock');
  await dialog.getByLabel('Year', { exact: true }).fill('2026');
  await dialog.getByLabel('ISRC', { exact: true }).fill('GB-AAA-26-12345');
  await dialog.getByLabel('Comment', { exact: true }).fill('Line one\nLine two = literal "quote"');
  await dialog.getByLabel('Title', { exact: true }).focus(); await page.keyboard.press('Tab');
  check('metadata fields retain keyboard order', await dialog.getByLabel('Artist', { exact: true }).evaluate(node => document.activeElement === node));
  const cdp = await page.context().newCDPSession(page);
  for (const width of [480, 900, 1440]) {
    await cdp.send('Emulation.setDeviceMetricsOverride', { width, height: 1000, deviceScaleFactor: 1, mobile: false });
    await dialog.getByLabel('Title', { exact: true }).scrollIntoViewIfNeeded();
    const geometry = await dialog.evaluate(node => {
      const panel = node.querySelector('[data-modal-panel]').getBoundingClientRect();
      const scroll = node.querySelector('[data-modal-scroll]');
      const fields = [...node.querySelectorAll('section[aria-label="File metadata"] input, section[aria-label="File metadata"] textarea')];
      return { panel: panel.toJSON(), width: innerWidth, height: innerHeight,
        scrollWidth: scroll.scrollWidth, clientWidth: scroll.clientWidth,
        fieldsFit: fields.every(field => { const r = field.getBoundingClientRect(); return r.left >= panel.left && r.right <= panel.right; }) };
    });
    await page.screenshot({ path: path.join(output, `metadata-${width}.png`) });
    console.log(JSON.stringify({ width, geometry }));
    check(`metadata geometry at ${width}px`, geometry.panel.left >= -1 && geometry.panel.right <= geometry.width + 1
      && geometry.panel.top >= -1 && geometry.panel.bottom <= geometry.height + 1
      && geometry.scrollWidth <= geometry.clientWidth + 1 && geometry.fieldsFit);
  }
  for (const format of ['wav', 'ogg', 'mp3']) {
    await page.evaluate(format => {
      const state = window.__metadataUI.store;
      state.setState({ showRenderModal: true, renderDialogOptions: { ...state.getState().renderDialogOptions,
        format, fileName: `ui-${format}`, bounds: 'custom', startTime: 0, endTime: .5 } });
    }, format);
    await dialog.waitFor();
    if (format === 'ogg') check('Ogg makes unsupported ISRC visibly unavailable', await dialog.getByLabel('ISRC', { exact: true }).isDisabled());
    const before = await page.evaluate(() => window.__metadataUI.calls.length);
    await dialog.getByRole('button', { name: /^Render(?:\s|$)/ }).click();
    await page.waitForFunction(index => window.__metadataUI.calls[index]?.success === true, before, { timeout: 60000 });
    const call = await page.evaluate(index => window.__metadataUI.calls[index], before);
    check(`UI ${format} metadata reaches real native rendering`, call.options.metadata.title === 'Song স🎸' && call.success === true);
    const plain = path.join(output, `ui-${format}-plain.${format}`);
    check(`${format} untagged control render succeeds`, await page.evaluate(async ({ options, plain }) =>
      window.__metadataUI.original({ ...options, filePath: plain, metadata: {} }), { options: call.options, plain }));
    files.push({ id: `ui-${format}`, format, plain, tagged: call.options.filePath, expected: call.options.metadata });
  }
  const native = await page.evaluate(async () => window.__metadataUI.bridge.getAudioDebugSnapshot());
  check('UI review opens no audio device/callback', native.audioDeviceStartCount === 0 && native.lastCallbackCounter === 0);
  check('no uncaught frontend errors', errors.length === 0);
  await writeFile(path.join(output, 'metadata-manifest.json'), JSON.stringify({ files }, null, 2));
  await writeFile(path.join(output, 'result.json'), JSON.stringify({ checks, errors, setup, native,
    appSha256: createHash('sha256').update(await readFile(app)).digest('hex'), deadlineQualification: 'pending' }, null, 2));
  console.log(JSON.stringify({ pass: true, checks: checks.length, files: files.length }));
} finally { await browser.close(); }
