import {cloneEngines} from "../utils/cloneLanguages";
import {WorkflowHelp} from "./WorkflowHelp";
import { useEffect, useRef, useState } from "react";
import { useShallow } from "zustand/shallow";
import { useDAWStore } from "../store/useDAWStore";
import type { LyricCue } from "../utils/productionDocument";
import type { SpeechResult } from "../utils/speechSynthesis";
import { bindingFor } from "../utils/dialogueVariants";
import { checkCharacterVoice, clearCharacterVoice, clearLineVoiceOverride, generateCharacterSpeech, type ResolvedCharacterVoice } from "../services/characterVoice";
import { Button } from "./ui";

interface Props {
  cue: LyricCue | null;
  saved: boolean;
  blocked: boolean;
  run: (fn: () => Promise<unknown> | unknown) => void;
  onResult: (result: SpeechResult) => Promise<void>;
  onLoadStock: (value: Extract<ResolvedCharacterVoice, { provider: "windows-local" }>) => void;
}
export function CharacterVoicePanel({ cue, saved, blocked, run, onResult, onLoadStock }: Props) {
  const character = useDAWStore(useShallow(s => s.productionDocument.characters?.find(c => c.id === cue?.dialogue?.characterId)));
  const [checked, setChecked] = useState<ResolvedCharacterVoice | null>(null);
  const alive = useRef(true), ticket = useRef(0);
  useEffect(() => { alive.current = true; return () => { alive.current = false; ++ticket.current; }; }, []);
  useEffect(() => { ++ticket.current; setChecked(null); }, [character, cue?.id, cue?.dialogue?.language, cue?.voiceOverride, saved]);
  const binding = bindingFor(cue,character);
  const lineOnly = !!cue?.voiceOverride;
  const check = async (load = false) => {
    if (!cue) return;
    const revision = ++ticket.current;
    setChecked(null);
    const result = await checkCharacterVoice(cue.id);
    if (!alive.current || revision !== ticket.current) return;
    setChecked(result);
    if (load && result.provider === "windows-local") onLoadStock(result);
  };
  return <section aria-label="Character voice binding" className="space-y-2 rounded bg-daw-dark p-3">
    <h4 className="font-medium">{lineOnly ? "Line voice" : "Character voice"}{character ? ` · ${character.name}` : ""}</h4>
    {!character && !lineOnly ? <p className="text-xs">Assign this saved speech cue to a character in Dialogue & Dubbing to reuse a voice across its cues.</p> : <>
      {binding ? <WorkflowHelp title="Character voice help">{binding.provider === "windows-local" ? "Installed stock voice" : cloneEngines[binding.provider].name}: {binding.voiceName} · {binding.language} · rate {binding.rate}× · pitch {binding.pitch}</WorkflowHelp>
        : <p className="text-xs">No saved voice. Choose a voice below, then save it for this character.</p>}
      {binding&&<div className="flex flex-wrap gap-2">
        <Button disabled={blocked || !saved || !binding} onClick={() => run(() => check())}>{lineOnly ? "Check line voice" : "Check character voice"}</Button>
        {binding?.provider === "windows-local" && <Button disabled={blocked || !saved} onClick={() => run(() => check(true))}>Load character stock controls</Button>}
        <Button data-speech-generate disabled={blocked || !saved || !binding || !checked?.ready} onClick={() => run(async () => {
          if (!cue) return;
          const result = await generateCharacterSpeech(cue.id);
          if (alive.current) await onResult(result);
        })}>{lineOnly ? "Generate with line voice" : "Generate with character voice"}</Button>
        <Button disabled={blocked || !saved || !binding} onClick={() => run(() => cue && (lineOnly ? clearLineVoiceOverride(cue.id) : clearCharacterVoice(cue.id)))}>{lineOnly ? "Clear line override" : "Clear character voice"}</Button>
      </div>}
      {checked && <p role="status" className="text-xs break-words">{checked.reason}</p>}
      {checked && checked.provider !== "windows-local" && <p className="text-xs break-words">Current allowed use: {checked.reference.scope}<br/>Permission evidence: {checked.reference.evidence}</p>}
      <WorkflowHelp title="Character voice help">Each character can have a voice for each cue language. Check availability before generation; it is checked again when generating. Save/replace/clear supports Undo and affects future requests, not accepted takes. Cloning references stay private to their Windows user; this binding does not copy their audio or grant new permission.</WorkflowHelp>
    </>}
  </section>;
}
