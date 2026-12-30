import { expect, test, type Page } from "@playwright/test";

type RenderWindow = typeof window & {
  __renderCalls: unknown[];
  __renderImports: number;
  __renderFixture: {
    nativeBridge: typeof import("../src/services/NativeBridge").nativeBridge;
    useDAWStore: typeof import("../src/store/useDAWStore").useDAWStore;
    createDefaultTrack: typeof import("../src/store/useDAWStore").createDefaultTrack;
  };
};

interface RecordedRenderCall {
  source: string;
  startTime: number;
  endTime: number;
  filePath: string;
  format: string;
  bitDepth: number;
  includedClipIds?: string[];
}

async function installRenderRecorder(page: Page) {
  await page.evaluate(async () => {
    const bridgePath = "/src/services/NativeBridge.ts";
    const storePath = "/src/store/useDAWStore.ts";
    const [{ nativeBridge }, { createDefaultTrack, useDAWStore }] = await Promise.all([
      import(bridgePath), import(storePath),
    ]);
    const pageGlobal = window as RenderWindow;
    // Resolve imports before opening a dialog. Keep fixture updates synchronous
    // so Chromium never has to retain a pending evaluation through a re-render.
    pageGlobal.__renderFixture = { nativeBridge, createDefaultTrack, useDAWStore };
    pageGlobal.__renderCalls = [];
    pageGlobal.__renderFixture.nativeBridge.renderProject = async ({ signal: _signal, ...options }) => {
      pageGlobal.__renderCalls.push(structuredClone(options));
      return true;
    };
    pageGlobal.__renderFixture.nativeBridge.renderProjectWithDither = async ({ signal: _signal, ...options }) => {
      pageGlobal.__renderCalls.push(structuredClone(options));
      return true;
    };
  });
}

async function readRenderCalls(page: Page): Promise<RecordedRenderCall[]> {
  return page.evaluate(() => (
    window as typeof window & { __renderCalls: RecordedRenderCall[] }
  ).__renderCalls);
}

test.beforeEach(async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto("/", { waitUntil: "domcontentloaded" });
  // Wait for the app to mount and complete the real first-run flow before
  // publishing the fixture. Startup can replace an earlier store snapshot.
  await page.getByLabel("Keyboard profile").selectOption("openstudio");
  await page.getByLabel("Mouse & scroll profile").selectOption("openstudio");
  const accept = page.getByRole("button", { name: "Use these profiles" });
  await accept.click();
  await expect(accept).toBeHidden();
  await installRenderRecorder(page);
});

