import { deleteVoiceFixture } from "./voice-fixture-cleanup.mjs";
// Exercise the real native journal, owned child and cancellation through the packaged WebView.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { access, readdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
const require = createRequire(new URL('../frontend/package.json', import.meta.url));
const { chromium } = require('playwright');
const arg = name => process.argv[process.argv.indexOf(name) + 1];
const projectId = randomUUID(), report = {}, output = arg('--output');
const projectFolder = path.join(process.env.APPDATA, 'OpenStudio', 'Speech', projectId);
let browser, page, ownedReference, activeRequest;
const exists = async file => access(file).then(() => true, () => false);
async function until(name, predicate, seconds = 180) {
  const end = Date.now() + seconds * 1000;
  do {
    const value = await predicate();
    if (value) return value;
    await delay(80);
  } while (Date.now() < end);
  throw new Error('Timed out waiting for ' + name);
}
const library = (action, options) => page.evaluate(({action, options}) => window.qaCloneBridge.productionLibrary(action, options), {action, options});
const task = (action, options) => page.evaluate(({action, options}) => window.qaCloneBridge.sessionInterchange(action, options), {action, options});
async function terminal() {
  const status = await until('native batch retirement', async () => {
    const s = await task('status', {requestId: activeRequest});
    return s.requestId === activeRequest && s.state !== 'running' && s;
  });
  activeRequest = undefined;
  return status;
}
async function run(phrases) {
  const batchId = randomUUID();
  const entries = phrases.map((text, i) => ({
    snapshot: {text}, options: {provider:'qwen3-local', voiceId:ownedReference.id, referenceId:ownedReference.id,
      referenceHash:ownedReference.sha256, language:'English', rate:1, pitch:1, text,
      cue:{id:'cue-'+i, start:i*5, end:(i+1)*5, text, voiceId:'', kind:'speech'}}
  }));
  const saved = await library('speechBatchCreate', {projectId, batchId, entries});
  assert.equal(saved.success, true, saved.error);
  const id = randomUUID();
  const started = await task('start', {mode:'speechBatchRun', requestId:id, projectId, batchId, entries:saved.batch.entries});
  assert.equal(started.started, true, started.error);
  activeRequest = id;
  return saved.batch.entries.map(e => e.options.requestId);
}
try {
  browser = await until('owned WebView', () => chromium.connectOverCDP('http://127.0.0.1:'+arg('--port')).catch(()=>null), 30);
  page = await until('app page', () => browser.contexts().flatMap(c=>c.pages()).find(p=>p.url().startsWith('https://juce.backend')), 30);
  await page.waitForSelector('[aria-label="Main workspace"]');
  const asset = (await readdir(path.join(path.dirname(arg('--app')),'webui/assets'))).find(n=>/^NativeBridge-.*\.js$/.test(n));
  await page.evaluate(async asset => {
    window.qaCloneBridge = Object.values(await import(new URL('./assets/'+asset,location.href).href)).find(v=>v?.isNative&&typeof v.productionLibrary==='function');
    if (!window.qaCloneBridge) throw Error('Missing native bridge');
  }, asset);
  const added = await library('speechCloneAdd',{filePath:arg('--artificial-reference'),start:0,duration:7,
    label:'Artificial eSpeak batch QA',rights:'permission',scope:'Private software QA only.',
    evidence:'Original artificial eSpeak formant software QA fixture. No human identity.',confirmed:true});
  assert.equal(added.success, true, added.error);
  ownedReference = added.reference;
  const ids = await run(['Good morning.', 'See you soon.']);
  const completed = await terminal();
  assert.equal(completed.state, 'done', completed.error);
  const jobs = (await library('speechHistory',{projectId})).jobs;
  report.jobs = ids.map(id => {
    const job = jobs.find(j=>j.requestId===id);
    assert(job?.state==='done' && job.endOfSpeech && job.sampleRate===24000 && job.channels===1);
    return {sha256:job.sha256, seconds:job.inferenceSeconds, reusedModel:job.reusedModel, reusedPrompt:job.reusedPrompt};
  });
  assert.deepEqual(report.jobs.map(j=>[j.reusedModel,j.reusedPrompt]), [[false,false],[true,true]]);
  const interrupted = await run(['Good morning.', 'See you soon.']);
  await until('next pending cue in warm worker', () => exists(path.join(projectFolder,interrupted[1],'clone-input.json')));
  await delay(300);
  const began = Date.now();
  await task('cancel',{requestId:activeRequest});
  const stopped = await terminal();
  assert.equal(stopped.state, 'cancelled', stopped.error);
  const finalJobs = (await library('speechHistory',{projectId})).jobs;
  assert.equal(finalJobs.find(j=>j.requestId===interrupted[0]).state,'done');
  assert.equal(finalJobs.find(j=>j.requestId===interrupted[1]).state,'cancelled');
  assert.equal(await exists(path.join(projectFolder,interrupted[1],'audio.wav')),false);
  assert.equal(await exists(path.join(projectFolder,interrupted[1],'clone-output.wav')),false);
  report.warmCancellationMs = Date.now()-began;
  report.cancelledCuePublishedAudio = false;
  report.subjectiveListening = 'not_asserted';
  report.pass = true;
} catch (error) {
  report.pass = false;
  report.error = String(error);
  throw error;
} finally {
  if (activeRequest) {
    await task('cancel',{requestId:activeRequest}).catch(()=>{});
    await terminal().catch(()=>{});
  }
  if (ownedReference) report.referenceDeleted = (await deleteVoiceFixture(library,ownedReference)).success;
  await writeFile(path.join(output,'native-warm-batch.json'),JSON.stringify(report,null,2));
  if (page) await page.evaluate(()=>window.qaCloneBridge?.quitApplication()).catch(()=>{});
  if (browser) await browser.close().catch(()=>{});
}
assert.equal(report.referenceDeleted,true);
