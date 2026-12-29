import { afterEach, describe, expect, it, vi } from "vitest";
import { nativeBridge } from "../services/NativeBridge";
import { runProductionTask, useProductionJob } from "../services/productionJobs";

afterEach(() => {
  vi.restoreAllMocks();
  useProductionJob.setState(useProductionJob.getInitialState(), true);
});

describe("AI Tools Setup resume target", () => {
  it.each([
    ["hubModelSetup", { model: "qwen4" }, "qwen4"],
    ["hubModelSetup", { model: "deformer" }, "deformer"],
    ["hubModelSetup", { model: "yue2" }, "yue2"],
    ["speechStockSetup", {}, "stock"],
    ["speechDesignSetup", {}, "voice-design"],
    ["speechCloneSetup", {}, "qwen3-local"],
    ["speechCloneSetup", { provider: "qwen3-local" }, "qwen3-local"],
    ["speechCloneSetup", { provider: "indicf5-local" }, "indicf5-local"],
    ["speechCloneSetup", { provider: "banglabox-local" }, "banglabox-local"],
    ["speechCloneUninstall", { provider: "indicf5-local" }, "indicf5-local"],
    ["speechCloneAsrSetup", {}, "whisper-en"],
    ["speechCloneAsrSetup", { language: "en" }, "whisper-en"],
    ["speechCloneAsrSetup", { language: "es" }, "whisper-multi"],
    ["speechCloneAsrSetup", { language: "de" }, "whisper-multi"],
    ["cueTranslationSetup", { provider: "opus" }, "opus"],
    ["cueTranslationSetup", { provider: "m2m100" }, "m2m100"],
    ["hubModelSetup", { model: "unknown" }, undefined],
    ["speechCloneSetup", { provider: "unknown" }, undefined],
    ["hubModelRun", { model: "deformer" }, undefined],
    ["speechSynthesize", { provider: "indicf5-local" }, undefined],
  ] as const)("tracks only the active row for %s %o", async (mode, options, expected) => {
    vi.spyOn(nativeBridge, "sessionInterchange").mockImplementation(async (action, payload) => {
      const { requestId } = payload as { requestId: string };
      return action === "start" ? { started: true, requestId } : { state: "done", requestId, result: { success: true } };
    });
    const done = runProductionTask(mode, { ...options, installParent: "private-folder" });
    expect(useProductionJob.getState().busy).toBe(true);
    expect(useProductionJob.getState().setupTarget).toBe(expected);
    expect(JSON.stringify(useProductionJob.getState())).not.toContain("private-folder");
    await done;
    expect(useProductionJob.getState().setupTarget).toBeUndefined();
  });

  it("does not retain a target when the desktop rejects setup", async () => {
    vi.spyOn(nativeBridge, "sessionInterchange").mockResolvedValue({ started: false, error: "Busy" });
    await expect(runProductionTask("hubModelSetup", { model: "yue2" })).rejects.toThrow("Busy");
    expect(useProductionJob.getState()).toMatchObject({ busy: false, setupTarget: undefined });
  });
});
