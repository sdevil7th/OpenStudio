export const translationModels = {
  opus: { id: "Xenova/opus-mt-en-es", revision: "4b002a4c7edd54a7ced58877258b87f7efd3f892" },
  m2m100: { id: "Xenova/m2m100_418M", revision: "9c374f0b7aca709787cea97b047bfbbd1559d177" },
} as const;

export type TranslationProvider = keyof typeof translationModels;
export interface TranslationAttribution {
  provider: TranslationProvider;
  source: string;
  target: string;
}

// Language tokens from the pinned M2M100 vocabulary. Locale-specific quality is reviewed per cue.
export const translationLanguages = (
  "af am ar ast az ba be bg bn br bs ca ceb cs cy da de el en es et fa ff fi fr fy ga gd gl gu ha he hi hr ht hu hy id ig ilo is it ja jv ka kk km kn ko " +
  "lb lg ln lo lt lv mg mk ml mn mr ms my ne nl no ns oc or pa pl ps pt ro ru sd si sk sl so sq sr ss su sv sw ta th tl tn tr uk ur uz vi wo xh yi yo zh zu"
).split(" ");

export const primaryLanguage = (tag: string) => tag.toLowerCase().split("-")[0];

export function supportsTranslation(provider: TranslationProvider, source: string, target: string) {
  const from = primaryLanguage(source);
  if (provider === "opus") return from === "en" && target === "es";
  return from !== target && translationLanguages.includes(from) && translationLanguages.includes(target);
}
