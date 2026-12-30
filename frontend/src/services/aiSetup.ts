import { useShallow } from "zustand/shallow";
import { useDAWStore } from "../store/useDAWStore";

export const voiceSetupLabels = {
  stock: "Stock voices",
  "qwen3-local": "Qwen3-TTS",
  "indicf5-local": "IndicF5",
  "banglabox-local": "BanglaBox",
  "voice-design": "VoiceDesign",
} as const;

export const languageSetupLabels = {
  "whisper-en": "Whisper · English",
  "whisper-multi": "Whisper · Spanish and German",
  opus: "OPUS · English to Spanish",
  m2m100: "M2M100 · Multilingual",
} as const;

export type VoiceSetupTarget = keyof typeof voiceSetupLabels;
export type LanguageSetupTarget = keyof typeof languageSetupLabels;
export type ModelSetupTarget = VoiceSetupTarget | LanguageSetupTarget | import("./hubModels").HubModel;

export function isVoiceSetup(target: ModelSetupTarget): target is VoiceSetupTarget {
  return Object.prototype.hasOwnProperty.call(voiceSetupLabels, target);
}

/** Request the same modal as the AI toolbar button. No download consent is implied. */
export function openModelSetup(target: ModelSetupTarget) {
  useDAWStore.getState().openAiToolsSetup(target);
}

export function useModelSetupRevision() {
  return useDAWStore(useShallow(s => s.modelSetupRevision));
}

/** Invalidate readiness on completion, including background jobs that outlive the dialog. */
export function modelSetupChanged() {
  useDAWStore.setState(s => ({ modelSetupRevision: s.modelSetupRevision + 1 }));
}
