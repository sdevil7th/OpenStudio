import { expect, test, type Page } from "@playwright/test";
import { loadDubbingScene } from "./support/dubbingScene";
import type { MediaPreviewState } from "../src/services/mediaPreview";
import type { CloneReference, SpeechResult } from "../src/utils/speechSynthesis";
import { cloneEngines } from "../src/utils/cloneLanguages";

declare global {
  interface Window {
    __indicCalls: { action: string; options: Record<string, unknown> }[];
  }
}

const reviewedId = "a".repeat(32);
const unreviewedId = "b".repeat(32);
const script = "আজ সকালে আমি একটি চিঠি লিখেছি।";

/** The renderer, Zustand document, job polling and validators are real. Only native devices, models and disk are substituted. */
async function openSpeech(page: Page, installed = true, emptyVault = false, workspace: boolean | {selectedWavs: 1 | 2} = false, supportsCuda=true) {
  await loadDubbingScene(page, false);
  await page.evaluate(async ({ reviewedId, unreviewedId, engines, installed, emptyVault, supportsCuda }) => {
    const store = window.__dubbingEditorStore;
    const bridge = window.__dubbingEditorBridge;
    const calls = window.__indicCalls = [] as typeof window.__indicCalls;
    const ready = new Set(installed ? Object.keys(engines) : []);
    const savedWords = "আমি বাংলায় কথা বলি।";
    const fingerprint = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(savedWords));
    const reviewed: CloneReference = {
      id: reviewedId, sha256: "c".repeat(64), label: "Reviewed reference", rights: "self",
      evidence: "Fixture speaker permission", scope: "Fixture narration", createdAt: 1, start: 0, duration: 6, sampleRate: 24000,
      transcript: { version: 1, revision: 1, language: "bn",
        sha256: Array.from(new Uint8Array(fingerprint), b => b.toString(16).padStart(2, "0")).join("") },
    };
    const unreviewed = { ...reviewed, id: unreviewedId, label: "Reference without words", transcript: undefined };
    const refs: CloneReference[] = emptyVault ? [] : [reviewed, unreviewed];
    const transcripts = new Map([[reviewedId, savedWords]]);
    const jobs = new Map<string, SpeechResult>();
    let phase = "stopped";
    let preview: MediaPreviewState = { state: "idle", path: "", position: 0, duration: 0, volumeDb: -12, error: "" };
    bridge.browseForFolder = async () => "C:/model-snapshot";
    bridge.showOpenDialog = async () => "C:/fixture/speaker.wav";
    bridge.previewAudioFile = async (path,_owner,range) => {
      calls.push({ action: "preview", options: { path,range } });
      return preview = { ...preview, path, state: "playing", duration: 2 };
    };
    bridge.stopPreview = async () => preview = { ...preview, state: "stopped" };
    bridge.seekMediaPreview = async (_owner,position) => {
      calls.push({action:"seek",options:{position}});
      return preview={...preview,position};
    };
    bridge.getMediaPreviewState = async () => preview;
    const other = bridge.productionLibrary.bind(bridge);
    bridge.productionLibrary = async (action, raw) => {
      const options = raw as Record<string, unknown>;
      calls.push({ action, options });
      // The default Qwen status request omits the provider.
      const provider = (options.provider ?? "qwen3-local") as keyof typeof engines;
      if (action === "speechCloneStatus") return { success: true, available: true, ready: ready.has(provider), reason: "Local fixture", supportsCuda, installPath:options.installParent?String(options.installParent)+"/OpenStudio/VoicePacks/"+provider:undefined,freeDiskBytes:20e9, modelRevision: engines[provider]?.revision };
      if (action === "speechCloneRelease") return {success:true};
      if (action === "voiceMicAudition") return {success:true};
      if (action === "speechCloneRename") {
        const reference=refs.find(r=>r.id===options.referenceId);
        if(!reference||reference.sha256!==options.referenceHash)throw Error("Unknown voice.");
        reference.label=String(options.label);
        return {success:true,reference};
      }
      if (action === "speechCloneList") return { success: true, references: refs, issues: [] };
      if (action === "speechCloneDelete") {
        const index = refs.findIndex(ref => ref.id === options.referenceId);
        const ref = refs[index];
        if (!ref || options.confirmed !== true || options.referenceHash !== ref.sha256 ||
            options.previousLabel !== ref.label || options.transcriptRevision !== (ref.transcript?.revision ?? 0))
          return { success: false, error: "The reviewed voice changed." };
        refs.splice(index, 1);
        return { success: true };
      }
      if (action === "speechCloneTranscript" || action === "speechCloneSaveTranscript") {
        const index = refs.findIndex(ref => ref.id === options.referenceId);
        const reference = refs[index];
        if (action === "speechCloneSaveTranscript") {
          const words = String(options.transcriptText);
          const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(words));
          refs[index] = { ...reference, transcript: { version: 1, revision: (reference.transcript?.revision ?? 0) + 1,
            language: options.language as "en" | "hi" | "bn", sha256: Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("") } };
          transcripts.set(reference.id, words);
        }
        return { success: true, reference: refs[index], transcriptText: transcripts.get(reference.id) ?? "" };
      }
      if (action === "speechVoices") return { success: true, available: true, reason: "", voices: [
        {id:"stock-fixture",name:"Installed speaker",language:"en-US",isDefault:true},
      ] };
      if (action === "speechHistory") return { success: true, jobs: [...jobs.values()].map(job => ({ ...job, error: "" })) };
      if (action === "speechGet") return { success: true, job: jobs.get(String(options.requestId)) };
      if (action === "speechAlignmentVerify") {
        const job = [...jobs.values()].find(value => value.filePath === options.filePath);
        return job && job.sha256 === options.sourceSha256 ? { success: true }
          : { success: false, error: "The retained audio changed. Align this take again." };
      }
      if (action === "voiceMicInputs") return { success: true, device: "Fixture interface", channels: [{ index: 0, name: "Studio mic" }] };
      if (["voiceMicStart", "voiceMicStop", "voiceMicPreview", "voiceMicStatus"].includes(action)) {
        if (action !== "voiceMicStatus") phase = action === "voiceMicStart" ? "recording" : action === "voiceMicStop" ? "stopped" : "preview";
        return { success: true, session: options.session, phase, seconds: phase === "recording" ? 1 : 7, level: .4,peaks:[.1,.25,.4,.1] };
      }
      if (action === "voiceMicSave" || action === "speechCloneAdd") {
        const saved = { ...unreviewed, id: "e".repeat(32), label: String(options.label), rights: options.rights as CloneReference["rights"],
          scope: String(options.scope), evidence: String(options.evidence), start: Number(options.start), duration: Number(options.duration) };
        refs.push(saved);
        return { success: true, reference: saved };
      }
      if (action === "voiceMicDiscard") return { success: true };
      return other(action, options);
    };
    bridge.sessionInterchange = async (action, options) => {
      const req = options as SpeechResult & { mode: string; device: string };
      if (action === "start") {
        calls.push({ action: req.mode, options: options as Record<string, unknown> });
        if (req.mode === "speechCloneSetup") ready.add(req.provider);
        if (req.mode === "speechCloneUninstall") ready.delete(req.provider);
        if(req.mode==="speechRepair"){
          const {sourceRequestId,sourceSha256,replacementId,replacementSha256,prefix,suffix,firstSample,lastSample}=options as Record<string,any>;
          const old=jobs.get(sourceRequestId)!,patch=jobs.get(replacementId)!;
          jobs.set(req.requestId,{...old,requestId:req.requestId,filePath:"C:/fixture/"+req.requestId+".wav",
            duration:old.duration+patch.duration-(lastSample-firstSample)/old.sampleRate,
            text:prefix+patch.text+suffix,sha256:"4".repeat(64),
            repair:{sourceRequestId,sourceSha256,replacementId,replacementSha256,firstSample,lastSample,insertedSamples:patch.duration*patch.sampleRate}});
        }
        if(req.mode==="speechSynthesize"&&req.voiceId==="stock-fixture"){
          jobs.set(req.requestId,{...req,version:1,provider:"windows-local",voiceName:"Installed speaker",duration:2,createdAt:1,
            filePath:"C:/fixture/"+req.requestId+".wav",state:"done",sampleRate:24000,sha256:"2".repeat(64)});
        }
        if (req.mode === "speechSynthesize" && (req.provider === "qwen3-local" || req.provider === "indicf5-local" || req.provider === "banglabox-local")) {
          const reference = refs.find(ref => ref.id === req.voiceId)!;
          const proof = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(reference.evidence));
          const evidence = "sha256:" + Array.from(new Uint8Array(proof), b => b.toString(16).padStart(2, "0")).join("");
          jobs.set(req.requestId, {
            ...req, version: 1, clone: {...reference, evidence}, voiceName: reference.label, duration: 2, createdAt: jobs.size + 1,
            filePath: "C:/fixture/" + req.requestId + ".wav", state: "done", sampleRate: 24000, sha256: "1".repeat(64),
            ...(req.provider === "qwen3-local" ? {
              modelRevision: engines[req.provider].revision, endOfSpeech: true,
              generationPolicy: reference.transcript?.language === "en" && reference.transcript.sha256
                ? "qwen-reference-text-seed42-max250-v1" : "qwen-default-seed42-max250-v1",
            } : {
              seed: req.seed ?? (100 + jobs.size), completed: true,
              generationPolicy: req.provider === "indicf5-local" ? "indicf5-reference-text-v1" : "banglabox-reference-audio-v1",
            }),
          });
        }
        return { requestId: req.requestId, started: true };
      }
      return { requestId: req.requestId, state: "done", result: { success: true, job: jobs.get(req.requestId) } };
    };
    store.setState({ productionPanel: "legacyNarration" });
  }, { reviewedId, unreviewedId, engines: cloneEngines, installed, emptyVault, supportsCuda });
  const dialog = page.getByRole("dialog", { name: "Speech & Voices" });
  if(workspace){
    await page.evaluate(selectedWavs=>{
      const store = window.__dubbingEditorStore;
      store.setState({productionPanel:null});
      if (selectedWavs) {
        const state = store.getState(), track = state.tracks[0];
        const clip = {id:"recording",name:"Recorded voice",filePath:"C:/fixture/recording.wav",
          duration:12,startTime:20,offset:6.5,sampleRate:48000,volumeDB:0,color:"#5588ff",fadeIn:0,fadeOut:0};
        const other = {...clip,id:"other",name:"Other voice",filePath:"C:/fixture/other.wav",startTime:0};
        store.setState({
          tracks:[{...track, clips:[other,clip]}], selectedTrackId:track.id,selectedTrackIds:[track.id],
          selectedClipId:clip.id,selectedClipIds:selectedWavs === 1 ? [clip.id] : [other.id,clip.id],
          timeSelection:{start:21.5,end:26.25}, transport:{...state.transport,currentTime:35},
        });
      }
      window.__dubbingEditorBridge.probeMediaFile=async filePath=>({filePath,duration:4,sampleRate:48000,numChannels:1,format:"wav"});
      window.__dubbingEditorBridge.importMediaFile=async filePath=>({filePath,duration:2,sampleRate:24000,numChannels:1,format:"wav"});
    },typeof workspace === "object" ? workspace.selectedWavs : 0);
    await page.getByText("Insert",{exact:true}).first().click();
    await page.getByText("Text to Speech…",{exact:true}).click();
    await expect(dialog.getByRole("button",{name:"Narrate",exact:true})).toBeVisible();
  }else await dialog.getByRole("button", { name: "My voice", exact: true }).click();
  return dialog;
}

