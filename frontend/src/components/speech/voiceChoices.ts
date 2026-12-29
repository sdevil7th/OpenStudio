import { useModelSetupRevision } from "../../services/aiSetup";
import { useEffect, useState } from "react";
import {
  cloningReferences,
  cloningStatus,
  installedSpeechVoices,
  type CloningStatus,
  type VoiceReferenceIssue,
} from "../../services/speechSynthesis";
import {
  cloneEngines,
  enginesForLanguage,
  needsReferenceWords,
  type CloneEngine,
} from "../../utils/cloneLanguages";
import type { CloneReference, SpeechVoice } from "../../utils/speechSynthesis";

export const stock = "windows-local";
export type Provider = CloneEngine | typeof stock;
export const primary = (tag: string) => tag.toLowerCase().split(/[-_]/)[0];
const engines = Object.keys(cloneEngines) as CloneEngine[];
const display = new Intl.DisplayNames(["en"], { type: "language" });
export function languageName(tag: string) {
  if (tag === "bn") return "Bengali";
  try {
    return display.of(tag) || tag;
  } catch {
    return tag;
  }
}
export interface Choice {
  tag: string;
  provider?: Provider;
  id?: string;
}
/** A language change may require another engine, never another saved speaker. */
export function choiceForLanguage(
  tag: string,
  choice: Choice,
  refs: CloneReference[],
  statuses: Partial<Record<CloneEngine, CloningStatus>>,
): Choice {
  if (!choice.id || !choice.provider || choice.provider === stock) return { tag };
  const engines = enginesForLanguage(tag);
  if (!engines.length) return { tag };
  const ref = refs.find((r) => r.id === choice.id);
  const provider = engines.includes(choice.provider)
    ? choice.provider
    : engines.find((p) => statuses[p]?.ready && !needsReferenceWords(p, ref)) ??
      engines.find((p) => statuses[p]?.ready) ??
      engines[0];
  return { tag, provider, id: choice.id };
}

export function resolveChoice(
  choice: Choice,
  voices: SpeechVoice[],
  refs: CloneReference[],
  statuses: Partial<Record<CloneEngine, CloningStatus>>,
) {
  const tag = choice.tag || primary(voices.find((v) => v.isDefault)?.language || voices[0]?.language || "en");
  const list = voices.filter((v) => primary(v.language) === tag),
    compatible = enginesForLanguage(tag);
  const providers: Provider[] = [...(list.length ? ([stock] as const) : []), ...compatible];
  const provider =
    choice.provider ??
    (list.length
      ? stock
      : compatible.find((p) => statuses[p]?.ready && refs.some((r) => !needsReferenceWords(p, r))) ||
        compatible.find((p) => statuses[p]?.ready) ||
        compatible[0] ||
        stock);
  const voice =
    provider === stock
      ? choice.id
        ? list.find((v) => v.id === choice.id)
        : list.find((v) => v.isDefault) || list[0]
      : undefined;
  const ref =
    provider !== stock
      ? choice.id
        ? refs.find((r) => r.id === choice.id)
        : refs.find((r) => !needsReferenceWords(provider, r)) || refs[0]
      : undefined;
  const status = provider !== stock ? statuses[provider] : undefined;
  const required = provider !== stock && needsReferenceWords(provider, ref);
  const limit = provider === stock ? 1000 : cloneEngines[provider].maxChars;
  const ready =
    providers.includes(provider) && (provider === stock ? !!voice : !!ref && !!status?.ready && !required);
  return { tag, providers, provider, voice, ref, status, required, limit, ready, list, compatible };
}
export function useVoiceChoices() {
  const [stockCatalog, setStockCatalog] = useState<Awaited<ReturnType<typeof installedSpeechVoices>>>();
  const [voices, setVoices] = useState<SpeechVoice[]>([]),
    [refs, setRefs] = useState<CloneReference[]>([]);
  const [statuses, setStatuses] = useState<Partial<Record<CloneEngine, CloningStatus>>>({});
  const [issues, setIssues] = useState<VoiceReferenceIssue[]>([]);
  const setupRevision = useModelSetupRevision();
  const [warning, setWarning] = useState("");
  const [refWarning, setRefWarning] = useState("");
  const [revision, reload] = useState(0);
  useEffect(() => {
    let live = true;
    setWarning("");
    void installedSpeechVoices()
      .then((v) => {
        if (live) { setStockCatalog(v); setVoices(v.voices); }
      })
      .catch((e) => {
        if (live) setWarning(String(e));
      });
    for (const provider of engines)
      void cloningStatus(provider)
        .then((s) => {
          if (live) setStatuses((old) => ({ ...old, [provider]: s }));
        })
        .catch((e) => {
          if (live)
            setStatuses((old) => ({
              ...old,
              [provider]: { available: false, ready: false, reason: String(e) },
            }));
        });
    return () => {
      live = false;
    };
  }, [revision, setupRevision]);
  // Model changes never require reading the protected voice library again.
  useEffect(() => {
    let live = true;
    setRefWarning("");
    void cloningReferences()
      .then((v) => {
        if (live) {
          setRefs(v.references);
          setIssues(v.issues);
        }
      })
      .catch((e) => {
        if (live) {
          setRefs([]);
          setIssues([]);
          setRefWarning(String(e));
        }
      });
    return () => { live = false; };
  }, [revision]);
  const tags = [
    ...new Set([
      ...voices.map((v) => primary(v.language)),
      ...engines.flatMap((p) => cloneEngines[p].languages.map((l) => l.tag)),
    ]),
  ].filter(Boolean);
  return { stockCatalog, voices, refs, issues, statuses, tags, warning: refWarning || warning, refresh: async () => reload((v) => v + 1) };
}
