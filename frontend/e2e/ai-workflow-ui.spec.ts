import type { AiToolsStatus } from "../src/services/NativeBridge";
import { expect, test } from "@playwright/test";

declare global {
  interface Window {
    __aiWorkflow: Pick<typeof import("../src/store/useDAWStore"), "useDAWStore" | "createDefaultTrack"> & {
      commandManager: typeof import("../src/store/commands").commandManager;
      nativeBridge: Partial<Record<keyof typeof import("../src/services/NativeBridge").nativeBridge, unknown>>;
    };
  }
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("openstudio.inputProfiles.v1", JSON.stringify({ schemaVersion: 1, keyboardProfileId: "openstudio", mouseProfileId: "openstudio", onboardingSeen: true }));
    localStorage.setItem("openstudio_essentialControlsDismissed", "true");
  });
  await page.goto("/");
  await expect(page.getByText("Starting OpenStudio...", { exact: true })).toBeHidden({ timeout: 15000 });
  // A dynamic import inside page.evaluate can lose its pending promise to
  // Chromium GC. Let the document own the module imports for this page.
  await page.addScriptTag({ type: "module", content: `
    import { useDAWStore, createDefaultTrack } from "/src/store/useDAWStore.ts";
    import { commandManager } from "/src/store/commands/index.ts";
    import { nativeBridge } from "/src/services/NativeBridge.ts";
    window.__aiWorkflow = { useDAWStore, createDefaultTrack, commandManager, nativeBridge };
  ` });
  await page.waitForFunction(() => Boolean(window.__aiWorkflow));
  await page.evaluate(() => {
    const { useDAWStore, createDefaultTrack } = window.__aiWorkflow;
    const track = createDefaultTrack("ai-ui-test", "Bass arrangement with a very long name that must never cover track controls", "#628ea3", "ai");
    const reference = createDefaultTrack("audio-ui-test", "Bass DI", "#8d976f", "audio");
    const current = useDAWStore.getState();
    useDAWStore.setState({ tracks: [reference, track], trackHeight: 110, tcpWidth: 260,
      aiToolsStatus: { ...current.aiToolsStatus, musicModels: {
        "minimax-music-3": { id: "minimax-music-3", installed: true, ready: true, modelReady: true, runtimeReady: true },
        "stable-audio-3-medium": { id: "stable-audio-3-medium", installed: true, ready: true, modelReady: true, runtimeReady: true },
      } },
    });
  });
});

test("AI header controls remain inside a narrow track and model forms expose only supported controls", async ({ page }) => {
  const header = page.locator('[data-qa="ai-track-header"]');
  await expect(header).toBeVisible();
  const bounds = await header.boundingBox();
  for (const control of await header.locator('button, [role="slider"], input').all()) {
    if (!await control.isVisible()) continue;
    const box = await control.boundingBox();
    expect(box!.x).toBeGreaterThanOrEqual(bounds!.x);
    expect(box!.x + box!.width).toBeLessThanOrEqual(bounds!.x + bounds!.width + 1);
    expect(box!.y + box!.height).toBeLessThanOrEqual(bounds!.y + bounds!.height + 1);
  }
  await page.screenshot({ path: "../output/playwright/ai-track-header-review.png" });
  await header.getByRole("button", { name: "Open AI generation parameters" }).click();
  await page.getByLabel("Model", { exact: true }).selectOption("minimax-music-3");
  await expect(page.getByLabel("Workflow", { exact: true })).toHaveValue("structured-song");
  await expect(page.getByLabel("Workflow", { exact: true }).locator("option")).toHaveCount(2);
  await page.screenshot({ path: "../output/playwright/ai-song-form-review.png", animations: "disabled" });
  await page.getByLabel("Model", { exact: true }).selectOption("stable-audio-3-medium");
  await expect(page.getByLabel("Workflow", { exact: true })).toHaveValue("text-to-audio");
  await expect(page.getByText("Negative Prompt", { exact: true })).toHaveCount(0);
  await expect(page.getByText("CFG Scale", { exact: true })).toHaveCount(0);
  await expect(page.getByText("LoRA Path", { exact: true })).toHaveCount(0);
  await page.setViewportSize({ width: 720, height: 640 });
  const dialog = page.getByRole("dialog");
  const box = await dialog.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(720);
  expect(box!.y + box!.height).toBeLessThanOrEqual(640);
  expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  await page.screenshot({ path: "../output/playwright/ai-form-compact-review.png", animations: "disabled" });
});

