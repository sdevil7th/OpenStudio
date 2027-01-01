import { expect, test, type Page } from "@playwright/test";
import type { createDefaultTrack, useDAWStore } from "../src/store/useDAWStore";
import type { nativeBridge } from "../src/services/NativeBridge";
import type {} from "./support/interactionFixtureTypes";
import { primaryModifier } from "./support/platformInput";

interface PeakRequest {
  trackId: string;
  samplesPerPixel: number;
  numPixels: number;
  startSample: number;
  zoom: number;
  scrollX: number;
  completed: boolean;
}
interface RecordingZoomFixture {
  store: typeof useDAWStore;
  requests: PeakRequest[];
  hold: boolean;
  pending: number;
  maxPending: number;
  timeUpdates: number;
  anchorX: number | null;
  press: { zoom: number; scrollX: number; time: number } | null;
  publications: { zoom: number; scrollX: number }[];
  release: () => void;
  cleanup: () => void;
}
declare global {
  interface Window {
    __recordingZoomIntegration: RecordingZoomFixture;
    __recordingZoomModules: {
      store: typeof useDAWStore;
      createDefaultTrack: typeof createDefaultTrack;
      nativeBridge: typeof nativeBridge;
    };
  }
}

const SAMPLE_RATE = 44100;
const TRACK_COLORS = ["#4361ee", "#4cc9f0"];
const paint = (page: Page) => page.evaluate(() => new Promise<void>(resolve => {
  requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
}));

