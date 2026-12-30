// Loaded only in the isolated review copy made by verify-dubbing-webview.py.
const settings = await (await fetch("./dubbing-review.json")).json();
const { directory, phase, bridgeAsset } = settings;
const app = await import(document.querySelector('script[type="module"][src]').src);
const modules = await import("./assets/" + bridgeAsset);
const store = Object.values(app).find(
  (v) => typeof v?.getState === "function" && Array.isArray(v.getState().tracks),
);
const bridge = Object.values(modules).find((v) => typeof v?.productionLibrary === "function");
const state = () => store.getState();
const file = (name) => directory + "/" + name;
const report = { phase, checks: [], subjectiveQuality: "not_asserted" };
let step = "startup";
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const name = (el) => (el.getAttribute("aria-label") || el.textContent).trim();
const dialog = () =>
  [...document.querySelectorAll('[role="dialog"]')].find((el) =>
    el.querySelector('nav[aria-label="Project editors"]'),
  );
async function until(description, read, timeout = 20000) {
  step = description;
  const deadline = performance.now() + timeout;
  do {
    const value = await read();
    if (value) return value;
    await sleep(75);
  } while (performance.now() < deadline);
  const alerts = [...document.querySelectorAll('[role="alert"]')]
    .map((el) => el.textContent.trim())
    .filter(Boolean);
  throw Error(description + " timed out. " + alerts.join(" "));
}
function openParents(el) {
  for (let p = el.parentElement; p; p = p.parentElement) if (p instanceof HTMLDetailsElement) p.open = true;
}
async function click(label) {
  const el = await until(label, () =>
    [...(dialog()?.querySelectorAll("button") ?? [])].find((b) => name(b) === label),
  );
  openParents(el);
  await until(label + " enabled", () => el.isConnected && !el.disabled);
  el.click();
  await sleep(100);
}
function control(label) {
  const el = [...(dialog()?.querySelectorAll("input,select,textarea") ?? [])].find(
    (e) =>
      e.getAttribute("aria-label") === label ||
      [...(e.labels ?? [])].some((l) => l.textContent.trim() === label),
  );
  if (el) openParents(el);
  return el;
}
async function fill(label, value) {
  const el = await until(label, () => control(label));
  await until(
    label + " enabled",
    () =>
      !el.disabled && (!(el instanceof HTMLSelectElement) || [...el.options].some((o) => o.value === value)),
  );
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value").set.call(el, value);
  el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
  await sleep(100);
}
function check(label, ok) {
  if (!ok) throw Error(label);
  report.checks.push(label);
}
const cue = () => state().productionDocument.cues.find((c) => c.id === "station-line");
const clips = () =>
  state().tracks.flatMap((t) => t.clips.filter((c) => c.dialoguePlacement?.cueId === "station-line"));
