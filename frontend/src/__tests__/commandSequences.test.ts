import {afterEach,beforeEach,describe,expect,it,vi} from "vitest";
import {CommandManager,commandManager,type Command} from "../store/commands";
import {createDefaultTrack,useDAWStore,type AudioClip,type ProjectTemplate} from "../store/useDAWStore";
import {customActionProblem,parseCustomActions} from "../utils/customActions";
import {executeAvailableRegisteredAction,getRegisteredAction,getRegisteredActionAvailability,invokeRegisteredAction} from "../store/actionRegistry";
import {appDialogs} from "../services/appDialogs";
import {advanceProjectEpoch} from "../utils/projectLifetime";

const cmd=(execute:Command["execute"],undo:Command["undo"]):Command=>({type:"EDIT",description:"Edit",timestamp:1,execute,undo});
function deferred(){let resolve!:(value:boolean)=>void;const promise=new Promise<boolean>(r=>resolve=r);return{promise,resolve};}

describe("compound history and async sequence ownership",()=>{
 it.each(["before", "after"])("preserves edits pushed %s asynchronous Undo settles",async order=>{
  const manager=new CommandManager(),done=deferred();
  const a=cmd(()=>{},()=>done.promise), b=cmd(()=>{},()=>{});
  manager.push(a);expect(manager.undo()).toBe(true);
  if(order==="before")manager.push(b);
  done.resolve(true);expect(await manager.whenIdle()).toBe(true);
  if(order==="after")manager.push(b);
  expect(manager.getUndoStack()).toEqual([b]);
  expect(manager.getRedoStack()).toEqual([]);
  expect(manager.undo()).toBe(true);expect(manager.canUndo()).toBe(false);
 });
 it("keeps the order and bounds of edits arriving while Redo is in flight",async()=>{
  const manager=new CommandManager(2),done=deferred();
  const a=cmd(()=>done.promise,()=>{}),b=cmd(()=>{},()=>{}),c=cmd(()=>{},()=>{});
  manager.push(c);manager.push(a);manager.undo();manager.redo();manager.push(b);
  done.resolve(true);expect(await manager.whenIdle()).toBe(true);
  expect(manager.getUndoStack()).toEqual([a,b]);expect(manager.getRedoStack()).toEqual([]);
 });
 it("keeps both commands on rejected Undo and drops queued pushes on retirement",async()=>{
  const manager=new CommandManager(),done=deferred();
  const a=cmd(()=>{},()=>done.promise),b=cmd(()=>{},()=>{});
  manager.push(a);manager.undo();manager.push(b);done.resolve(false);
  expect(await manager.whenIdle()).toBe(false);
  expect(manager.getUndoStack()).toEqual([a,b]);expect(manager.getRedoStack()).toEqual([]);
  manager.undo();manager.undo();manager.push(b);const retired=manager.whenIdle();manager.clear();
  expect(await retired).toBe(false);expect(manager.getUndoStack()).toEqual([]);
 });
 it("awaits owned steps, blocks external history and creates one undoable entry",async()=>{
  const manager=new CommandManager(),done=deferred();let value=0;
  const result=manager.runBatchAsync({type:"MACRO",description:"Sequence"},async()=>{
   await manager.withBatchStep(()=>manager.execute(cmd(async()=>{await done.promise;value=1;},()=>{value=0;})));
   manager.withBatchStep(()=>manager.execute(cmd(()=>{value=2;},()=>{value=1;})));
  });
  await Promise.resolve();expect(manager.isBusy()).toBe(true);expect(manager.execute(cmd(()=>{},()=>{}))).toBe(false);expect(manager.undo()).toBe(false);
  done.resolve(true);expect(await result).toBe(true);expect(manager.getUndoStack()).toHaveLength(1);expect(value).toBe(2);
  manager.undo();expect(value).toBe(0);manager.redo();await manager.whenIdle();expect(value).toBe(2);
 });
 it.each([false,true])("keeps external pushes separate while an owned async child resolves (rollback: %s)",async fail=>{
  const manager=new CommandManager(),done=deferred();
  const events:string[]=[];
  const sync=cmd(()=>{events.push("sync");},()=>{events.push("undo sync");});
  const asyncChild=cmd(async()=>{await done.promise;events.push("child");},()=>{events.push("undo child");});
  const late=cmd(()=>{events.push("late");},()=>{events.push("undo late");});
  const running=manager.runBatchAsync({type:"PAIR",description:"Pair"},async()=>{
   manager.withBatchStep(()=>manager.push(sync));
   await manager.withBatchStep(()=>manager.execute(asyncChild));
   if(fail)throw new Error("Cancel the pair");
  });
  await Promise.resolve();
  manager.push(late);done.resolve(true);
  expect(await running).toBe(!fail);
  expect(events).toEqual(fail?["child","undo child","undo sync"]:["child"]);
  expect(manager.getUndoStack().map(c=>c.type)).toEqual(fail?["EDIT"]:["PAIR","EDIT"]);
  manager.undo();expect(events[events.length-1]).toBe("undo late");
  if(!fail){
   manager.undo();expect(events.slice(-2)).toEqual(["undo child","undo sync"]);
   manager.redo();expect(await manager.whenIdle()).toBe(true);
   expect(events.slice(-2)).toEqual(["sync","child"]);
  }
  manager.redo();expect(events[events.length-1]).toBe("late");
 });
 it("rolls back completed initial steps on failure and retains earlier redo history",async()=>{
  const manager=new CommandManager();let value=0;manager.execute(cmd(()=>{},()=>{}));manager.undo();
  expect(await manager.runBatchAsync({type:"MACRO",description:"Fail"},async()=>{
   manager.withBatchStep(()=>manager.execute(cmd(()=>{value=1;},()=>{value=0;})));throw new Error("Unavailable second step");
  })).toBe(false);
  expect(value).toBe(0);expect(manager.canUndo()).toBe(false);expect(manager.canRedo()).toBe(true);expect(manager.getError()).toContain("second step");
 });
 it("compensates a partly replayed Undo and allows retry without applying a child twice",async()=>{
  const manager=new CommandManager();let value=2,reject=true;
  manager.runBatch({type:"PAIR",description:"Pair"},()=>{
   manager.push(cmd(()=>{value+=1;},()=>{if(reject)return false;value-=1;}));
   manager.push(cmd(()=>{value+=1;},async()=>{value-=1;}));
  });
  manager.undo();expect(await manager.whenIdle()).toBe(false);expect(value).toBe(2);expect(manager.canUndo()).toBe(true);
  reject=false;manager.undo();expect(await manager.whenIdle()).toBe(true);expect(value).toBe(0);manager.redo();await manager.whenIdle();expect(value).toBe(2);
 });
 it("retains completed steps when initial rollback itself fails",async()=>{
  const manager=new CommandManager();let value=0;
  expect(await manager.runBatchAsync({type:"MACRO",description:"Repairable"},async()=>{
   manager.withBatchStep(()=>manager.execute(cmd(()=>{value=1;},()=>false)));throw new Error("Later step failed");
  })).toBe(false);expect(value).toBe(1);expect(manager.getUndoStack()[0].description).toContain("Incomplete");expect(manager.getError()).toContain("Rollback failed");
 });
 it("does not replay remaining children or roll back into a retired document",async()=>{
  const manager=new CommandManager(),done=deferred(),later=vi.fn();let current=true;
  manager.runBatch({type:"PAIR",description:"Pair",isCurrent:()=>current},()=>{
   manager.push(cmd(()=>{},later));manager.push(cmd(()=>{},()=>done.promise));
  });manager.undo();current=false;done.resolve(true);expect(await manager.whenIdle()).toBe(false);expect(later).not.toHaveBeenCalled();
 });
});

