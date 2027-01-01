import { expect, test, type Page } from "@playwright/test";
import { studioVoices, type StudioVoice } from "../src/data/studioVoices";
import type { BuiltInParamDescriptor, BuiltInPluginSchema } from "../src/services/NativeBridge";
import { installFreeSuiteHarness, mountFreeSuiteEditor } from "./support/freeSuiteHarness";

// These fixtures exercise the real editor and history with a simulated bridge.
// They do not render audio or qualify the native factory presets.
const hosts = { "Basic Synth": "synth", Piano: "piano", "Clean Guitar": "guitar", Drums: "drums" };
function descriptor(id: string, label: string, value: number, min = 0, max = 1, unit = ""): BuiltInParamDescriptor {
  return { id, label, value, min, max, defaultValue: value, unit, type: "continuous", automatable: true };
}
function schema(voice: StudioVoice): BuiltInPluginSchema {
  const pluginId = hosts[voice.family];
  const parameters: BuiltInParamDescriptor[] = [
    { ...descriptor("studioModel", "Studio voice", voice.model, 0, studioVoices.length), type: "enum", automatable: false },
    { ...descriptor("studioColour", "Colour", voice.colour), defaultValue: .5, automatable: false },
  ];
  if (pluginId !== "drums") parameters.push(
    { ...descriptor("studioVibrato", voice.model >= 16 ? "Motion" : "Vibrato", voice.vibrato), defaultValue: 0, automatable: false },
    { ...descriptor("studioGlide", "Glide", voice.glide, 0, 400, "ms"), defaultValue: 0, automatable: false },
    { ...descriptor("studioRelease", "Release", voice.release, 20, voice.model >= 16 ? 10000 : 1800, "ms"), defaultValue: 150, automatable: false },
  );
  if ("attack" in voice && typeof voice.attack === "number")
    parameters.push({ ...descriptor("studioAttack", "Rise", voice.attack, 10, 8000, "ms"), automatable: false });
  parameters.push(descriptor("outputGain", "Output", voice.gain, -36, 0, "dB"));
  return { schemaVersion: 1, name: `OpenStudio ${voice.family}`, category: "Instrument",
    chain: "track", fxIndex: 0, pluginId, parameters };
}

test.beforeEach(async ({ page }) => installFreeSuiteHarness(page, studioVoices.map(schema)));
test.afterEach(async ({ page }) => page.evaluate(() => window.freeSuiteQA?.dispose()));

test("every Studio preset identifies its voice, keeps the model read-only and fits a compact editor", async ({ page }) => {
  await page.setViewportSize({ width: 640, height: 480 });
  for (const voice of studioVoices) {
    await page.evaluate(model => {
      const { schemas } = window.freeSuiteQA;
      const index = schemas.findIndex(item => item.parameters.some(p => p.id === "studioModel" && p.value === model));
      schemas.unshift(...schemas.splice(index, 1));
    }, voice.model);
    const editor = await mountFreeSuiteEditor(page, hosts[voice.family]);
    await expect(editor.getByRole("heading", { name: voice.name, exact: true })).toBeVisible();
    await expect(editor.getByText(voice.tip, { exact: true })).toBeVisible();
    await expect(editor.locator('[data-param="studioModel"]')).toHaveCount(0);
    await expect(editor.getByRole("slider", { name: "Colour", exact: true })).toBeVisible();
    await expect(editor.locator('[data-param="studioGlide"]')).toHaveCount(voice.family === "Drums" ? 0 : 1);
    await expect(editor.locator('[data-param="studioAttack"]')).toHaveCount(voice.model >= 16 ? 1 : 0);
    const midi = await editor.locator(".instrument-key").evaluateAll(keys =>
      keys.map(key => Number(key.getAttribute("aria-label")?.split("MIDI ")[1])));
    const first = voice.model === 9 ? 24 : voice.family === "Clean Guitar" ? 36 : 48;
    const length = voice.family === "Drums" ? 0 : voice.family === "Piano" ? 49 : 37;
    expect(midi, voice.name).toEqual(Array.from({ length }, (_, i) => first + i));
    if (voice.family === "Basic Synth" || voice.family === "Clean Guitar") {
      const choices = editor.getByRole("group", { name: "Factory voices" });
      await expect(choices.getByRole("button")).toHaveCount(studioVoices.filter(item => item.family === voice.family).length);
      await expect(choices.getByRole("button", { name: voice.name, exact: true })).toHaveAttribute("aria-pressed", "true");
    }
    const geometry = await editor.evaluate(root => {
      const workspace = root.querySelector<HTMLElement>(".instrument-workspace")!;
      const output = root.querySelector<HTMLElement>('[data-param="outputGain"]')!.getBoundingClientRect();
      const clips = [...root.querySelectorAll<HTMLElement>(".studio-voice-picker button, .studio-kit-pads button")]
        .filter(button => button.scrollWidth > button.clientWidth + 1 || button.scrollHeight > button.clientHeight + 1);
      return { overflow: workspace.scrollWidth - workspace.clientWidth, clips: clips.map(button => button.textContent),
        outputVisible: output.top >= 0 && output.bottom <= innerHeight };
    });
    expect(geometry.clips).toEqual([]);
    expect(geometry.overflow).toBeLessThanOrEqual(1);
    expect(geometry.outputVisible).toBe(true);
    expect(await page.evaluate(() => window.freeSuiteQA.writes)).toEqual([]);
  }
});

