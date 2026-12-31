import { openWorkspace } from './support/openWorkspace';
import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// Run the same real-browser regressions used during layout/interaction review.
// Keeping one harness prevents local checks and hosted Chromium/WebKit checks
// from drifting apart.
for (const [name, filename] of [
  ['FX pointer reordering synchronizes all chains and protects pending edits', 'fx-chain-drag-browser-regression.js'],
  ['TONE3000 library fits desktop and compact hosts with accessible capture details', 'tone-library-layout-browser-regression.js'],
]) {
  test(name, async ({ page }, testInfo) => {
    test.setTimeout(90_000);
    await openWorkspace(page);
    const source = readFileSync(resolve(testInfo.config.rootDir, '../../tools', filename), 'utf8');
    const run = new Function(`return (${source}\n);`)() as (page: import('@playwright/test').Page, workspaceReady: boolean) => Promise<{ status: string; checks: number }>;
    const report = await run(page, true);
    await testInfo.attach('browser-regression-report', { body: JSON.stringify(report, null, 2), contentType: 'application/json' });
    expect(report.status).toBe('pass');
    expect(report.checks).toBeGreaterThan(0);
  });
}

declare global {
  interface Window {
    __uiAuditStore: Pick<typeof import('../src/store/useDAWStore'), 'useDAWStore' | 'createDefaultTrack'>;
  }
}

async function ready(page: import('@playwright/test').Page, url = '/') {
  await page.addInitScript(() => {
    localStorage.setItem('openstudio.inputProfiles.v1', JSON.stringify({ schemaVersion: 1,
      keyboardProfileId: 'openstudio', mouseProfileId: 'openstudio', onboardingSeen: true }));
    localStorage.setItem('openstudio_essentialControlsDismissed', 'true');
  });
  await page.goto(url);
  await expect(page.getByText('Starting OpenStudio...', { exact: true })).toBeHidden({ timeout: 20000 });
  // Keep module loading owned by the document. Chromium can collect a pending
  // dynamic import returned from page.evaluate before it resolves.
  await page.addScriptTag({ type: 'module', content: `
    import { useDAWStore, createDefaultTrack } from '/src/store/useDAWStore.ts';
    window.__uiAuditStore = { useDAWStore, createDefaultTrack };
  ` });
  await page.getByRole('button', { name: 'Add new audio track', exact: true }).click();
  await page.waitForFunction(() => window.__uiAuditStore?.useDAWStore.getState().tracks.length === 1);
}

test('Escape restores each menu trigger and dismisses one nested level at a time', async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 540 });
  await ready(page);
  const triggers = page.getByRole('menubar', { name: 'Main menu' }).getByRole('menuitem');
  await expect(triggers).toHaveCount(9);
  for (const trigger of await triggers.all()) {
    await trigger.press('ArrowDown');
    await expect(trigger).toHaveAttribute('aria-expanded', 'true');
    await page.keyboard.press('Escape');
    await expect(trigger).toHaveAttribute('aria-expanded', 'false');
    await expect(trigger).toBeFocused();
  }

  const file = page.getByRole('menuitem', { name: 'File menu', exact: true });
  const tabs = page.getByRole('menuitem', { name: 'Project Tabs', exact: true });
  await file.press('ArrowDown');
  for (const back of ['ArrowLeft', 'Escape']) {
    await expect(tabs).toBeFocused();
    await tabs.press('ArrowRight');
    await expect(page.getByRole('menuitem', { name: 'New Project Tab', exact: true })).toBeFocused();
    await page.keyboard.press(back);
    await expect(tabs).toHaveAttribute('aria-expanded', 'false');
    await expect(tabs).toBeFocused();
    await expect(file).toHaveAttribute('aria-expanded', 'true');
  }
  await page.keyboard.press('Escape');
  await expect(file).toBeFocused();
});

