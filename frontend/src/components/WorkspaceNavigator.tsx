import { useMemo, useState } from "react";
import { useShallow } from "zustand/shallow";
import { useDAWStore } from "../store/useDAWStore";
import { getProjectEpoch } from "../utils/projectLifetime";
import {
  arrangementEntries,
  requestWorkspaceFocus,
  WORKSPACE_REGIONS,
  workspaceRegionAvailable,
  type ArrangementEntry,
} from "../utils/workspaceNavigation";
import { Button, Input, Modal } from "./ui";
export function WorkspaceNavigator({ onClose }: { onClose: () => void }) {
  const { tracks, selected, busy, loading, locked } = useDAWStore(
    useShallow((s) => ({
      tracks: s.tracks,
      selected: s.selectedClipIds,
      busy: s.historyBusy,
      loading: s.isProjectLoading,
      locked: s.globalLocked,
    })),
  );
  const [query, setQuery] = useState(""),
    [limit, setLimit] = useState(100),
    [message, setMessage] = useState("");
  const entries = useMemo(
    () => arrangementEntries(tracks, query),
    [tracks, query],
  );
  const epoch = getProjectEpoch();
  const reveal = (entry: ArrangementEntry, edit = false) => {
    const s = useDAWStore.getState();
    if (epoch !== getProjectEpoch() || s.isProjectLoading || s.historyBusy)
      return;
    const track = s.tracks.find((track) => track.id === entry.trackId),
      clip =
        entry.kind === "audio"
          ? track?.clips.find((clip) => clip.id === entry.clipId)
          : entry.kind === "midi"
            ? track?.midiClips.find((clip) => clip.id === entry.clipId)
            : undefined;
    if (!track || (entry.clipId && !clip)) {
      setMessage("This item changed. Search again.");
      return;
    }
    if (!s.revealProjectTrack(track.id)) {
      setMessage(
        "The track cannot be revealed while its folders are locked or another operation is running.",
      );
      return;
    }
    if (clip) {
      s.selectClip(clip.id);
      useDAWStore.setState({
        scrollX: Math.max(0, clip.startTime * s.pixelsPerSecond - 80),
      });
    }
    onClose();
    if (edit && entry.kind === "midi" && clip) {
      s.openPianoRoll(track.id, clip.id);
      requestWorkspaceFocus("midi");
    } else
      requestWorkspaceFocus(entry.kind === "track" ? "tracks" : "timeline");
  };
  return (
    <Modal
      isOpen
      onClose={onClose}
      title="Navigate Workspace & Clips"
      size="lg"
    >
      <div
        data-comfortable-controls
        className="flex min-w-0 flex-col gap-3 text-sm text-daw-text"
      >
        <p className="text-xs text-daw-text-muted">
          Move keyboard focus to a panel, or search and reveal arrangement
          tracks and audio/MIDI clips. Revealing a hidden track expands its
          folders with Undo.
        </p>
        <nav aria-label="Workspace panels" className="flex flex-wrap gap-2">
          {WORKSPACE_REGIONS.map((region) => (
            <Button
              key={region.id}
              disabled={!workspaceRegionAvailable(region.id) || loading || busy}
              onClick={() => {
                onClose();
                requestWorkspaceFocus(region.id);
              }}
            >
              {region.name}
            </Button>
          ))}
        </nav>
        <Input
          data-autofocus
        label="Find tracks and clips"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setLimit(100);
          }}
          placeholder="Track, clip, type or track notes"
          fullWidth
        />
        <p role="status" className="text-xs">
          {entries.length} matching entries.
          {locked
            ? " Layout expansion is restricted while editing is locked."
            : ""}{" "}
          {message}
        </p>
        <ul
          aria-label="Arrangement entries"
          className="flex max-h-[45dvh] min-w-0 flex-col gap-2 overflow-y-auto"
        >
          {entries.slice(0, limit).map((entry) => (
            <li
              key={entry.key}
              className="flex min-w-0 flex-wrap items-center gap-2 rounded border border-daw-border p-2"
            >
              <div className="min-w-0 basis-full sm:basis-0 sm:flex-1">
                <p className="break-words font-medium">
                  {entry.name}
                  {entry.clipId && selected.includes(entry.clipId)
                    ? " · selected"
                    : ""}
                </p>
                <p className="break-words text-xs text-daw-text-muted">
                  {entry.kind} · {entry.trackName}
                  {entry.clipId
                    ? ` · ${entry.start.toFixed(2)} s · ${entry.duration?.toFixed(2)} s long`
                    : ""}
                  {entry.muted ? " · muted" : ""}
                  {entry.locked ? " · locked" : ""}
                </p>
              </div>
              <Button
                disabled={busy || loading}
                aria-label={`Reveal ${entry.kind} ${entry.name} on ${entry.trackName} at ${entry.start.toFixed(2)} seconds`}
                onClick={() => reveal(entry)}
              >
                Reveal
              </Button>
              {entry.kind === "midi" && (
                <Button
                  disabled={busy || loading}
                  aria-label={`Edit MIDI ${entry.name} on ${entry.trackName}`}
                  onClick={() => reveal(entry, true)}
                >
                  Edit MIDI
                </Button>
              )}
            </li>
          ))}
        </ul>
        {!entries.length && (
          <p>
            No matching arrangement entries. Retained takes and external files
            are listed in Project Manager / Media Pool.
          </p>
        )}
        {entries.length > limit && (
          <Button onClick={() => setLimit((value) => value + 100)}>
            Show next 100 entries
          </Button>
        )}
        <Button onClick={onClose}>Close</Button>
      </div>
    </Modal>
  );
}
