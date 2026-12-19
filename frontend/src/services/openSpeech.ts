import { useDAWStore } from "../store/useDAWStore";

type SpeechEntry =
  | { mode: "narrate"; reference?: { trackId: string; clipId: string } }
  | { mode: "dub"; preferPlayhead?: boolean; cueId?: string };

// Capture the selection here. Opening a modal can retire the timeline menu and change focus.
export function openSpeech(entry: SpeechEntry) {
  const state = useDAWStore.getState();
  if (entry.mode === "narrate") {
    const reference = entry.reference;
    useDAWStore.setState({
      productionPanel: entry.mode,
      speechClip: reference
        ? {
            ...reference,
            projectId: state.projectPersistentId,
            range: state.timeSelection ? { ...state.timeSelection } : null,
          }
        : null,
    });
    return;
  }
  const lines = state.productionDocument.cues.filter((line) => line.dialogue && line.kind === "speech");
  const time = state.transport.currentTime;
  const underCursor = lines.find((line) => line.start <= time && line.end > time);
  const selected = lines.find((line) => line.id === (entry.cueId || state.productionCueId));
  const cue = entry.preferPlayhead ? (underCursor ?? selected) : (selected ?? underCursor);
  useDAWStore.setState({ productionPanel: entry.mode, speechClip: null, productionCueId: cue?.id ?? "" });
}
