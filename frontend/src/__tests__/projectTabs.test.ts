import { afterEach,beforeEach,describe,expect,it,vi } from "vitest";
import { createDefaultTrack,useDAWStore } from "../store/useDAWStore";
import { nativeBridge } from "../services/NativeBridge";
import { appDialogs } from "../services/appDialogs";
import { updatePictureDraft, type PictureDraft } from "../services/pictureDialogue";
import { activateCommandManager,CommandManager,commandManager } from "../store/commands/CommandManager";
import { activateProjectLifetime,advanceProjectEpoch,captureProjectLifetime,getProjectEpoch,retireProjectActivation } from "../utils/projectLifetime";
import { drainProjectBridgeMutations,guardProjectBackend,RetiredProjectReply } from "../utils/projectBridgeLifetime";
import { parseProjectTabSession } from "../utils/projectTabs";
import { beginRenderBatch } from "../utils/renderBatch";
import { activateProjectFXInstances,remapProjectFXInstances,retainProjectFXInstances,restoredProjectFXInstance,recordProjectFXHistory,projectFXHistoryInstances } from "../utils/projectFXInstances";

const initial=useDAWStore.getState(), s=()=>useDAWStore.getState();
const track=(name="First",path="C:/first.wav")=>({...createDefaultTrack("shared",name,"#abc","audio"),clips:[{id:"clip",name,filePath:path,startTime:0,duration:1,offset:0,color:"#abc",volumeDB:0,sampleRate:48000,fadeIn:0,fadeOut:0}]});
const document=(name="Second",path="C:/second.wav")=>({projectName:name,projectPersistentId:crypto.randomUUID(),tracks:[track(name,path)],tempo:93});
const deferred=<T,>()=>{let resolve!:(value:T)=>void;const promise=new Promise<T>(done=>{resolve=done;});return{promise,resolve};};
let firstId="",savedSession="";

