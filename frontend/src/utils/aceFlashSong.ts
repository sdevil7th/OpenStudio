// ACE Music frames caption and lyric text with 21 characters before its
// 4,096-codepoint tokenizer limit. Check the request after arrangement guidance.
export const FLASH_TEXT_LIMIT = 4075;

export function flashSongTextLength(params: Record<string, unknown>) {
  return Array.from(String(params.prompt ?? "").trim()).length
    + Array.from(String(params.lyrics ?? "").trim()).length;
}

export function flashSongProblem(workflow: string, params: Record<string, unknown>): string {
  if (!String(params.prompt ?? "").trim()) return "Describe the sound you want to generate.";
  if (workflow === "lyrics-style" && !String(params.lyrics ?? "").trim())
    return "Add lyrics or switch to Instrumental.";
  if (flashSongTextLength(params) > FLASH_TEXT_LIMIT)
    return "Shorten the description, lyrics or arrangement guidance to 4,075 characters in total.";
  const bpm = Number(params.bpm);
  if (bpm !== 0 && (!Number.isFinite(bpm) || bpm < 40 || bpm > 240))
    return "Use a tempo from 40 to 240 BPM or clear it for automatic tempo.";
  if (!Number.isInteger(params.seed)) return "Enter a whole number for the seed.";
  const score = String(params.score ?? "").trim();
  if (score) {
    const header = /^K:[ \t]*\S[^\n]*\n/m.exec(score);
    const notes = header ? score.slice(header.index + header[0].length)
      .replace(/^[ \t]*[A-Za-z]:.*$|"[^"\n]*"|%[^\n]*/gm, "").trim() : "";
    if (!/[A-Ga-gzZ]/.test(notes) || !/\|[\]:]?$/.test(notes))
      return "Include a K: key in the ABC score and end the last complete bar with |.";
    if (!Number.isInteger(params.scoreSemitones)) return "Transpose by whole semitones.";
  }
  // Arrangement snapshots are kept locally. Only normalized song fields cross the bridge.
  const { _openStudioArrangement, ...song } = params;
  if (new TextEncoder().encode(JSON.stringify(song)).byteLength > 63_000)
    return "Shorten the ABC score or song text. The local request exceeds 63 kB.";
  return "";
}
