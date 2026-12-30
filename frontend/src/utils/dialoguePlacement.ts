import type { AudioClip, Track } from "../store/useDAWStore";
import type { LyricCue, VocalSource } from "./productionDocument";
import { acceptanceMatches, type DialogueTake } from "./dialogue";
import { captionRange, languageOf } from "./dialogueVariants";

export interface DialoguePlacement {
  clipId: string; cueId: string; takeId: string; voiceId: string;
  start: number; offset: number; duration: number;
}
export function parsePlacement(raw: unknown, id: string): DialoguePlacement | undefined {
  const p=raw as DialoguePlacement;
  if(!p || ![p.clipId,p.cueId,p.takeId,p.voiceId].every(v=>typeof v==="string" && v.length>0 && v.length<=128) ||
     ![p.start,p.offset,p.duration].every(v=>Number.isFinite(v)&&v>=0&&v<=86400) || !p.duration) throw Error("Invalid dialogue placement.");
  if(p.clipId!==id)return; // Clipboard operations assign a new clip ID.
  return {clipId:id,cueId:p.cueId,takeId:p.takeId,voiceId:p.voiceId,start:p.start,offset:p.offset,duration:p.duration};
}
export function placedTake(tracks: Track[], cueId: string) {
  const matches=tracks.flatMap(track=>track.clips.filter(c=>c.dialoguePlacement?.cueId===cueId && c.dialoguePlacement.clipId===c.id).map(clip=>({track,clip})));
  if(matches.length>1) throw Error("Multiple timeline placements claim this cue.");
  return matches[0];
}
export function placementEdited(c: AudioClip, voices: VocalSource[] | ReadonlyMap<string, VocalSource>) {
  const p=c.dialoguePlacement;
  if (!p || p.clipId !== c.id) return true;
  const voice = Array.isArray(voices) ? voices.find(v => v.id === p.voiceId) : voices.get(p.voiceId);
  return c.filePath!==voice?.filePath ||
    p.start!==c.startTime || p.offset!==c.offset || p.duration!==c.duration || !!(c.locked || c.reversed || c.warp ||
    c.compSessionId || c.takes?.length || c.pitchSession || c.originalFilePath || c.pitchCorrectionSourceFilePath ||
    c.launcherStretch || c.gainEnvelope?.length || c.crossfadeLayers?.length || c.pitchSemitones || (c.playbackRate??1)!==1);
}
export function vocalSourceHash(voice: VocalSource | undefined, take?: DialogueTake) {
  // Hash the retained output, not the reference used to generate it. Timing
  // analysis also hashes the entire file for a take with a shorter window.
  return voice?.channelSource?.monoSha256 ?? voice?.speech?.sha256 ?? voice?.design?.origin.sampleSha256
    ?? take?.alignment?.sourceSha256 ?? take?.manualWordTiming?.sourceSha256;
}
export function deliveryAudio(tracks: Track[], cues: LyricCue[], voices: VocalSource[], locale: string, beds: string[], start: number, end: number, partial=false) {
  const intersects=(a:number,b:number)=>a<end && b>start;
  const {lines, translated, stale}=captionRange(cues,locale,start,end,partial);
  const missing=cues.filter(c=>c.kind==="speech"&&!c.translation&&intersects(c.start,c.end)
    && languageOf(c)!==locale && !translated.has(c.id)).map(c=>c.text);
  missing.push(...stale.map(c=>c.text));
  const byVoice = new Map(voices.map(v => [v.id, v]));
  const selectedCueIds = new Set<string>();
  const items: {clipId:string;trackId:string;filePath:string;start:number;offset:number;duration:number;role:string;sourceSha256?:string}[]=[];
  const add=(track:Track,c:AudioClip,role:string,sourceSha256?:string)=>items.push({
    clipId:c.id,trackId:track.id,filePath:c.filePath,start:c.startTime,offset:c.offset,duration:c.duration,role,
    ...(sourceSha256 ? {sourceSha256} : {}),
  });
  for(const cue of lines){
    const d=cue.dialogue, placed=placedTake(tracks,cue.id), c=placed?.clip;
    const take=d?.takes.find(t=>t.id===d.accepted?.takeId);
    if(!take || !d || d.status!=="approved" || !acceptanceMatches(cue,d) || !placed || !c || c.muted || placed.track.muted ||
       c.startTime!==cue.start || c.offset!==take.offset || c.duration!==take.duration || c.dialoguePlacement?.voiceId!==take.voiceId || placementEdited(c,byVoice) || c.dialoguePlacement?.takeId!==d.accepted?.takeId) missing.push(cue.text);
    else {
      selectedCueIds.add(cue.id);
      add(placed.track,c,"dialogue",vocalSourceHash(byVoice.get(take.voiceId),take) ?? c.speechSynthesis?.sha256);
    }
  }
  if(!items.length&&partial)throw Error("Place at least one approved line for a partial preview.");
  for(const id of beds){
    const track=tracks.find(t=>t.id===id);
    if(!track || track.type!=="audio" || track.frozen || track.linkedVideoOwner || track.muted || track.midiClips.length || track.clips.some(c=>c.dialoguePlacement?.clipId===c.id || voices.some(v=>v.filePath===c.filePath)))
      throw Error("Choose a dedicated audio track containing only the supplied music and effects.");
    for(const c of track.clips.filter(c=>!c.muted&&intersects(c.startTime,c.startTime+c.duration)))add(track,c,"bed");
  }
  if(missing.length&&!partial) throw Error("Review or place these lines before delivery: "+missing.join(" | "));
  if(!items.length || !lines.length) throw Error("Place dialogue for the selected language in the export range.");
  return {items,missing,selectedCueIds};
}
