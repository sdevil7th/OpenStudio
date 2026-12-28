import {expect,test,type Locator,type Page} from "@playwright/test";
import {readFile} from "node:fs/promises";
import {primaryModifier} from "./support/platformInput";
import {loadDubbingScene} from "./support/dubbingScene";
import type {SpeechResult, SpeechVoice} from "../src/utils/speechSynthesis";
import type {MediaPreviewState} from "../src/services/mediaPreview";

test("translation, picture draft and timeline replacement at narrow widths",async({page})=>{
  const editor=await loadDubbingScene(page, true);
  const button=(name:string)=>editor.getByRole("button",{name,exact:true});
  for(const width of [480,800]){
    await page.setViewportSize({width,height:900});
    const generate=button("Generate takes for this line");
    await generate.focus();await expect(generate).toBeFocused();
    await page.keyboard.press("Enter");await expect(editor.getByRole("region",{name:"Local speech synthesis"})).toBeVisible();
    await generate.click();
    expect(await editor.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
  }
  await button("Accept First reading").click();
  await editor.getByLabel("Accepted dialogue destination").selectOption("actor");
  await button("Place on timeline").click();
  await button("Select placed take").click();
  const placed=()=>page.evaluate(()=>window.__dubbingEditorStore.getState().tracks[0].clips.map(c=>[c.id,c.dialoguePlacement?.takeId,c.duration]));
  const first=await placed();expect(first).toHaveLength(1);
  await button("Accept Second reading").click();await button("Replace placed take").click();
  expect(await placed()).toEqual([[first[0][0],"b",1.5]]);
  await button("Undo").click();expect(await placed()).toEqual(first);
  await button("Redo").click();expect(await placed()).toEqual([[first[0][0],"b",1.5]]);
  await editor.getByText("Reviewed translation alternative",{exact:true}).click();
  await editor.getByLabel("Reviewed translation text").fill("Nos vemos en la estación.");
  await editor.getByLabel("I reviewed the translation against the saved source cue").check();
  await button("Create translated cue alternative").click();
  await expect(editor.getByLabel("Translation review")).toContainText("Meet me at the station.");
  await expect(editor.getByLabel("Cue character",{exact:true})).toHaveValue("mira");
  await editor.getByLabel("Dialogue text",{exact:true}).fill("Un borrador");
  await button("Speech & Voices").click();await page.getByRole("dialog",{name:"Speech & Voices"}).getByRole("button",{name:"Dialogue & Dubbing",exact:true}).click();
  await expect(editor.getByLabel("Dialogue text",{exact:true})).toHaveValue("Un borrador");
  await page.evaluate(() => {
    const store = window.__dubbingEditorStore;
    const actor = store.getState().tracks[0];
    const picture = {
      ...actor.clips[0], id: "source-picture", name: "Station production microphone recording ".repeat(4),
      filePath: "C:/prepared.wav", startTime: 0, duration: 10, offset: 0, dialoguePlacement: undefined,
      linkedVideo: {
        version: 1 as const, filePath: "C:/station.mkv", sourceBytes: 1234, sourceModified: 12,
        width: 160, height: 90, frameRate: { numerator: 5, denominator: 1 }, timeBase: { numerator: 1, denominator: 1000 },
        startTimestamp: 0, duration: 10, videoStream: 0, audioStream: 1, audioStartTimestamp: 0,
        hasAudio: true, audioRemoved: false, pictureEnabled: true,
      },
    };
    store.setState({ tracks: [actor, { ...actor, id: "picture-track", linkedVideoOwner: true, clips: [picture] }] });
    // This scene has the English model installed. Check readiness before starting transcription.
    const library = window.__dubbingEditorBridge.productionLibrary.bind(window.__dubbingEditorBridge);
    window.__dubbingEditorBridge.productionLibrary = async (action, options) => {
      if (action === "speechCloneAsrStatus" && (options as { language?: string }).language === "en")
        return { success: true, available: true, runtimeReady: true, ready: true };
      return library(action, options);
    };
    window.__dubbingEditorBridge.sessionInterchange = async (action, options) => {
      const { requestId } = options as { requestId: string };
      if (action === "start") return { requestId, started: true };
      return { requestId, state: "done", result: { success: true, language: "en", sourceBytes: 100, sourceModified: 10,
        rows: [{ start: 1, end: 4, channel: "mix", text: "Meet Mira on the platform before the last train leaves the station." }] } };
    };
  });
  await editor.getByText("Draft cues from picture", { exact: true }).click();
  await button("Transcribe picture range").click();
  for (const width of [480, 800]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(editor.getByLabel("Draft line text", { exact: true })).toBeVisible();
    await expect(editor.getByLabel("Draft speaker", { exact: true })).toHaveValue("");
    await button("Import reviewed cues (1)").focus();
    await expect(button("Import reviewed cues (1)")).toBeFocused();
    const draft = editor.getByRole("region", { name: "Picture dialogue draft" });
    expect(await draft.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    expect(await editor.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  }
  await button("Discard picture draft").click();
  const scene=process.env.OPENSTUDIO_DUBBING_SCENE_PROJECT;
  if(scene){
    const json=(await readFile(scene,"utf8")).replace(/^\uFEFF/,"");
    const recalled=await page.evaluate(async({scene,json})=>{
      const store=window.__dubbingEditorStore;
      window.__dubbingEditorBridge.loadProjectFromFile=async()=>json;
      store.setState({isModified:false,productionPanel:null});
      const ok=await store.getState().loadProject(scene),doc=store.getState().productionDocument;
      return {ok,cues:doc.cues.length,readings:doc.voices.length,takes:doc.cues.reduce((n,c)=>n+(c.dialogue?.takes.length??0),0),error:store.getState().projectRestoreError};
    },{scene,json});
    expect(recalled).toEqual({ok:true,cues:50,readings:150,takes:150,error:""});
  }
});

// Exercise the packaged React controls with deterministic native responses. Only the
// fixture setup writes application state. The journey below uses dispatched keys.
async function installStockSpeechFixture(page: Page, replaceBeforePlacement = false) {
  await page.evaluate(replaceBeforePlacement => {
    const bridge = window.__dubbingEditorBridge;
    const store = window.__dubbingEditorStore;
    const doc = store.getState().productionDocument;
    const source = doc.cues[0];
    store.setState({
      productionDocument: {
        ...doc, voices: [],
        cues: [{ ...source, dialogue: { ...source.dialogue!, takes: [] } }],
      },
    });
    const voices: SpeechVoice[] = [
      { id: "guide", name: "Station guide", language: "en-US", isDefault: true },
      { id: "announcer", name: "Platform announcer", language: "en-US", isDefault: false },
    ];
    const jobs = new Map<string, SpeechResult>();
    const polling = new Set<string>();
    const originalLibrary = bridge.productionLibrary.bind(bridge);
    bridge.productionLibrary = async (action, options) => {
      if (action === "speechVoices") return { success: true, available: true, reason: "", voices };
      if (action === "speechHistory") {
        return { success: true, jobs: [...jobs.values()].map(job => ({ ...job, error: "" })) };
      }
      if (action === "speechGet") {
        return { success: true, job: jobs.get((options as { requestId: string }).requestId) };
      }
      if (action === "speechAlignmentVerify") {
        const { filePath, sourceSha256 } = options as { filePath: string; sourceSha256: string };
        const job = jobForFile(filePath);
        const actual = replaceBeforePlacement ? "0".repeat(64) : job.sha256;
        return sourceSha256 === actual ? { success: true }
          : { success: false, error: "The retained audio changed. Align this take again." };
      }
      return originalLibrary(action, options);
    };
    bridge.sessionInterchange = async (action, options) => {
      const input = options as SpeechResult & { mode: string };
      if (action === "start" && input.mode === "speechSynthesize") {
        const voice = voices.find(v => v.id === input.voiceId)!;
        const needsShorterDelivery = input.rate === 1 && input.text === source.text;
        const duration = voice.id === "guide" ? 3.7 : needsShorterDelivery ? 6 : 3.8;
        jobs.set(input.requestId, {
          version: 1, provider: "windows-local", state: "done", projectId: input.projectId,
          requestId: input.requestId, voiceId: voice.id, voiceName: voice.name, language: voice.language,
          text: input.text, cue: input.cue, rate: input.rate, pitch: input.pitch, script: input.script,
          filePath: "C:/speech/" + input.requestId + ".wav", sha256: input.requestId.replace(/-/g, "").repeat(2),
          duration, sampleRate: 48000, createdAt: Date.now(),
        });
        polling.add(input.requestId);
        return { requestId: input.requestId, started: true };
      }
      if (action === "status" && jobs.has(input.requestId)) {
        if (polling.delete(input.requestId)) return { requestId: input.requestId, state: "running" };
        return { requestId: input.requestId, state: "done", result: { success: true, job: jobs.get(input.requestId) } };
      }
      throw Error("Unexpected speech fixture task " + action);
    };
    const jobForFile = (filePath: string) => {
      const job = [...jobs.values()].find(job => job.filePath === filePath);
      if (!job) throw Error("Unknown speech fixture file " + filePath);
      return job;
    };
    bridge.importMediaFile = async filePath => ({
      filePath, duration: jobForFile(filePath).duration, sampleRate: 48000, numChannels: 1, format: "wav",
    });
    let preview: MediaPreviewState = { state: "stopped", path: "", duration: 0, position: 0, volumeDb: -12, error: "" };
    bridge.previewAudioFile = async path => {
      preview = { ...preview, path, state: "playing", duration: jobForFile(path).duration };
      return preview;
    };
    bridge.getMediaPreviewState = async () => preview;
    bridge.stopPreview = async () => {
      preview = { ...preview, state: "stopped" };
      return preview;
    };
  }, replaceBeforePlacement);
}

test("an approved stock take cannot be placed if the WAV changed", async ({ page }) => {
  const editor = await loadDubbingScene(page, true);
  await installStockSpeechFixture(page, true);
  const button = (name: string | RegExp) => editor.getByRole("button", { name, exact: typeof name === "string" });
  await button("Generate takes for this line").click();
  await button("Generate saved speech cue").click();
  await button("Use speech result on original cue").click();
  await button(/^Accept .*Station guide$/).click();
  await editor.getByLabel("Accepted dialogue destination").selectOption("actor");
  await button("Place on timeline").click();
  await expect(editor.getByRole("alert")).toContainText("The retained audio changed.");
  expect(await page.evaluate(() => window.__dubbingEditorStore.getState().tracks.flatMap(t => t.clips))).toEqual([]);
});

for (const width of [480, 800]) {
  test(`generate, audition, approve and replace using only the keyboard at ${width} px`, async ({ page }, info) => {
    test.setTimeout(60_000);
    await page.setViewportSize({ width, height: 900 });
    const editor = await loadDubbingScene(page, false);
    await installStockSpeechFixture(page);
    const primary = await primaryModifier(page);
    const button = (name: string | RegExp) => editor.getByRole("button", { name, exact: typeof name === "string" });
    const tabs: { target: string; direction: string; presses: number }[] = [];
    async function tabTo(target: Locator, direction: "Tab" | "Shift+Tab" = "Tab") {
      await expect(target).toBeVisible();
      await expect(target).toBeEnabled();
      for (let presses = 0; presses < 140; presses++) {
        if (await target.evaluate(el => el === document.activeElement)) {
          tabs.push({target: target.toString(), direction, presses});
          await expect(target).toBeFocused();
          return;
        }
        await page.keyboard.press(direction);
      }
      throw Error("Keyboard could not reach " + target);
    }
    async function activate(target: Locator, direction: "Tab" | "Shift+Tab" = "Tab") {
      await tabTo(target, direction);
      await page.keyboard.press("Enter");
    }
    const generate = button("Generate saved speech cue");
    const play = button("Replay audio preview");
    const retain = button("Use speech result on original cue");
    const placement = () => page.evaluate(() => window.__dubbingEditorStore.getState().tracks.flatMap(track =>
      track.clips.filter(clip => clip.dialoguePlacement).map(clip => ({
        id: clip.id, take: clip.dialoguePlacement!.takeId, path: clip.filePath, duration: clip.duration, track: track.id,
      }))));
    async function auditionGenerated() {
      // Focus must move when synthesis resolves, without user navigation or DOM focus calls.
      await expect(play).toBeFocused();
      await page.keyboard.press("Space");
      await expect(editor.getByText("Playing preview", { exact: true })).toBeVisible();
      await page.keyboard.press("Space");
      await expect(play).toBeFocused();
      await expect(editor.getByText("Preview stopped", { exact: true })).toBeVisible();
    }
    try {
      await page.keyboard.press(`${primary}+Shift+p`);
      await expect(page.getByRole("combobox", {name: "Search commands"})).toBeFocused();
      await page.keyboard.type("Dialogue & Dubbing");
      await expect(page.getByRole("listbox", {name: "Commands"}).getByRole("option", {selected: true})).toContainText("Dialogue & Dubbing");
      await page.keyboard.press("Enter");
      const workspace=page.getByRole("dialog",{name:"Speech & Voices"});
      await expect(workspace.getByRole("button",{name:"Dub to picture"})).toHaveAttribute("aria-pressed","true");
      await activate(workspace.getByRole("button",{name:"Import or edit cues"}));
      await expect(editor).toBeVisible();
      await activate(button("Jump to speech generation"));
      await expect(button("Generate takes for this line")).toBeFocused();
      await page.keyboard.press("Enter");
      await activate(generate);
      await auditionGenerated();
      await activate(retain);
      await activate(button(/^Accept .*Station guide$/));
      const destination = editor.getByLabel("Accepted dialogue destination");
      await tabTo(destination);
      // A single Down opens the native macOS popup without committing
      // a selection. Use the focused select's keyboard type-ahead.
      await page.keyboard.type("Actor");
      await expect(destination).toHaveValue("actor");
      await activate(button("Place on timeline"));
      await expect.poll(placement).toMatchObject([{ duration: 3.7, track: "actor" }]);
      const [first] = await placement();

      const voice = editor.getByLabel("Installed speech voice", {exact: true});
      await activate(button("Return to generation controls"));
      await expect(generate).toBeFocused();
      await tabTo(voice, "Shift+Tab");
      await page.keyboard.type("Platform announcer");
      await expect(voice).toHaveValue("announcer");
      await activate(generate);
      await auditionGenerated();
      await expect(editor.getByRole("region", {name: "Speech timing fit"})).toContainText("2.000 s over");
      if (width === 480) {
        await activate(button("Rewrite cue text"), "Shift+Tab");
        const script = editor.getByLabel("Dialogue text", {exact: true});
        await expect(script).toBeFocused();
        await page.keyboard.press(primary === "Meta" ? "Meta+ArrowRight" : "End");
        await page.keyboard.type("!");
        await expect(script).toHaveValue("Meet me at the station.!");
        await page.keyboard.press(`${primary}+z`);
        await expect(script).toHaveValue("Meet me at the station.");
        await expect.poll(placement).toEqual([first]);
        await page.keyboard.press(`${primary}+a`);
        await page.keyboard.type("Meet at platform five.");
        await expect(script).toHaveValue("Meet at platform five.");
        await page.keyboard.press("Tab");
        await expect(button("Save and return to generation")).toBeFocused();
        await page.keyboard.press("Enter");
        await expect(generate).toBeFocused();
        await page.keyboard.press("Enter");
      } else {
        await activate(button("Change stock delivery"), "Shift+Tab");
        const rate = editor.getByLabel("Speech rate", {exact: true});
        await expect(rate).toBeFocused();
        await page.keyboard.type("1.25");
        await expect(rate).toHaveValue("1.25");
        await activate(generate, "Shift+Tab");
      }
      await auditionGenerated();
      await activate(retain);
      await activate(button(/^Accept .*Platform announcer$/));
      const status = editor.getByRole("status", {name: "Take placement"});
      await expect(status).toContainText(/On timeline: .*Station guide.*Approved: .*Platform announcer/);
      await activate(button("Replace placed take"));
      await expect.poll(placement).toMatchObject([{ id: first.id, duration: 3.8, track: "actor" }]);
      const [second] = await placement();
      expect(second.path).not.toBe(first.path);
      expect(second.take).not.toBe(first.take);
      await expect(status).toContainText(/On timeline: .*Platform announcer/);
      await expect(button("Select placed take")).toBeFocused();
      await page.keyboard.press(`${primary}+z`);
      await expect.poll(placement).toEqual([first]);
      await page.keyboard.press(`${primary}+Shift+z`);
      await expect.poll(placement).toEqual([second]);
    } finally {
      await info.attach("Keyboard navigation", { body: JSON.stringify(tabs, null, 2), contentType: "application/json" });
    }
  });
}

test("long cue text and workflow flags fit each row in a 50-cue sheet", async ({ page }) => {
  const editor = await loadDubbingScene(page, true);
  await page.evaluate(() => {
    const store = window.__dubbingEditorStore;
    const doc = store.getState().productionDocument;
    const cue = doc.cues[0];
    const cues = Array.from({ length: 50 }, (_, i) => ({
      ...cue, id: "line-" + i, start: 3 * i, end: 3 * i + 2,
      text: i === 0 ? "LongName".repeat(75) : "Scene line " + i,
      dialogue: { ...cue.dialogue!, status: "draft" as const, takes: [], accepted: null },
    }));
    store.setState({ productionDocument: { ...doc, cues }, productionCueId: cues[1].id });
  });
  for (const width of [480, 800, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    const choose = editor.getByRole("button", { name: "Choose cue", exact: true });
    // Wait for the container query to settle after changing the viewport.
    // At 800px the dialog content is narrower than the 800px wide layout.
    if (width <= 800) {
      await expect(choose).toBeVisible();
      if (await choose.getAttribute("aria-expanded") === "false") await choose.click();
    }
    await editor.getByLabel("Dialogue status filter").selectOption({ label: "Needs generation" });
    const rows = editor.getByLabel("Dialogue cue sheet").getByRole("button");
    await expect(rows).toHaveCount(24);
    const row = rows.first();
    await expect(row).toContainText("Needs generation");
    const bounds = await row.evaluate(button => {
      const row = button.getBoundingClientRect();
      const text = button.querySelector(".dialogue-cue-excerpt")!.getBoundingClientRect();
      const flags = button.querySelector(".dialogue-cue-flags")!.getBoundingClientRect();
      return { fits: button.scrollWidth <= button.clientWidth + 1 && text.top >= row.top && flags.bottom <= row.bottom,
        excerptHeight: text.height };
    });
    expect(bounds.fits).toBe(true);
    expect(bounds.excerptHeight).toBeLessThan(55);
    await editor.getByRole("button", { name: "Next dialogue page" }).click();
    await expect(rows.first()).toContainText("Scene line 24");
    await editor.getByRole("button", { name: "Previous dialogue page" }).click();
  }
});
