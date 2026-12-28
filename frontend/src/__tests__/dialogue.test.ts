import { beforeEach, afterEach, describe, it, expect, vi } from "vitest";
import { createDefaultTrack, useDAWStore } from "../store/useDAWStore";
import { commandManager } from "../store/commands";
import { nativeBridge } from "../services/NativeBridge";
import { emptyProductionDocument, parseProductionDocument, type LyricCue } from "../utils/productionDocument";
import { emptyDialogue, dialogueRehearsalRange } from "../utils/dialogue";
import { sourceRevision } from "../utils/dialogueVariants";
import { reviewTranslation } from "../services/dubbingPreparation";
import { commitCueDraft, editCueDraft } from "../services/cueDrafts";
import { acceptDialogueTake, alignDialogueWords, attachDialogueTake, importDialogueSubtitles, insertAcceptedDialogue, saveDialogueCue, saveLineDirection } from "../services/dialogue";
import { retainDesignedCue } from "../services/voiceDesign";
import { englishAlignmentRevision } from "../utils/speechWordTiming";
import { startDialogueRehearsal, stopDialogueRehearsal } from "../services/dialogueRehearsal";
import { useDialogueRehearsal } from "../store/dialogueRehearsalStore";
import { advanceProjectEpoch, getProjectActivation, retireProjectActivation } from "../utils/projectLifetime";
import { parseValidatedProject } from "../utils/projectValidation";
import { relinkMediaDocument, projectMediaInventory } from "../utils/projectMedia";
import { shouldAutoStopPlayback } from "../utils/transportAutoStop";
import * as jobs from "../services/productionJobs";
import { insertDialogueScene, insertVocalCue } from "../services/productionWorkflows";
const initial=useDAWStore.getState(),state=()=>useDAWStore.getState();
const cue=():LyricCue=>({id:"cue",start:2,end:4,text:"First scene",voiceId:"",kind:"speech",dialogue:emptyDialogue()});
let nativeTime=0;
beforeEach(()=>{
  vi.useFakeTimers();advanceProjectEpoch();commandManager.clear();
  useDAWStore.setState({...initial,tracks:[createDefaultTrack("audio","Dialogue")],productionDocument:{...emptyProductionDocument(),cues:[cue()]},globalLocked:false,projectRestoreError:"",isProjectLoading:false,historyBusy:false,
    transport:{...initial.transport,isPlaying:false,isRecording:false,loopEnabled:false},syncClipsWithBackend:vi.fn(async()=>{}),
    play:vi.fn(async()=>useDAWStore.setState(s=>({transport:{...s.transport,isPlaying:true}}))),
    pause:vi.fn(async()=>useDAWStore.setState(s=>({transport:{...s.transport,isPlaying:false}}))),
    seekTo:vi.fn(async time=>{nativeTime=time;useDAWStore.setState(s=>({transport:{...s.transport,currentTime:time}}));})});
  jobs.useProductionJob.setState({busy:false});nativeTime=0;
  vi.spyOn(nativeBridge,"hasNativeBackend").mockReturnValue(true);vi.spyOn(nativeBridge,"getTransportPosition").mockImplementation(async()=>nativeTime);
  vi.spyOn(nativeBridge,"importMediaFile").mockImplementation(async filePath=>({filePath,duration:5,sampleRate:48000,numChannels:1,format:"wav"}));
  vi.spyOn(nativeBridge,"addTrack").mockImplementation(async id=>id!);vi.spyOn(nativeBridge,"removeTrack").mockResolvedValue(true);vi.spyOn(nativeBridge,"addPlaybackClip").mockResolvedValue(true);vi.spyOn(nativeBridge,"removePlaybackClipById").mockResolvedValue(true);
});
afterEach(async()=>{await stopDialogueRehearsal();await commandManager.whenIdle();commandManager.clear();vi.restoreAllMocks();vi.useRealTimers();useDAWStore.setState(initial);});
const attach=(label="First")=>attachDialogueTake("cue",{filePath:"C:/take.wav",label,rights:"self",evidence:"Fixture recording",offset:.5,duration:1.5});
const current=()=>state().productionDocument.cues[0];
describe("line direction", () => {
 it("preserves old documents, normalizes direction and validates it independently of 4000-character notes", () => {
   const old = state().productionDocument;
   expect(parseProductionDocument(old)).toStrictEqual(old);
   const parse = (direction: unknown) => parseProductionDocument({
     ...old, cues: [{ ...cue(), dialogue: { ...emptyDialogue(), notes: "n".repeat(4000), direction } }],
   }).cues[0].dialogue;
   expect(parse("  \n ")).not.toHaveProperty("direction");
   expect(parse("  " + "d".repeat(450) + "\n")).toMatchObject({ notes: "n".repeat(4000), direction: "d".repeat(450) });
   for (const invalid of [null, 1, {}, "x".repeat(451), "bad\0prompt"]) {
     expect(() => parse(invalid)).toThrow(/direction/);
   }
 });
 it("edits only direction on an approved translation and restores it through Undo, Redo and recall", async () => {
   const source = { ...cue(), id: "source", text: "First scene.", start: 0, end: 1 };
   const translated = { ...cue(), text: "पहला दृश्य।", translation: { source: sourceRevision(source), selected: true },
     dialogue: { ...emptyDialogue(), notes: "Review with editor. ".repeat(200), language: "hi" } };
   useDAWStore.setState(s => ({ productionDocument: { ...s.productionDocument, cues: [source, translated] } }));
   const take = await attach();
   acceptDialogueTake("cue", take);
   const line = () => state().productionDocument.cues.find(c => c.id === "cue")!;
   const original = line(), activation = getProjectActivation();
   const count = commandManager.getUndoStack().length;
   saveLineDirection(original, activation, "  Quiet, then firm.\n");
   const updated = { ...original, dialogue: { ...original.dialogue!, direction: "Quiet, then firm." } };
   expect(line()).toEqual(updated);
   expect(line().dialogue?.status).toBe("approved");
   expect(line().dialogue?.accepted?.takeId).toBe(take);
   const serialized = JSON.stringify({ tracks: [], productionDocument: state().productionDocument });
   expect(parseProductionDocument(parseValidatedProject(serialized).productionDocument).cues[1]).toEqual(updated);
   saveLineDirection(line(), activation, " Quiet, then firm. ");
   expect(commandManager.getUndoStack()).toHaveLength(count + 1);
   commandManager.undo();
   await commandManager.whenIdle();
   expect(line()).toEqual(original);
   commandManager.redo();
   await commandManager.whenIdle();
   expect(line()).toEqual(updated);
   saveLineDirection(line(), activation, " ");
   expect(line()).toEqual(original);
   expect(line().dialogue).not.toHaveProperty("direction");
 });
 it("rejects stale object identity, retired activation, invalid direction and unsaved cue drafts without a command", () => {
   const line = current(), activation = getProjectActivation(), original = state().productionDocument;
   expect(() => saveLineDirection({ ...line }, activation, "No")).toThrow(/changed/);
   expect(() => saveLineDirection(line, activation, "x".repeat(451))).toThrow(/direction/);
   useDAWStore.setState({ cueDrafts: new Map([[line.id, { base: line, value: { ...line, text: "Edit" } }]]) });
   expect(() => saveLineDirection(line, activation, "No")).toThrow(/pending/);
   useDAWStore.setState({ cueDrafts: new Map() });
   retireProjectActivation();
   expect(() => saveLineDirection(line, activation, "No")).toThrow(/changed/);
   expect(state().productionDocument).toBe(original);
   expect(commandManager.canUndo()).toBe(false);
 });
});
describe("durable dialogue editing",()=>{
 it("prevents stale approvals from retained metadata alone, even without local speech history", async () => {
   const takeId = await attach();
   const doc = state().productionDocument;
   const original = current();
   const generated = {
     ...doc.voices[0],
     speech: {
       version: 1 as const, requestId: "22222222-2222-4222-8222-222222222222", provider: "windows-local" as const,
       voiceId: "installed", voiceName: "Local", language: "en-US", text: original.text,
       rate: 1, createdAt: 1, duration: 5, sampleRate: 48000, sha256: "a".repeat(64),
       cue: { ...original, kind: "speech" as const, assignment: { characterId: "", language: "und" } },
     },
   };
   const saved = (line: LyricCue) => useDAWStore.setState({ productionDocument: { ...doc, voices: [generated], cues: [line] } });
   for (const line of [
     { ...original, text: "Changed words." },
     { ...original, dialogue: { ...original.dialogue!, characterId: "other" } },
     { ...original, dialogue: { ...original.dialogue!, language: "hi" } },
   ]) {
     saved(line);
     const before = state().productionDocument;
     expect(() => acceptDialogueTake(line.id, takeId)).toThrow(/current words/);
     expect(state().productionDocument).toBe(before);
   }
   saved({ ...original, end: 6 });
   acceptDialogueTake(original.id, takeId);
   expect(current().dialogue?.accepted).toMatchObject({ takeId, end: 6 });
 });
 it("requires translation review after a source revision, even with a manually attached recording", async () => {
   const takeId = await attach();
   const doc = state().productionDocument;
   const source = { ...cue(), id: "original" };
   const translated = { ...current(), translation: { source: sourceRevision(source), selected: true } };
   useDAWStore.setState({ productionDocument: { ...doc, cues: [translated, { ...source, text: "New version" }] } });
   expect(() => acceptDialogueTake("cue", takeId)).toThrow(/changed source/);
   useDAWStore.setState({ productionDocument: { ...doc, cues: [translated, source] } });
   acceptDialogueTake("cue", takeId);
   expect(current().dialogue?.accepted?.takeId).toBe(takeId);
 });
 it("verifies the retained VoiceDesign WAV before scene insertion, placement and Redo", async () => {
   saveDialogueCue({...current(),dialogue:{...emptyDialogue(),language:"en"}});
   const sample = { version:1, id:"a".repeat(32), label:"Original voice", descriptionHash:"b".repeat(64),
     sha256:"c".repeat(64), duration:1.5, sampleRate:24000, createdAt:1,
     modelRevision:"5ecdb67327fd37bb2e042aab12ff7391903235d3", policy:"qwen-design-seed42-max250-v1",
     seed:42, endOfSpeech:true, filePath:"C:/design/audio.wav" } as const;
   const filePath = "C:/retained/line.wav";
   const verify = vi.spyOn(jobs,"productionLibrary").mockResolvedValueOnce({success:true,sample,filePath})
     .mockRejectedValue(new Error("The retained audio changed."));
   const take = await retainDesignedCue("cue",sample);
   acceptDialogueTake("cue",take);
   await expect(insertDialogueScene("en")).rejects.toThrow(/audio changed/);
   await expect(insertAcceptedDialogue("cue","audio")).rejects.toThrow(/audio changed/);
   expect(verify).toHaveBeenLastCalledWith("speechAlignmentVerify",{filePath,sourceSha256:sample.sha256});
   expect(nativeBridge.addPlaybackClip).not.toHaveBeenCalled();
   expect(nativeBridge.addTrack).not.toHaveBeenCalled();
   verify.mockResolvedValueOnce({success:true});
   await insertAcceptedDialogue("cue","audio");
   commandManager.undo();
   expect(await commandManager.whenIdle()).toBe(true);
   commandManager.redo();
   expect(await commandManager.whenIdle()).toBe(false);
   expect(state().tracks[0].clips).toHaveLength(0);
   expect(nativeBridge.addPlaybackClip).toHaveBeenCalledTimes(1);
 });
 it("checks the full aligned recording when only a short take window was approved", async () => {
   saveDialogueCue({...current(),dialogue:{...emptyDialogue(),language:"en"}});
   const take = await attach(), sourceSha256 = "d".repeat(64);
   vi.spyOn(jobs,"runProductionTask").mockResolvedValue({success:true,
     algorithm:"whisper-tiny-en-cross-attention-dtw-v1",modelRevision:englishAlignmentRevision,
     text:"First scene",language:"en",sourceSha256,sourceSampleRate:48000,
     sourceStartFrame:24000,sourceFrameCount:72000,duration:1.5,offset:0.5,
     words:[{word:"First",at:0.1,confidence:1},{word:"scene",at:0.7,confidence:1}]});
   await alignDialogueWords("cue",take);
   acceptDialogueTake("cue",take);
   const verify = vi.spyOn(jobs,"productionLibrary").mockRejectedValue(new Error("The retained audio changed."));
   await expect(insertAcceptedDialogue("cue","audio",true)).rejects.toThrow(/audio changed/);
   expect(verify).toHaveBeenCalledWith("speechAlignmentVerify",{filePath:"C:/take.wav",sourceSha256});
   expect(nativeBridge.addPlaybackClip).not.toHaveBeenCalled();
 });
 it("blocks stale translated placements and copies after the original instruction changes", async () => {
   const takeId = await attach();
   const source = { ...cue(), id: "original", text: "Mute drums", dialogue: { ...emptyDialogue(), language: "en" } };
   const translated = { ...current(), text: "ड्रम बंद करें", dialogue: { ...current().dialogue!, language: "hi" },
     translation: { source: sourceRevision(source), selected: true } };
   useDAWStore.setState({productionDocument:{...state().productionDocument,cues:[translated,source]}});
   acceptDialogueTake("cue", takeId);
   editCueDraft({ ...source, text: "Unmute drums" });
   commitCueDraft(source.id);
   await expect(insertAcceptedDialogue("cue","audio")).rejects.toThrow(/changed source/);
   await expect(insertAcceptedDialogue("cue","audio",true)).rejects.toThrow(/changed source/);
   await expect(insertVocalCue("cue","audio")).rejects.toThrow(/changed source/);
   expect(nativeBridge.addPlaybackClip).not.toHaveBeenCalled();
   commandManager.undo(); await commandManager.whenIdle();
   await insertAcceptedDialogue("cue","audio");
   const replacement = await attach("Replacement");
   acceptDialogueTake("cue", replacement);
   saveDialogueCue({ ...source, text: "Mute the drums" });
   await expect(insertAcceptedDialogue("cue","audio")).rejects.toThrow(/changed source/);
   expect(nativeBridge.addPlaybackClip).toHaveBeenCalledTimes(1);
   expect(state().tracks[0].clips[0].dialoguePlacement?.takeId).toBe(takeId);
   reviewTranslation("cue");
   await insertAcceptedDialogue("cue","audio");
   expect(state().tracks[0].clips[0].dialoguePlacement?.takeId).toBe(replacement);
   await insertAcceptedDialogue("cue","audio",true);
   expect(state().tracks[0].clips).toHaveLength(2);
 });
 it("replaces a placed take on its original track, preserves its ID and restores both source windows",async()=>{
   const a=await attach();acceptDialogueTake("cue",a);await insertAcceptedDialogue("cue","audio");
   const before=state().tracks[0].clips[0];await insertAcceptedDialogue("cue","");
   expect(state().tracks[0].clips).toHaveLength(1);expect(nativeBridge.addPlaybackClip).toHaveBeenCalledTimes(1);
   const b=await attachDialogueTake("cue",{filePath:"C:/second.wav",label:"Second",rights:"self",evidence:"Fixture",offset:1,duration:1});
   acceptDialogueTake("cue",b);
   vi.mocked(nativeBridge.addPlaybackClip).mockResolvedValueOnce(false);
   await expect(insertAcceptedDialogue("cue","")).rejects.toThrow();
   expect(state().tracks[0].clips).toEqual([before]);
   await insertAcceptedDialogue("cue","");
   expect(state().tracks[0].clips).toHaveLength(1);
   expect(state().tracks[0].clips[0]).toMatchObject({id:before.id,filePath:"C:/second.wav",duration:1,offset:1,dialoguePlacement:{takeId:b}});
   commandManager.undo();await commandManager.whenIdle();expect(state().tracks[0].clips).toEqual([before]);
   commandManager.redo();await commandManager.whenIdle();
   const restored=parseValidatedProject(JSON.stringify({tracks:state().tracks,productionDocument:state().productionDocument}));
   expect(JSON.stringify(restored.tracks)).toContain(b);
   await insertAcceptedDialogue("cue","audio",true);expect(state().tracks[0].clips[1].dialoguePlacement).toBeUndefined();
   useDAWStore.setState(s=>({tracks:s.tracks.map(t=>({...t,clips:t.clips.map(c=>c.id===before.id?{...c,startTime:3}:c)}))}));
   await expect(insertAcceptedDialogue("cue","")).rejects.toThrow(/edited/);
 });
 it("reads old projects without inventing dialogue or characters",()=>{const old=emptyProductionDocument();expect(parseProductionDocument(old)).toEqual(old);expect(parseProductionDocument({...old,cues:[{...cue(),dialogue:undefined}]}).cues[0].dialogue).toBeUndefined();});
 it("imports SRT as speech with offset and character assignment in one Undo",async()=>{useDAWStore.setState({productionDocument:{...state().productionDocument,characters:[{id:"character",name:"Mira",language:"hi"}]}});vi.spyOn(jobs,"readProductionText").mockResolvedValue("1\n00:00:01,000 --> 00:00:02,000\nHello\n");await importDialogueSubtitles("C:/scene.srt",4,"character","hi");expect(state().productionDocument.cues[1]).toMatchObject({kind:"speech",start:5,end:6,dialogue:{characterId:"character",language:"hi"}});commandManager.undo();await commandManager.whenIdle();expect(state().productionDocument.cues).toHaveLength(1);});
 it("rejects late subtitle import after document activation changes",async()=>{vi.spyOn(jobs,"readProductionText").mockImplementation(async()=>{retireProjectActivation();return "1\n00:00:01,000 --> 00:00:02,000\nHello\n";});await expect(importDialogueSubtitles("C:/scene.srt",0,"","und")).rejects.toThrow(/changed/);expect(commandManager.canUndo()).toBe(false);});
 it("retains alternatives while accepting one and restores acceptance with Undo",async()=>{const a=await attach();acceptDialogueTake("cue",a);const before=current();await attach("Second");expect(current().dialogue?.accepted?.takeId).toBe(a);expect(current().dialogue?.status).toBe("approved");commandManager.undo();await commandManager.whenIdle();expect(current()).toEqual(before);});
 it("retains the accepted take but requires review after text/timing/language changes",async()=>{const a=await attach();acceptDialogueTake("cue",a);saveDialogueCue({...current(),text:"Rewritten"});expect(current().dialogue).toMatchObject({status:"needs-review",accepted:{takeId:a,text:"First scene"}});await expect(insertAcceptedDialogue("cue","audio")).rejects.toThrow(/Review/);commandManager.undo();await commandManager.whenIdle();expect(current().dialogue?.status).toBe("approved");});
 it("persists character, acceptance and source windows through save validation/relink",async()=>{const a=await attach();acceptDialogueTake("cue",a);const doc=state().productionDocument;expect(parseValidatedProject(JSON.stringify({tracks:state().tracks,productionDocument:doc})).productionDocument).toEqual(doc);expect(projectMediaInventory(state()).some(m=>m.path==="C:/take.wav")).toBe(true);const moved=relinkMediaDocument(state(),[{originalPath:"C:/take.wav",newPath:"D:/collected.wav"}]);expect(moved.productionDocument?.voices[0].filePath).toBe("D:/collected.wav");expect(moved.productionDocument?.cues[0].dialogue?.takes[0].offset).toBe(.5);});
 it("inserts only the accepted source window with native-confirmed Undo/Redo",async()=>{const a=await attach();acceptDialogueTake("cue",a);await insertAcceptedDialogue("cue","audio");expect(state().tracks[0].clips[0]).toMatchObject({startTime:2,offset:.5,duration:1.5});expect(nativeBridge.addPlaybackClip).toHaveBeenLastCalledWith("audio","C:/take.wav",2,1.5,.5,0,0,0,expect.any(String));commandManager.undo();await commandManager.whenIdle();expect(state().tracks[0].clips).toHaveLength(0);commandManager.redo();await commandManager.whenIdle();expect(state().tracks[0].clips).toHaveLength(1);});
 it("ordinary vocal insertion cannot bypass dialogue acceptance or its source window",async()=>{const a=await attach();acceptDialogueTake("cue",a);await insertVocalCue("cue","audio");expect(state().tracks[0].clips[0]).toMatchObject({offset:.5,duration:1.5});saveDialogueCue({...current(),text:"Needs review"});await expect(insertVocalCue("cue","audio")).rejects.toThrow(/Review and accept/);expect(state().tracks[0].clips).toHaveLength(1);});
 it("never truncates a longer accepted take",async()=>{const a=await attachDialogueTake("cue",{filePath:"C:/long.wav",label:"Long",rights:"self",evidence:"Own recording"});acceptDialogueTake("cue",a);await expect(insertAcceptedDialogue("cue","audio")).rejects.toThrow(/longer/);expect(nativeBridge.addPlaybackClip).not.toHaveBeenCalled();saveDialogueCue({...current(),end:7});expect(current().dialogue?.status).toBe("needs-review");acceptDialogueTake("cue",a);await insertAcceptedDialogue("cue","audio");expect(state().tracks[0].clips[0].duration).toBe(5);});
 it("rejects take publication after project retirement, source change or lock",async()=>{vi.mocked(nativeBridge.importMediaFile).mockImplementationOnce(async filePath=>{retireProjectActivation();return {filePath,duration:5,sampleRate:48000,numChannels:1,format:"wav"};});await expect(attach()).rejects.toThrow(/changed/);expect(state().productionDocument.voices).toHaveLength(0);});
 it("validates referenced takes, character IDs and approval instead of dropping them",async()=>{const a=await attach();acceptDialogueTake("cue",a);const doc=state().productionDocument;for(const patch of [{characterId:"missing"},{language:"bad tag"},{takes:[]},{accepted:null}])expect(()=>parseProductionDocument({...doc,cues:[{...current(),dialogue:{...current().dialogue,...patch}}]})).toThrow();});
});
describe("owned dialogue rehearsal",()=>{
 it("clamps pre-roll at zero and rejects excessive ranges",()=>{expect(dialogueRehearsalRange({start:1,end:3},2,1)).toEqual({start:0,end:4});expect(()=>dialogueRehearsalRange({start:0,end:900},0,0)).toThrow();});
 it("follows native clock through pre/cue/post and stops at its own end",async()=>{await startDialogueRehearsal("cue",1,1);expect(state().seekTo).toHaveBeenCalledWith(1);expect(useDialogueRehearsal.getState().phase).toBe("Pre-roll");nativeTime=2.2;await vi.advanceTimersByTimeAsync(40);expect(useDialogueRehearsal.getState().phase).toBe("Cue");nativeTime=4.2;await vi.advanceTimersByTimeAsync(40);expect(useDialogueRehearsal.getState().phase).toBe("Post-roll");nativeTime=5.1;await vi.advanceTimersByTimeAsync(40);expect(useDialogueRehearsal.getState()).toMatchObject({active:false,phase:"Rehearsal complete"});expect(state().seekTo).toHaveBeenLastCalledWith(5);expect(commandManager.canUndo()).toBe(false);});
 it("does not let a delayed old clock reply pause a replacement project",async()=>{await startDialogueRehearsal("cue",1,1);let reply!:(n:number)=>void;vi.mocked(nativeBridge.getTransportPosition).mockImplementationOnce(()=>new Promise(resolve=>reply=resolve));await vi.advanceTimersByTimeAsync(34);retireProjectActivation();reply(99);await vi.advanceTimersByTimeAsync(34);expect(state().pause).not.toHaveBeenCalled();expect(useDialogueRehearsal.getState().active).toBe(false);});
 it("cancels pending start without letting its late seek launch playback",async()=>{let resolve!:()=>void;useDAWStore.setState({seekTo:vi.fn(()=>new Promise<void>(r=>resolve=r))});const start=startDialogueRehearsal("cue",0,0);await stopDialogueRehearsal();resolve();await start;expect(state().play).not.toHaveBeenCalled();expect(useDialogueRehearsal.getState().active).toBe(false);});
 it("does not start playback if recording preparation takes over a pending rehearsal seek",async()=>{let resolve!:()=>void;useDAWStore.setState({seekTo:vi.fn(()=>new Promise<void>(r=>resolve=r))});const start=startDialogueRehearsal("cue",0,0);useDAWStore.setState({isPreparingToRecord:true});resolve();await start;expect(state().play).not.toHaveBeenCalled();expect(state().pause).not.toHaveBeenCalled();expect(useDialogueRehearsal.getState().active).toBe(false);});
 it("stops on cue mutation and does not stop a user-started recording",async()=>{await startDialogueRehearsal("cue",0,1);useDAWStore.setState(s=>({productionDocument:{...s.productionDocument}}));await vi.advanceTimersByTimeAsync(40);expect(state().pause).toHaveBeenCalledTimes(1);await startDialogueRehearsal("cue",0,1);useDAWStore.setState(s=>({transport:{...s.transport,isRecording:true}}));await vi.advanceTimersByTimeAsync(40);expect(state().pause).toHaveBeenCalledTimes(1);expect(useDialogueRehearsal.getState().active).toBe(false);});
 it("keeps pre/post-roll alive beyond ordinary content but not ordinary playback",()=>{const options={tracks:[],transport:{...state().transport,isPlaying:true},metronomeEnabled:false,nextTime:10};expect(shouldAutoStopPlayback({...options,rehearsalActive:true}).shouldStop).toBe(false);expect(shouldAutoStopPlayback(options).shouldStop).toBe(true);});
 it("fails visibly when the audio clock stalls and leaves loop unchanged",async()=>{await startDialogueRehearsal("cue",0,1);await vi.advanceTimersByTimeAsync(5100);expect(useDialogueRehearsal.getState()).toMatchObject({active:false,error:expect.stringContaining("not advancing")});useDAWStore.setState(s=>({transport:{...s.transport,loopEnabled:true}}));await expect(startDialogueRehearsal("cue",0,1)).rejects.toThrow(/Loop/);expect(state().transport.loopEnabled).toBe(true);});
});
