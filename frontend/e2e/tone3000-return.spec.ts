import { expect, test, type Page } from "@playwright/test";

type Slot = "amp" | "pedal" | "ir";
type Reply = { success: boolean; status: string; toneId?: string; selectionCanceled?: boolean; error?: string };
type Fixture = typeof window & {
  picker: { starts: unknown[]; details: number[]; reply: (reply: Reply) => void };
};

async function openLibrary(page: Page, slot: Slot, connected = false) {
  const params = new URLSearchParams({
    window: "pluginEditor", platform: "windows", windowChrome: "native",
    mockPlugin: "nam", namView: "rack", namLibraryFlow: slot,
    namFocus: slot === "ir" ? "cab" : slot, namSection: slot === "ir" ? "cab" : slot === "pedal" ? "pre" : "amp",
    sessionId: JSON.stringify({
      address: { trackId: "tone-return", chain: "track", fxIndex: 0 },
      title: "OpenStudio NAM Rack", fallbackName: "OpenStudio NAM Rack",
    }),
  });
  await page.route(/^https?:\/\/(?!127\.0\.0\.1:)/, route => route.abort());
  // Pedal captures are entered through the live rack, not a startup URL.
  if (slot === "pedal") params.delete("namLibraryFlow");
  await page.goto("/?" + params);
  if (slot === "pedal") await page.getByRole("button", { name: "Pedal Captures", exact: true }).click();
  await page.locator(".tone3000-account").waitFor();
  await page.evaluate(async signedIn => {
    const bridgePath = "/src/services/NativeBridge.ts";
    const sessionPath = "/src/services/tone3000Session.ts";
    const { nativeBridge } = await import(/* @vite-ignore */ bridgePath);
    const session = await import(/* @vite-ignore */ sessionPath);
    const picker: Fixture["picker"] = { starts: [], details: [], reply: () => { throw Error("No pending picker"); } };
    (window as Fixture).picker = picker;
    nativeBridge.getTONE3000AuthStatus = async () => ({
      success: true, authenticated: signedIn, expired: false, hasRefreshToken: signedIn,
      configuredClientId: true, clientId: "fixture",
    });
    nativeBridge.startTONE3000AuthFlow = (options: unknown) => new Promise(resolve => {
      picker.starts.push(options);
      picker.reply = result => {
        if (result.status === "connected") signedIn = true;
        resolve(result);
      };
    });
    nativeBridge.cancelTONE3000AuthFlow = async () => {
      picker.reply({ success: false, status: "canceled" });
      return { success: true, status: "canceled" };
    };
    const detail = nativeBridge.getTONE3000ToneDetail.bind(nativeBridge);
    nativeBridge.getTONE3000ToneDetail = (id: number, architecture: string) => {
      picker.details.push(id);
      return detail(id, architecture);
    };
    await session.refreshTONE3000SessionStatus();
  }, connected);
}

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const reply = (page: Page, result: Reply) => page.evaluate(r => (window as Fixture).picker.reply(r), result);

async function start(page: Page, action: "Connect" | "Browse", intro = true) {
  await button(page, action + " TONE3000").click();
  const dialog = page.getByRole("dialog", { name: "Explore the TONE3000 community" });
  if (intro) {
    await expect(dialog).toContainText("× in TONE3000’s toolbar");
    await expect(dialog).toContainText("Closing the browser tab");
    await expect(button(page, "Continue")).toBeInViewport();
    if (process.env.OPENSTUDIO_CAPTURE_PICKER) await page.screenshot({animations:"disabled",path:test.info().outputPath("intro.png")});
    await button(page, "Continue").click();
  }
  await expect(dialog).toHaveCount(0);
  const notice = page.locator(".tone3000-picker-notice");
  await expect(notice).toContainText("Sign in to open the tone picker");
  await expect(notice).toContainText("Connected to OpenStudio");
  await expect(notice).toContainText("switch back to NAM Rack");
  await expect(notice).toContainText("Closed the tab?");
  await expect(notice).toBeInViewport({ ratio: 0.99 });
  await expect(button(page, "Cancel request")).toBeInViewport({ ratio: 0.99 });
  await expect(button(page, "Browse TONE3000")).toBeDisabled();
  expect(await notice.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  expect(await page.locator(".tone-library-panel").evaluate(el => el.clientHeight)).toBeGreaterThan(80);
  if (process.env.OPENSTUDIO_CAPTURE_PICKER) await page.screenshot({animations:"disabled",path:test.info().outputPath("picker.png")});
  return notice;
}

for (const slot of ["amp", "pedal", "ir"] as const) {
  test(slot + " connects from the toolbar close without selecting a tone", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openLibrary(page, slot);
    const notice = await start(page, "Connect");
    expect(await page.evaluate(() => (window as Fixture).picker.starts)).toEqual([expect.objectContaining({
      prompt: "select_tone", format: slot === "ir" ? "ir" : "nam",
      gears: slot === "amp" ? "amp_amp-cab" : slot === "pedal" ? "pedal" : "cab",
    })]);
    await reply(page, { success: true, status: "connected", selectionCanceled: true });
    await expect(notice).toContainText("Connected to TONE3000. No tone selected.");
    await expect(notice).not.toContainText(/cancel/i);
    await expect(page.locator(".tone3000-account")).toBeVisible();
    expect(await page.evaluate(() => (window as Fixture).picker.details)).toEqual([]);
    await button(page, "Dismiss").click();
    await expect(notice).toHaveCount(0);
    await start(page, "Browse", false);
    await button(page, "Cancel request").click();
    await expect(notice).toContainText("request canceled");
    await expect(page.locator(".tone3000-account")).toBeVisible();
  });
}

