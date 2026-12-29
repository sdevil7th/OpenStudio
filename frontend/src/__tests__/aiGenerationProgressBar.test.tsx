import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { AIGenerationProgressBar, formatGenerationStageProgress } from "../components/AIGenerationProgressBar";

it("reserves 100% for a completed generation stage, including the accessible label", () => {
  const part = 767 / 768;
  expect(renderToStaticMarkup(<AIGenerationProgressBar value={part} />))
    .toContain('aria-valuetext="99% of stage"');
  expect(formatGenerationStageProgress(1)).toBe("100% of stage");
  expect(formatGenerationStageProgress(1.1)).toBe("100% of stage");
  expect(formatGenerationStageProgress(0.456)).toBe("46% of stage");
  expect(formatGenerationStageProgress(-1)).toBe("In progress");
  expect(formatGenerationStageProgress(NaN)).toBe("In progress");
});
