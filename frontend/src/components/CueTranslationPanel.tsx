import { useId, useState } from "react";
import { createReviewedTranslation, draftCueTranslation, setTranslationDraft, type CueTranslationDraft } from "../services/dubbingPreparation";
import { useDAWStore } from "../store/useDAWStore";
import { useShallow } from "zustand/shallow";
import { runProductionTask } from "../services/productionJobs";
import type { LyricCue } from "../utils/productionDocument";
import { primaryLanguage, supportsTranslation, translationLanguages, type TranslationProvider } from "../utils/cueTranslation";
import { Button, Checkbox, Input, NativeSelect, Textarea } from "./ui";

interface Props {
  cue: LyricCue | null;
  saved: boolean;
  blocked: boolean;
  run: (task: () => unknown) => void;
}

const displayNames = new Intl.DisplayNames(["en"], {type:"language"});

export function CueTranslationPanel({ cue, saved, blocked, run }: Props) {
  const stored = useDAWStore(useShallow(s => s.translationDrafts.get(cue?.id ?? "")));
  const sourceLanguage = cue?.dialogue?.language ?? "und";
  const english = primaryLanguage(sourceLanguage) === "en";
  const languageList = useId();
  const draft: CueTranslationDraft = stored ?? {sourceText: cue?.text ?? "", sourceLanguage, sourceStart: cue?.start ?? 0,
    sourceEnd: cue?.end ?? 0, target:english ? "es" : "en", text:"", reviewed:false};
  const {target, text, reviewed, attribution} = draft;
  const provider = draft.provider ?? (english ? "opus" : "m2m100");
  const supported = supportsTranslation(provider, sourceLanguage, target);
  const stale = !!stored && (stored.sourceText !== cue?.text || stored.sourceLanguage !== sourceLanguage ||
    stored.sourceStart !== cue?.start || stored.sourceEnd !== cue?.end);
  const edit = (change: Partial<CueTranslationDraft>) => {
    if (cue) setTranslationDraft(cue.id, {...draft, ...change});
  };
  const [ready, setReady] = useState<TranslationProvider>();
  return <details className="space-y-2"><summary>Reviewed translation alternative</summary>
    <div className="flex flex-wrap items-end gap-2">
      <NativeSelect label="Translation model" value={provider} disabled={blocked || stale || !!text.trim()}
        options={[{value:"opus",label:"English to Spanish · compact"}, {value:"m2m100",label:"Multilingual · M2M100"}]}
        onChange={value => edit({provider:value === "opus" ? "opus" : "m2m100", target:value === "opus" ? "es" : target})}/>
      <Input label="Translation target language" value={target} maxLength={40} list={languageList} disabled={blocked || stale}
        readOnly={!!attribution} onChange={e => edit({target:e.target.value.trim().toLowerCase(), reviewed:false})}/>
      <datalist id={languageList}>{translationLanguages.map(tag => <option key={tag} value={tag}>{displayNames.of(tag)}</option>)}</datalist>
      <Button disabled={blocked || stale || !saved || !cue || !supported || cue.text.length > 600 || !!text.trim()}
        onClick={() => run(async () => {
          if (!cue) return;
          const translated = await draftCueTranslation(cue.id, provider, target);
          edit({text:translated, target, provider, attribution:{provider,source:primaryLanguage(sourceLanguage),target}, reviewed:false});
        })}>{provider === "opus" ? "Draft in Spanish" : "Draft translation"}</Button>
    </div>
    <details><summary className="cursor-pointer text-xs">Translation setup</summary>
      <p className="my-2 text-xs">Uses the Speech &amp; Voices runtime. The {provider === "opus" ? "compact model is 114 MiB" : "multilingual model is 609 MiB"} and translates offline.</p>
      <Button disabled={blocked} onClick={() => run(async () => {
        await runProductionTask("cueTranslationSetup", {confirmed:true, provider}); setReady(provider);
      })}>Download or verify translation model</Button>
      {ready === provider && <span role="status" className="ml-2 text-xs">{provider === "opus" ? "Ready for English to Spanish" : "Multilingual model ready"}</span>}
    </details>
    {cue && (!supported || cue.text.length > 600) && <p className="text-xs text-daw-text-secondary">
      {cue.text.length > 600 ? "Split this cue into phrases of up to 600 characters to generate a draft." :
        provider === "opus" ? "The compact model needs a saved English cue and Spanish target (es)." : "Choose two different supported languages to generate a draft."}
    </p>}
    {stale && <p role="alert" className="text-xs">The source cue changed. Copy any text you need, then discard this draft.</p>}
    <Textarea label="Reviewed translation text" value={text} maxLength={8000} disabled={blocked} readOnly={stale}
      onChange={e => edit({text:e.target.value, reviewed:false, attribution:e.target.value.trim() ? attribution : undefined})} fullWidth/>
    <Checkbox label="I reviewed the translation against the saved source cue" checked={reviewed} disabled={blocked || stale || !text.trim()}
      onChange={e => edit({reviewed:e.target.checked})}/>
    <Button disabled={blocked || stale || !saved || !cue || !reviewed} onClick={() => run(() => {
      if (!cue) return;
      const translatedId=createReviewedTranslation(cue.id, cue.text, text, target, attribution);
      useDAWStore.setState({productionCueId:translatedId});
      setTranslationDraft(cue.id);
    })}>Create translated cue alternative</Button>
    {stored && cue && <Button disabled={blocked} onClick={() => setTranslationDraft(cue.id)}>Discard translation draft</Button>}
  </details>;
}
