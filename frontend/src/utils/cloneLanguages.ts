// Pinned Qwen 0.6B Base codec languages. Explicit selection only: no Auto,
// translation, dialect inference or silently substituted output language.
export const cloneLanguages = [
  { tag: "en", name: "English" }, { tag: "zh", name: "Chinese" },
  { tag: "ja", name: "Japanese" }, { tag: "ko", name: "Korean" },
  { tag: "de", name: "German" }, { tag: "fr", name: "French" },
  { tag: "ru", name: "Russian" }, { tag: "pt", name: "Portuguese" },
  { tag: "es", name: "Spanish" }, { tag: "it", name: "Italian" },
] as const;
export type CloneLanguageTag = typeof cloneLanguages[number]["tag"];
export function cloneLanguage(tag: unknown) { return cloneLanguages.find(l => l.tag === tag); }
// History retains provider names, including the legacy English value; bindings
// retain primary BCP-47 tags. Do not rewrite old provenance on project load.
export function cloneLanguageTag(name: unknown) { return cloneLanguages.find(l => l.name === name)?.tag; }

const hindi = { tag: "hi", name: "Hindi" } as const;
const bengali = { tag: "bn", name: "Bengali" } as const;
export const cloneEngines = {
  "qwen3-local": { name: "Qwen3-TTS", revision: "5d83992436eae1d760afd27aff78a71d676296fc", languages: cloneLanguages, maxChars: 160 },
  "indicf5-local": { name: "IndicF5", revision: "b82d286220e3070e171f4ef4b4bd047b9a447c9a", languages: [hindi, bengali], maxChars: 500 },
  "banglabox-local": { name: "BanglaBox", revision: "7c3bf8b129050c2c3f3feacd3c90d60dd5e973fc", languages: [bengali], maxChars: 500 },
} as const;
export type CloneEngine = keyof typeof cloneEngines;
export type IndicEngine = Exclude<CloneEngine, "qwen3-local">;
export const indicPackSpace = {
  "indicf5-local": {modelGB:1.46, installedGB:{cpu:"3.5–5.5",cuda:"5.5–8.5"}, stagingGB:{cpu:6.83,cuda:12.20}},
  "banglabox-local": {modelGB:3.49, installedGB:{cpu:"5.5–7.5",cuda:"7.5–10.5"}, stagingGB:{cpu:8.86,cuda:14.23}},
} as const;
export type OutputLanguageTag = CloneLanguageTag | "hi" | "bn";
export function isCloneEngine(value: unknown): value is CloneEngine {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(cloneEngines, value);
}
export function engineLanguage(engine: CloneEngine, tag: unknown) {
  return cloneEngines[engine].languages.find(language => language.tag === tag);
}
export function enginesForLanguage(tag: string) {
  return (Object.keys(cloneEngines) as CloneEngine[]).filter(engine => !!engineLanguage(engine, tag));
}
export function engineLanguageTag(engine: CloneEngine, name: unknown) {
  return cloneEngines[engine].languages.find(language => language.name === name)?.tag;
}
export function needsReferenceWords(engine: CloneEngine, reference?: {transcript?: {sha256: string}}) {
  return engine === "indicf5-local" && !reference?.transcript?.sha256;
}
