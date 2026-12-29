export interface DialogueMicSource {
  originalVoiceId: string;
  sourceSha256: string;
  channel: 0 | 1;
  sampleRate: number;
  sourceStartFrame: number;
  sourceFrameCount: number;
  monoSha256: string;
}

const digest = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const integer = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value);
export function parseDialogueMicSource(value: unknown): DialogueMicSource {
  if (!value || typeof value !== "object") throw new Error("Invalid microphone source identity.");
  const v = value as Record<string, unknown>;
  if (typeof v.originalVoiceId !== "string" || !v.originalVoiceId || v.originalVoiceId.length > 128
      || !digest(v.sourceSha256) || !digest(v.monoSha256) || v.sourceSha256 === v.monoSha256
      || (v.channel !== 0 && v.channel !== 1) || !integer(v.sampleRate) || v.sampleRate < 8000 || v.sampleRate > 96000
      || !integer(v.sourceStartFrame) || v.sourceStartFrame < 0 || !integer(v.sourceFrameCount)
      || v.sourceFrameCount < Math.floor(v.sampleRate / 2) || v.sourceFrameCount > v.sampleRate * 20
      || v.sourceStartFrame + v.sourceFrameCount > 86400 * v.sampleRate)
    throw new Error("Invalid microphone channel, source frames or recording fingerprint.");
  return {originalVoiceId: v.originalVoiceId, sourceSha256: v.sourceSha256, channel: v.channel, sampleRate: v.sampleRate,
    sourceStartFrame: v.sourceStartFrame, sourceFrameCount: v.sourceFrameCount, monoSha256: v.monoSha256};
}