describe("custom action persistence, execution and registry",()=>{
 const initial=useDAWStore.getState();
 beforeEach(()=>{
  commandManager.clear();vi.stubGlobal("localStorage",{setItem:vi.fn(),getItem:vi.fn()});
  const track=createDefaultTrack("t","Track","#fff","audio");track.clips=[{id:"clip",name:"Clip",filePath:"C:/clip.wav",startTime:1,duration:2,offset:0,sampleRate:48000,color:"#fff",volumeDB:0,fadeIn:0,fadeOut:0} as AudioClip];
  useDAWStore.setState({...initial,tracks:[track],customActions:[],selectedTrackId:"t",selectedTrackIds:["t"],selectedClipId:"clip",selectedClipIds:["clip"],globalLocked:false,isProjectLoading:false,isModified:false,transport:{...initial.transport,isPlaying:false,isRecording:false},
   syncClipsWithBackend:vi.fn().mockResolvedValue(undefined),syncMIDITrackToBackend:vi.fn().mockResolvedValue(undefined)});
 });
 afterEach(()=>{vi.restoreAllMocks();vi.unstubAllGlobals();commandManager.clear();useDAWStore.setState(initial);});
 it("round trips supported sequences and retains unsupported legacy steps for visible repair",()=>{
  expect(useDAWStore.getState().addCustomAction("Prepare",["edit.duplicateClips","edit.muteClips"])).toBe(true);
  const saved=JSON.parse(vi.mocked(localStorage.setItem).mock.calls[0][1]);expect(parseCustomActions(saved)).toEqual(useDAWStore.getState().customActions);
  const old=parseCustomActions([{id:"old",name:"Old",steps:["file.new"]}]);expect(old[0].steps).toEqual(["file.new"]);expect(customActionProblem(old[0])).toContain("Unsupported");
  expect(parseCustomActions([null,{id:"duplicate",name:"One",steps:[]},{id:"duplicate",name:"Two",steps:[]}])).toHaveLength(1);
 });
 it("exposes saved actions to shortcut/palette/toolbar registry and preserves ID and binding on edit",()=>{
  useDAWStore.getState().addCustomAction("Prepare",["edit.muteClips"],"Ctrl+Alt+9");const action=useDAWStore.getState().customActions[0];
  expect(getRegisteredAction(`custom.${action.id}`)).toMatchObject({name:"Prepare",shortcut:"Ctrl+Alt+9"});
  expect(useDAWStore.getState().updateCustomAction(action.id,"Renamed",["edit.duplicateClips"])).toBe(true);expect(getRegisteredAction(`custom.${action.id}`)?.name).toBe("Renamed");expect(useDAWStore.getState().customActions[0].shortcut).toBe("Ctrl+Alt+9");
 });
 it("executes actual arrangement steps with one Undo and stable Redo content",async()=>{
  useDAWStore.getState().addCustomAction("Duplicate and mute",["edit.duplicateClips","edit.muteClips"]);const id=useDAWStore.getState().customActions[0].id;
  expect(await useDAWStore.getState().executeCustomAction(id)).toBe(true);const after=structuredClone(useDAWStore.getState().tracks);
  expect(after[0].clips).toHaveLength(2);expect(after[0].clips.some(clip=>clip.muted)).toBe(true);expect(commandManager.getUndoStack().map(c=>c.type)).toEqual(["CUSTOM_ACTION"]);
  useDAWStore.getState().undo();await commandManager.whenIdle();expect(useDAWStore.getState().tracks[0].clips).toHaveLength(1);expect(useDAWStore.getState().isModified).toBe(false);
  useDAWStore.getState().redo();await commandManager.whenIdle();expect(useDAWStore.getState().tracks).toEqual(after);
 });
 it("rechecks each step and rolls back if a later step becomes unavailable",async()=>{
  useDAWStore.getState().addCustomAction("Invalid group",["edit.muteClips","edit.groupClips"]);
  expect(await useDAWStore.getState().executeCustomAction(useDAWStore.getState().customActions[0].id)).toBe(false);
  expect(useDAWStore.getState().tracks[0].clips[0].muted).not.toBe(true);expect(commandManager.getUndoStack()).toHaveLength(0);expect(commandManager.getError()).toContain("Step 2");
 });
 it("blocks unknown, recursive, oversized and running-transport sequences",async()=>{
  expect(useDAWStore.getState().addCustomAction("Bad",["custom.other"])).toBe(false);expect(useDAWStore.getState().addCustomAction("Too long",Array(33).fill("edit.muteClips"))).toBe(false);
  useDAWStore.getState().addCustomAction("Mute",["edit.muteClips"]);const id=useDAWStore.getState().customActions[0].id;
  useDAWStore.setState({transport:{...initial.transport,isPlaying:true}});expect(getRegisteredActionAvailability(`custom.${id}`).enabled).toBe(false);expect(await useDAWStore.getState().executeCustomAction(id)).toBe(false);expect(commandManager.canUndo()).toBe(false);
 });
 it("does not start delayed imports against another project",async()=>{
  useDAWStore.getState().addCustomAction("Mute",["edit.muteClips"]);const job=useDAWStore.getState().executeCustomAction(useDAWStore.getState().customActions[0].id);
  advanceProjectEpoch();expect(await job).toBe(false);expect(useDAWStore.getState().tracks[0].clips[0].muted).not.toBe(true);
 });
});