test("Flash rechecks locally, gates consent and validates a vocal score in a compact editor", async ({ page }) => {
  await page.setViewportSize({ width: 760, height: 580 });
  await page.evaluate(() => {
    const { nativeBridge } = window.__aiWorkflow;
    const probes: unknown[][] = [];
    (window as any).__flashProbes = probes;
    nativeBridge.getAIGenerationPreflight = async (...args: unknown[]) => {
      probes.push(args);
      return probes.length === 1
        ? { status: "unavailable", notes: ["Open ACE Music."], memory: [] }
        : { status: "ready", deviceName: "Fixture", precision: "BF16", notes: [], memory: [] };
    };
  });
  const header = page.locator('[data-qa="ai-track-header"]');
  await header.getByRole("button", { name: "Open AI generation parameters" }).click();
  const dialog = page.getByRole("dialog", { name: "AI Generation", exact: true });
  await dialog.getByLabel("Model", { exact: true }).selectOption("ace-music-v1-flash");
  const generate = dialog.getByRole("button", { name: "Generate", exact: true });
  await expect(dialog.getByText("Connect ACE Music", { exact: true })).toBeVisible();
  await dialog.getByRole("textbox", { name: "Song description" }).fill("Quiet guitar");
  await dialog.getByLabel("Workflow", { exact: true }).selectOption("lyrics-style");
  await dialog.getByRole("textbox", { name: "Lyrics", exact: false }).fill("नदी के उस पार");
  await dialog.getByLabel("Vocal language", { exact: true }).selectOption("hi");
  await expect(dialog.getByText(/Latin letters/)).toBeVisible();
  await expect(generate).toBeDisabled();
  await dialog.getByRole("button", { name: "Recheck" }).click();
  await expect(dialog.getByText(/Review and accept the Flash license above/)).toBeVisible();
  await expect(generate).toBeDisabled();
  await dialog.getByText(/I’ve read and accepted the ACE Music/).click();
  await expect(generate).toBeEnabled();
  await dialog.locator("summary").filter({ hasText: "Melody & chords" }).click();
  const score = dialog.getByRole("textbox", { name: "ABC notation" });
  await score.fill("K:C\nC D");
  await expect(generate).toBeDisabled();
  await score.fill("K:C\nC D E G |");
  await dialog.getByLabel("Transpose score").selectOption("2");
  await expect(generate).toBeEnabled();
  await expect(generate).toBeInViewport({ ratio: 1 });
  expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  const probes = await page.evaluate(() => (window as any).__flashProbes);
  expect(probes.length).toBeGreaterThanOrEqual(2);
  for (const probe of probes) expect(probe).toEqual(["ace-music-v1-flash", "text-to-music", {}]);
  await dialog.getByRole("button", { name: "Close", exact: true }).last().click();
  const credit = header.getByRole("link", { name: "ACE Music" });
  await expect(credit).toHaveAttribute("href", "https://acemusic.ai");
  await expect(credit).toBeInViewport({ ratio: 1 });
});

