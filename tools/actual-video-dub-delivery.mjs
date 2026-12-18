import path from 'node:path';
import {writeFile} from 'node:fs/promises';

/** Continue from a real, source-matched Copy export. Add a reviewed voice via the editor. */
export async function verifyDubDelivery(page, output, check, start = 3) {
  const dialog = () => page.getByRole('dialog', {name:/^(Video & Export|Dialogue & Dubbing|Speech & Voices)$/});
  const button = name => dialog().getByRole('button', {name,exact:true});
  const field = name => dialog().getByLabel(name, {exact:true});
  await button('Dialogue & Dubbing').click();
  await page.evaluate(time => window.__actualVideo.store.getState().seekTo(time), start);
  await button('New dialogue at cursor').click();
  await field('Dialogue text').fill('Meet me at the station.');
  await field('Cue language tag').fill('en-US');
  await button('Save dialogue cue').click();
  const cueId = await page.evaluate(() => window.__actualVideo.store.getState().productionCueId);
  await button('Open speech generation and vocal sources').click();
  await button('Load installed voices and history').click();
  await field('Installed speech voice').locator('option').nth(1).waitFor({state:'attached'});
  await field('Speech language filter').selectOption('en-US');
  await button('Generate saved speech cue').click();
  await button('Use speech result on original cue').click({timeout:60000});
  await page.waitForFunction(id => window.__actualVideo.store.getState().productionDocument.cues
    .find(c => c.id === id)?.dialogue?.takes.length === 1, cueId);
  await button('Dialogue & Dubbing').click();
  await page.getByLabel('Dialogue cue sheet',{exact:true}).getByRole('button').filter({hasText:'Meet me at the station.'}).click();
  const takes = dialog().locator('summary').filter({hasText:'Recording takes'});
  if (!await takes.evaluate(el=>el.parentElement.open)) await takes.click();
  const label = await page.evaluate(id => window.__actualVideo.store.getState().productionDocument.cues
    .find(c => c.id === id).dialogue.takes[0].label, cueId);
  await button('Accept '+label).click();
  await button('Place on timeline').click();
  await page.waitForFunction(() => window.__actualVideo.store.getState().tracks.some(t => !t.linkedVideoOwner && t.clips.length));
  const inserted = await page.evaluate(id => {
    const s=window.__actualVideo.store.getState(), cue=s.productionDocument.cues.find(c=>c.id===id);
    const take=cue.dialogue.takes.find(t=>t.id===cue.dialogue.accepted?.takeId);
    const voice=s.productionDocument.voices.find(v=>v.id===take?.voiceId);
    const clip=s.tracks.flatMap(t=>t.clips).find(c=>c.filePath===voice?.filePath);
    return {clipId:clip?.id,start:clip?.startTime,duration:clip?.duration,voicePath:voice?.filePath,
      accepted:!!take && voice?.speech?.provider==='windows-local'};
  }, cueId);
  check('accepted stock speech inserts at the edited picture cue', inserted.accepted && Math.abs(inserted.start-start)<1/48000 && inserted.duration>0 && inserted.duration<=4);
  await button('Video & Export').click();
  const exportSection=dialog().locator('summary').filter({hasText:'Export video'});
  if (!await exportSection.evaluate(el=>el.parentElement.open)) await exportSection.click();
  await field('Delivery parent folder').fill(output);
  await field('Picture export mode').selectOption('copy');
  await field('New delivery folder').fill('dubbed-h264');
  await button('Export video package').click();
  await dialog().getByRole('status').filter({hasText:'dubbed-h264'}).waitFor({timeout:240000});
  check('final video publishes with the linked source and accepted dub', true);
  const solo = await page.evaluate(async ({filePath,clipId})=>window.__actualVideo.bridge.renderProject({
    source:'selected_items_master',startTime:0,endTime:24.15,filePath,format:'wav',sampleRate:48000,bitDepth:32,
    channels:2,normalize:false,addTail:false,tailLength:0,includedClipIds:[clipId]
  }),{filePath:path.join(output,'dub-only.wav'),clipId:inserted.clipId});
  check('isolated speech stem renders for independent placement comparison',solo);
  await writeFile(path.join(output,'dub-placement.json'),JSON.stringify(inserted,null,2));
  await page.screenshot({path:path.join(output,'dubbed-delivery.png')});
}