async function ready(page: Page) {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.addInitScript(() => {
    localStorage.setItem("openstudio.inputProfiles.v1", JSON.stringify({
      schemaVersion: 1, keyboardProfileId: "openstudio", mouseProfileId: "openstudio", onboardingSeen: true,
    }));
    localStorage.setItem("openstudio_essentialControlsDismissed", "true");
  });
  await page.goto("/?platform=windows&windowChrome=native");
  await expect(page.getByText("Starting OpenStudio...", { exact: true })).toBeHidden();
  await expect(page.getByRole("contentinfo", { name: "Transport controls" })).toBeVisible();
  // Use App's exact module URLs so the fixture shares its store/bridge. Load
  // them through a document-owned module script: dynamic import inside a CDP
  // evaluation can lose its pending Promise to Chromium garbage collection.
  const appResponse = await page.request.get("/src/App.tsx");
  expect(appResponse.ok()).toBe(true);
  const source = await appResponse.text();
  const storeUrl = source.match(/from "([^"]*useDAWStore\.ts[^"]*)"/)?.[1];
  const bridgeUrl = source.match(/from "([^"]*NativeBridge\.ts[^"]*)"/)?.[1];
  if (!storeUrl || !bridgeUrl) throw new Error("App store/bridge imports were not found");
  await page.addScriptTag({ type: "module", content: `
    import { useDAWStore as store, createDefaultTrack } from ${JSON.stringify(storeUrl)};
    import { nativeBridge } from ${JSON.stringify(bridgeUrl)};
    window.__recordingZoomModules = { store, createDefaultTrack, nativeBridge };
  ` });
  await page.waitForFunction(() => Boolean(window.__recordingZoomModules));
  await page.evaluate(() => {
    const { store, createDefaultTrack, nativeBridge } = window.__recordingZoomModules;
    const originalPeaks = nativeBridge.getRecordingPeaks;
    let releasePending: (() => void) | undefined;
    let serial = Promise.resolve();
    const fixture: RecordingZoomFixture = {
      store, requests: [], hold: false, pending: 0, maxPending: 0, timeUpdates: 0,
      anchorX: null, press: null, publications: [], release: () => releasePending?.(), cleanup: () => {},
    };
    window.__recordingZoomIntegration = fixture;
    nativeBridge.getRecordingPeaks = (trackId, samplesPerPixel, numPixels, startSample = 0) => {
      const state = store.getState();
      const clipStart = state.recordingClips.find(clip => clip.trackId === trackId)?.startTime ?? 0;
      const availableSamples = Math.floor((state.transport.currentTime - clipStart) * 44100);
      const request: PeakRequest = {
        trackId, samplesPerPixel, numPixels, startSample, zoom: state.pixelsPerSecond,
        scrollX: state.scrollX, completed: false,
      };
      fixture.requests.push(request);
      fixture.maxPending = Math.max(fixture.maxPending, ++fixture.pending);
      // Model a serial native boundary. A response already in progress may
      // contain valid old samples even after the UI has stopped recording.
      const response = serial.then(async () => {
        if (fixture.hold) await new Promise<void>(resolve => {
          releasePending = () => { releasePending = undefined; resolve(); };
        });
        const count = Math.max(0, Math.min(numPixels, 8192,
          Math.floor((availableSamples - startSample) / samplesPerPixel)));
        const peaks = Array.from({ length: count }, (_, index) => {
          const amplitude = 0.25 + ((Math.floor(startSample / samplesPerPixel) + index) % 8) * 0.025;
          return { channels: [{ min: -amplitude, max: amplitude }] };
        });
        request.completed = true;
        fixture.pending -= 1;
        return peaks;
      });
      serial = response.then(() => undefined);
      return response;
    };
    const unsubscribe = store.subscribe((state, previous) => {
      if (state.transport.currentTime !== previous.transport.currentTime) fixture.timeUpdates += 1;
      if (fixture.anchorX !== null && (state.pixelsPerSecond !== previous.pixelsPerSecond || state.scrollX !== previous.scrollX))
        fixture.publications.push({ zoom: state.pixelsPerSecond, scrollX: state.scrollX });
    });
    // Observe the actual press-to-release interval, including queued follow work
    // before vertical intent locks. Driver delays outside it are unrelated.
    const observePress = (event: MouseEvent) => {
      const canvas = event.target;
      if (event.button !== 0 || !(canvas instanceof HTMLCanvasElement)
        || !canvas.closest(".workspace-sticky-ruler")) return;
      const state = store.getState();
      fixture.press = { zoom: state.pixelsPerSecond, scrollX: state.scrollX, time: state.transport.currentTime };
      fixture.anchorX = event.clientX - canvas.getBoundingClientRect().left;
      fixture.publications = [];
    };
    const finishObservation = () => { fixture.anchorX = null; };
    window.addEventListener("mousedown", observePress, true);
    // Production window handlers are already registered and flush the final
    // transform before these listeners end observation.
    window.addEventListener("mouseup", finishObservation);
    window.addEventListener("pointercancel", finishObservation);
    window.addEventListener("blur", finishObservation);
    fixture.cleanup = () => {
      window.removeEventListener("mousedown", observePress, true);
      window.removeEventListener("mouseup", finishObservation);
      window.removeEventListener("pointercancel", finishObservation);
      window.removeEventListener("blur", finishObservation);
      store.setState({ recordingClips: [], recordSession: null,
        transport: { ...store.getState().transport, isPlaying: false, isRecording: false } });
      fixture.hold = false;
      fixture.release();
      unsubscribe();
      nativeBridge.getRecordingPeaks = originalPeaks;
    };
    const first = createDefaultTrack("record-zoom-a", "Recording A", "#4361ee", "audio", []);
    const second = createDefaultTrack("record-zoom-b", "Recording B", "#4cc9f0", "audio", [first]);
    first.armed = second.armed = true;
    store.setState({
      tracks: [first, second], selectedTrackId: first.id, selectedTrackIds: [first.id],
      selectedClipIds: [], selectedClipId: null, showMixer: false, showGettingStarted: false,
      showPianoRoll: false, showPitchEditor: false, showPreferences: false, showSettings: false,
      inputProfileOnboardingSeen: true, keyboardShortcutProfileId: "openstudio", customShortcuts: {},
      pixelsPerSecond: 100, scrollX: 55000, scrollY: 0, snapEnabled: false, autoBackupEnabled: false,
      autoScrollDuringPlayback: true, playheadStopBehavior: "stop-in-place",
      mouseBehaviorProfileId: "openstudio", mouseModifiers: {}, timeSelection: null,
      projectRange: { start: 0, end: 600 },
      recordingClips: [{ trackId: first.id, startTime: 0 }, { trackId: second.id, startTime: 0 }],
      recordSession: { id: "recording-zoom-regression", startTime: 0, trackIds: [first.id, second.id] },
      transport: { ...store.getState().transport, currentTime: 556, isPlaying: true, isRecording: true, loopEnabled: false },
    });
    (document.activeElement as HTMLElement | null)?.blur();
  });
  await expect.poll(() => geometry(page).then(value => value.lines.length)).toBe(2);
}

async function geometry(page: Page) {
  return page.evaluate(() => {
    const state = window.__recordingZoomIntegration.store.getState();
    const stage = window.Konva.stages.find(candidate => candidate.height() > 50 && candidate.container().closest(".workspace"));
    const lines = stage?.find("Line").filter(node => node instanceof window.Konva.Line
      && node.closed() && node.opacity() === 0.8 && node.strokeWidth() === 0.5) ?? [];
    return {
      zoom: state.pixelsPerSecond, scrollX: state.scrollX, time: state.transport.currentTime,
      recording: state.transport.isRecording, range: state.projectRange,
      width: stage?.width() ?? 0,
      lines: lines.map(node => {
        const line = node as InstanceType<typeof window.Konva.Line>;
        const points = line.points();
        return { color: line.stroke(), firstX: points[0], secondX: points[2], pointCount: points.length };
      }),
    };
  });
}

