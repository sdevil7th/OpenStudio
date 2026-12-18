import {forSpeechLine} from "../utils/speechPreparation";
import { engineLanguageTag } from "./cloneLanguages";
import type { LyricCue } from "./productionDocument";
import type { SpeechResult, SpeechVoice } from "./speechSynthesis";
import { parseStockWordCues, prepareSpeech, type SpeechPreparation, type StockWordCue } from "./speechPreparation";

export const speechCapabilities = {
  "windows-local": { name: "Installed Windows voices", rate: [.75, 1.5], pitch: [.8, 1.2], languages: "Installed voice languages", referenceTranscript: false, voiceDesign: false, expression: false },
  "qwen3-local": { name: "Experimental local Qwen cloning", rate: [1, 1], pitch: [1, 1], languages: "10 explicit output languages; native-speaker audition pending", referenceTranscript: true, voiceDesign: false, expression: false },
  "indicf5-local": { name:"IndicF5", rate:[1,1],pitch:[1,1],languages:"Hindi, Bengali", referenceTranscript:true, voiceDesign:false,expression:false },
  "banglabox-local": { name:"BanglaBox",rate:[1,1],pitch:[1,1],languages:"Bengali", referenceTranscript:false,voiceDesign:false,expression:false },
} as const;

export function comparableIndicReadings(a:SpeechResult,b:SpeechResult) {
  if(a.provider==="windows-local"||a.provider==="qwen3-local"||b.provider==="windows-local"||b.provider==="qwen3-local"||
     a.provider===b.provider||a.projectId!==b.projectId||a.language!=="Bengali"||b.language!==a.language||a.fit||b.fit||!a.clone||!b.clone)return false;
  const sameSource=a.narration||b.narration
    ? !!a.narration && !!b.narration && a.narration.paragraphId===b.narration.paragraphId
    : a.cue.id===b.cue.id && a.cue.start===b.cue.start && a.cue.end===b.cue.end && JSON.stringify(a.cue.assignment)===JSON.stringify(b.cue.assignment);
  return sameSource && a.text===b.text && (a.script?.spokenText??a.text)===(b.script?.spokenText??b.text) &&
    a.clone.id===b.clone.id && a.clone.sha256===b.clone.sha256 && a.clone.start===b.clone.start && a.clone.duration===b.clone.duration &&
    JSON.stringify(a.clone.transcript)===JSON.stringify(b.clone.transcript);
}

export function languageMatches(cueLanguage: string | undefined, voiceLanguage: string) {
  return !cueLanguage || cueLanguage === "und" || cueLanguage.toLowerCase().split("-")[0] === voiceLanguage.toLowerCase().split("-")[0];
}
export function voicesForLanguage(voices: SpeechVoice[], language: string) {
  return language ? voices.filter(v => v.language === language) : voices;
}
// Match LocalSpeech::captureSpeechCue. Editorial notes, other takes, source
// translations and saved bindings belong to the project, not to a request.
export function speechRequestCue({ id, text, start, end, kind, voiceId, dialogue }: LyricCue) {
  return {
    id, text, start, end, kind, voiceId,
    ...(dialogue ? { dialogue: { characterId: dialogue.characterId, language: dialogue.language } } : {}),
  };
}
export function speechScriptMatches(captured: SpeechResult["cue"], cue: Pick<LyricCue, "id" | "text" | "dialogue">) {
  return cue.id === captured.id && cue.text === captured.text &&
    (!captured.assignment || (cue.dialogue?.characterId === captured.assignment.characterId &&
      cue.dialogue?.language === captured.assignment.language));
}
export function isOriginalSpeechCue(result: SpeechResult, cue: LyricCue | null | undefined, retainedVoiceId?: string) {
  if (!cue || result.narration || cue.kind !== "speech") return false;
  const captured = result.cue;
  return speechScriptMatches(captured, cue) &&
    Math.abs(cue.start - captured.start) <= 1e-9 && Math.abs(cue.end - captured.end) <= 1e-9 &&
    (!!cue.dialogue || cue.voiceId === captured.voiceId || cue.voiceId === retainedVoiceId);
}
export function stockReadingWordControls(result: SpeechResult, preparation?: SpeechPreparation) {
  const spoken = prepareSpeech(result.cue.text.trim(), result.language, "windows-local", forSpeechLine(preparation,result.cue.id,result.cue.assignment?.characterId))?.spokenText ?? result.cue.text.trim();
  const script = result.script;
  const captured = script?.wordCues ?? (script?.phoneme ? [{ ...script.phoneme, occurrence: 1 }] : []);
  let wordCues: StockWordCue[] = [];
  let message = "";
  if ((script?.spokenText ?? result.cue.text.trim()) !== spoken) {
    message = "The pronunciation dictionary changed. Review the current spoken text and word controls before generating.";
  } else if (captured.length) {
    try { wordCues = parseStockWordCues(captured, spoken); }
    catch { message = "Review this reading’s pronunciation in Word pronunciation & pauses before generating."; }
  }
  return { spoken, wordCues, message };
}
export function speechTimingPlan(result: SpeechResult, cue: Pick<LyricCue,"id"|"kind"|"text"|"start"|"end"|"dialogue"> | null) {
  const target = cue ? cue.end-cue.start : 0;
  const quantized = Math.floor(target*result.sampleRate+1e-7)/result.sampleRate;
  const ratio = quantized/result.duration;
  let reason = "";
  if (!cue || cue.kind!=="speech" || cue.id!==result.cue.id || cue.text!==result.cue.text) reason="Select the saved original script before fitting.";
  else if (!speechScriptMatches(result.cue, cue)) reason="Choose a take for the saved speaker and language before fitting.";
  else if (!languageMatches(cue.dialogue?.language,result.provider!=="windows-local"?(engineLanguageTag(result.provider,result.language)??""):result.language)) reason="The original speech language does not match this cue label.";
  else if (result.fit) reason="Choose the original generation to fit again; alternatives are not stretched repeatedly.";
  else if (!Number.isFinite(target)||target<.5||target>30||result.duration>30) reason="Timing fit supports phrases and cue windows of 0.5–30 seconds.";
  else if (ratio<.8-1e-6||ratio>1.25+1e-6) reason="The cue must be 80–125% of the original duration. Rewrite, regenerate or extend its timing.";
  else if (result.provider==="qwen3-local"&&quantized>=20) reason="Cloned output must remain under 20 seconds.";
  const estimate=result.rate*result.duration/target;
  return {target,quantized,ratio,delta:result.duration-target,canFit:!reason,reason,
    suggestedRate:!result.fit&&result.provider==="windows-local"&&Number.isFinite(estimate)&&estimate>=.75&&estimate<=1.5?Math.round(estimate*100)/100:null};
}