test("Flash setup chooses local storage, cancels and retries once, then manages only an owned service", async ({ page }) => {
  await page.setViewportSize({ width: 860, height: 640 });
  await page.evaluate(() => {
    const { nativeBridge, useDAWStore } = window.__aiWorkflow;
    const fixture = {
      root: "D:/models/ACE-Music", state: "missing", owned: false, installed: false, busy: false,
      probes: 0, actions: [] as [string, boolean][],
    };
    (window as any).__flashSetup = fixture;
    nativeBridge.manageAceMusic = async (action: string, accepted: boolean) => {
      if (action !== "status") fixture.actions.push([action, accepted]);
      if (action === "choose") fixture.root = "E:/Music/ACE-Music";
      if (action === "install") fixture.state = "installing";
      if (action === "cancel") fixture.state = "incomplete";
      if (action === "stop") { fixture.state = "stopped"; fixture.owned = false; }
      if (action === "start") { fixture.state = "starting"; fixture.owned = true; }
      return { ...fixture, progress: 0.25, message: "" };
    };
    nativeBridge.getAIGenerationPreflight = async () => {
      fixture.probes++;
      return { status: fixture.state === "ready" ? "ready" : "unavailable", offline: fixture.state !== "ready", notes: [], memory: [] };
    };
    useDAWStore.getState().openAiToolsSetup("audioGeneration", "ace-music-v1-flash");
  });
  const panel = page.getByRole("region", { name: "Flash connection" });
  const catalogEntry = page.locator("aside").getByRole("button", { name: /ACE Music V1 Flash/ });
  const install = panel.getByRole("button", { name: "Install and start" });
  await expect(install).toBeDisabled();
  await expect(catalogEntry).toHaveAttribute("title", "Set up");
  await panel.getByRole("button", { name: "Choose folder" }).click();
  await expect(panel.getByText("E:/Music/ACE-Music", { exact: true })).toBeVisible();
  await panel.getByText(/I’ve read and accepted the ACE Music/).click();
  await install.click();
  await expect(panel.getByRole("progressbar", { name: "Flash setup progress" })).toHaveAttribute("value", "0.25");
  await expect(catalogEntry).toHaveAttribute("title", "Installing 25%");
  await page.getByRole("dialog", { name: "AI Tools Setup" }).getByRole("button", { name: "Close", exact: true }).last().click();
  await page.getByRole("button", { name: "AI Tools", exact: true }).click();
  await expect(catalogEntry).toHaveAttribute("aria-pressed", "true");
  await expect(panel.getByRole("progressbar", { name: "Flash setup progress" })).toHaveAttribute("value", "0.25");
  await panel.getByRole("button", { name: "Cancel setup" }).click();
  await expect(catalogEntry).toHaveAttribute("title", "Incomplete");
  await panel.getByRole("button", { name: "Retry setup" }).click();
  await expect(panel.getByText("Setting up Flash…", { exact: true })).toBeVisible();
  const beforePoll = await page.evaluate(() => {
    const fixture = (window as any).__flashSetup;
    Object.assign(fixture, { state: "starting", owned: true, installed: true });
    return fixture.probes;
  });
  await expect(panel.getByRole("button", { name: "Stop Flash" })).toBeEnabled();
  await expect(catalogEntry).toHaveAttribute("title", "Starting");
  expect(await page.evaluate(() => {
    const fixture = (window as any).__flashSetup;
    fixture.state = "ready";
    return fixture.probes;
  })).toBe(beforePoll);
  await expect(panel.getByText("Flash is ready", { exact: true })).toBeVisible();
  await expect(catalogEntry).toHaveAttribute("title", "Ready");
  await panel.getByRole("button", { name: "Stop Flash" }).click();
  await expect(catalogEntry).toHaveAttribute("title", "Installed");
  await panel.getByRole("button", { name: "Start Flash" }).click();
  await expect(panel.getByText("Starting Flash…", { exact: true })).toBeVisible();
  await page.evaluate(() => { Object.assign((window as any).__flashSetup, { state: "ready", busy: true }); });
  await expect(panel.getByRole("button", { name: "Stop Flash" })).toBeDisabled();
  await expect(catalogEntry).toHaveAttribute("title", "Busy");
  await page.evaluate(() => { Object.assign((window as any).__flashSetup, { busy: false, owned: false }); });
  await expect(panel.getByText("Flash is ready", { exact: true })).toBeVisible();
  await expect(catalogEntry).toHaveAttribute("title", "External · Ready");
  await expect(panel.getByRole("button", { name: "Stop Flash" })).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).__flashSetup.actions)).toEqual([
    ["choose", false], ["install", true], ["cancel", false], ["install", true], ["stop", false], ["start", true],
  ]);
});

test("a late Flash status never overrides a manual choice or changes the idle default", async ({ page }) => {
  await page.evaluate(() => {
    const { nativeBridge } = window.__aiWorkflow;
    nativeBridge.manageAceMusic = () => new Promise(resolve => {
      (window as any).__releaseFlashStatus = () => resolve({ state: "installing", progress: 0.5, owned: false,
        installed: false, busy: false, root: "E:/ACE-Music", message: "" });
    });
  });
  await page.getByRole("button", { name: "AI Tools", exact: true }).click();
  const nav = page.getByRole("dialog", { name: "AI Tools Setup" }).locator("aside");
  await expect(nav.locator("[aria-pressed=true]")).toHaveAttribute("data-ai-model", "stemSeparation");
  await nav.locator('[data-ai-model="qwen4"]').click();
  await page.evaluate(() => (window as any).__releaseFlashStatus());
  await expect(nav.locator('[data-ai-model="ace-music-v1-flash"]')).toHaveAttribute("title", "Installing 50%");
  await expect(nav.locator("[aria-pressed=true]")).toHaveAttribute("data-ai-model", "qwen4");
});