test("switching guitars retires the held audition and makes the low E strings playable", async ({ page }) => {
  const editor = await mountFreeSuiteEditor(page, "guitar");
  const log = await page.evaluateHandle(async () => {
    const url = "/src/services/NativeBridge.ts";
    const { nativeBridge } = await import(/* @vite-ignore */ url) as typeof import("../src/services/NativeBridge");
    const events: { session: string; note: number; on: boolean }[] = [];
    nativeBridge.sendBuiltInPreview = async (_address, session, note, on) => {
      if (note !== -2) events.push({ session, note, on });
      return true;
    };
    return events;
  });
  const events = () => log.evaluate(rows => rows);
  const key = (name: string) => editor.getByRole("button", { name: "Audition " + name, exact: true });
  const guitarE = key("E2, MIDI 40");
  const bassE = key("E1, MIDI 28");
  await expect(bassE).toHaveCount(0);
  // The default DAW profile reserves Space for transport in detached editors.
  await guitarE.focus();
  await page.keyboard.down("Enter");
  await expect(guitarE).toHaveAttribute("aria-pressed", "true");
  await expect.poll(events).toMatchObject([{ note: 40, on: true }]);
  const original = (await events())[0].session;
  // A model change can come from a native snapshot with no mouse or blur.
  await page.evaluate(() => window.freeSuiteQA.update({ studioModel: 8 }));
  await expect(editor.getByRole("heading", { name: "Driven electric" })).toBeVisible();
  await expect(guitarE).toHaveAttribute("aria-pressed", "false");
  await page.keyboard.up("Enter");
  await expect.poll(events).toContainEqual({ session: original, note: -1, on: false });
  await guitarE.press("Enter");
  await page.evaluate(() => window.freeSuiteQA.update({ studioModel: 9 }));
  await expect(bassE).toBeVisible();
  await bassE.press("Enter");
  await expect.poll(async () => (await events()).filter(event => event.on).map(event => event.note)).toEqual([40, 40, 28]);
  const strikes = (await events()).filter(event => event.on);
  expect(new Set(strikes.map(event => event.session)).size).toBe(3);
  await expect.poll(events).toContainEqual({ session: strikes[2].session, note: 28, on: false });
  await log.dispose();
});

test("a captured audition survives focus changes but releases on pointer-up or window blur", async ({ page }) => {
  const editor = await mountFreeSuiteEditor(page, "guitar");
  const held = editor.getByRole("button", { name: "Audition E2, MIDI 40" });
  const other = editor.getByRole("button", { name: "Audition G2, MIDI 43" });
  const rect = (await held.boundingBox())!;
  await page.mouse.move(rect.x + rect.width / 2, rect.y + rect.height * .85);
  await page.mouse.down();
  await expect(held).toHaveAttribute("aria-pressed", "true");
  await other.press("Enter");
  await expect(held).toHaveAttribute("aria-pressed", "true");
  await expect(other).toHaveAttribute("aria-pressed", "false");
  await held.press("Enter");
  await expect(held).toHaveAttribute("aria-pressed", "true");
  await page.mouse.up();
  await expect(held).toHaveAttribute("aria-pressed", "false");
  await expect.poll(() => page.evaluate(() => window.freeSuiteQA.audition.filter(event => event.note >= 0))).toEqual([
    { note: 40, on: true }, { note: 43, on: true }, { note: 43, on: false }, { note: 40, on: false },
  ]);
  await page.mouse.down();
  await expect(held).toHaveAttribute("aria-pressed", "true");
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  await expect(held).toHaveAttribute("aria-pressed", "false");
  await page.mouse.up();
  await expect.poll(() => page.evaluate(() => window.freeSuiteQA.audition.slice(-1))).toEqual([{ note: -1, on: false }]);
});

