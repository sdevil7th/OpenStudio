import { expect, test, type Locator, type Page } from "@playwright/test";
import { loadDubbingScene } from "./support/dubbingScene";

// The browser has no installed models. Exercise the editor actions and the
// actual setup modal without granting consent or starting a download.
async function visitSetup(page: Page, action: Locator, model: "Qwen4" | "YuE2" | "DeFormer") {
  await action.click();
  const setup = page.getByRole("dialog", { name: "AI Tools Setup", exact: true });
  await expect(setup).toHaveCount(1);
  const nav = setup.getByRole("complementary", { name: "AI models" });
  const selected = nav.getByRole("button", { pressed: true });
  await expect(selected).toHaveAttribute("data-ai-model", model.toLowerCase());
  await expect(selected).toBeInViewport();
  const panel = setup.getByRole("region", { name: new RegExp("^" + model + " · ") });
  await expect(panel.getByRole("checkbox")).toBeVisible();
  await expect(panel.getByRole("checkbox")).not.toBeChecked();
  await expect(panel.getByRole("button", { name: "Install " + model, exact: true })).toBeDisabled();
  await setup.getByRole("button", { name: "Close", exact: true }).click();
  await expect(setup).toHaveCount(0);
  await expect(action).toBeVisible();
  await expect(action).toBeEnabled();
}

async function openSongEditor(page: Page) {
  await loadDubbingScene(page, false);
  await page.evaluate(() => {
    const store = window.__dubbingEditorStore;
    store.setState({ trackHeight: 110, tcpWidth: 260 });
    store.getState().addTrack({ id: "song", name: "Song", type: "ai" });
  });
  await page.getByRole("button", { name: "Open AI generation parameters", exact: true }).click();
  const editor = page.getByRole("dialog", { name: "AI Generation", exact: true });
  await editor.getByLabel("Model", { exact: true }).selectOption("yue2");
  return editor;
}

test("YuE2 setup returns to the same song, lyrics and score settings", async ({ page }) => {
  const editor = await openSongEditor(page);
  const style = editor.getByLabel("Style", { exact: true });
  const lyrics = editor.getByLabel("Lyrics (optional)");
  const plan = editor.getByLabel("Musical plan");
  await style.fill("Indie rock, 118 BPM");
  await lyrics.fill("[Verse]\nA light in the hall");
  await editor.getByText("Score and seed", { exact: true }).click();
  await plan.selectOption("melody");
  await visitSetup(page, editor.getByRole("button", { name: "Set up YuE2 in AI Tools" }), "YuE2");
  await expect(editor.getByLabel("Model", { exact: true })).toHaveValue("yue2");
  await expect(style).toHaveValue("Indie rock, 118 BPM");
  await expect(lyrics).toHaveValue("[Verse]\nA light in the hall");
  await expect(plan).toHaveValue("melody");
});

test("Qwen4 setup from songwriting preserves the draft task and song idea", async ({ page }) => {
  const editor = await openSongEditor(page);
  await editor.getByText("Draft lyrics or a style with Qwen4", { exact: true }).click();
  const task = editor.getByLabel("Qwen4 task");
  const idea = editor.getByLabel("Song idea");
  await task.selectOption("style");
  await idea.fill("A quiet acoustic trio");
  await visitSetup(page, editor.getByRole("button", { name: "Set up Qwen4 in AI Tools" }), "Qwen4");
  await expect(task).toHaveValue("style");
  await expect(idea).toHaveValue("A quiet acoustic trio");
});

test("Qwen4 setup from dubbing preserves the saved line and translation target", async ({ page }) => {
  const editor = await loadDubbingScene(page, true);
  await editor.getByText("Rewrite or translate this line with Qwen4", { exact: true }).click();
  const task = editor.getByLabel("Qwen4 task");
  const language = editor.getByLabel("Qwen4 target language code");
  await task.selectOption("translate");
  await language.fill("bn");
  await visitSetup(page, editor.getByRole("button", { name: "Set up Qwen4 in AI Tools" }), "Qwen4");
  await expect(task).toHaveValue("translate");
  await expect(language).toHaveValue("bn");
  await expect(editor.getByLabel("Dialogue text", { exact: true })).toHaveValue("Meet me at the station.");
});

test("DeFormer setup preserves the source clip, device and instrument choices", async ({ page }) => {
  await loadDubbingScene(page, false);
  await page.evaluate(() => {
    const state = window.__dubbingEditorStore.getState();
    state.addTrack({ id: "mix", name: "Song", clips: [{
      id: "chorus", name: "Chorus", filePath: "mix.wav", startTime: 10, duration: 24,
      offset: 3, volumeDB: 0, fadeIn: 0, fadeOut: 0, sampleRate: 48000, color: "#628ea3",
    }] });
    state.openStemSeparation("mix", "chorus", "Chorus", 24);
  });
  const editor = page.getByRole("dialog", { name: "Separate Stems" });
  const model = editor.getByLabel("Separation model");
  const device = editor.getByLabel("Processing device");
  const drums = editor.getByRole("checkbox", { name: "Drums" });
  await model.selectOption("deformer");
  await device.selectOption("cpu");
  await editor.getByRole("button", { name: "Clear", exact: true }).click();
  await drums.check();
  await visitSetup(page, editor.getByRole("button", { name: "Open AI Tools Setup" }), "DeFormer");
  await expect(editor.getByText("Chorus", { exact: true })).toBeVisible();
  await expect(model).toHaveValue("deformer");
  await expect(device).toHaveValue("cpu");
  await expect(drums).toBeChecked();
  await expect(editor.getByRole("checkbox", { checked: true })).toHaveCount(1);
});
