import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { commitCueDraft, discardCueDraft, editCueDraft } from "../services/cueDrafts";
import { cancelDialogueRecording, recordDialogueCue } from "../services/dialogueRecording";
import { nativeBridge } from "../services/NativeBridge";
import { commandManager } from "../store/commands";
import { useDialogueRecording } from "../store/dialogueRecordingStore";
import { createDefaultTrack, createFreshProjectDocumentState, useDAWStore } from "../store/useDAWStore";
import { emptyDialogue } from "../utils/dialogue";
import { emptyProductionDocument, type LyricCue } from "../utils/productionDocument";

const initial = useDAWStore.getState();
const state = useDAWStore.getState;
const first = (): LyricCue => ({ id: "scene", kind: "speech", text: "Good morning", voiceId: "", start: 2, end: 4, dialogue: emptyDialogue() });
let nativeTime = 0;
const record = (countIn = 1) => recordDialogueCue("scene", "mic", countIn, "self", "Recording fixture");
beforeEach(() => {
  vi.useFakeTimers();
  commandManager.clear();
  nativeTime = 0;
  useDAWStore.setState({ ...initial, ...createFreshProjectDocumentState(), tracks: [{ ...createDefaultTrack("mic", "Mic"), armed: true }],
    productionDocument: { ...emptyProductionDocument(), cues: [first()] }, syncClipsWithBackend: async () => {},
    transport: { ...initial.transport, isPlaying: false, isRecording: false, loopEnabled: false, punchEnabled: true, punchStart: 5, punchEnd: 9 } });
  vi.spyOn(nativeBridge, "hasNativeBackend").mockReturnValue(true);
  vi.spyOn(nativeBridge, "getAudioDeviceSetup").mockResolvedValue({current:{audioDeviceType:"Test",inputDevice:"Mic",outputDevice:"Speakers",sampleRate:48000,bufferSize:256,numActiveInputChannels:1,audioDeviceRunning:true,inputLatencySamples:96}});
  vi.spyOn(nativeBridge, "getTransportPosition").mockImplementation(async () => nativeTime);
  vi.spyOn(nativeBridge, "setTransportPosition").mockImplementation(async n => { nativeTime = n; return true; });
  for (const method of ["setTransportPlaying","setTransportRecording","startPreparedRecording","setPunchRange","setTrackType","setTrackRecordArm","setTrackInputMonitoring","setTrackInputChannels","setTrackMIDIInput","addPlaybackClip","refreshWaveformPeaks"] as const) vi.spyOn(nativeBridge,method).mockResolvedValue(true);
  vi.spyOn(nativeBridge, "addTrack").mockResolvedValue("mic");
  vi.spyOn(nativeBridge, "getLastCompletedClips").mockResolvedValue([{trackId:"mic",filePath:"C:/test/scene.wav",startTime:2,duration:2}]);
  vi.spyOn(nativeBridge, "getLastCompletedMIDIClips").mockResolvedValue([]);
  vi.spyOn(nativeBridge, "importMediaFile").mockImplementation(async filePath => ({filePath,duration:2,sampleRate:48000,numChannels:1,format:"wav"}));
});
afterEach(async () => {
  await cancelDialogueRecording();
  await commandManager.whenIdle(); commandManager.clear();
  vi.restoreAllMocks(); vi.useRealTimers(); useDAWStore.setState(initial);
});
describe("session cue drafts", () => {
  it("retains a cue while changing editors, closes the editor, and commits one Undo", async () => {
    const original = first(), next = {...original,text:"A different greeting"};
    editCueDraft(next); useDAWStore.setState({productionPanel:null,productionCueId:"other"});
    useDAWStore.setState({productionPanel:"lyrics",productionCueId:original.id});
    expect(state().cueDrafts.get(original.id)?.value).toEqual(next);
    expect(state().productionDocument.cues[0]).toEqual(original); expect(commandManager.canUndo()).toBe(false);
    commitCueDraft(original.id); expect(state().productionDocument.cues[0].text).toBe(next.text);
    expect(state().cueDrafts.size).toBe(0); commandManager.undo(); await commandManager.whenIdle();
    expect(state().productionDocument.cues[0].text).toBe(original.text); expect(commandManager.canUndo()).toBe(false);
  });
  it("protects a draft from a competing saved edit and discards only the working copy", () => {
    editCueDraft({...first(),text:"Uncommitted"});
    useDAWStore.setState(s=>({productionDocument:{...s.productionDocument,cues:[{...first(),text:"Saved elsewhere"}]}}));
    expect(()=>commitCueDraft("scene")).toThrow(/changed/);
    expect(state().cueDrafts.get("scene")?.value.text).toBe("Uncommitted");
    discardCueDraft("scene"); expect(state().productionDocument.cues[0].text).toBe("Saved elsewhere");
    expect(createFreshProjectDocumentState().cueDrafts?.size).toBe(0);
  });
});
describe("owned cue recording", () => {
  it("automatically punches, compensates device latency and attaches once without a timeline duplicate", async () => {
    await record(); expect(useDialogueRecording.getState().phase).toBe("Count-in 1");
    expect(nativeBridge.setPunchRange).toHaveBeenCalledWith(2.002,4.002,true);
    nativeTime=4; await vi.advanceTimersByTimeAsync(45); expect(state().transport.isRecording).toBe(true);
    nativeTime=4.01; await vi.advanceTimersByTimeAsync(45);
    await vi.waitFor(()=>expect(useDialogueRecording.getState()).toMatchObject({active:false,phase:"Take added to cue"}));
    expect(state().tracks[0].clips).toHaveLength(0); expect(state().productionDocument.cues[0].dialogue?.takes).toHaveLength(1);
    expect(nativeBridge.setPunchRange).toHaveBeenLastCalledWith(5,9,true);
    commandManager.undo(); await commandManager.whenIdle(); expect(state().productionDocument.voices).toHaveLength(0);
    expect(commandManager.canUndo()).toBe(false);
  });
  it("keeps an interrupted short capture on its track for recovery", async () => {
    vi.mocked(nativeBridge.importMediaFile).mockResolvedValue({filePath:"C:/test/scene.wav",duration:.25,sampleRate:48000,numChannels:1,format:"wav"});
    await record(0); await state().stop();
    expect(useDialogueRecording.getState()).toMatchObject({active:false,error:expect.stringContaining("interrupted")});
    expect(state().productionDocument.voices).toHaveLength(0); expect(state().tracks[0].clips[0].filePath).toBe("C:/test/scene.wav");
  });
  it("cancels a lead-in at timeline zero without launching the recorder", async () => {
    useDAWStore.setState(s=>({productionDocument:{...s.productionDocument,cues:[{...first(),start:0,end:1}]}}));
    const job=record(3);
    await vi.advanceTimersByTimeAsync(100); expect(useDialogueRecording.getState().phase).toBe("Count-in 3");
    await state().stop(); await job;
    expect(nativeBridge.startPreparedRecording).not.toHaveBeenCalled(); expect(useDialogueRecording.getState().active).toBe(false);
  });
  it("blocks dirty cues and extra armed tracks before starting", async () => {
    editCueDraft({...first(),text:"Pending"}); await expect(record()).rejects.toThrow(/saved speech cue/); discardCueDraft("scene");
    useDAWStore.setState(s=>({tracks:[...s.tracks,{...createDefaultTrack("two","Mic 2"),armed:true}]}));
    await expect(record()).rejects.toThrow(/Arm one/); expect(nativeBridge.startPreparedRecording).not.toHaveBeenCalled();
  });
});