test("performance controls share preset history and reveal only available features", async ({ page }) => {
  await page.setViewportSize({ width: 1040, height: 680 });
  const editor = await mountFreeSuiteEditor(page, "synth");
  await page.evaluate(() => {
    window.freeSuiteQA.schema.visualization = { instrumentPerformance: {
      scope: "received-keys-and-pedals", sustain: [1], soft: [0], sostenuto: [0],
      notes: [{ channel: 1, note: 60, velocity: 92 / 127, held: true },
        { channel: 1, note: 67, velocity: 1, held: false }],
    } };
  });
  const input = editor.getByRole("group", { name: "MIDI input", exact: true });
  await expect(input.getByText("C4", { exact: true })).toBeVisible();
  await expect(input.getByText("Peak velocity 92")).toBeVisible();
  await expect(input.getByText("Sustain on")).toBeVisible();
  const selectedPreset = editor.locator(".plugin-preset option:checked");
  await expect(selectedPreset).toHaveText(studioVoices[0].name);
  await expect(editor.getByText("Mono per channel", { exact: true })).toBeVisible();
  await editor.getByRole("button", { name: "Playing guide" }).click();
  await expect(editor.getByText("CC1 adds vibrato")).toBeVisible();
  await editor.getByRole("button", { name: "Find a control or feature" }).click();
  await expect(page.locator('[data-feature-id="studioModel"], [data-feature-id^="workflow:"]')).toHaveCount(0);
  await page.locator('[data-feature-id="studioGlide"]').click();
  const glide = editor.getByRole("slider", { name: "Glide", exact: true });
  await expect(glide).toBeFocused();
  await glide.press("Home");
  await expect(editor.getByText("Polyphonic", { exact: true })).toBeVisible();
  await expect(selectedPreset).toHaveText(studioVoices[0].name + " *");
  await expect.poll(() => page.evaluate(() => window.freeSuiteQA.gestures
    .filter(event => event.id === "studioGlide").map(event => event.begin))).toEqual([true, false]);
  await editor.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(editor.getByText("Mono per channel", { exact: true })).toBeVisible();
  await expect(selectedPreset).toHaveText(studioVoices[0].name);
  await editor.getByRole("button", { name: "Redo", exact: true }).click();
  await expect(glide).toHaveAttribute("aria-valuenow", "0");
  await editor.getByRole("button", { name: "Audition C3, MIDI 48", exact: true }).press("Enter");
  await expect.poll(() => page.evaluate(() => window.freeSuiteQA.audition.filter(event => event.note === 48)
    .map(event => event.on))).toEqual([true, false]);
});

test("kit pad releases its own note and does not offer melodic controls", async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  const editor = await mountFreeSuiteEditor(page, "drums");
  await expect(editor.getByText("General MIDI notes 35–81")).toBeVisible();
  const pads = editor.getByRole("group", { name: "Audition kit" }).getByRole("button");
  await expect(pads).toHaveCount(12);
  await expect(editor.getByRole("slider", { name: /Glide|Vibrato|Release/ })).toHaveCount(0);
  const notes = [36, 38, 42, 46, 41, 45, 49, 51, 37, 44, 50, 53];
  for (const [index, note] of notes.entries()) {
    await expect(pads.nth(index)).toHaveAccessibleName(new RegExp(`MIDI input ${note}$`));
    if (index % 2) await pads.nth(index).press("Enter");
    else await pads.nth(index).click();
  }
  await expect.poll(() => page.evaluate(() => window.freeSuiteQA.audition.filter(event => event.note >= 0)))
    .toEqual(notes.flatMap(note => [{ note, on: true }, { note, on: false }]));
});