test("AI Tools reopens on the running installer, respects explicit routes and resets once idle", async ({ page }) => {
  await page.addScriptTag({ type: "module", content: `
    import { useProductionJob } from "/src/services/productionJobs.ts";
    window.__setJob = useProductionJob.setState;
  ` });
  await page.waitForFunction(() => Boolean((window as any).__setJob));
  const toolbar = page.getByRole("button", { name: "AI Tools", exact: true });
  const dialog = page.getByRole("dialog", { name: "AI Tools Setup" });
  const active = dialog.locator("aside [aria-pressed=true]");
  const close = dialog.getByRole("button", { name: "Close", exact: true }).last();
  for (const [mode, setupTarget] of [["hubModelSetup", "deformer"], ["speechCloneSetup", "indicf5-local"]]) {
    await page.evaluate(({ mode, setupTarget }) => {
      (window as any).__setJob({ mode, setupTarget, busy: true, phase: "Downloading" });
      window.__aiWorkflow.useDAWStore.getState().openAiToolsSetup("yue2");
    }, { mode, setupTarget });
    await expect(active).toHaveAttribute("data-ai-model", "yue2");
    await close.click();
    await toolbar.click();
    await expect(active).toHaveAttribute("data-ai-model", setupTarget);
    await page.evaluate(() => (window as any).__setJob({ busy: false, setupTarget: undefined }));
    await expect(active).toHaveAttribute("data-ai-model", setupTarget);
    await close.click();
  }
  await toolbar.click();
  await expect(active).toHaveAttribute("data-ai-model", "stemSeparation");
  await close.click();
  await page.evaluate(() => {
    const { useDAWStore } = window.__aiWorkflow;
    useDAWStore.setState(s => ({ aiToolsStatus: { ...s.aiToolsStatus, installInProgress: true,
      requestedFeature: "audioGeneration", requestedModelId: "minimax-music-3", requestedModelVariant: "int8" },
      refreshAiToolsStatus: async () => useDAWStore.getState().aiToolsStatus }));
  });
  await toolbar.click();
  await expect(active).toHaveAttribute("data-ai-model", "minimax-music-3");
  await expect(dialog.locator("select").filter({ has: page.locator('option[value="int8"]') })).toHaveValue("int8");
});

test("Flash catalog follows setup across model changes without starting a background identity probe", async ({ page }) => {
  await page.evaluate(() => {
    const { nativeBridge, useDAWStore } = window.__aiWorkflow;
    const fixture = { state: "installed", actions: [] as string[], probes: 0 };
    (window as any).__flashCatalog = fixture;
    nativeBridge.manageAceMusic = async (action: string) => {
      fixture.actions.push(action);
      if (action === "start") fixture.state = "starting";
      return { state: fixture.state, installed: true, owned: fixture.state !== "installed",
        busy: false, root: "E:/ACE-Music", message: "" };
    };
    nativeBridge.getAIGenerationPreflight = async () => {
      fixture.probes++;
      return { status: fixture.state === "ready" ? "ready" : "unavailable", offline: true, notes: [], memory: [] };
    };
    useDAWStore.getState().openAiToolsSetup("stemSeparation");
  });
  const catalog = page.getByRole("dialog", { name: "AI Tools Setup" }).locator("aside");
  const flash = catalog.getByRole("button", { name: /ACE Music V1 Flash/ });
  await expect(flash).toHaveAttribute("title", "Installed");
  await expect(flash).toHaveAttribute("aria-pressed", "false");
  expect(await page.evaluate(() => (window as any).__flashCatalog)).toMatchObject({ probes: 0, actions: ["status"] });
  await flash.click();
  const panel = page.getByRole("region", { name: "Flash connection" });
  await panel.getByText(/I’ve read and accepted the ACE Music/).click();
  await panel.getByRole("button", { name: "Start Flash" }).click();
  await expect(flash).toHaveAttribute("title", "Starting");
  await catalog.getByRole("button", { name: /BS-RoFormer SW/ }).click();
  await expect(panel).toHaveCount(0);
  await page.evaluate(() => { (window as any).__flashCatalog.state = "ready"; });
  await expect(flash).toHaveAttribute("title", "Ready");
  expect(await page.evaluate(() => (window as any).__flashCatalog.probes)).toBe(1);
  await flash.click();
  await expect(panel.getByText("Flash is ready")).toBeVisible();
  await expect(flash).toHaveAttribute("aria-pressed", "true");
  const final = await page.evaluate(() => (window as any).__flashCatalog);
  expect(final.probes).toBe(2);
  expect(final.actions.filter((action: string) => action !== "status")).toEqual(["start"]);
});

test("Flash enables automatic start only when installed, accepted and offline", async ({ page }) => {
  await page.evaluate(() => {
    const { nativeBridge } = window.__aiWorkflow;
    const fixture = { calls: [] as string[], probe: "blocked" };
    (window as any).__flashAuto = fixture;
    nativeBridge.manageAceMusic = async (action: string) => {
      fixture.calls.push(action);
      return { state: "stopped", installed: true, owned: false, busy: false, root: "E:/ACE-Music", message: "" };
    };
    nativeBridge.getAIGenerationPreflight = async () => ({
      status: fixture.probe, offline: fixture.probe === "unavailable", notes: ["Wrong model active"], memory: [],
    });
  });
  await page.locator('[data-qa="ai-track-header"]').getByRole("button", { name: "Open AI generation parameters" }).click();
  const dialog = page.getByRole("dialog", { name: "AI Generation", exact: true });
  await dialog.getByLabel("Model", { exact: true }).selectOption("ace-music-v1-flash");
  await expect(dialog.getByText("Wrong model active")).toBeVisible();
  await dialog.getByText(/I’ve read and accepted the ACE Music/).click();
  await dialog.getByRole("textbox", { name: "Song description" }).fill("Gentle jazz");
  const generate = dialog.getByRole("button", { name: "Generate", exact: true });
  await expect(generate).toBeDisabled();
  await expect(dialog.getByRole("button", { name: "Start Flash" })).toHaveCount(0);
  await page.evaluate(() => { (window as any).__flashAuto.probe = "unavailable"; });
  await dialog.getByRole("button", { name: "Recheck" }).click();
  await expect(dialog.getByText(/Generate starts Flash automatically/)).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Start Flash" })).toBeEnabled();
  await expect(generate).toBeEnabled();
  const actions = await page.evaluate(() => (window as any).__flashAuto.calls as string[]);
  expect(actions.filter(action => action !== "status")).toEqual(["refresh"]);
});