describe("retained project tabs",()=>{
  beforeEach(()=>{
    advanceProjectEpoch();activateCommandManager(new CommandManager());firstId=crypto.randomUUID();savedSession="";
    useDAWStore.setState({...initial,activeTabId:firstId,projectTabs:[{id:firstId,name:"First",isActive:true}],projectName:"First",projectPath:"C:/first.osproj",tracks:[track()],isModified:true,projectTabBusy:false,projectTabError:"",projectRestoreError:"",globalLocked:false});
    vi.spyOn(nativeBridge,"getNAMLibrary").mockResolvedValue({installed:[]} as never);
    vi.spyOn(nativeBridge,"getTrackInputFX").mockResolvedValue([]);vi.spyOn(nativeBridge,"getTrackFX").mockResolvedValue([]);
    vi.spyOn(nativeBridge,"getMasterFX").mockResolvedValue([]);vi.spyOn(nativeBridge,"getMonitoringFX").mockResolvedValue([]);
    vi.spyOn(nativeBridge,"getFXStageState").mockResolvedValue([]);vi.spyOn(nativeBridge,"setFXStageState").mockResolvedValue(true);
    vi.spyOn(nativeBridge,"getMIDILearnMappings").mockResolvedValue([]);vi.spyOn(nativeBridge,"setMIDILearnMappings").mockResolvedValue(true);
    vi.spyOn(nativeBridge,"closeAllPluginWindows").mockResolvedValue(true);vi.spyOn(nativeBridge,"panicMIDI").mockResolvedValue(true);
    vi.spyOn(nativeBridge,"stopAllSlots").mockResolvedValue(true);vi.spyOn(nativeBridge,"resetClipLauncher").mockResolvedValue(true);
    vi.spyOn(nativeBridge,"setProjectDocumentContext").mockResolvedValue(true);
    vi.spyOn(nativeBridge,"setTransportPosition").mockResolvedValue(true);
    vi.spyOn(nativeBridge,"setTimeSignature").mockResolvedValue(true);vi.spyOn(nativeBridge,"setTrackType").mockResolvedValue(true);
    vi.spyOn(nativeBridge,"addTrack").mockImplementation(async id=>id||crypto.randomUUID());vi.spyOn(nativeBridge,"removeTrack").mockResolvedValue(true);
    vi.spyOn(nativeBridge,"fileExists").mockResolvedValue(true);vi.spyOn(nativeBridge,"saveProjectToFile").mockResolvedValue(true);
    vi.spyOn(nativeBridge,"dismissProjectRecovery").mockResolvedValue(true);
    vi.spyOn(nativeBridge,"saveProjectTabSession").mockImplementation(async json=>{savedSession=json;return true;});
    vi.spyOn(nativeBridge,"readProjectTabSession").mockImplementation(async()=>savedSession);
    vi.spyOn(nativeBridge,"loadProjectFromFile").mockResolvedValue(JSON.stringify(document()));
    vi.spyOn(nativeBridge,"quitApplication").mockResolvedValue(undefined);
  });
  afterEach(()=>{vi.restoreAllMocks();activateCommandManager(new CommandManager());advanceProjectEpoch();useDAWStore.setState(initial);});

  it("retains reviewed picture drafts only in their open tab and confirms before abandoning them", async () => {
    const draft: PictureDraft = {
      epoch: getProjectEpoch(), clipId: "clip", clipName: "Station", identity: "source", language: "de",
      start: 3, end: 6, sourceBytes: 90, sourceModified: 100, channelMode: "mix", selectedLineId: "review",
      lines: [{ id: "review", channel: "mix", start: 3.5, end: 5, speaker: "Mira", text: "Corrected review" }],
    };
    useDAWStore.setState({ pictureDialogueDraft: draft, isModified: false });
    const confirm = vi.spyOn(appDialogs, "confirm").mockResolvedValue(false);
    expect(await s().requestCloseProject()).toBe(false);
    expect(s().pictureDialogueDraft).toBe(draft);
    expect(await s().addProjectTab("Second")).toBe(true);
    expect(s().pictureDialogueDraft).toBeNull();
    expect(savedSession).not.toContain("Corrected review");
    expect(await s().requestQuit()).toBe(false);
    expect(confirm).toHaveBeenLastCalledWith(expect.stringContaining("First (Station)"));
    expect(nativeBridge.quitApplication).not.toHaveBeenCalled();
    confirm.mockClear();
    expect(await s().requestQuit(true)).toBe(false);
    expect(confirm).not.toHaveBeenCalled();
    expect(await s().switchProjectTab(firstId)).toBe(true);
    const restored = s().pictureDialogueDraft!;
    expect(restored).toEqual(draft);
    updatePictureDraft(draft, null);
    expect(s().pictureDialogueDraft).toBe(restored);
    expect(await s().closeProjectTab(firstId)).toBe(false);
    expect(s().pictureDialogueDraft).toBe(restored);
    confirm.mockResolvedValue(true);
    expect(await s().closeProjectTab(firstId)).toBe(true);
    expect(s().pictureDialogueDraft).toBeNull();
    expect(s().projectTabs.map(tab => tab.id)).not.toContain(firstId);
  });

  it("restores the active document/history around a captured queue graph",async()=>{
    s().setClipVolume("clip",-5);const history=commandManager.getUndoStack().length;
    await s().runRenderQueueTransaction(JSON.stringify(document()),async()=>{expect(s().projectName).toBe("Second");expect(s().projectTabBusy).toBe(true);});
    expect(s().projectName).toBe("First");expect(s().tracks[0].clips[0].volumeDB).toBe(-5);expect(commandManager.getUndoStack()).toHaveLength(history);
    await commandManager.undo();expect(s().tracks[0].clips[0].volumeDB).toBe(0);
  });
  it("restores the user's document when captured rendering rejects",async()=>{
    await expect(s().runRenderQueueTransaction(JSON.stringify(document()),async()=>{throw new Error("disk failed");})).rejects.toThrow("disk failed");
    expect(s().projectName).toBe("First");expect(s().projectTabBusy).toBe(false);expect(s().projectRestoreError).toBe("");
  });
  it("retains independent clips, lifetime, view, paths and executable history with reused native IDs",async()=>{
    const lifetime=getProjectEpoch();useDAWStore.setState({selectedClipId:"clip",selectedClipIds:["clip"],scrollX:217,scrollY:30,pixelsPerSecond:120,transport:{...s().transport,currentTime:.4,loopEnabled:true,loopStart:.1,loopEnd:.8}});
    s().setClipVolume("clip",-5);expect(await s().addProjectTab("Second")).toBe(true);const second=s().activeTabId;
    expect(s().tracks).toEqual([]);expect(s().projectPath).toBeNull();expect(s().canUndo).toBe(false);expect(s().selectedClipId).toBeNull();
    useDAWStore.setState({tracks:[track("Second","C:/second.wav")],projectPath:"C:/second.osproj",projectName:"Second"});s().setClipVolume("clip",-9);
    expect(await s().switchProjectTab(firstId)).toBe(true);expect(getProjectEpoch()).toBe(lifetime);expect(s().projectPath).toBe("C:/first.osproj");expect(s().tracks[0].clips[0].volumeDB).toBe(-5);
    expect(s().selectedClipId).toBe("clip");expect(s().scrollX).toBe(217);expect(s().pixelsPerSecond).toBe(120);expect(s().transport.loopStart).toBe(.1);expect(s().transport.currentTime).toBe(.4);
    commandManager.undo();await commandManager.whenIdle();expect(s().tracks[0].clips[0].volumeDB).toBe(0);commandManager.redo();await commandManager.whenIdle();expect(s().tracks[0].clips[0].volumeDB).toBe(-5);
    expect(await s().switchProjectTab(second)).toBe(true);expect(s().tracks[0].clips[0].filePath).toBe("C:/second.wav");expect(s().tracks[0].clips[0].volumeDB).toBe(-9);expect(s().projectPath).toBe("C:/second.osproj");
    commandManager.undo();await commandManager.whenIdle();expect(s().tracks[0].clips[0].volumeDB).toBe(0);
  });
  it("restores target tempo and routes through the ordinary graph restore",async()=>{
    expect(await s().openProjectTab("C:/second.osproj")).toBe(true);expect(s().transport.tempo).toBe(93);expect(s().tracks[0].id).toBe("shared");
    expect(await s().switchProjectTab(firstId)).toBe(true);expect(s().transport.tempo).toBe(initial.transport.tempo);expect(s().tracks[0].clips[0].filePath).toBe("C:/first.wav");
    expect(nativeBridge.closeAllPluginWindows).toHaveBeenCalled();expect(nativeBridge.setProjectDocumentContext).toHaveBeenCalledWith(expect.any(String),true);
  });
  it("scopes clipboards to tabs and preserves the application render queue",async()=>{
    useDAWStore.setState({clipboard:{clip:track().clips[0],clips:[],isCut:false},renderQueue:[{id:"retained",durable:true,options:{...s().renderDialogOptions},status:"pending"}]});
    expect(s().renderQueue).toHaveLength(1);await s().addProjectTab("Second");expect(s().clipboard.clip).toBeNull();expect(s().renderQueue).toHaveLength(1);
    await s().switchProjectTab(firstId);expect(s().clipboard.clip).toMatchObject({filePath:"C:/first.wav"});expect(s().renderQueue).toHaveLength(1);expect(s().renderQueue[0].id).toBe("retained");
  });
  it("retains the active graph and data if recovery preparation fails",async()=>{
    vi.mocked(nativeBridge.saveProjectToFile).mockResolvedValue(false);expect(await s().addProjectTab()).toBe(false);
    expect(nativeBridge.removeTrack).not.toHaveBeenCalled();expect(s().activeTabId).toBe(firstId);expect(s().tracks[0].clips[0].filePath).toBe("C:/first.wav");expect(s().projectTabBusy).toBe(false);expect(s().projectRestoreError).toBe("");
  });
  it("rolls back a destination with missing media",async()=>{
    vi.mocked(nativeBridge.fileExists).mockImplementation(async path=>path!=="C:/second.wav");expect(await s().openProjectTab("C:/second.osproj")).toBe(false);
    expect(s().activeTabId).toBe(firstId);expect(s().projectName).toBe("First");expect(s().tracks[0].clips[0].filePath).toBe("C:/first.wav");expect(s().projectRestoreError).toBe("");expect(s().projectTabError).toContain("previous tab was restored");expect(s().isModified).toBe(true);
  });
  it("rolls back a missing plugin instead of silently publishing another sound",async()=>{
    vi.mocked(nativeBridge.loadProjectFromFile).mockResolvedValue(JSON.stringify({...document(),tracks:[{...track("Second"),trackFXPaths:["OpenStudio Compressor"],trackFXTypes:["builtin"],trackFXStates:["state"]}]}));
    vi.spyOn(nativeBridge,"addTrackBuiltInFX").mockResolvedValue(false);
    expect(await s().openProjectTab("C:/second.osproj")).toBe(false);expect(s().activeTabId).toBe(firstId);expect(s().projectName).toBe("First");expect(s().projectRestoreError).toBe("");
  });
  it("blocks saving after both destination publication and rollback fail",async()=>{
    vi.mocked(nativeBridge.addTrack).mockRejectedValue(new Error("native unavailable"));expect(await s().openProjectTab("C:/second.osproj")).toBe(false);
    expect(s().projectRestoreError).toContain("Previous-tab restoration also failed");expect(await s().saveProject()).toBe(false);expect(nativeBridge.setProjectDocumentContext).not.toHaveBeenCalledWith(expect.any(String),false);
  });
  it("selects an inactive dirty tab before prompting, and Cancel preserves it",async()=>{
    expect(await s().addProjectTab("Second")).toBe(true);expect(await s().closeProjectTab(firstId)).toBe(true);expect(s().activeTabId).toBe(firstId);expect(s().showUnsavedChangesDialog).toBe(true);expect(s().pendingProjectAction).toEqual({type:"closeTab",tabId:firstId});
    await s().resolveUnsavedChanges("cancel");expect(s().projectTabs).toHaveLength(2);expect(s().isModified).toBe(true);expect(s().showUnsavedChangesDialog).toBe(false);
  });
  it("discards only the approved dirty tab and retains the neighbor's history",async()=>{
    await s().addProjectTab("Second");const second=s().activeTabId;await s().closeProjectTab(firstId);await s().resolveUnsavedChanges("discard");
    expect(s().projectTabs.map(tab=>tab.id)).toEqual([second]);expect(s().activeTabId).toBe(second);expect(s().projectName).toBe("Second");expect(parseProjectTabSession(savedSession).documents.some(tab=>tab.id===firstId)).toBe(false);
  });
  it("does not close a dirty tab when Save fails",async()=>{
    await s().closeProjectTab(firstId);vi.mocked(nativeBridge.saveProjectToFile).mockResolvedValue(false);await s().resolveUnsavedChanges("save");expect(s().projectTabs).toHaveLength(1);expect(s().showUnsavedChangesDialog).toBe(true);expect(s().isModified).toBe(true);
  });
  it("can save and close a retained dirty tab whose media disappeared without replacing the active project",async()=>{
    await s().openProjectTab("C:/second.osproj");const second=s().activeTabId;s().setClipVolume("clip",-7);await s().switchProjectTab(firstId);
    vi.mocked(nativeBridge.fileExists).mockImplementation(async path=>path!=="C:/second.wav");
    expect(await s().closeProjectTab(second)).toBe(true);expect(s().activeTabId).toBe(firstId);expect(s().pendingProjectAction).toEqual({type:"closeRetainedTab",tabId:second});
    await s().resolveUnsavedChanges("save");expect(s().activeTabId).toBe(firstId);expect(s().projectName).toBe("First");expect(s().projectTabs).toHaveLength(1);
    const saved=vi.mocked(nativeBridge.saveProjectToFile).mock.calls.find(([path,,recovery])=>path==="C:/second.osproj"&&!recovery);expect(JSON.parse(saved![1]).tracks[0].clips[0].volumeDB).toBe(-7);
  });
  it("checks inactive dirty tabs on Quit and excludes explicitly discarded state",async()=>{
    await s().addProjectTab("Second");const second=s().activeTabId;expect(await s().requestQuit()).toBe(true);expect(s().activeTabId).toBe(firstId);expect(s().showUnsavedChangesDialog).toBe(true);expect(nativeBridge.quitApplication).not.toHaveBeenCalled();
    await s().resolveUnsavedChanges("discard");expect(nativeBridge.quitApplication).toHaveBeenCalledOnce();expect(parseProjectTabSession(savedSession).documents.map(tab=>tab.id)).toEqual([second]);
  });
  it("asks again about discarded tabs after Quit fails between two prompts", async () => {
    await s().addProjectTab("Second");
    const second = s().activeTabId;
    useDAWStore.setState({ tracks: [track("Second", "C:/second.wav")], projectPath: "C:/second.osproj", isModified: true });
    await s().switchProjectTab(firstId);
    expect(await s().requestQuit()).toBe(true);
    vi.mocked(nativeBridge.saveProjectToFile).mockResolvedValueOnce(false);
    await s().resolveUnsavedChanges("discard");
    expect(nativeBridge.quitApplication).not.toHaveBeenCalled();
    expect(s().activeTabId).toBe(firstId);
    expect(s().showUnsavedChangesDialog).toBe(false);
    s().setClipVolume("clip", -8);
    expect(await s().requestQuit()).toBe(true);
    expect(s().activeTabId).toBe(firstId);
    expect(s().showUnsavedChangesDialog).toBe(true);
    await s().resolveUnsavedChanges("save");
    expect(s().activeTabId).toBe(second);
    await s().resolveUnsavedChanges("discard");
    expect(nativeBridge.quitApplication).toHaveBeenCalledOnce();
    const recalled = parseProjectTabSession(savedSession);
    expect(recalled.documents.map(tab => tab.id)).toEqual([firstId]);
    expect(recalled.documents[0].data.tracks).toMatchObject([{ clips: [{ volumeDB: -8 }] }]);
  });
  it.each(["tab", "project", "quit"])("keeps late edits if Save succeeds during %s close", async kind => {
    if (kind === "tab") {
      await s().addProjectTab("Second");
      await s().switchProjectTab(firstId);
    }
    if (kind === "quit") await s().requestQuit();
    else await s().requestCloseProject();
    expect(s().showUnsavedChangesDialog).toBe(true);
    vi.mocked(nativeBridge.saveProjectToFile).mockImplementationOnce(async () => {
      s().setClipVolume("clip", -5);
      return true;
    });
    await s().resolveUnsavedChanges("save");
    expect(s().showUnsavedChangesDialog).toBe(true);
    expect(s().activeTabId).toBe(firstId);
    expect(s().isModified).toBe(true);
    expect(s().tracks[0].clips[0].volumeDB).toBe(-5);
    expect(nativeBridge.quitApplication).not.toHaveBeenCalled();
  });
  it.each(["tab", "project"])("cancels pending %s close while a save finishes", async kind => {
    if (kind === "tab") {
      await s().addProjectTab("Second");
      await s().switchProjectTab(firstId);
    }
    await s().requestCloseProject();
    vi.mocked(nativeBridge.saveProjectToFile).mockImplementationOnce(async () => {
      await s().resolveUnsavedChanges("cancel");
      return true;
    });
    await s().resolveUnsavedChanges("save");
    expect(s().showUnsavedChangesDialog).toBe(false);
    expect(s().activeTabId).toBe(firstId);
    expect(s().tracks).toHaveLength(1);
    expect(s().isModified).toBe(false);
  });
  it("checkpoints the latest saved state on Quit after returning to one retained tab",async()=>{
    await s().saveProjectTabSession();s().setClipVolume("clip",-8);expect(await s().saveProject()).toBe(true);expect(await s().requestQuit()).toBe(true);
    expect(nativeBridge.quitApplication).toHaveBeenCalledOnce();const recalled=parseProjectTabSession(savedSession);expect(recalled.documents[0].data.tracks).toMatchObject([{clips:[{volumeDB:-8}]}]);
  });
  it("marks recalled clean checkpoints dirty so they cannot masquerade as current disk saves",async()=>{
    useDAWStore.setState({isModified:false});await s().saveProjectTabSession();const saved=savedSession;await s().newProject();savedSession=saved;
    expect(await s().restoreProjectTabSession()).toBe(true);expect(s().isModified).toBe(true);
  });
  it("does not overwrite another tab's project path via Save As",async()=>{
    await s().addProjectTab("Second");useDAWStore.setState({projectPath:"C:/second.osproj"});await s().switchProjectTab(firstId);
    vi.spyOn(nativeBridge,"showSaveDialog").mockResolvedValue("C:\\SECOND.osproj");vi.mocked(nativeBridge.saveProjectToFile).mockClear();expect(await s().saveProject(true)).toBe(false);expect(nativeBridge.saveProjectToFile).not.toHaveBeenCalled();
  });
  it("focuses an already open path and preserves the existing dirty document",async()=>{
    await s().openProjectTab("C:/second.osproj");const second=s().activeTabId;s().setClipVolume("clip",-3);await s().switchProjectTab(firstId);
    expect(await s().openProjectTab("C:\\SECOND.osproj")).toBe(true);expect(s().activeTabId).toBe(second);expect(s().projectTabs).toHaveLength(2);expect(s().tracks[0].clips[0].volumeDB).toBe(-3);
  });
  it.each(["dialog", "recent", "load"])("focuses an inactive dirty tab from ordinary Open via %s", async source => {
    s().setClipVolume("clip", -3);
    await s().addProjectTab("Second");
    useDAWStore.setState({ isModified: true });
    const path = "C:\\FIRST.osproj";
    vi.spyOn(nativeBridge, "showOpenDialog").mockResolvedValue(path);
    const opened = source === "load" ? await s().loadProject(path)
      : await s().requestOpenProject(source === "dialog" ? undefined : path);
    expect(opened).toBe(true);
    expect(nativeBridge.loadProjectFromFile).not.toHaveBeenCalled();
    expect(s().activeTabId).toBe(firstId);
    expect(s().showUnsavedChangesDialog).toBe(false);
    expect(s().isModified).toBe(true);
    expect(s().tracks[0].clips[0].volumeDB).toBe(-3);
    expect(await s().saveProject()).toBe(true);
  });
  it("rejects Safe Mode when an inactive tab already owns the project file", async () => {
    await s().addProjectTab("Second");
    const second = s().activeTabId;
    expect(await s().requestOpenProject("C:\\FIRST.osproj", { bypassFX: true })).toBe(false);
    expect(nativeBridge.loadProjectFromFile).not.toHaveBeenCalled();
    expect(s().activeTabId).toBe(second);
    expect(s().projectTabs).toHaveLength(2);
  });
  it.each(["playing","recording","preparing","warp","capture"])("rejects switching during %s",async mode=>{
    if(mode==="playing"||mode==="recording")useDAWStore.setState({transport:{...s().transport,isPlaying:mode==="playing",isRecording:mode==="recording"}});
    if(mode==="preparing")useDAWStore.setState({isPreparingToRecord:true});if(mode==="warp")useDAWStore.setState({audioWarpJob:{id:"work",mode:"render"}});if(mode==="capture")useDAWStore.setState({launcherRuntime:{...s().launcherRuntime,captureId:"take"}});
    expect(await s().addProjectTab()).toBe(false);expect(nativeBridge.removeTrack).not.toHaveBeenCalled();expect(s().activeTabId).toBe(firstId);
  });
  it("blocks a render batch including gaps between native jobs",async()=>{
    const batch=beginRenderBatch();try{expect(await s().addProjectTab()).toBe(false);}finally{batch.release();}expect(s().activeTabId).toBe(firstId);
  });
  it("rejects a ninth retained document before native preparation",async()=>{
    useDAWStore.setState({projectTabs:Array.from({length:8},(_,i)=>({id:i?`other${i}`:firstId,name:"Project",isActive:i===0}))});expect(await s().addProjectTab()).toBe(false);expect(nativeBridge.closeAllPluginWindows).not.toHaveBeenCalled();
  });
  it("reports a checkpoint write failure while retaining successfully switched documents",async()=>{
    vi.mocked(nativeBridge.saveProjectTabSession).mockResolvedValue(false);expect(await s().addProjectTab("Second")).toBe(true);expect(s().projectTabs).toHaveLength(2);expect(s().projectTabError).toContain("checkpoint failed");expect(s().projectRestoreError).toBe("");
  });
  it("restores session snapshots with archived history after a fresh workspace",async()=>{
    s().setClipVolume("clip",-4);useDAWStore.setState({selectedClipId:"clip",selectedClipIds:["clip"],scrollX:123});await s().addProjectTab("Second");await s().saveProjectTabSession();const saved=savedSession;
    await s().newProject();useDAWStore.setState({projectTabs:[{id:crypto.randomUUID(),name:"Empty",isActive:true}]});useDAWStore.setState({activeTabId:s().projectTabs[0].id});savedSession=saved;
    expect(await s().restoreProjectTabSession()).toBe(true);expect(s().projectTabs).toHaveLength(2);expect(s().canUndo).toBe(false);
    expect(await s().switchProjectTab(firstId)).toBe(true);expect(s().tracks[0].clips[0].volumeDB).toBe(-4);expect(s().canUndo).toBe(false);expect(commandManager.getArchivedHistory().undoStack.length).toBeGreaterThan(0);expect(s().isModified).toBe(true);expect(s().selectedClipId).toBe("clip");expect(s().scrollX).toBe(123);
  });
  it("refuses session recall over nonempty or unsaved documents",async()=>{
    expect(await s().restoreProjectTabSession()).toBe(false);expect(nativeBridge.readProjectTabSession).not.toHaveBeenCalled();expect(s().projectName).toBe("First");
  });
});

