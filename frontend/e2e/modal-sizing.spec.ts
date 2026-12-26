import { test, expect, type Page } from "@playwright/test";
import { writeFile } from "node:fs/promises";

const displays = [
  [3840, 2160], [2560, 1440], [1920, 1080],
] as const;

async function ready(page: Page) {
  await page.addInitScript(() => {
    localStorage.setItem("openstudio.inputProfiles.v1", JSON.stringify({
      schemaVersion: 1, keyboardProfileId: "openstudio", mouseProfileId: "openstudio", onboardingSeen: true,
    }));
    localStorage.setItem("openstudio_essentialControlsDismissed", "true");
  });
  await page.goto("/?platform=windows&windowChrome=native");
  await expect(page.getByRole("button", { name: "Metronome Settings", exact: true })).toBeVisible({ timeout: 30_000 });
}

async function show(page: Page, name: string, menu: string, command: string) {
  if (menu) {
    await page.getByRole("menuitem", { name: menu + " menu", exact: true }).click();
    await page.getByRole("menuitem", { name: command }).click();
  } else {
    await page.getByRole("button", { name, exact: true }).click();
  }
  const panel = page.getByRole("dialog", { name, exact: true }).locator("[data-modal-panel]");
  // First open can load the editor chunk on demand on a cold Vite server.
  await expect(panel).toBeVisible({ timeout: 30_000 });
  await expect(panel).toHaveCSS("opacity", "1");
  return panel;
}

for (const percent of [100, 125, 150, 175, 200]) {
  test.describe(`Windows layout at ${percent}%`, () => {
    const scale = percent / 100;
    test.use({ deviceScaleFactor: scale, contextOptions: { reducedMotion: "reduce" } });
    test("modal widths stay bounded on resize", async ({ page }, info) => {
      test.setTimeout(120_000);
      await ready(page);
      const rows = [];
      const dialogs = [
        ["Metronome Settings", 600, "", ""],
        ["Keyboard, Mouse & Trackpad", 900, "Options", "Keyboard, Mouse & Trackpad"],
        ["Add Multiple Tracks", 400, "Insert", "Insert Multiple Tracks"],
        ["Preferences", 700, "Options", "Preferences..."],
        ["Script Editor (Lua)", 1160, "View", "Script Editor"],
      ] as const;
      for (const [name, limit, menu, command] of dialogs) {
        await page.setViewportSize({ width: 1440, height: 900 });
        const panel = await show(page, name, menu, command);
        // deviceScaleFactor alone changes raster density, not CSS layout.
        const viewports = displays.map(([width, height]) => ({
          width: Math.round(width / scale), height: Math.round(height / scale),
        }));
        if (percent === 100) viewports.push({ width: 480, height: 540 }, { width: 360, height: 640 });
        for (const viewport of viewports) {
          await page.setViewportSize(viewport);
          const measured = await panel.evaluate(async element => {
            await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
            const rect = element.getBoundingClientRect();
            const margin = parseFloat(getComputedStyle(element.parentElement!).paddingLeft);
            const close = element.querySelector('[aria-label="Close modal"]')!.getBoundingClientRect();
            return { width: rect.width, height: rect.height, x: rect.x, y: rect.y, margin, dpr: devicePixelRatio,
              overflow: [...element.children].map(child => child.scrollWidth - child.clientWidth),
              closeVisible: close.left >= rect.left && close.right <= rect.right && close.bottom <= rect.bottom };
          });
          const expected = Math.min(limit, viewport.width - 2 * measured.margin);
          const label = `${name} at ${viewport.width} × ${viewport.height} (${percent}%)`;
          rows.push({ name, viewport, expected, ...measured });
          expect.soft(measured.dpr, label).toBeCloseTo(scale);
          expect.soft(measured.width, label).toBeCloseTo(expected, 0);
          expect.soft(measured.x, label).toBeCloseTo((viewport.width - measured.width) / 2, 0);
          expect.soft(measured.y, label).toBeGreaterThanOrEqual(0);
          expect.soft(measured.y + measured.height, label).toBeLessThanOrEqual(viewport.height + 1);
          expect.soft(measured.closeVisible, label).toBe(true);
          expect.soft(Math.max(...measured.overflow), label).toBeLessThanOrEqual(1);
          if ((limit === 600 || limit === 900) && percent === 100 && [3840, 480].includes(viewport.width)) {
            await page.screenshot({ path: info.outputPath(`dialog-${limit}-at-${viewport.width}.png`), scale: "css" });
          }
        }
        await panel.getByRole("button", { name: "Close modal", exact: true }).click();
        await expect(panel).toBeHidden();
      }
      await writeFile(info.outputPath("measurements.json"), JSON.stringify(rows, null, 2));
    });
  });
}