test("all five kit banks fit and retire a held audition on switch", async ({ page }, info) => {
  await page.setViewportSize({ width: 640, height: 480 });
  const editor = await mountFreeSuiteEditor(page, "drums");
  const banks = editor.getByRole("group", { name: "Kit bank" }).getByRole("button");
  const pads = editor.getByRole("group", { name: "Audition kit" }).getByRole("button");
  await expect(banks).toHaveText(["Core", "Shells", "Cymbals", "Hand drums", "Percussion"]);
  const notes: number[] = [];
  for (let i = 0; i < 5; ++i) {
    await banks.nth(i).press("Enter");
    await expect(banks.nth(i)).toHaveAttribute("aria-pressed", "true");
    const pitches = await pads.evaluateAll(buttons => buttons.map(button =>
      Number(button.getAttribute("aria-label")?.split("MIDI input ")[1])));
    notes.push(...pitches);
    await expect(pads.last()).toBeInViewport({ ratio: 1 });
    expect(await pads.evaluateAll(buttons => buttons.filter(button =>
      button.scrollWidth > button.clientWidth + 1 || button.scrollHeight > button.clientHeight + 1)
      .map(button => button.textContent))).toEqual([]);
    for (const pad of await pads.all()) await pad.press("Enter");
  }
  expect([...notes].sort((a, b) => a - b)).toEqual([22, 26, ...Array.from({ length: 47 }, (_, i) => i + 35)]);
  await expect.poll(() => page.evaluate(() => window.freeSuiteQA.audition.filter(event => event.note >= 0)))
    .toEqual(notes.flatMap(note => [{ note, on: true }, { note, on: false }]));
  // A completed one-shot (such as a China) should keep ringing on a bank change.
  const before = await page.evaluate(() => window.freeSuiteQA.audition.length);
  await banks.first().click();
  await banks.last().click();
  expect(await page.evaluate(() => window.freeSuiteQA.audition.length)).toBe(before);
  await page.screenshot({ path: info.outputPath("percussion-640.png") });
  const held = editor.getByRole("button", { name: "Audition Open triangle, MIDI input 81" });
  await held.hover();
  await page.mouse.down();
  await expect(held).toHaveAttribute("aria-pressed", "true");
  await banks.first().press("Enter");
  await expect.poll(() => page.evaluate(() => window.freeSuiteQA.audition.slice(-1)[0])).toEqual({ note: -1, on: false });
  await page.mouse.up();
  await banks.last().click();
  await expect(held).toHaveAttribute("aria-pressed", "false");
  await held.press("Enter");
  await expect.poll(() => page.evaluate(() => window.freeSuiteQA.audition.slice(-2)))
    .toEqual([{ note: 81, on: true }, { note: 81, on: false }]);
  expect(await page.evaluate(() => window.freeSuiteQA.writes)).toEqual([]);
});

test("Acoustic kit CC4 changes stay in one audition session through release", async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  const editor = await mountFreeSuiteEditor(page, "drums");
  const pedal = editor.getByRole("combobox", { name: "Audition hi-hat pedal" });
  const pad = editor.getByRole("button", { name: "Audition Open hat, MIDI input 46" });
  await expect(editor.getByText(/CC4 moves from open/)).toBeVisible();
  await expect(pedal).toHaveValue("0");
  const log = await page.evaluateHandle(async () => {
    const url = "/src/services/NativeBridge.ts";
    const { nativeBridge } = await import(/* @vite-ignore */ url) as typeof import("../src/services/NativeBridge");
    const events: [string, string, number | undefined][] = [];
    nativeBridge.sendBuiltInPreview = async (_address, session, note, on, _velocity, hatPedal) => {
      if (note >= 0) events.push([session, on ? "strike" : "release", hatPedal]);
      return true;
    };
    nativeBridge.setBuiltInPreviewHat = async (session, value) => {
      events.push([session, "pedal", value]);
      return true;
    };
    return events;
  });
  await pedal.selectOption("64");
  await pad.press("Enter");
  await pedal.selectOption("96");
  await pedal.selectOption("127");
  await pad.press("Enter");
  await expect.poll(() => log.evaluate(events => events.length)).toBe(7);
  const records = await log.evaluate(events => events);
  expect(records[0][0]).toBeTruthy();
  expect(new Set(records.map(([session]) => session)).size).toBe(1);
  expect(records.map(([, action, pedal]) => [action, pedal])).toEqual([
    ["pedal", 64], ["strike", 64], ["release", undefined], ["pedal", 96],
    ["pedal", 127], ["strike", 127], ["release", undefined],
  ]);
  await log.dispose();
  expect(await page.evaluate(() => window.freeSuiteQA.writes)).toEqual([]);
});