describe("activation reply and session boundaries",()=>{
  it("rebinds only the exact restored FX slot and bounds aliases across repeated switches",()=>{
    const slot=(id:string)=>({id,trackId:"track",chain:"track",index:0,path:"effect",type:"builtin"});let previous=[slot("original")],aliases=retainProjectFXInstances(new Map(),previous);
    const history=new Set(["original"]);
    for(let i=0;i<1000;++i){const next=[slot(`restored${i}`)];aliases=retainProjectFXInstances(aliases,previous,history);aliases=remapProjectFXInstances(aliases,previous,next);previous=next;expect(aliases.size).toBeLessThanOrEqual(3);}
    activateProjectFXInstances(aliases,previous);expect(restoredProjectFXInstance("original")).toBe("restored999");
    expect(()=>remapProjectFXInstances(aliases,previous,[{...slot("replacement"),path:"different"}])).toThrow("changed identity");
    advanceProjectEpoch();expect(restoredProjectFXInstance("original")).toBe("original");
  });
  it("does not revive an FX instance removed before suspending its document",()=>{
    const slots=[{id:"replacement",trackId:"track",chain:"track",index:0,path:"same plugin",type:"builtin"}];
    const retained=retainProjectFXInstances(new Map([["old","removed"]]),slots,new Set(["old"]));
    expect(retained.has("old")).toBe(false);
  });
  it("captures newly inserted FX identities for history once without accumulating each activation",()=>{
    const slot=(id:string,index:number)=>({id,trackId:"t",chain:"track",index,path:"effect",type:"builtin"});
    activateProjectFXInstances(new Map(),[slot("first",0)]);const command={};recordProjectFXHistory(command);
    expect(projectFXHistoryInstances([command],[slot("first",0),slot("new",1)]).has("new")).toBe(true);
    expect(projectFXHistoryInstances([command],[slot("fresh-first",0),slot("fresh-new",1)])).toEqual(new Set(["first","new"]));
  });
  it("retires late native values even when returning to the same document lifetime",async()=>{
    const lifetime=captureProjectLifetime(), value=deferred<number>(), backend=guardProjectBackend({getValue:()=>value.promise});
    const reply=backend.getValue();const rejected=expect(reply).rejects.toBeInstanceOf(RetiredProjectReply);retireProjectActivation();activateProjectLifetime(lifetime);value.resolve(42);await rejected;expect(getProjectEpoch()).toBe(lifetime.epoch);
  });
  it("drains chained native mutations before graph retirement",async()=>{
    const first=deferred<boolean>(), second=deferred<boolean>(), backend=guardProjectBackend({setFirst:()=>first.promise,setSecond:()=>second.promise});
    const chain=backend.setFirst().then(()=>backend.setSecond());let complete=false;const drain=drainProjectBridgeMutations().then(()=>{complete=true;});first.resolve(true);await Promise.resolve();await Promise.resolve();expect(complete).toBe(false);second.resolve(true);await chain;await drain;expect(complete).toBe(true);
  });
  it("retains facade subscriptions while activating independent managers",()=>{
    const a=new CommandManager(),b=new CommandManager(),notify=vi.fn(),off=commandManager.subscribe(notify);activateCommandManager(a);commandManager.push({type:"A",description:"A",timestamp:1,execute:()=>{},undo:()=>{}});activateCommandManager(b);expect(commandManager.canUndo()).toBe(false);activateCommandManager(a);expect(commandManager.canUndo()).toBe(true);expect(notify).toHaveBeenCalled();off();activateCommandManager(new CommandManager());
  });
  it("rejects malformed ownership and strips global fields from recalled views",()=>{
    const tab={id:"a",name:"A",projectPath:null,isModified:true,data:{tracks:[]},view:{scrollX:2,globalLocked:true,projectPath:"evil"}};
    const parsed=parseProjectTabSession(JSON.stringify({version:1,activeTabId:"a",documents:[tab]}));expect(parsed.documents[0].view).toEqual({scrollX:2});expect(()=>parseProjectTabSession(JSON.stringify({version:1,activeTabId:"a",documents:[tab,tab]}))).toThrow("duplicate");
    expect(()=>parseProjectTabSession(JSON.stringify({version:1,activeTabId:"other",documents:[tab]}))).toThrow("active");
  });
});
