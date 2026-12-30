import {beforeEach,afterEach,describe,it,expect,vi} from "vitest";
import {useDAWStore,createDefaultTrack,createFreshProjectDocumentState,type AudioClip} from "../store/useDAWStore";
import {commandManager} from "../store/commands";
import {nativeBridge} from "../services/NativeBridge";
import * as jobs from "../services/productionJobs";
import * as collaboration from "../services/collaboration";
import {parseSharedBase,parseSharedSnapshot,parseCollaborationState,type CollaborationState,type SharedSnapshot} from "../utils/collaboration";
import {advanceProjectEpoch} from "../utils/projectLifetime";
import {resetSyncCache} from "../store/actions/clipBackendSync";
const initial=useDAWStore.getState(),state=()=>useDAWStore.getState(),projectId="11111111-1111-4111-8111-111111111111",connectionId="a".repeat(32),asset="b".repeat(64);
const audio=():AudioClip=>({id:"clip",filePath:"C:/source.wav",name:"Audio",startTime:0,duration:1,offset:0,color:"#112233",volumeDB:-3,fadeIn:.01,fadeOut:.02,sampleRate:16000});
const marker=()=>({id:"marker",name:"Start",time:1,color:"#112233"});
const base=()=>({version:1 as const,projectId,markers:[{id:"marker",name:"Start",time:1}],clips:[{id:"clip",trackId:"track",name:"Audio",start:0,duration:1,offset:0,asset}]});
const snapshot=():SharedSnapshot=>({version:1,roomId:"room",revision:2,base:base(),baseHash:"c".repeat(64),objects:[{kind:"markers",value:{id:"marker",name:"Shared",time:3},version:1,lastOp:"op-marker"},{kind:"clips",value:{...base().clips[0],start:4},version:1,lastOp:"op-clip"}],media:[],memberId:"owner",role:"owner",members:[{id:"owner",role:"owner",revoked:false,author:"Owner"}],undoOp:"op-clip"});
const connection=():CollaborationState=>({connectionId,snapshot:snapshot(),pending:[],status:"online",error:"",conflict:""});
beforeEach(async()=>{
  commandManager.clear();await resetSyncCache();useDAWStore.setState({...initial,...createFreshProjectDocumentState(),projectPersistentId:projectId,tracks:[{...createDefaultTrack("track","Audio"),clips:[audio()]}],markers:[marker()],selectedClipIds:["clip"],transport:{...initial.transport,isPlaying:false,isRecording:false}});
  vi.spyOn(jobs,"productionLibrary").mockImplementation(async(action,options)=>action==="collabInspect"?{success:true,files:(options.paths as string[]).map(filePath=>({filePath,available:true,sha256:asset,duration:1,error:""}))}:{success:true,...connection()});
  vi.spyOn(nativeBridge,"addPlaybackClip").mockResolvedValue(true);
});
afterEach(async()=>{await resetSyncCache();commandManager.clear();vi.restoreAllMocks();useDAWStore.setState(initial);});
describe("bounded shared placement sessions",()=>{
 it("validates bounded immutable base/source identities and strips unrelated fields",()=>{
  expect(parseSharedBase({...base(),token:"private",filePath:"private"})).toEqual(base());
  for(const patch of [{markers:Array(65).fill(base().markers[0])},{clips:Array(17).fill(base().clips[0])},{markers:[{...base().markers[0],time:NaN}]},{clips:[{...base().clips[0],asset:"invalid"}]}])expect(()=>parseSharedBase({...base(),...patch})).toThrow();
 });
 it("rejects missing, duplicate and changed immutable shared objects",()=>{
  expect(parseSharedSnapshot(snapshot())).toEqual(snapshot());
  expect(()=>parseSharedSnapshot({...snapshot(),objects:[]})).toThrow();expect(()=>parseSharedSnapshot({...snapshot(),objects:[snapshot().objects[0],snapshot().objects[0]]})).toThrow();
  expect(()=>parseSharedSnapshot({...snapshot(),objects:[snapshot().objects[0],{...snapshot().objects[1],value:{...base().clips[0],duration:2}}]})).toThrow();
 });
 it("validates connection/queue bounds and online membership",()=>{
  expect(parseCollaborationState({...connection(),token:"secret"})).toEqual(connection());
  expect(()=>parseCollaborationState({...connection(),snapshot:null})).toThrow();expect(()=>parseCollaborationState({...connection(),pending:Array(33).fill({})})).toThrow();
  expect(()=>parseSharedSnapshot({...snapshot(),members:[{...snapshot().members[0],revoked:true}]})).toThrow();
 });
 it("creates a captured selected base without paths, plugin state or implicit document edits",async()=>{
  const before=state().tracks;await collaboration.hostPlacementSession("Owner");
  expect(jobs.productionLibrary).toHaveBeenCalledWith("collabHost",{author:"Owner",base:base()});expect(state().tracks).toBe(before);expect(commandManager.canUndo()).toBe(false);
  const request=vi.mocked(jobs.productionLibrary).mock.calls.find(c=>c[0]==="collabHost")![1];expect(JSON.stringify(request)).not.toContain("C:/source.wav");
 });
 it("refuses unsupported clips and missing media before starting a host",async()=>{
  useDAWStore.setState({tracks:[{...state().tracks[0],clips:[{...audio(),groupId:"group"}]}]});await expect(collaboration.hostPlacementSession("Owner")).rejects.toThrow(/plain/);
  useDAWStore.setState({tracks:[{...state().tracks[0],clips:[audio()]}]});vi.mocked(jobs.productionLibrary).mockResolvedValue({success:true,files:[{filePath:audio().filePath,available:false,error:"Missing"}]});await expect(collaboration.hostPlacementSession("Owner")).rejects.toThrow(/Missing/);expect(vi.mocked(jobs.productionLibrary).mock.calls.some(c=>c[0]==="collabHost")).toBe(false);
 });
 it("rejects project retirement during base preparation",async()=>{
  let resolve!:(v:Record<string,unknown>)=>void;vi.mocked(jobs.productionLibrary).mockReturnValueOnce(new Promise(done=>{resolve=done;}));const pending=collaboration.hostPlacementSession("Owner");advanceProjectEpoch();resolve({success:true,files:[{filePath:audio().filePath,available:true,sha256:asset,duration:1,error:""}]});await expect(pending).rejects.toThrow(/project changed/);
 });
 it("queues versioned actor-scoped edits without modifying local clips",async()=>{
  await collaboration.queuePlacementEdit(connection(),"clip",{start:7});expect(jobs.productionLibrary).toHaveBeenCalledWith("collabQueue",{connectionId,operation:expect.objectContaining({kind:"set",target:"clip",expectedVersion:1,changes:{start:7}})});expect(state().tracks[0].clips[0].startTime).toBe(0);
  await collaboration.undoSharedPlacement(connection());expect(jobs.productionLibrary).toHaveBeenCalledWith("collabQueue",{connectionId,operation:expect.objectContaining({kind:"undo",undoId:"op-clip",expectedVersion:1})});
 });
 it("does not queue viewer/revoked edits or automatically rebase conflicts",async()=>{
  await expect(collaboration.queuePlacementEdit({...connection(),snapshot:{...snapshot(),role:"viewer"}},"clip",{start:7})).rejects.toThrow();
  await expect(collaboration.queuePlacementEdit({...connection(),status:"revoked"},"clip",{start:7})).rejects.toThrow();
  const queued={id:"queued",kind:"set" as const,target:"clip",expectedVersion:1,changes:{start:7}};await expect(collaboration.queuePlacementEdit({...connection(),pending:[queued]},"clip",{start:9})).rejects.toThrow();expect(jobs.productionLibrary).not.toHaveBeenCalled();
 });
 it("keeps the draft's reviewed version when a newer peer snapshot is present",async()=>{
  await collaboration.queuePlacementEdit(connection(),"clip",{start:7},0);expect(jobs.productionLibrary).toHaveBeenCalledWith("collabQueue",{connectionId,operation:expect.objectContaining({target:"clip",expectedVersion:0})});
 });
 it("applies reviewed markers/placements with native confirmation and one Undo/Redo",async()=>{
  await collaboration.applySharedPlacements(connectionId,2);expect(state().markers[0]).toEqual({...marker(),name:"Shared",time:3});expect(state().tracks[0].clips[0]).toEqual({...audio(),startTime:4});expect(nativeBridge.addPlaybackClip).toHaveBeenCalledWith("track",audio().filePath,4,1,0,-3,.01,.02,"clip",undefined,undefined,0,0);expect(commandManager.getUndoStack()).toHaveLength(1);
  commandManager.undo();await commandManager.whenIdle();expect(state().markers[0]).toEqual(marker());expect(state().tracks[0].clips[0]).toEqual(audio());commandManager.redo();await commandManager.whenIdle();expect(state().tracks[0].clips[0].startTime).toBe(4);
 });
 it("rejects stale reviewed revisions, different projects and pending/offline states",async()=>{
  await expect(collaboration.applySharedPlacements(connectionId,1)).rejects.toThrow(/changed/);
  for(const patch of [{status:"offline"},{snapshot:{...snapshot(),base:{...base(),projectId:"other"}}},{pending:[{id:"queued",kind:"set",target:"clip",expectedVersion:1,changes:{start:7}}]}]){vi.mocked(jobs.productionLibrary).mockResolvedValue({success:true,...connection(),...patch});await expect(collaboration.applySharedPlacements(connectionId,2)).rejects.toThrow();}expect(nativeBridge.addPlaybackClip).not.toHaveBeenCalled();
 });
 it("refuses missing/changed local source or altered trim before publication",async()=>{
  vi.mocked(jobs.productionLibrary).mockImplementation(async(action,options)=>action==="collabInspect"?{success:true,files:(options.paths as string[]).map(filePath=>({filePath,available:true,sha256:"d".repeat(64),duration:1,error:""}))}:{success:true,...connection()});await expect(collaboration.applySharedPlacements(connectionId,2)).rejects.toThrow(/missing\/changed/);
  useDAWStore.setState({tracks:[{...state().tracks[0],clips:[{...audio(),offset:.1}]}]});await expect(collaboration.applySharedPlacements(connectionId,2)).rejects.toThrow(/trim/);expect(nativeBridge.addPlaybackClip).not.toHaveBeenCalled();
 });
 it("rolls back a failed native publication and keeps history/document unchanged",async()=>{
  vi.mocked(nativeBridge.addPlaybackClip).mockResolvedValueOnce(false).mockResolvedValueOnce(true);await expect(collaboration.applySharedPlacements(connectionId,2)).rejects.toThrow(/rejected/);expect(state().tracks[0].clips[0]).toEqual(audio());expect(state().markers[0]).toEqual(marker());expect(commandManager.canUndo()).toBe(false);expect(nativeBridge.addPlaybackClip).toHaveBeenCalledTimes(2);expect(state().projectRestoreError).toBeFalsy();
 });
 it("blocks editing after failed rollback instead of claiming local success",async()=>{
  vi.mocked(nativeBridge.addPlaybackClip).mockResolvedValue(false);await expect(collaboration.applySharedPlacements(connectionId,2)).rejects.toThrow();expect(state().projectRestoreError).toMatch(/rollback failed/);expect(commandManager.canUndo()).toBe(false);
 });
 it("preserves unrelated tracks, markers, routing and changes made before explicit application",async()=>{
  useDAWStore.setState({markers:[marker(),{...marker(),id:"other",time:9}],tracks:[{...state().tracks[0],pan:.4},createDefaultTrack("other","Other")]});await collaboration.applySharedPlacements(connectionId,2);expect(state().markers[1].time).toBe(9);expect(state().tracks[0].pan).toBe(.4);expect(state().tracks[1].name).toBe("Other");
 });
 it("guards stopped transport/locks and publishes no native changes when blocked",async()=>{
  useDAWStore.setState({transport:{...state().transport,isPlaying:true}});await expect(collaboration.applySharedPlacements(connectionId,2)).rejects.toThrow(/Stop transport/);expect(jobs.productionLibrary).not.toHaveBeenCalled();
 });
});
