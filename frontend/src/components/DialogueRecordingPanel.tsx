import { useState } from "react";
import { useShallow } from "zustand/shallow";
import { cancelDialogueRecording, recordDialogueCue } from "../services/dialogueRecording";
import { useDialogueRecording } from "../store/dialogueRecordingStore";
import { useDAWStore } from "../store/useDAWStore";
import type { LyricCue, VocalSource } from "../utils/productionDocument";
import { Button, Input, NativeSelect } from "./ui";

export function DialogueRecordingPanel({ cue, saved, blocked, run }: {
  cue: LyricCue; saved: boolean; blocked: boolean; run: (fn: () => Promise<unknown>) => void;
}) {
  const { active, phase, error } = useDialogueRecording();
  const tracks = useDAWStore(useShallow(s => s.tracks));
  const [trackId, setTrackId] = useState("");
  const [countIn, setCountIn] = useState(3);
  const [rights, setRights] = useState<VocalSource["rights"]>("self");
  const [evidence, setEvidence] = useState("");
  const inputs = tracks.filter(t => t.type === "audio" && !t.frozen && !t.recordSafe && !t.linkedVideoOwner && t.inputType !== "midi");
  const target = inputs.find(t => t.id === trackId);
  const armed = tracks.filter(t => t.armed);
  return <details className="rounded border border-daw-border p-3">
    <summary className="cursor-pointer font-medium">Record dialogue to picture</summary>
    <div className="mt-3 space-y-3">
      <div className="flex flex-wrap items-end gap-2">
        <NativeSelect label="ADR input track" value={trackId} onChange={v => setTrackId(String(v))} disabled={active}
          options={[{ value: "", label: "Choose audio track" }, ...inputs.map(t => ({ value: t.id, label: t.name }))]} />
        {target && !target.armed && <Button disabled={blocked || active} onClick={() => run(async () => { await useDAWStore.getState().toggleTrackArmed(trackId); })}>Arm input track</Button>}
        <Input label="Visual count-in (seconds)" type="number" value={countIn} min={0} max={10} step={1}
          disabled={active} onChange={e => setCountIn(Number(e.target.value))} />
      </div>
      <NativeSelect label="ADR recording rights" value={rights} disabled={active} onChange={v => setRights(v as VocalSource["rights"])}
        options={[{value:"self",label:"My own performance"},{value:"permission",label:"Speaker's permission"},{value:"licensed",label:"Licensed recording"}]} />
      <Input label="Performer or permission details" value={evidence} disabled={active} maxLength={2000} onChange={e => setEvidence(e.target.value)} fullWidth />
      {target && (armed.length !== 1 || !target.armed) && <p className="text-xs text-daw-text-secondary">Arm only the selected input for this take.</p>}
      {active ? <Button onClick={() => run(cancelDialogueRecording)}>Cancel cue recording</Button>
        : <Button variant="primary" disabled={blocked || !saved || !target?.armed || armed.length !== 1 || !evidence.trim()}
            onClick={() => run(() => recordDialogueCue(cue.id, trackId, countIn, rights, evidence))}>Record cue</Button>}
      {phase && <p className="text-sm" role="status">{phase}</p>}
      {error && <p className="text-xs text-amber-300" role="alert">{error}</p>}
    </div>
  </details>;
}