test("MiniMax form submits its model and sections, ignores stale progress, and cancels without importing late output", async ({ page }) => {
  await page.evaluate(() => {
    const { nativeBridge, useDAWStore } = window.__aiWorkflow;
    const qa = { requests: [] as unknown[], polls: 0, imports: 0, cancels: 0, release: null as null | (() => void) };
    (window as any).__aiReview = qa;
    nativeBridge.startAIGeneration = async (...args: unknown[]) => {
      qa.requests.push(args);
      return { started: true, requestId: "current-song" };
    };
    nativeBridge.getAIGenerationProgress = async () => {
      if (++qa.polls === 1) return { state: "done", requestId: "previous-song", outputFile: "old.wav" };
      await new Promise<void>(resolve => { qa.release = resolve; });
      return { state: "done", requestId: "current-song", outputFile: "cancelled.wav" };
    };
    nativeBridge.cancelAIGeneration = async () => { ++qa.cancels; return true; };
    useDAWStore.setState({ addGeneratedAudioClip: async () => { ++qa.imports; } });
  });
  await page.locator('[data-qa="ai-track-header"]').getByRole("button", { name: "Open AI generation parameters" }).click();
  await page.getByLabel("Model", { exact: true }).selectOption("minimax-music-3");
  await page.getByLabel("Music description", { exact: true }).fill("Soul, 95 BPM, warm bass and drums");
  await page.getByLabel("Vocal direction", { exact: true }).fill("Warm female lead");
  await page.getByLabel("Verse", { exact: true }).fill("A quiet street beneath the rain");
  await page.getByLabel("Chorus", { exact: true }).fill("We find our way back home again");
  await page.getByRole("button", { name: "Generate", exact: true }).click();
  await expect.poll(() => page.evaluate(() => (window as any).__aiReview.polls)).toBe(2);
  expect(await page.evaluate(() => (window as any).__aiReview.requests)).toEqual([
    ["ai-ui-test", "minimax-music-3", "structured-song", expect.objectContaining({ verse: "A quiet street beneath the rain", vocals: "Warm female lead" })],
  ]);
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect.poll(() => page.evaluate(() => (window as any).__aiReview.cancels)).toBe(1);
  await page.evaluate(() => (window as any).__aiReview.release?.());
  await expect(page.getByRole("button", { name: "Generate", exact: true })).toBeVisible();
  expect(await page.evaluate(() => (window as any).__aiReview.imports)).toBe(0);
});

test("generation survives a collapsed folder, imports once while hidden, and remains undoable", async ({ page }) => {
  await page.evaluate(() => {
    const { useDAWStore, nativeBridge, commandManager } = window.__aiWorkflow;
    commandManager.clear();
    useDAWStore.setState(state => ({ tracks: state.tracks.map(track => track.id === "audio-ui-test"
      ? { ...track, isFolder: true, folderCollapsed: false } : { ...track, parentFolderId: "audio-ui-test" }) }));
    const qa = { finish: false, imports: 0 };
    (window as any).__hiddenAI = qa;
    nativeBridge.startAIGeneration = async () => ({ started: true, requestId: "hidden-job" });
    nativeBridge.getAIGenerationProgress = async () => qa.finish
      ? { state: "done", progress: 1, requestId: "hidden-job", outputFile: "generated.wav" }
      : { state: "generating", progress: 0.4, requestId: "hidden-job" };
    nativeBridge.importMediaFile = async () => { ++qa.imports; return { filePath: "generated.wav", duration: 2, sampleRate: 48000, numChannels: 2, format: "wav" }; };
    nativeBridge.addPlaybackClip = async () => true;
    nativeBridge.removePlaybackClipById = async () => true;
  });
  const header = page.locator('[data-qa="ai-track-header"]');
  await header.getByRole("button", { name: "Open AI generation parameters" }).click();
  await page.getByLabel("Model", { exact: true }).selectOption("stable-audio-3-medium");
  await page.getByRole("button", { name: "Generate", exact: true }).click();
  // Close just the form, not the app-owned job, then genuinely unmount the header.
  await page.getByRole("dialog").getByRole("button", { name: /Close/ }).first().click();
  await page.getByTitle("Collapse folder", { exact: true }).click();
  await expect(header).toHaveCount(0);
  await page.evaluate(() => { (window as any).__hiddenAI.finish = true; });
  await expect.poll(() => page.evaluate(() => (window as any).__hiddenAI.imports)).toBe(1);
  await page.getByTitle("Expand folder", { exact: true }).click();
  await expect(header).toBeVisible();
  const clipCount = () => page.evaluate(() => {
    const { useDAWStore } = window.__aiWorkflow;
    const track = useDAWStore.getState().tracks.find(track => track.id === "ai-ui-test");
    if (!track) throw new Error("Missing AI track while checking generation and Undo");
    return track.clips.length;
  });
  await expect.poll(clipCount).toBe(1);
  await page.keyboard.press("ControlOrMeta+z");
  await expect(header).toHaveCount(0); // Undo the more recent folder expansion first.
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(clipCount).toBe(0);
  expect(await page.evaluate(() => (window as any).__hiddenAI.imports)).toBe(1);
});