async function holdNextRequest(page: Page) {
  await page.evaluate(() => { window.__recordingZoomIntegration.hold = true; });
  await expect.poll(() => page.evaluate(() => window.__recordingZoomIntegration.pending)).toBe(1);
  return page.evaluate(() => window.__recordingZoomIntegration.requests.length);
}

async function expectBoundedPreviewProgress(page: Page, before: number, since: number) {
  await expect.poll(() => page.evaluate(() => window.__recordingZoomIntegration.requests.length)).toBeGreaterThan(before);
  const current = await page.evaluate(() => ({
    count: window.__recordingZoomIntegration.requests.length,
    maxPending: window.__recordingZoomIntegration.maxPending, now: performance.now(),
  }));
  expect(current.count - before).toBeLessThanOrEqual(Math.ceil((current.now - since) / 250) * 2 + 4);
  expect(current.maxPending).toBe(1);
}

async function dragRuler(page: Page, dy: number, dx = 0) {
  const bounds = await page.locator(".workspace-sticky-ruler canvas").first().boundingBox();
  if (!bounds) throw new Error("Visible workspace ruler is missing");
  const x = Math.min(350, bounds.width / 2);
  await page.mouse.move(bounds.x + x, bounds.y + 18);
  await page.mouse.down();
  for (let step = 1; step <= 6; step += 1) {
    await page.mouse.move(bounds.x + x + dx * step / 6, bounds.y + 18 + dy * step / 6);
    await paint(page);
  }
  await page.mouse.up();
  await paint(page);
  const { before, publications } = await page.evaluate(() => {
    const fixture = window.__recordingZoomIntegration;
    if (!fixture.press) throw new Error("Ruler press was not observed");
    return { before: fixture.press, publications: fixture.publications };
  });
  return { before, after: await geometry(page), publications, anchorX: x };
}

test.afterEach(async ({ page }) => {
  await page.evaluate(() => window.__recordingZoomIntegration?.cleanup());
});

test("live waveforms keep updating during sustained scrolling and modifier zoom", async ({ page }) => {
  test.setTimeout(45000);
  await page.clock.install();
  await ready(page);
  await page.evaluate(() => {
    const { store, createDefaultTrack } = window.__recordingZoomModules;
    store.setState({ autoScrollDuringPlayback: false,
      tracks: [...store.getState().tracks, ...Array.from({ length: 12 }, (_, i) =>
        createDefaultTrack(`live-scroll-${i}`, `Scroll ${i}`, "#4361ee", "audio", []))] });
  });
  await paint(page);
  for (const modifier of [null, await primaryModifier(page), "Shift", "Alt"]) {
    await page.evaluate(() => {
      const store = window.__recordingZoomIntegration.store;
      store.setState({ pixelsPerSecond: 80, scrollX: (store.getState().transport.currentTime - 2) * 80 });
    });
    await paint(page);
    await page.mouse.move(850, 240);
    if (modifier) await page.keyboard.down(modifier);
    // Advance timers and animation frames in the same clock domain as the
    // 200 ms idle debounce. A stalled driver must not end a synthetic gesture.
    await page.clock.pauseAt(new Date(await page.evaluate(() => Date.now()) + 1000));
    try {
      const start = await page.evaluate(() => ({
        count: window.__recordingZoomIntegration.requests.length, time: performance.now(),
        real: new PerformanceMark("gesture-start").startTime,
      }));
      // Real time must advance even while the preview clock is paused.
      await new Promise(resolve => setTimeout(resolve, 15));
      const wheels: number[] = [];
      for (let n = 0; n < 32; n++) {
        const tick = await page.evaluate(({ modifier, n }) => {
          const target = document.elementFromPoint(850, 240);
          const workspace = target?.closest<HTMLElement>(".workspace");
          if (!target || !workspace) throw new Error("Recording viewport is missing");
          const f = window.__recordingZoomIntegration;
          const deltaY = n % 2 ? 20 : -20;
          const event = new WheelEvent("wheel", { bubbles: true, cancelable: true,
            clientX: 850, clientY: 240, deltaY, ctrlKey: modifier === "Control",
            metaKey: modifier === "Meta", shiftKey: modifier === "Shift", altKey: modifier === "Alt" });
          const time = performance.now();
          const real = new PerformanceMark("before-wheel").startTime;
          target.dispatchEvent(event);
          if (modifier === null) workspace.scrollTop += deltaY;
          f.store.getState().setCurrentTime(f.store.getState().transport.currentTime + 0.05);
          // Playwright replaces Event.timeStamp. Native marks retain Chromium's
          // monotonic clock, independent of the synthetic timer schedule.
          return { time, real, dispatch: new PerformanceMark("after-wheel").startTime - real };
        }, { modifier, n });
        if (n === 0) {
          expect(tick.time).toBe(start.time);
          expect(tick.real).toBeGreaterThan(start.real);
        }
        expect(tick.dispatch).toBeGreaterThanOrEqual(0);
        expect(tick.dispatch, "synchronous wheel handling").toBeLessThan(200);
        wheels.push(tick.time);
        await page.clock.runFor(45);
      }
      const during = await page.evaluate(({ start, wheels }) => {
        const f = window.__recordingZoomIntegration;
        const now = performance.now();
        const maxWheelGap = Math.max(...wheels.map((time, i) => (wheels[i + 1] ?? now) - time));
        return { requests: f.requests.slice(start.count), elapsed: now - start.time,
          maxPending: f.maxPending, recording: f.store.getState().transport.isRecording, maxWheelGap };
      }, { start, wheels });
      expect(during.elapsed).toBe(32 * 45);
      expect(during.maxWheelGap, "fixture must actually deliver a sustained gesture").toBeLessThan(200);
      for (const trackId of ["record-zoom-a", "record-zoom-b"])
        expect(during.requests.filter(request => request.trackId === trackId && request.completed).length,
          `${modifier ?? "plain"} live data for ${trackId}`).toBeGreaterThan(1);
      expect(during.requests.length).toBeLessThanOrEqual(Math.ceil(during.elapsed / 250) * 2 + 4);
      expect(during.maxPending).toBe(1);
      expect(during.recording).toBe(true);
    } finally {
      await page.clock.resume();
      if (modifier) await page.keyboard.up(modifier);
    }
  }
});

