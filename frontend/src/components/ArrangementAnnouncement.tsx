import { useMemo } from "react";
import { useShallow } from "zustand/shallow";
import { useDAWStore } from "../store/useDAWStore";
import { arrangementEntries } from "../utils/workspaceNavigation";
export function ArrangementAnnouncement() {
  const { tracks, clipIds, trackIds } = useDAWStore(
    useShallow((s) => ({
      tracks: s.tracks,
      clipIds: s.selectedClipIds,
      trackIds: s.selectedTrackIds,
    })),
  );
  const text = useMemo(() => {
    const clips = arrangementEntries(tracks, "").filter(
      (entry) => entry.clipId && clipIds.includes(entry.clipId),
    );
    if (clips.length)
      return `${clips.length} clip${clips.length === 1 ? "" : "s"} selected. ${clips
        .slice(0, 3)
        .map(
          (clip) =>
            `${clip.kind} ${clip.name} on ${clip.trackName}, start ${clip.start.toFixed(2)} seconds, duration ${clip.duration?.toFixed(2)} seconds${clip.muted ? ", muted" : ""}${clip.locked ? ", locked" : ""}`,
        )
        .join(". ")}${clips.length > 3 ? ". More clips selected." : ""}`;
    const names = tracks
      .filter((track) => trackIds.includes(track.id))
      .map((track) => track.name);
    return names.length
      ? `Selected tracks: ${names.slice(0, 3).join(", ")}${names.length > 3 ? ` and ${names.length - 3} more` : ""}. No clip selected.`
      : "No arrangement selection.";
  }, [tracks, clipIds, trackIds]);
  return (
    <p
      id="arrangement-selection-summary"
      className="sr-only"
      role="status"
      aria-live="polite"
      aria-atomic="true"
    >
      {text}
    </p>
  );
}