describe("parameterized registry commands",()=>{
 const initial=useDAWStore.getState();const template=(name:string):ProjectTemplate=>({name,tracks:[],tempo:120,timeSignature:{numerator:4,denominator:4},masterVolume:1,masterPan:0});
 beforeEach(()=>{commandManager.clear();useDAWStore.setState({...initial,isProjectLoading:false,historyBusy:false});});
 afterEach(()=>{vi.restoreAllMocks();commandManager.clear();useDAWStore.setState(initial);});
 it("passes exact recent paths and refuses removed paths or mismatched argument kinds",async()=>{
  const open=vi.fn().mockResolvedValue(true);useDAWStore.setState({recentProjects:["C:/one.osproj"],requestOpenProject:open});
  expect(await invokeRegisteredAction("file.open",undefined,{kind:"recentProject",path:"C:/one.osproj"})).toBe(true);expect(open).toHaveBeenCalledWith("C:/one.osproj");
  useDAWStore.setState({recentProjects:[]});expect(executeAvailableRegisteredAction("file.open",undefined,{kind:"recentProject",path:"C:/one.osproj"})).toBe("claimed_noop");expect(open).toHaveBeenCalledOnce();
  expect(getRegisteredActionAvailability("file.open",undefined,{kind:"toolbar",id:"x"}).enabled).toBe(false);
 });
 it("follows the selected template after index changes and refuses replacement with the same name",async()=>{
  const first=template("Same"),second=template("Same"),load=vi.fn().mockResolvedValue(true);useDAWStore.setState({projectTemplates:[first,second],requestLoadTemplate:load});
  useDAWStore.setState({projectTemplates:[second]});await invokeRegisteredAction("file.newFromTemplate",undefined,{kind:"template",template:second});expect(load).toHaveBeenCalledWith(0);
  expect(getRegisteredActionAvailability("file.newFromTemplate",undefined,{kind:"template",template:first}).enabled).toBe(false);
 });
 it("does not delete a stale template after confirmation or while another operation is busy",async()=>{
  const selected=template("Original"),done=deferred(),remove=vi.fn();useDAWStore.setState({projectTemplates:[selected],deleteTemplate:remove});vi.spyOn(appDialogs,"confirm").mockReturnValue(done.promise);
  const job=invokeRegisteredAction("file.deleteTemplate",undefined,{kind:"template",template:selected});useDAWStore.setState({projectTemplates:[template("Replacement")]});done.resolve(true);
  await expect(job).rejects.toThrow("changed");expect(remove).not.toHaveBeenCalled();
 });
 it("checks pending operations and stable toolbar IDs at invocation",()=>{
  const toggle=vi.fn();useDAWStore.setState({customToolbars:[{id:"bar",name:"Bar",visible:true,buttons:[]}],toggleToolbarVisibility:toggle});
  executeAvailableRegisteredAction("view.customToolbar",undefined,{kind:"toolbar",id:"bar"});expect(toggle).toHaveBeenCalledWith("bar");
  useDAWStore.setState({historyBusy:true});expect(executeAvailableRegisteredAction("view.customToolbar",undefined,{kind:"toolbar",id:"bar"})).toBe("claimed_noop");expect(toggle).toHaveBeenCalledOnce();
 });
 it("preserves template identity through the unsaved-changes dialog",async()=>{
  const first=template("First"),selected=template("Selected"),load=vi.fn().mockResolvedValue(true);
  useDAWStore.setState({projectTemplates:[first,selected],isModified:true,loadTemplate:load});
  await useDAWStore.getState().requestLoadTemplate(1);useDAWStore.setState({projectTemplates:[selected,first]});
  await useDAWStore.getState().resolveUnsavedChanges("discard");expect(load).toHaveBeenCalledWith(0);
 });
 it("cancels a removed template instead of loading its replacement after unsaved-changes confirmation",async()=>{
  const selected=template("Same"),load=vi.fn().mockResolvedValue(true);
  useDAWStore.setState({projectTemplates:[selected],isModified:true,loadTemplate:load});
  await useDAWStore.getState().requestLoadTemplate(0);useDAWStore.setState({projectTemplates:[template("Same")]});
  await useDAWStore.getState().resolveUnsavedChanges("discard");expect(load).not.toHaveBeenCalled();
 });
});
