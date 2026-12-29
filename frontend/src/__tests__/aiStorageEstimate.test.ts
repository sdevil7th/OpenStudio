import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AIStorageEstimate } from "../components/AIStorageEstimate";
import { MINIMAX_MUSIC_3_MODEL_ID, STABLE_AUDIO_3_MODEL_ID } from "../data/aiWorkflows";

describe("Windows AI storage estimates", () => {
  it("accounts for the optional BF16 copy alongside MiniMax Original", () => {
    const text = renderToStaticMarkup(createElement(AIStorageEstimate, {
      modelId: MINIMAX_MUSIC_3_MODEL_ID, variant: "original",
    }));
    expect(text).toContain("33.38 GB prepared / 28.52 GB without preparation");
  });
  it("distinguishes prepared and legacy MiniMax INT8 layouts", () => {
    const text = renderToStaticMarkup(createElement(AIStorageEstimate, {
      modelId: MINIMAX_MUSIC_3_MODEL_ID, variant: "int8",
    }));
    expect(text).toContain("28.52 GB");
    expect(text).toContain("15.90 GB prepared / 20.76 GB legacy");
  });
  it("shows the original download and the smaller installed INT8 model separately", () => {
    const text = renderToStaticMarkup(createElement(AIStorageEstimate, {
      modelId: STABLE_AUDIO_3_MODEL_ID, variant: "int8",
    }));
    expect(text).toContain("10.44 GB");
    expect(text).toContain("3.76 GB");
    expect(text).toContain("30 GB");
  });

  it("keeps model and runtime free space separate, including a full disk", () => {
    const text = renderToStaticMarkup(createElement(AIStorageEstimate, {
      modelId: STABLE_AUDIO_3_MODEL_ID, variant: "int8",
      status: {
        runtimeInstalled: true, modelInstalled: false,
        storage: {
          checkedAt: 1700000000000,
          models: { path: "D:/models", freeBytes: 0 },
          runtime: { path: "C:/other-runtime" },
          ace: { path: "E:/other-cache" },
          diffusers: { path: "G:/runtime", freeBytes: 45100000000 },
        },
      },
    }));
    expect(text).toContain("0.00 GB free");
    expect(text).toContain("45.10 GB free");
    expect(text).toContain("G:/runtime");
    expect(text).not.toContain("C:/other-runtime");
    expect(text).not.toContain("E:/other-cache");
  });

  it("includes the stem runtime and workspace for a five-minute song", () => {
    const text = renderToStaticMarkup(createElement(AIStorageEstimate, { variant: "original" }));
    expect(text).toContain("2.00 GB CPU / 6.16 GB CUDA");
    expect(text).toContain("Extra for a 5-minute job");
    expect(text).toContain("2.34 GB");
  });
});