for (const instrument of ["piano", "drums"] as const)
  test(`${instrument} previews latch velocity on strike without editing the preset`, async ({ page }, info) => {
    await page.setViewportSize({ width: 640, height: 480 });
    const editor = await mountFreeSuiteEditor(page, instrument);
    const velocity = editor.getByRole("combobox", { name: "Audition velocity" });
    const note = instrument === "piano" ? 60 : 38;
    const key = editor.getByRole("button", { name: instrument === "piano" ? "Audition C4, MIDI 60" : "Audition Snare, MIDI input 38" });
    await expect(velocity).toHaveValue("100");
    const log = await page.evaluateHandle(async () => {
      const url = "/src/services/NativeBridge.ts";
      const { nativeBridge } = await import(/* @vite-ignore */ url) as typeof import("../src/services/NativeBridge");
      const events: number[][] = [];
      nativeBridge.sendBuiltInPreview = async (_address, _session, note, on, velocity) => {
        if (note >= 0) events.push([note, Number(on), velocity ?? 0]);
        return true;
      };
      return events;
    });
    await key.press("Enter");
    await velocity.selectOption("48");
    const bounds = (await key.boundingBox())!;
    await page.mouse.move(bounds.x + bounds.width * .5, bounds.y + bounds.height * .84);
    await page.mouse.down();
    await expect(key).toHaveAttribute("aria-pressed", "true");
    await velocity.focus();
    await velocity.selectOption("127");
    await expect(key).toHaveAttribute("aria-pressed", "true");
    await page.mouse.up();
    await expect(key).toHaveAttribute("aria-pressed", "false");
    await key.press("Enter");
    await expect.poll(() => log.evaluate(events => events)).toEqual([
      [note, 1, 100], [note, 0, 0], [note, 1, 48], [note, 0, 0], [note, 1, 127], [note, 0, 0],
    ]);
    // Click-only activation must sound the selected key then release it
    // without requiring a hardware pointer, key-up or a second click.
    await key.evaluate(node => (node as HTMLButtonElement).click());
    await expect(key).toHaveAttribute("aria-pressed", "true");
    await expect(key).toHaveAttribute("aria-pressed", "false");
    await expect.poll(() => log.evaluate(events => events.slice(6))).toEqual([[note, 1, 127], [note, 0, 0]]);
    // Blur within the same task invalidates an audition still in the queue.
    await key.evaluate(node => {
      (node as HTMLButtonElement).click();
      window.dispatchEvent(new Event("blur"));
    });
    await expect(key).toHaveAttribute("aria-pressed", "false");
    expect(await log.evaluate(events => events.length)).toBe(8);
    await log.dispose();
    expect(await page.evaluate(() => window.freeSuiteQA.writes)).toEqual([]);
    if (instrument === "piano") {
      await expect(editor.getByRole("combobox", { name: "Audition hi-hat pedal" })).toHaveCount(0);
      await page.evaluate(() => {
        window.freeSuiteQA.schema.visualization = { instrumentPerformance: {
          scope: "received-keys-and-pedals", sustain: [0, 63 / 127], soft: [64 / 127], sostenuto: [0, 1],
          notes: [{ channel: 1, note: 60, velocity: 90 / 127, held: true }],
        } };
      });
      const pedals = editor.getByRole("group", { name: "Piano pedals" });
      await expect(pedals.getByText("Damper partial · 63")).toBeVisible();
      await expect(pedals.getByText("Soft on")).toBeVisible();
      await expect(pedals.getByText("Sostenuto on")).toBeVisible();
      await page.evaluate(() => {
        const input = window.freeSuiteQA.schema.visualization!.instrumentPerformance!;
        input.sustain = [64 / 127]; input.soft = [0]; input.sostenuto = [0];
      });
      await expect(pedals.getByText("Damper held · 64")).toBeVisible();
      await expect(pedals.getByText("Soft off")).toBeVisible();
      await expect(pedals.getByText("Sostenuto off")).toBeVisible();
    }
    for (const [width, height] of [[640, 480], [1040, 720], [1920, 1080]]) {
      await page.setViewportSize({ width, height });
      await expect(velocity).toBeInViewport({ ratio: 1 });
      await expect(key).toBeInViewport({ ratio: 1 });
      if (instrument === "drums") {
        await expect(editor.getByRole("combobox", { name: "Audition hi-hat pedal" })).toBeInViewport({ ratio: 1 });
        await expect(editor.getByText(/Use the pads to audition/)).toBeInViewport({ ratio: 1 });
      }
      await expect(editor.getByRole("spinbutton", { name: "Output · dB value" })).toBeInViewport({ ratio: 1 });
      const overflow = await editor.evaluate(root => [...root.querySelectorAll<HTMLElement>(
        ".instrument-keyboard-section, .instrument-keyboard-bar, .studio-kit-preview, .instrument-audition-velocity, .studio-playing-input, .studio-pedals > span",
      )].some(node => node.scrollWidth > node.clientWidth + 1));
      expect(overflow).toBe(false);
      await page.screenshot({ path: info.outputPath(`${instrument}-${width}.png`) });
    }
  });

