import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { aiSetupActivity, MainToolbar } from "../components/MainToolbar";

it("keeps the AI button generic when idle", () => {
  const html = renderToStaticMarkup(<MainToolbar onOpenSettings={() => {}}/>);
  expect(html).toContain('aria-label="AI Tools"');
  expect(html).toContain('title="AI Tools Setup · Manage models for music, stems, speech and language"');
});

it.each(["hubModelSetup", "speechStockSetup", "speechCloneSetup", "speechCloneUninstall",
  "speechDesignSetup", "speechCloneAsrSetup", "cueTranslationSetup"])("shows %s activity only while running", mode => {
  const running = { mode, busy: true, phase: "Checking files", error: "" };
  expect(aiSetupActivity(running)).toBe("Checking files");
  expect(aiSetupActivity({ ...running, error: "one task failed" })).toBe("Recheck the current task");
  expect(aiSetupActivity({ ...running, busy: false, error: "old error" })).toBe("");
});

it.each(["hubModelRun", "speechSynthesize", "videoExport", "cueTranslate"])("does not present %s as setup", mode => {
  expect(aiSetupActivity({ mode, busy: true, phase: "Working", error: "" })).toBe("");
});
