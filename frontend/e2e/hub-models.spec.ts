import { test, expect } from "@playwright/test";

// Layout and consent only. The desktop installer is exercised separately
// using the actual native WebView, model files and restart checks.
for (const [width, height] of [[1280, 800], [960, 720], [740, 640]]) {
  test(`Hub setup cards fit ${width}x${height} and reset consent on navigation`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.addInitScript(() => {
      localStorage.setItem("openstudio.inputProfiles.v1", JSON.stringify({
        schemaVersion: 1, keyboardProfileId: "openstudio", mouseProfileId: "openstudio", onboardingSeen: true,
      }));
      localStorage.setItem("openstudio_essentialControlsDismissed", "true");
    });
    await page.goto("/");
    await page.getByRole("button", { name: "AI Tools", exact: true }).click();
    const dialog = page.getByRole("dialog").filter({ hasText: "AI Tools Setup" });
    const nav = dialog.getByRole("complementary", { name: "AI models" });
    const stems = nav.getByRole("region", { name: "Stem separation", exact: true });
    const music = nav.getByRole("region", { name: "Music generation", exact: true });
    await expect(stems.getByRole("button")).toHaveCount(2);
    await expect(music.getByRole("button")).toHaveCount(5);
    await expect(stems.getByRole("button", { name: "BS-RoFormer SW · 6 stems", exact: true })).toBeVisible();
    await expect(stems.getByRole("button", { name: "DeFormer · 12 stems", exact: true })).toBeVisible();
    await expect(music.getByRole("button", { name: /^YuE2/ })).toHaveCount(1);
    await expect(nav.getByRole("button")).toHaveCount(17);
    for (const entry of await nav.getByRole("button").all()) {
      await entry.click();
      const target = await entry.getAttribute("data-ai-model");
      const panel = dialog.getByRole("region", { name: "Hardware and performance" });
      await expect(panel).toHaveAttribute("data-model", target!);
      await expect(panel).toContainText("This computer");
      await expect(panel.getByRole("alert")).toHaveCount(0);
      await expect(panel).not.toContainText(/unsupported|not supported|hardware failure/i);
      if (target === "stemSeparation" || target === "deformer") {
        await expect(dialog.getByText("Desktop app required")).toBeVisible();
        await expect(dialog.locator("main")).not.toContainText(/unsupported|hardware not supported|needs attention/i);
        await dialog.screenshot({ path: test.info().outputPath(target + ".png"), animations: "disabled" });
      }
      expect(await panel.evaluate(el => {
        const main = el.closest("main")!;
        return main.scrollWidth <= main.clientWidth + 1;
      })).toBe(true);
    }
    for (const model of ["DeFormer", "YuE2", "Qwen4", "DeFormer"]) {
      const entry = dialog.getByRole("button", { name: new RegExp("^" + model + " · ") });
      await entry.click();
      await expect(entry).toHaveAttribute("aria-pressed", "true");
      const pane = dialog.getByRole("region", { name: new RegExp("^" + model) });
      const consent = pane.getByRole("checkbox");
      const action = pane.getByRole("button", { name: "Install " + model, exact: true });
      await expect(action).toBeDisabled();
      await expect(consent).not.toBeChecked();
      if (model !== "Qwen4") {
        await expect(pane.getByText(/Noncommercial use only/)).toBeVisible();
        await expect(consent).toHaveAccessibleName(/noncommercial restriction/);
        await expect(pane.getByRole("button", { name: /Read the license/ })).toBeVisible();
      }
      await consent.focus();
      await expect(consent).toBeFocused();
      await consent.press("Space");
      await expect(consent).toBeChecked();
      await action.scrollIntoViewIfNeeded();
      await expect(action).toBeInViewport({ ratio: 0.95 });
      const fits = await pane.evaluate(section => {
        const panel = section.closest("main")!;
        const a = section.querySelector("label")!.getBoundingClientRect();
        const b = section.querySelector("label + button")!.getBoundingClientRect();
        return panel.scrollWidth <= panel.clientWidth + 1 &&
          (a.right + 4 <= b.left || a.bottom + 4 <= b.top);
      });
      expect(fits).toBe(true);
    }
  });
}