async function mountSwitchableSynth(page: Page, values?: Record<string, number>) {
  const enhanced = schema(studioVoices[0]);
  const original = { ...enhanced, parameters: [descriptor("brightness", "Brightness", .5),
    descriptor("outputGain", "Output", -6, -36, 0, "dB")] };
  const starter = `Factory - Starter ${studioVoices[0].name}`;
  const legacy = "Factory - Starter Soft pad";
  const sounds = studioVoices.filter(voice => voice.family === "Basic Synth").map(voice =>
    ({ name: `Factory - Starter ${voice.name}`, schema: schema(voice) }));
  await page.evaluate(async ({ original, legacy, sounds }) => {
    const url = "/src/services/NativeBridge.ts";
    const { nativeBridge } = await import(/* @vite-ignore */ url) as typeof import("../src/services/NativeBridge");
    const state = window.freeSuiteQA;
    state.schemas.unshift(original);
    nativeBridge.getBuiltInFXPresets = async () => [legacy, ...sounds.map(sound => sound.name)].map(name => ({ name, path: "" }));
    nativeBridge.loadBuiltInFXPreset = async (_track, _fx, _input, name) => {
      const target = name === legacy ? original : sounds.find(sound => sound.name === name)?.schema;
      if (!target) return false;
      state.schema = structuredClone(target);
      if (name === legacy) state.schema.parameters.find(p => p.id === "outputGain")!.value = -12;
      return true;
    };
    const restore = nativeBridge.setBuiltInPluginState;
    nativeBridge.setBuiltInPluginState = async (address, snapshot) => {
      const data = typeof snapshot === "string" ? JSON.parse(snapshot) : snapshot;
      const selected = sounds.find(sound => sound.schema.parameters[0].value === data.values?.studioModel);
      state.schema = structuredClone(selected?.schema ?? original);
      return restore(address, snapshot);
    };
  }, { original, legacy, sounds });
  const editor = await mountFreeSuiteEditor(page, "synth", values);
  const preset = editor.getByRole("combobox", { name: "Preset", exact: true });
  const voice = editor.getByRole("heading", { name: studioVoices[0].name, exact: true });
  return { editor, preset, voice, starter, legacy };
}

test("a named original preset recalled from Studio can reset directly and undo", async ({ page }) => {
  const { editor, preset, voice, starter, legacy } = await mountSwitchableSynth(page);
  const output = editor.getByRole("spinbutton", { name: "Output · dB value" });
  await preset.selectOption(starter);
  await expect(voice).toBeVisible();
  await preset.selectOption(legacy);
  await expect(preset).toHaveValue(legacy);
  await expect(output).toHaveValue("-12");
  await preset.selectOption("");
  await expect(output).toHaveValue("-6");
  await editor.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(output).toHaveValue("-12");
  await expect(preset).not.toHaveValue("");
  await preset.selectOption("");
  await expect(output).toHaveValue("-6");
});

test("voice buttons load full presets, preserve edits on Undo and expose the Ambient controls", async ({ page }) => {
  await page.setViewportSize({ width: 1040, height: 760 });
  const { editor, preset, voice, starter } = await mountSwitchableSynth(page);
  await preset.selectOption(starter);
  await expect(voice).toBeVisible();
  const chooser = editor.getByRole("group", { name: "Factory voices" });
  const choose = (name: string) => chooser.getByRole("button", { name, exact: true });
  const glide = editor.getByRole("slider", { name: "Glide", exact: true });
  await glide.press("Home");
  await expect(choose("Solo violin")).toBeDisabled();
  await choose("Solo violin").press("Enter");
  await expect(glide).toHaveAttribute("aria-valuenow", "0");
  await choose("Pizzicato strings").press("Enter");
  await expect(preset).toHaveValue("Factory - Starter Pizzicato strings");
  await expect(choose("Pizzicato strings")).toHaveAttribute("aria-pressed", "true");
  await expect(choose("Pizzicato strings")).toBeFocused();
  await editor.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(voice).toBeVisible();
  await expect(glide).toHaveAttribute("aria-valuenow", "0");
  await editor.getByRole("button", { name: "Redo", exact: true }).click();
  await expect(choose("Pizzicato strings")).toHaveAttribute("aria-pressed", "true");
  await choose("Glass aurora").click();
  await expect(preset).toHaveValue("Factory - Starter Glass aurora");
  await expect(editor.getByRole("slider", { name: "Motion", exact: true })).toBeVisible();
  await expect(editor.getByRole("slider", { name: "Rise", exact: true })).toHaveAttribute("aria-valuenow", "550");
  await expect(editor.getByRole("slider", { name: "Release", exact: true })).toHaveAttribute("aria-valuemax", "10000");
  await choose("Tenor sax").click();
  await expect(editor.getByRole("slider", { name: "Rise", exact: true })).toHaveCount(0);
  await expect(editor.getByRole("slider", { name: "Vibrato", exact: true })).toBeVisible();
  expect(await page.evaluate(() => window.freeSuiteQA.writes.some(write => write.id === "studioModel"))).toBe(false);
});

