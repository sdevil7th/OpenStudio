// playwright-cli run-code --filename tools/audio-device-browser-review.js
// Simulated bridge in a real Chromium page; no interface or microphone access.
async (page) => {
  const checks = [];
  const check = (name, pass) => { checks.push({ name, pass }); if (!pass) throw new Error(name); };
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('http://127.0.0.1:5183/?platform=windows&windowChrome=native');
  await page.locator('[data-qa="app-startup-loading"]').waitFor({ state: 'hidden' });
  const source = await (await page.request.get(new URL('/src/App.tsx', page.url()).href)).text();
  const moduleUrl = name => source.match(new RegExp('from "([^" ]*' + name + '\\.ts[^" ]*)"'))?.[1];
  const storeUrl = moduleUrl('useDAWStore'), bridgeUrl = moduleUrl('NativeBridge');
  if (!storeUrl || !bridgeUrl) throw new Error('Application module identity missing');
  await page.addScriptTag({ type: 'module', content: `
    import { useDAWStore as store } from ${JSON.stringify(storeUrl)};
    import { nativeBridge } from ${JSON.stringify(bridgeUrl)};
    const qa = window.__deviceReview = { store, applies: 0, hold: false, release: null };
    qa.setup = { deviceGeneration: 1, availableTypes: ['ASIO', 'Windows Audio'], inputs: ['Review interface'], outputs: ['Review interface'],
      sampleRates: [48000, 96000], bufferSizes: [64,128,256], bufferSizesSampleRate: 48000,
      current: { audioDeviceType: 'ASIO', inputDevice: 'Review interface', outputDevice: 'Review interface',
        sampleRate: 48000, bufferSize: 64, audioDeviceRunning: true, audioDeviceStatus: 'running',
        inputLatencySamples: 96, outputLatencySamples: 144 } };
    nativeBridge.getAudioDeviceSetup = async () => structuredClone(qa.setup);
    nativeBridge.queryAudioDeviceSetup = async draft => {
      const result = { ...structuredClone(qa.setup), current: { ...qa.setup.current, ...draft,
        sampleRate: draft.sampleRate || 48000, bufferSize: draft.bufferSize || 64 } };
      if (qa.hold) await new Promise(resolve => qa.release = resolve);
      return result;
    };
    nativeBridge.applyAudioDeviceSetup = async draft => {
      qa.applies++; qa.setup.current = { ...qa.setup.current, ...draft, audioDeviceRunning: true, audioDeviceStatus: 'running' };
      qa.setup.deviceGeneration++; return { success: true, setup: structuredClone(qa.setup) };
    };
    nativeBridge.getAudioDebugSnapshot = async () => null;
    nativeBridge.panicMIDI = async () => {};
    store.setState({ showSettings: false, showGettingStarted: false, inputProfileOnboardingSeen: true, autoBackupEnabled: false });
  ` });
  await page.waitForFunction(() => !!window.__deviceReview);
  await page.getByRole('button', { name: /^Audio Settings:/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Audio Settings' });
  await dialog.getByRole('combobox', { name: 'ASIO Driver' }).waitFor();
  check('driver_latency_separate_from_processing_buffer', (await dialog.innerText()).includes('input 2.00 ms · output 3.00 ms')
    && (await dialog.innerText()).includes('One processing buffer: 1.33 ms'));
  for (const width of [1440, 900, 480]) {
    await page.setViewportSize({ width, height: 900 });
    const geometry = await dialog.evaluate(el => {
      const items = [...el.querySelectorAll('select,button')].filter(e => e.getBoundingClientRect().width > 0);
      return { overflow: el.scrollWidth > el.clientWidth + 1, valid: items.every(e => {
        const r = e.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.width >= 24 && r.height >= 24;
      }) };
    });
    check('controls_fit_' + width, !geometry.overflow && geometry.valid);
    await page.screenshot({ path: 'output/playwright/item5-settings-' + width + '.png' });
  }
  await page.keyboard.press('Tab');
  check('keyboard_focus_remains_visible_in_dialog', await dialog.evaluate(el => el.contains(document.activeElement)
    && document.activeElement.matches(':focus-visible')));
  await dialog.getByRole('combobox', { name: 'Buffer Size' }).selectOption('128');
  await page.waitForFunction(() => document.querySelector('[role="dialog"]')?.textContent.includes('Pending: 48,000 Hz · 128 samples'));
  check('pending_edit_does_not_apply', await page.evaluate(() => window.__deviceReview.applies === 0));
  await page.evaluate(() => { const qa = window.__deviceReview; qa.setup.current.audioDeviceRunning = false;
    qa.setup.current.audioDeviceStatus = 'error'; qa.setup.deviceGeneration++; window.dispatchEvent(new Event('focus')); });
  await dialog.getByRole('button', { name: 'Retry' }).waitFor();
  check('disconnect_retains_draft_and_blocks_apply', await dialog.getByRole('combobox', { name: 'Buffer Size' }).inputValue() === '128'
    && await dialog.getByRole('button', { name: 'Apply', exact: true }).isDisabled());
  check('stopped_device_hides_active_latency', !(await dialog.innerText()).includes('Driver latency:')
    && (await dialog.innerText()).includes('Audio is unavailable.'));
  await page.waitForFunction(() => document.querySelector('button[aria-label="Audio Settings: Audio unavailable"]'));
  check('menu_status_reports_unavailable', true);
  await page.waitForTimeout(1150);
  check('repeated_poll_preserves_recovery_message', await dialog.getByRole('button', { name: 'Retry' }).isVisible());
  await dialog.getByRole('button', { name: 'Retry' }).click();
  await dialog.getByRole('button', { name: 'Apply', exact: true }).click();
  await page.waitForFunction(() => window.__deviceReview.applies === 1);
  await page.waitForFunction(() => document.querySelector('[role="dialog"]')?.textContent.includes('Active audio: 48,000 Hz · 128 samples.'));
  check('explicit_retry_and_apply_recovers', !(await dialog.innerText()).includes('Audio is unavailable.'));
  await page.evaluate(() => { const qa = window.__deviceReview;
    qa.store.setState({ transport: { ...qa.store.getState().transport, isRecording: true } }); });
  check('recording_blocks_driver_panel_and_apply', await dialog.getByRole('button', { name: 'Open ASIO Control Panel' }).isDisabled()
    && await dialog.getByRole('button', { name: 'Apply', exact: true }).isDisabled());
  await page.evaluate(() => { const qa = window.__deviceReview;
    qa.store.setState({ transport: { ...qa.store.getState().transport, isRecording: false } }); qa.hold = true; });
  await dialog.getByRole('combobox', { name: 'Buffer Size' }).selectOption('256');
  await page.waitForFunction(() => !!window.__deviceReview.release);
  await page.evaluate(() => { const qa = window.__deviceReview; qa.setup.current.bufferSize = 64;
    qa.setup.deviceGeneration++; window.dispatchEvent(new Event('focus')); });
  await dialog.getByRole('button', { name: 'Retry' }).waitFor();
  await page.evaluate(() => { window.__deviceReview.hold = false; window.__deviceReview.release(); });
  await page.waitForTimeout(150);
  check('late_query_cannot_replace_hotplug_recovery_state', await dialog.getByRole('button', { name: 'Retry' }).isVisible()
    && await dialog.getByRole('combobox', { name: 'Buffer Size' }).inputValue() === '256');
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await page.getByRole('button', { name: /^Audio Settings:/ }).click();
  await dialog.getByRole('combobox', { name: 'Audio System' }).selectOption('WASAPI');
  await dialog.getByRole('combobox', { name: 'Output Device' }).selectOption('');
  check('input_only_selection_is_available', await dialog.getByRole('combobox', { name: 'Output Device' }).inputValue() === '');
  await dialog.getByRole('button', { name: 'Apply', exact: true }).click();
  await page.waitForFunction(() => window.__deviceReview.applies === 2);
  check('input_only_apply_preserves_disabled_output', await page.evaluate(() => window.__deviceReview.setup.current.outputDevice === ''
    && window.__deviceReview.setup.current.inputDevice === 'Review interface'));
  await dialog.getByRole('combobox', { name: 'Input Device' }).selectOption('');
  check('disabled_input_is_selectable', await dialog.getByRole('combobox', { name: 'Input Device' }).inputValue() === '');
  await page.screenshot({ path: 'output/playwright/item5-disabled-side.png' });
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  return { checks, overallPass: checks.every(c => c.pass), nativeWebViewHardwareAndListening: 'not_asserted' };
}
