import { expect, test } from "@playwright/test";

test("monitoring follows arm by default and the interface mode leaves track flags alone", async ({ page }, info) => {
  test.setTimeout(120_000);
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await page.getByLabel("Keyboard profile").selectOption("openstudio");
  await page.getByLabel("Mouse & scroll profile").selectOption("openstudio");
  await page.getByRole("button", { name: "Use these profiles" }).click();
  await page.getByRole("button", { name: "Add new audio track" }).click();
  const monitor = page.getByRole("button", { name: /^Monitor input for / });
  const open = async () => {
    await page.getByRole("menuitem", { name: "Options menu", exact: true }).click();
    await page.getByRole("menuitem", { name: "Preferences..." }).click();
  };
  const preferences = page.getByRole("dialog", { name: "Preferences", exact: true });
  const close = () => preferences.getByRole("button", { name: "Close modal" }).click();
  const mode = preferences.getByLabel("Audio input monitoring", { exact: true });
  await expect(monitor).toHaveAttribute("aria-pressed", "false");
  await page.getByRole("button", { name: "Arm track for recording", exact: true }).click();
  await expect(monitor).toHaveAttribute("aria-pressed", "true");
  await monitor.click();
  await expect(monitor).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByRole("button", { name: "Disarm track recording", exact: true })).toBeVisible();
  await monitor.click();
  await expect(monitor).toHaveAttribute("aria-pressed", "true");
  await monitor.click();
  await page.getByRole("button", { name: "Disarm track recording", exact: true }).click();
  await expect(monitor).toHaveAttribute("aria-pressed", "false");
  await page.getByRole("button", { name: "Arm track for recording", exact: true }).click();
  await expect(monitor).toHaveAttribute("aria-pressed", "true");
  await open();
  await expect(mode).toHaveValue("automatic");
  await mode.selectOption("manual");
  await expect(mode).toHaveValue("manual");
  await page.screenshot({ path: info.outputPath("monitoring.png") });
  await close();
  await expect(monitor).toHaveAttribute("aria-pressed", "false");
  await monitor.click();
  await expect(monitor).toHaveAttribute("aria-pressed", "true");
  await open();
  await mode.selectOption("direct");
  await close();
  await expect(monitor).toBeDisabled();
  await expect(monitor).toHaveAttribute("aria-pressed", "false");
  await open();
  await mode.selectOption("manual");
  const confirm = page.getByRole("dialog", { name: "Confirm", exact: true });
  await confirm.getByRole("button", { name: "Cancel" }).click();
  await expect(mode).toHaveValue("direct");
  await mode.selectOption("manual");
  await confirm.getByRole("button", { name: "OK", exact: true }).click();
  await expect(mode).toHaveValue("manual");
  await close();
  await expect(monitor).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Disarm track recording", exact: true }).click();
  await expect(monitor).toHaveAttribute("aria-pressed", "true");
});

test("Stop selects the recorded clips and Delete removes just that take", async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await page.getByLabel("Keyboard profile").selectOption("openstudio");
  await page.getByLabel("Mouse & scroll profile").selectOption("openstudio");
  await page.getByRole("button", { name: "Use these profiles" }).click();
  for (let i = 0; i < 2; ++i) {
    await page.getByRole("button", { name: "Add new audio track" }).click();
    await page.getByRole("button", { name: "Arm track for recording", exact: true }).click();
  }
  // Browser mode has no recorder. Supply only the two completed native
  // recordings and drive the regular transport, focus and shortcut handlers.
  const trackIds = await page.locator("[data-track-id][aria-roledescription=sortable]").evaluateAll(
    nodes => nodes.map(node => node.getAttribute("data-track-id")!));
  expect(trackIds).toHaveLength(2);
  await page.evaluate(async ids => {
    const path = "/src/services/NativeBridge.ts";
    const { nativeBridge } = await import(/* @vite-ignore */ path) as typeof import("../src/services/NativeBridge");
    nativeBridge.getLastCompletedClips = async () => ids.map(trackId => ({
      trackId, startTime: 0, duration: 1, filePath: trackId + ".wav",
    }));
  }, trackIds);
  const controls = page.getByRole("contentinfo", { name: "Transport controls" });
  await controls.getByRole("button", { name: "Record", exact: true }).click();
  await expect(page.getByLabel("Transport status: Recording")).toBeVisible();
  await controls.getByRole("button", { name: "Stop", exact: true }).click();
  const summary = page.locator("#arrangement-selection-summary");
  await expect(summary).toContainText("2 clips selected");
  await page.keyboard.press("Delete");
  await expect(summary).toContainText("No arrangement selection");
  await page.keyboard.press(process.platform === "darwin" ? "Meta+z" : "Control+z");
  await expect(summary).toContainText("2 clips selected");
  await page.keyboard.press(process.platform === "darwin" ? "Meta+Shift+z" : "Control+Shift+z");
  await expect(summary).toContainText("No arrangement selection");
  await expect(page.getByRole("button", { name: "Disarm track recording", exact: true })).toHaveCount(2);
});