test('compact clip and folder controls stay reachable at 150% text without changing Snap', async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 540 });
  await ready(page);
  const snap = await page.evaluate(() => {
    const { useDAWStore: store } = window.__uiAuditStore;
    store.getState().setUIFontScale(1.5);
    const track = store.getState().tracks[0];
    const clip = { id: 'compact', filePath: 'synthetic.wav', color: '#6292be', name: 'বাংলা • हिंदी • 日本語',
      startTime: 0, duration: 4, sampleRate: 48000, offset: 0, volumeDB: 0, fadeIn: 0, fadeOut: 0 };
    store.setState({ tracks: [{ ...track, clips: [clip] }], showMixer: false,
      selectedTrackId: track.id, selectedClipId: clip.id, selectedClipIds: [clip.id], showClipProperties: true });
    return store.getState().snapEnabled;
  });
  const close = page.getByRole('button', { name: 'Close Clip Properties' });
  const lock = page.getByRole('button', { name: 'Lock', exact: true });
  await lock.scrollIntoViewIfNeeded();
  await expect(lock).toBeInViewport({ ratio: 0.95 });
  await expect(close).toBeInViewport({ ratio: 0.95 });
  await close.click();
  await expect(close).toBeHidden();
  expect(await page.evaluate(() => {
    const { useDAWStore: store } = window.__uiAuditStore;
    const state = store.getState();
    state.openPluginBrowser(state.tracks[0].id);
    return state.snapEnabled;
  })).toBe(snap);
  await page.getByRole('button', { name: 'Folders', exact: true }).click();
  const result = page.getByText('Mock Compressor', { exact: true }).first();
  await result.scrollIntoViewIfNeeded();
  await expect(result).toBeInViewport({ ratio: 0.95 });
  await page.getByRole('button', { name: 'Close plugin browser' }).click();
  await expect(result).toBeHidden();
});

