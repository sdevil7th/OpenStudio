import path from 'node:path';

export function movieDialogueEditor(page, output, check) {
  const dialog = page.getByRole('dialog', {name:/^(Video & Export|Dialogue & Dubbing|Speech & Voices)$/});
  const button = name => dialog.getByRole('button', {name, exact:true});
  const field = name => dialog.getByLabel(name, {exact:true});
  const checkNarrow = async (section, filename, action) => {
    const previous = page.viewportSize();
    try {
      await page.setViewportSize({width:480,height:800});
      await section.scrollIntoViewIfNeeded();
      const dimensions = await section.evaluate(el => {
        const rect = el.getBoundingClientRect();
        return {left:rect.left, right:rect.right, width:innerWidth, contentWidth:el.scrollWidth, innerWidth:el.clientWidth};
      });
      check(filename+' controls fit a 480 px viewport', dimensions.left >= -1 && dimensions.right <= dimensions.width+1
        && dimensions.contentWidth <= dimensions.innerWidth+1, dimensions);
      if (action) {
        await action.evaluate(el => el.scrollIntoView({block:'center'}));
        await action.click({trial:true});
        check(filename+' primary action is reachable at 480 px', true);
        await page.screenshot({path:path.join(output,filename+'-480.png')});
      } else {
        await section.screenshot({path:path.join(output,filename+'-480.png')});
      }
    } finally {
      await page.setViewportSize(previous);
    }
  };
  const expand = async name => {
    const summary = dialog.locator('summary').filter({hasText:name});
    if (!await summary.evaluate(el => el.parentElement.open)) await summary.click();
  };
  const selectCue = text => page.getByLabel('Dialogue cue sheet', {exact:true}).getByRole('button').filter({hasText:text}).click();
  const selectCharacter = async name => {
    await expand('Characters and subtitle defaults');
    await field('Character to edit / assign on import').selectOption('');
    await field('Character name').fill(name);
    await field('Character / import language tag').fill('en-US');
    await button('Save character').click();
    await page.waitForFunction(n => window.__actualVideo.store.getState().productionDocument.characters.some(c => c.name === n), name);
  };
  const newCue = async character => {
    await selectCharacter(character.name);
    await page.evaluate(t => window.__actualVideo.store.getState().seekTo(t), character.start);
    await button('New dialogue at cursor').click();
    await field('Dialogue text').fill(character.text);
    await field('Cue character').selectOption({label:character.name});
    if (character.end !== undefined) {
      await expand('Timing & review notes');
      await field('Dialogue end (seconds)').fill(String(character.end));
    }
    await button('Save dialogue cue').click();
    await page.waitForFunction(text => window.__actualVideo.store.getState().productionDocument.cues.some(c => c.text === text), character.text);
  };
  const snapshot = async (channels=false) => page.evaluate(channels => {
    const {productionDocument, tracks} = window.__actualVideo.store.getState();
    return productionDocument.cues.map(c => {
      const take = channels ? c.dialogue.takes.find(t => productionDocument.voices.some(v => v.id === t.voiceId && v.channelSource)) : c.dialogue.takes[0];
      const voice = productionDocument.voices.find(v => v.id === take?.voiceId);
      const clip = tracks.flatMap(t => t.clips).find(clip => voice && clip.filePath === voice.filePath);
      return {id:c.id, text:c.text, name:productionDocument.characters.find(ch => ch.id === c.dialogue.characterId)?.name,
        start:c.start, end:c.end, take, accepted:c.dialogue.accepted?.takeId, filePath:voice?.filePath, speech:voice?.speech, channelSource:voice?.channelSource,
        clip:clip && {id:clip.id,start:clip.startTime,duration:clip.duration,offset:clip.offset}};
    });
  }, channels);

  async function attachRecording(recorded, text, label, evidence) {
    await expand('Recording takes');
    await expand('Add recording file or selected clip');
    await field('Take recording label').fill(label);
    await field('Recording usage right').selectOption('permission');
    await field('Recording source / permission details').fill(evidence);
    const chooseRecording = await page.evaluateHandle(file => {
      const bridge = window.__actualVideo.bridge, original = bridge.showOpenDialog;
      bridge.showOpenDialog = async () => file;
      return () => { bridge.showOpenDialog = original; };
    }, recorded);
    try {
      await button('Add take from file').click();
      await page.waitForFunction(text => window.__actualVideo.store.getState().productionDocument.cues.find(c => c.text === text)?.dialogue.takes.length === 1, text);
    } finally {
      await chooseRecording.evaluate(restore => restore());
      await chooseRecording.dispose();
    }
  }

  async function insertTakes(rows) {
    for (const row of rows) {
      await selectCue(row.text);
      await expand('Recording takes');
      await button('Accept '+row.take.label).click();
      await button('Place on timeline').click();
      await page.waitForFunction(file => window.__actualVideo.store.getState().tracks.some(t => t.clips.some(c => c.filePath === file)), row.filePath);
    }
  }

  async function saveAndReopen(overlapProject) {
    check('dialogue project saves through the native project workflow', await page.evaluate(async file => {
      const {bridge,store} = window.__actualVideo, original = bridge.showSaveDialog;
      bridge.showSaveDialog = async () => file;
      try { return await store.getState().saveProject(true); }
      finally { bridge.showSaveDialog = original; }
    }, overlapProject));
    check('dialogue project reopens through native project recall', await page.evaluate(file => window.__actualVideo.store.getState().loadProject(file), overlapProject));
  }

  async function exportStems(recalled, delivery, prefix = '') {
    await page.getByRole('menuitem',{name:'View menu',exact:true}).click();
    await page.getByRole('menuitem',{name:'Video & Export…',exact:true}).click();
    await expand('Export video');
    await field('Delivery parent folder').fill(output);
    await field('Picture export mode').selectOption('copy');
    check('picture copy uses the complete supplied movie range', Number(await field('Video export start (seconds)').inputValue()) === 0
      && Math.abs(Number(await field('Video export end (seconds)').inputValue())-24.15)<1/60000);
    await field('New delivery folder').fill(delivery);
    await button('Export video package').click();
    await dialog.getByRole('status').filter({hasText:delivery}).waitFor({timeout:240000});
    for (const row of recalled) {
      const rendered = await page.evaluate(({filePath, clipId}) => window.__actualVideo.bridge.renderProject({
        source:'selected_items_master', startTime:0, endTime:24.15, filePath, format:'wav', sampleRate:48000,
        bitDepth:32, channels:2, normalize:false, addTail:false, tailLength:0, includedClipIds:[clipId]
      }), {filePath:path.join(output,prefix+row.name+'.wav'), clipId:row.clip.id});
      check('isolated '+row.name+' stem renders through the same master clock', rendered);
    }
  }
  return {dialog,button,field,expand,selectCue,newCue,snapshot,attachRecording,insertTakes,saveAndReopen,exportStems,checkNarrow};
}
