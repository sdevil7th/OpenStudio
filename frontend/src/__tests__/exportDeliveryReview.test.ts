import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { nativeBridge } from "../services/NativeBridge";
import { useDAWStore } from "../store/useDAWStore";
import { advanceProjectEpoch } from "../utils/projectLifetime";
import { beginRenderBatch } from "../utils/renderBatch";
import { resolveRenderWildcards } from "../utils/renderJobPlanning";

const initial = useDAWStore.getState();

describe("export delivery ownership", () => {
  beforeEach(() => {
    useDAWStore.setState({ renderQueue: [], tracks: [], regions: [], selectedRegionIds: [], selectedClipIds: [], selectedTrackIds: [],
      razorEdits: [], syncClipsWithBackend: async () => {} });
    vi.spyOn(nativeBridge, "clearPitchPreviewRoutesForCorrectedSources").mockResolvedValue(0);
    vi.spyOn(nativeBridge, "clearAllPitchPreviewRoutes").mockResolvedValue(false);
  });
  afterEach(() => { vi.restoreAllMocks(); useDAWStore.setState(initial); });
  it("shares export ownership with the manual dialog and releases after failure", () => {
    const batch = beginRenderBatch(); expect(() => beginRenderBatch()).toThrow(/already running/);
    advanceProjectEpoch(); expect(batch.assertCurrent).toThrow(/project changed/); batch.release();
    beginRenderBatch().release();
  });
  it.each([
    ["$track", { trackName: "Bass: DI/FX" }, "Bass_ DI_FX"],
    ["../../$project", { projectName: "Mix" }, ".._.._Mix"],
    ["CON", {}, "_CON"],
    ["...", {}, "untitled"],
    ["$project-$track", { projectName: "$& $track", trackName: "Lead" }, "$& $track-Lead"],
  ])("keeps wildcard filename %s inside its chosen directory", (template, context, expected) => {
    expect(resolveRenderWildcards(template, context)).toBe(expected);
  });
});
