import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HubModelSetup } from "../components/HubModelSetup";
import { hubLabels, installHubModel, runHubModel, type HubModel } from "../services/hubModels";
import * as hub from "../services/hubModels";
import { openModelSetup } from "../services/aiSetup";
import * as production from "../services/productionJobs";
import { useDAWStore } from "../store/useDAWStore";

const initial = useDAWStore.getState();
afterEach(() => { vi.restoreAllMocks(); useDAWStore.setState(initial); });

describe("Hub tools in the shared installer", () => {
  it.each(Object.keys(hubLabels) as HubModel[])("opens %s without launching the installer", async model => {
    const start = vi.spyOn(production,"runProductionTask");
    openModelSetup(model);
    expect(useDAWStore.getState()).toMatchObject({showAiToolsSetup:true, aiToolsSetupRequestedFeature:model});
    const html = renderToStaticMarkup(<HubModelSetup model={model} />);
    expect(html).toContain(hubLabels[model]);
    expect(html.includes("Noncommercial use only")).toBe(model !== "qwen4");
    await expect(installHubModel(model,false)).rejects.toThrow(/Confirm/);
    expect(start).not.toHaveBeenCalled();
  });
  it("rechecks actual readiness after mismatched, interrupted and successful setup",async () => {
    const start = vi.spyOn(production,"runProductionTask")
      .mockResolvedValueOnce({model:"qwen4",ready:true})
      .mockRejectedValueOnce(new Error("Cancelled"))
      .mockResolvedValueOnce({model:"deformer",ready:true});
    await expect(installHubModel("deformer",true)).rejects.toThrow(/verified/);
    expect(useDAWStore.getState().modelSetupRevision).toBe(initial.modelSetupRevision+1);
    await expect(installHubModel("deformer",true)).rejects.toThrow(/Cancelled/);
    expect(useDAWStore.getState().modelSetupRevision).toBe(initial.modelSetupRevision+2);
    await installHubModel("deformer",true);
    expect(start).toHaveBeenLastCalledWith("hubModelSetup",{model:"deformer",confirmed:true});
    expect(useDAWStore.getState().modelSetupRevision).toBe(initial.modelSetupRevision+3);
  });
  it("keeps a background failure on its own card across navigation and clears it when retrying", async () => {
    const readiness = vi.spyOn(hub, "useHubModelStatus").mockReturnValue({ checking: false, ready: false, error: "" });
    const card = (model: HubModel) => renderToStaticMarkup(<HubModelSetup model={model}/>);
    let fail!: (error: Error) => void;
    const start = vi.spyOn(production, "runProductionTask")
      .mockImplementationOnce(() => new Promise((_, reject) => { fail = reject; }))
      .mockResolvedValueOnce({ model: "yue2", ready: true });
    openModelSetup("yue2");
    expect(card("yue2")).not.toContain('role="alert"');
    const pending = installHubModel("yue2", true);
    expect(card("yue2")).toContain("Installing…");
    openModelSetup("deformer");
    expect(card("deformer")).not.toContain("Installing…");
    fail(new Error("Could not install the audio libraries."));
    await expect(pending).rejects.toThrow(/audio libraries/);
    expect(card("deformer")).not.toContain('role="alert"');
    useDAWStore.getState().closeAiToolsSetup();
    openModelSetup("yue2");
    expect(card("yue2")).toContain("Could not install the audio libraries.");
    expect(card("yue2")).toContain("Needs attention");
    // An unsuccessful repair may leave a usable installation.
    readiness.mockReturnValue({ checking: false, ready: true, error: "" });
    expect(card("yue2")).toContain("YuE2 · Installed");
    expect(card("yue2")).toContain("Verify and repair YuE2");
    expect(card("yue2")).toContain("Last setup attempt failed.");
    const retry = installHubModel("yue2", true);
    expect(card("yue2")).not.toContain('role="alert"');
    await retry;
    expect(card("yue2")).not.toContain('role="alert"');
    expect(start).toHaveBeenCalledTimes(2);
  });
  it("refuses empty or mismatched results without invoking setup",async () => {
    const start=vi.spyOn(production,"runProductionTask")
      .mockResolvedValueOnce({model:"qwen4",text:" "})
      .mockResolvedValueOnce({model:"yue2",files:{song:"bad.txt"}})
      .mockResolvedValueOnce({model:"deformer",files:{bass:"bass.wav"}});
    await expect(runHubModel("qwen4",{model:"yue2"})).rejects.toThrow(/draft/);
    await expect(runHubModel("yue2",{})).rejects.toThrow(/audio files/);
    await expect(runHubModel("yue2",{})).rejects.toThrow(/another model/);
    expect(start.mock.calls.map(c=>c[0])).toEqual(Array(3).fill("hubModelRun"));
    expect(start.mock.calls[0][1].model).toBe("qwen4");
  });
  it("rechecks moved model files without starting a download", async () => {
    const start = vi.spyOn(production,"runProductionTask").mockRejectedValueOnce(new Error("Missing pack"));
    await expect(runHubModel("yue2",{})).rejects.toThrow(/Missing pack/);
    expect(start).toHaveBeenCalledTimes(1);
    expect(start).toHaveBeenCalledWith("hubModelRun", {model:"yue2"});
    expect(useDAWStore.getState().modelSetupRevision).toBe(initial.modelSetupRevision+1);
  });
});