test("processor fault badge updates without reopening the chain and clears on explicit reset", async ({ page }) => {
  await page.evaluate(() => {
    const { nativeBridge } = window.__aiWorkflow;
    const qa = { fault: 0, bypassed: false, changed: () => {} };
    (window as any).__faultQA = qa;
    nativeBridge.onProcessorFaultsChanged = (callback: () => void) => { qa.changed = callback; return () => {}; };
    nativeBridge.getTrackFX = async () => [{ index: 0, name: "Long-named third-party processor safety fixture", type: "vst3", runtimeFault: qa.fault, bypassed: qa.bypassed }];
    nativeBridge.bypassTrackFX = async (_id: string, _index: number, bypassed: boolean) => {
      qa.bypassed = bypassed;
      if (!bypassed) { qa.fault = 0; qa.changed(); }
      return true;
    };
  });
  await page.getByTitle("FX Chain", { exact: true }).first().click();
  await expect(page.getByRole("status", { name: "", exact: true }).filter({ hasText: "Audio fault" })).toHaveCount(0);
  await page.evaluate(() => { const qa = (window as any).__faultQA; qa.fault = 2; qa.changed(); });
  const badge = page.getByText("Audio fault", { exact: true });
  await expect(badge).toBeVisible();
  const slot = badge.locator("xpath=ancestor::div[contains(@class,'fx-slot-item')]");
  expect(await slot.evaluate(element => {
    const box = element.getBoundingClientRect();
    return [...element.querySelectorAll('button, input, [role="status"]')].every(control => {
      const bounds = control.getBoundingClientRect();
      return bounds.left >= box.left && bounds.right <= box.right + 1;
    });
  })).toBe(true);
  await page.screenshot({ path: "../output/playwright/processor-fault-review.png", animations: "disabled" });
  await page.getByRole("checkbox", { name: "Bypass Long-named third-party processor safety fixture", exact: true }).click();
  await page.getByRole("checkbox", { name: "Enable Long-named third-party processor safety fixture", exact: true }).click();
  await expect(badge).toHaveCount(0);
});

for (const workflow of ["variation", "inpaint-selection", "continue-clip"] as const) {
  test(`Stable Audio ${workflow} form preserves source coordinates and cancellation ownership`, async ({ page }) => {
    await page.evaluate(({ workflow }) => {
      const { useDAWStore, nativeBridge } = window.__aiWorkflow;
      const qa = { request: null as any, imports: 0, release: null as null | (() => void) };
      (window as any).__aiSourceReview = qa;
      nativeBridge.startAIGeneration = async (...args: unknown[]) => { qa.request = args; return { started: true, requestId: "source-edit" }; };
      nativeBridge.getAIGenerationProgress = async () => {
        await new Promise<void>(resolve => { qa.release = resolve; });
        return { state: "done", requestId: "source-edit", outputFile: "cancelled-source.wav" };
      };
      nativeBridge.cancelAIGeneration = async () => true;
      useDAWStore.setState(state => ({
        tracks: state.tracks.map(track => track.id !== "audio-ui-test" ? track : { ...track, clips: [{
          id: "source-edit-clip", color: track.color, name: "Bass DI", filePath: "C:/fixture/source.wav", startTime: 10, offset: 2,
          duration: 4, sourceLength: 12, sampleRate: 48000, volumeDB: 0, fadeIn: 0, fadeOut: 0,
        }] }),
        timeSelection: { start: 12, end: 13 },
        addGeneratedSourceAudioClip: async () => { ++qa.imports; },
      }));
      useDAWStore.getState().openAIClipGeneration("audio-ui-test", "source-edit-clip", workflow, "stable-audio-3-medium");
    }, { workflow });
    await expect(page.getByRole("dialog")).toBeVisible();
    await expect(page.getByRole("option", { name: "MiniMax Music 3" })).toHaveCount(0);
    await page.getByRole("button", { name: "Generate", exact: true }).click();
    await expect.poll(() => page.evaluate(() => Boolean((window as any).__aiSourceReview.release))).toBe(true);
    const request = await page.evaluate(() => (window as any).__aiSourceReview.request);
    expect(request.slice(0, 3)).toEqual(["audio-ui-test", "stable-audio-3-medium", workflow]);
    expect(request[3].source).toMatchObject({ clipOffset: 2, clipDuration: 4 });
    if (workflow === "inpaint-selection") expect(request[3].source.inpaintRange).toEqual({ start: 2, end: 3 });
    await page.getByRole("button", { name: /Cancel/, exact: false }).last().click();
    await page.evaluate(() => (window as any).__aiSourceReview.release?.());
    await expect(page.getByRole("button", { name: "Generate", exact: true })).toBeVisible();
    expect(await page.evaluate(() => (window as any).__aiSourceReview.imports)).toBe(0);
  });
}