test("switching between the original and Studio editors keeps Default and Undo usable", async ({ page }) => {
  const { editor, preset, voice, starter } = await mountSwitchableSynth(page);
  await expect(editor.getByRole("button", { name: "Modulation", exact: true })).toBeVisible();
  await preset.selectOption(starter);
  await expect(voice).toBeVisible();
  await expect(preset).not.toHaveValue("");
  await preset.selectOption("");
  await expect(editor.getByRole("button", { name: "Modulation", exact: true })).toBeVisible();
  await editor.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(voice).toBeVisible();
  await editor.getByRole("button", { name: "Redo", exact: true }).click();
  await expect(editor.getByRole("button", { name: "Modulation", exact: true })).toBeVisible();
});

test("Compare preserves the original and edited Studio sound across editor changes for one instance", async ({ page }) => {
  const { editor, preset, voice, starter } = await mountSwitchableSynth(page, { outputGain: -14 });
  const side = (name: "A" | "B") => editor.getByRole("button", { name, exact: true });
  const output = editor.getByRole("spinbutton", { name: "Output · dB value" });
  await side("B").click();
  await expect(side("B")).toHaveAttribute("aria-pressed", "true");
  await preset.selectOption(starter);
  await expect(voice).toBeVisible();
  await expect(side("B")).toHaveAttribute("aria-pressed", "true");
  const glide = editor.getByRole("slider", { name: "Glide", exact: true });
  await glide.press("Home");
  await expect(glide).toHaveAttribute("aria-valuenow", "0");

  await side("A").click();
  await expect(side("A")).toHaveAttribute("aria-pressed", "true");
  await expect(editor.getByRole("button", { name: "Modulation", exact: true })).toBeVisible();
  await expect(output).toHaveValue("-14");
  await side("B").click();
  await expect(side("B")).toHaveAttribute("aria-pressed", "true");
  await expect(voice).toBeVisible();
  await expect(glide).toHaveAttribute("aria-valuenow", "0");

  // A new panel at the same track and slot must start with fresh snapshots.
  await mountFreeSuiteEditor(page, "synth", { outputGain: -8 });
  await expect(side("A")).toHaveAttribute("aria-pressed", "true");
  await side("B").click();
  await expect(side("B")).toHaveAttribute("aria-pressed", "true");
  await expect(voice).toHaveCount(0);
  await expect(output).toHaveValue("-8");
});