test("Indic narration generates both Bengali readings and auditions the matching pair", async ({ page }) => {
  const dialog = await openSpeech(page);
  await dialog.getByLabel("Narration script").fill(script);
  await dialog.getByRole("button", { name: "Add paragraphs" }).click();
  const language = dialog.getByLabel("Output language");
  const engine = dialog.getByLabel("Voice engine");
  const reference = dialog.getByLabel("Saved voice");
  const generate = dialog.getByRole("button", { name: "Generate and preview" });
  await expect(language.locator("option")).toHaveText(["Hindi", "Bengali"]);
  await language.selectOption("bn");
  await reference.selectOption(unreviewedId);
  await expect(generate).toBeDisabled();
  await reference.selectOption(reviewedId);
  await generate.focus();
  await page.keyboard.press("Enter");
  const regenerate = dialog.getByRole("button", { name: "Regenerate paragraph" });
  await expect(regenerate).toBeEnabled();
  await engine.selectOption("banglabox-local");
  await expect(language.locator("option")).toHaveText(["Bengali"]);
  await reference.selectOption(unreviewedId);
  await expect(regenerate).toBeEnabled();
  await reference.selectOption(reviewedId);
  await regenerate.click();
  await expect.poll(async () => page.evaluate(() => window.__indicCalls.filter(c => c.action === "preview").length)).toBe(2);
  const attempts = await page.evaluate(() => window.__indicCalls.filter(c => c.action === "speechSynthesize").map(c => c.options));
  expect(attempts.map(a => a.provider)).toEqual(["indicf5-local", "banglabox-local"]);
  expect(attempts[0].narration).toEqual(attempts[1].narration);
  expect(attempts.every(a => a.language === "Bengali" && a.text === script && a.referenceId === reviewedId)).toBe(true);
  const paragraphComparison = dialog.getByRole("group", { name: "Compare readings for paragraph 1", exact: true });
  await paragraphComparison.getByRole("button", { name: /Use A.*IndicF5/ }).click();
  await expect(paragraphComparison.getByRole("button", { name: /Selected A.*IndicF5/ })).toBeDisabled();
  await paragraphComparison.getByRole("button", { name: /Use B.*BanglaBox/ }).click();
  await expect(paragraphComparison.getByRole("button", { name: /Selected B.*BanglaBox/ })).toBeDisabled();
  await dialog.locator("summary").filter({ hasText: /^Generated takes/ }).click();
  await dialog.getByRole("button", { name: "Refresh speech history" }).click();
  const history = dialog.getByLabel("Speech request history");
  const inspect = dialog.getByRole("button", { name: "Inspect completed speech result" });
  await history.selectOption(String(attempts[0].requestId));
  await inspect.click();
  await dialog.getByRole("button", { name: "Pin this reading as A" }).click();
  await history.selectOption(String(attempts[1].requestId));
  await inspect.click();
  const compare = dialog.getByRole("group", { name: "Compare Bengali readings", exact: true });
  await compare.getByRole("button", { name: /Play A.*IndicF5/ }).click();
  await compare.getByRole("button", { name: /Play B.*BanglaBox/ }).click();
  const played = await page.evaluate(() => window.__indicCalls.filter(c => c.action === "preview").slice(-2).map(c => c.options.path));
  expect(played).toEqual(attempts.map(a => "C:/fixture/" + a.requestId + ".wav"));
  await compare.getByRole("button", { name: "Clear comparison" }).click();
  await expect(compare.getByRole("button", { name: /^Play A/ })).toHaveCount(0);
});

test("Indic pack setup keeps CPU on a host without CUDA support", async ({ page }) => {
  const speech = await openSpeech(page, false, false, false, false);
  await speech.getByLabel("Voice engine").selectOption("banglabox-local");
  await expect(speech.getByRole("checkbox", {name: /^Download the pinned model/})).toHaveCount(0);
  await speech.getByRole("button", {name:"Set up BanglaBox", exact:true}).click();
  const dialog = page.getByRole("dialog", {name:"AI Tools Setup", exact:true});
  await expect(dialog.getByText(/This computer uses CPU generation/)).toBeVisible();
  await expect(dialog.getByLabel("Inference device")).toHaveCount(0);
  await dialog.getByRole("checkbox", {name: /^Download the pinned model/}).check();
  await dialog.getByRole("button", {name: "Install BanglaBox", exact: true}).click();
  await expect.poll(() => page.evaluate(() => window.__indicCalls.find(c => c.action === "speechCloneSetup")?.options.device)).toEqual("cpu");
});

test("Indic pack setup reconfirms device and local folder", async ({ page }) => {
  const speech = await openSpeech(page, false);
  await page.setViewportSize({width: 480, height: 850});
  await speech.getByLabel("Voice engine").selectOption("banglabox-local");
  await expect(speech.getByRole("checkbox", {name: /^Download the pinned model/})).toHaveCount(0);
  await speech.getByRole("button", {name:"Set up BanglaBox", exact:true}).click();
  const dialog = page.getByRole("dialog", {name:"AI Tools Setup", exact:true});
  const install = dialog.getByRole("button", {name: "Install BanglaBox", exact: true});
  const download = dialog.getByRole("checkbox", {name: /^Download the pinned model/});
  await expect(install).toBeDisabled();
  await download.check();
  await dialog.getByLabel("Inference device").selectOption("cuda");
  await expect(download).not.toBeChecked();
  await download.check();
  await dialog.getByRole("button", {name: "Choose local model folder"}).click();
  await expect(install).toBeDisabled();
  await dialog.getByRole("checkbox", {name: "Install the selected model and its pinned runtime packages"}).check();
  await install.click();
  await expect(dialog.locator("summary").filter({hasText: /^Manage BanglaBox installation$/})).toBeVisible();
  const calls = await page.evaluate(() => window.__indicCalls.filter(c => c.action === "speechCloneSetup"));
  expect(calls).toHaveLength(1);
  expect(calls[0].options).toMatchObject({provider: "banglabox-local", device: "cuda", sourcePath: "C:/model-snapshot", confirmed: true});
  expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
});

test("review Hindi reference words before generating a new Hindi paragraph", async ({page}) => {
  const dialog = await openSpeech(page);
  const words = "मैं अपनी आवाज़ में बोल रहा हूँ।";
  const newScript = "आज मौसम बहुत अच्छा है।";
  await dialog.getByLabel("Narration script").fill(newScript);
  await dialog.getByLabel("Saved voice").selectOption(unreviewedId);
  const generate = dialog.getByRole("button", {name: "Generate narration"});
  await expect(generate).toBeDisabled();
  await dialog.getByLabel("Language spoken in reference").selectOption("hi");
  await dialog.getByLabel("Reference interval transcript").fill(words);
  await expect(dialog.getByRole("button", {name: "Check local transcription"})).toHaveCount(0);
  const save = dialog.getByRole("button", {name: "Save protected transcript"});
  await expect(save).toBeDisabled();
  await dialog.getByRole("checkbox", {name: "I checked these words against the exact permitted reference interval"}).check();
  await save.click();
  await expect(generate).toBeEnabled();
  await generate.click();
  await expect(dialog.getByRole("button", {name: "Regenerate paragraph"})).toBeVisible();
  const actual = await page.evaluate(() => ({
    req: window.__indicCalls.find(c => c.action === "speechSynthesize")!.options,
    document: JSON.stringify(window.__dubbingEditorStore.getState().productionDocument),
  }));
  expect(actual.req).toMatchObject({provider: "indicf5-local", language: "Hindi", transcriptRevision: 1, text: newScript});
  expect(JSON.stringify(actual.req)).not.toContain(words);
  expect(actual.document).not.toContain(words);
});