test("native vertical scrolling shares the queued zoom publication and preserves the latest horizontal view", async ({ page }) => {
  await ready(page);
  await page.evaluate(() => {
    const { store, createDefaultTrack } = window.__recordingZoomModules;
    store.setState({ autoScrollDuringPlayback: false,
      tracks: [...store.getState().tracks, ...Array.from({ length: 12 }, (_, i) =>
        createDefaultTrack(`scroll-${i}`, `Scroll ${i}`, "#4361ee", "audio", []))] });
  });
  await paint(page);
  const before = await geometry(page);
  const anchorX = 300;
  const modifier = await primaryModifier(page);
  const immediate = await page.locator(".timeline-container canvas").first().evaluate((element, { anchor, modifier }) => {
    const store = window.__recordingZoomIntegration.store;
    const workspace = element.closest(".workspace") as HTMLElement;
    const bounds = element.getBoundingClientRect();
    // A view command may publish after React's last commit, immediately before
    // native scrolling arrives. The scroll listener must read that newer view.
    const latestX = store.getState().scrollX + 137;
    store.setState({ scrollX: latestX });
    element.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true,
      ctrlKey: modifier === "Control", metaKey: modifier === "Meta", deltaY: -80, clientX: bounds.left + anchor, clientY: bounds.top + 20 }));
    workspace.scrollTop = 120;
    workspace.dispatchEvent(new Event("scroll"));
    workspace.scrollTop = 180;
    workspace.dispatchEvent(new Event("scroll"));
    return { latestX, scrollX: store.getState().scrollX, scrollY: store.getState().scrollY,
      nativeY: workspace.scrollTop };
  }, { anchor: anchorX, modifier });
  expect(immediate.nativeY).toBe(180);
  expect(immediate.scrollX).toBe(immediate.latestX);
  expect(immediate.scrollY).toBe(0);
  await paint(page);
  const after = await geometry(page);
  expect(after.zoom).toBeGreaterThan(before.zoom);
  expect((after.scrollX + anchorX) / after.zoom)
    .toBeCloseTo((immediate.latestX + anchorX) / before.zoom, 6);
  expect(await page.evaluate(() => window.__recordingZoomIntegration.store.getState().scrollY)).toBe(180);
});

test("View menu fits the full project after track controls and modifier zoom during recording", async ({ page }) => {
  await ready(page);
  const before = await geometry(page);
  const trackControls = page.getByRole("region", { name: "Track control panel", exact: true });
  await trackControls.getByRole("combobox").first().focus();
  await page.mouse.move(850, 240);
  const modifier = await primaryModifier(page);
  await page.keyboard.down(modifier);
  await page.mouse.wheel(0, -60);
  await page.keyboard.up(modifier);
  await paint(page);
  await page.getByRole("menuitem", { name: "View menu", exact: true }).click();
  await page.getByRole("menuitem", { name: "Zoom to Full Project", exact: true }).click();
  await expect.poll(() => geometry(page).then(value => value.zoom)).toBeLessThan(3);
  await paint(page);
  const after = await geometry(page);
  expect(after.zoom).toBeLessThan(before.zoom);
  expect(after.scrollX).toBe(0);
  expect(after.recording).toBe(true);
  expect(after.lines).toHaveLength(2);
  expect(after.lines.every(line => line.pointCount >= 4)).toBe(true);
  // Following is allowed to resume once the normal manual-navigation grace
  // period ends; it must keep the requested project scale.
  await page.waitForTimeout(300);
  const resumed = await geometry(page);
  expect(resumed.zoom).toBe(after.zoom);
  expect(resumed.scrollX).toBeLessThan(resumed.width);
});

