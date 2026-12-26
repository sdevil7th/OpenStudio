import type { LyricCue } from "../../utils/productionDocument";

// Editorial guide only. Never use an estimate for fitting, acceptance or cutting audio.
export function estimatedSeconds(text: string) {
  const tokens = text.match(/[\p{L}\p{M}\d]+(?:[.,’']\d+)*|[。！？।॥!?,.]+/gu) || [];
  let seconds = 0;
  for (const token of tokens) {
    if (/^[。！？।॥!?,.]/u.test(token)) seconds += token === "," ? 0.12 : 0.22;
    else if (/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(token))
      seconds += Array.from(token).length / 5;
    else seconds += Math.max(0.32, Array.from(token.replace(/\p{M}/gu, "")).length / 14);
  }
  return seconds ? Math.max(0.5, seconds) : 0;
}

export function cueWindow(cues: LyricCue[], cue: LyricCue, reading: number) {
  const index = cues.indexOf(cue);
  const lines = cues.slice(Math.max(0, index - 1), index + 2);
  const span = Math.max(0.01, cue.end - cue.start, reading);
  const start = Math.max(0, cue.start - span * 0.5);
  const end = cue.start + span * 1.5;
  const percent = (t: number) => (100 * (t - start)) / (end - start);
  return lines
    .filter((line) => line.end > start && line.start < end)
    .map((line) => {
      const left = Math.max(0, percent(line.start));
      const right = Math.min(100, percent(line.end));
      return {
        line,
        left,
        width: right - left,
        audio: line === cue ? percent(line.start + reading) - left : 0,
        overlaps: line !== cue && line.end > cue.start && line.start < cue.end,
        overrun: line !== cue && line.start >= cue.end && line.start < cue.start + reading - 1e-7,
      };
    });
}