test('new menus and tempo editing are usable at compact size and large type', async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 600 });
  await ready(page);
  await page.evaluate(() => {
    window.__uiAuditStore.useDAWStore.getState().setUIFontScale(1.5);
  });
  const gridButton = page.getByRole('button', { name: 'Grid, Snap, and Quantize settings' });
  await gridButton.click();
  const gridPanel = page.getByRole('group', { name: 'Grid, Snap, and Quantize', exact: true });
  for (const [width, height] of [[480, 540], [900, 640], [800, 600]]) {
    await page.setViewportSize({ width, height });
    await expect(gridPanel).toBeInViewport({ ratio: 0.99 });
    // A bounding box can pass even when the menu strip covers Apply.
    for (const name of ['Apply', 'Save']) {
      await gridPanel.getByRole('button', { name, exact: true }).click({ trial: true });
    }
  }
  await page.keyboard.press('Escape');
  await expect(gridPanel).toBeHidden();
  await expect(gridButton).toBeFocused();
  const menubar = page.getByRole('menubar', { name: 'Main menu' });
  await expect(menubar.getByRole('menuitem')).toHaveText(['File', 'Edit', 'View', 'Insert', 'Item', 'Track', 'Options', 'Actions', 'Help']);
  const item = menubar.getByRole('menuitem', { name: 'Item menu', exact: true });
  await item.focus();
  await item.press('ArrowDown');
  const commands = page.getByRole('menu', { name: 'Item menu', exact: true });
  await expect(commands.getByRole('menuitem', { name: 'Split at Playhead', exact: true })).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(item).toBeFocused();
  await menubar.getByRole('menuitem', { name: 'Track menu', exact: true }).click();
  await page.getByRole('menu', { name: 'Track menu', exact: true }).getByRole('menuitem', { name: 'New MIDI Track', exact: true }).click();
  await menubar.getByRole('menuitem', { name: 'Actions menu', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Recent Actions', exact: true }).hover();
  await expect(page.getByRole('menu', { name: 'Recent Actions menu', exact: true }).getByRole('menuitem', { name: 'New MIDI Track', exact: true })).toBeVisible();
  await menubar.getByRole('menuitem', { name: 'View menu', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Region/Marker Manager', exact: true }).click();
  const manager = page.getByRole('region', { name: 'Markers, regions and tempo' });
  await manager.getByRole('button', { name: 'Tempo Map', exact: true }).click();
  const panel = page.getByRole('dialog', { name: 'Tempo Map', exact: true });
  await panel.getByRole('button', { name: 'Add at playhead', exact: true }).click();
  await panel.getByRole('spinbutton', { name: 'Time (seconds)', exact: true }).fill('2.25');
  await panel.getByRole('spinbutton', { name: 'Tempo (BPM)', exact: true }).fill('96');
  await panel.getByRole('button', { name: 'Add tempo change', exact: true }).click();
  await panel.getByRole('button', { name: 'Edit tempo change at 2.25 s', exact: true }).click();
  await panel.getByRole('spinbutton', { name: 'Tempo (BPM)', exact: true }).fill('104');
  await panel.getByRole('button', { name: 'Save change', exact: true }).click();
  await expect(panel.getByText('104 BPM', { exact: true })).toBeVisible();
  await panel.getByRole('button', { name: 'Delete tempo change at 2.25 s', exact: true }).click();
  await expect(panel.getByText('No tempo changes.', { exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await menubar.getByRole('menuitem', { name: 'Edit menu', exact: true }).click();
  await page.getByRole('menuitem', { name: /^Undo/ }).click();
  await manager.getByRole('button', { name: 'Tempo Map', exact: true }).click();
  await expect(panel.getByText('104 BPM', { exact: true })).toBeVisible();
  await panel.getByRole('button', { name: 'Go to tempo change at 2.25 s', exact: true }).click();
  await expect.poll(() => page.evaluate(() => {
    return window.__uiAuditStore.useDAWStore.getState().transport.currentTime;
  })).toBe(2.25);
  await page.keyboard.press('Escape');
  await manager.getByRole('button', { name: 'Close marker manager', exact: true }).click();
  await expect(manager).toBeHidden();
});

test('Mac dialog Tab follows live controls and respects editor and nested dialog ownership', async ({ page }) => {
  await ready(page, '/?platform=macos');
  await page.getByRole('button', { name: 'Audio Settings', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Audio Settings', exact: true });
  const close = dialog.getByRole('button', { name: 'Close modal' });
  await close.focus();
  // Exercise a real dialog with the same controls WebKit skips at the boundary.
  await page.keyboard.press('Shift+Tab');
  const footer = dialog.getByRole('button', { name: /^(Cancel|Apply|OK)$/, disabled: false });
  await expect(footer.last()).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(close).toBeFocused();

  await dialog.evaluate(root => {
    // Limit the tab order without unmounting the component under test.
    root.querySelector<HTMLElement>('[data-modal-panel]')!.inert = true;
    root.insertAdjacentHTML('beforeend', `
      <input aria-label="Editor" />
      <button disabled>Disabled</button><button hidden>Hidden</button>
      <button tabindex="-1">Skipped</button>
      <div data-modal-root="true"><button>Nested</button></div>
      <button>Last</button>`);
  });
  const editor = dialog.getByRole('textbox', { name: 'Editor' });
  const last = dialog.getByRole('button', { name: 'Last', exact: true });
  await editor.focus();
  const nested = dialog.getByRole('button', { name: 'Nested' });
  expect(await nested.evaluate(button => button.dispatchEvent(new KeyboardEvent('keydown', {
    key: 'Tab', bubbles: true, cancelable: true,
  })))).toBe(true);
  await expect(editor).toBeFocused();
  await editor.evaluate(input => input.addEventListener('keydown', e => e.preventDefault(), { once: true }));
  await page.keyboard.press('Tab');
  await expect(editor).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(last).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(editor).toBeFocused();
  await last.evaluate(button => button.remove());
  await page.keyboard.press('Shift+Tab');
  await expect(editor).toBeFocused();
  await editor.evaluate(input => input.tabIndex = -1);
  await page.keyboard.press('Tab');
  await expect(dialog).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
});

for (const kind of ['settings', 'plugins']) {
  test(`${kind} traps focus, blocks background edits and closes with Escape`, async ({ page }) => {
    await ready(page);
    await page.evaluate(kind => {
      const { useDAWStore: store } = window.__uiAuditStore;
      if (kind === 'settings') store.setState({ showSettings: true });
      else store.getState().openPluginBrowser(store.getState().tracks[0].id);
    }, kind);
    const root = page.locator('[data-modal-root]').last();
    await expect(root).toBeVisible();
    await expect.poll(() => root.evaluate(e => e.contains(document.activeElement))).toBe(true);
    const first = root.getByRole('button', { name: kind === 'settings' ? 'Close modal' : 'Close plugin browser' });
    await first.focus();
    await page.keyboard.press('Tab');
    await expect(first).not.toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(first).toBeFocused();
    for (let i = 0; i < 45; i++) {
      await page.keyboard.press(i < 30 ? 'Tab' : 'Shift+Tab');
      expect(await root.evaluate(e => e.contains(document.activeElement))).toBe(true);
    }
    await expect(root).toHaveAttribute('role', 'dialog');
    await page.keyboard.press('ControlOrMeta+t');
    await page.keyboard.press('Escape');
    await expect(root).toBeHidden();
    expect(await page.evaluate(() => {
      return window.__uiAuditStore.useDAWStore.getState().tracks.length;
    })).toBe(1);
    await page.getByRole('button', { name: 'Add new audio track', exact: true }).click();
  });
}

for (const width of [800, 1280]) {
  test(`essential controls stay reachable with 150% app fonts at ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 800 ? 600 : 800 });
    await ready(page);
    await page.evaluate(() => {
      window.__uiAuditStore.useDAWStore.getState().setUIFontScale(1.5);
    });
    await expect(page.locator('html')).toHaveCSS('font-size', '24px');
    for (const name of ['Audio Settings', 'AI Tools', 'Grid, Snap, and Quantize settings', 'Enable Metronome', 'Go to Start']) {
      const control = page.getByRole('button', { name, exact: true });
      const r = await control.boundingBox();
      expect(r, name).not.toBeNull();
      expect(r!.x, name).toBeGreaterThanOrEqual(0);
      expect(r!.x + r!.width, name).toBeLessThanOrEqual(width + 1);
      expect(await control.evaluate(el => {
        const r = el.getBoundingClientRect();
        return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
      }), name).toBe(true);
    }
    const name = page.getByRole('textbox', { name: 'Track name', exact: true });
    expect(await name.evaluate(el => {
      const r = el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
    })).toBe(true);
    await page.getByRole('button', { name: 'Audio Settings', exact: true }).click();
    await expect(page.getByRole('dialog', { name: 'Audio Settings', exact: true })).toBeVisible();
  });
}

for (const kind of ['settings', 'plugins']) {
  test(`${kind} preserves remapped close and focused text editing`, async ({ page }) => {
    await ready(page);
    await page.evaluate(kind => {
      const { useDAWStore: store } = window.__uiAuditStore;
      store.setState({ customShortcuts: { 'modal.close': { common: ['F8'] } } });
      if (kind === 'settings') store.setState({ showSettings: true });
      else store.getState().openPluginBrowser(store.getState().tracks[0].id);
    }, kind);
    const dialog = page.getByRole('dialog').last();
    await expect(dialog).toBeVisible();
    if (kind === 'plugins') {
      const search = dialog.getByPlaceholder('Search plugins, makers, categories...');
      await search.fill('Compressor');
      await search.press('ControlOrMeta+a');
      await search.press('Backspace');
      await expect(search).toHaveValue('');
    }
    await page.keyboard.press('Escape');
    await expect(dialog).toBeVisible();
    await page.keyboard.press('F8');
    await expect(dialog).toBeHidden();
  });
}

test('MIDI grid owns Delete and Undo without deleting tracks', async ({ page }) => {
  await ready(page);
  await page.evaluate(() => {
    const { useDAWStore: store, createDefaultTrack } = window.__uiAuditStore;
    store.setState({ tracks: [createDefaultTrack('a', 'Audio'), createDefaultTrack('m', 'Piano', '#6292be', 'midi')], showMixer: false });
    const id = store.getState().addMIDIClip('m', 0, 4);
    store.getState().addMIDINote('m', id, .5, 60, 1, 96);
    store.getState().openPianoRoll('m', id);
  });
  const grid = page.locator('[data-qa="piano-roll-grid-stage"]');
  await grid.click({ position: { x: 280, y: 15 } });
  const state = () => page.evaluate(() => {
    const s = window.__uiAuditStore.useDAWStore.getState();
    return { tracks: s.tracks.length, events: s.tracks.find((t: {id: string}) => t.id === 'm')?.midiClips[0]?.events.length };
  });
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.press('Delete');
  expect(await state()).toEqual({ tracks: 2, events: 0 });
  await page.keyboard.press('ControlOrMeta+z');
  expect(await state()).toEqual({ tracks: 2, events: 2 });
});

test('Strum Chords in the piano roll validates, cancels and reverses a real selection in one Undo', async ({ page }, testInfo) => {
  await ready(page);
  await page.evaluate(() => {
    const { useDAWStore: store, createDefaultTrack } = window.__uiAuditStore;
    store.setState({ tracks: [createDefaultTrack('m', 'Guitar', '#6292be', 'midi')], showMixer: false });
    const id = store.getState().addMIDIClip('m', 0, 4);
    for (const pitch of [48, 60, 67]) store.getState().addMIDINote('m', id, .5, pitch, .25, 96);
    store.getState().openPianoRoll('m', id);
  });
  const events = () => page.evaluate(() => window.__uiAuditStore.useDAWStore.getState().tracks[0].midiClips[0].events);
  const before = await events();
  const grid = page.locator('[data-qa="piano-roll-grid-stage"]');
  const position = { x: 280, y: 15 };
  await grid.click({ position });
  await page.keyboard.press('ControlOrMeta+a');
  const dialog = page.getByRole('dialog', { name: 'Strum Chords' });
  const open = async () => {
    await grid.click({ button: 'right', position });
    await page.getByText('Strum Chords...', { exact: true }).click();
    await expect(dialog).toBeVisible();
  };
  await open();
  await expect(dialog.getByLabel('Direction')).toHaveValue('down');
  await expect(dialog.getByLabel('Total spread (ms)')).toHaveValue('36');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  expect(await events()).toEqual(before);
  await open();
  await dialog.getByLabel('Direction').selectOption('up');
  await dialog.getByLabel('Total spread (ms)').fill('130');
  await dialog.getByRole('button', { name: 'Apply' }).click();
  await expect(dialog.getByRole('alert')).toContainText('120');
  expect(await events()).toEqual(before);
  await dialog.getByLabel('Total spread (ms)').fill('50');
  await dialog.getByLabel('Velocity drop').fill('16');
  await expect(dialog.getByRole('alert')).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath('strum.png') });
  await dialog.getByRole('button', { name: 'Apply' }).click();
  await expect(dialog).toBeHidden();
  const after = await events();
  expect(after.filter(e => e.type === 'noteOff')).toEqual(before.filter(e => e.type === 'noteOff'));
  expect(after.find(e => e.note === 48 && e.type === 'noteOn')).toMatchObject({ timestamp: .55, velocity: 80 });
  expect(after.find(e => e.note === 67 && e.type === 'noteOn')).toMatchObject({ timestamp: .5, velocity: 96 });
  await page.keyboard.press('ControlOrMeta+z');
  expect(await events()).toEqual(before);
  await open();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await page.keyboard.press('ControlOrMeta+Shift+p');
  const commands = page.getByRole('combobox', { name: 'Search commands' });
  await commands.fill('Strum Chords');
  await commands.press('Enter');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel('Direction')).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(dialog.getByRole('button', { name: 'Apply' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  expect(await events()).toEqual(before);
});
