import {cloneEngines, isCloneEngine} from "./cloneLanguages";
import {isDialogueLanguage} from "./dialogue";
import type {SpeechVoice} from "./speechSynthesis";
interface Substitution {from:string; to:string; occurrence?:number}
export interface PronunciationEntry extends Substitution {language:string; lineId?:string; characterId?:string}
export function forSpeechLine(preparation:SpeechPreparation|undefined,lineId:string,characterId?:string):SpeechPreparation|undefined {
 if(!preparation)return undefined;
 const dictionary=preparation.dictionary.filter(e=>(!e.lineId||e.lineId===lineId)&&(!e.characterId||e.characterId===characterId));
 const rank=(entry:PronunciationEntry)=>entry.lineId?2:entry.characterId?1:0;
 return {version:1,dictionary:dictionary.sort((a,b)=>rank(b)-rank(a)).map(({language,from,to,occurrence})=>({language,from,to,occurrence}))};
}
export interface SpeechPreparation {version:1; dictionary:PronunciationEntry[];}
export interface StockPhoneme {word:string; ipa:string;}
export interface StockWordCue {word:string; occurrence:number; ipa?:string; pauseAfterMs?:number;}
interface PreparedSpeechText {substitutions:Substitution[]; spokenText:string; emphasis:"none"|"moderate"|"strong"; pauseMs:number;}
export type SpeechScript = PreparedSpeechText & (
  {version:1; phoneme?:StockPhoneme; wordCues?:never}
  | {version:2; phoneme?:never; wordCues:StockWordCue[]}
);
export const maxStockWordCues = 8;
const englishIpa = /^[a-zɑæɐɛəɚɝɜɪʊʌɔɒɡŋθðʃʒʧʤɹˈˌː.]{1,64}$/u;
// Keep boundaries in step with stockWordTokens in LocalSpeechScript.inc.
// Exclude partial words in names, contractions, numbers and accented spellings.
const wordSeparators = " \t\r\n.,!?;:()[]{}\"“”«»—–/…&<>";
export function stockWordTokens(text:string) {
 const counts = new Map<string,number>();
 const tokens: Array<{word:string; occurrence:number}> = [];
 for (const match of text.matchAll(/[A-Za-z]+/g)) {
   const word=match[0], start=match.index, end=start+word.length;
   if (word.length>40 || (start>0 && !wordSeparators.includes(text[start-1])) || (end<text.length && !wordSeparators.includes(text[end]))) continue;
   const occurrence=(counts.get(word)??0)+1;
   counts.set(word,occurrence);
   tokens.push({word,occurrence});
 }
 return tokens;
}
export function parseStockWordCues(raw:unknown,spokenText:string):StockWordCue[] {
 if (!Array.isArray(raw) || raw.length<1 || raw.length>maxStockWordCues) throw Error("Choose between one and eight word controls.");
 const tokens=stockWordTokens(spokenText);
 const targets=new Map<number,StockWordCue>();
 for (const entry of raw) {
   if (!object(entry) || typeof entry.word!=="string" || typeof entry.occurrence!=="number" || !Number.isSafeInteger(entry.occurrence))
     throw Error("Choose an occurrence of a word in the spoken cue.");
   if (Object.keys(entry).some(key=>!["word","occurrence","ipa","pauseAfterMs"].includes(key)))
     throw Error("Unsupported word control for this voice.");
   const at=tokens.findIndex(t=>t.word===entry.word && t.occurrence===entry.occurrence);
   if (at<0 || targets.has(at)) throw Error("Choose each word occurrence once from the current spoken cue.");
   const {ipa,pauseAfterMs}=entry;
   if (ipa!==undefined && (typeof ipa!=="string" || !englishIpa.test(ipa))) throw Error("Use English IPA symbols for this pronunciation.");
   if (pauseAfterMs!==undefined && (typeof pauseAfterMs!=="number" || !Number.isInteger(pauseAfterMs) || pauseAfterMs<1 || pauseAfterMs>2000))
     throw Error("Enter a pause from 1 to 2000 ms.");
   if (ipa===undefined && pauseAfterMs===undefined) throw Error("Enter a pronunciation or a pause for this word.");
   targets.set(at,{...tokens[at],...(ipa===undefined?{}:{ipa}),...(pauseAfterMs===undefined?{}:{pauseAfterMs})});
 }
 return [...targets.entries()].sort(([a],[b])=>a-b).map(([,cue])=>cue);
}
const object=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==="object"&&!Array.isArray(v);
const plain=(v:unknown,max:number):v is string=>typeof v==="string"&&!!v.trim()&&v.length<=max&&!/[\u0000-\u001f<>]/.test(v);
export function parseSpeechPreparation(value:unknown):SpeechPreparation {
 if(!object(value)||value.version!==1||!Array.isArray(value.dictionary)||value.dictionary.length>64)throw Error("Invalid pronunciation dictionary.");
 const keys=new Set<string>();
 return {version:1,dictionary:value.dictionary.map(v=>{
  if(!object(v)||!isDialogueLanguage(v.language)||v.language!==v.language.toLowerCase()||!plain(v.from,80)||!plain(v.to,120)||v.from!==v.from.trim()||v.to!==v.to.trim())throw Error("Use a language tag and plain pronunciation spelling for each entry.");
  if(v.lineId!==undefined&&!plain(v.lineId,128)||v.characterId!==undefined&&!plain(v.characterId,128)||v.lineId&&v.characterId||
      v.occurrence!==undefined&&(!Number.isInteger(v.occurrence)||typeof v.occurrence!=="number"||v.occurrence<1||v.occurrence>1000))
    throw Error("Invalid pronunciation scope.");
  const key=JSON.stringify([v.language,v.lineId,v.characterId,v.from,v.occurrence]);if(keys.has(key))throw Error("Duplicate pronunciation entry.");keys.add(key);
  return {language:v.language,from:v.from,to:v.to,...(typeof v.lineId==="string"?{lineId:v.lineId}:{}),
    ...(typeof v.characterId==="string"?{characterId:v.characterId}:{}),...(typeof v.occurrence==="number"?{occurrence:v.occurrence}:{})};
 })};
}
// Literal, case-sensitive, longest-first, single-pass substitutions. Replacement
// text is never scanned again; preview is the exact plain text sent to synthesis.
export function substituteSpeech(text:string,entries:Substitution[]) {
 const sorted=entries.map((entry,index)=>({...entry,index})).sort((a,b)=>[...b.from].length-[...a.from].length||a.index-b.index);
 const counts=new Map<string,number>();
 let result="";for(let i=0;i<text.length;){
   const entry=sorted.find(e=>text.startsWith(e.from,i));
   if(entry){
     const n=(counts.get(entry.from)??0)+1;counts.set(entry.from,n);
     const match=sorted.find(e=>e.from===entry.from&&e.occurrence===n)??sorted.find(e=>e.from===entry.from&&!e.occurrence);
     result+=match?.to??entry.from;i+=entry.from.length;
   }else{result+=text[i++];}if(result.length>4000)throw Error("Expanded speech exceeds the text limit.");}return result;
}
export function parseSpeechScript(value:unknown,text:string,provider:string):SpeechScript {
 if(!object(value)||(value.version!==1&&value.version!==2)||!Array.isArray(value.substitutions)||value.substitutions.length>64||!["none","moderate","strong"].includes(String(value.emphasis))||typeof value.pauseMs!=="number"||!Number.isInteger(value.pauseMs)||value.pauseMs<0||value.pauseMs>2000)throw Error("Invalid speech delivery controls.");
 const preparation=parseSpeechPreparation({version:1,dictionary:value.substitutions.map(e=>object(e)?{...e,language:"und"}:e)});
 const substitutions=preparation.dictionary.map(({from,to,occurrence})=>({from,to,...(occurrence?{occurrence}:{})}));
 const spokenText=substituteSpeech(text,substitutions),max=isCloneEngine(provider)?cloneEngines[provider].maxChars:1000;
 if(!spokenText.trim()||spokenText.length>max||value.spokenText!==spokenText||isCloneEngine(provider)&&(value.emphasis!=="none"||value.pauseMs!==0))throw Error("The spoken preview or delivery controls do not match this provider.");
 const common={substitutions,spokenText,emphasis:value.emphasis as SpeechScript["emphasis"],pauseMs:value.pauseMs};
 if (value.version===2) {
   if (provider!=="windows-local" || value.phoneme!==undefined) throw Error("Word controls require a stock Windows voice.");
   return {version:2,...common,wordCues:parseStockWordCues(value.wordCues,spokenText)};
 }
 if (value.wordCues!==undefined) throw Error("Invalid speech word controls version.");
 let phoneme: StockPhoneme | undefined;
 if (value.phoneme !== undefined) {
   const p = value.phoneme;
   if(provider !== "windows-local" || !object(p) || typeof p.word !== "string" || !/^[A-Za-z]{1,40}$/.test(p.word)
     || typeof p.ipa !== "string" || !englishIpa.test(p.ipa)
     || spokenText.match(/[A-Za-z]+/g)?.filter(word => word === p.word).length !== 1) throw Error("Choose one unique English word in the spoken text and enter its IPA pronunciation.");
   phoneme = {word:p.word, ipa:p.ipa};
 }
 return {version:1,...common,...(phoneme?{phoneme}:{})};
}
export function prepareSpeech(text:string,language:string,provider:string,preparation?:SpeechPreparation,emphasis:SpeechScript["emphasis"]="none",pauseMs=0,phoneme?:StockPhoneme,wordCues?:StockWordCue[]):SpeechScript|undefined {
 const dictionary=preparation?.dictionary??[],primary=language.toLowerCase().split("-")[0];
 const scope=(tag:string)=>tag===language.toLowerCase()?2:tag===primary?1:tag==="und"?0:-1;
 const selected=new Map<string,Substitution>();
 for(const entry of dictionary.filter(e=>scope(e.language)>=0).sort((a,b)=>scope(b.language)-scope(a.language))){
   if(entry.lineId||entry.characterId)continue;
   const key=JSON.stringify([entry.from,entry.occurrence]);
   if(!selected.has(key))selected.set(key,{from:entry.from,to:entry.to,...(entry.occurrence?{occurrence:entry.occurrence}:{})});
 }
 const substitutions=[...selected.values()];
 if((phoneme||wordCues?.length) && language.toLowerCase() !== "en-us") throw Error("Word controls require an installed English (United States) voice.");
 if(!substitutions.length&&emphasis==="none"&&!pauseMs&&!phoneme&&!wordCues?.length)return undefined;
 return parseSpeechScript({version:wordCues?.length?2:1,substitutions,spokenText:substituteSpeech(text,substitutions),emphasis,pauseMs,phoneme,...(wordCues?.length?{wordCues}:{})},text,provider);
}
export function suggestStockVoices(voices:SpeechVoice[],language:string,description:string) {
 const primary=language.toLowerCase().split("-")[0];if(primary==="und")return [];
 const words=description.toLowerCase().split(/\s+/).filter(Boolean);
 return voices.filter(v=>v.language.toLowerCase().split("-")[0]===primary).map(v=>({voice:v,score:(v.language.toLowerCase()===language.toLowerCase()?4:0)+(v.isDefault?1:0)+words.filter(w=>[v.name,v.gender??""].join(" ").toLowerCase().split(/[^\p{L}\p{N}]+/u).includes(w)).length*8})).sort((a,b)=>b.score-a.score||a.voice.id.localeCompare(b.voice.id)).map(r=>r.voice);
}
export interface PhraseAnchor {start:number;end:number;text:string;}
export function planSpeechPhrases(text:string,start:number,end:number,max=160):PhraseAnchor[] {
 if(!Number.isInteger(max)||max<20||max>1000||!Number.isFinite(start)||!Number.isFinite(end)||end<=start||start<0||end>86400)throw Error("Invalid phrase timing or text limit.");
 const chunks:string[]=[];let remaining=text.trim().replace(/\s+/gu," ");
 while(remaining.length>max){
  let boundary=max;if(/[\uD800-\uDBFF]/.test(remaining[boundary-1]))--boundary;
  const window=remaining.slice(0,boundary);let split=window.lastIndexOf(" ");
  if(split<1){if(!/^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{P}\p{N}]+$/u.test(window))throw Error("A word exceeds the phrase limit. Add explicit word boundaries before planning.");split=boundary;}
  chunks.push(remaining.slice(0,split).trim());remaining=remaining.slice(split).trimStart();
 }
 if(remaining)chunks.push(remaining);if(!chunks.length||chunks.length>32)throw Error("Plan 1–32 phrases at a time.");
 const total=chunks.reduce((n,c)=>n+c.length,0);let cursor=start;
 return chunks.map((c,i)=>{const next=i===chunks.length-1?end:cursor+(end-start)*c.length/total;const anchor={start:cursor,end:next,text:c};cursor=next;return anchor;});
}
export function validatePhraseAnchors(anchors:PhraseAnchor[],source:{text:string;start:number;end:number}) {
 if(!anchors.length||anchors.length>32||anchors.map(a=>a.text.trim()).join("").replace(/\s+/gu,"")!==source.text.trim().replace(/\s+/gu,""))throw Error("Phrase text must preserve the whole saved script in order.");
 let previous=source.start;
 for(const a of anchors){if(!Number.isFinite(a.start)||!Number.isFinite(a.end)||a.start<previous-1e-9||a.end<=a.start||a.end>source.end+1e-9||!a.text.trim()||a.text.length>1000)throw Error("Phrase anchors must be ordered, nonoverlapping and inside the original cue.");previous=a.end;}
 return anchors;
}

/** Mirror tools/indic_speech_engines.py phrasing on the exact spoken text. */
export function indicPhrases(text:string,limit:number){
 if(!Number.isInteger(limit)||limit<1)throw Error("Invalid speech phrase budget.");
 const size=(part:string)=>new TextEncoder().encode(part.trimEnd()).length;
 const phrases:string[]=[];
 let current="";
 for(const token of text.match(/\S+\s*/gu)??[]){
   if(size(token)>limit)throw Error("A word exceeds this voice model’s phrase budget. Shorten that word before generating.");
   if(current&&size(current+token)>limit){phrases.push(current.trim());current=""}
   current+=token;
   if(/[।॥.!?][”’")]?\s*$/u.test(token)){phrases.push(current.trim());current=""}
 }
 if(current.trim())phrases.push(current.trim());
 return phrases;
}
