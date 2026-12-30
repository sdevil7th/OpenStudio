import { useState, type FormEvent } from "react";
import { Edit2, Plus, Trash2 } from "lucide-react";
import { useShallow } from "zustand/react/shallow";
import { useDAWStore, type TempoMarker } from "../store/useDAWStore";
import { Button, Input, Modal, ModalContent } from "./ui";

interface TempoDraft {
  markerId?: string;
  seconds: string;
  bpm: string;
}

export function TempoMapPanel({ onClose }: { onClose: () => void }) {
  const { markers, baseTempo, locked, recording, historyBusy, loading, seekTo } = useDAWStore(useShallow(s => ({
    markers: s.tempoMarkers, baseTempo: s.transport.tempo, locked: s.globalLocked || s.lockSettings.markers,
    recording: s.transport.isRecording, historyBusy: s.historyBusy, loading: s.isProjectLoading, seekTo: s.seekTo,
  })));
  const [draft, setDraft] = useState<TempoDraft | null>(null);
  const blocked = locked || recording || historyBusy || loading;
  const occupied = !!draft?.seconds.trim() && markers.some(marker => marker.id !== draft.markerId && marker.time === Number(draft.seconds));
  const begin = (marker?: TempoMarker) => {
    const state = useDAWStore.getState();
    const time = marker?.time ?? state.transport.currentTime;
    setDraft({ markerId: marker?.id, seconds: String(time), bpm: String(marker?.tempo ?? state.getTempoAtTime(time)) });
  };
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (blocked || occupied || !draft || !draft.seconds.trim() || !draft.bpm.trim()) return;
    const time = Number(draft.seconds);
    const tempo = Number(draft.bpm);
    if (!Number.isFinite(time) || time < 0 || !Number.isFinite(tempo) || tempo < 10 || tempo > 300) return;
    const state = useDAWStore.getState();
    if (draft.markerId) state.updateTempoMarker(draft.markerId, { time, tempo });
    else state.addTempoMarker(time, tempo);
    setDraft(null);
  };

  return <Modal isOpen onClose={onClose} title="Tempo Map" size="sm">
    <ModalContent className="space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <span className="text-xs text-daw-text-secondary">Base tempo <strong className="text-daw-text">{baseTempo} BPM</strong></span>
      <Button size="sm" disabled={blocked || !!draft} onClick={() => begin()}><Plus size={13} aria-hidden="true" /> Add at playhead</Button>
    </div>
    {locked && <p role="status" className="text-xs text-daw-text-muted">Marker editing is locked.</p>}
    {recording && <p role="status" className="text-xs text-daw-text-muted">Stop recording to edit tempo changes.</p>}
    {draft && <form onSubmit={submit} className="space-y-3 rounded border border-daw-border p-2">
      <div className="grid grid-cols-2 gap-2">
        <Input autoFocus type="number" min={0} step="any" required fullWidth size="sm" label="Time (seconds)"
          error={occupied ? "A change already starts here." : undefined}
          disabled={blocked} value={draft.seconds} onChange={e => setDraft({ ...draft, seconds: e.target.value })} />
        <Input type="number" min={10} max={300} step="any" required fullWidth size="sm" label="Tempo (BPM)"
          disabled={blocked} value={draft.bpm} onChange={e => setDraft({ ...draft, bpm: e.target.value })} />
      </div>
      <div className="flex flex-wrap justify-end gap-2">
        <Button size="sm" type="button" onClick={() => setDraft(null)}>Cancel</Button>
        <Button size="sm" type="submit" variant="primary" disabled={blocked || occupied}>{draft.markerId ? "Save change" : "Add tempo change"}</Button>
      </div>
    </form>}
    {markers.length === 0 ? <p className="text-xs text-daw-text-muted">No tempo changes.</p> : <ul className="divide-y divide-daw-border">
      {markers.map(marker => {
        const location = `${Number(marker.time.toFixed(3))} s`;
        return <li key={marker.id} className="flex items-center gap-1 py-1.5">
          <Button size="sm" variant="ghost" onClick={() => void seekTo(marker.time)} aria-label={`Go to tempo change at ${location}`}>
            <span className="tabular-nums">{location}</span>
          </Button>
          <span className="min-w-0 flex-1 break-words text-xs tabular-nums">{marker.tempo} BPM</span>
          <Button size="icon-sm" variant="ghost" disabled={blocked || !!draft} onClick={() => begin(marker)}
            aria-label={`Edit tempo change at ${location}`} title="Edit tempo change"><Edit2 size={13} /></Button>
          <Button size="icon-sm" variant="ghost" disabled={blocked || !!draft} onClick={() => useDAWStore.getState().removeTempoMarker(marker.id)}
            aria-label={`Delete tempo change at ${location}`} title="Delete tempo change"><Trash2 size={13} /></Button>
        </li>;
      })}
    </ul>}
    </ModalContent>
  </Modal>;
}
