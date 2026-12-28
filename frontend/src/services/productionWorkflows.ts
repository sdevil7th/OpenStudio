import { recordingInProgress, currentRecordingStop } from "../utils/recordingStop";
import { useDAWStore, createDefaultTrack, type AudioClip, type MIDIClip } from "../store/useDAWStore";
import { commandManager } from "../store/commands";
import { getProjectEpoch, getProjectActivation } from "../utils/projectLifetime";
import { isClipEditLocked } from "../utils/clipEditLock";
import { nativeBridge } from "./NativeBridge";
import { placedTake, placementEdited } from "../utils/dialoguePlacement";
import { captionCues, revisionMatches } from "../utils/dialogueVariants";
import { acceptanceMatches, type DialogueTake } from "../utils/dialogue";
import { runClipGraphTransaction } from "../store/actions/clipBackendSync";
import { parseProductionDocument, type ProductionDocument, parseReviewFile, mergeReviewNotes, type ReviewFile } from "../utils/productionDocument";
import { productionLibrary, runProductionTask } from "./productionJobs";
import { syncTrackMIDIClipsToBackend } from "../utils/midiClipSerialization";
import { getAIWorkflow } from "../data/aiWorkflows";
const state = () => useDAWStore.getState();
// Reuse immutable validated rows across Undo entries for scenes with many recorded takes.
function shareRows<T extends {id:string}>(before:T[],after:T[]):T[]{
  const originals=new Map(before.map(row=>[row.id,row]));
  const rows=after.map(row=>{
    const original=originals.get(row.id);
    return original && JSON.stringify(original)===JSON.stringify(row)?original:row;
  });
  return rows.length===before.length&&rows.every((row,i)=>row===before[i])?before:rows;
}
export function editProductionDocument(next: ProductionDocument, description: string, ownsCapture?: () => boolean,
  cueSelection?: { from: string; to: string }) {
  const s = state();
  // The take being drained may attach to its own saved ADR cue. A different
  // cue, file import or recording must wait until this capture is complete.
  const finalizingCue = currentRecordingStop() && !s.recordSession && !s.transport.isRecording && ownsCapture?.();
  if (s.isProjectLoading || (recordingInProgress(s) && !finalizingCue) || commandManager.isBusy()
    || s.projectRestoreError || isClipEditLocked(s)) throw new Error("Finish the current edit or unlock this project.");
  const before = s.productionDocument, after = parseProductionDocument(next), epoch = getProjectEpoch();
  if (JSON.stringify(before) === JSON.stringify(after)) return;
  after.voices=shareRows(before.voices,after.voices);
  after.cues=shareRows(before.cues,after.cues);
  after.reviews=shareRows(before.reviews,after.reviews);
  if(before.narration&&after.narration)after.narration=shareRows(before.narration,after.narration);
  if(before.characters&&after.characters)after.characters=shareRows(before.characters,after.characters);
  // Publish the cue and selection together. Redo follows only a selection that
  // Undo restored, so a later manual choice survives either direction.
  let followCue = true;
  const apply = (document: ProductionDocument, undo = false) => {
    if (epoch !== getProjectEpoch()) return false;
    const current = state().productionCueId;
    if (undo && cueSelection) followCue = current === cueSelection.to;
    const selection = cueSelection && followCue && (undo || current === cueSelection.from)
      ? { productionCueId: undo ? cueSelection.from : cueSelection.to } : {};
    useDAWStore.setState({ productionDocument: document, isModified: true, ...selection });
    return true;
  };
  commandManager.execute({ type: "PRODUCTION_DOCUMENT", description, timestamp: Date.now(), execute: () => apply(after), undo: () => apply(before, true) });
  useDAWStore.setState({ canUndo: commandManager.canUndo(), canRedo: commandManager.canRedo() });
}
export function applyReviewFile(raw: unknown, strategy: "local" | "incoming") {
  const review = parseReviewFile(raw), s = state(); if (review.projectId !== s.projectPersistentId) throw new Error("This review belongs to another project. Open its portable project first.");
  const result = mergeReviewNotes(s.productionDocument.reviews, review.notes, strategy);
  editProductionDocument({ ...s.productionDocument, reviews: result.notes }, "Merge reviewed comments"); return result.conflicts;
}
export function makeReviewFile(baseVersionId: string): ReviewFile {
  const s = state(); return { format: "openstudio-review", version: 1, projectId: s.projectPersistentId, baseVersionId, notes: structuredClone(s.productionDocument.reviews) };
}
export interface NamedVersion { id: string; projectId: string; name: string; note: string; projectPath: string; createdAt: number; copied: number; limitations: string; }
function entry(raw: unknown): NamedVersion {
  if (!raw || typeof raw !== "object") throw new Error("Invalid project version.");
  const r = raw as Record<string, unknown>;
  if (![r.id, r.projectId].every(v => typeof v === "string" && /^[a-f0-9-]{36}$/.test(v)) || typeof r.projectPath !== "string" || typeof r.name !== "string" || typeof r.note !== "string" || typeof r.createdAt !== "number" || !Number.isFinite(r.createdAt)) throw new Error("Invalid version metadata.");
  return { id: String(r.id), projectId: String(r.projectId), name: r.name, note: r.note, projectPath: r.projectPath, createdAt: r.createdAt, copied: Number(r.copied || 0), limitations: String(r.limitations || "") };
}
export async function listNamedVersions(): Promise<NamedVersion[]> {
  const projectId = state().projectPersistentId, epoch = getProjectEpoch(), r = await productionLibrary("list", { projectId });
  if (epoch !== getProjectEpoch() || projectId !== state().projectPersistentId || !Array.isArray(r.entries) || r.entries.length > 64) throw new Error("The project changed or its version list is invalid.");
  return r.entries.map(entry).sort((a, b) => b.createdAt - a.createdAt);
}
export async function createNamedVersion(name: string, note: string) {
  const s = state(), epoch = getProjectEpoch(), json = await s.captureProjectSnapshot();
  if (new TextEncoder().encode(json).length > 16 * 1024 * 1024 || epoch !== getProjectEpoch()) throw new Error("The project changed or exceeds the 16 MiB version snapshot limit.");
  return entry((await runProductionTask("versionCreate", { projectId: s.projectPersistentId, versionId: crypto.randomUUID(), name, note, sourceProject: s.projectPath || "", json })).entry);
}
export async function readNamedVersion(id: string): Promise<{ entry: NamedVersion; json: string }> {
  const epoch = getProjectEpoch(), r = await productionLibrary("get", { projectId: state().projectPersistentId, id }), v = entry(r.entry);
  const json = await nativeBridge.loadProjectFromFile(v.projectPath);
  if (epoch !== getProjectEpoch()) throw new Error("The project changed while its version was read.");
  return { entry: v, json };
}
export async function insertScoreTracks(parts: Array<{ name: string; clip: MIDIClip }>, sourceEpoch: number, offset: number, musicalMap?: { tempo: number; markers: Array<{ id: string; time: number; tempo: number }>; timeSignature: { numerator: number; denominator: number } }) {
  const s = state(); if (sourceEpoch !== getProjectEpoch() || isClipEditLocked(s) || s.isProjectLoading || recordingInProgress(s) || s.projectRestoreError || commandManager.isBusy() || !Number.isFinite(offset) || offset < 0 || offset > 86400 || !parts.length || parts.length > 32) throw new Error("Review a score in the current unlocked project.");
  if (musicalMap && offset !== 0) throw new Error("Adopting score tempo/meter requires timeline offset zero.");
  const beforeMap = { tempo: s.transport.tempo, markers: structuredClone(s.tempoMarkers), timeSignature: { ...s.timeSignature } };
  const writeMap = async (map: typeof beforeMap) => {
    if (!await nativeBridge.setTempo(map.tempo) || !await nativeBridge.setTempoMarkers(map.markers) || !await nativeBridge.setTimeSignature(map.timeSignature.numerator, map.timeSignature.denominator)) throw new Error("Native score tempo/meter update failed.");
  };
  const tracks = parts.map(p => ({ ...createDefaultTrack(crypto.randomUUID(), p.name, undefined, "midi"), midiClips: [{ ...structuredClone(p.clip), id: crypto.randomUUID(), startTime: offset }] }));
  const replay = async (undo: boolean) => {
    if (getProjectEpoch() !== sourceEpoch) return false;
    return runClipGraphTransaction(async () => {
      const valid = () => sourceEpoch === getProjectEpoch() && !state().isProjectLoading && !recordingInProgress(state()) && !state().projectRestoreError && !isClipEditLocked(state()) && tracks.every(t => undo ? JSON.stringify(state().tracks.find(x => x.id === t.id)) === JSON.stringify(t) : !state().tracks.some(x => x.id === t.id));
      if (!valid()) return false;
      const rollback: Array<() => Promise<boolean>> = [];
      try {
        if (musicalMap) { rollback.push(async () => { await writeMap(undo ? musicalMap : beforeMap); return true; }); await writeMap(undo ? beforeMap : musicalMap); }
        for (const t of tracks) {
          if (!valid()) throw new Error("The score destination changed.");
          if (undo) {
            if (!await nativeBridge.removeTrack(t.id)) throw new Error("Native score removal failed.");
            rollback.push(async () => { if (await nativeBridge.addTrack(t.id, "midi") !== t.id) return false; return await syncTrackMIDIClipsToBackend(t.id, t.midiClips); });
          } else {
            if (await nativeBridge.addTrack(t.id, "midi") !== t.id) throw new Error("Native score track creation failed.");
            rollback.push(() => nativeBridge.removeTrack(t.id));
            if (!await syncTrackMIDIClipsToBackend(t.id, t.midiClips)) throw new Error("Native MIDI schedule rejected the score.");
          }
        }
        if (!valid()) throw new Error("The project changed during score insertion.");
      } catch (e) {
        let restored = true; if (sourceEpoch === getProjectEpoch()) for (const revert of rollback.reverse()) try { if (!await revert()) restored = false; } catch { restored = false; }
        if (!restored) useDAWStore.setState({ projectRestoreError: "Score insertion rollback failed. Reopen the saved/recovery project." }); throw e;
      }
      useDAWStore.setState(live => ({ tracks: undo ? live.tracks.filter(t => !tracks.some(x => x.id === t.id)) : [...live.tracks, ...tracks], isModified: true,
        ...(musicalMap ? { transport: { ...live.transport, tempo: (undo ? beforeMap : musicalMap).tempo }, tempoMarkers: structuredClone((undo ? beforeMap : musicalMap).markers), timeSignature: { ...(undo ? beforeMap : musicalMap).timeSignature } } : {}) })); return true;
    });
  };
  if (!await commandManager.execute({ type: "IMPORT_SCORE", description: "Import MusicXML score", timestamp: Date.now(), execute: () => replay(false), undo: () => replay(true) })) throw new Error(commandManager.getError() || "Score insertion failed.");
}
export function stageLyricsForAI(cues: ProductionDocument["cues"]) {
  const s = state(), track = s.tracks.find(t => t.id === s.selectedTrackId);
  if (!track || track.type !== "ai" || !cues.length || cues.some(c => c.kind !== "lyric") || !getAIWorkflow(track.aiWorkflow || "text-to-music", track.aiMusicModelId)?.params.some(p => p.key === "lyrics")) throw new Error("Select an AI track using a workflow/model with a Lyrics field.");
  if (s.isProjectLoading || recordingInProgress(s) || commandManager.isBusy() || isClipEditLocked(s)) throw new Error("Finish the current edit or unlock the project.");
  commandManager.runBatch({ type: "LYRICS_TO_AI", description: "Use timed lyrics on selected AI track" }, () => s.setAITrackParams(track.id, { ...track.aiWorkflowParams, lyrics: cues.map(c => c.text).join("\n") }));
}