test("long two-track recording keeps ruler zoom bounded, anchored and sample-aligned", async ({ page }, testInfo) => {
  await ready(page);
  const callsAtHold = await holdNextRequest(page);
  const baseline = await geometry(page);
  const baselineRequests = await page.evaluate(() => window.__recordingZoomIntegration.requests.filter(request => request.completed));
  // The large downward gesture also pushes the live playhead beyond the usual
  // follow threshold; auto-follow must leave the active zoom anchor alone.
  for (const dy of [-36, 110, -24]) {
    const drag = await dragRuler(page, dy);
    expect(dy > 0 ? drag.after.zoom > drag.before.zoom : drag.after.zoom < drag.before.zoom).toBe(true);
    expect(drag.after.range).toEqual(baseline.range);
    expect(drag.publications.length).toBeGreaterThan(0);
    for (const publication of drag.publications)
      expect((publication.scrollX + drag.anchorX) / publication.zoom)
        .toBeCloseTo((drag.before.scrollX + drag.anchorX) / drag.before.zoom, 6);
    // Cached samples may be hidden while refreshing, but must never retain
    // pixel geometry from a previous zoom when they remain visible.
    for (const line of drag.after.lines) {
      const trackId = line.color === TRACK_COLORS[0] ? "record-zoom-a" : "record-zoom-b";
      const previous = [...baselineRequests].reverse().find(request => request.trackId === trackId);
      expect(previous).toBeDefined();
      const expectedSpacing = previous!.samplesPerPixel / SAMPLE_RATE * drag.after.zoom;
      expect(line.secondX - line.firstX).toBeCloseTo(expectedSpacing, 5);
      const bin = (line.firstX + drag.after.scrollX) / expectedSpacing;
      expect(bin).toBeCloseTo(Math.round(bin), 4);
      expect(line.pointCount).toBeLessThan((drag.after.width + 256) * 8);
    }
  }
  const beforeScroll = await geometry(page);
  await page.locator(".timeline-container").hover();
  await page.mouse.wheel(280, 0);
  await paint(page);
  await expect.poll(() => geometry(page).then(value => value.scrollX)).toBeGreaterThan(beforeScroll.scrollX);
  await expect.poll(() => geometry(page).then(value => value.time)).toBeGreaterThan(baseline.time);
  const pending = await page.evaluate(() => ({
    count: window.__recordingZoomIntegration.requests.length,
    maximum: window.__recordingZoomIntegration.maxPending,
    updates: window.__recordingZoomIntegration.timeUpdates,
  }));
  expect(pending.count).toBe(callsAtHold);
  expect(pending.maximum).toBe(1);
  expect(pending.updates).toBeGreaterThan(0);
  await page.evaluate(() => { const fixture = window.__recordingZoomIntegration; fixture.hold = false; fixture.release(); });
  await expect.poll(() => page.evaluate(() => window.__recordingZoomIntegration.requests.length)).toBeGreaterThan(callsAtHold);
  const requests = await page.evaluate(() => window.__recordingZoomIntegration.requests);
  for (const request of requests) {
    expect(request.startSample).toBeGreaterThan(0);
    expect(request.numPixels).toBeLessThanOrEqual(8192);
    expect(request.numPixels * request.samplesPerPixel / SAMPLE_RATE * request.zoom).toBeLessThan(baseline.width * 4 + 512);
  }
  await testInfo.attach("recording-zoom-boundary", { body: JSON.stringify({
    scope: "Browser interaction with a controlled serial peak service; native timing/audio are not asserted.",
    seededSeconds: 556, pending, requests,
  }, null, 2), contentType: "application/json" });
});

test("Stop retires pending recording peaks without issuing the old next-track request", async ({ page }) => {
  await ready(page);
  const callsAtHold = await holdNextRequest(page);
  await dragRuler(page, 35);
  await page.getByRole("contentinfo", { name: "Transport controls" })
    .getByRole("button", { name: "Stop", exact: true }).click();
  await expect.poll(() => geometry(page).then(value => value.recording)).toBe(false);
  await expect.poll(() => geometry(page).then(value => value.lines.length)).toBe(0);
  await page.evaluate(() => { const fixture = window.__recordingZoomIntegration; fixture.hold = false; fixture.release(); });
  await expect.poll(() => page.evaluate(() => window.__recordingZoomIntegration.pending)).toBe(0);
  await paint(page);
  expect(await page.evaluate(() => window.__recordingZoomIntegration.requests.length)).toBe(callsAtHold);
  expect((await geometry(page)).lines).toEqual([]);
});