test("enroll microphone flow auditions the selected interval and requires permission again after editing", async ({ page }) => {
  const dialog = await openSpeech(page);
  await expect.poll(()=>page.evaluate(()=>window.__indicCalls.some(call=>call.action==="voiceMicInputs"))).toBe(false);
  await dialog.getByRole("button", {name: "Record or import a voice"}).click();
  await expect(dialog.getByLabel("Microphone input")).toHaveValue("0");
  await dialog.getByLabel("Reading prompt language").selectOption("bn");
  await expect(dialog.locator("p[lang=bn]")).toBeVisible();
  const start = dialog.getByRole("button", {name: "Start microphone recording"});
  await start.click();
  await expect(dialog.getByRole("meter", {name: "Microphone level"})).toBeVisible();
  await dialog.getByRole("button", {name: "Stop recording"}).click();
  await expect(dialog.getByLabel("Reference duration (seconds)")).toHaveValue("7");
  await dialog.getByLabel("Reference duration (seconds)").fill("4");
  await dialog.getByLabel("Reference start (seconds)").fill("1");
  await dialog.getByRole("button", {name: "Audition selected excerpt"}).click();
  await dialog.getByRole("button", {name: "Stop audition"}).click();
  await dialog.getByLabel("Voice name", {exact:true}).fill("Recorded fixture");
  await dialog.getByLabel("Allowed use", {exact:true}).fill("This project");
  const save = dialog.getByRole("button", {name: "Save voice",exact:true});
  await dialog.getByLabel("Whose voice is this?").selectOption("permission");
  await dialog.getByRole("checkbox", {name:/I have this speaker's permission/}).check();
  await expect(save).toBeDisabled();
  await dialog.getByLabel("Synthesis permission evidence").fill("Speaker authorised the narration");
  await expect(save).toBeDisabled();
  await dialog.getByRole("checkbox", {name:/I have this speaker's permission/}).check();
  await expect(save).toBeEnabled();
  await dialog.getByLabel("Whose voice is this?").selectOption("self");
  await expect(dialog.getByLabel("Synthesis permission evidence")).toHaveCount(0);
  const consent = dialog.getByRole("checkbox", {name: /^This is my voice/});
  await expect(save).toBeDisabled();
  await consent.check();
  await dialog.getByLabel("Reference duration (seconds)").fill("3.5");
  await expect(consent).not.toBeChecked();
  await expect(save).toBeDisabled();
  await consent.check();
  await save.click();
  await expect(dialog.getByLabel("Saved voice")).toHaveValue("e".repeat(32));
  const calls = await page.evaluate(() => window.__indicCalls.filter(c => ["voiceMicStart","voiceMicPreview","voiceMicSave","voiceMicDiscard"].includes(c.action)));
  const capture = calls.find(c => c.action === "voiceMicStart")!.options;
  expect(capture).toMatchObject({device: "Fixture interface", channel: 0});
  expect(calls.find(c => c.action === "voiceMicPreview")!.options).toMatchObject({session: capture.session, start: 1, duration: 4});
  expect(calls.find(c => c.action === "voiceMicSave")!.options).toMatchObject({session: capture.session, start: 1, duration: 3.5, confirmed: true, rights: "self", evidence: expect.stringMatching(/^This is my voice/), scope:"This project"});
  expect(calls.some(c => c.action === "voiceMicDiscard" && c.options.session === capture.session)).toBe(true);
});

test("first-time WAV enrollment and returning Bengali narrator", async ({page}, testInfo) => {
  const dialog = await openSpeech(page, true, true);
  const panel = dialog.getByRole("region", {name:"Quick narration"});
  await panel.getByLabel("Voice engine").selectOption("banglabox-local");
  await expect(panel.getByLabel("Saved voice", {exact:true})).toHaveCount(0);
  await panel.getByRole("button", {name:"Record or import a voice"}).click();
  await panel.getByRole("button", {name:"Import WAV"}).click();
  await panel.getByRole("button", {name:"Choose reference WAV"}).click();
  const consent = panel.getByRole("checkbox", {name:/^This is my voice/});
  await panel.getByLabel("Voice name", {exact:true}).fill("Sourav narration");
  await panel.getByLabel("Allowed use", {exact:true}).fill("My film");
  await consent.check();
  await panel.getByRole("button", {name:"Save voice", exact:true}).click();
  await expect(panel.getByLabel("Saved voice", {exact:true})).toBeFocused();
  await expect(panel.getByLabel("Saved voice", {exact:true})).toHaveValue("e".repeat(32));
  await panel.getByRole("button",{name:"Installed voice",exact:true}).click();
  await panel.getByRole("button",{name:"My voice",exact:true}).click();
  await expect(panel.getByLabel("Voice engine")).toHaveValue("banglabox-local");
  await expect(panel.getByLabel("Output language")).toHaveValue("bn");
  await expect(panel.getByLabel("Saved voice", {exact:true})).toHaveValue("e".repeat(32));
  await panel.getByLabel("Narration script").fill(script);
  for(const width of [1280,480]){
    await page.setViewportSize({width,height:900});
    const content = await panel.boundingBox(), button = await panel.getByRole("button",{name:"Generate narration"}).boundingBox();
    expect(content && button && button.x >= content.x && button.x + button.width <= content.x + content.width + 1).toBeTruthy();
    expect(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
    await panel.screenshot({path:testInfo.outputPath("narration-"+width+".png")});
  }
  await panel.getByRole("button",{name:"Generate narration"}).click();
  await expect(panel.getByRole("button",{name:"Insert at playhead"})).toBeEnabled();
  const calls = await page.evaluate(()=>window.__indicCalls);
  expect(calls.find(c=>c.action==="speechCloneAdd")?.options).toMatchObject({filePath:"C:/fixture/speaker.wav",rights:"self",scope:"My film",confirmed:true});
  expect(calls.find(c=>c.action==="speechSynthesize")?.options).toMatchObject({provider:"banglabox-local",language:"Bengali",text:script});
  expect(calls.some(c=>c.action==="voiceMicStart"||c.action==="speechCloneTranscript")).toBe(false);
});

test("switching away from the microphone releases it and preserves the narration draft", async ({page})=>{
  const dialog=await openSpeech(page);
  const narration=dialog.getByRole("region",{name:"Quick narration"});
  await narration.getByLabel("Narration script").fill(script);
  await narration.getByRole("button",{name:"Record or import a voice"}).click();
  await narration.getByRole("button",{name:"Start microphone recording"}).click();
  await expect(narration.getByRole("meter",{name:"Microphone level"})).toBeVisible();
  await narration.getByRole("button",{name:"Installed voice",exact:true}).click();
  await expect(narration.getByLabel("Narration voice",{exact:true})).toHaveValue("stock-fixture");
  await expect(narration.getByLabel("Narration script")).toHaveValue(script);
  await expect(narration.getByRole("button",{name:"Generate narration"})).toBeEnabled();
  const calls=await page.evaluate(()=>window.__indicCalls);
  const session=calls.find(c=>c.action==="voiceMicStart")?.options.session;
  expect(session).toBeTruthy();
  expect(calls.some(c=>c.action==="voiceMicDiscard"&&c.options.session===session)).toBe(true);
  expect(calls.some(c=>c.action==="voiceMicSave")).toBe(false);
});

test("Speech player redraws a fresh take when native peaks arrive during the first read",async({page})=>{
  const panel=await openSpeech(page,true,false,true);
  await page.evaluate(()=>{
    const bridge=window.__dubbingEditorBridge;
    let ready: ((file:string)=>void) | undefined;
    bridge.onPeaksReady=callback=>{
      ready=callback;
      return ()=>{if(ready===callback)ready=undefined;};
    };
    let reads=0;
    bridge.getWaveformPeaks=async (file:string) => {
      window.__indicCalls.push({action:"peakRead",options:{file}});
      if(++reads===1){
        ready?.(file);
        return [];
      }
      return [{channels:[{min:-0.25,max:0.5}]}];
    };
  });
  await panel.getByLabel("Output language").selectOption("bn");
  await panel.getByLabel("Paragraph 1",{exact:true}).fill(script);
  await panel.getByRole("button",{name:"Generate speech",exact:true}).click();
  await expect(panel.locator(".scrub .shape svg rect")).toHaveAttribute("height","30");
  expect(await page.evaluate(()=>window.__indicCalls.filter(c=>c.action==="peakRead"))).toHaveLength(2);
});

test("Speech workspace keeps a selected speaker across languages and opens private words in place",async({page})=>{
  const panel=await openSpeech(page,true,false,true);
  const languages=panel.getByLabel("Output language");
  await languages.selectOption("bn");
  await panel.getByLabel("Speech model").selectOption("banglabox-local");
  await panel.getByRole("button",{name:"Voice library"}).click();
  await page.getByRole("dialog",{name:"Voice library"}).getByRole("button",{name:/^Reference without words/}).click();
  for(const [language,model] of [["en","qwen3-local"],["hi","indicf5-local"]]){
    await languages.selectOption(language);
    await expect(panel.getByLabel("Speech model")).toHaveValue(model);
    await expect(panel.locator(".voicepick")).toContainText("Reference without words");
  }
  await panel.getByRole("button",{name:"Add words",exact:true}).click();
  const sheet=page.getByRole("dialog",{name:"Review reference words"});
  await expect(sheet.getByRole("button",{name:"Listen to Reference without words"})).toBeVisible();
  await expect(sheet.locator("textarea")).toBeVisible();
});

test("Speech workspace loads saved reference words without closing the editor",async({page})=>{
  const panel=await openSpeech(page,true,false,true);
  await panel.getByLabel("Output language").selectOption("bn");
  await panel.getByRole("button",{name:"Review words",exact:true}).click();
  const sheet=page.getByRole("dialog",{name:"Review reference words"});
  await sheet.getByRole("button",{name:"Load saved reference transcript"}).click();
  await expect(sheet.locator("textarea")).toBeEditable();
  await expect(sheet.locator("textarea")).toHaveValue("আমি বাংলায় কথা বলি।");
  await sheet.getByRole("button",{name:"Listen to Reviewed reference"}).click();
  await expect(sheet.getByRole("button",{name:"Stop Reviewed reference"})).toBeVisible();
});

test("Speech workspace opens from Insert and retains Bengali A/B choices through insertion and Undo",async({page},testInfo)=>{
  const panel=await openSpeech(page,true,false,true);
  const button=(name:string)=>panel.getByRole("button",{name,exact:true});
  await panel.getByLabel("Output language").selectOption("bn");
  await panel.getByLabel("Speech model").selectOption("indicf5-local");
  await panel.getByLabel("Paragraph 1",{exact:true}).fill(script+"\n\n"+script);
  await button("Generate speech").click();
  await expect(button("Stop preview")).toBeEnabled();
  await button("Stop preview").click();
  await panel.getByLabel("Speech model").selectOption("banglabox-local");
  await button("New take").click();
  await expect(panel.locator(".take")).toHaveCount(2);
  await button("Stop preview").click();
  const previews=()=>page.evaluate(()=>window.__indicCalls.filter(c=>c.action==="preview").length);
  await button("Match levels").click();
  await expect(button("Play preview")).toBeVisible();
  expect(await previews()).toBe(2);
  await panel.locator(".take").first().click();
  await expect(panel.getByText("Model for next take",{exact:true})).toBeVisible();
  await expect(panel.getByText("This reading is identical to an earlier take.")).toHaveCount(0);
  await button("Play preview").click();
  await button("Stop preview").click();
  await expect.poll(()=>page.evaluate(()=>window.__indicCalls.filter(c=>c.action==="speechSynthesize").length)).toBe(2);
  await page.screenshot({path:testInfo.outputPath("speech-narrate.png")});
  const clips=()=>page.evaluate(()=>window.__dubbingEditorStore.getState().tracks.flatMap(t=>t.clips).length);
  const before=await clips();
  await button("Insert at playhead").click();
  await expect.poll(clips).toBe(before+1);
  await button("Insert at playhead").click();
  await expect(button("Confirm another copy")).toBeVisible();
  expect(await clips()).toBe(before+1);
  await button("Undo").click();
  await expect.poll(clips).toBe(before);
  await button("Redo").click();
  await expect.poll(clips).toBe(before+1);
  const verification = await page.evaluate(() => window.__indicCalls
    .filter(call => call.action === "speechAlignmentVerify").map(call => call.options));
  expect(verification).toHaveLength(2);
  expect(verification[1]).toEqual(verification[0]);
  await button("Dub to picture").click();
  await expect(button("Import or edit cues")).toBeVisible();
  await page.screenshot({path:testInfo.outputPath("speech-dub.png")});
  await button("Narrate").click();
  await expect(panel.locator(".take")).toHaveCount(2);
});
test("Speech workspace preserves a Hindi draft across voice setup and mode changes",async({page})=>{
  const panel=await openSpeech(page,false,true,true);
  await panel.getByLabel("Output language").selectOption("hi");
  const line=panel.getByLabel("Paragraph 1",{exact:true});
  await line.fill("नमस्ते। यह मेरी आवाज़ है।");
  await panel.getByRole("button",{name:"Add my voice",exact:true}).first().click();
  const sheet=page.getByRole("dialog",{name:"Add my voice"});
  await expect(sheet.getByText("1 · Choose audio")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
  await panel.getByRole("button",{name:"Dub to picture"}).click();
  await panel.getByRole("button",{name:"Narrate"}).click();
  await expect(line).toHaveValue("नमस्ते। यह मेरी आवाज़ है।");
  expect(await page.evaluate(()=>window.__indicCalls.filter(c=>["speechSynthesize","speechCloneSetup","voiceMicStart"].includes(c.action)))).toEqual([]);
});

test("Speech workspace records, reviews permission and exact Hindi words before generating",async({page},info)=>{
  const panel=await openSpeech(page,true,true,true);
  await panel.getByLabel("Output language").selectOption("hi");
  await panel.getByLabel("Paragraph 1",{exact:true}).fill("शुभ प्रभात।");
  await panel.getByRole("button",{name:"Add my voice",exact:true}).first().click();
  const add=page.getByRole("dialog",{name:"Add my voice"});
  await expect(add.getByLabel("Reading prompt language")).toHaveValue("hi");
  await add.getByRole("button",{name:"Start microphone recording"}).click();
  await add.getByRole("button",{name:"Stop recording"}).click();
  await expect(add.getByRole("img",{name:/Recorded microphone/})).toBeVisible();
  await add.getByRole("button",{name:"Review excerpt"}).click();
  await expect(add.getByLabel("Language spoken in reference")).toHaveValue("hi");
  await add.getByRole("button",{name:"Use reading prompt"}).click();
  await expect(add.getByLabel("Reference interval transcript")).toHaveValue(/आज सुबह/);
  const check=add.getByRole("checkbox",{name:/I checked/});
  await check.check();
  await add.getByLabel("Reference duration (seconds)").fill("6");
  await expect(check).not.toBeChecked();
  await expect(add.getByRole("button",{name:"Continue to save"})).toBeDisabled();
  await check.check();
  await page.screenshot({path:info.outputPath("speech-review.png")});
  await add.getByRole("button",{name:"Continue to save"}).click();
  await add.getByLabel("Voice name",{exact:true}).fill("Narrator");
  await add.getByLabel("Allowed use",{exact:true}).fill("Narration");
  const consent=add.getByRole("checkbox",{name:/This is my voice/});
  await consent.check();
  await add.getByLabel("Allowed use",{exact:true}).fill("Narration and dubbing");
  await expect(consent).not.toBeChecked();
  await consent.check();
  await add.getByRole("button",{name:"Save voice",exact:true}).click();
  await expect(add).toBeHidden();
  await panel.getByRole("button",{name:"Generate speech",exact:true}).click();
  await expect(panel.getByRole("button",{name:"Stop preview"})).toBeEnabled();
  await panel.getByRole("button",{name:"Reproduce"}).click();
  await expect(panel.locator(".take")).toHaveCount(2);
  const calls=await page.evaluate(()=>window.__indicCalls.filter(v=>v.action==="speechSynthesize"));
  expect(calls[1].options).toMatchObject({provider:"indicf5-local",language:"Hindi",seed:100,transcriptRevision:1});
  expect(JSON.stringify(calls)).not.toContain("आज सुबह");
});
test("Speech workspace separates install drive from source, and requires confirmation after changing device",async({page})=>{
  const panel=await openSpeech(page,false,false,true);
  await panel.getByLabel("Output language").selectOption("bn");
  const draft = panel.getByLabel("Paragraph 1", {exact:true});
  await draft.fill("আমার কণ্ঠে একটি নতুন বাক্য।");
  await panel.getByRole("button",{name:"AI Tools Setup",exact:true}).click();
  const setup=page.getByRole("dialog",{name:"AI Tools Setup"});
  await expect(setup.getByText("hf auth login",{exact:true})).toBeVisible();
  await setup.getByRole("button",{name:"Install to…"}).click();
  await expect(setup.getByText(/OpenStudio\/VoicePacks/)).toBeVisible();
  await setup.getByRole("checkbox").check();
  await setup.getByLabel("Inference device").selectOption("cuda");
  await expect(setup.getByRole("checkbox")).not.toBeChecked();
  await setup.getByRole("checkbox").check();
  await setup.getByRole("button",{name:"Install IndicF5",exact:true}).click();
  await expect.poll(()=>page.evaluate(()=>window.__indicCalls.filter(c=>c.action==="speechCloneSetup").length)).toBe(1);
  const call=await page.evaluate(()=>window.__indicCalls.find(v=>v.action==="speechCloneSetup"));
  expect(call?.options).toMatchObject({installParent:"C:/model-snapshot",device:"cuda"});
  expect(call?.options).not.toHaveProperty("sourcePath");
  await expect(setup.getByText("IndicF5 · Ready", {exact:true})).toBeVisible();
  await setup.getByRole("button", {name:"Close", exact:true}).click();
  await expect(draft).toHaveValue("আমার কণ্ঠে একটি নতুন বাক্য।");
  await expect(panel.getByLabel("Output language")).toHaveValue("bn");
});

for (const mode of ["narrate", "dialogue"] as const) {
  test(`Qwen setup in ${mode} uses the checked drive with unavailable optional packs`, async ({page}) => {
    await loadDubbingScene(page, false);
    await page.evaluate(mode => {
      const bridge = window.__dubbingEditorBridge;
      const calls = window.__indicCalls = [] as typeof window.__indicCalls;
      const folders = ["/Volumes/Offline", "/Volumes/Small", "/Volumes/External SSD/Models"];
      let installed = "";
      bridge.browseForFolder = async () => folders.shift() || "";
      bridge.productionLibrary = async (action, raw) => {
        const options = raw as Record<string, unknown>;
        calls.push({action, options});
        if (action === "speechCloneStatus") {
          if (options.provider && options.provider !== "qwen3-local")
            return {success:true, available:false, ready:false, reason:"Optional pack unavailable"};
          const parent = String(options.installParent || installed || "/Users/Fixture");
          return {success:true, available:true, ready:!!installed, installed:!!installed, reason:"CPU with Python 3.12",
            installPath:parent+"/OpenStudio/Qwen", freeDiskBytes:parent.endsWith("Offline") ? undefined :
              parent.endsWith("Small") ? 12*1024**3-1 : 12*1024**3};
        }
        if (action === "speechVoices") return {success:true, available:false, voices:[], reason:"Optional pack unavailable"};
        if (action === "speechCloneList") return {success:true, references:[], issues:[]};
        if (action === "speechHistory") return {success:true, jobs:[]};
        if (action === "speechDesignStatus") return {success:true, available:false, runtimeReady:false, ready:false,
          downloadBytes:4520159099, presentBytes:0};
        throw Error("Unexpected action "+action);
      };
      bridge.sessionInterchange = async (action, raw) => {
        const options = raw as Record<string, unknown>;
        if (action === "start") {
          if (options.mode !== "speechCloneSetup") throw Error("Unexpected setup job");
          calls.push({action:"speechCloneSetup", options});
          installed = String(options.installParent);
          return {started:true, requestId:options.requestId};
        }
        return {state:"done", requestId:options.requestId, result:{success:true}};
      };
      window.__dubbingEditorStore.setState({productionPanel:mode});
    }, mode);
    if (mode === "narrate") {
      await expect(page.getByLabel("Speech model")).toHaveValue("qwen3-local");
      await page.getByRole("button", {name:"AI Tools Setup", exact:true}).click();
    } else {
      await page.getByRole("button", {name:"Generate takes for this line"}).click();
      await expect(page.getByLabel("Voice engine")).toHaveValue("qwen3-local");
      await page.getByText("Design an original voice (optional)").click();
      await page.getByRole("button", {name:"Check voice design setup"}).click();
      await expect(page.getByText(/Voice design needs a supported local Qwen3-TTS runtime/)).toBeVisible();
      await page.getByRole("button", {name:"Set up Qwen3-TTS", exact:true}).click();
    }
    const setup = page.getByRole("dialog",{name:"AI Tools Setup", exact:true});
    await expect(setup.getByText("CPU with Python 3.12")).toBeVisible();
    await expect(setup.getByLabel("Inference device")).toHaveCount(0);
    await expect(setup.getByRole("button",{name:"Choose local model folder"})).toHaveCount(0);
    const choose=setup.getByRole("button",{name:"Install to…"});
    const consent=setup.getByRole("checkbox",{name:/^Download the pinned model/});
    const install=setup.getByRole("button",{name:"Set up local cloning",exact:true});
    await consent.check();
    await choose.click();
    await expect(consent).not.toBeChecked();
    await expect(consent).toBeDisabled();
    await expect(install).toBeDisabled();
    await choose.click();
    await expect(setup.getByText(/Free up space on this drive/)).toBeVisible();
    await expect(install).toBeDisabled();
    await choose.click();
    await expect(setup.getByText(/External SSD\/Models\/OpenStudio\/Qwen/)).toBeVisible();
    await expect(install).toBeDisabled();
    await consent.check();
    await install.click();
    await expect(setup.getByText("Qwen3-TTS · Ready", {exact:true})).toBeVisible();
    await expect(setup.getByRole("button",{name:/Remove Qwen/})).toHaveCount(0);
    const jobs=await page.evaluate(()=>window.__indicCalls.filter(c=>c.action==="speechCloneSetup"));
    expect(jobs).toHaveLength(1);
    expect(jobs[0].options).toMatchObject({installParent:"/Volumes/External SSD/Models",provider:"qwen3-local",confirmed:true});
    expect(jobs[0].options).not.toHaveProperty("sourcePath");
    expect(jobs[0].options).not.toHaveProperty("device");
    await setup.getByRole("button", {name:"Close", exact:true}).click();
    if(mode === "dialogue") await expect(page.getByText("Local cloning ready")).toBeVisible();
    else await expect(page.getByLabel("Speech model")).toHaveValue("qwen3-local");
  });
}

test("VoiceDesign uses AI Tools Setup, requires fresh consent after failure and keeps the description", async ({page}) => {
  await loadDubbingScene(page, false);
  await page.evaluate(() => {
    const bridge = window.__dubbingEditorBridge;
    const calls = window.__indicCalls = [] as typeof window.__indicCalls;
    let ready = false;
    bridge.productionLibrary = async action => {
      if (action === "speechCloneStatus") return {success:true, available:true, ready:true, reason:"Installed"};
      if (action === "speechVoices") return {success:true, available:false, voices:[], reason:"Unavailable"};
      if (action === "speechCloneList") return {success:true, references:[], issues:[]};
      if (action === "speechHistory") return {success:true, jobs:[]};
      if (action === "speechDesignStatus") return {success:true, available:true, runtimeReady:true, ready,
        downloadBytes:4520159099, presentBytes:ready ? 4520159099 : 0};
      if (action === "speechDesignList") return {success:true, samples:[], issues:[]};
      throw Error("Unexpected action " + action);
    };
    bridge.sessionInterchange = async (action, raw) => {
      const options = raw as Record<string, unknown>;
      if (action === "start") {
        calls.push({action, options});
        if (calls.length === 1) return {started:false, error:"Test download interrupted."};
        ready = true;
        return {started:true, requestId:options.requestId};
      }
      return {state:"done", requestId:options.requestId, result:{success:true}};
    };
    window.__dubbingEditorStore.setState({productionPanel:"dialogue"});
  });
  await page.getByRole("button", {name:"Generate takes for this line"}).click();
  await page.getByText("Design an original voice (optional)").click();
  await page.getByRole("button", {name:"Check voice design setup"}).click();
  const description = page.getByLabel("Voice description", {exact:true});
  await description.fill("An enthusiastic, measured delivery");
  await expect(page.getByRole("checkbox", {name:/Download the optional pinned VoiceDesign/})).toHaveCount(0);
  await page.getByRole("button", {name:"Set up VoiceDesign", exact:true}).click();
  const setup = page.getByRole("dialog", {name:"AI Tools Setup", exact:true});
  const consent = setup.getByRole("checkbox", {name:/Download the optional pinned VoiceDesign/});
  const install = setup.getByRole("button", {name:"Set up optional voice design", exact:true});
  await expect(install).toBeDisabled();
  expect(await page.evaluate(() => window.__indicCalls)).toHaveLength(0);
  await consent.check();
  await install.click();
  await expect(setup.getByText("Test download interrupted.", {exact:true}).first()).toBeVisible();
  await expect(install).toBeDisabled();
  await expect(consent).not.toBeChecked();
  await consent.check();
  await install.click();
  await expect(setup.getByText("Voice design ready", {exact:true})).toBeVisible();
  const jobs = await page.evaluate(() => window.__indicCalls);
  expect(jobs).toHaveLength(2);
  for (const job of jobs) expect(job.options).toMatchObject({mode:"speechDesignSetup", confirmed:true});
  await setup.getByRole("button", {name:"Close", exact:true}).click();
  await expect(description).toHaveValue("An enthusiastic, measured delivery");
  await expect(page.getByRole("button", {name:"Generate original voice sample"})).toBeEnabled();
});

// Hold only this fixture's speech result while the real editor processes the change.
// The 512-paragraph case can take longer to edit than the simulated job takes to finish.
async function holdSpeechResult(page: Page) {
  const job = await page.evaluateHandle(() => {
    const bridge = window.__dubbingEditorBridge;
    const run = bridge.sessionInterchange.bind(bridge);
    let release!: () => void;
    const ready = new Promise<void>(resolve => { release = resolve; });
    let requestId: string | undefined;
    let pending = false;
    bridge.sessionInterchange = async (action, options) => {
      const request = options as { mode?: string; requestId?: string };
      if (action === "start" && request.mode === "speechSynthesize") requestId = request.requestId;
      const reply = await run(action, options);
      if (action === "status" && requestId && request.requestId === requestId) {
        pending = true;
        await ready;
      }
      return reply;
    };
    return { release, get pending() { return pending; } };
  });
  return {
    waitForResult: () => expect.poll(() => job.evaluate(state => state.pending)).toBe(true),
    release: () => job.evaluate(state => state.release()),
  };
}

test("Speech workspace keeps long native scripts and stale completions separate",async({page})=>{
  const dialog=await openSpeech(page,true,false,true);
  await dialog.getByLabel("Output language").selectOption("bn");
  const input=dialog.getByLabel("Paragraph 1",{exact:true});
  await input.fill(Array.from({length:512},(_,i)=>script+" "+i).join("\n\n"));
  await input.blur();
  await expect(dialog.locator(".para")).toHaveCount(512);
  await expect(dialog.getByRole("button",{name:"Paragraph",exact:true})).toBeDisabled();
  const reading = await holdSpeechResult(page);
  await dialog.getByRole("button",{name:"Generate speech",exact:true}).click();
  await reading.waitForResult();
  await input.fill("এটি পরিবর্তিত লেখা।");
  await input.blur();
  await expect.poll(() => page.evaluate(() => window.__dubbingEditorStore.getState().productionDocument.narration?.[0]?.text)).toBe("এটি পরিবর্তিত লেখা।");
  await reading.release();
  await expect(dialog.getByText(/earlier reading is in speech history/)).toBeVisible();
  const paragraph=await page.evaluate(()=>window.__dubbingEditorStore.getState().productionDocument.narration![0]);
  expect(paragraph.text).toBe("এটি পরিবর্তিত লেখা।");
  expect(paragraph.requestId).toBeUndefined();
  expect(paragraph.takeIds ?? []).toEqual([]);
  expect(await page.evaluate(() => window.__indicCalls.some(call => call.action === "preview"))).toBe(false);
});
test("Speech workspace approves without an insertion, then places a timed line",async({page})=>{
  const dialog=await openSpeech(page,true,false,true);
  await dialog.getByRole("button",{name:"Dub to picture"}).click();
  const count=()=>page.evaluate(()=>window.__dubbingEditorStore.getState().tracks.flatMap(t=>t.clips.filter(c=>c.dialoguePlacement)).length);
  await dialog.getByRole("button",{name:"Approve & next"}).click();
  await expect(dialog.getByRole("button",{name:"Reopen line"})).toBeVisible();
  expect(await count()).toBe(0);
  await dialog.getByRole("button",{name:"Insert on timeline"}).click();
  await expect.poll(count).toBe(1);
  await dialog.getByRole("button",{name:"Undo",exact:true}).click();
  await expect.poll(count).toBe(0);
  await dialog.getByRole("button",{name:"Redo",exact:true}).click();
  await expect.poll(count).toBe(1);
});

test("Speech workspace inserts stock speech at a nonzero playhead, reopens and seeks without re-synthesis",async({page})=>{
  const dialog=await openSpeech(page,true,false,true);
  await page.evaluate(()=>{
    const store=window.__dubbingEditorStore;
    store.setState({transport:{...store.getState().transport,currentTime:19.5}});
  });
  await dialog.getByLabel("Output language").selectOption("en");
  await dialog.getByLabel("Paragraph 1",{exact:true}).fill("Here is our first reading.");
  await dialog.getByRole("button",{name:"Generate speech",exact:true}).click();
  await dialog.getByRole("button",{name:"Stop preview"}).click();
  await dialog.getByRole("button",{name:"Close Speech & Voices"}).click();
  await expect(dialog).toBeHidden();
  await page.getByText("Insert",{exact:true}).first().click();
  await page.getByText("Text to Speech…",{exact:true}).click();
  await expect(dialog.getByLabel("Paragraph 1",{exact:true})).toHaveValue("Here is our first reading.");
  const scrub=dialog.getByRole("slider",{name:"Seek preview"});
  await scrub.focus();await page.keyboard.press("ArrowRight");
  await expect.poll(()=>page.evaluate(()=>window.__indicCalls.some(c=>c.action==="seek"))).toBe(true);
  await dialog.getByRole("button",{name:"Insert at playhead"}).click();
  await expect(dialog.getByRole("button",{name:"View timeline"})).toBeVisible();
  const inspect=await page.evaluate(()=>{
    const s=window.__dubbingEditorStore.getState();
    return {calls:window.__indicCalls.filter(c=>c.action==="speechSynthesize").length,
      clip:s.tracks.flatMap(t=>t.clips).find(c=>c.id===s.selectedClipId)};
  });
  expect(inspect.calls).toBe(1);
  expect(inspect.clip).toMatchObject({startTime:19.5,duration:2});
  await dialog.getByRole("button",{name:"Play in mix",exact:true}).click();
  await expect(dialog.getByText("Playing the timeline with track effects")).toBeVisible();
  await dialog.getByRole("button",{name:"Stop mix",exact:true}).click();
  await expect(dialog.getByRole("button",{name:"Play preview"})).toBeVisible();
  expect(await page.evaluate(()=>window.__dubbingEditorStore.getState().transport.isPlaying)).toBe(false);
});
test("Speech workspace captures only the selected dry timeline range",async({page})=>{
  const panel=await openSpeech(page,true,false,true);
  await panel.getByRole("button",{name:"Close Speech & Voices"}).click();
  await expect(panel).toBeHidden();
  await page.evaluate(()=>{
    const store=window.__dubbingEditorStore,s=store.getState(),track=s.tracks[0];
    const clip={id:"clip-1",name:"Voice",filePath:"C:/fixture/voice.wav",duration:13,startTime:20,offset:7,
      sampleRate:48000,volumeDB:0,color:"#5588ff",fadeIn:0,fadeOut:0};
    store.setState({tracks:[{...track,clips:[clip]}],timeSelection:{start:22,end:27},productionPanel:"narrate",
      speechClip:{projectId:s.projectPersistentId,clipId:clip.id,trackId:track.id}});
  });
  const sheet=page.getByRole("dialog",{name:"Add my voice"});
  await expect(sheet.getByLabel("Reference start (seconds)")).toHaveValue("9");
  await expect(sheet.getByLabel("Reference duration (seconds)")).toHaveValue("5");
  await sheet.getByRole("button",{name:"Play preview"}).click();
  const audition=await page.evaluate(()=>window.__indicCalls.find(c=>c.action==="preview"));
  expect(audition?.options).toMatchObject({path:"C:/fixture/voice.wav",range:{start:9,end:14}});
  await sheet.getByLabel("Reference duration (seconds)").fill("6");
  await expect(sheet.getByRole("button",{name:"Review excerpt"})).toBeDisabled();
  expect(await page.evaluate(()=>window.__indicCalls.some(c=>c.action==="voiceMicStart"||c.action==="speechCloneAdd"))).toBe(false);
});

test("Narrate > Add my voice uses the selected WAV and places new English speech on a separate track", async ({page}) => {
  const panel = await openSpeech(page, true, true, {selectedWavs:1});
  const add = page.getByRole("dialog", {name:"Add my voice"});
  // Opening Narrate from Insert must leave the editor available until the user opts in.
  await expect(add).toBeHidden();
  const before = await page.evaluate(() => {
    const s = window.__dubbingEditorStore.getState();
    return {projectId:s.projectPersistentId, clips:s.tracks[0].clips, intent:s.speechClip};
  });
  expect(before.intent).toBeNull();
  const words = "Here is my short recording for the demo.";
  const scriptText = "Let's begin by adding a track.";
  await panel.getByRole("button", {name:"Add my voice", exact:true}).first().click();
  await expect(add.getByRole("button", {name:"Timeline selection"})).toHaveAttribute("aria-pressed","true");
  await expect(add.getByText("Using the recording on Actor")).toBeVisible();
  // The source window starts at clip offset 6.5 plus the selection's 1.5 seconds.
  await expect(add.getByLabel("Reference start (seconds)")).toHaveValue("8");
  await expect(add.getByLabel("Reference duration (seconds)")).toHaveValue("4.75");
  await add.getByRole("button", {name:"Play preview"}).click();
  await add.getByRole("button", {name:"Stop preview"}).click();
  const preview = await page.evaluate(() => window.__indicCalls.find(c => c.action === "preview"));
  expect(preview?.options).toMatchObject({path:"C:/fixture/recording.wav", range:{start:8,end:12.75}});

  await add.getByRole("button", {name:"Review excerpt"}).click();
  await expect(add.getByLabel("Language spoken in reference")).toHaveValue("en");
  await add.getByLabel("Reference interval transcript").fill(words);
  const proceed = add.getByRole("button", {name:"Continue to save"});
  await expect(proceed).toBeDisabled();
  await add.getByRole("checkbox", {name:/I checked these words/}).check();
  await proceed.click();
  await add.getByLabel("Voice name", {exact:true}).fill("Demo voice");
  await add.getByLabel("Allowed use", {exact:true}).fill("Demo narration");
  const save = add.getByRole("button", {name:"Save voice", exact:true});
  await expect(save).toBeDisabled();
  await add.getByRole("checkbox", {name:/This is my voice/}).check();
  await save.click();
  await expect(add).toBeHidden();
  await expect(panel.getByLabel("Speech model")).toHaveValue("qwen3-local");
  await expect(panel.locator(".voicepick")).toContainText("Demo voice");
  await panel.getByLabel("Paragraph 1", {exact:true}).fill(scriptText);
  await panel.getByRole("button", {name:"Generate speech", exact:true}).click();
  await panel.getByRole("button", {name:"Stop preview"}).click();
  await expect(panel.getByLabel("Destination track")).toHaveValue("");
  await panel.getByRole("button", {name:"Insert at playhead"}).click();
  await expect(panel.getByRole("button", {name:"View timeline"})).toBeVisible();

  const after = await page.evaluate(() => {
    const s = window.__dubbingEditorStore.getState();
    return {projectId:s.projectPersistentId, clips:s.tracks.map(t => t.clips), calls:window.__indicCalls};
  });
  expect(after.projectId).toBe(before.projectId);
  expect(after.clips).toHaveLength(2);
  expect(after.clips[0]).toEqual(before.clips);
  const actions = after.calls.filter(c => ["speechCloneAdd","speechCloneSaveTranscript","speechSynthesize","voiceMicStart","voiceMicSave"].includes(c.action));
  expect(actions.map(c => c.action)).toEqual(["speechCloneAdd","speechCloneSaveTranscript","speechSynthesize"]);
  const [enroll, transcript, generate] = actions.map(c => c.options);
  expect(enroll).toMatchObject({filePath:"C:/fixture/recording.wav",start:8,duration:4.75,rights:"self",confirmed:true,scope:"Demo narration"});
  expect(transcript).toMatchObject({transcriptText:words,language:"en",confirmed:true,transcriptRevision:0});
  expect(generate).toMatchObject({provider:"qwen3-local",language:"English",projectId:before.projectId,text:scriptText,
    referenceId:transcript.referenceId,referenceHash:transcript.referenceHash,transcriptRevision:1});
  expect(JSON.stringify(generate)).not.toContain(words);
  expect(after.clips[1]).toHaveLength(1);
  expect(after.clips[1][0]).toMatchObject({filePath:"C:/fixture/"+generate.requestId+".wav",startTime:35,duration:2,
    speechSynthesis:{provider:"qwen3-local",text:scriptText,clone:{id:transcript.referenceId,start:8,duration:4.75},
      generationPolicy:"qwen-reference-text-seed42-max250-v1"}});
});

test("Narrate > Add my voice can preview a later sentence without a time selection", async ({page}, info) => {
  const panel = await openSpeech(page, true, true, {selectedWavs:1});
  await page.evaluate(() => {
    const store = window.__dubbingEditorStore, track = store.getState().tracks[0];
    const clip = {...track.clips[1], startTime:0, offset:0, duration:30, sampleRate:44100};
    store.setState({timeSelection:null, tracks:[{...track, name:"Narration mic", clips:[clip]}]});
  });
  await panel.getByRole("button", {name:"Add my voice", exact:true}).first().click();
  const add = page.getByRole("dialog", {name:"Add my voice"});
  const start = add.getByLabel("Reference start (seconds)");
  const duration = add.getByLabel("Reference duration (seconds)");
  await expect(duration).toHaveValue("15");
  await start.fill("17.08");
  await duration.fill("4.46");
  const review = add.getByRole("button", {name:"Review excerpt"});
  await expect(review).toBeEnabled();
  for (const width of [1280, 600]) {
    await page.setViewportSize({width,height:800});
    await expect(add.getByText("Using the recording on Narration mic")).toBeVisible();
    await expect.poll(() => add.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    await add.screenshot({path:info.outputPath("timeline-voice-" + width + ".png")});
  }
  await add.getByRole("button", {name:"Play preview"}).click();
  const preview = await page.evaluate(() => window.__indicCalls.find(c => c.action === "preview"));
  expect(preview?.options).toMatchObject({
    path:"C:/fixture/recording.wav", range:{start:expect.closeTo(17.08, 6),end:expect.closeTo(21.54, 6)},
  });
  await start.fill("27");
  await expect(review).toBeDisabled();
  await duration.fill("3");
  await expect(review).toBeEnabled();
});

test("Narrate > Add my voice does not choose a primary WAV from a multiple selection", async ({page}) => {
  const panel = await openSpeech(page, true, true, {selectedWavs:2});
  await panel.getByRole("button", {name:"Add my voice", exact:true}).first().click();
  const add = page.getByRole("dialog", {name:"Add my voice"});
  await expect(add.getByRole("button", {name:"Microphone", exact:true})).toHaveAttribute("aria-pressed","true");
  await expect(add.getByRole("button", {name:"Timeline selection"})).toHaveCount(0);
  expect(await page.evaluate(() => window.__indicCalls.some(c =>
    ["preview","speechCloneAdd","voiceMicStart","speechSynthesize"].includes(c.action)))).toBe(false);
});

test("Speech workspace replaces a marked sentence and restores the entire old paragraph with Undo",async({page},info)=>{
  const panel=await openSpeech(page,true,false,true);
  const line=panel.getByLabel("Paragraph 1",{exact:true});
  const original="First line. Second sentence. Leave this alone.";
  await line.fill(original);
  await panel.getByRole("button",{name:"Generate speech",exact:true}).click();
  await panel.getByRole("button",{name:"Replace a sentence"}).click();
  const modal=page.getByRole("dialog",{name:"Replace a sentence"});
  await modal.getByLabel("Sentence",{exact:true}).selectOption("1");
  const render=modal.getByRole("button",{name:"Generate sentence"});
  await expect(render).toBeDisabled();
  await modal.getByLabel("Sentence start").fill("0.4");
  await modal.getByLabel("Sentence end").fill("1.6");
  await modal.getByRole("button",{name:"Selected interval"}).click();
  await modal.getByRole("button",{name:"Play preview"}).click();
  await modal.getByLabel("Replacement sentence").fill("Better sentence.");
  await modal.getByRole("checkbox").check();
  await render.click();
  await expect(modal.getByRole("button",{name:"New paragraph",exact:true})).toBeVisible();
  await page.screenshot({path:info.outputPath("sentence.png")});
  await modal.getByRole("button",{name:"Use new paragraph"}).click();
  await expect(line).toHaveValue("First line. Better sentence. Leave this alone.");
  await expect(panel.locator(".take")).toHaveCount(2);
  await panel.getByRole("button",{name:"Undo",exact:true}).click();
  await expect(line).toHaveValue(original);
  const calls=await page.evaluate(()=>window.__indicCalls);
  expect(calls.filter(c=>c.action==="speechSynthesize").map(c=>c.options.text)).toEqual([original,"Better sentence."]);
  expect(calls.find(c=>c.action==="speechRepair")?.options).toMatchObject({firstSample:9600,lastSample:38400});
});

test("Speech workspace previews during batch generation, skips locked paragraphs and reuses unchanged takes",async({page})=>{
  const panel=await openSpeech(page,true,false,true);
  const line=panel.getByLabel("Paragraph 1",{exact:true});
  await line.fill("Intro.\n\nLocked.\n\nEnd.");
  await line.blur();
  await panel.getByRole("button",{name:"Lock paragraph 2",exact:true}).click();
  const menu=panel.getByLabel("Generate script",{exact:true});
  await menu.selectOption("listen");
  await expect(panel.getByText("Generated 2 readings.")).toBeVisible();
  await expect(panel.getByRole("button",{name:"Stop preview"})).toBeVisible();
  await panel.getByRole("button",{name:"Stop script"}).click();
  await menu.selectOption("changed");
  await expect(panel.getByText("No paragraphs needed a new take.")).toBeVisible();
  const calls=await page.evaluate(()=>window.__indicCalls);
  expect(calls.filter(c=>c.action==="speechSynthesize").map(c=>c.options.text)).toEqual(["Intro.","End."]);
  expect(calls.filter(c=>c.action==="preview")).toHaveLength(1);
  await line.fill("Edited.");
  await line.blur();
  await expect(panel.locator(".take")).toHaveCount(1);
  await menu.selectOption("changed");
  await expect(panel.getByText("Generated 1 reading.")).toBeVisible();
  await expect(panel.locator(".take")).toHaveCount(2);
});

test("Speech workspace shows estimated timing and measured overrun against overlapping neighbors",async({page},info)=>{
  const panel=await openSpeech(page,true,false,true);
  await page.evaluate(()=>{
    const store=window.__dubbingEditorStore,doc=store.getState().productionDocument,first=doc.cues[0];
    const line={...first,id:"second",start:1.8,end:6,text:"We will record this part later.",
      dialogue:{...first.dialogue!,takes:[]}};
    store.setState({productionDocument:{...doc,cues:[{...first,end:2.1},line]}});
  });
  await panel.getByRole("button",{name:"Dub to picture"}).click();
  await expect(panel.getByText("0.40 s over")).toBeVisible();
  await expect(panel.getByRole("button",{name:"Approve & next"})).toBeDisabled();
  await page.screenshot({path:info.outputPath("overlap.png")});
  await panel.getByRole("button",{name:"Extend to take"}).click();
  await expect(panel.getByText("0.00 s spare")).toBeVisible();
  await panel.locator(".scene-lane button").last().click();
  await expect(panel.getByText(/^Est\./)).toBeVisible();
  await expect(panel.locator(".lane-row .estimate")).toBeVisible();
});

test("Speech workspace keeps script, language and primary actions reachable at compact widths",async({page},info)=>{
  const panel=await openSpeech(page,true,false,true);
  await panel.getByLabel("Output language").selectOption("bn");
  const line=panel.getByLabel("Paragraph 1",{exact:true});
  await line.fill(script);
  await line.blur();
  for(const [width,height] of [[1366,768],[1024,640],[800,640],[480,640]]){
    await page.setViewportSize({width,height});
    const action=panel.getByRole("button",{name:"Generate speech",exact:true});
    await expect(action).toBeInViewport({ratio:.98});
    await expect(line).toBeInViewport({ratio:.95});
    await page.screenshot({path:info.outputPath("compact-"+width+".png")});
    if(width<=800){
      const bounds=await panel.evaluate(e=>({bottom:e.querySelector("header")!.getBoundingClientRect().bottom,
        action:e.querySelector(".topactions")!.getBoundingClientRect().bottom}));
      expect(bounds.action).toBeLessThanOrEqual(bounds.bottom+1);
      await panel.locator(".main .drawer-toggle").click();
      await expect(panel.getByLabel("Output language")).toBeInViewport({ratio:.98});
      await page.keyboard.press("Escape");
      await expect(line).toBeVisible();
    }
    const overflow=await panel.locator(".app").evaluate(e=>e.scrollWidth-e.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);
  }
});

test("Speech workspace private library auditions stop and renaming keeps the same reference",async({page})=>{
  const panel=await openSpeech(page,true,false,true);
  await panel.getByLabel("Output language").selectOption("bn");
  await panel.getByRole("button",{name:"Voice library"}).click();
  const library=page.getByRole("dialog",{name:"Voice library"});
  await library.getByRole("button",{name:"Listen to Reviewed reference"}).click();
  await library.getByRole("button",{name:"Stop Reviewed reference"}).click();
  await library.getByRole("button",{name:"Edit Reviewed reference"}).click();
  await library.getByLabel("Voice name",{exact:true}).fill("Studio narrator");
  await library.getByRole("button",{name:"Rename",exact:true}).click();
  await library.getByRole("button",{name:/^Studio narrator/}).click();
  await expect(panel.getByText("Studio narrator",{exact:true})).toBeVisible();
  const calls=await page.evaluate(()=>window.__indicCalls);
  const listen=calls.find(c=>c.action==="voiceMicAudition");
  expect(listen?.options).toMatchObject({referenceId:reviewedId,referenceHash:"c".repeat(64)});
  expect(calls.some(c=>c.action==="voiceMicDiscard"&&c.options.session===listen?.options.session)).toBe(true);
  expect(calls.filter(c=>c.action==="speechSynthesize"||c.action==="voiceMicStart")).toHaveLength(0);
});

test("Speech workspace requires confirmation before deleting exactly the reviewed voice",async({page})=>{
  const panel=await openSpeech(page,true,false,true);
  await panel.getByLabel("Output language").selectOption("bn");
  await panel.getByRole("button",{name:"Voice library"}).click();
  const library=page.getByRole("dialog",{name:"Voice library"});
  const remove=library.getByRole("button",{name:"Delete Reviewed reference"});
  const deletions=()=>page.evaluate(()=>window.__indicCalls.filter(c=>c.action==="speechCloneDelete"));
  await remove.click();
  await expect(library.getByRole("alert")).toContainText("Reviewed reference (aaaaaaaa)");
  await library.getByRole("button",{name:"Keep voice"}).click();
  expect(await deletions()).toEqual([]);
  await remove.click();
  await library.getByRole("button",{name:"Delete permanently"}).click();
  await expect(remove).toHaveCount(0);
  await expect(library.getByRole("button",{name:"Delete Reference without words"})).toBeVisible();
  expect(await deletions()).toEqual([{action:"speechCloneDelete",options:{
    referenceId:reviewedId,referenceHash:"c".repeat(64),previousLabel:"Reviewed reference",transcriptRevision:1,confirmed:true,
  }}]);
});

test("Speech workspace hides deletion when opening a locked voice vault",async({page})=>{
  const panel=await openSpeech(page,true,false,true);
  await page.evaluate(()=>{
    const bridge=window.__dubbingEditorBridge;
    const previous=bridge.productionLibrary.bind(bridge);
    bridge.productionLibrary=async(action,options)=>action==="speechCloneList"
      ? {success:false,error:"Unlock the desktop keyring."} : previous(action,options);
    window.__dubbingEditorStore.setState({productionPanel:null});
  });
  await expect(panel).toHaveCount(0);
  await page.getByText("Insert",{exact:true}).first().click();
  await page.getByText("Text to Speech…",{exact:true}).click();
  await panel.getByRole("button",{name:"Voice library"}).click();
  const library=page.getByRole("dialog",{name:"Voice library"});
  await expect(library.getByText(/Unlock the desktop keyring/)).toBeVisible();
  await expect(library.getByRole("button",{name:/Delete/})).toHaveCount(0);
});

test("Speech workspace flags a take, recalls it, and guards unsaved reference dismissal",async({page})=>{
  const panel=await openSpeech(page,true,false,true);
  await panel.getByLabel("Paragraph 1",{exact:true}).fill("A sentence for review.");
  await panel.getByRole("button",{name:"Generate speech",exact:true}).click();
  await panel.getByRole("button",{name:"Flag for review"}).click();
  await panel.getByRole("button",{name:"New take",exact:true}).click();
  await panel.getByRole("button",{name:"Go to flagged take"}).click();
  await expect(panel.getByRole("button",{name:/Clear review/})).toBeVisible();
  await panel.getByRole("button",{name:"Add my voice",exact:true}).first().click();
  const add=page.getByRole("dialog",{name:"Add my voice"});
  await add.getByRole("button",{name:"Start microphone recording"}).click();
  await add.getByRole("button",{name:"Stop recording"}).click();
  await page.keyboard.press("Escape");
  await expect(add.getByRole("button",{name:"Keep editing"})).toBeVisible();
  await add.getByRole("button",{name:"Discard",exact:true}).click();
  await expect(add).toBeHidden();
  await expect(panel).toBeVisible();
});

test("Speech workspace cancels a queue without publishing stale readings when the chosen voice changes",async({page})=>{
  const panel=await openSpeech(page,true,false,true);
  const input=panel.getByLabel("Paragraph 1",{exact:true});
  await input.fill("One.\n\nTwo.");
  await input.blur();
  const reading = await holdSpeechResult(page);
  await panel.getByLabel("Generate script").selectOption("listen");
  await reading.waitForResult();
  await panel.getByLabel("Output language").selectOption("hi");
  await reading.release();
  await expect(panel.getByText(/Voice changed/)).toBeVisible();
  expect(await page.evaluate(()=>window.__dubbingEditorStore.getState().productionDocument.narration?.some(p=>p.requestId))).toBe(false);
  expect(await page.evaluate(()=>window.__indicCalls.filter(c=>c.action==="speechSynthesize").length)).toBe(1);
});

test("Getting Started and Help Reference open the right speech task without adding tracks", async ({ page }) => {
  await loadDubbingScene(page, false);
  const trackIds = () => page.evaluate(() => window.__dubbingEditorStore.getState().tracks.map(t => t.id));
  const original = await trackIds();
  await page.evaluate(() => window.__dubbingEditorStore.getState().toggleGettingStarted());
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await button("Turn text into a voiceover").click();
  await expect(button("Narrate")).toHaveAttribute("aria-pressed", "true");
  await button("Close Speech & Voices").click();
  for (const [query, mode] of [["tts", "Narrate"], ["subtitles", "Dub to picture"]]) {
    await page.evaluate(() => window.__dubbingEditorStore.getState().toggleContextualHelp());
    await page.getByLabel("Search help topics").fill(query);
    await button("Open " + mode).click();
    await expect(button(mode)).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByLabel("Search help topics")).toBeHidden();
    await button("Close Speech & Voices").click();
  }
  expect(await trackIds()).toEqual(original);
});

test("Dub review blocks stale generated words during inspection and after missing local history", async ({ page }) => {
  const panel = await openSpeech(page, true, false, true);
  await page.evaluate(() => {
    const store = window.__dubbingEditorStore;
    const doc = store.getState().productionDocument;
    const cue = doc.cues[0];
    const generated = { ...doc.voices[1], speech: {
      version: 1 as const, provider: "windows-local" as const, requestId: "33333333-3333-4333-8333-333333333333",
      voiceId: "stock-fixture", voiceName: "Installed speaker", language: "en-US", text: cue.text, rate: 1,
      createdAt: 1, duration: 2, sampleRate: 24000, sha256: "e".repeat(64),
      cue: { ...cue, kind: "speech" as const, assignment: { characterId: "mira", language: "en" } },
    } };
    store.setState({ productionDocument: {
      ...doc, cues: [{ ...cue, text: "Meet me at the airport." }], voices: [doc.voices[0], generated],
    } });
    const bridge = window.__dubbingEditorBridge;
    const library = bridge.productionLibrary.bind(bridge);
    bridge.productionLibrary = async (action, options) => {
      if (action !== "speechGet") return library(action, options);
      window.__indicCalls.push({ action, options: {} });
      await new Promise<void>(resolve =>
        window.addEventListener("release-dub-inspection", () => resolve(), { once: true }));
      return { success: false, error: "Local job history is missing." };
    };
  });
  await panel.getByRole("button", { name: "Dub to picture" }).click();
  await expect.poll(() => page.evaluate(() => window.__indicCalls.some(c => c.action === "speechGet"))).toBe(true);
  const approve = panel.getByRole("button", { name: "Approve & next" });
  await expect(approve).toHaveCount(0);
  await expect(panel.getByText(/This take no longer matches/)).toHaveCount(1);
  await page.evaluate(() => window.dispatchEvent(new Event("release-dub-inspection")));
  await expect(panel.getByText(/Local job history is missing/)).toBeVisible();
  await expect(approve).toHaveCount(0);
  await panel.locator(".take").first().click();
  await expect(approve).toBeEnabled();
  await approve.click();
  await expect(panel.locator(".take").first()).toContainText("Approved");
});

test("Dub lane and Approve & next stay in Hindi with an alternate and a coincident English source", async ({ page }) => {
  const panel = await openSpeech(page, true, false, true);
  await page.evaluate(() => {
    const store = window.__dubbingEditorStore;
    const doc = store.getState().productionDocument;
    const [source] = doc.cues;
    const revision = { id: source.id, start: source.start, end: source.end, text: source.text, language: "en", characterId: "mira" };
    const hindi = {
      ...source, id: "hindi", text: "स्टेशन पर मिलना।", translation: { source: revision, selected: true },
      dialogue: { ...source.dialogue!, language: "hi", takes: [{ ...source.dialogue!.takes[0], id: "hindi-take" }] },
    };
    const alt = { ...hindi, id: "alt", text: "मुझे स्टेशन पर मिलो।", translation: { source: revision, selected: false },
      dialogue: { ...hindi.dialogue, takes: [{ ...hindi.dialogue.takes[0], id: "alt-take" }] } };
    const next = { ...source, id: "next", text: "आओ।", start: 5.2, end: 7,
      dialogue: { ...source.dialogue!, language: "hi", takes: [] } };
    store.setState({ productionCueId: hindi.id, productionDocument: { ...doc, cues: [source, hindi, alt, next] } });
  });
  await panel.getByRole("button", { name: "Dub to picture" }).click();
  const lane = panel.locator(".scene-lane button");
  await expect(lane).toHaveCount(2);
  await expect(lane.first()).toHaveAttribute("title", /स्टेशन पर मिलना/);
  await expect(lane.last()).toHaveAttribute("title", /आओ/);
  await expect(panel.locator(".scene-lane")).not.toContainText("↔");
  await panel.locator("#speech-cue-alt").getByText("Alternative", { exact: true }).click();
  await expect(lane.first()).toHaveAttribute("title", /मुझे स्टेशन पर मिलो/);
  await expect(lane).toHaveCount(2);
  await panel.getByRole("button", { name: "Approve & next" }).click();
  await expect(panel.locator("#speech-cue-next")).toHaveClass(/selected/);
  expect(await page.evaluate(() => window.__dubbingEditorStore.getState().productionDocument.cues
    .filter(c => c.translation?.selected).map(c => c.id))).toEqual(["hindi"]);
});

test("Dub take history separates approval from placement through replacement and Undo", async ({ page }) => {
  const panel = await openSpeech(page, true, false, true);
  await page.evaluate(() => {
    const store = window.__dubbingEditorStore;
    const doc = store.getState().productionDocument;
    const line = doc.cues[0];
    const second = { ...line, id: "next", voiceId: "v1", start: 6, end: 9, text: "See you there.",
      dialogue: { ...line.dialogue!, status: "approved" as const, takes: [{ ...line.dialogue!.takes[0], id: "later" }],
        accepted: { takeId: "later", text: "See you there.", start: 6, end: 9, characterId: "mira", language: "en" } } };
    store.setState({ productionDocument: { ...doc, cues: [line, second] } });
  });
  const button = (name: string) => panel.getByRole("button", { name, exact: true });
  const takes = panel.locator(".take");
  const placements = () => page.evaluate(() => window.__dubbingEditorStore.getState().tracks
    .flatMap(track => track.clips.filter(clip => clip.dialoguePlacement).map(clip => clip.id)));
  await button("Dub to picture").click();
  await takes.first().click();
  await button("Approve & next").click();
  await expect(takes.first()).toContainText("2.00 s · Approved");
  await expect(button("Insert scene")).toBeEnabled();
  await button("Insert on timeline").click();
  await expect(takes.first()).toContainText("Approved · On timeline");
  await expect(button("Insert scene")).toBeDisabled();
  await expect(button("Insert scene")).toHaveAttribute("title", /already on the timeline/);
  const original = await placements();
  expect(original).toHaveLength(1);
  await button("Select placement").click();
  await expect(panel.getByText("Selected the existing timeline clip.")).toBeVisible();
  expect(await placements()).toEqual(original);
  await button("Reopen line").click();
  await takes.last().click();
  await button("Approve & next").click();
  await expect(takes.last()).toContainText("1.50 s · Approved");
  await expect(takes.last()).not.toContainText("On timeline");
  await expect(takes.first()).toContainText("On timeline");
  await expect(takes.first()).not.toContainText("Approved");
  await button("Replace on timeline").click();
  await button("Confirm replacement").click();
  await expect(takes.last()).toContainText("Approved · On timeline");
  expect(await placements()).toEqual(original);
  await button("Undo").click();
  await expect(takes.first()).toContainText("On timeline");
  await expect(takes.last()).toContainText("Approved");
  await expect(takes.last()).not.toContainText("On timeline");
});

test("Dub saves an unassigned line voice, clears it with Undo and rechecks permission before generation", async ({ page }) => {
  const panel = await openSpeech(page, true, false, true);
  await page.evaluate(() => {
    const store = window.__dubbingEditorStore;
    const doc = store.getState().productionDocument;
    const line = doc.cues[0];
    const dialogue = { ...line.dialogue!, language: "hi", characterId: "", notes: "Hold the last word." };
    store.setState({ productionDocument: { ...doc, characters: [], cues: [{ ...line, dialogue, text: "नमस्ते।" }] } });
  });
  const button = (name: string) => panel.getByRole("button", { name, exact: true });
  const current = () => page.evaluate(() => window.__dubbingEditorStore.getState().productionDocument.cues[0]);
  const original = await current();
  await button("Dub to picture").click();
  await expect(button("This line")).toBeEnabled();
  await expect(button("This line")).toHaveAccessibleDescription(/another recording of the same actor/);
  await expect(button("Use for character")).toHaveCount(0);
  await page.evaluate(() => {
    const store = window.__dubbingEditorStore;
    const line = store.getState().productionDocument.cues[0];
    store.setState({ cueDrafts: new Map([[line.id, { base: line, value: { ...line, text: "Pending edit" } }]]) });
  });
  await expect(button("This line")).toBeDisabled();
  await expect(button("New take")).toBeDisabled();
  await expect(panel.getByText(/Save the pending changes in Dialogue/)).toBeVisible();
  await page.evaluate(() => window.__dubbingEditorStore.setState({ cueDrafts: new Map() }));
  await button("This line").click();
  await expect(panel.locator(".voicepick")).toContainText("Line override");
  expect(await current()).toMatchObject({
    ...original, voiceOverride: { provider: "indicf5-local", voiceId: reviewedId, language: "hi" },
  });
  await button("Clear line override").click();
  await expect(button("This line")).toBeEnabled();
  expect(await current()).toEqual(original);
  await button("Undo").click();
  await expect(panel.locator(".voicepick")).toContainText("Line override");
  await page.evaluate(() => {
    const bridge = window.__dubbingEditorBridge;
    const previous = bridge.productionLibrary.bind(bridge);
    bridge.productionLibrary = async (action, options) => {
      const reply = await previous(action, options);
      if (action !== "speechCloneList") return reply;
      const catalog = reply as { success: boolean; references: CloneReference[] };
      return { ...catalog, references: catalog.references.map(r => ({ ...r, scope: "Permission changed" })) };
    };
  });
  await button("New take").click();
  await expect(panel.getByText(/protected reference is missing, changed/)).toBeVisible();
  expect(await page.evaluate(() => window.__indicCalls.some(call => call.action === "speechSynthesize"))).toBe(false);
  expect((await current()).dialogue).toEqual(original.dialogue);
});

test("Dub keeps character casting and line delivery independent across temporary choices, reset and approval", async ({ page }, info) => {
  const panel = await openSpeech(page, true, false, true);
  await page.evaluate(() => {
    const store = window.__dubbingEditorStore;
    const doc = store.getState().productionDocument;
    const line = doc.cues[0];
    const dialogue = { ...line.dialogue!, language: "bn" };
    const later = {
      ...line, id: "later", text: "চলো।", start: 6, end: 9,
      dialogue: { ...dialogue, takes: [] },
    };
    store.setState({ productionDocument: { ...doc, cues: [{ ...line, dialogue, text: "নমস্কার।" }, later] } });
  });
  const button = (name: string) => panel.getByRole("button", { name, exact: true });
  const doc = () => page.evaluate(() => window.__dubbingEditorStore.getState().productionDocument);
  const voice = panel.locator(".voicepick");
  await button("Dub to picture").click();
  await expect(button("Use for character")).toBeEnabled();
  await panel.getByLabel("Speech model").selectOption("indicf5-local");
  await button("Use for character").click();
  await expect(voice).toContainText("Character voice");
  const saved = await doc();
  expect(saved.characters?.[0].voicesByLanguage?.bn?.voiceId).toBe(reviewedId);
  await panel.getByLabel("Speech model").selectOption("banglabox-local");
  await expect(voice).toContainText("Unsaved choice");
  await button("Use saved voice").click();
  await expect(panel.getByLabel("Speech model")).toHaveValue("indicf5-local");
  await panel.getByLabel("Speech model").selectOption("banglabox-local");
  await voice.click();
  await page.getByRole("dialog", { name: "Voice library" }).getByRole("button", { name: /^Reference without words/ }).click();
  await button("This line").click();
  await expect(voice).toContainText("Line override");
  await expect(voice).toContainText("Reference without words");
  const changed = await doc();
  expect(changed.characters).toEqual(saved.characters);
  expect(changed.cues[1]).toEqual(saved.cues[1]);
  expect(changed.cues[0]).toMatchObject({
    ...saved.cues[0], voiceOverride: { provider: "banglabox-local", voiceId: unreviewedId },
  });
  await button("Clear line override").scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath("dub-line-override.png") });
  await button("Clear line override").click();
  await expect(voice).toContainText("Character voice");
  expect((await doc()).characters).toEqual(saved.characters);
  await button("Undo").click();
  await expect(voice).toContainText("Line override");
  await button("Approve & next").click();
  await expect(panel.locator("#speech-cue-later")).toHaveClass(/selected/);
  await expect(voice).toContainText("Character voice");
  await panel.locator("#speech-cue-source .who").click();
  await expect(button("Clear line override")).toBeDisabled();
  await expect(panel.getByLabel("Speech model")).toBeDisabled();
  await expect(panel.locator(".take").last()).toContainText("Approved");
  expect((await doc()).cues[0].voiceOverride).toEqual(changed.cues[0].voiceOverride);
  expect(await page.evaluate(() => window.__indicCalls.some(call => call.action === "speechSynthesize"))).toBe(false);
});

test("Direct line saves direction separately, supports Undo and keeps acting notes out of stock speech", async ({ page }, info) => {
  const panel = await openSpeech(page, true, false, true);
  const notes = "Private approval notes. Check with editor.";
  await page.evaluate((notes) => {
    const store = window.__dubbingEditorStore;
    const doc = store.getState().productionDocument;
    const line = doc.cues[0];
    store.setState({ productionDocument: { ...doc, cues: [{ ...line, dialogue: { ...line.dialogue!, notes } }] } });
  }, notes);
  const current = () => page.evaluate(() => window.__dubbingEditorStore.getState().productionDocument.cues[0]);
  const line = await current();
  const button = (name: string) => panel.getByRole("button", { name, exact: true });
  await button("Dub to picture").click();
  await button("Direct line").click();
  const modal = page.getByRole("dialog", { name: "Line performance" });
  const direction = modal.getByLabel(/Acting direction/);
  await expect(modal.getByText(line.text, { exact: true })).toBeVisible();
  await expect(modal.getByRole("button", { name: "Keep current voice" })).toHaveAttribute("aria-pressed", "true");
  await expect(direction).toHaveValue("");
  await expect(direction).toHaveAttribute("maxlength", "450");
  await expect(modal.getByRole("button", { name: "Save direction" })).toBeDisabled();
  await modal.getByRole("button", { name: "Relieved", exact: true }).click();
  await expect(direction).toHaveValue(/danger has passed/);
  const instruction = "Stay quiet and pause before the final word.";
  await direction.fill("  " + instruction + "  ");
  await page.screenshot({ path: info.outputPath("dub-direct-line.png") });
  await modal.getByRole("button", { name: "Save direction" }).click();
  await expect(modal).toBeHidden();
  await expect(panel.getByText(instruction, { exact: true })).toBeVisible();
  expect(await current()).toEqual({ ...line, dialogue: { ...line.dialogue, direction: instruction } });
  await button("Undo").click();
  await expect.poll(current).toEqual(line);
  await button("Redo").click();
  await expect.poll(async () => (await current()).dialogue?.direction).toBe(instruction);
  await button("Direct line").click();
  await expect(direction).toHaveValue(instruction);
  await modal.getByRole("button", { name: "Angry", exact: true }).click();
  await page.keyboard.press("Escape");
  await modal.getByRole("button", { name: "Keep editing" }).click();
  await expect(direction).toHaveValue(/betrayed/);
  await page.keyboard.press("Escape");
  await modal.getByRole("button", { name: "Discard direction" }).click();
  await expect(modal).toBeHidden();
  expect((await current()).dialogue?.direction).toEqual(instruction);
  await button("New take").click();
  await expect(panel.locator(".take")).toHaveCount(3);
  const calls = await page.evaluate(() => window.__indicCalls.filter(c => c.action === "speechSynthesize" || c.action === "speechVoiceDesign"));
  expect(calls).toHaveLength(1);
  expect(calls[0]).toMatchObject({ action: "speechSynthesize", options: { text: line.text, voiceId: "stock-fixture" } });
  expect(calls[0].options.cue).toEqual({
    id: line.id, kind: line.kind, text: line.text, start: line.start, end: line.end, voiceId: line.voiceId,
    dialogue: { characterId: line.dialogue!.characterId, language: line.dialogue!.language },
  });
  expect(JSON.stringify(calls)).not.toContain(instruction);
  expect(JSON.stringify(calls)).not.toContain(notes);
  expect((await current()).dialogue).toMatchObject({ direction: instruction, notes });
});

test("Direct line rejects pending and stale cues and keeps Hindi direction out of cloned speech", async ({ page }) => {
  const panel = await openSpeech(page, true, false, true);
  await page.evaluate(() => {
    const store = window.__dubbingEditorStore;
    const doc = store.getState().productionDocument;
    const line = { ...doc.cues[0], text: "नमस्ते।", dialogue: { ...doc.cues[0].dialogue!, language: "hi", notes: "Private note" } };
    store.setState({
      productionDocument: { ...doc, cues: [line] },
      cueDrafts: new Map([[line.id, { base: line, value: { ...line, text: "Pending words." } }]]),
    });
  });
  const direct = panel.getByRole("button", { name: "Direct line", exact: true });
  const modal = page.getByRole("dialog", { name: "Line performance" });
  const save = modal.getByRole("button", { name: "Save direction" });
  await panel.getByRole("button", { name: "Dub to picture" }).click();
  await expect(direct).toBeDisabled();
  await page.evaluate(() => window.__dubbingEditorStore.setState({ cueDrafts: new Map() }));
  await direct.click();
  await expect(modal.getByRole("button", { name: "Design a new voice" })).toHaveCount(0);
  await expect(modal.getByText(/Written voice design is unavailable/)).toBeVisible();
  await modal.getByRole("button", { name: "Urgent", exact: true }).click();
  await expect(save).toBeEnabled();
  await page.evaluate(() => {
    const store = window.__dubbingEditorStore;
    const doc = store.getState().productionDocument;
    store.setState({ productionDocument: { ...doc, cues: [{ ...doc.cues[0], text: "नमस्ते, मीरा।" }] } });
  });
  await expect(modal.getByRole("alert")).toContainText("This line changed");
  await expect(save).toBeDisabled();
  await page.keyboard.press("Escape");
  await modal.getByRole("button", { name: "Discard direction" }).click();
  await direct.click();
  const instruction = "धीरे बोलें।";
  await expect(modal.getByLabel(/Acting direction/)).toHaveValue("");
  await modal.getByLabel(/Acting direction/).fill(instruction);
  await save.click();
  await expect(modal).toBeHidden();
  await panel.getByRole("button", { name: "This line", exact: true }).click();
  await expect(panel.locator(".voicepick")).toContainText("Line override");
  await panel.getByRole("button", { name: "New take" }).click();
  await expect(panel.locator(".take")).toHaveCount(3);
  const calls = await page.evaluate(() => window.__indicCalls.filter(c => c.action === "speechSynthesize" || c.action === "speechVoiceDesign"));
  expect(calls).toHaveLength(1);
  expect(calls[0]).toMatchObject({ action: "speechSynthesize", options: {
    text: "नमस्ते, मीरा।", provider: "indicf5-local", language: "Hindi", referenceId: reviewedId,
  } });
  expect(JSON.stringify(calls)).not.toContain(instruction);
  expect(JSON.stringify(calls)).not.toContain("Private note");
});

test("Direct line opens the Qwen prerequisite in AI Tools Setup without changing the cue or carrying over consent", async ({page}) => {
  const panel = await openSpeech(page, false, false, true);
  await page.evaluate(() => {
    const bridge = window.__dubbingEditorBridge;
    const previous = bridge.productionLibrary.bind(bridge);
    bridge.productionLibrary = async (action, options) => action === "speechDesignStatus" ? {
      success:true, available:true, ready:false, runtimeReady:false, downloadBytes:4520159099, presentBytes:0,
    } : previous(action, options);
  });
  const before = await page.evaluate(() => window.__dubbingEditorStore.getState().productionDocument);
  await panel.getByRole("button", {name:"Dub to picture", exact:true}).click();
  await panel.getByRole("button", {name:"Direct line", exact:true}).click();
  const performance = page.getByRole("dialog", {name:"Line performance", exact:true});
  await performance.getByRole("button", {name:"Afraid", exact:true}).click();
  const direction = await performance.getByLabel(/Acting direction/).inputValue();
  await performance.getByRole("button", {name:"Design a new voice", exact:true}).click();
  await performance.getByLabel("Original voice description").fill("Young adult voice");
  await performance.getByRole("button", {name:"Set up VoiceDesign", exact:true}).click();
  const setup = page.getByRole("dialog", {name:"AI Tools Setup", exact:true});
  const models = setup.getByRole("complementary", {name:"AI models"});
  const qwen = models.getByRole("button", {name:/^Qwen3-TTS · /});
  const bangla = models.getByRole("button", {name:/^BanglaBox · /});
  await setup.getByRole("button", {name:"Set up Qwen3-TTS", exact:true}).click();
  await expect(qwen).toHaveAttribute("aria-pressed", "true");
  const consent = setup.getByRole("checkbox", {name:/^Download the pinned model/});
  await consent.check();
  await bangla.click();
  await expect(bangla).toHaveAttribute("aria-pressed", "true");
  await expect(setup.getByText("BanglaBox · Needs setup", {exact:true})).toBeVisible();
  await expect(consent).not.toBeChecked();
  await qwen.click();
  await expect(qwen).toHaveAttribute("aria-pressed", "true");
  await expect(setup.getByText("Qwen3-TTS · Needs setup", {exact:true})).toBeVisible();
  await expect(consent).not.toBeChecked();
  await setup.getByRole("button", {name:"Close", exact:true}).click();
  await expect(performance.getByLabel("Original voice description")).toHaveValue("Young adult voice");
  await expect(performance.getByLabel(/Acting direction/)).toHaveValue(direction);
  expect(await page.evaluate(() => window.__dubbingEditorStore.getState().productionDocument)).toEqual(before);
  expect(await page.evaluate(() => window.__indicCalls.filter(c => c.action.endsWith("Setup")))).toHaveLength(0);
});

test("Direct line requires playing and reviewing VoiceDesign before adding one take without changing approval", async ({ page }, info) => {
  const panel = await openSpeech(page, true, false, true);
  await page.evaluate(() => {
    const bridge = window.__dubbingEditorBridge;
    const previousLibrary = bridge.productionLibrary.bind(bridge);
    const previousJob = bridge.sessionInterchange.bind(bridge);
    const digest = async (value: string) => {
      const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
      return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, "0")).join("");
    };
    let requestId = "";
    let sample: Record<string, unknown> | undefined;
    let running = true;
    window.addEventListener("complete-design-preview", () => { running = false; }, { once: true });
    bridge.productionLibrary = async (action, options) => {
      if (action === "speechDesignStatus") return {
        success: true, available: true, ready: true, runtimeReady: true, downloadBytes: 4520159099, presentBytes: 4520159099,
      };
      if (action === "speechDesignRetainCue") {
        window.__indicCalls.push({ action, options: options as Record<string, unknown> });
        return { success: true, sample, filePath: "C:/project/retained-direction.wav" };
      }
      return previousLibrary(action, options);
    };
    bridge.sessionInterchange = async (action, options) => {
      const request = options as Record<string, unknown>;
      if (action === "start" && request.mode === "speechVoiceDesign") {
        window.__indicCalls.push({ action: "speechVoiceDesign", options: request });
        requestId = String(request.requestId);
        sample = {
          version: 1, id: "a".repeat(32), label: String(request.label), descriptionHash: await digest(String(request.description)),
          scriptHash: await digest(String(request.text)), sha256: "d".repeat(64), duration: 2, sampleRate: 24000,
          modelRevision: "5ecdb67327fd37bb2e042aab12ff7391903235d3", policy: "qwen-design-seed42-max250-v1",
          language: "en", createdAt: 1, seed: 42, endOfSpeech: true, filePath: "C:/private/preview-direction.wav",
        };
        return { requestId, started: true };
      }
      if (action === "status" && request.requestId === requestId) {
        return running ? { requestId, state: "running" } : { requestId, state: "done", result: { success: true, sample } };
      }
      return previousJob(action, options);
    };
  });
  const button = (name: string) => panel.getByRole("button", { name, exact: true });
  const doc = () => page.evaluate(() => window.__dubbingEditorStore.getState().productionDocument);
  await button("Dub to picture").click();
  await button("Approve & next").click();
  await expect(button("Reopen line")).toBeVisible();
  const before = await doc();
  const original = before.cues[0];
  await button("Direct line").click();
  const modal = page.getByRole("dialog", { name: "Line performance" });
  const action = (name: string) => modal.getByRole("button", { name, exact: true });
  const keep = action("Keep as take");
  const reviewed = modal.getByRole("checkbox", { name: "I reviewed this preview" });
  await action("Afraid").click();
  const instruction = await modal.getByLabel(/Acting direction/).inputValue();
  await action("Design a new voice").click();
  await modal.getByLabel("Original voice description").fill("A soft adult voice.");
  await action("Generate preview").click();
  await expect(modal.getByText(/Generating preview/)).toBeVisible();
  await expect(action("Generate preview")).toBeDisabled();
  await expect(action("Save direction")).toBeDisabled();
  await expect(modal.getByLabel(/Acting direction/)).toBeDisabled();
  await page.evaluate(() => window.dispatchEvent(new Event("complete-design-preview")));
  await expect(keep).toBeDisabled();
  await expect(reviewed).toBeDisabled();
  await expect(modal.getByLabel(/Acting direction/)).not.toBeEditable();
  await expect(action("Urgent")).toBeDisabled();
  await expect(modal.getByText("2.00 s spare")).toBeVisible();
  expect(await doc()).toEqual(before);
  await action("Play preview").click();
  await expect(reviewed).toBeEnabled();
  await expect(keep).toBeDisabled();
  await action("Stop preview").click();
  await reviewed.check();
  await expect(keep).toBeEnabled();
  await page.screenshot({ path: info.outputPath("dub-directed-preview.png") });
  await keep.click();
  await expect(modal).toBeHidden();
  await expect(panel.locator(".take")).toHaveCount(3);
  await expect(panel.locator(".take").nth(1)).toContainText("Approved");
  await expect(panel.locator(".take").last()).not.toContainText("Approved");
  const after = await doc();
  expect(after.cues[0].dialogue).toMatchObject({ status: "approved", accepted: original.dialogue!.accepted, direction: instruction });
  expect(after.cues[0].voiceId).toBe(original.voiceId);
  expect(after.cues[0].text).toBe(original.text);
  expect(after.voices[after.voices.length - 1].filePath).toBe("C:/project/retained-direction.wav");
  const calls = await page.evaluate(() => window.__indicCalls);
  expect(calls.find(c => c.action === "speechVoiceDesign")?.options).toMatchObject({
    text: original.text, language: "English", description: "A soft adult voice. " + instruction,
  });
  expect(calls.find(c => c.action === "preview")?.options.path).toBe("C:/private/preview-direction.wav");
  expect(calls.filter(c => c.action === "speechDesignRetainCue")).toHaveLength(1);
  expect(calls.some(c => c.action === "speechSynthesize" || c.action === "speechDesignSetup")).toBe(false);
  await button("Undo").click();
  await expect.poll(doc).toEqual(before);
  await button("Redo").click();
  await expect.poll(doc).toEqual(after);
});