for (const connected of [false, true]) test(`selected amp pack opens after ${connected ? "Browse" : "first Connect"}`, async ({ page }) => {
  await openLibrary(page, "amp", connected);
  const notice = await start(page, connected ? "Browse" : "Connect", !connected);
  await reply(page, { success: true, status: "connected", toneId: "67139" });
  await expect(notice).toContainText("selection received");
  await expect(page.locator(".tone-selected-stage")).toContainText("Headbangers Ball");
  expect(await page.evaluate(() => (window as Fixture).picker.details)).toContain(67139);
  await expect(button(page, "Browse TONE3000")).toBeEnabled();
});

test("cancellation before sign-in, timeout and retry stay distinct from connection", async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 600 });
  await openLibrary(page, "ir");
  const notice = await start(page, "Browse");
  await reply(page, { success: false, status: "canceled", error: "access_denied" });
  await expect(notice).toContainText("request canceled");
  await expect(button(page, "Connect TONE3000")).toBeEnabled();
  await start(page, "Connect");
  await reply(page, { success: false, status: "failed", error: "Timed out waiting for TONE3000 to return to OpenStudio." });
  await expect(notice).toContainText("Choose Browse again");
  await start(page, "Browse");
  await reply(page, { success: true, status: "connected", selectionCanceled: true });
  await expect(notice).toContainText("No tone selected");
  expect(await page.evaluate(() => (window as Fixture).picker.starts.length)).toBe(3);
});

test("library failure cannot turn a valid connection into a failed sign-in", async ({ page }) => {
  await openLibrary(page, "amp");
  const notice = await start(page, "Connect");
  await page.evaluate(async () => {
    const path = "/src/services/NativeBridge.ts";
    const { nativeBridge } = await import(/* @vite-ignore */ path);
    nativeBridge.getNAMLibrary = nativeBridge.getNAMLibraryInfo = nativeBridge.getTONE3000ToneDetail =
      async () => { throw Error("fixture lookup failed"); };
  });
  await reply(page, { success: true, status: "connected", selectionCanceled: true });
  await expect(notice).toContainText("No tone selected");
  await start(page, "Browse", false);
  await reply(page, { success: true, status: "connected", toneId: "67139" });
  await expect(notice).toContainText("Connected to TONE3000. Could not load the selected tone.");
  await expect(page.locator(".tone3000-account")).toBeVisible();
});

test("callback errors never echo a provider query into the browser or library", async ({ page }) => {
  await openLibrary(page, "pedal");
  const notice = await start(page, "Connect");
  await reply(page, { success: false, status: "failed", error: "callback?code=private-fixture" });
  await expect(notice).toContainText("Choose Browse to retry");
  await button(page, "Dismiss").click();
  await expect(page.locator("body")).not.toContainText("private-fixture");
});

test("picker guidance stays reachable on resize without covering the rack or its controls", async ({ page }) => {
  await openLibrary(page, "amp");
  const notice = await start(page, "Connect");
  for (const [width, height] of [[1280, 720], [1024, 640], [800, 600], [600, 600], [390, 844], [390, 600], [320, 568], [667, 375]]) {
    await page.setViewportSize({width, height});
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    if (process.env.OPENSTUDIO_CAPTURE_PICKER) {
      await page.screenshot({animations: "disabled", path: test.info().outputPath(`waiting-${width}-${height}.png`)});
    }
    const bounds = await notice.evaluate(el => {
      const rect = el.getBoundingClientRect();
      const host = el.closest(".tone-source-v2")!.getBoundingClientRect();
      const button = el.querySelector("button")!;
      const action = button.getBoundingClientRect();
      const visible = [button, ...el.querySelectorAll("p")].every(node => {
        const r = node.getBoundingClientRect();
        return node.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
      });
      return {
        visible,
        clipped: rect.right > host.right + 1 || rect.left < host.left - 1 || rect.bottom > host.bottom + 1,
        horizontal: el.scrollWidth > el.clientWidth + 1,
        overlap: action.top < el.getBoundingClientRect().top || action.bottom > rect.bottom + 1,
      };
    });
    expect.soft(bounds, `window ${width} × ${height}`).toEqual({ visible: true, clipped: false, horizontal: false, overlap: false });
  }
});