const accepted = () => cue()?.dialogue.accepted?.takeId;
async function expectStationInFilter(filter, expected) {
  await fill("Dialogue status filter", filter);
  const list = await until("dialogue cue sheet", () =>
    dialog()?.querySelector('[aria-label="Dialogue cue sheet"]'),
  );
  const listed = [...list.querySelectorAll("button")].some((row) => row.textContent.includes(cue().text));
  check(filter + (expected ? " lists the station cue" : " excludes the station cue"), listed === expected);
}
async function openDialogueEditor() {
  const view = await until("View menu", () => document.querySelector('button[aria-label="View menu"]'));
  view.click();
  const dialogueItem = await until("Dialogue & Dubbing menu entry", () =>
    document.querySelector('[role="menu"] button[aria-label^="Dialogue & Dubbing"]'),
  );
  dialogueItem.click();
  await until("dialogue editor opened from View", () => state().productionPanel === "dialogue" && dialog());
}
try {
  check("native JUCE bridge", bridge?.isNative && !!store);
  await until(
    "main workspace",
    () =>
      document.querySelector('[aria-label="Main workspace"]') &&
      !document.querySelector('[data-qa="app-startup-loading"]'),
  );
  store.setState({
    autoBackupEnabled: false,
    showGettingStarted: false,
    inputProfileOnboardingSeen: true,
    projectName: "Dubbing review",
    projectPath: file("scene.osproj"),
  });
  if (phase === "indic") {
    store.setState({ productionPanel: "lyrics" });
    await click("My voice");
    const script = "আজ সকালে আমি একটি চিঠি লিখেছি।";
    await fill("Narration script", script);
    await click("Add paragraphs");
    check("standalone Bengali paragraph persisted", state().productionDocument.narration?.[0]?.text === script);
    report.engines = [];
    for (const [provider, languages] of [["indicf5-local", ["hi", "bn"]], ["banglabox-local", ["bn"]]]) {
      await fill("Voice engine", provider);
      const status = await bridge.productionLibrary("speechCloneStatus", {provider});
      const region = () => dialog()?.querySelector('[aria-label="Local voice cloning"]');
      const expected = status.ready ? "Local cloning ready" : "Local cloning needs setup";
      await until(provider + " status visible", () => region()?.querySelector('[role="status"]')?.textContent === expected);
      check(provider + " native status and UI agree", status.success && status.available && typeof status.ready === "boolean");
      check(provider + " output languages", [...control("Output language").options].map(o => o.value).join() === languages.join());
      report.engines.push({ provider, languages, ready: status.ready, modelRevision: status.modelRevision });
    }
    await click("Record or import a voice");
    const inputs = await bridge.productionLibrary("voiceMicInputs", {});
    check("native microphone discovery", inputs.success && Array.isArray(inputs.channels));
    if (inputs.channels.length) {
      await until("enabled microphone channels rendered", () => control("Microphone input")?.options.length === inputs.channels.length);
      await fill("Reading prompt language", "bn");
      check("Bengali microphone reading prompt", !!dialog().querySelector("p[lang=bn]"));
    } else {
      await until("offline input guidance", () => dialog()?.textContent.includes("Enable a microphone input in Audio Settings, then refresh inputs."));
      check("offline input guidance visible", true);
    }
    report.enabledMicrophoneChannels = inputs.channels.length;
    report.physicalCapture = "not_asserted";
    store.setState({ productionPanel: null });
    await until("speech workspace closed", () => !dialog());
  } else if (phase === "edit") {
    // Arrange input media and a timed script. All speech and placement operations below use editor controls.
    await state().importMedia(file("picture.mkv"), "", 0);
    check(
      "native linked picture import",
      state().tracks.some((t) => t.linkedVideoOwner),
    );
    store.setState({
      productionPanel: "dialogue",
      productionCueId: "station-line",
      productionDocument: {
        ...state().productionDocument,
        cues: [
          {
            id: "station-line",
            start: 2,
            end: 10,
            text: "Meet Mira at the station.",
            kind: "speech",
            voiceId: "",
            dialogue: {
              language: "en-US",
              characterId: "",
              status: "draft",
              notes: "",
              takes: [],
              accepted: null,
            },
          },
        ],
      },
    });
    await expectStationInFilter("Needs generation", true);
    await expectStationInFilter("Ready to review", false);
    await fill("Dialogue status filter", "all");
    await click("Generate takes for this line");
    await click("Load installed voices and history");
    const installed = await until("installed stock voice", () =>
      [...(control("Installed speech voice")?.options ?? [])].find((o) => o.value),
    );
    await fill("Installed speech voice", installed.value);
    const requests = [];
    for (const rate of ["1", "1.25"]) {
      await fill("Speech rate", rate);
      await click("Generate saved speech cue");
      const requestId = await until("published result at rate " + rate, () => {
        const history = control("Speech request history");
        const adopt = [...dialog().querySelectorAll("button")].find(
          (b) => name(b) === "Use speech result on original cue",
        );
        return (
          history &&
          !history.disabled &&
          history.value &&
          !requests.includes(history.value) &&
          adopt &&
          !adopt.disabled &&
          history.value
        );
      });
      const reply = await bridge.productionLibrary("speechGet", {
        projectId: state().projectPersistentId,
        requestId,
      });
      if (reply?.success !== true || !reply.job)
        throw Error(
          "Inspecting the published speech result failed: " + (reply?.error || JSON.stringify(reply)),
        );
      check(
        "published native reading at rate " + rate,
        reply.job.state === "done" &&
          reply.job.cue?.id === "station-line" &&
          reply.job.rate === Number(rate) &&
          reply.job.requestId === requestId,
      );
      requests.push(requestId);
    }
    check(
      "two independent WAVs before adoption",
      requests[0] !== requests[1] && cue().dialogue.takes.length === 0,
    );
    for (const id of requests) {
      await fill("Speech request history", id);
      await click("Inspect completed speech result");
      await click("Use speech result on original cue");
      await until("adopt " + id, () =>
        state().productionDocument.voices.some((v) => v.speech?.requestId === id),
      );
    }
    const [a, b] = cue().dialogue.takes;
    check("both readings retained", !!a && !!b && a.id !== b.id);
    const aLabel = a.label === b.label ? a.label + " (take 1)" : a.label;
    const bLabel = a.label === b.label ? b.label + " (take 2)" : b.label;
    await expectStationInFilter("Needs generation", false);
    await expectStationInFilter("Ready to review", true);
    await fill("Dialogue status filter", "all");
    await click("Accept " + aLabel);
    await click("Place on timeline");
    const first = await until("first placement", () => clips()[0]);
    await click("Accept " + bLabel);
    await expectStationInFilter("Timeline out of date", true);
    const track = state().tracks.find((t) => t.clips.some((c) => c.id === first.id));
    const placementSummary = () => dialog()?.querySelector('[aria-label="Take placement"]')?.textContent;
    check(
      "editor distinguishes placed and approved readings",
      placementSummary()?.includes("On timeline: " + aLabel + " on " + track.name) &&
        placementSummary()?.includes("Approved: " + bLabel),
    );
    await click("Replace placed take");
    await until(
      "second placement",
      () => clips().length === 1 && clips()[0].dialoguePlacement.takeId === b.id,
    );
    check("stable replacement", clips()[0].id === first.id && clips()[0].filePath !== first.filePath);
    await expectStationInFilter("Timeline out of date", false);
    await fill("Dialogue status filter", "all");
    await click("Undo");
    await until("original source after Undo", () => clips()[0]?.filePath === first.filePath);
    await click("Redo");
    await until("replacement after Redo", () => clips()[0]?.dialoguePlacement.takeId === b.id);
    check("Undo and Redo restored native-confirmed replacements", true);
    check("scene saved", await state().saveProject());
    report.readings = state().productionDocument.voices.map((v) => v.filePath);
    report.clip = {
      id: clips()[0].id,
      takeId: b.id,
      start: clips()[0].startTime,
      offset: clips()[0].offset,
      duration: clips()[0].duration,
      filePath: clips()[0].filePath,
    };
  } else if (phase === "spot") {
    await state().importMedia(file("microphones.mkv"), "", 8);
    store.setState({ productionPanel: "dialogue" });
    const section = await until("draft from picture", () =>
      [...(dialog()?.querySelectorAll("summary") ?? [])].find((el) => name(el) === "Draft cues from picture"),
    );
    section.click();
    await fill("Draft range start (timeline seconds)", "8.5");
    await fill("Soundtrack channels", "microphones");
    await click("Transcribe picture range");
    const select = await until(
      "timed microphone drafts",
      () => control("Draft line")?.options.length >= 2 && control("Draft line"),
      90000,
    );
    const initialCount = select.options.length;
    check(
      "transcription is review-only",
      !state().productionDocument.cues.length && !state().productionDocument.characters?.length,
    );
    await fill("Draft line", select.options[0].value);
    check("left microphone suggested", control("Draft speaker").value === "Left microphone");
    await fill("Draft speaker", "Mira");
    await fill("Draft line text", "Meet Mira at the station.");
    await click("Show line start");
    const a = Number(control("Draft line start").value),
      b = Number(control("Draft line end").value);
    await state().seekTo((a + b) / 2);
    await click("Split at playhead");
    check("split draft at timeline playhead", select.options.length === initialCount + 1);
    await click("Merge with next line");
    check("merge restored draft text", control("Draft line text").value === "Meet Mira at the station.");
    await fill("Draft line", select.options[1].value);
    check("right microphone suggested", control("Draft speaker").value === "Right microphone");
    await fill("Draft speaker", "Ravi");
    const lineId = select.value;
    const correctedText = "Meet Mira on the platform.";
    const correctedStart = (Number(control("Draft line start").value) + 0.025).toFixed(3);
    const correctedEnd = (Number(control("Draft line end").value) - 0.025).toFixed(3);
    await fill("Draft line text", correctedText);
    await fill("Draft line start", correctedStart);
    await fill("Draft line end", correctedEnd);
    await click("Speech & Voices");
    await until(
      "picture review unmounted",
      () =>
        !dialog()?.querySelector('[aria-label="Picture dialogue draft"]') &&
        state().productionPanel === "lyrics",
    );
    await click("Dialogue & Dubbing");
    const resumed = await until(
      "picture review reopened",
      () =>
        dialog()?.querySelector('[aria-label="Picture dialogue draft"]')?.closest("details")?.open &&
        control("Draft line"),
    );
    check(
      "returned to selected picture draft line",
      resumed.value === lineId && resumed.options.length === initialCount,
    );
    check(
      "returned to corrected text, speaker and boundaries",
      control("Draft line text").value === correctedText &&
        control("Draft speaker").value === "Ravi" &&
        Number(control("Draft line start").value) === Number(correctedStart) &&
        Number(control("Draft line end").value) === Number(correctedEnd),
    );
    check(
      "navigation left draft cues uncommitted",
      !state().productionDocument.cues.length && !state().productionDocument.characters?.length,
    );
    const owningTab = state().activeTabId;
    const owningName = state().projectName;
    await click("Close");
    const newTab = await until("new project tab control", () =>
      document.querySelector('button[aria-label="New project tab"]:not(:disabled)'),
    );
    newTab.click();
    await until("different project tab", () => state().activeTabId !== owningTab && !state().projectTabBusy);
    // Import the same recording to distinguish project ownership from file identity.
    await state().importMedia(file("microphones.mkv"), "", 8);
    await openDialogueEditor();
    const otherSection = await until("picture drafting in second tab", () =>
      [...dialog().querySelectorAll("summary")].find((el) => name(el) === "Draft cues from picture"),
    );
    if (!otherSection.closest("details").open) otherSection.click();
    await until("same picture available in second project", () => control("Picture to transcribe")?.value);
    check(
      "other project has no retained microphone draft",
      !control("Draft line") && !state().productionDocument.cues.length,
    );
    await click("Close");
    const firstTab = await until("original project tab control", () =>
      [...document.querySelectorAll('button[role="tab"]:not(:disabled)')].find((el) =>
        name(el).startsWith(owningName),
      ),
    );
    firstTab.click();
    await until(
      "original project reactivated",
      () => state().activeTabId === owningTab && !state().projectTabBusy,
    );
    await openDialogueEditor();
    await until("original project draft returned", () => control("Draft line")?.value === lineId);
    check(
      "project tab round trip preserved the reviewed line",
      control("Draft speaker").value === "Ravi" &&
        control("Draft line text").value === correctedText &&
        Number(control("Draft line start").value) === Number(correctedStart) &&
        Number(control("Draft line end").value) === Number(correctedEnd),
    );
    await click("Import reviewed cues (" + initialCount + ")");
    await until("reviewed cues imported", () => state().productionDocument.cues.length === initialCount);
    const doc = state().productionDocument,
      ids = doc.cues.map((c) => c.id);
    check(
      "two assigned speakers and overlapping timeline cues",
      doc.cues[0].start >= 8.5 &&
        doc.cues[1].text === correctedText &&
        doc.cues[1].start === Number(correctedStart) &&
        doc.cues[1].end === Number(correctedEnd) &&
        doc.cues[1].start < doc.cues[0].end &&
        doc.characters.find((ch) => ch.name === "Mira")?.id === doc.cues[0].dialogue.characterId &&
        doc.characters.find((ch) => ch.name === "Ravi")?.id === doc.cues[1].dialogue.characterId,
    );
    await click("Undo");
    await until(
      "all spotted cues undone",
      () => !state().productionDocument.cues.length && !state().productionDocument.characters?.length,
    );
    await click("Redo");
    await until(
      "spotted cue identities restored",
      () =>
        state()
          .productionDocument.cues.map((c) => c.id)
          .join() === ids.join(),
    );
    report.cues = state().productionDocument.cues.map((c) => ({ start: c.start, end: c.end, text: c.text }));
  } else {
    check("fresh native process opened the project", await state().loadProject(file("scene.osproj")));
    check(
      "approved placement recalled",
      cue()?.dialogue.takes.length === 2 &&
        clips().length === 1 &&
        clips()[0].dialoguePlacement.takeId === accepted(),
    );
    store.setState({ productionPanel: "delivery" });
    await fill("Delivery parent folder", directory);
    await fill("New delivery folder", "delivery");
    await fill("Video delivery format", "mkv");
    await fill("Audio delivery", "en-us");
    const captions = await until("caption checkbox", () =>
      [...dialog().querySelectorAll('input[type="checkbox"]')].find((e) =>
        [...(e.labels ?? [])].some((l) => /SRT|subtitle/i.test(l.textContent)),
      ),
    );
    openParents(captions);
    if (!captions.checked) captions.click();
    await click("Export video package");
    await until(
      "language delivery published",
      () =>
        dialog()?.textContent.includes(file("delivery")) ||
        [...dialog().querySelectorAll('[role="status"]')].some(
          (el) => /delivery/i.test(el.textContent) && !/checking/i.test(el.textContent),
        ),
      60000,
    );
    // The manifest exists only after atomic publication. Read through the same native file bridge.
    const manifest = await until(
      "native delivery manifest",
      async () => {
        try {
          return JSON.parse(await bridge.loadProjectFromFile(file("delivery/delivery.json")));
        } catch {
          return false;
        }
      },
      60000,
    );
    check(
      "one current take in language delivery",
      manifest.audioLanguage === "en-us" &&
        manifest.includedItems?.length === 1 &&
        manifest.includedItems[0].role === "dialogue" &&
        manifest.includedItems[0].start === clips()[0].startTime &&
        Math.abs(manifest.includedItems[0].duration - clips()[0].duration) < 1e-6 &&
        !("filePath" in manifest.includedItems[0]) && !("sourceSha256" in manifest.includedItems[0]),
    );
  }
  report.pass = true;
} catch (error) {
  report.pass = false;
  report.step = step;
  report.error = String(error);
  report.alerts = [...document.querySelectorAll('[role="alert"]')].map((el) => el.textContent).slice(-5);
  report.buttons = [...(dialog()?.querySelectorAll("button") ?? [])].map(name).slice(-90);
} finally {
  if (bridge) {
    await bridge.saveJsonDocumentToFile(file(phase + ".json"), JSON.stringify(report, null, 2));
    store?.setState({ isModified: false });
    await bridge.quitApplication();
  }
}