test("horizontal ruler range selection remains usable while live peak service is pending", async ({ page }) => {
  await ready(page);
  const callsAtHold = await holdNextRequest(page);
  const drag = await dragRuler(page, 0, 90);
  expect(drag.after.zoom).toBe(drag.before.zoom);
  expect(drag.after.range.start).toBeCloseTo((drag.before.scrollX + drag.anchorX) / drag.before.zoom, 6);
  expect(drag.after.range.end).toBeCloseTo((drag.before.scrollX + drag.anchorX + 90) / drag.before.zoom, 6);
  expect(await page.evaluate(() => window.__recordingZoomIntegration.requests.length)).toBe(callsAtHold);
  await expect.poll(() => geometry(page).then(value => value.time)).toBeGreaterThan(drag.before.time);
});

for (const end of ["mouseup", "pointercancel", "blur"] as const) {
  test(`horizontal ruler drag blocks follow until ${end} without holding zoom`, async ({ page }) => {
    await ready(page);
    const box = await page.locator(".workspace-sticky-ruler canvas").first().boundingBox();
    if (!box) throw new Error("Visible workspace ruler is missing");
    const x = Math.min(350, box.width / 2);
    await page.mouse.move(box.x + x, box.y + 18);
    await page.mouse.down();
    await page.mouse.move(box.x + x + 30, box.y + 18);
    const press = await page.evaluate(() => window.__recordingZoomIntegration.press!);
    // Let the 200 ms zoom debounce expire and force the playhead out of view.
    const moved = await geometry(page);
    await expect.poll(() => geometry(page).then(v => v.time)).toBeGreaterThan(moved.time + 0.45);
    await page.evaluate(() => window.__recordingZoomIntegration.store.getState().setCurrentTime(590));
    await paint(page);
    await page.mouse.move(box.x + x + 90, box.y + 18);
    const held = await geometry(page);
    expect(held.time * press.zoom - press.scrollX).toBeGreaterThan(held.width);
    expect(held.range.start).toBeCloseTo((press.scrollX + x) / press.zoom, 6);
    expect(held.range.end).toBeCloseTo((press.scrollX + x + 90) / press.zoom, 6);
    expect(await page.evaluate(() => window.__recordingZoomIntegration.publications)).toEqual([]);
    expect(await page.evaluate(() => window.__recordingZoomIntegration.store.getState().isTimelineRulerZooming)).toBe(false);
    if (end !== "mouseup") await page.evaluate(type => window.dispatchEvent(new Event(type)), end);
    else await page.mouse.up();
    await expect.poll(() => geometry(page).then(v => v.scrollX)).toBeGreaterThan(press.scrollX);
    if (end !== "mouseup") await page.mouse.up();
  });
}

test("recording respects the automatic-scroll preference", async ({ page }) => {
  await ready(page);
  const before = await geometry(page);
  await page.evaluate(() => window.__recordingZoomIntegration.store.setState({
    autoScrollDuringPlayback: false, scrollX: 1000,
  }));
  await expect.poll(() => geometry(page).then(value => value.time)).toBeGreaterThan(before.time);
  await paint(page);
  expect((await geometry(page)).scrollX).toBe(1000);
  await page.evaluate(() => window.__recordingZoomIntegration.store.setState({ autoScrollDuringPlayback: true }));
  await expect.poll(() => geometry(page).then(value => value.scrollX)).toBeGreaterThan(1000);
});

