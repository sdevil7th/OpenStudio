// Match the collected descriptor without exposing the project path, plug-in state
// or account details to the other device. This is a mix-up guard, not authentication.
export function phoneMixName(id: unknown, savedAt: unknown): string {
  if (typeof id !== "string" || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(id) ||
      typeof savedAt !== "number" || !Number.isSafeInteger(savedAt) || savedAt < 1)
    throw Error("Use Prepare for phone in the desktop Project Manager to make a new copy.");
  return `StudioMix-${id}-${savedAt}.wav`;
}

export function phoneMixRange(tracks: ReadonlyArray<{
  clips: ReadonlyArray<{ startTime: number; duration: number }>;
  midiClips?: ReadonlyArray<{ startTime: number; duration: number }>;
}>) {
  let endTime = 0;
  for (const track of tracks) {
    for (const clips of [track.clips, track.midiClips ?? []]) {
      for (const clip of clips) {
        if (!Number.isFinite(clip.startTime) || clip.startTime < 0 || !Number.isFinite(clip.duration) || clip.duration <= 0)
          throw Error("Check the clip positions before preparing this mix.");
        endTime = Math.max(endTime, clip.startTime + clip.duration);
      }
    }
  }
  if (!endTime || endTime > 1800) throw Error("Choose a project with up to 30 minutes of audio or MIDI.");
  // Render from zero to preserve alignment. Include a bounded effects tail.
  const tailLength = Math.min(3000, Math.floor((1800 - endTime) * 1000));
  return { startTime: 0, endTime, addTail: tailLength > 0, tailLength };
}