export async function detachDialoguePlacement(cueId:string){
  const s=state(),epoch=getProjectEpoch(),placed=placedTake(s.tracks,cueId);
  if(!placed||placed.track.frozen||placed.clip.locked||isClipEditLocked(s)||s.isProjectLoading||recordingInProgress(s))throw Error("Choose an unlocked placed take.");
  const before=placed.clip,{dialoguePlacement,...after}=before;void dialoguePlacement;
  const update=(from:AudioClip,to:AudioClip)=>{
    const live=state(),track=live.tracks.find(t=>t.id===placed.track.id);
    if(epoch!==getProjectEpoch()||!track||track.frozen||!track.clips.some(c=>JSON.stringify(c)===JSON.stringify(from)))return false;
    useDAWStore.setState({tracks:live.tracks.map(t=>t===track?{...t,clips:t.clips.map(c=>c.id===from.id?to:c)}:t),isModified:true});return true;
  };
  if(!await commandManager.execute({type:"DETACH_DIALOGUE_PLACEMENT",description:"Detach dialogue placement",timestamp:Date.now(),execute:()=>update(before,after),undo:()=>update(after,before)}))throw Error("The placement changed.");
}
function vocalSourceHash(voice: ProductionDocument["voices"][number] | undefined, take?: DialogueTake) {
  // VoiceDesign retains a byte-for-byte WAV. Cloned speech has its own output
  // digest, distinct from its reference. Timing analysis hashes the full file
  // even when the approved take uses a shorter window.
  return voice?.channelSource?.monoSha256 ?? voice?.speech?.sha256 ?? voice?.design?.origin.sampleSha256
    ?? take?.alignment?.sourceSha256 ?? take?.manualWordTiming?.sourceSha256;
}
async function verifyVocalSource(clip: AudioClip, expected: string | undefined, checked?: Set<string>) {
  const hash = expected ?? clip.speechSynthesis?.sha256;
  if (!hash || checked?.has(hash + clip.filePath)) return;
  await productionLibrary("speechAlignmentVerify", { filePath: clip.filePath, sourceSha256: hash });
  checked?.add(hash + clip.filePath);
}