test("selected-item MP3 export preserves selection and bitrate across the UI bridge", async ({ page }) => {
  await page.evaluate(() => {
    const { createDefaultTrack, useDAWStore } = (window as RenderWindow).__renderFixture;
    const current = useDAWStore.getState();
    const track = createDefaultTrack("audio-track", "Audio");
    track.clips = [{
      id: "selected-audio-clip",
      filePath: "C:\\Audio\\selected.wav",
      name: "Selected",
      startTime: 1,
      duration: 2,
      offset: 0,
      color: "#336699",
      volumeDB: 0,
      fadeIn: 0,
      fadeOut: 0,
      sampleRate: 44100,
    }];
    useDAWStore.setState({
      tracks: [track],
      selectedClipIds: ["selected-audio-clip"],
      projectName: "Selected Export",
      syncClipsWithBackend: async () => undefined,
      renderDialogOptions: {
        ...current.renderDialogOptions,
        source: "selected_items",
        bounds: "custom",
        startTime: 1,
        endTime: 3,
        directory: "C:\\Exports",
        fileName: "$project",
        format: "mp3",
        mp3Bitrate: 192,
        addTail: false,
      },
      showRenderModal: true,
    });
  });

  await expect(page.getByText("Render to File", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Render 1 file" }).click();
  await expect.poll(() => readRenderCalls(page)).toHaveLength(1);
  await expect(page.getByText("Render successful: 1 file saved.", { exact: true })).toBeVisible();
  await expect(page.getByText("Render to File", { exact: true })).toBeHidden();
  await expect(page.getByText("Render successful: 1 file saved.", { exact: true })).toBeVisible();
  const [call] = await readRenderCalls(page);
  expect(call).toMatchObject({
    source: "selected_items",
    startTime: 1,
    endTime: 3,
    format: "mp3",
    bitDepth: 192,
    includedClipIds: ["selected-audio-clip"],
  });
});

test("stem-by-region exports reserve unique paths and report the complete job count", async ({ page }) => {
  await page.evaluate(() => {
    const { createDefaultTrack, useDAWStore } = (window as RenderWindow).__renderFixture;
    const current = useDAWStore.getState();
    useDAWStore.setState({
      tracks: [
        createDefaultTrack("track-a", "Guitar"),
        createDefaultTrack("track-b", "Bass"),
      ],
      regions: [
        { id: "region-a", name: "Verse", startTime: 0, endTime: 2, color: "#123456" },
        { id: "region-b", name: "Chorus", startTime: 2, endTime: 4, color: "#654321" },
      ],
      projectName: "Collision Test",
      syncClipsWithBackend: async () => undefined,
      renderDialogOptions: {
        ...current.renderDialogOptions,
        source: "stems",
        bounds: "project_regions",
        startTime: 0,
        endTime: 4,
        directory: "C:\\Exports",
        fileName: "$project",
        format: "wav",
        addTail: false,
      },
      showRenderModal: true,
    });
  });

  await expect(page.getByRole("button", { name: "Render 6 files" })).toBeVisible();
  await page.getByRole("button", { name: "Render 6 files" }).click();
  await expect.poll(() => readRenderCalls(page)).toHaveLength(6);
  await expect(page.getByText("Render successful: 6 files saved.", { exact: true })).toBeVisible();

  const calls = await readRenderCalls(page);
  expect(new Set(calls.map((call) => call.filePath.toLocaleLowerCase())).size).toBe(6);
  expect(calls.map((call) => call.source)).toEqual([
    "master",
    "stem:track-a",
    "stem:track-b",
    "master",
    "stem:track-a",
    "stem:track-b",
  ]);
  expect(calls.map(({ startTime, endTime }) => [startTime, endTime])).toEqual([
    [0, 2], [0, 2], [0, 2],
    [2, 4], [2, 4], [2, 4],
  ]);
});

test("secondary output repeats the exact source and range with its own codec settings", async ({ page }) => {
  await page.evaluate(() => {
    const { useDAWStore } = (window as RenderWindow).__renderFixture;
    const current = useDAWStore.getState();
    useDAWStore.setState({
      projectName: "Dual Format",
      syncClipsWithBackend: async () => undefined,
      secondaryOutputEnabled: true,
      secondaryOutputFormat: "mp3",
      secondaryOutputBitDepth: 24,
      renderDialogOptions: {
        ...current.renderDialogOptions,
        source: "master",
        bounds: "custom",
        startTime: 2,
        endTime: 5,
        directory: "C:\\Exports",
        fileName: "$project",
        format: "wav",
        bitDepth: 24,
        mp3Bitrate: 256,
        addTail: false,
      },
      showRenderModal: true,
    });
  });

  await page.getByRole("button", { name: "Render 2 files" }).click();
  await expect.poll(() => readRenderCalls(page)).toHaveLength(2);
  const [primary, secondary] = await readRenderCalls(page);
  expect(primary).toMatchObject({
    source: "master",
    startTime: 2,
    endTime: 5,
    format: "wav",
    bitDepth: 24,
  });
  expect(secondary).toMatchObject({
    source: "master",
    startTime: 2,
    endTime: 5,
    format: "mp3",
    bitDepth: 256,
  });
  expect(primary.filePath).toMatch(/\.wav$/i);
  expect(secondary.filePath).toMatch(/\.mp3$/i);
});

test("region matrix preserves MP3 bitrate and distinct output planning", async ({ page }) => {
  await page.evaluate(() => {
    const { createDefaultTrack, useDAWStore } = (window as RenderWindow).__renderFixture;
    useDAWStore.setState({
      tracks: [
        createDefaultTrack("matrix-a", "Guitar"),
        createDefaultTrack("matrix-b", "Bass"),
      ],
      regions: [
        { id: "matrix-region-a", name: "Verse", startTime: 0, endTime: 1, color: "#123456" },
        { id: "matrix-region-b", name: "Chorus", startTime: 1, endTime: 2, color: "#654321" },
      ],
      projectName: "Matrix Export",
      syncClipsWithBackend: async () => undefined,
      showRegionRenderMatrix: true,
    });
  });

  await expect(page.getByText("Region Render Matrix", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Select All" }).click();
  await page.getByRole("textbox", { name: "Directory", exact: true }).fill("C:\\Exports");
  await page.getByRole("combobox", { name: "Format", exact: true }).selectOption("mp3");
  await page.getByRole("combobox", { name: "Bitrate", exact: true }).selectOption("192");
  await page.getByRole("button", { name: "Render 4 files" }).click();
  await expect.poll(() => readRenderCalls(page)).toHaveLength(4);

  const calls = await readRenderCalls(page);
  expect(calls.every((call) => call.format === "mp3" && call.bitDepth === 192)).toBe(true);
  expect(new Set(calls.map((call) => call.filePath.toLocaleLowerCase())).size).toBe(4);
});

test("region matrix surfaces a native render rejection instead of showing completion", async ({ page }) => {
  await page.evaluate(() => {
    const { nativeBridge, createDefaultTrack, useDAWStore } = (window as RenderWindow).__renderFixture;
    nativeBridge.renderProject = async (options) => {
      (window as RenderWindow).__renderCalls.push(structuredClone(options));
      return false;
    };
    useDAWStore.setState({
      tracks: [createDefaultTrack("failed-matrix-track", "Guitar")],
      regions: [{
        id: "failed-matrix-region",
        name: "Verse",
        startTime: 0,
        endTime: 1,
        color: "#123456",
      }],
      syncClipsWithBackend: async () => undefined,
      showRegionRenderMatrix: true,
    });
  });

  await page.getByRole("button", { name: "Select All" }).click();
  await page.getByRole("textbox", { name: "Directory", exact: true }).fill("C:\\Exports");
  await page.getByRole("button", { name: "Render 1 file" }).click();
  const rejection = page.getByRole("dialog", { name: "OpenStudio", exact: true });
  await expect(rejection).toContainText("Audio engine rejected");
  await rejection.getByRole("button", { name: "OK", exact: true }).click();
  await expect(rejection).toBeHidden();
  await expect(page.getByText("Region Render Matrix", { exact: true })).toBeVisible();
});

test("cancelling clip preparation starts no output and keeps the Render dialog open", async ({ page }) => {
  await page.evaluate(() => {
    const { useDAWStore } = (window as RenderWindow).__renderFixture;
    const testWindow = window as Window & { finishRenderSync?: () => void };
    useDAWStore.setState({
      syncClipsWithBackend: () => new Promise<void>(resolve => { testWindow.finishRenderSync = resolve; }),
      renderDialogOptions: {
        ...useDAWStore.getState().renderDialogOptions,
        source: "master", bounds: "custom", startTime: 0, endTime: 2,
        directory: "C:\\Exports", fileName: "cancel-preparation", format: "wav",
      },
      showRenderModal: true,
    });
  });
  await page.getByRole("button", { name: "Render 1 file" }).click();
  await page.waitForFunction(() => !!(window as Window & { finishRenderSync?: () => void }).finishRenderSync);
  await page.getByRole("button", { name: "Cancel render", exact: true }).click();
  await expect(page.getByText("Cancelling render…", { exact: true })).toBeVisible();
  await page.evaluate(() => (window as Window & { finishRenderSync?: () => void }).finishRenderSync?.());
  await expect(page.getByText("Render cancelled.", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Render 1 file" })).toBeEnabled();
  expect(await readRenderCalls(page)).toHaveLength(0);
});

for (const publishWon of [false, true]) {
  test(`cancel during secondary output ${publishWon ? "keeps the finishing file" : "keeps only the primary"}`, async ({ page }) => {
    await page.evaluate((finished) => {
      const { nativeBridge, useDAWStore } = (window as RenderWindow).__renderFixture;
      const testWindow = window as RenderWindow;
      testWindow.__renderImports = 0;
      nativeBridge.importMediaFile = async () => {
        testWindow.__renderImports++;
        throw new Error("Cancelled exports must not import media");
      };
      nativeBridge.renderProject = async ({ signal, ...options }) => {
        testWindow.__renderCalls.push(structuredClone(options));
        if (options.format === "wav") return true;
        return new Promise(resolve => signal!.addEventListener("abort", () => resolve(finished), { once: true }));
      };
      useDAWStore.setState({
        secondaryOutputEnabled: true,
        secondaryOutputFormat: "flac",
        secondaryOutputBitDepth: 24,
        addToProjectAfterRender: true,
        syncClipsWithBackend: async () => undefined,
        renderDialogOptions: {
          ...useDAWStore.getState().renderDialogOptions,
          source: "master", bounds: "custom", startTime: 0, endTime: 2,
          directory: "C:\\Exports", fileName: "cancel-secondary", format: "wav", dither: false,
        },
        showRenderModal: true,
      });
    }, publishWon);
    await page.getByRole("button", { name: "Render 2 files" }).click();
    await expect.poll(() => readRenderCalls(page)).toHaveLength(2);
    await page.getByRole("button", { name: "Cancel render", exact: true }).click();
    await expect(page.getByText(publishWon ? "Render cancelled. 2 completed files kept." : "Render cancelled. 1 completed file kept.", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Render 2 files" })).toBeEnabled();
    expect(await page.evaluate(() => (window as RenderWindow).__renderImports)).toBe(0);
  });
}