for (const [surface, selector] of [
  ["sticky ruler", ".workspace-sticky-ruler canvas"],
  ["timeline body", ".timeline-container canvas"],
] as const) {
  test(`${surface} preserves zoom then pan when wheel modifiers change before a frame`, async ({ page }) => {
    await ready(page);
    await page.evaluate(() => window.__recordingZoomIntegration.store.setState({ autoScrollDuringPlayback: false }));
    await paint(page);
    const before = await geometry(page);
    const anchorX = 350;
    const panPixels = 96;
    const zoomModifier = await primaryModifier(page);
    // One synchronous browser task guarantees no animation frame can separate
    // these packets; real wheel handlers still resolve modifiers and route them.
    const prevented = await page.locator(selector).first().evaluate((element, { anchorX, panPixels, zoomModifier }) => {
      const bounds = element.getBoundingClientRect();
      const common = { bubbles: true, cancelable: true, deltaMode: 0,
        clientX: bounds.left + anchorX, clientY: bounds.top + 18 };
      const zoom = new WheelEvent("wheel", { ...common, deltaY: -80,
        ctrlKey: zoomModifier === "Control", metaKey: zoomModifier === "Meta" });
      const pan = new WheelEvent("wheel", { ...common, deltaX: panPixels });
      element.dispatchEvent(zoom);
      element.dispatchEvent(pan);
      return { zoom: zoom.defaultPrevented, pan: pan.defaultPrevented };
    }, { anchorX, panPixels, zoomModifier });
    await paint(page);
    const after = await geometry(page);
    expect(prevented).toEqual({ zoom: true, pan: true });
    expect(after.zoom).toBeGreaterThan(before.zoom);
    const anchoredScroll = (before.scrollX + anchorX) / before.zoom * after.zoom - anchorX;
    expect(after.scrollX).toBeCloseTo(anchoredScroll + panPixels, 6);
    expect(after.range).toEqual(before.range);
  });
}

for (const termination of ["vertical zoom", "mouseup", "pointercancel", "blur"] as const) {
  test(`pending ruler press protects its anchor and recovers after ${termination}`, async ({ page }) => {
    await ready(page);
    const callsAtHold = await holdNextRequest(page);
    const canvas = page.locator(".workspace-sticky-ruler canvas").first();
    const bounds = await canvas.boundingBox();
    if (!bounds) throw new Error("Visible workspace ruler is missing");
    const anchorX = Math.min(350, bounds.width / 2);
    await page.mouse.move(bounds.x + anchorX, bounds.y + 18);
    // Queue real automatic follow in the same input task, before the ruler
    // claims the press. Its pending RAF must not overwrite the pressed anchor.
    await canvas.evaluate(element => element.addEventListener("mousedown", () => {
      const store = window.__recordingZoomIntegration.store;
      store.getState().setCurrentTime(store.getState().transport.currentTime + 15);
    }, { capture: true, once: true }));
    await page.mouse.down();
    const pressed = await geometry(page);
    const press = await page.evaluate(() => window.__recordingZoomIntegration.press!);
    expect(pressed.time * press.zoom - press.scrollX).toBeGreaterThan(pressed.width);
    const releasedAt = await page.evaluate(() => {
      const fixture = window.__recordingZoomIntegration;
      fixture.hold = false;
      fixture.release();
      return performance.now();
    });
    await expect.poll(() => page.evaluate(() => window.__recordingZoomIntegration.pending)).toBe(0);
    // Wait for advancing transport, past the ordinary 200ms zoom idle period.
    await expect.poll(() => geometry(page).then(value => value.time)).toBeGreaterThan(pressed.time + 0.45);
    const pending = await geometry(page);
    expect(pending.zoom).toBe(press.zoom);
    expect(pending.scrollX).toBeCloseTo(press.scrollX, 6);
    await expectBoundedPreviewProgress(page, callsAtHold, releasedAt);

    if (termination === "vertical zoom") {
      await page.mouse.move(bounds.x + anchorX, bounds.y + 108);
      await paint(page);
      const zoomed = await geometry(page);
      expect(zoomed.zoom).toBeGreaterThan(press.zoom);
      expect((zoomed.scrollX + anchorX) / zoomed.zoom)
        .toBeCloseTo((press.scrollX + anchorX) / press.zoom, 6);
      const publications = await page.evaluate(() => window.__recordingZoomIntegration.publications);
      expect(publications.length).toBeGreaterThan(0);
      for (const publication of publications)
        expect((publication.scrollX + anchorX) / publication.zoom)
          .toBeCloseTo((press.scrollX + anchorX) / press.zoom, 6);
    } else if (termination !== "mouseup") {
      await page.evaluate(event => window.dispatchEvent(new Event(event)), termination);
    }
    await page.mouse.up();
    expect(await page.evaluate(() => window.__recordingZoomIntegration.store.getState().isTimelineRulerZooming)).toBe(false);
    const released = await geometry(page);
    // A click can seek inside the viewport; move transport past its right edge
    // to verify that follow and polling recover after every termination path.
    await page.evaluate(() => {
      const store = window.__recordingZoomIntegration.store;
      store.getState().setCurrentTime(590);
    });
    await expect.poll(() => geometry(page).then(value => value.scrollX)).toBeGreaterThan(released.scrollX);
    await expect.poll(() => page.evaluate(() => window.__recordingZoomIntegration.requests.length)).toBeGreaterThan(callsAtHold);
    expect((await geometry(page)).range).toEqual(pressed.range);
  });
}