for (const [modelId, title, button] of [
  ["ace-step-v15-xl-turbo", "ACE-Step 1.5 XL Turbo", "Set Up ACE-Step"],
  ["stable-audio-3-medium", "Stable Audio 3 Medium", "Set Up Stable Audio 3"],
  ["minimax-music-3", "MiniMax Music 3", "Set Up MiniMax"],
]) {
  test(`setup from ${modelId} keeps the requested model`, async ({ page }) => {
    await page.evaluate(() => {
      const { useDAWStore } = window.__aiWorkflow;
      const current = useDAWStore.getState();
      useDAWStore.setState({ aiToolsStatus: { ...current.aiToolsStatus,
        installInProgress: false, musicGenerationReady: false,
        musicModels: {}, features: { ...current.aiToolsStatus.features,
          audioGeneration: { id: "audioGeneration", label: "Audio Generation", ready: false, compatible: true } },
      }, refreshAiToolsStatus: async () => useDAWStore.getState().aiToolsStatus });
    });
    await page.locator('[data-qa="ai-track-header"]').getByRole("button", { name: "Open AI generation parameters" }).click();
    await page.getByLabel("Model", { exact: true }).selectOption(modelId);
    await page.getByRole("button", { name: button, exact: true }).first().click();
    await expect(page.getByRole("dialog").filter({ has: page.getByText("AI Tools Setup", { exact: true }) })
      .getByRole("heading", { name: title, exact: true })).toBeVisible();
  });
}

test("a missing Flash model opens the shared installer and returns to the generation editor", async ({ page }) => {
  await page.evaluate(() => {
    const { nativeBridge } = window.__aiWorkflow;
    (window as any).__flashActions = [];
    nativeBridge.manageAceMusic = async (action: string) => {
      (window as any).__flashActions.push(action);
      return { state: "missing", root: "D:/models/Flash", installed: false, message: "" };
    };
    nativeBridge.getAIGenerationPreflight = async () => ({ status: "unavailable", offline: true, notes: [], memory: [] });
  });
  await page.locator('[data-qa="ai-track-header"]').getByRole("button", { name: "Open AI generation parameters" }).click();
  const editor = page.getByRole("dialog", { name: "AI Generation", exact: true });
  const model = editor.getByLabel("Model", { exact: true });
  await model.selectOption("ace-music-v1-flash");
  const flash = editor.getByRole("region", { name: "Flash connection" });
  await expect(flash.getByRole("button", { name: "Install and start" })).toHaveCount(0);
  await flash.getByRole("button", { name: "Open AI Tools Setup" }).click();
  const setup = page.getByRole("dialog", { name: "AI Tools Setup" });
  await expect(setup.locator("aside [aria-pressed=true]")).toContainText("ACE Music V1 Flash");
  await expect(setup.getByRole("button", { name: "Install and start" })).toBeDisabled();
  await setup.getByRole("button", { name: "Close", exact: true }).last().click();
  await expect(model).toHaveValue("ace-music-v1-flash");
  expect(await page.evaluate(() => (window as any).__flashActions)).not.toContain("install");
});