export async function insertVocalCue(cueId: string, destination: string, takeWindow?: {offset:number;duration:number}, independent=false, narration?: {cue:ProductionDocument["cues"][number];voice:ProductionDocument["voices"][number]}) {
  const s = state(), epoch = getProjectEpoch(), activation = getProjectActivation(), cue = narration?.cue ?? s.productionDocument.cues.find(c => c.id === cueId);
  const voice = narration?.voice ?? s.productionDocument.voices.find(v => v.id === cue?.voiceId);
  if (!cue || !voice || isClipEditLocked(s) || s.isProjectLoading || recordingInProgress(s) || s.projectRestoreError || commandManager.isBusy()) throw new Error("Choose a saved cue with an authorised source in the unlocked project.");
  // Lyrics & Voice shares this entry point; it must not bypass dialogue review or
  // replace an accepted recording window with the complete source file.
  const dialogue = cue.dialogue;
  const accepted = dialogue?.takes.find(t => t.id === dialogue.accepted?.takeId);
  const translation = cue.translation;
  if (translation && !revisionMatches(s.productionDocument.cues.find(c => c.id === translation.source.id), translation))
    throw new Error("Review the changed source in Dialogue before placing this translation.");
  if (dialogue && (!accepted || dialogue.status !== "approved" || !acceptanceMatches(cue, dialogue))) throw new Error("Review and accept a take for the current dialogue cue first.");
  const sourceWindow = dialogue ? accepted : takeWindow;
  const sourceHash = vocalSourceHash(voice, accepted);
  const previous = accepted && !independent ? placedTake(s.tracks,cue.id) : undefined;
  if(previous){
    if(placementEdited(previous.clip,s.productionDocument.voices)) throw Error("The placed clip was edited. Detach it or insert an independent copy.");
    if(previous.track.frozen || previous.track.linkedVideoOwner)throw Error("Unlock the placement track before replacing its take.");
    if(previous.clip.dialoguePlacement?.takeId===accepted!.id && previous.clip.startTime===cue.start && previous.clip.duration===accepted!.duration && previous.clip.offset===accepted!.offset) {
      useDAWStore.setState({selectedClipIds:[previous.clip.id],selectedTrackId:previous.track.id});return;
    }
    destination=previous.track.id;
  }
  const target = destination ? s.tracks.find(t => t.id === destination) : createDefaultTrack(crypto.randomUUID(), voice.name, undefined, "audio");
  if (!target || target.frozen || target.linkedVideoOwner || !["audio", "ai"].includes(target.type)) throw new Error("Choose an unfrozen audio destination.");
  const info = await nativeBridge.importMediaFile(voice.filePath);
  if (!info?.filePath || !Number.isFinite(info.duration) || info.duration <= 0 || !Number.isFinite(info.sampleRate) || info.sampleRate < 8000 || getProjectEpoch() !== epoch || getProjectActivation() !== activation || state().productionDocument !== s.productionDocument) throw new Error("The recording/project changed during preparation.");
  const offset=sourceWindow?.offset??0, duration=sourceWindow?.duration??(cue.kind==="speech"?info.duration:Math.min(info.duration,cue.end-cue.start));
  if(narration&&voice.speech&&(info.sampleRate!==voice.speech.sampleRate||Math.abs(info.duration-voice.speech.duration)>1/info.sampleRate))throw Error("The narration file changed before insertion.");
  if(!Number.isFinite(offset)||!Number.isFinite(duration)||offset<0||duration<=0||offset+duration>info.duration+1/info.sampleRate||duration>cue.end-cue.start+1e-7)throw new Error("The recording/take exceeds the saved cue. Extend its timing; speech is never cut automatically.");
  const clipId = previous?.clip.id ?? crypto.randomUUID();
  const managed=accepted&&!independent?{dialoguePlacement:{clipId,cueId,takeId:accepted.id,voiceId:voice.id,start:cue.start,offset,duration}}:{};
  const clip: AudioClip = { ...managed,id: clipId, name: voice.name + " · " + cue.kind, filePath: info.filePath, startTime: cue.start, offset, duration, volumeDB: 0, fadeIn: 0, fadeOut: 0, color: target.color, sampleRate: info.sampleRate, sourceLength: info.duration,...(voice.speech?{speechSynthesis:structuredClone(voice.speech)}:{}) };
  if(previous){
    const before=previous.clip;
    const oldPlacement = before.dialoguePlacement;
    const previousHash = vocalSourceHash(s.productionDocument.voices.find(v => v.id === oldPlacement?.voiceId),
      dialogue?.takes.find(t => t.id === oldPlacement?.takeId && t.voiceId === oldPlacement?.voiceId));
    if(before.fadeIn+before.fadeOut>duration)throw Error("The new take is shorter than the placed fades. Adjust the fades or insert an independent copy.");
    const after:AudioClip={...before,...clip,color:before.color,volumeDB:before.volumeDB,fadeIn:before.fadeIn,fadeOut:before.fadeOut,speechSynthesis:clip.speechSynthesis};
    const publish=(c:AudioClip,expected:AudioClip)=>nativeBridge.addPlaybackClip(target.id,c.filePath,c.startTime,c.duration,c.offset,c.volumeDB,c.fadeIn,c.fadeOut,c.id,undefined,undefined,c.fadeInShape,c.fadeOutShape,{filePath:expected.filePath,startTime:expected.startTime,duration:expected.duration,offset:expected.offset});
    let first=true;
    const swap=async(from:AudioClip,to:AudioClip)=>{
      if(epoch!==getProjectEpoch())return false;
      await verifyVocalSource(to, to === after ? sourceHash : previousHash);
      if (epoch !== getProjectEpoch()) return false;
      await state().syncClipsWithBackend();
      return runClipGraphTransaction(async()=>{
        const valid=()=>{
          const live=state(),track=live.tracks.find(t=>t.id===target.id);
          return epoch===getProjectEpoch() && (!first || activation===getProjectActivation()&&live.productionDocument===s.productionDocument)
            && !live.isProjectLoading&&!recordingInProgress(live)&&!isClipEditLocked(live)&&track&&!track.frozen&&!track.linkedVideoOwner
            && track.clips.some(c=>c.id===from.id&&JSON.stringify(c)===JSON.stringify(from));
        };
        if(!valid()||!await publish(to,from))return false;
        if(!valid()){
          if(epoch===getProjectEpoch()&&!await publish(from,to))useDAWStore.setState({projectRestoreError:"Vocal replacement rollback failed. Reopen the project."});
          return false;
        }
        useDAWStore.setState(live=>({tracks:live.tracks.map(t=>t.id===target.id?{...t,clips:t.clips.map(c=>c.id===to.id?to:c)}:t),selectedClipIds:[to.id],isModified:true}));
        first=false;return true;
      });
    };
    if(!await commandManager.execute({type:"REPLACE_DIALOGUE_PLACEMENT",description:"Replace placed dialogue take",timestamp:Date.now(),execute:()=>swap(before,after),undo:()=>swap(after,before)}))throw Error(commandManager.getError()||"The dialogue placement changed.");
    return;
  }
  let first = true;
  const replay = async (undo: boolean) => {
    if (epoch !== getProjectEpoch()) return false;
    if (!undo) await verifyVocalSource(clip, sourceHash);
    if (epoch !== getProjectEpoch()) return false;
    await state().syncClipsWithBackend();
    return runClipGraphTransaction(async () => {
      const live = state(), t = live.tracks.find(t => t.id === target.id);
      if (epoch !== getProjectEpoch() || first && (getProjectActivation()!==activation || live.productionDocument!==s.productionDocument) || live.isProjectLoading || recordingInProgress(live) || isClipEditLocked(live) || (undo ? !t || t.frozen || !t.clips.some(c => JSON.stringify(c) === JSON.stringify(clip)) || !destination && (t.clips.length !== 1 || t.midiClips.length !== 0) : destination ? !t || t.frozen || t.linkedVideoOwner : !!t)) return false;
      if (!undo && clip.dialoguePlacement && placedTake(live.tracks,cueId))return false;
      if (undo) {
        if (!await (destination ? nativeBridge.removePlaybackClipById(target.id, clip.id) : nativeBridge.removeTrack(target.id))) return false;
        if (epoch !== getProjectEpoch()) return false;
      } else {
        let created = false, added = false;
        try {
          if (!destination) { if (await nativeBridge.addTrack(target.id, "audio") !== target.id) throw new Error("Vocal destination was rejected."); created = true; }
          added = await nativeBridge.addPlaybackClip(target.id, clip.filePath, clip.startTime, clip.duration, clip.offset, 0, 0, 0, clip.id);
          if (!added || epoch !== getProjectEpoch() || state().isProjectLoading || recordingInProgress(state()) || isClipEditLocked(state())
            || first && (state().productionDocument !== s.productionDocument || getProjectActivation()!==activation)
            || destination && !state().tracks.some(t => t.id === target.id && !t.frozen && !t.linkedVideoOwner && ["audio", "ai"].includes(t.type))) throw new Error("The vocal insertion was rejected or its project changed.");
        } catch (error) {
          if (epoch === getProjectEpoch()) {
            const restored = created ? await nativeBridge.removeTrack(target.id) : !added || await nativeBridge.removePlaybackClipById(target.id, clip.id);
            if (!restored) useDAWStore.setState({ projectRestoreError: "Vocal insertion rollback failed. Reopen a saved/recovery project." });
          }
          throw error;
        }
      }
      useDAWStore.setState(current => ({ tracks: undo ? destination ? current.tracks.map(t => t.id === target.id ? { ...t, clips: t.clips.filter(c => c.id !== clip.id) } : t) : current.tracks.filter(t => t.id !== target.id)
        : destination ? current.tracks.map(t => t.id === target.id ? { ...t, clips: [...t.clips, clip] } : t) : [...current.tracks, { ...target, clips: [clip] }], isModified: true,
        ...(narration&&!undo?{selectedTrackId:target.id,selectedTrackIds:[target.id],selectedClipIds:[clip.id],selectedClipId:clip.id}:
          narration&&current.selectedClipIds.includes(clip.id)?{selectedClipIds:s.selectedClipIds,selectedClipId:s.selectedClipId,selectedTrackIds:s.selectedTrackIds,selectedTrackId:s.selectedTrackId}:{}) }));
      first = false; return true;
    });
  };
  if (!await commandManager.execute({ type: "INSERT_VOCAL_AUDIO", description: "Insert authorised vocal source", timestamp: Date.now(), execute: () => replay(false), undo: () => replay(true) })) throw new Error(commandManager.getError() || "Vocal insertion was not accepted.");
  return {trackId:target.id,clipId:clip.id,start:clip.startTime};
}

