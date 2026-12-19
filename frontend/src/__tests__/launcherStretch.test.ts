import {beforeEach,afterEach,describe,it,expect,vi} from "vitest";
import {createDefaultTrack,createFreshProjectDocumentState,useDAWStore,type AudioClip} from "../store/useDAWStore";
import {createLauncherDocument,resizeLauncher,parseLauncherDocument,emptyLauncherRuntime,launcherKey} from "../utils/clipLauncher";
import {parseValidatedProject} from "../utils/projectValidation";
import {nativeBridge} from "../services/NativeBridge";
import {commandManager} from "../store/commands";
import {getProjectEpoch} from "../utils/projectLifetime";
import {reconcileLauncherRuntime} from "../services/clipLauncherSync";
import {projectMediaInventory,relinkMediaDocument} from "../utils/projectMedia";
const initial=useDAWStore.getState(),state=()=>useDAWStore.getState();
const clip=():AudioClip=>({id:"source",name:"Loop",filePath:"C:/loop.wav",duration:1.005,startTime:0,offset:.1,color:"#fff",volumeDB:-3,fadeIn:0,fadeOut:0,sampleRate:44100});
const doc=()=>{const d=resizeLauncher(createLauncherDocument(),1,2);d.trackIds=["audio"];d.slots[0][0]={id:"slot",clip:clip(),mode:"loop",follow:"none",followBeats:4};return d;};
beforeEach(()=>{commandManager.clear();useDAWStore.setState({...initial,...createFreshProjectDocumentState(),tracks:[createDefaultTrack("audio","Audio")],clipLauncher:doc(),transport:{...initial.transport,isPlaying:false,isRecording:false}});});
afterEach(()=>{vi.restoreAllMocks();commandManager.clear();useDAWStore.setState(initial);});
describe("experimental launcher stretching",()=>{
 it("migrates old source-speed slots unchanged and round-trips opt-in state",()=>{
  const d=doc();expect(parseLauncherDocument(d).slots[0][0]?.stretch).toBeUndefined();d.slots[0][0]!.stretch={mode:"tempo",beats:2,downbeatSeconds:.125};
  expect(parseValidatedProject(JSON.stringify({tracks:state().tracks,clipLauncher:d})).clipLauncher).toEqual(parseLauncherDocument(d));
 });
 it("makes opt-in and timing a single undoable edit and invalidates preparation",()=>{
  const before=structuredClone(state().clipLauncher);state().editLauncherSlot(0,0,{stretch:{mode:"tempo",beats:2,downbeatSeconds:.2},mode:"loop",follow:"none"});
  expect(state().clipLauncher.slots[0][0]?.stretch?.beats).toBe(2);expect(launcherKey(before,state().tracks)).not.toBe(launcherKey(state().clipLauncher,state().tracks));
  state().undo();expect(state().clipLauncher).toEqual(before);state().redo();expect(state().clipLauncher.slots[0][0]?.stretch?.downbeatSeconds).toBe(.2);
 });
 it("rejects unsupported modes, timing, MIDI and multi-slot grids",()=>{
  const make=()=>{const d=doc();d.slots[0][0]!.stretch={mode:"tempo",beats:2,downbeatSeconds:0};return d;};
  for(const patch of [{mode:"oneShot"},{follow:"next"},{stretch:{mode:"tempo",beats:0,downbeatSeconds:0}},{stretch:{mode:"tempo",beats:65,downbeatSeconds:0}},{stretch:{mode:"tempo",beats:2,downbeatSeconds:2}},{kind:"midi"}]){const d=make();Object.assign(d.slots[0][0]!,patch);expect(()=>parseLauncherDocument(d)).toThrow();}
  const mixed=make();mixed.slots[0][1]={...mixed.slots[0][0]!,id:"other",stretch:undefined};expect(()=>parseLauncherDocument(mixed)).toThrow();
  const lanes=resizeLauncher(doc(),2,2);lanes.slots[0][0]!.stretch={mode:"tempo",beats:2,downbeatSeconds:0};expect(()=>parseLauncherDocument(lanes)).toThrow();
  const long=make();long.slots[0][0]!.clip.duration=9;expect(()=>parseLauncherDocument(long)).toThrow();
 });
 it("observes preparation, actual latency and payload status without republishing equals",()=>{
  const before={...emptyLauncherRuntime(),slots:[{trackIndex:0,slotIndex:0,clipId:"s",state:"queued" as const,position:0,error:""}]};
  for(const patch of [{preparing:true},{stretchLatencySamples:7201},{stretchPayloadBytes:12000000}]){const next=reconcileLauncherRuntime(before,{slots:[{...before.slots[0],...patch}]});expect(next).not.toBe(before);expect(reconcileLauncherRuntime(next,{slots:[{...next.slots[0]}]})).toBe(next);}
 });
 it("inserts baked PCM with provenance and retains files for confirmed Undo/Redo",async()=>{
  const source=clip(),baked={...clip(),id:"print",filePath:"C:/print.wav",offset:0,duration:2,sampleRate:48000,volumeDB:0,launcherStretch:{version:1 as const,source,beats:2,downbeatSeconds:0,loopCrossfadeSamples:240,latencyCompensated:true as const}};
  const take={id:"take",ready:true,overflow:false,rows:[{trackId:"audio",slotId:"slot",clip:baked,start:1,duration:1.5,sourcePosition:.25,audible:true}]};
  useDAWStore.setState({launcherRuntime:{...emptyLauncherRuntime(),captureId:"take",captureReady:true,captureEpoch:getProjectEpoch()},syncClipsWithBackend:vi.fn(async()=>{})});
  vi.spyOn(nativeBridge,"getLauncherCapture").mockResolvedValue(take);const discard=vi.spyOn(nativeBridge,"discardLauncherCapture").mockResolvedValue(true);
  await state().insertLauncherCapture();expect(discard).toHaveBeenCalledWith("take",true);expect(state().tracks[0].clips[0]).toMatchObject({filePath:"C:/print.wav",offset:.25,volumeDB:0,launcherStretch:{source:{filePath:"C:/loop.wav"}}});
  expect(parseValidatedProject(JSON.stringify({tracks:state().tracks}))).toMatchObject({tracks:[{clips:[{launcherStretch:{source:{filePath:"C:/loop.wav"}}}]}]});
  commandManager.undo();await commandManager.whenIdle();expect(state().tracks[0].clips).toEqual([]);commandManager.redo();await commandManager.whenIdle();expect(state().tracks[0].clips[0].filePath).toBe("C:/print.wav");
 });
 it("protects inserted sources after a cleanup failure and prevents duplicate insertion",async()=>{
  const take={id:"take",ready:true,overflow:false,rows:[{trackId:"audio",slotId:"slot",clip:clip(),start:1,duration:.5,sourcePosition:0,audible:true}]};
  useDAWStore.setState({launcherRuntime:{...emptyLauncherRuntime(),captureId:"take",captureReady:true,captureEpoch:getProjectEpoch()},syncClipsWithBackend:vi.fn(async()=>{})});
  const read=vi.spyOn(nativeBridge,"getLauncherCapture").mockResolvedValue(take),discard=vi.spyOn(nativeBridge,"discardLauncherCapture").mockRejectedValueOnce(new Error("Reply lost")).mockResolvedValue(true);
  await state().insertLauncherCapture();expect(state().tracks[0].clips).toHaveLength(1);await state().insertLauncherCapture();expect(read).toHaveBeenCalledOnce();expect(read).toHaveBeenCalledWith(true);
  await state().discardLauncherCapture();expect(discard).toHaveBeenLastCalledWith("take",true);expect(state().tracks[0].clips).toHaveLength(1);
 });
 it("prevents discard from racing the insertion read",async()=>{
  const take={id:"take",ready:true,overflow:false,rows:[{trackId:"audio",slotId:"slot",clip:clip(),start:1,duration:.5,sourcePosition:0,audible:true}]};
  useDAWStore.setState({launcherRuntime:{...emptyLauncherRuntime(),captureId:"take",captureReady:true,captureEpoch:getProjectEpoch()},syncClipsWithBackend:vi.fn(async()=>{})});
  let resolve!:(value:typeof take)=>void;vi.spyOn(nativeBridge,"getLauncherCapture").mockReturnValue(new Promise(done=>{resolve=done;}));const discard=vi.spyOn(nativeBridge,"discardLauncherCapture").mockResolvedValue(true);
  const insertion=state().insertLauncherCapture();await state().discardLauncherCapture();expect(discard).not.toHaveBeenCalled();resolve(take);await insertion;expect(discard).toHaveBeenCalledOnce();expect(discard).toHaveBeenCalledWith("take",true);
 });
 it("rejects malformed or nested print provenance",()=>{
  const source=clip(),data={...source,launcherStretch:{version:1,source:{...source,launcherStretch:{}},beats:2,downbeatSeconds:0,loopCrossfadeSamples:240,latencyCompensated:true}};
  expect(()=>parseValidatedProject(JSON.stringify({tracks:[{...createDefaultTrack("audio","Audio"),clips:[data]}]}))).toThrow();
 });
 it("protects and relinks printed audio and its retained source in tracks and slots",()=>{
  const baked:AudioClip={...clip(),filePath:"C:/print.wav",offset:0,duration:2,sampleRate:48000,launcherStretch:{version:1,source:clip(),beats:2,downbeatSeconds:.125,loopCrossfadeSamples:240,latencyCompensated:true}};
  const document={...state(),tracks:[{...state().tracks[0],clips:[baked]}],clipLauncher:doc()};document.clipLauncher.slots[0][0]!.clip=baked;
  const inventory=projectMediaInventory(document);expect(inventory.map(item=>item.path).sort()).toEqual(["C:/loop.wav","C:/print.wav"]);
  expect(inventory.find(item=>item.path==="C:/loop.wav")?.uses.every(use=>Math.abs(use.requiredEnd!-1.105)<1e-8)).toBe(true);
  const next=relinkMediaDocument(document,[{originalPath:"C:/loop.wav",newPath:"D:/source.wav",sampleRate:96000},{originalPath:"C:/print.wav",newPath:"D:/print.wav"}]);
  for(const value of [next.tracks[0].clips[0],next.clipLauncher.slots[0][0]!.clip])expect(value).toMatchObject({filePath:"D:/print.wav",sampleRate:48000,launcherStretch:{source:{filePath:"D:/source.wav",sampleRate:96000,offset:.1}}});
  expect(baked.launcherStretch?.source.filePath).toBe("C:/loop.wav");
 });
});
