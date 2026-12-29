import { renderToStaticMarkup } from "react-dom/server";
import type { ComponentProps } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ReferenceTranscriptEditor } from "../components/ReferenceTranscriptEditor";
import { reviewedReferenceWords } from "../components/VoiceReferenceEnrollment";
import type { Button } from "../components/ui";
import * as transcript from "../services/referenceTranscript";
import type { CloneReference } from "../utils/speechSynthesis";

// Vitest runs in Node. Capture the button action while rendering the real form
// so this exercises its load handler without a WebView or access to a vault.
const actions = vi.hoisted(() => new Map<string, () => void>());
vi.mock("../components/ui", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../components/ui")>();
  return {
    ...actual,
    Button: (props: ComponentProps<typeof Button>) => {
      if (typeof props.children === "string" && !props.disabled && props.onClick)
        actions.set(props.children, props.onClick as () => void);
      return <actual.Button {...props} />;
    },
  };
});

const reference: CloneReference = {
  id: "a".repeat(32),
  sha256: "b".repeat(64),
  label: "Test voice",
  scope: "Tests",
  evidence: "Synthetic fixture",
  rights: "permission",
  duration: 3.5,
  sampleRate: 24000,
  start: 1,
  createdAt: 1,
  transcript: { version: 1, language: "en", revision: 2, sha256: "c".repeat(64) },
};

afterEach(() => {
  actions.clear();
  vi.restoreAllMocks();
});

describe("reference review during enrollment", () => {
  it("accepts an empty optional Qwen transcript and requires review for any supplied words", () => {
    expect(reviewedReferenceWords("optional", "  ", false)).toBe("");
    expect(reviewedReferenceWords("optional", "English words", false)).toBeNull();
    expect(reviewedReferenceWords("optional", "English words", true)).toBe("English words");
  });

  it("keeps the IndicF5 requirement and audio-only enrollment separate", () => {
    expect(reviewedReferenceWords("required", "  ", true)).toBeNull();
    expect(reviewedReferenceWords("required", "नमस्ते", false)).toBeNull();
    expect(reviewedReferenceWords("required", "नमस्ते", true)).toBe("नमस्ते");
    expect(reviewedReferenceWords("none", "Unused draft", true)).toBe("");
  });
});

describe("private transcript editor", () => {
  function renderEditor(voice = reference) {
    const onSaved = vi.fn();
    const onStale = vi.fn();
    const run = vi.fn((action: () => Promise<unknown>) => action());
    const html = renderToStaticMarkup(
      <ReferenceTranscriptEditor
        reference={voice}
        startBlank={!voice.transcript?.sha256}
        engine="qwen3-local"
        blocked={false}
        onSaved={onSaved}
        onStale={onStale}
        run={run}
      />,
    );
    return { html, onSaved, onStale, run };
  }

  it("keeps loading separate from saving or selecting the voice", async () => {
    const read = vi.spyOn(transcript, "loadReferenceTranscript")
      .mockResolvedValue({ reference, transcriptText: "Private draft" });
    const save = vi.spyOn(transcript, "saveReferenceTranscript");
    const { html, onSaved, run } = renderEditor();
    expect(read).not.toHaveBeenCalled();
    expect(html).not.toContain("Private draft");
    expect(html).not.toContain("<textarea");
    actions.get("Load saved reference transcript")!();
    await run.mock.results[0].value;
    expect(read).toHaveBeenCalledWith(reference);
    expect(onSaved).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
  });

  it("rejects a changed vault revision instead of overwriting or selecting it", async () => {
    vi.spyOn(transcript, "loadReferenceTranscript").mockResolvedValue({
      reference: { ...reference, transcript: { ...reference.transcript!, revision: 3 } },
      transcriptText: "Changed words",
    });
    const { onSaved, onStale, run } = renderEditor();
    actions.get("Load saved reference transcript")!();
    await expect(run.mock.results[0].value).rejects.toThrow(/saved words changed/);
    expect(onStale).toHaveBeenCalledOnce();
    expect(onSaved).not.toHaveBeenCalled();
  });

  it("opens a cleared transcript for correction and still requires review", () => {
    const { html } = renderEditor({
      ...reference, transcript: { ...reference.transcript!, sha256: "", revision: 3 },
    });
    expect(html).toContain("Reference interval transcript");
    expect(html).toContain("Language spoken in reference");
    expect(html).not.toContain("Load saved reference transcript");
    expect(actions.has("Save protected transcript")).toBe(false);
    expect(actions.has("Clear saved reference transcript")).toBe(false);
  });
});