/** Publish a complete language scene on one fresh track. No existing placement is overwritten. */
export async function insertDialogueScene(locale:string) {
  const initial=state(),doc=initial.productionDocument,epoch=getProjectEpoch(),activation=getProjectActivation();
  const cues=captionCues(doc.cues,locale).filter(c=>c.dialogue);
  if(!cues.length||commandManager.isBusy())throw Error("Choose a dialogue language and finish the current edit.");
  const track=createDefaultTrack(crypto.randomUUID(),"Dialogue · "+locale,undefined,"audio");
  const guard=(first:boolean)=>{
    const s=state();
    if(epoch!==getProjectEpoch()||s.isProjectLoading||recordingInProgress(s)||s.projectRestoreError||isClipEditLocked(s)||
      first&&(activation!==getProjectActivation()||s.productionDocument!==doc||cues.some(c=>s.cueDrafts.has(c.id))))
      throw Error("The scene changed or has pending edits. Review it before inserting.");
  };
  const sources=new Map<string,NonNullable<Awaited<ReturnType<typeof nativeBridge.importMediaFile>>>>();
  const sourceHashes = new Map<string, string>();
  for(const cue of cues){
    guard(true);
    const d=cue.dialogue!,take=d.takes.find(t=>t.id===d.accepted?.takeId);
    const voice=doc.voices.find(v=>v.id===take?.voiceId);
    if(!take||!voice||d.status!=="approved"||!acceptanceMatches(cue,d)||take.duration>cue.end-cue.start+1e-7)
      throw Error("Approve a fitting take for every line of this language before inserting the scene.");
    if(placedTake(initial.tracks,cue.id))throw Error("This scene already has a placement. Replace the individual line or detach it first.");
    const info=sources.get(voice.filePath)??await nativeBridge.importMediaFile(voice.filePath);
    if(!info?.filePath||!Number.isFinite(info.duration)||!Number.isFinite(info.sampleRate)||info.sampleRate<8000||
       take.offset+take.duration>info.duration+1/info.sampleRate)throw Error("The audio for a scene line is missing or changed.");
    sources.set(voice.filePath,info);
    const id=crypto.randomUUID();
    const hash = vocalSourceHash(voice, take);
    if (hash) sourceHashes.set(id, hash);
    track.clips.push({id,name:voice.name+" · speech",filePath:info.filePath,startTime:cue.start,offset:take.offset,duration:take.duration,
      color:track.color,volumeDB:0,fadeIn:0,fadeOut:0,sampleRate:info.sampleRate,sourceLength:info.duration,
      dialoguePlacement:{clipId:id,cueId:cue.id,takeId:take.id,voiceId:voice.id,start:cue.start,offset:take.offset,duration:take.duration},
      ...(voice.speech?{speechSynthesis:structuredClone(voice.speech)}:{})});
  }
  guard(true);
  let first=true;
  const publish=async(undo:boolean)=>{
    guard(first);
    if(!undo){
      const checked=new Set<string>();
      for(const clip of track.clips){
        await verifyVocalSource(clip, sourceHashes.get(clip.id), checked);
      }
    }
    guard(first);
    await state().syncClipsWithBackend();
    return runClipGraphTransaction(async()=>{
      guard(first);
      const existing=state().tracks.find(t=>t.id===track.id);
      if(undo){
        if(!existing||existing.frozen||existing.midiClips.length||JSON.stringify(existing.clips)!==JSON.stringify(track.clips))return false;
        if(!await nativeBridge.removeTrack(track.id)||getProjectEpoch()!==epoch)return false;
        useDAWStore.setState(s=>({tracks:s.tracks.filter(t=>t.id!==track.id),isModified:true}));
        return true;
      }
      if(existing||cues.some(c=>placedTake(state().tracks,c.id)))return false;
      if(await nativeBridge.addTrack(track.id,"audio")!==track.id)return false;
      try{
        for(const clip of track.clips){
          guard(first);
          if(!await nativeBridge.addPlaybackClip(track.id,clip.filePath,clip.startTime,clip.duration,clip.offset,0,0,0,clip.id))
            throw Error("A scene clip could not be inserted.");
        }
        guard(first);
        if(cues.some(c=>placedTake(state().tracks,c.id)))throw Error("A cue has already been placed.");
        useDAWStore.setState(s=>({tracks:[...s.tracks,track],isModified:true}));
        first=false;
        return true;
      }catch(e){
        if(epoch===getProjectEpoch()&&!await nativeBridge.removeTrack(track.id).catch(()=>false))
          useDAWStore.setState({projectRestoreError:"Scene rollback failed. Reopen a saved or recovery project."});
        throw e;
      }
    });
  };
  if(!await commandManager.execute({type:"INSERT_DIALOGUE_SCENE",description:"Insert approved dialogue scene",timestamp:Date.now(),
    execute:()=>publish(false),undo:()=>publish(true)}))throw Error(commandManager.getError()||"Could not place the complete scene.");
}
