import {createHash} from 'node:crypto';
import {appendFile, copyFile, readFile, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {movieDialogueEditor} from './movie-dialogue-review.mjs';

const first = {name: 'Mira', text: 'Meet me at the station.', start: 3};
const second = {name: 'Rowan', text: 'Good morning.', start: 3.8};
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

// Continue the real-movie test from the source-only Copy export.
export async function verifyOverlapDub(page, output, fixturePath, check) {
  const fixture = JSON.parse((await readFile(fixturePath, 'utf8')).replace(/^\uFEFF/, ''))[second.text];
  if (!fixture || fixture.duration !== 1.2 || fixture.sha256 !== '5876327623f5a4caefee866a1114aa6c8f22fead25ddb3ba4466a0b2c5dc028b'
      || sha256(await readFile(fixture.filePath)) !== fixture.sha256) throw Error('Expected the checked, artificial Good morning recording.');
  const recorded = path.join(output, 'rowan-recording.wav');
  await copyFile(fixture.filePath, recorded);
  const {dialog,button,field,expand,selectCue,newCue,snapshot,attachRecording,insertTakes,saveAndReopen,exportStems,checkNarrow}
    = movieDialogueEditor(page, output, check);

  await button('Dialogue & Dubbing').click();
  await newCue(first);
  await button('Open speech generation and vocal sources').click();
  await button('Load installed voices and history').click();
  await field('Installed speech voice').locator('option').nth(1).waitFor({state:'attached'});
  await field('Speech language filter').selectOption('en-US');
  await button('Generate saved speech cue').click();
  await button('Keep speech as vocal source').click({timeout:60000});
  await page.waitForFunction(() => window.__actualVideo.store.getState().productionDocument.voices.length === 1);
  const baseline = await page.evaluate(() => window.__actualVideo.store.getState().productionDocument.voices[0]);
  await expand('Word pronunciation & pauses');
  await field('Spoken word').selectOption('1');
  await field('Pause after word (ms)').fill('600');
  await button('Apply word controls').click();
  await checkNarrow(field('Spoken word').locator('xpath=ancestor::details[1]'), 'stock-word-controls');
  await button('Generate saved speech cue').click();
  const history = await field('Speech request history').elementHandle();
  try {
    await page.waitForFunction(({el, id}) => el.isConnected && el.value && el.value !== id
      && el.selectedOptions[0]?.textContent.startsWith('done'), {el:history,id:baseline.speech.requestId}, {timeout:60000});
  } finally {
    await history.dispose();
  }
  await button('Use speech result on original cue').click();
  await page.waitForFunction(() => window.__actualVideo.store.getState().productionDocument.cues[0].dialogue.takes.length === 1);
  const [generated] = await snapshot();
  const target = generated.speech.script?.wordCues?.[0];
  const controlledAt = generated.speech.wordOnsets.find(w => w.word.toLowerCase() === 'at').at;
  const baselineAt = baseline.speech.wordOnsets.find(w => w.word.toLowerCase() === 'at').at;
  check('retained stock take records the selected 600 ms word pause and delays the following word',
    target?.word.toLowerCase() === 'me' && target.occurrence === 1 && target.pauseAfterMs === 600
    && generated.speech.voiceId === baseline.speech.voiceId && controlledAt - baselineAt > .4 && controlledAt - baselineAt < .9,
    {target, controlledAt, baselineAt});

  await button('Dialogue & Dubbing').click();
  await newCue(second);
  await attachRecording(recorded, second.text, 'Rowan isolated recording', 'Artificial eSpeak reference and local Qwen QA output. Private software QA.');
  await selectCue(first.text);
  await expand('Overlapping speakers');
  const rows = await snapshot();
  const pairField = field('Other overlapping cue');
  await pairField.selectOption(rows[1].id);
  for (const row of rows) await field(row.name+' isolated take').selectOption(row.take.id);
  check('overlap analysis requires an explicit isolated-source confirmation', await button('Review speaker timings').isDisabled());
  await field('Each take contains only its assigned speaker').check();
  await button('Review speaker timings').click();
  const applied = button('Apply both timings');
  await applied.waitFor({timeout:90000});
  const edits = [];
  for (const row of rows) {
    const group = dialog.getByRole('group', {name:'Timings for '+row.name});
    const word = group.getByLabel(row.name+' word', {exact:true});
    await word.selectOption('1');
    const start = group.getByLabel(row.name+' word start on timeline (seconds)', {exact:true});
    const original = Number(await start.inputValue()), changed = Number((original+.012).toFixed(6));
    await start.fill(String(changed));
    await group.getByRole('button', {name:'Seek '+row.name+' word',exact:true}).click();
    await page.waitForFunction(t => Math.abs(window.__actualVideo.store.getState().transport.currentTime-t)<.0001, changed);
    edits.push({name:row.name, original, changed});
  }
  await page.screenshot({path:path.join(output,'overlapping-characters.png')});
  await checkNarrow(applied.locator('xpath=ancestor::details[1]'), 'overlapping-speaker-review', applied);
  const originalRecording = await readFile(recorded);
  try {
    await appendFile(recorded, Buffer.from([0]));
    await applied.click();
    await dialog.getByRole('alert').filter({hasText:/changed|identity|match|relink/i}).waitFor();
    const blocked = await snapshot();
    check('changing one private recording prevents committing either speaker',
      blocked.every(row => !row.take.reviewedWordStarts && !row.take.alignment));
  } finally {
    await writeFile(recorded, originalRecording);
  }
  await applied.click();
  const reviewed = () => page.waitForFunction(() => window.__actualVideo.store.getState().productionDocument.cues.every(c =>
    Number.isFinite(c.dialogue.takes[0]?.reviewedWordStarts?.[1])));
  await reviewed();
  const retained = await snapshot();
  check('one apply saves both characters’ reviewed word starts with the correct isolated audio',
    retained.every((row,i) => Math.abs(row.start+row.take.reviewedWordStarts[1]-edits[i].changed)<.0001)
    && retained[1].take.alignment?.sourceSha256 === fixture.sha256
    && retained[1].take.alignment.words.map(w => w.word.toLowerCase()).join(' ') === 'good morning'
    && retained[0].speech.sha256 !== retained[1].take.alignment.sourceSha256);
  await button('Undo').click();
  await page.waitForFunction(() => window.__actualVideo.store.getState().productionDocument.cues.every(c => !c.dialogue.takes[0].reviewedWordStarts));
  await button('Redo').click();
  await reviewed();
  check('one Undo and Redo round trip both reviewed speakers', true);

  await insertTakes(rows);
  await button('Close').click();
  const overlapProject = path.join(output,'two-speaker.osproj');
  await saveAndReopen(overlapProject);
  const recalled = await snapshot();
  check('both characters, recordings, reviewed starts and accepted insert positions survive reopening',
    recalled.length === 2 && recalled.every((row,i) => row.name === retained[i].name && row.accepted === row.take.id && !!row.clip && row.clip.start === row.start
      && row.filePath === retained[i].filePath && Math.abs(row.start+row.take.reviewedWordStarts[1]-edits[i].changed)<.0001)
    && recalled[0].speech.script?.wordCues?.[0]?.pauseAfterMs === 600 && recalled[1].take.alignment?.sourceSha256 === fixture.sha256);
  await exportStems(recalled, 'overlap-h264');
  check('export contains two distinct inserted clips with overlapping source intervals',
    recalled[0].clip.id !== recalled[1].clip.id && recalled[0].clip.start < recalled[1].clip.start
    && recalled[0].clip.start + recalled[0].clip.duration > recalled[1].clip.start);
  await writeFile(path.join(output, 'overlap-placement.json'), JSON.stringify({speakers:recalled, baseline, edits}, null, 2));
}