test("ambient audition latches keys, follows the motion pad and retires on blur", async ({ page }) => {
  await page.setViewportSize({ width: 640, height: 480 });
  await page.evaluate(() => {
    const { schemas } = window.freeSuiteQA;
    const index = schemas.findIndex(item => item.parameters.some(p => p.id === "studioModel" && p.value === 16));
    schemas.unshift(...schemas.splice(index, 1));
  });
  const editor = await mountFreeSuiteEditor(page, "synth");
  const hold = editor.getByRole("button", { name: "Hold keys", exact: true });
  const c = editor.getByRole("button", { name: "Audition C4, MIDI 60", exact: true });
  const e = editor.getByRole("button", { name: "Audition E4, MIDI 64", exact: true });
  const x = editor.getByRole("slider", { name: "Pad colour" });
  const y = editor.getByRole("slider", { name: "Pad motion" });
  const field = editor.locator(".studio-motion-field");
  const events = await page.evaluateHandle(async () => {
    const url = "/src/services/NativeBridge.ts";
    const { nativeBridge } = await import(/* @vite-ignore */ url) as typeof import("../src/services/NativeBridge");
    const log: { token: string; data: number[] }[] = [];
    nativeBridge.sendBuiltInPreview = async (_address, token, note, on, _velocity, _pedal, motion) => {
      if (note !== -2) log.push({ token, data: [note, Number(on), ...motion ?? []] });
      return true;
    };
    nativeBridge.setBuiltInPreviewMotion = async (token, colour, depth) => {
      log.push({ token, data: [colour, depth] });
      return true;
    };
    return log;
  });
  await expect(x).toHaveValue("64");
  await expect(y).toHaveValue("0");
  for (const [width, height] of [[320, 640], [390, 844], [768, 1024], [640, 480]]) {
    await page.setViewportSize({ width, height });
    const preset = editor.getByRole("combobox", { name: "Preset", exact: true });
    await expect(preset).toBeInViewport({ ratio: 1 });
    expect((await preset.boundingBox())!.width).toBeGreaterThan(100);
    await expect(editor.getByRole("button", { name: "Copy A to B" })).toBeInViewport({ ratio: 1 });
    await expect(hold).toBeInViewport({ ratio: 1 });
    await expect(editor.getByRole("spinbutton", { name: "Output · dB value" })).toBeInViewport({ ratio: 1 });
  }
  await hold.click();
  await expect(hold).toHaveAttribute("aria-pressed", "true");
  await expect(field).toBeInViewport({ ratio: .98 });
  await expect(c).toBeInViewport({ ratio: 1 });
  await field.click({ position: { x: 6, y: 6 } });
  await expect(x).toHaveValue("0");
  await expect(y).toHaveValue("127");
  await c.press("Enter");
  await e.click({ position: { x: 4, y: (await e.boundingBox())!.height * .84 } });
  await expect(c).toHaveAttribute("aria-pressed", "true");
  await expect(e).toHaveAttribute("aria-pressed", "true");
  await x.press("End");
  await expect(x).toHaveValue("127");
  await editor.getByRole("button", { name: "Reset colour and motion" }).click();
  await expect(x).toHaveValue("64");
  await expect(y).toHaveValue("0");
  await x.press("PageUp");
  await expect(x).toHaveValue("77");
  await y.press("Shift+ArrowUp");
  await expect(y).toHaveValue("1");
  await c.press("Enter");
  await expect(c).toHaveAttribute("aria-pressed", "false");
  await expect(e).toHaveAttribute("aria-pressed", "true");
  await hold.click();
  await expect(e).toHaveAttribute("aria-pressed", "false");
  await hold.click();
  await c.press("Enter");
  await expect(c).toHaveAttribute("aria-pressed", "true");
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  await expect(hold).toHaveAttribute("aria-pressed", "false");
  await expect(c).toHaveAttribute("aria-pressed", "false");
  await expect.poll(() => events.evaluate(log => log.map(entry => entry.data))).toEqual([
    [0, 127], [60, 1, 0, 127], [64, 1, 0, 127], [127, 127], [64, 0],
    [77, 0], [77, 1], [60, 0], [64, 0], [60, 1, 77, 1], [-1, 0],
  ]);
  expect(new Set(await events.evaluate(log => log.map(entry => entry.token))).size).toBe(1);
  await events.dispose();
  expect(await page.evaluate(() => window.freeSuiteQA.writes)).toEqual([]);
});

test("string transitions choose a playable speed and preserve custom values through Undo", async ({ page }, info) => {
  await page.setViewportSize({ width: 640, height: 480 });
  const editor = await mountFreeSuiteEditor(page, "guitar");
  const modes = editor.getByRole("group", { name: "String transitions" });
  const mode = (name: string) => modes.getByRole("button", { name, exact: true });
  const glide = editor.getByRole("slider", { name: "Glide", exact: true });
  await expect(mode("Chords")).toHaveAttribute("aria-pressed", "true");
  await mode("Hammer / pull").click();
  await expect(glide).toHaveAttribute("aria-valuenow", "12");
  await glide.press("ArrowRight");
  const custom = await glide.getAttribute("aria-valuenow");
  expect(Number(custom)).toBeGreaterThan(12);
  expect(Number(custom)).toBeLessThanOrEqual(25);
  await mode("Hammer / pull").click();
  await expect(glide).toHaveAttribute("aria-valuenow", custom!);
  await mode("Slide").click();
  await expect(glide).toHaveAttribute("aria-valuenow", "80");
  await expect.poll(() => page.evaluate(() => window.freeSuiteQA.gestures
    .filter(event => event.id === "studioGlide").map(event => event.begin))).toEqual([true, false, true, false, true, false]);
  await editor.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(glide).toHaveAttribute("aria-valuenow", custom!);
  await expect(mode("Hammer / pull")).toHaveAttribute("aria-pressed", "true");
  await modes.scrollIntoViewIfNeeded();
  await expect(mode("Chords")).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: info.outputPath("string-transitions.png") });
});
