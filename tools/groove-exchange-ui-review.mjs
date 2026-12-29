import { createRequire } from 'node:module';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
const require = createRequire(new URL('../frontend/package.json', import.meta.url));
const { chromium } = require('playwright');
const option = name => process.argv[process.argv.indexOf(name) + 1];
const app = option('--app'), source = option('--source'), output = option('--output'), port = option('--port');
await mkdir(output, { recursive: true });
const input = path.join(output, 'input.osgroove'), exported = path.join(output, 'shared.osgroove');
const invalid = path.join(output, 'future.osgroove'), oversized = path.join(output, 'large.osgroove');
const document = { format: 'openstudio-groove', version: 1, name: 'Groove বাংলা 🎵', gridBeats: .25,
  offsets: [0, .05, -.02, .01], velocities: [100, 64, 96, 120] };
await writeFile(input, JSON.stringify(document)); await writeFile(invalid, JSON.stringify({ ...document, version: 99 }));
await writeFile(oversized, ' '.repeat(65537));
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
  await page.waitForSelector('[aria-label="Main workspace"]', { timeout: 30000 });
  await page.locator('[data-qa="app-startup-loading"]').waitFor({ state: 'hidden' });
  const later = page.getByRole('button', { name: 'Later', exact: true }); if (await later.isVisible()) await later.click();
  const setup = await page.evaluate(async ({ bridgeFile, output, source }) => {
    const entry = document.querySelector('script[type="module"][src]').src, exports = await import(entry);
    const store = Object.values(exports).find(value => typeof value?.getState === 'function' && Array.isArray(value.getState()?.tracks));
    const modules = await import(new URL(`./assets/${bridgeFile}`, location.href).href);
    const bridge = Object.values(modules).find(value => typeof value?.readGrooveDocument === 'function');
    if (!store || !bridge) throw new Error('Store/native bridge not found');
    const qa = window.__grooveUI = { store, bridge, importPath: '', exportPath: '', chooserCalls: [], schedules: [] };
    // Only native chooser interaction is bypassed. Reads, atomic writes, MIDI
    // scheduling and audio rendering below use the actual packaged backend.
    bridge.showOpenDialog = async (...args) => { qa.chooserCalls.push({ kind: 'open', args }); return qa.importPath; };
    bridge.showSaveDialog = async (...args) => { qa.chooserCalls.push({ kind: 'save', args }); return qa.exportPath; };
    const schedule = bridge.setTrackMIDIClips.bind(bridge);
    bridge.setTrackMIDIClips = async (...args) => { const result = await schedule(...args); qa.schedules.push({ args, result }); return result; };
    qa.seed = async () => {
      store.getState().addTrack({ id: 'groove-midi', name: 'Groove MIDI', type: 'instrument' });
      store.getState().addTrack({ id: 'groove-audio', name: 'Groove audio', type: 'audio' });
      await new Promise(resolve => setTimeout(resolve, 300));
      const midiTrack = store.getState().tracks.find(track => track.id === 'groove-midi');
      const audioTrack = store.getState().tracks.find(track => track.id === 'groove-audio');
      const notes = [
        { type: 'noteOn', notePairId: 'a', timestamp: .13, note: 60, channel: 2, velocity: 80, pressure: .3 },
        { type: 'noteOff', notePairId: 'a', timestamp: .18, note: 60, channel: 2, velocity: 33, releaseVelocity: 33 },
        { type: 'noteOn', notePairId: 'b', timestamp: .38, note: 64, channel: 2, velocity: 70 },
        { type: 'noteOff', notePairId: 'b', timestamp: .43, note: 64, channel: 2, velocity: 22 },
        { type: 'cc', timestamp: .14, channel: 2, controller: 74, value: 50 },
      ];
      store.setState({ tracks: [{ ...midiTrack, midiClips: [{ id: 'midi-source', name: 'Source pattern', startTime: .1, duration: .75,
        sourceLength: 1, loopEnabled: false, offset: 0, color: '#38bdf8', events: notes, ccEvents: [{ time: .17, cc: 1, value: 80 }] }] },
        { ...audioTrack, clips: [{ id: 'audio-source', name: 'Anchor source', filePath: source, startTime: 0, duration: .75, offset: .2,
          sampleRate: 48000, color: '#38bdf8', volumeDB: 0, fadeIn: 0, fadeOut: 0 }] }],
        projectSampleRate: 48000, projectPath: `${output}/session.osproj`, selectedClipId: 'midi-source', selectedClipIds: ['midi-source'],
        tempoMarkers: [{ id: 'change', time: .4, tempo: 60 }], transport: { ...store.getState().transport, tempo: 120 },
        autoBackupEnabled: false, showGettingStarted: false, inputProfileOnboardingSeen: true });
      await store.getState().syncClipsWithBackend();
      await store.getState().syncMIDITrackToBackend('groove-midi', { debounce: false });
    };
    await qa.seed(); return { entry, native: bridge.isNative };
  }, { bridgeFile, output, source });
  check('actual packaged native bridge', setup.native === true);
  await page.getByRole('menuitem', { name: 'Edit menu', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Groove Exchange...', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Groove Exchange', exact: true }); await dialog.waitFor();
  const importFile = async file => {
    await page.evaluate(file => { window.__grooveUI.importPath = file; }, file);
    await dialog.getByRole('button', { name: 'Import groove…', exact: true }).click();
  };
  await importFile(input);
  await page.waitForFunction(() => window.__grooveUI.store.getState().timingGrooves.length === 1);
  const firstId = await page.evaluate(() => window.__grooveUI.store.getState().timingGrooves[0].id);
  check('real UTF-8 import appears in the project', await dialog.getByLabel('Project groove', { exact: true }).inputValue() === firstId);
  await dialog.getByRole('button', { name: 'Undo groove edit', exact: true }).click();
  check('import has one Undo', await page.evaluate(() => window.__grooveUI.store.getState().timingGrooves.length === 0));
  await dialog.getByRole('button', { name: 'Redo groove edit', exact: true }).click();
  await dialog.getByRole('button', { name: 'Remove project groove', exact: true }).click();
  check('a MIDI-only workflow can remove project templates', await page.evaluate(() => window.__grooveUI.store.getState().timingGrooves.length === 0));
  await dialog.getByRole('button', { name: 'Undo groove edit', exact: true }).click();
  check('removing a template is undoable', await page.evaluate(() => window.__grooveUI.store.getState().timingGrooves.length === 1));
  await page.evaluate(file => { window.__grooveUI.exportPath = file; }, exported);
  await dialog.getByRole('button', { name: 'Export groove…', exact: true }).click();
  await page.waitForFunction(() => document.body.innerText.includes('Groove exported.'));
  check('real atomic export round-trips only portable fields', JSON.stringify(JSON.parse(await readFile(exported, 'utf8'))) === JSON.stringify(document));
  await dialog.getByLabel('Groove name', { exact: true }).fill('Captured from MIDI');
  await dialog.getByLabel('Pattern steps').fill('4');
  await dialog.getByRole('button', { name: 'Capture from MIDI clip', exact: true }).click();
  check('MIDI capture creates a timing/velocity project entry', await page.evaluate(() => {
    const grooves = window.__grooveUI.store.getState().timingGrooves;
    return grooves.length === 2 && grooves[1].velocities[0] === 70 && grooves[1].velocities[2] === 80;
  }));
  await dialog.getByRole('button', { name: 'Undo groove edit', exact: true }).click();
  check('MIDI capture has one Undo', await page.evaluate(() => window.__grooveUI.store.getState().timingGrooves.length === 1));
  await page.evaluate(async () => { const qa = window.__grooveUI; await qa.store.getState().newProject(); await qa.seed(); qa.store.getState().openGrooveExchange('groove-midi', 'midi-source'); });
  await dialog.waitFor(); await importFile(exported);
  await page.waitForFunction(() => window.__grooveUI.store.getState().timingGrooves.length === 1);
  const secondId = await page.evaluate(() => window.__grooveUI.store.getState().timingGrooves[0].id);
  check('another project imports a fresh identity', secondId !== firstId);
  const beforeCount = await page.evaluate(() => window.__grooveUI.schedules.length);
  await dialog.getByLabel('Timing strength (%)').fill('0'); await dialog.getByLabel('Velocity strength (%)').fill('0');
  check('zero strengths visibly leave the source alone', await dialog.getByRole('button', { name: 'Apply groove to MIDI clip', exact: true }).isDisabled());
  check('visual preview sends no MIDI schedules', await page.evaluate(() => window.__grooveUI.schedules.length) === beforeCount);
  await dialog.getByLabel('Timing strength (%)').fill('100'); await dialog.getByLabel('Velocity strength (%)').fill('100');
  const cdp = await page.context().newCDPSession(page);
  for (const width of [480, 900, 1440]) {
    await cdp.send('Emulation.setDeviceMetricsOverride', { width, height: 1100, deviceScaleFactor: 1, mobile: false });
    await dialog.getByLabel('Timing strength (%)').scrollIntoViewIfNeeded();
    const fits = await dialog.evaluate(node => { const panel = node.querySelector('[data-modal-panel]'), r = panel.getBoundingClientRect();
      return r.left >= -1 && r.right <= innerWidth + 1 && panel.scrollWidth <= panel.clientWidth + 1; });
    await page.screenshot({ path: path.join(output, `exchange-${width}.png`) }); check(`exchange layout ${width}px`, fits);
  }
  await dialog.getByRole('button', { name: 'Apply groove to MIDI clip', exact: true }).click();
  await page.waitForFunction(() => !window.__grooveUI.store.getState().historyBusy);
  const edited = await page.evaluate(() => window.__grooveUI.store.getState().tracks[0].midiClips[0]);
  const a = edited.events.find(event => event.type === 'noteOn' && event.notePairId === 'a'), off = edited.events.find(event => event.type === 'noteOff' && event.notePairId === 'a');
  check('tempo-aware timing/velocity and note metadata reach the clip', Math.abs(a.timestamp - .14) < 1e-9 && a.velocity === 96 && a.channel === 2 && a.pressure === .3
    && Math.abs(off.timestamp - a.timestamp - .05) < 1e-9 && off.releaseVelocity === 33 && edited.ccEvents[0].time === .17 && edited.duration === .75);
  const diagnostics = await page.evaluate(() => window.__grooveUI.bridge.getMidiDiagnostics());
  check('native scheduler owns the edited clip/events', diagnostics.tracks.some(track => track.trackId === 'groove-midi' && track.scheduledMIDIClipCount === 1 && track.scheduledMIDIEventCount === 6));
  await dialog.getByRole('button', { name: 'Undo groove edit', exact: true }).click();
  await page.waitForFunction(() => !window.__grooveUI.store.getState().historyBusy);
  check('native-confirmed Undo restores timing', await page.evaluate(() => window.__grooveUI.store.getState().tracks[0].midiClips[0].events[0].timestamp === .13));
  await dialog.getByRole('button', { name: 'Redo groove edit', exact: true }).click(); await page.waitForFunction(() => !window.__grooveUI.store.getState().historyBusy);
  check('Redo keeps explicit identities', await page.evaluate(() => window.__grooveUI.store.getState().tracks[0].midiClips[0].events.find(event => event.type === 'noteOn' && event.notePairId === 'a').velocity === 96));
  await importFile(invalid); await page.waitForFunction(() => document.body.innerText.includes('version-1 OpenStudio'));
  check('future versions leave the current bank unchanged', await page.evaluate(() => window.__grooveUI.store.getState().timingGrooves.length === 1));
  await importFile(oversized); await page.waitForFunction(() => document.body.innerText.includes('64 KiB'));
  check('native oversized-file rejection keeps the bank', await page.evaluate(() => window.__grooveUI.store.getState().timingGrooves.length === 1));
  await page.evaluate(() => { window.__grooveUI.exportPath = 'relative.osgroove'; });
  await dialog.getByRole('button', { name: 'Export groove…', exact: true }).click();
  await page.waitForFunction(() => document.body.innerText.includes('could not be saved'));
  check('native write rejection is reported', await page.evaluate(() => window.__grooveUI.store.getState().timingGrooves.length === 1));
  const project = path.join(output, 'session.osproj');
  check('timing/velocity bank and edited MIDI survive real save/reopen', await page.evaluate(async project => {
    const qa = window.__grooveUI;
    if (!await qa.store.getState().saveProject() || !await qa.store.getState().loadProject(project)) return false;
    return qa.store.getState().timingGrooves[0].velocities[2] === 96 && qa.store.getState().tracks[0].midiClips[0].events.some(event => event.type === 'noteOn' && event.notePairId === 'a' && event.velocity === 96);
  }, project));
  await page.evaluate(() => { const qa = window.__grooveUI; qa.store.setState({ selectedClipId: 'audio-source', selectedClipIds: ['audio-source'] }); qa.store.getState().openGrooveExchange(); });
  await dialog.waitFor(); await dialog.getByRole('button', { name: 'Use with selected audio anchors…', exact: true }).click();
  const warp = page.getByRole('dialog', { name: /^Audio warp & grooves/ }); await warp.waitFor();
  await warp.getByLabel('Timing groove', { exact: true }).selectOption(secondId);
  for (const [width, height, deviceScaleFactor] of [[480, 800, 1], [1280, 720, 1.5], [2560, 1440, 1.5]]) {
    await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor, mobile: false });
    await warp.getByRole('button', { name: 'Add marker', exact: true }).click({ trial: true });
    check(`warp numeric inputs fit their wrappers at ${width}px`, await warp.evaluate(dialog =>
      [...dialog.querySelectorAll('input[type="number"]')].every(input =>
        input.getBoundingClientRect().right <= input.parentElement.getBoundingClientRect().right + 1)));
  }
  await cdp.send('Emulation.clearDeviceMetricsOverride');
  await warp.getByLabel('New warp source time').fill('0.13'); await warp.getByRole('button', { name: 'Add marker', exact: true }).click();
  await warp.getByLabel('Warp quantise strength').fill('0'); await warp.getByRole('button', { name: 'Quantise markers', exact: true }).click();
  check('zero-strength audio anchor draft is unchanged', Math.abs(Number(await warp.getByLabel('Selected warp target time').inputValue()) - .13) < 1e-9);
  await warp.getByLabel('Warp quantise strength').fill('100'); await warp.getByRole('button', { name: 'Quantise markers', exact: true }).click();
  check('imported groove shifts the audio anchor', Math.abs(Number(await warp.getByLabel('Selected warp target time').inputValue()) - .15) < 1e-9);
  await warp.getByRole('button', { name: 'Apply warp', exact: true }).click();
  await page.waitForFunction(() => { const state = window.__grooveUI.store.getState(); return !state.audioWarpJob && !!state.tracks[1].clips[0].warp; }, undefined, { timeout: 60000 });
  const audio = await page.evaluate(async () => { const qa = window.__grooveUI; await qa.store.getState().syncClipsWithBackend(); return qa.store.getState().tracks[1].clips[0]; });
  check('real audio render preserves source offsets and pinned endpoints', audio.offset === 0 && audio.warp.original.offset === .2 && audio.duration === .75
    && audio.warp.markers[0].source === 0 && audio.warp.markers[2].source === .75 && audio.warp.markers[2].target === .75);
  await warp.getByRole('button', { name: 'Restore original audio', exact: true }).click();
  check('audio restoration retains the original source window', await page.evaluate(() => { const clip = window.__grooveUI.store.getState().tracks[1].clips[0]; return clip.offset === .2 && !clip.warp; }));
  await warp.getByRole('button', { name: 'Undo', exact: true }).click();
  check('audio restore has an ordinary Undo', await page.evaluate(() => !!window.__grooveUI.store.getState().tracks[1].clips[0].warp));
  await page.evaluate(input => {
    const qa = window.__grooveUI;
    qa.store.getState().closeAudioWarpEditor(); qa.store.getState().openGrooveExchange(); qa.importPath = input;
    const original = qa.bridge.readGrooveDocument.bind(qa.bridge);
    qa.bridge.readGrooveDocument = async file => {
      const text = await original(file); qa.readWaiting = true;
      await new Promise(resolve => { qa.releaseRead = resolve; }); return text;
    };
  }, input);
  await dialog.waitFor(); await dialog.getByRole('button', { name: 'Import groove…', exact: true }).click();
  await page.waitForFunction(() => window.__grooveUI.readWaiting === true);
  await page.evaluate(async () => { const qa = window.__grooveUI; await qa.store.getState().newProject(); qa.releaseRead(); });
  await page.waitForTimeout(200);
  check('late import cannot populate a replacement project', await page.evaluate(() => {
    const state = window.__grooveUI.store.getState(); return state.timingGrooves.length === 0 && !state.showGrooveExchange;
  }));
  const native = await page.evaluate(() => window.__grooveUI.bridge.getAudioDebugSnapshot());
  check('no hardware audio device/callback opened', native.audioDeviceStartCount === 0 && native.lastCallbackCounter === 0);
  check('no uncaught frontend errors', errors.length === 0);
  const choosers = await page.evaluate(() => window.__grooveUI.chooserCalls);
  check('export chooser requests explicit overwrite confirmation', choosers.filter(call => call.kind === 'save').every(call => call.args[3] === true));
  await writeFile(path.join(output, 'result.json'), JSON.stringify({ checks, errors, setup, native, diagnostics, chooserInteraction: 'bypassed_with_known_fixture_paths',
    audioOutput: audio.filePath, appSha256: createHash('sha256').update(await readFile(app)).digest('hex'), deadlineQualification: 'pending', subjectiveQuality: 'not_asserted' }, null, 2));
  console.log(JSON.stringify({ pass: true, checks: checks.length }));
} catch (error) {
  if (page) await page.screenshot({ path: path.join(output, 'failure.png') }).catch(() => {});
  await writeFile(path.join(output, 'failure.json'), JSON.stringify({ checks, errors, error: String(error) }, null, 2)); throw error;
} finally { await browser.close(); }