test("long recording views keep ruler text separated and displayed grid work bounded", async ({ page }) => {
  await ready(page);
  for (const scenario of [
    { tempo: 154, numerator: 4, denominator: 4, scrollX: 0 },
    { tempo: 220, numerator: 7, denominator: 8, scrollX: 400000 },
    { tempo: 40, numerator: 3, denominator: 2, scrollX: 10000 },
  ]) {
    await page.evaluate(scenario => {
      const { store } = window.__recordingZoomIntegration;
      store.setState({ pixelsPerSecond: 1, scrollX: scenario.scrollX, autoScrollDuringPlayback: false,
        snapEnabled: true, gridSize: "1/16", timeSignature: { numerator: scenario.numerator, denominator: scenario.denominator },
        transport: { ...store.getState().transport, tempo: scenario.tempo } });
    }, scenario);
    await paint(page);
    const geometry = await page.evaluate(() => {
      const ruler = window.Konva.stages.find(stage => stage.container().closest(".workspace-sticky-ruler"));
      const timeline = window.Konva.stages.find(stage => stage.height() > 50 && stage.container().closest(".workspace"));
      if (!ruler || !timeline) throw new Error("Timeline surfaces unavailable");
      const labels = ruler.find("Text").map(node => ({ text: node.getAttr("text") as string,
        ...node.getClientRect({ relativeTo: ruler }) })).filter(box => /^\d+$/.test(box.text) && box.x >= 0 && box.x + box.width <= ruler.width()).sort((a, b) => a.x - b.x);
      const gridLines = timeline.find("Line").filter(node => node instanceof window.Konva.Line
        && !node.closed() && (node.stroke() === "#ffffff" || node.stroke() === "#10b981")).length;
      return { labels, gridLines, width: timeline.width(), rulerTicks: ruler.find("Line").length };
    });
    expect(geometry.labels.length).toBeGreaterThan(3);
    for (let index = 1; index < geometry.labels.length; index++)
      expect(geometry.labels[index].x - (geometry.labels[index - 1].x + geometry.labels[index - 1].width)).toBeGreaterThanOrEqual(4);
    expect(geometry.rulerTicks).toBeLessThanOrEqual(Math.ceil(geometry.width / 8) + 6);
    expect(geometry.gridLines).toBeLessThanOrEqual(Math.ceil(geometry.width / 8 + geometry.width / 18) + 12);
    expect(await page.evaluate(() => window.__recordingZoomIntegration.store.getState().transport.isRecording)).toBe(true);
  }
});

for (const termination of ["mouseup", "pointercancel", "blur"] as const) {
  test(`held ruler zoom preserves its anchor and bounded live previews until ${termination}`, async ({ page }) => {
    await ready(page);
    const callsAtHold = await holdNextRequest(page);
    const bounds = await page.locator(".workspace-sticky-ruler canvas").first().boundingBox();
    if (!bounds) throw new Error("Visible workspace ruler is missing");
    const anchorX = Math.min(350, bounds.width / 2);
    const rangeBefore = (await geometry(page)).range;
    await page.mouse.move(bounds.x + anchorX, bounds.y + 18);
    await page.mouse.down();
    const before = await page.evaluate(() => window.__recordingZoomIntegration.press!);
    await page.mouse.move(bounds.x + anchorX, bounds.y + 118);
    await paint(page);
    const held = await geometry(page);
    expect(held.zoom).toBeGreaterThan(before.zoom);
    // Ensure follow would actually trigger if the held gesture were forgotten.
    expect(held.time * held.zoom - held.scrollX).toBeGreaterThan(held.width);
    const releasedAt = await page.evaluate(() => {
      const fixture = window.__recordingZoomIntegration;
      fixture.hold = false;
      fixture.release();
      return performance.now();
    });
    await expect.poll(() => page.evaluate(() => window.__recordingZoomIntegration.pending)).toBe(0);
    await expect.poll(() => geometry(page).then(value => value.time)).toBeGreaterThan(held.time + 0.45);
    const paused = await geometry(page);
    expect(paused.zoom).toBe(held.zoom);
    expect(paused.scrollX).toBeCloseTo(held.scrollX, 6);
    expect((paused.scrollX + anchorX) / paused.zoom)
      .toBeCloseTo((before.scrollX + anchorX) / before.zoom, 6);
    await expectBoundedPreviewProgress(page, callsAtHold, releasedAt);

    if (termination === "mouseup") await page.mouse.up();
    else {
      await page.evaluate(event => window.dispatchEvent(new Event(event)), termination);
      await page.mouse.up();
    }
    await expect.poll(() => geometry(page).then(value => value.scrollX)).toBeGreaterThan(held.scrollX);
    await expect.poll(() => page.evaluate(() => window.__recordingZoomIntegration.requests.length)).toBeGreaterThan(callsAtHold);
    expect((await geometry(page)).range).toEqual(rangeBefore);
  });
}
