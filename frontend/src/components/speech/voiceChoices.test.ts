import { describe, expect, it } from "vitest";
import { choiceForLanguage, resolveChoice, stock, type Choice } from "./voiceChoices";

const selected: Choice = { tag: "en", provider: "qwen3-local", id: "selected" };
const ready = { available: true, ready: true, reason: "" };
const statuses = { "indicf5-local": ready, "qwen3-local": ready };

describe("Changing the output language", () => {
  it("keeps the selected speaker even if the reference or the next model is unavailable", () => {
    const hi = choiceForLanguage("hi", selected, [], {});
    expect(hi).toEqual({ tag: "hi", provider: "indicf5-local", id: selected.id });
    expect(resolveChoice(hi, [], [], statuses).ready).toBe(false);
    expect(choiceForLanguage("en", hi, [], statuses)).toEqual(selected);
  });

  it("retains an explicit compatible model and can choose a ready audio-only model", () => {
    const options = { ...statuses, "banglabox-local": ready };
    expect(choiceForLanguage("bn", selected, [], options).provider).toBe("banglabox-local");
    expect(choiceForLanguage("bn", { ...selected, provider: "indicf5-local" }, [], options).provider)
      .toBe("indicf5-local");
  });

  it("never reuses a system ID as a private speaker ID", () => {
    expect(choiceForLanguage("hi", { ...selected, provider: stock }, [], statuses)).toEqual({ tag: "hi" });
    expect(choiceForLanguage("fr", { tag: "en" }, [], statuses)).toEqual({ tag: "fr" });
  });
});
