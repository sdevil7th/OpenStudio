import { describe, expect, it } from "vitest";
import { ACE_STEP_MODEL_ID, STABLE_AUDIO_3_MODEL_ID } from "../data/aiWorkflows";
import { buildAIClipGenerationRequestParams } from "../components/AIClipGenerationModal";
import modalSource from "../components/AIClipGenerationModal.tsx?raw";
import trackHeaderSource from "../components/AITrackHeader.tsx?raw";
import workflowModalSource from "../components/AIWorkflowModal.tsx?raw";

describe("AI clip generation modal", () => {
  const source = { id: "clip", filePath: "source.wav", name: "Source", startTime: 10, duration: 8, offset: 3,
    color: "#fff", volumeDB: 0, fadeIn: 0, fadeOut: 0 };
  it("uses the captured inpaint selection rather than stale parameter fields", () => {
    const request = buildAIClipGenerationRequestParams({ params: { inpaint_start: 0, inpaint_end: 8, repainting_start: 0, repainting_end: 8 },
      modelId: STABLE_AUDIO_3_MODEL_ID, sourceTrack: { id: "track", name: "Source" }, sourceClip: source,
      workflowRange: { start: 2, end: 5 }, extensionDuration: 20, transportTempo: 120, timeSignature: { numerator: 4, denominator: 4 } });
    expect(request).toMatchObject({ inpaint_start: 2, inpaint_end: 5, repainting_start: 2, repainting_end: 5,
      source: { clipOffset: 3, clipDuration: 8, inpaintRange: { start: 2, end: 5 } } });
  });
  it("keeps target-time ACE timing when arrangement context is enabled", () => {
    const request = buildAIClipGenerationRequestParams({ params: { useArrangementContext: true, bpm: 60, timesignature: "3/4" },
      modelId: ACE_STEP_MODEL_ID, sourceTrack: { id: "track", name: "Source" }, sourceClip: source,
      workflowRange: null, extensionDuration: 20, transportTempo: 120, timeSignature: { numerator: 4, denominator: 4 } });
    expect(request).toMatchObject({ bpm: 60, timesignature: "3/4" });
  });
  it("retains direction guidance for Stable Audio source workflows", () => {
    expect(modalSource).toContain("stableSourcePromptMissing");
    expect(modalSource).toContain("Stable Audio source workflows need a direction prompt.");
  });

  it("does not render misleading ETA or remaining-time text", () => {
    for (const source of [modalSource, workflowModalSource, trackHeaderSource]) {
      expect(source).not.toContain("formatEtaLabel");
      expect(source).not.toContain("s left");
      expect(source).not.toContain("m ${seconds}s left");
    }
    expect(modalSource).toContain("formatElapsedLabel(progress.elapsedMs)");
    expect(workflowModalSource).toContain("formatElapsedLabel(track.aiGenerationElapsedMs)");
    expect(trackHeaderSource).toContain("formatElapsedLabel(track.aiGenerationElapsedMs)");
  });

  it("injects project timing into ACE source clip requests", () => {
    const request = buildAIClipGenerationRequestParams({
      params: { prompt: "make a close variation", audio_cover_strength: 0.85 },
      modelId: ACE_STEP_MODEL_ID,
      sourceTrack: { id: "track-source", name: "Source" },
      sourceClip: {
        id: "clip-source",
        filePath: "C:/audio/source.wav",
        name: "Loop",
        startTime: 4,
        duration: 8,
        offset: 1,
        color: "#38bdf8",
        volumeDB: 0,
        fadeIn: 0,
        fadeOut: 0,
      },
      workflowRange: null,
      extensionDuration: 20,
      transportTempo: 100,
      timeSignature: { numerator: 4, denominator: 4 },
    });

    expect(request).toMatchObject({
      bpm: 100,
      timesignature: "4/4",
      source: {
        filePath: "C:/audio/source.wav",
        clipOffset: 1,
        clipDuration: 8,
        sourceClipStartTime: 4,
      },
    });
  });

  it("leaves Stable Audio source clip requests model-specific", () => {
    const request = buildAIClipGenerationRequestParams({
      params: { prompt: "make a close variation" },
      modelId: STABLE_AUDIO_3_MODEL_ID,
      sourceTrack: { id: "track-source", name: "Source" },
      sourceClip: {
        id: "clip-source",
        filePath: "C:/audio/source.wav",
        name: "Loop",
        startTime: 4,
        duration: 8,
        offset: 0,
        color: "#38bdf8",
        volumeDB: 0,
        fadeIn: 0,
        fadeOut: 0,
      },
      workflowRange: null,
      extensionDuration: 20,
      transportTempo: 100,
      timeSignature: { numerator: 4, denominator: 4 },
    });

    expect(request).not.toHaveProperty("bpm");
    expect(request).not.toHaveProperty("timesignature");
  });
});
