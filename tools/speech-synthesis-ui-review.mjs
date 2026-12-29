import { createRequire } from 'node:module';
import { access, readFile, readdir, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';

const require = createRequire(new URL('../frontend/package.json', import.meta.url));
const { chromium } = require('playwright');
const option = name => process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : undefined;
const app = option('--app');
const output = option('--output');
const phase = option('--phase');
const references = option('--references');
const donorReview = process.argv.includes('--donor-review');
const directionReview = process.argv.includes('--direction-review');
const banglaPerformance = process.argv.includes('--bangla-performance');
const bengaliScene = 'তুমি এখানে। ভেবেছিলাম তোমাকে আর কখনও দেখব না।';
const performanceRefs = {
  neutral: '447b345ae708e7d21f14d2713e78cd699a2f0028bcc369c5d94f3e132f1b98d0',
  whisper: 'f0529e0a5ab89b847f8ee850f9a71e7b48c099db3178efd55abd50eb2589cf54',
};
const generationTimeout = donorReview ? 300000 : 120000;
// A single permitted fixture. Never apply its transcript or permission to a different recording.
const donorSource = 'https://huggingface.co/kyutai/tts-voices/blob/323332d33f997de8394f24a193e1a76df720e01a/voice-donations/3973.wav';
const donorPermission = 'Kyutai Unmute Voice Donation Project, CC0. Donor permits synthesis. '
  + 'Source ' + donorSource + ', 4.530 to 9.850 seconds. '
  + 'https://kyutai.org/legal/Terms%20of%20Use%20-%20Unmute%20Voice%20Donation%20Project%20v1.pdf';
const donorHash = 'a69b824be05c96edf567439284662811090f4543f0dbba1de9fd00e53c6acdf0';
const donorWords = 'Gleason also performed in other media. He made the opening day roster.';
const donorScripts = {
  english: 'We’ll meet at the studio at six this evening.',
  hindi: 'आज शाम छह बजे हम स्टूडियो में मिलेंगे।',
  dub: 'क्या आपको मेरी आवाज़ साफ़ सुनाई दे रही है?',
};
const voiceLabel = tag => banglaPerformance ? 'Thorsten ' + tag : donorReview ? 'Kyutai donor 3973' : 'Synthetic QA ' + tag;
const digest = data => createHash('sha256').update(data).digest('hex');
const liveAudio = process.argv.includes('--live-audio');
const measureLoad = process.argv.includes('--measure-load');
const playbackBuffer = Number(option('--playback-buffer') || 0);
const project = path.join(output, 'speech.osproj');
const assets = await readdir(path.join(path.dirname(app), 'webui/assets'));
const bridgeFile = assets.find(name => /^NativeBridge-.*\.js$/.test(name));

let browser, page, lastConnectionError;
const checks = [], errors = [], timings = {};
const check = (name, pass) => {
  checks.push({ name, pass: !!pass });
  if (!pass) throw new Error(name);
};
const windowReady = async () => {
  for (let i = 0; i < 100; i++) {
    try {
      browser = await chromium.connectOverCDP('http://127.0.0.1:' + option('--port'), { timeout: 1000 });
      return;
    } catch (error) {
      lastConnectionError = error;
      await new Promise(resolve => setTimeout(resolve, 200));
    }
  }
  throw new Error('Native packaged WebView unavailable', { cause: lastConnectionError });
};
const dialog = () => page.getByRole('dialog', { name: 'Speech & Voices', exact: true });
const button = name => dialog().getByRole('button', { name, exact: true });
const field = name => dialog().getByLabel(name, { exact: true });
const pictureFrame = () => dialog().getByRole('img', { name: /^Linked video at/ });
const seek = time => page.evaluate(time => window.__speechUI.store.getState().seekTo(time), time);
const clips = () => page.evaluate(() => window.__speechUI.store.getState().tracks.flatMap(track => track.clips));
const history = () => page.evaluate(async () => {
  const { store, bridge } = window.__speechUI;
  const reply = await bridge.productionLibrary('speechHistory', { projectId: store.getState().projectPersistentId });
  return reply.jobs;
});
const telemetry = () => page.evaluate(() => window.__speechUI.bridge.getRealtimeAudioTelemetry());
// Callback diagnostics are optional. Read the native master meter directly,
// avoiding the frontend-only fallback when qualifying real device output.
async function waitForOutput(condition, threshold = 0.0005) {
  const first = await telemetry();
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, 16));
    const snapshot = await telemetry();
    if (snapshot.lastCallbackCounter <= first.lastCallbackCounter || !condition(snapshot)) continue;
    const peak = await page.evaluate(() => window.__JUCE__.backend.getMasterLevel());
    if (Number.isFinite(peak) && peak > threshold) return { peak, frames: snapshot.lastCallbackCounter };
  }
  throw new Error('No master signal in a fresh native audio callback.');
}
const playhead = position => page.waitForFunction(position => (
  Math.abs(window.__speechUI.store.getState().transport.currentTime - position) < 0.001
), position);

