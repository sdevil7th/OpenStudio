import { useEffect, useRef, useState } from "react";
import { createDialogueMicTakes } from "../services/dialogueMicPair";
import { timingSpeakerName } from "../services/overlappingDialogue";
import type { LyricCue, ProductionDocument } from "../utils/productionDocument";
import { Button, Input, NativeSelect } from "./ui";

interface Props {
  cue: LyricCue; partner: LyricCue; document: ProductionDocument; disabled: boolean;
  run: (fn: () => Promise<unknown> | unknown) => void; onCreated: (takes: [string,string]) => void;
}
export function StereoDialogueTakesPanel({cue, partner, document, disabled, run, onCreated}: Props) {
  const available = (cue.dialogue?.takes ?? []).filter(t => {
    const v = document.voices.find(voice => voice.id === t.voiceId);
    return v && !v.channelSource && /\.(wav|flac)$/i.test(v.filePath);
  });
  const [id, setId] = useState("");
  const [channel, setChannel] = useState<0 | 1>(0);
  const [anchor, setAnchor] = useState(String(cue.start));
  const [confirmed, setConfirmed] = useState(false);
  const owner = useRef(0);
  useEffect(() => {
    setConfirmed(false);
    return () => { owner.current++; };
  }, [document, partner.id]);
  const selected = available.find(t => t.id === id) ?? (available.length === 1 ? available[0] : undefined);
  const speaker = timingSpeakerName(document, cue), other = timingSpeakerName(document, partner);
  const reset = () => { owner.current++; setConfirmed(false); };
  return <div className="space-y-2">
    <NativeSelect label="Retained stereo recording" value={selected?.id ?? ""} fullWidth disabled={disabled}
      options={[{value: "", label: "Choose a retained take"}, ...available.map(t => ({value: t.id, label: t.label}))]}
      onChange={v => { reset(); setId(String(v)); }} />
    {!available.length && <p className="text-xs text-daw-text-secondary">Attach the stereo WAV or FLAC under Recording takes for this cue.</p>}
    <div className="grid gap-2 sm:grid-cols-2">
      <Input label="Stereo take starts on timeline (seconds)" type="number" step="any" min={0} disabled={disabled}
        value={anchor} onChange={e => { reset(); setAnchor(e.target.value); }} />
      <NativeSelect label={`${speaker} microphone channel`} disabled={disabled} value={String(channel)}
        options={[{value: "0", label: "Left"}, {value: "1", label: "Right"}]} onChange={v => { reset(); setChannel(v === "1" ? 1 : 0); }} />
    </div>
    <p className="text-xs text-daw-text-secondary">{other} uses the {channel === 0 ? "right" : "left"} microphone.</p>
    <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={confirmed} disabled={disabled}
      onChange={e => { owner.current++; setConfirmed(e.target.checked); }} />Each channel contains only its assigned speaker</label>
    <Button size="sm" disabled={disabled || !confirmed || !selected || !anchor.trim()} onClick={() => run(async () => {
      if (!selected) return;
      const generation = ++owner.current;
      const takes = await createDialogueMicTakes({cueId: cue.id, otherCueId: partner.id, stereoTakeId: selected.id,
        anchor: Number(anchor), firstChannel: channel, confirmed}, () => generation === owner.current);
      onCreated(takes);
    })}>Create two mono takes</Button>
  </div>;
}