test("the Python download prompt clears once a compatible interpreter is detected", async ({ page }) => {
  await page.evaluate(() => {
    const { useDAWStore, nativeBridge } = window.__aiWorkflow;
    const status = { ...useDAWStore.getState().aiToolsStatus, state: "pythonMissing" as const,
      features: {}, requiresExternalPython: true, pythonDetected: false };
    nativeBridge.getAiToolsStatus = async () => status;
    nativeBridge.refreshAiToolsStatus = async () => status;
    useDAWStore.setState({ aiToolsStatus: status });
  });
  await page.getByRole("button", { name: "AI Tools", exact: true }).click();
  const setup = page.getByRole("dialog", { name: "AI Tools Setup" });
  const download = setup.getByRole("button", { name: "Download Python" });
  await expect(download).toBeVisible();
  await expect(setup.getByRole("button", { name: "Install BS-RoFormer SW" })).toBeDisabled();
  await page.evaluate(() => {
    const { useDAWStore } = window.__aiWorkflow;
    useDAWStore.setState(state => ({ aiToolsStatus: { ...state.aiToolsStatus, state: "runtimeMissing", pythonDetected: true } }));
  });
  await expect(download).toHaveCount(0);
  await expect(setup.getByRole("button", { name: "Install BS-RoFormer SW" })).toBeEnabled();
});

test("ACE-Step Original uses unified memory on supported Metal hosts and INT8 stays disabled", async ({ page }) => {
  await page.evaluate(() => {
    const { useDAWStore, nativeBridge } = window.__aiWorkflow;
    const status = { ...useDAWStore.getState().aiToolsStatus, state: "checking" as const, features: {}, installerAvailable: true,
      hardware: { platform: "darwin", gpuBackend: "mps", systemRamMb: 16384, audioGenerationGpuSupported: true } };
    nativeBridge.getAiToolsStatus = async () => status;
    nativeBridge.refreshAiToolsStatus = async () => status;
    useDAWStore.setState({ aiToolsStatus: status });
  });
  await page.getByRole("button", { name: "AI Tools", exact: true }).click();
  const setup = page.getByRole("dialog", { name: "AI Tools Setup" });
  await setup.locator("aside").getByRole("button", { name: /ACE-Step/ }).click();
  const install = setup.getByRole("button", { name: "Install ACE-Step" });
  await expect(setup.getByRole("button", { name: /Checking local AI/ }).last()).toBeDisabled();
  await expect(install).toHaveCount(0);
  await page.evaluate(() => {
    const { useDAWStore } = window.__aiWorkflow;
    useDAWStore.setState(({ aiToolsStatus }) => ({ aiToolsStatus: { ...aiToolsStatus, state: "modelMissing" } }));
  });
  await expect(install).toBeEnabled();
  await expect(setup.getByRole("option", { name: /INT8/ })).toBeDisabled();
  await page.evaluate(() => {
    const { useDAWStore } = window.__aiWorkflow;
    useDAWStore.setState(({ aiToolsStatus }) => ({
      aiToolsStatus: { ...aiToolsStatus, hardware: { ...aiToolsStatus.hardware, systemRamMb: 8192 } },
    }));
  });
  await expect(install).toBeDisabled();
});

test("the toolbar shows the full model catalog and prevents incompatible installs", async ({ page }) => {
  await page.evaluate(() => {
    const { useDAWStore, nativeBridge } = window.__aiWorkflow;
    const status = { ...useDAWStore.getState().aiToolsStatus, available: false,
      features: { stemSeparation: { ready: false, compatible: false, blockReason: "Test system lacks RAM" } } };
    nativeBridge.getAiToolsStatus = async () => status;
    nativeBridge.refreshAiToolsStatus = async () => status;
    useDAWStore.setState({ aiToolsStatus: status as AiToolsStatus });
  });
  await page.getByRole("button", { name: "AI Tools", exact: true }).click();
  const setup = page.getByRole("dialog", { name: "AI Tools Setup" });
  const nav = setup.locator("aside");
  for (const text of ["BS-RoFormer SW", "ACE-Step", "Stable Audio", "Flash", "MiniMax", "Qwen3-TTS",
    "IndicF5", "BanglaBox", "VoiceDesign", "Stock voices", "Whisper", "OPUS", "M2M100"]) {
    await expect(nav).toContainText(text);
  }
  await expect(nav.getByRole("button", { name: /BS-RoFormer SW/ })).toHaveAttribute("title", "Test system lacks RAM");
  await expect(setup.getByText("Hardware not supported")).toBeVisible();
  await expect(setup.getByRole("button", { name: "Install BS-RoFormer SW" })).toBeDisabled();
  await expect(nav).not.toContainText("TONE3000");
  await expect(nav).not.toContainText("NAM Rack");
  await nav.getByRole("button", { name: "Qwen3-TTS" }).click();
  await expect(setup.getByRole("heading", { name: "Qwen3-TTS" })).toBeVisible();
  await expect(setup.getByRole("button", { name: "Install BS-RoFormer SW" })).toHaveCount(0);
});
