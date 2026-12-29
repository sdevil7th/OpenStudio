import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {readFile, writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import path from 'node:path';
import {movieDialogueEditor} from './movie-dialogue-review.mjs';

export async function verifyStereoPair(page, output, app, check) {
  const original = JSON.parse(await readFile(path.join(output,'overlap-placement.json'),'utf8'));
  const recording = path.join(output,'stereo-mics.wav');
  const timelineOrigin = 2;
  const chars = [
    {name:'Mira', text:'Meet me at the station.', start:3, channel:1, file:original.baseline.filePath, duration:original.baseline.speech.duration},
    {name:'Rowan',text:'Good morning.',start:3.8,channel:0,file:original.speakers[1].filePath,duration:original.speakers[1].take.duration}
  ];
  const filters = chars.map((c, i) =>
    `[${i}:a]aresample=48000:osf=flt,aformat=sample_fmts=flt:channel_layouts=mono,adelay=${Math.round((c.start-timelineOrigin)*1000)}:all=1,apad=whole_dur=4[mic${c.channel}]`);
  filters.push('[mic0][mic1]join=inputs=2:channel_layout=stereo:map=0.0-FL|1.0-FR[pair]');
  await promisify(execFile)(path.join(path.dirname(app), 'ffmpeg.exe'), [
    '-v','error','-nostdin','-n','-i',chars[0].file,'-i',chars[1].file,'-filter_complex',filters.join(';'),
    '-map','[pair]','-ar','48000','-t','4','-c:a','pcm_f32le',recording
  ], {windowsHide:true});
  const digest = createHash('sha256').update(await readFile(recording)).digest('hex');
  const {dialog,button,field,expand,newCue,selectCue,attachRecording,snapshot,checkNarrow,insertTakes,saveAndReopen,exportStems} =
    movieDialogueEditor(page,output,check);
  await button('Close').click();
  check('stereo example starts with the unedited picture and original audio', await page.evaluate(file =>
    window.__actualVideo.store.getState().loadProject(file), path.join(output,'original-video.osproj')));
  await page.getByRole('menuitem',{name:'View menu',exact:true}).click();
  await page.getByRole('menuitem',{name:'Dialogue & Dubbing…',exact:true}).click();
  for (const c of chars) await newCue({...c,end:c.start+c.duration});
  await selectCue(chars[0].text);
  await attachRecording(recording, chars[0].text, 'Two microphones', 'Two artificial voices on separate assigned microphones. Private software QA.');
  await expand('Overlapping speakers');
  await field('Recording layout').selectOption({label:'Stereo microphone pair'});
  const before = await snapshot();
  await field('Other overlapping cue').selectOption(before[1].id);
  await field('Retained stereo recording').selectOption(before[0].take.id);
  const anchor = field('Stereo take starts on timeline (seconds)');
  await anchor.fill('3.1');
  await field('Mira microphone channel').selectOption({label:'Right'});
  check('split is gated on declaring one speaker per microphone', await button('Create two mono takes').isDisabled());
  await field('Each channel contains only its assigned speaker').check();
  const create = button('Create two mono takes');
  await create.click();
  await dialog.getByRole('alert').filter({hasText:/full.*windows|timeline start/i}).waitFor();
  check('a cue outside the declared stereo range leaves both microphone takes unpublished',
    await page.evaluate(() => !window.__actualVideo.store.getState().productionDocument.voices.some(v => v.channelSource)));
  await anchor.fill(String(timelineOrigin));
  await field('Each channel contains only its assigned speaker').check();
  await checkNarrow(create.locator('xpath=ancestor::details[1]'),'stereo-channel-assignment',create);
  await button('Create two mono takes').click();
  const materialized = () => page.waitForFunction(() =>
    window.__actualVideo.store.getState().productionDocument.voices.filter(v => v.channelSource).length === 2);
  await materialized();
  const derived = await snapshot(true);
  check('reversed microphone mapping retains the original and attaches distinct cropped mono sources', derived.every((row,i) => {
    const c=chars[i], attribution=row.channelSource;
    return row.take.offset === 0 && Math.abs(row.take.duration-c.duration)<1/48000
      && attribution.sourceSha256 === digest && attribution.channel === c.channel
      && attribution.sourceStartFrame === Math.round((c.start-timelineOrigin)*48000) && attribution.sourceFrameCount === Math.round(c.duration*48000);
  }) && derived[0].filePath !== derived[1].filePath);
  await button('Undo').click();
  await page.waitForFunction(() => {
    const d=window.__actualVideo.store.getState().productionDocument;
    return d.voices.length===1 && d.cues[0].dialogue.takes.length===1 && !d.cues[1].dialogue.takes.length;
  });
  await button('Redo').click();
  await materialized();
  check('a single Undo and Redo preserve the original stereo recording and both microphone assignments', true);
  await field('Recording layout').selectOption({label:'Separate recordings'});
  for (const row of derived) await field(row.name+' isolated take').selectOption(row.take.id);
  await field('Each take contains only its assigned speaker').check();
  await button('Mark words manually').click();
  const manualStarts = [original.baseline.speech.wordOnsets, original.speakers[1].take.alignment.words];
  const commit = button('Apply both timings');
  await commit.waitFor();
  check('partial manual timings cannot be applied', await commit.isDisabled());
  const liveActor = chars[0];
  const liveGroup = dialog.getByRole('group', {name:'Timings for '+liveActor.name});
  const liveWord = liveGroup.getByLabel(liveActor.name+' word', {exact:true});
  const markLive = liveGroup.getByRole('button', {name:'Mark '+liveActor.name+' word at playhead',exact:true});
  if (await page.evaluate(() => window.__actualVideo.store.getState().transport.loopEnabled)) {
    await page.evaluate(() => window.__actualVideo.store.getState().toggleLoop());
  }
  await button('Rehearse saved cue').click();
  const rehearsal = dialog.getByRole('region',{name:'Dialogue rehearsal',exact:true});
  await rehearsal.getByRole('status').filter({hasText:/^Cue$/}).waitFor({timeout:12000});
  const beforeMark = await page.evaluate(() => window.__actualVideo.bridge.getTransportPosition());
  check('rehearsal reached the selected cue on the hardware clock', Number.isFinite(beforeMark)
    && beforeMark >= liveActor.start && beforeMark < liveActor.start+liveActor.duration, {beforeMark});
  await markLive.click({timeout:1500});
  const wordSelection = await liveWord.elementHandle();
  try {
    await page.waitForFunction(select => select.value==='1',wordSelection,{timeout:1500,polling:10});
  } finally {
    await wordSelection.dispose();
  }
  const afterMark = await page.evaluate(() => window.__actualVideo.bridge.getTransportPosition());
  check('a live rehearsal mark advances to the next word while device playback continues',
    await liveWord.inputValue() === '1' && await page.evaluate(() => window.__actualVideo.store.getState().transport.isPlaying));
  await button('Stop rehearsal').click();
  await page.waitForFunction(() => !window.__actualVideo.store.getState().transport.isPlaying);
  await liveWord.selectOption('0');
  const captured = Number(await liveGroup.getByLabel(liveActor.name+' word start on timeline (seconds)', {exact:true}).inputValue());
  check('rehearsal word mark falls inside the measured native playback window and selected take',
    captured >= beforeMark-1/48000 && captured <= afterMark+1/48000 && captured >= liveActor.start && captured < liveActor.start+liveActor.duration,
    {beforeMark, captured, afterMark});
  for (const [i, row] of derived.entries()) {
    const mark = dialog.getByRole('button',{name:'Mark '+row.name+' word at playhead',exact:true});
    for (const entry of manualStarts[i]) {
      await page.evaluate(time => window.__actualVideo.store.getState().seekTo(time), row.start+entry.at);
      await mark.click();
    }
  }
  await commit.click();
  await page.waitForFunction(() => window.__actualVideo.store.getState().productionDocument.cues.every(c => c.dialogue.takes.some(t => t.manualWordTiming)));
  const manual = await snapshot(true);
  check('manual timing assigns every marked word to its microphone and cue', manual.every((row,i) =>
    row.take.manualWordTiming.starts.length===manualStarts[i].length
    && row.take.manualWordTiming.starts.every((t,w) => Math.abs(t-manualStarts[i][w].at) < 1/48000)
    && row.take.manualWordTiming.sourceSha256===row.channelSource.monoSha256));
  await button('Undo').click();
  await page.waitForFunction(() => window.__actualVideo.store.getState().productionDocument.cues.every(c => c.dialogue.takes.every(t => !t.manualWordTiming)));
  await field('Each take contains only its assigned speaker').check();
  await button('Review speaker timings').click();
  await button('Apply both timings').waitFor({timeout:120000});
  await page.screenshot({path:path.join(output,'stereo-microphone-word-review.png')});
  await button('Apply both timings').click();
  await page.waitForFunction(() => {
    const d=window.__actualVideo.store.getState().productionDocument;
    return d.cues.every(c => c.dialogue.takes.some(t => t.alignment?.words?.length > 1));
  });
  await insertTakes(derived);
  await button('Close').click();
  await saveAndReopen(path.join(output,'stereo-speakers.osproj'));
  const recalled = await snapshot(true);
  check('both separate microphone recordings decode as their assigned scripts after reopen', recalled.every((row,i) => {
    const text = row.take.alignment.words.map(w => w.word.toLowerCase()).join(' ');
    return text === chars[i].text.toLowerCase().replace(/[.?!]/g,'') && row.accepted === row.take.id
      && row.take.alignment.sourceSha256 === row.channelSource.monoSha256
      && row.clip.start === chars[i].start && row.channelSource.channel === chars[i].channel;
  }));
  await exportStems(recalled, 'stereo-h264', 'stereo-');
  await writeFile(path.join(output,'stereo-placement.json'),JSON.stringify({recording,digest,timelineOrigin,chars,speakers:recalled},null,2));
}