async function openNarration() {
  await page.getByRole('menuitem', { name: 'Insert menu', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Text to Speech…', exact: true }).click();
  await dialog().waitFor();
}

async function observePreview(start, preview = button('Stop preview')) {
  await preview.waitFor({ timeout: generationTimeout });
  const requestedMs = Date.now() - start;
  if (!liveAudio) return { requestedMs };
  const signal = await waitForOutput(() => true);
  return { requestedMs, signalMs: Date.now() - start, ...signal };
}

async function generate(buttonName = 'Generate speech') {
  const before = new Set((await history()).map(job => job.requestId));
  const takes = dialog().locator('.take');
  const count = await takes.count();
  const started = Date.now();
  await button(buttonName).click();
  const onset = liveAudio ? await observePreview(started) : {};
  await takes.nth(count).waitFor({ timeout: generationTimeout });
  const generated = (await history()).find(job => job.state === 'done' && !before.has(job.requestId));
  check('native synthesis publishes a finite take with a verified file identity', generated?.duration > 0
    && generated.sampleRate >= 8000 && generated.sha256?.length === 64);
  await access(generated.filePath);
  if (await button('Stop preview').isVisible()) await button('Stop preview').click();
  return { generated, onset, elapsedMs: Date.now() - started };
}

async function chooseFixture(file, chooserButton) {
  // Supply only the path that a user would choose in the OS file picker. The
  // rest of import, waveform, vault, synthesis and project I/O uses JUCE.
  await page.evaluate(file => {
    const { bridge } = window.__speechUI;
    const restore = bridge.showOpenDialog;
    bridge.showOpenDialog = async () => {
      bridge.showOpenDialog = restore;
      return file;
    };
  }, file);
  await chooserButton.click();
}

async function enroll(tag, words) {
  const input = path.join(references, banglaPerformance ? 'prompt-' + tag + '.wav' : donorReview ? 'ref-en.wav' : 'reference-' + tag + '.wav');
  if (banglaPerformance) check('verified public performance ' + tag,
    Object.hasOwn(performanceRefs, tag) && digest(await readFile(input)) === performanceRefs[tag]);
  if (donorReview) {
    check('the English donor excerpt and transcript match the permitted fixture',
      tag === 'en' && words === donorWords && digest(await readFile(input)) === donorHash);
  }
  await field('Output language').selectOption(banglaPerformance ? 'bn' : tag);
  await field('Speech model').selectOption(banglaPerformance ? 'banglabox-local' : donorReview ? 'qwen3-local' : 'indicf5-local');
  await button('Add my voice').first().click();
  const sheet = page.getByRole('dialog', { name: 'Add my voice' });
  const action = name => sheet.getByRole('button', { name, exact: true });
  const inputField = name => sheet.getByLabel(name, { exact: true });
  await action('Import WAV').click();
  await chooseFixture(input, action('Choose reference WAV'));
  await action('Review excerpt').click();
  const { duration } = await page.evaluate(input => window.__speechUI.bridge.probeMediaFile(input), input);
  await inputField('Reference duration (seconds)').fill(String(Math.floor(duration * 1000) / 1000));
  if (donorReview) await sheet.getByText('Reference words · Optional', { exact: true }).waitFor();
  if (!banglaPerformance) {
    await inputField('Language spoken in reference').selectOption(tag);
    await inputField('Reference interval transcript').fill(words);
    const reviewed = sheet.getByRole('checkbox', { name: /I checked these words/ });
    await reviewed.check();
  }
  if (donorReview) await page.screenshot({ path: path.join(output, 'donor-enrollment.png') });
  if (liveAudio) {
    await action('Play preview').click();
    await observePreview(Date.now(), action('Stop preview'));
    await action('Stop preview').click();
  }
  await action('Continue to save').click();
  await inputField('Voice name').fill(voiceLabel(tag));
  await inputField('Whose voice is this?').selectOption('permission');
  await inputField('Allowed use').fill('Isolated local software verification');
  await inputField('Synthesis permission evidence').fill(banglaPerformance
    ? 'Thorsten-Voice 2021.06 emotional dataset, CC0, https://zenodo.org/records/5525023. Official German ' + tag + ' sample repeated with a 220 ms gap.' : donorReview
    ? donorPermission : 'Locally generated eSpeak fixture. No human speaker.');
  await sheet.getByRole('checkbox', { name: /I have this speaker/ }).check();
  await action('Save voice').click();
  await sheet.waitFor({ state: 'hidden' });
  const result = await page.evaluate(async label => {
    const reply = await window.__speechUI.bridge.productionLibrary('speechCloneList', {});
    return reply.references.find(row => row.label === label);
  }, voiceLabel(tag));
  if (banglaPerformance) check(tag + ' performed reference saved with permission, audio only',
    result?.rights === 'permission' && !result.transcript?.sha256);
  else check(tag + ' reference saved with exact reviewed language and private transcript metadata',
    result?.transcript?.language === tag && result.transcript.revision === 1 && !('text' in result.transcript)
    && result.transcript.sha256 === digest(words));
  if (donorReview) check('permission and full excerpt saved', result.rights === 'permission'
    && result.start === 0 && result.sampleRate === 24000 && Math.abs(result.duration - 5.32) < 1 / 24000);
  const vaultFile = path.join(output, 'production-data', 'VoiceCloning', 'references', result.id + '.voice');
  check(tag + ' actual vault entry is sealed', !(await readFile(vaultFile)).includes(banglaPerformance
    ? (await readFile(input)).subarray(0, 128) : Buffer.from(words)));
  return result;
}

async function render(clip, name) {
  const filePath = path.join(output, name + '.wav');
  check(name + ' native render', await page.evaluate(({ clip, filePath }) => (
    window.__speechUI.bridge.renderProject({
      source: 'selected_items_master', includedClipIds: [clip.id], startTime: 0, endTime: clip.startTime + clip.duration,
      filePath, format: 'wav', sampleRate: clip.sampleRate, bitDepth: 32, channels: 2,
      normalize: false, addTail: false, tailLength: 0,
    })
  ), { clip, filePath }));
  await access(filePath);
}

async function captureDonorTake(donor, name, result) {
  const { generated, elapsedMs, onset } = result;
  const english = name === 'english';
  const script = donorScripts[name] ?? donorScripts.dub;
  const policies = english ? ['qwen-reference-text-seed42-max250-v1', 'qwen-reference-text-seed43-max250-v1'] : ['indicf5-reference-text-hi-v2'];
  check(name + ' uses the same permitted donor, reviewed words and intended model',
    generated.clone?.id === donor.id && generated.clone.sha256 === donor.voiceHash
    && generated.clone.transcript?.sha256 === digest(donorWords)
    && generated.clone.evidence === 'sha256:' + digest(donorPermission)
    && generated.provider === (english ? 'qwen3-local' : 'indicf5-local')
    && generated.language === (english ? 'English' : 'Hindi') && generated.text === script
    && policies.includes(generated.generationPolicy) && (english ? generated.endOfSpeech : generated.completed));
  donor.takes[name] = generated;
  timings[name] = { elapsedMs, onset };
  await writeFile(path.join(output, 'donor-takes.json'), JSON.stringify(donor, null, 2));
  await dialog().locator('.scrub .shape svg rect').first().waitFor({ state: 'attached', timeout: 15000 });
  await page.screenshot({ path: path.join(output, 'donor-' + name + '.png') });
}

async function qualifyDonor() {
  await button('Paragraph').click();
  const ref = await enroll('en', donorWords);
  const donor = { id: ref.id, voiceHash: ref.sha256, source: donorSource, excerptSha256: donorHash, takes: {} };
  await field('Paragraph 2').fill(donorScripts.english);
  await captureDonorTake(donor, 'english', await generate());

  await button('Paragraph').click();
  await field('Output language').selectOption('hi');
  // Do not choose the reference again. This transition must retain the donor.
  check('switching to Hindi automatically selects IndicF5 and keeps the enrolled speaker',
    await field('Speech model').inputValue() === 'indicf5-local'
    && await dialog().locator('.voicepick').getByText(voiceLabel('en'), { exact: true }).isVisible());
  await field('Paragraph 3').fill(donorScripts.hindi);
  await captureDonorTake(donor, 'hindi', await generate());
  return donor;
}

async function exercisePicture(voiceId, donor, whisper) {
  const tag = donor ? 'hi' : 'bn';
  const file = path.join(output, 'picture.mp4');
  await page.evaluate(file => window.__speechUI.store.getState().importMedia(file, '', 0), file);
  await page.waitForFunction(() => window.__speechUI.store.getState().tracks.some(track => track.linkedVideoOwner));
  await button('Dub to picture').click();
  await pictureFrame().waitFor({ timeout: 30000 });
  check('JUCE decodes a frame from the linked picture in the Dub view', true);
  if (voiceId) {
    await field('Output language').selectOption(tag);
    await field('Speech model').selectOption(banglaPerformance ? 'banglabox-local' : 'indicf5-local');
    await selectSavedVoice(banglaPerformance ? 'neutral' : tag);
  } else {
    await field('Output language').selectOption('en');
  }
  const cueTime = 2.5;
  await seek(cueTime);
  await playhead(cueTime);
  await page.waitForFunction(cueTime => {
    const frame = document.querySelector('[aria-label="Speech & Voices"] [data-video-frame-time]')
      || document.querySelector('[data-video-frame-time]');
    return frame && Math.abs(Number(frame.dataset.videoFrameTime) - cueTime) <= 1 / 24;
  }, cueTime);
  check('picture follows a seek to the dialogue cue', true);
  await button('Line').click();
  await field('New dialogue line').fill(banglaPerformance ? bengaliScene : donor ? donorScripts.dub : voiceId ? 'খবরটা সত্যি?' : 'Is the news true?');
  await button('Save line').click();
  if (voiceId) await selectSavedVoice(banglaPerformance ? 'neutral' : tag);
  const first = await generate();
  const { generated } = first;
  timings.dub = first.onset;
  if (donor) await captureDonorTake(donor, 'dub', first);
  else if (voiceId) check('Bengali dubbing uses the permitted Bengali reference', generated.clone?.id === voiceId);
  if (generated.duration > 4 + 1e-7) await button('Extend to take').click();
  await button('Approve & next').click();
  await button('Reopen line').waitFor();
  check('approval retains the reading without editing the arrangement', !(await clips()).some(clip => clip.dialoguePlacement));
  await button('Insert on timeline').click();
  await page.waitForFunction(() => window.__speechUI.store.getState().tracks.flatMap(t => t.clips).some(c => c.dialoguePlacement));
  const clip = (await clips()).find(clip => clip.dialoguePlacement);
  check('approved dub places the actual generated WAV at the picture cue',
    clip.startTime === cueTime && Math.abs(clip.duration - generated.duration) < 0.000001 && clip.filePath === generated.filePath);
  await button('Undo').click();
  await page.waitForFunction(() => !window.__speechUI.store.getState().tracks.flatMap(t => t.clips).some(c => c.dialoguePlacement));
  await button('Redo').click();
  await page.waitForFunction(id => window.__speechUI.store.getState().tracks.flatMap(t => t.clips).some(c => c.id === id), clip.id);
  check('dub Undo/Redo preserves the placed clip identity', true);
  await button('Reopen line').click();
  if (banglaPerformance) {
    await button('Direct line').click();
    const sheet = page.getByRole('dialog', { name: 'Line performance' });
    await sheet.getByRole('button', { name: 'Afraid', exact: true }).click();
    await sheet.getByRole('button', { name: 'Save direction' }).click();
    await sheet.waitFor({state:'hidden'});
    await selectSavedVoice('whisper');
    await button('This line').click();
    await dialog().locator('.voicepick').getByText(/Line override/).waitFor();
    await page.screenshot({path:path.join(output,'performed-reference.png')});
  }
  const second = await generate('New take');
  const replacement = second.generated;
  if (banglaPerformance) check('new take uses the alternate performed reference and revised boundaries',
    replacement.clone?.id === whisper.id && whisper.id !== voiceId && [generated, replacement].every(t =>
      t.provider === 'banglabox-local' && t.text === bengaliScene && t.generationPolicy === 'banglabox-reference-audio-v2'));
  if (donor) await captureDonorTake(donor, 'replacement', second);
  if (replacement.duration > Math.max(4, generated.duration) + 1e-7) await button('Extend to take').click();
  await button('Approve & next').click();
  await button('Replace on timeline').click();
  check('approval and requesting replacement preserve the first placement',
    (await clips()).find(c => c.id === clip.id)?.filePath === clip.filePath);
  await button('Confirm replacement').click();
  const assertPlacement = async (label, expected) => {
    await page.waitForFunction(({ id, file }) => {
      const all = window.__speechUI.store.getState().tracks.flatMap(t => t.clips).filter(c => c.dialoguePlacement);
      return all.length === 1 && all[0].id === id && all[0].filePath === file;
    }, { id: clip.id, file: expected.filePath });
    const placed = (await clips()).find(c => c.id === clip.id);
    check(label, placed.startTime === cueTime && placed.speechSynthesis.requestId === expected.requestId
      && Math.abs(placed.duration - expected.duration) < 0.000001);
    return placed;
  };
  const updated = await assertPlacement('replacement changes the reading in place', replacement);
  await button('Undo').click();
  await assertPlacement('replacement Undo restores the first take', generated);
  await button('Redo').click();
  await assertPlacement('replacement Redo restores the second take', replacement);
  check('the old reading is retained separately', updated.dialoguePlacement.takeId !== clip.dialoguePlacement.takeId
    && updated.filePath !== clip.filePath);
  return { dub: updated, superseded: clip };
}

async function inspectPerformance(dub, sample) {
  const retained = await page.evaluate(({ cueId, designId }) => {
    const { productionDocument: doc, tracks } = window.__speechUI.store.getState();
    const cue = doc.cues.find(c => c.id === cueId);
    const voice = doc.voices.find(v => v.design?.origin.designId === designId);
    const takes = cue.dialogue.takes.filter(t => t.voiceId === voice?.id);
    const placements = tracks.flatMap(t => t.clips).filter(c => c.dialoguePlacement?.cueId === cueId);
    return { cue, voice, takes, placements };
  }, { cueId: dub.dialoguePlacement.cueId, designId: sample.id });
  const { cue, voice, takes, placements } = retained;
  check('designed alternative retains a separate WAV and the reviewed direction',
    cue.dialogue.takes.length === 3 && takes.length === 1 && voice?.filePath !== sample.filePath
    && cue.dialogue.direction?.includes('Heartbroken') && voice.design.cueId === cue.id && voice.design.language === 'en' && voice.design.text === cue.text
    && voice.design.origin.sampleSha256 === sample.sha256 && voice.design.origin.descriptionHash === sample.descriptionHash
    && Math.abs(takes[0].duration - sample.duration) < 1e-6 && digest(await readFile(voice.filePath)) === sample.sha256);
  check('keeping an alternative leaves approval and the placed replacement unchanged',
    cue.dialogue.status === 'approved' && cue.dialogue.accepted?.takeId === dub.dialoguePlacement.takeId
    && placements.length === 1 && placements[0].id === dub.id && placements[0].filePath === dub.filePath
    && placements[0].dialoguePlacement.takeId === dub.dialoguePlacement.takeId);
  return { sample, takeId: takes[0].id, filePath: voice.filePath };
}

async function exercisePerformance(dub) {
  const library = action => page.evaluate(action => window.__speechUI.bridge.productionLibrary(action, {}), action);
  check('isolated VoiceDesign is installed without previous previews',
    (await library('speechDesignStatus')).ready && (await library('speechDesignList')).samples.length === 0);
  await button('Direct line').click();
  const sheet = page.getByRole('dialog', { name: 'Line performance', exact: true });
  const action = name => sheet.getByRole('button', { name, exact: true });
  await action('Sad').click();
  await action('Design a new voice').click();
  await page.screenshot({ path: path.join(output, 'direction-controls.png') });
  const started = Date.now();
  await action('Generate preview').click();
  await action('Play preview').waitFor({ timeout: 360000 });
  const generatedMs = Date.now() - started;
  const { samples } = await library('speechDesignList');
  const [sample] = samples;
  check('VoiceDesign generated a verified English preview for this exact saved cue',
    samples.length === 1 && sample.endOfSpeech === true && sample.language === 'en' && sample.sampleRate === 24000
    && sample.duration > 0 && sample.duration < 20 && sample.scriptHash === digest(dub.speechSynthesis.text)
    && digest(await readFile(sample.filePath)) === sample.sha256);
  const keep = action('Keep as take');
  check('an unreviewed performance cannot be kept', !(await keep.isVisible()) || await keep.isDisabled());
  const playback = Date.now();
  await action('Play preview').click();
  const onset = await observePreview(playback, action('Stop preview'));
  await action('Play preview').waitFor({ timeout: 30000 });
  timings.direction = { generatedMs, onset };
  await sheet.getByRole('checkbox', { name: /I reviewed this preview/ }).check();
  await page.screenshot({ path: path.join(output, 'direction-preview.png') });
  await keep.click();
  await sheet.waitFor({ state: 'hidden' });
  const direction = await inspectPerformance(dub, sample);
  await writeFile(path.join(output, 'direction.json'), JSON.stringify(direction, null, 2));
  await page.screenshot({ path: path.join(output, 'direction-retained.png') });
  return direction;
}

async function exportDub(fixture) {
  const cue = await page.evaluate(id => window.__speechUI.store.getState().productionDocument.cues.find(
    cue => cue.id === id), fixture.dub.dialoguePlacement.cueId);
  check('project recall retains all takes and the approved replacement',
    cue.dialogue.takes.length === (directionReview ? 3 : 2) && cue.dialogue.accepted.takeId === fixture.dub.dialoguePlacement.takeId
    && cue.dialogue.takes.some(take => take.id === fixture.superseded.dialoguePlacement.takeId));
  if (directionReview) {
    const retained = await inspectPerformance(fixture.dub, fixture.direction.sample);
    check('the additional designed performance survives project reopening',
      retained.takeId === fixture.direction.takeId && retained.filePath === fixture.direction.filePath);
  }
  if (donorReview) check('recalled picture line is Hindi', cue.dialogue.language === 'hi' && cue.text === donorScripts.dub);
  if (banglaPerformance) check('recall preserves the line override and separate acting note',
    cue.dialogue.language === 'bn' && cue.text === bengaliScene && cue.dialogue.direction?.includes('Almost whisper')
    && cue.voiceOverride?.voiceId === fixture.dub.speechSynthesis.clone.id);
  await button('Export').click();
  const disclosure = page.locator('summary').filter({ hasText: /^Export video$/ });
  await disclosure.waitFor();
  if (!(await disclosure.evaluate(summary => summary.parentElement.open))) await disclosure.click();
  const panel = page.getByRole('region', { name: 'Video export', exact: true });
  const input = name => panel.getByLabel(name, { exact: true });
  await input('Delivery parent folder').fill(output);
  await input('New delivery folder').fill('delivery');
  await panel.getByRole('button', { name: 'Use picture bounds' }).click();
  await input('Video delivery format').selectOption('mkv');
  await input('Audio delivery').selectOption(cue.dialogue.language.toLowerCase());
  await panel.getByRole('checkbox', { name: /Include timed cues as SRT/ }).check();
  await panel.getByRole('button', { name: 'Export video package' }).click();
  const file = path.join(output, 'delivery', 'delivery.json');
  for (let i = 0; i < 600; ++i) {
    if (await access(file).then(() => true, () => false)) break;
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  const manifest = JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, ''));
  check('selected-language export includes only the current placement',
    manifest.audioLanguage === cue.dialogue.language.toLowerCase()
    && manifest.includedItems.length === 1 && manifest.includedItems[0].role === 'dialogue'
    && manifest.includedItems[0].start === fixture.dub.startTime
    && Math.abs(manifest.includedItems[0].duration - fixture.dub.duration) < 1e-6
    && !('filePath' in manifest.includedItems[0]) && !('sourceSha256' in manifest.includedItems[0]));
}

async function selectSavedVoice(tag) {
  await button('Voice library').click();
  const library = page.getByRole('dialog', { name: 'Voice library' });
  await library.getByRole('button', { name: new RegExp('^' + voiceLabel(tag)) }).click();
  await library.waitFor({ state: 'hidden' });
}

async function qualifyQwen(voiceId) {
  const samples = [
    ['en', 'English', 'The door is open.'], ['zh', 'Chinese', '门开了。'],
    ['ja', 'Japanese', 'ドアが開いています。'], ['ko', 'Korean', '문이 열렸어요.'],
    ['de', 'German', 'Die Tür ist offen.'], ['fr', 'French', 'La porte est ouverte.'],
    ['ru', 'Russian', 'Дверь открыта.'], ['pt', 'Portuguese', 'A porta está aberta.'],
    ['es', 'Spanish', 'La puerta está abierta.'], ['it', 'Italian', 'La porta è aperta.'],
  ];
  timings.qwen = [];
  const paragraph = field('Paragraph 2');
  const original = await paragraph.inputValue();
  for (const [tag, language, words] of samples) {
    await paragraph.focus();
    await field('Output language').selectOption(tag);
    await field('Speech model').selectOption('qwen3-local');
    await selectSavedVoice('bn');
    await paragraph.fill(words);
    const { generated, elapsedMs, onset } = await generate();
    check('Qwen ' + language + ' output and enrolled voice', generated.language === language
      && generated.clone?.id === voiceId && generated.sampleRate === 24000);
    timings.qwen.push({ tag, language, elapsedMs, onset, duration: generated.duration,
      sha256: generated.sha256, requestId: generated.requestId });
    await writeFile(path.join(output, 'qwen-languages.json'), JSON.stringify(timings.qwen, null, 2));
  }
  await paragraph.fill(original);
}

async function measurePlaybackLoad() {
  const trackCount = 24;
  const replay = button('New take');
  await openNarration();
  await field('Output language').selectOption('bn');
  await field('Speech model').selectOption('indicf5-local');
  await selectSavedVoice('bn');
  await button('Paragraph').click();
  await field('Paragraph 3').fill('খবরটা সত্যি?');
  await generate();
  const idle = [];
  for (let i = 0; i < 3; i++) idle.push((await generate('New take')).onset);
  await button('Close Speech & Voices').click();
  await page.evaluate(async ({ trackCount, file }) => {
    const store = window.__speechUI.store;
    for (let i = 0; i < trackCount; i++) {
      const id = crypto.randomUUID();
      store.getState().addTrack({ id, name: 'Speech QA load ' + (i + 1), type: 'audio' });
      await store.getState().setTrackVolume(id, -48);
      await store.getState().importMedia(file, id, 18);
    }
    const state = store.getState();
    if (!state.transport.loopEnabled) state.toggleLoop();
    state.setLoopRegion(18, 25);
    await store.getState().seekTo(18);
  }, { trackCount, file: path.join(output, 'load.wav') });

  const startPlayback = async () => {
    await seek(18);
    await page.evaluate(() => window.__speechUI.store.getState().play());
    await waitForOutput(value => value.transportPlaying && value.transportPosition > 18.25, 0.0001);
  };
  const stopPlayback = () => page.evaluate(() => window.__speechUI.store.getState().stop());
  const delta = (before, after) => Object.fromEntries([
    'lastCallbackCounter', 'lifetimeAudioCallbackDeadlineMissCount', 'audioCallbackArrivalGapCount',
    'audioDeviceXRunCount', 'audioHostXRunCount', 'audioDriverXRunCount',
  ].map(name => [name, before[name] >= 0 && after[name] >= before[name] ? after[name] - before[name] : null]));

  const loaded = [];
  await openNarration();
  await field('Paragraph 3').focus();
  const previousSetup = playbackBuffer ? await page.evaluate(async () => (
    (await window.__speechUI.bridge.getAudioDeviceSetup()).current
  )) : undefined;
  try {
    if (previousSetup) {
      await applyReviewBuffer({ ...previousSetup, bufferSize: playbackBuffer });
      timings.playbackBuffer = (await telemetry()).blockSize;
    }
    await comparePlaybackWindows();
  } finally {
    if (previousSetup) await applyReviewBuffer(previousSetup);
  }

  async function comparePlaybackWindows() {
    await startPlayback();
    try {
      const before = await telemetry();
      const start = Date.now();
      for (let i = 0; i < 3; i++) {
        const prior = new Set((await history()).map(job => job.requestId));
        const began = Date.now();
        await replay.click();
        await dialog().locator('.take').nth(i + 4).waitFor({ timeout: 120000 });
        const elapsedMs = Date.now() - began;
        const generated = (await history()).find(job => (
          job.state === 'done' && !prior.has(job.requestId)
        ));
        check('loaded playback generation publishes a new completed take', !!generated);
        loaded.push({ elapsedMs, reusedModel: generated.reusedModel, reusedPrompt: generated.reusedPrompt,
          hostXRunsSinceStart: delta(before, await telemetry()).audioHostXRunCount });
      }
      const after = await telemetry();
      timings.load = { trackCount, idle, loaded, wallMs: Date.now() - start, concurrent: delta(before, after) };
      check('live transport stays running during warm generation', after.transportPlaying);
    } finally {
      await stopPlayback();
    }
    await startPlayback();
    try {
      const before = await telemetry();
      await new Promise(resolve => setTimeout(resolve, timings.load.wallMs));
      timings.load.baseline = delta(before, await telemetry());
    } finally {
      await stopPlayback();
    }
  }
}

async function applyReviewBuffer(setup) {
  const result = await page.evaluate(async setup => {
    const { store, bridge } = window.__speechUI;
    const result = await bridge.applyAudioDeviceSetup(setup);
    await store.getState().refreshAudioDeviceSetup();
    return result;
  }, setup);
  if (!result.success || result.setup.current.bufferSize !== setup.bufferSize) {
    throw new Error('Device did not accept the review buffer of ' + setup.bufferSize + ' samples: ' + (result.error || 'different size reported'));
  }
}

await windowReady();
try {
  for (let i = 0; i < 100; i++) {
    page = browser.contexts().flatMap(context => context.pages()).find(tab => tab.url().startsWith('https://juce.backend'));
    if (page) break;
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  if (!page) throw new Error('Packaged JUCE page unavailable');
  page.on('pageerror', error => errors.push(error.message));
  await page.addLocatorHandler(page.getByRole('dialog', { name: 'Recover an interrupted session', exact: true }), async recovery => {
    await recovery.getByRole('button', { name: 'Later', exact: true }).click();
  });
  await page.waitForSelector('[aria-label="Main workspace"]', { timeout: 30000 });
  await page.locator('[data-qa="app-startup-loading"]').waitFor({ state: 'hidden' });
  await page.evaluate(async ({ bridgeFile, project }) => {
    const app = await import(document.querySelector('script[type="module"][src]').src);
    const store = Object.values(app).find(value => typeof value?.getState === 'function' && Array.isArray(value.getState()?.tracks));
    const bridgeModule = await import(new URL('./assets/' + bridgeFile, location.href).href);
    const bridge = Object.values(bridgeModule).find(value => typeof value?.productionLibrary === 'function');
    if (!store || !bridge?.isNative) throw new Error('Actual native store and bridge unavailable');
    window.__speechUI = { store, bridge };
    store.setState({ autoBackupEnabled: false, showGettingStarted: false, inputProfileOnboardingSeen: true,
      projectName: 'Speech workspace review', projectPath: project });
  }, { bridgeFile, project });
  if (liveAudio) {
    const device = await telemetry();
    check('a live audio device is running', device.activeOutputChannels > 0 && device.lastCallbackCounter > 0);
    timings.device = { blockSize: device.blockSize, sampleRate: device.sampleRate, outputChannels: device.activeOutputChannels };
  }

  if (phase === 'recall') {
    const fixture = JSON.parse(await readFile(path.join(output, 'fixture.json'), 'utf8'));
    check('fixture matches the requested review mode', !!fixture.donor === donorReview && !!fixture.direction === directionReview);
    check('a fresh native process loads the saved project', await page.evaluate(project => (
      window.__speechUI.store.getState().loadProject(project)
    ), project));
    await openNarration();
    await dialog().locator('.take').first().waitFor();
    check('saved narration draft and generated stock WAV return', (
      await field('Paragraph 1').inputValue()
    ) === fixture.script && (await history()).some(job => job.requestId === fixture.generated.requestId
      && job.sha256 === fixture.generated.sha256));
    if (donorReview) {
      const jobs = await history();
      for (const [index, name] of ['english', 'hindi'].entries()) {
        const expected = fixture.donor.takes[name];
        check(name + ' donor paragraph and generated audio return after restart',
          await field('Paragraph ' + (index + 2)).inputValue() === donorScripts[name]
          && jobs.some(job => job.requestId === expected.requestId && job.clone?.id === fixture.donor.id
            && job.sha256 === expected.sha256 && job.filePath === expected.filePath));
      }
    }
    const recalled = await clips();
    check('both clips recall once at their original times', [fixture.stock, fixture.dub].every(expected => (
      recalled.filter(clip => clip.id === expected.id && clip.startTime === expected.startTime
        && clip.filePath === expected.filePath).length === 1
    )));
    await render(fixture.stock, 'recalled-stock');
    await button('Dub to picture').click();
    await pictureFrame().waitFor({ timeout: 30000 });
    check('the linked picture still decodes after restart', true);
    await exportDub(fixture);
  } else {
    await openNarration();
    check('Insert opens Narrate with a focused script, without adding a track', (
      await field('Paragraph 1').evaluate(input => input === document.activeElement)
    ) && await page.evaluate(() => window.__speechUI.store.getState().tracks.length === 0));
    await seek(3.25);
    await playhead(3.25);
    const script = 'Open Studio makes this speech locally. One, two, three.';
    await field('Output language').selectOption('en');
    await field('Paragraph 1').fill(script);
    const { generated, onset } = await generate();
    timings.stock = onset;
    check('real Windows stock speech retains a take without editing the arrangement',
      generated.provider === 'windows-local' && (await clips()).length === 0);
    await button('Insert at playhead').click();
    await button('View timeline').waitFor();
    const [stock] = await clips();
    check('insert captures the nonzero playhead and the real generated WAV',
      stock?.startTime === 3.25 && stock.filePath === generated.filePath
      && stock.speechSynthesis.requestId === generated.requestId && Math.abs(stock.duration - generated.duration) < 0.000001);
    await button('Undo').click();
    await page.waitForFunction(() => window.__speechUI.store.getState().tracks.length === 0);
    await button('Redo').click();
    await page.waitForFunction(id => window.__speechUI.store.getState().tracks[0]?.clips[0]?.id === id, stock.id);
    check('insertion Undo removes its track and Redo restores the same clip', true);
    await render(stock, 'initial-stock');
    if (liveAudio) {
      await button('Play in mix').click();
      await button('Stop mix').waitFor();
      timings.insertedMix = await waitForOutput(value => value.transportPlaying);
      check('the inserted clip reaches the active DAW output during mix playback', true);
      await button('Stop mix').click();
    }
    let bn, donor, whisper;
    if (banglaPerformance) {
      await button('Paragraph').click();
      bn = await enroll('neutral');
      whisper = await enroll('whisper');
      await field('Paragraph 1').focus();
      await field('Output language').selectOption('en');
    } else if (donorReview) {
      donor = await qualifyDonor();
    } else if (references) {
      const hindi = await enroll('hi', 'आज सुबह खिड़की के पास खड़े होकर मैंने चिड़ियों की आवाज़ सुनी। फिर आराम से एक कप चाय पी।');
      bn = await enroll('bn', 'আজ সকালে জানালার পাশে দাঁড়িয়ে আমি পাখির ডাক শুনলাম। তারপর ধীরে ধীরে এক কাপ চা খেলাম।');
      await field('Output language').selectOption('hi');
      await field('Speech model').selectOption('indicf5-local');
      await selectSavedVoice('hi');
      await button('Paragraph').click();
      await field('Paragraph 2').fill('खबर सच है?');
      const hindiResult = await generate();
      timings.hindi = hindiResult.onset;
      check('Hindi narration uses the private Hindi reference through the installed IndicF5 worker',
        hindiResult.generated.clone?.id === hindi.id && hindiResult.generated.language === 'Hindi');
      if (process.argv.includes('--qwen-languages')) await qualifyQwen(bn.id);
      await field('Paragraph 1').focus();
      await field('Output language').selectOption('en');
    }
    const { dub, superseded } = await exercisePicture(donor?.id ?? bn?.id, donor, whisper);
    const direction = directionReview ? await exercisePerformance(dub) : undefined;
    await button('Close Speech & Voices').click();
    check('project save succeeds through the native bridge', await page.evaluate(() => window.__speechUI.store.getState().saveProject()));
    if (references) {
      const saved = await readFile(project, 'utf8');
      check('saved project carries no raw reference transcript, proof or vault filename',
        !saved.includes('चिड़ियों की आवाज़') && !saved.includes('পাখির ডাক শুনলাম') && !saved.includes('.voice"')
        && !saved.includes(donorWords) && !saved.includes(donorSource));
    }
    await writeFile(path.join(output, 'fixture.json'), JSON.stringify({ script, stock, dub, superseded, generated, donor, direction }, null, 2));
    if (measureLoad) await measurePlaybackLoad();
  }
  check('no uncaught frontend errors', errors.length === 0);
  await writeFile(path.join(output, phase + '.json'), JSON.stringify({
    checks, timings, errors, liveAudio, references: !!references, donorReview, directionReview,
    appSha256: digest(await readFile(app)),
    subjectiveQuality: 'not_asserted',
  }, null, 2));
  console.log(JSON.stringify({ phase, pass: true, checks: checks.length, timings }));
  await page.evaluate(() => window.__speechUI.bridge.quitApplication()).catch(error => {
    if (!/closed|disconnected|destroyed/i.test(String(error))) throw error;
  });
} catch (error) {
  const alerts = page ? await page.getByRole('alert').allTextContents().catch(() => []) : [];
  if (page) await page.screenshot({ path: path.join(output, phase + '-failure.png') }).catch(() => {});
  await writeFile(path.join(output, phase + '-failure.json'), JSON.stringify({ checks, timings, errors, alerts, error: String(error) }, null, 2));
  throw error;
} finally {
  await browser.close().catch(() => {});
}
