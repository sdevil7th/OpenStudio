import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createDefaultTrack, createFreshProjectDocumentState, useDAWStore, type AudioClip } from "../store/useDAWStore";
import { commandManager } from "../store/commands";
import { nativeBridge } from "../services/NativeBridge";
import { capturedLauncherTracks, createLauncherDocument, emptyLauncherRuntime, launcherAudioSnapshot, launcherKey, launcherWireDocument, parseLauncherDocument, relinkLauncher, resizeLauncher, type LauncherCapture } from "../utils/clipLauncher";
import { parseValidatedProject } from "../utils/projectValidation";
import { getProjectEpoch, advanceProjectEpoch } from "../utils/projectLifetime";
import { getClipPlaybackGainEnvelope, interpolateClipGain } from "../utils/clipCrossfades";

const initial = useDAWStore.getState(), state = () => useDAWStore.getState();
const source = (): AudioClip => ({ id: "source", name: "Loop", filePath: "C:/loop.wav", startTime: 0, duration: 2, offset: 1, sampleRate: 48000, color: "#fff", volumeDB: -3, fadeIn: .2, fadeOut: .3 });
const document = () => { const d = resizeLauncher(createLauncherDocument(), 2, 3); d.trackIds = ["a", "b"]; d.slots[0][0] = { id: "slot-a", clip: launcherAudioSnapshot(source()), mode: "loop", follow: "next", followBeats: 4 }; return d; };
beforeEach(() => {
 commandManager.clear(); useDAWStore.setState({ ...initial, ...createFreshProjectDocumentState(), tracks: [createDefaultTrack("a", "A"), createDefaultTrack("b", "B")], clipLauncher: document(),
  transport: { ...initial.transport, isPlaying: true, isRecording: false }, launcherRuntime: { ...emptyLauncherRuntime(), ready: true, revision: "native" },
  syncClipsWithBackend: vi.fn(async () => undefined) });
 useDAWStore.setState({launcherRuntime:{...state().launcherRuntime,key:launcherKey(state().clipLauncher,state().tracks)}});
 vi.spyOn(nativeBridge,"triggerSlot").mockResolvedValue(true);vi.spyOn(nativeBridge,"triggerScene").mockResolvedValue(true);vi.spyOn(nativeBridge,"stopSlot").mockResolvedValue(true);vi.spyOn(nativeBridge,"stopAllSlots").mockResolvedValue(true);
});
afterEach(() => { vi.restoreAllMocks();commandManager.clear();useDAWStore.setState(initial); });
describe("launcher migration, identity and document safety", () => {
 it("migrates old indexed slots to stable destinations and strips fake runtime flags", () => {
  const legacy = { numTracks:2,numSlots:3,quantize:"1bar",slots:[[{filePath:"C:/old.wav",name:"Old",duration:1,isPlaying:true,isQueued:true}],[]] };
  const d=parseLauncherDocument(legacy,[{id:"a"},{id:"b"}]);expect(d.trackIds).toEqual(["a","b"]);expect(d.slots[0][0]).toMatchObject({mode:"oneShot",clip:{offset:0,volumeDB:0}});
  expect(JSON.stringify(d)).not.toContain("isPlaying");expect(parseLauncherDocument(d)).toEqual(d);
 });
 it("rejects invalid dimensions, duplicate destinations/slots, bounds and broken envelopes", () => {
  const d=document();for(const patch of [{numTracks:33},{numSlots:0},{quantize:"no"},{trackIds:["a","a"]},{sceneNames:[]},{slots:[[d.slots[0][0],d.slots[0][0],null],[null,null,null]]}])expect(()=>parseLauncherDocument({...d,...patch})).toThrow();
  const bad=document();bad.slots[0][0]!.clip.gainEnvelope=[{time:0,gain:3}];expect(()=>parseLauncherDocument(bad)).toThrow();
 });
 it("keeps destinations stable on reorder and prepares unavailable routes as unassigned", () => {
  const d=document(),tracks=state().tracks;expect(launcherKey(d,tracks)).toBe(launcherKey(d,[tracks[1],tracks[0]]));
  expect(launcherWireDocument(d,[{...tracks[0],frozen:true},tracks[1]]).trackIds).toEqual([null,"b"]);
  expect(launcherWireDocument(d,[tracks[1]]).trackIds).toEqual([null,"b"]);expect(d.trackIds).toEqual(["a","b"]);
 });
 it("resizes all rows/scenes and undo retains data cut from the grid", () => {
  const before=structuredClone(state().clipLauncher);state().resizeClipLauncher(1,1);expect(state().clipLauncher.slots[0]).toHaveLength(1);state().undo();expect(state().clipLauncher).toEqual(before);state().redo();expect(state().clipLauncher.numSlots).toBe(1);
 });
 it("persists only optional launcher document data and retains legacy projects", () => {
  const parsed=parseValidatedProject(JSON.stringify({tracks:state().tracks,clipLauncher:state().clipLauncher}));expect(parsed.clipLauncher).toEqual(state().clipLauncher);
  expect(parseValidatedProject('{"tracks":[]}').clipLauncher).toEqual(createLauncherDocument());
  expect(()=>parseValidatedProject(JSON.stringify({tracks:[],clipLauncher:{...document(),numSlots:100}}))).toThrow();
  expect(createFreshProjectDocumentState()).toMatchObject({clipLauncher:createLauncherDocument(),launcherRuntime:emptyLauncherRuntime()});
 });
});
describe("undoable launcher content and controls", () => {
 it("undoes load, clear, route, mode, scene name and quantization edits", () => {
  const before=structuredClone(state().clipLauncher);
  state().setSlotClip(0,1,"C:/new.wav","New",4);state().editLauncherSlot(0,1,{mode:"toggle",follow:"stop",followBeats:8});state().renameLauncherScene(1,"Break");state().setClipLauncherQuantize("1/2");state().assignLauncherTrack(0,null);state().clearSlot(0,1);
  for(let i=0;i<6;++i)state().undo();expect(state().clipLauncher).toEqual(before);for(let i=0;i<6;++i)state().redo();expect(state().clipLauncher.quantize).toBe("1/2");expect(state().clipLauncher.slots[0][1]).toBeNull();
 });
 it("copies audible arrangement snapshots without linking later source edits", () => {
  useDAWStore.setState({tracks:[{...state().tracks[0],clips:[source()]},state().tracks[1]],selectedClipId:"source"});state().copySelectedClipToLauncher(1,1);const slot=state().clipLauncher.slots[1][1]!;
  expect(slot.clip).toMatchObject({filePath:"C:/loop.wav",startTime:0,offset:1,duration:2,fadeIn:.2,fadeOut:.3});expect(slot.clip.id).not.toBe("source");
  state().undo();expect(state().clipLauncher.slots[1][1]).toBeNull();
 });
 it("never optimistically marks a successful launch as playing", async () => {
  const before=state().launcherRuntime.slots;await state().triggerSlot(0,0);await state().triggerScene(0);
  expect(nativeBridge.triggerSlot).toHaveBeenCalledWith(0,0,"native");expect(nativeBridge.triggerScene).toHaveBeenCalledWith(0,"native");expect(state().launcherRuntime.slots).toBe(before);
 });
 it("protects an empty arrangement while dispatching and accepts native queued state without fabricated playback", async () => {
  let resolve!:(accepted:boolean)=>void;vi.mocked(nativeBridge.triggerSlot).mockReturnValue(new Promise(done=>{resolve=done;}));
  vi.spyOn(nativeBridge,"getClipLauncherState").mockResolvedValue({revision:"native",slots:[{trackIndex:0,slotIndex:0,clipId:"slot-a",state:"queued",position:0,error:""}],capturing:false,captureReady:false,captureId:"",captureOverflow:false,captureRows:0});
  const pending=state().triggerSlot(0,0);expect(state().launcherRuntime.launchPending).toBe(true);expect(state().launcherRuntime.slots).toEqual([]);
  resolve(true);await pending;expect(state().launcherRuntime.launchPending).toBe(false);expect(state().launcherRuntime.slots[0].state).toBe("queued");
 });
 it("rejects stale readiness and recording/lock edits before sending launches", async () => {
  useDAWStore.setState({launcherRuntime:{...state().launcherRuntime,key:"old"}});await state().triggerSlot(0,0);expect(nativeBridge.triggerSlot).not.toHaveBeenCalled();
  useDAWStore.setState({globalLocked:true});const before=state().clipLauncher;state().clearSlot(0,0);state().resizeClipLauncher(3,3);expect(state().clipLauncher).toBe(before);
 });
 it("relinks launcher-retained media with the same undo as arrangement sources", async () => {
  useDAWStore.setState({transport:{...state().transport,isPlaying:false}});
  vi.spyOn(nativeBridge,"fileExists").mockResolvedValue(true);vi.spyOn(nativeBridge,"probeMediaFile").mockResolvedValue({filePath:"D:/new.wav",duration:30,sampleRate:48000,numChannels:2,format:"wav"});
  vi.spyOn(nativeBridge,"setClipLauncherQuantize").mockResolvedValue(true);vi.spyOn(nativeBridge,"configureClipLauncher").mockResolvedValue({success:true});
  expect(await state().resolveMissingMedia("C:/loop.wav","D:/new.wav")).toBe(true);expect(state().clipLauncher.slots[0][0]?.clip.filePath).toBe("D:/new.wav");state().undo();await commandManager.whenIdle();expect(state().clipLauncher.slots[0][0]?.clip.filePath).toBe("C:/loop.wav");
  const doc=document();expect(relinkLauncher(doc,"C:/other.wav","D:/other.wav")).toEqual(doc);
 });
});
describe("performance capture into ordinary arrangement clips", () => {
 const capture=():LauncherCapture=>({id:"take",ready:true,overflow:false,rows:[{trackId:"a",slotId:"slot-a",clip:source(),start:1,duration:.5,sourcePosition:.25,audible:true},{trackId:"a",slotId:"slot-a",clip:source(),start:1.5,duration:.5,sourcePosition:2,audible:false}]});
 it("retains a capture and rolls back arrangement data when native publication fails", async () => {
  useDAWStore.setState({launcherRuntime:{...state().launcherRuntime,captureId:"take",captureEpoch:getProjectEpoch(),captureReady:true}});
  vi.spyOn(nativeBridge,"getLauncherCapture").mockResolvedValue(capture());
  const discard=vi.spyOn(nativeBridge,"discardLauncherCapture").mockResolvedValue(true);
  vi.mocked(state().syncClipsWithBackend).mockRejectedValueOnce(new Error("audio rejected"));
  await state().insertLauncherCapture();
  expect(state().tracks[0].clips).toEqual([]);expect(discard).not.toHaveBeenCalled();
  expect(state().launcherRuntime.captureId).toBe("take");expect(commandManager.canUndo()).toBe(false);
  expect(state().launcherRuntime.error).toContain("retained");
 });
 it("waits for native audio before discarding the captured performance", async () => {
  useDAWStore.setState({launcherRuntime:{...state().launcherRuntime,captureId:"take",captureEpoch:getProjectEpoch(),captureReady:true}});
  vi.spyOn(nativeBridge,"getLauncherCapture").mockResolvedValue(capture());
  const discard=vi.spyOn(nativeBridge,"discardLauncherCapture").mockResolvedValue(true);
  let done!:()=>void;vi.mocked(state().syncClipsWithBackend).mockReturnValueOnce(new Promise(resolve=>{done=resolve;}));
  const insertion=state().insertLauncherCapture();for(let i=0;i<10;i++)await Promise.resolve();
  expect(discard).not.toHaveBeenCalled();expect(commandManager.isBusy()).toBe(true);
  done();await insertion;expect(discard).toHaveBeenCalledOnce();expect(commandManager.canUndo()).toBe(true);
 });
 it("keeps surrounding audio, replaces performed intervals including silence, and maps source offsets", () => {
  const bed={...source(),id:"bed",startTime:0,duration:4,fadeIn:1,fadeOut:1};const tracks=[{...state().tracks[0],clips:[bed]},state().tracks[1]];
  const after=capturedLauncherTracks(tracks,capture());expect(after[0].clips.map(c=>[c.startTime,c.duration])).toEqual([[0,1],[1,.5],[2,2]]);expect(after[0].clips[1].offset).toBe(1.25);expect(after[0].clips[2].offset).toBe(3);
  expect(interpolateClipGain(getClipPlaybackGainEnvelope(after[0].clips[0]),.5)).toBeCloseTo(.5);expect(after[1]).toBe(tracks[1]);
 });
 it("preserves original clip gain/fades when capturing a partial loop", () => {
  const take=capture();take.rows=[{...take.rows[0],sourcePosition:0,duration:.1}];const clip=capturedLauncherTracks(state().tracks,take)[0].clips[0];
  expect(clip.volumeDB).toBe(-3);expect(clip.offset).toBe(1);expect(interpolateClipGain(getClipPlaybackGainEnvelope(clip),.05)).toBeCloseTo(.25);
 });
 it("rejects locked/warped edits, missing/frozen destinations and unacknowledged partial takes", () => {
  const tracks=[{...state().tracks[0],clips:[{...source(),locked:true}]},state().tracks[1]];expect(()=>capturedLauncherTracks(tracks,capture())).toThrow("locked");
  expect(()=>capturedLauncherTracks([],capture())).toThrow("missing");expect(()=>capturedLauncherTracks(state().tracks,{...capture(),overflow:true})).toThrow("partial");expect(()=>capturedLauncherTracks(state().tracks,{...capture(),overflow:true},true)).not.toThrow();
 });
 it("inserts a take as one undoable edit, syncs audio, and consumes it after success", async () => {
  useDAWStore.setState({launcherRuntime:{...state().launcherRuntime,captureId:"take",captureEpoch:getProjectEpoch(),captureReady:true}});
  vi.spyOn(nativeBridge,"getLauncherCapture").mockResolvedValue(capture());vi.spyOn(nativeBridge,"discardLauncherCapture").mockResolvedValue(true);
  await state().insertLauncherCapture();const clips=structuredClone(state().tracks[0].clips);expect(clips).toHaveLength(1);state().undo();await commandManager.whenIdle();expect(state().tracks[0].clips).toEqual([]);state().redo();await commandManager.whenIdle();expect(state().tracks[0].clips).toEqual(clips);expect(state().syncClipsWithBackend).toHaveBeenCalledTimes(3);
 });
 it("coalesces repeated insertion clicks into one capture transaction", async () => {
  useDAWStore.setState({launcherRuntime:{...state().launcherRuntime,captureId:"take",captureEpoch:getProjectEpoch(),captureReady:true}});
  let resolve!:(take:LauncherCapture)=>void;const read=vi.spyOn(nativeBridge,"getLauncherCapture").mockReturnValue(new Promise(done=>{resolve=done;}));vi.spyOn(nativeBridge,"discardLauncherCapture").mockResolvedValue(true);
  const first=state().insertLauncherCapture(),second=state().insertLauncherCapture();expect(read).toHaveBeenCalledTimes(1);resolve(capture());await Promise.all([first,second]);
  expect(state().launcherRuntime.captureId).toBe("");state().undo();await commandManager.whenIdle();expect(state().tracks[0].clips).toEqual([]);expect(commandManager.canUndo()).toBe(false);
 });
 it("retains failed takes and does not import asynchronous output into a new project", async () => {
  useDAWStore.setState({launcherRuntime:{...state().launcherRuntime,captureId:"take",captureEpoch:getProjectEpoch(),captureReady:true}});
  let resolve!:(take:LauncherCapture)=>void;vi.spyOn(nativeBridge,"getLauncherCapture").mockReturnValue(new Promise(done=>{resolve=done;}));const pending=state().insertLauncherCapture();advanceProjectEpoch();useDAWStore.setState(createFreshProjectDocumentState());resolve(capture());await pending;expect(state().tracks).toEqual([]);expect(commandManager.canUndo()).toBe(false);
 });
});
