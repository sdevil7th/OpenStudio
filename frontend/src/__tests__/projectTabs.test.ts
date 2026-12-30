import { afterEach,beforeEach,describe,expect,it,vi } from "vitest";
import { createDefaultTrack,useDAWStore } from "../store/useDAWStore";
import { nativeBridge } from "../services/NativeBridge";
import { ClipLauncherSyncController } from "../services/clipLauncherSync";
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

  const pictureDraft = (text: string): PictureDraft => ({
    epoch: getProjectEpoch(), clipId: "clip", clipName: "Station", identity: "source", language: "de",
    start: 3, end: 6, sourceBytes: 90, sourceModified: 100, channelMode: "mix", selectedLineId: "review",
    lines: [{ id: "review", channel: "mix", start: 3.5, end: 5, speaker: "Mira", text }],
  });
  it("keeps named version history, save ownership and edited picture drafts in their tab", async () => {
    const draft = pictureDraft("Edited dialogue");
    useDAWStore.setState({ projectPersistentId: crypto.randomUUID(), pictureDialogueDraft: draft, projectNotes: "Original", isModified: false });
    const older = { ...JSON.parse(await s().captureProjectSnapshot()), projectNotes: "Earlier" };
    expect(await s().restoreProjectVersion(JSON.stringify(older))).toBe(true);
    const restored = s().pictureDialogueDraft!;
    expect(restored).toEqual({ ...draft, epoch: getProjectEpoch() });
    expect(restored.epoch).not.toBe(draft.epoch);
    updatePictureDraft(draft, null);
    expect(s().pictureDialogueDraft).toBe(restored);
    vi.spyOn(nativeBridge, "showSaveDialog").mockResolvedValue("C:/copy.osproj");
    expect(await s().saveProject(true)).toBe(true);
    expect(await s().openProjectTab("C:/first.osproj")).toBe(true);
    const secondId = s().activeTabId;
    expect(secondId).not.toBe(firstId);
    expect(s().pictureDialogueDraft).toBeNull();
    expect(savedSession).not.toContain("Edited dialogue");
    expect(await s().switchProjectTab(firstId)).toBe(true);
    const latest = s().pictureDialogueDraft!;
    const lines = [{ ...latest.lines[0], text: "Revised after switching tabs" }];
    updatePictureDraft(latest, { lines, selectedLineId: latest.selectedLineId });
    s().undo();
    expect(await commandManager.whenIdle()).toBe(true);
    expect(s()).toMatchObject({ projectPath: "C:/copy.osproj", projectNotes: "Original", isModified: true });
    expect(s().pictureDialogueDraft).toEqual({ ...draft, epoch: getProjectEpoch(), lines });
    expect(await s().switchProjectTab(secondId)).toBe(true);
    expect(s().projectPath).toBe("C:/first.osproj");
    expect(s().pictureDialogueDraft).toBeNull();
    expect(await s().switchProjectTab(firstId)).toBe(true);
    s().redo();
    expect(await commandManager.whenIdle()).toBe(true);
    expect(s()).toMatchObject({ projectPath: "C:/copy.osproj", projectNotes: "Earlier", isModified: false });
    expect(s().pictureDialogueDraft).toEqual({ ...draft, epoch: getProjectEpoch(), lines });
    expect(savedSession).not.toContain("Revised after switching tabs");
  });
  it("retains unimported lines after rolling back a failed named restore", async () => {
    const draft = pictureDraft("Retained after rollback");
    useDAWStore.setState({ projectPersistentId: crypto.randomUUID(), pictureDialogueDraft: draft, projectNotes: "Original", isModified: true });
    const version = { ...JSON.parse(await s().captureProjectSnapshot()), projectNotes: "Earlier" };
    vi.mocked(nativeBridge.addTrack).mockResolvedValueOnce("");
    expect(await s().restoreProjectVersion(JSON.stringify(version))).toBe(false);
    expect(s()).toMatchObject({ projectNotes: "Original", isModified: true, projectRestoreError: "" });
    expect(getProjectEpoch()).not.toBe(draft.epoch);
    expect(s().pictureDialogueDraft).toEqual({ ...draft, epoch: getProjectEpoch() });
    expect(commandManager.canUndo()).toBe(false);
  });
  it("retains reviewed picture drafts only in their open tab and confirms before abandoning them", async () => {
    const draft = pictureDraft("Corrected review");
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
  it.each([false,true])("prepares under the project lock and keeps a finished export when restoration fails=%s", async failRestore => {
    const job={id:"one",durable:true,status:"pending",options:{},outputCount:1,completedFiles:[],warnings:[]};
    const calls: string[]=[];
    const queue=vi.spyOn(nativeBridge,"durableRenderQueue").mockImplementation(async action=>{
      if(action==="list") return {jobs:[{...job}]};
      calls.push(action);
      if(action==="prepare"){
        expect(s().projectTabBusy).toBe(true);
        expect(nativeBridge.saveProjectToFile).toHaveBeenCalled();
        job.status="rendering";
        return {json:JSON.stringify(document()),job:{...job}};
      }
      if(action==="render") expect(s().projectName).toBe("Second");
      if(action==="finish"){
        job.status="done";
        if(failRestore) vi.mocked(nativeBridge.fileExists).mockImplementation(async path=>path!=="C:/first.wav");
      }
      return {};
    });
    await s().executeRenderQueue();
    expect(calls).toEqual(["prepare","render","finish"]);
    expect(queue).not.toHaveBeenCalledWith("fail",expect.anything());
    expect(s().renderQueue[0].status).toBe("done");
    if(failRestore) expect(s().renderQueueError).toContain("Queue restoration failed");
    else expect(s().projectName).toBe("First");
    expect(s().projectTabBusy).toBe(false);
  });
  it.each(["instrument", "track FX", "media"])("keeps the active project intact when its missing %s would prevent rollback", async missing => {
    if (missing === "media") vi.mocked(nativeBridge.fileExists).mockImplementation(async path => path !== "C:/first.wav");
    if (missing === "instrument") {
      useDAWStore.setState({ tracks: [{ ...s().tracks[0], type: "midi", unavailableInstrument: {
        pluginPath: "AudioUnit:instrument/aumu,Demo,Test", state: "saved patch", savedTrackType: "instrument", safeParams: [], safeParameters: [],
      } }] });
      vi.spyOn(nativeBridge, "loadInstrument").mockResolvedValue(false);
    }
    if (missing === "track FX") {
      useDAWStore.setState({ tracks: [{ ...s().tracks[0], unavailableFX: [{
        key: "missing", originalIndex: 0, chain: "track", pluginPath: "missing.vst3", state: "saved", pluginType: "plugin",
      }] }] });
      vi.spyOn(nativeBridge, "addTrackFX").mockResolvedValue(false);
    }
    const render = vi.fn().mockResolvedValue(undefined);
    const before = s().tracks;
    await expect(s().runRenderQueueTransaction(JSON.stringify(document()), render)).rejects.toThrow("active project");
    expect(render).not.toHaveBeenCalled();
    expect(await s().addProjectTab("Another")).toBe(false);
    expect(nativeBridge.removeTrack).not.toHaveBeenCalled();
    expect(s().tracks).toBe(before);
    expect(s().projectRestoreError).toBe("");
    expect(s().projectTabBusy).toBe(false);
    expect(await s().saveProject()).toBe(true);
    expect(await s().closeProjectTab(firstId)).toBe(true);
    expect(s().projectTabs.some(tab => tab.id === firstId)).toBe(false);
  });
  it("keeps late edits when switching to a queued render before teardown", async () => {
    const render = vi.fn().mockResolvedValue(undefined);
    vi.mocked(nativeBridge.saveProjectToFile).mockImplementationOnce(async () => {
      s().setProjectAuthor("Late edit");
      return true;
    });
    await expect(s().runRenderQueueTransaction(JSON.stringify(document()), render)).rejects.toThrow(/changed/);
    expect(render).not.toHaveBeenCalled();
    expect(nativeBridge.removeTrack).not.toHaveBeenCalled();
    expect(s().projectAuthor).toBe("Late edit");
    expect(s().projectRestoreError).toBe("");
    expect(s().projectTabBusy).toBe(false);
    expect(await s().saveProject()).toBe(true);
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
  it.each(["snapshot", "recovery"])("keeps the active document if an edit arrives during tab %s", async phase => {
    s().setClipVolume("clip", -7);
    if (phase === "snapshot") vi.mocked(nativeBridge.getTrackFX).mockImplementationOnce(async () => {
      s().setProjectAuthor("Late edit");
      return [];
    });
    else vi.mocked(nativeBridge.saveProjectToFile).mockImplementationOnce(async () => {
      s().setModified(true); // Native dirty notification on an already dirty tab.
      return true;
    });
    expect(await s().addProjectTab("New")).toBe(false);
    expect(s().activeTabId).toBe(firstId);
    expect(s().tracks[0].clips[0].volumeDB).toBe(-7);
    if (phase === "snapshot") expect(s().projectAuthor).toBe("Late edit");
    expect(s().isModified).toBe(true);
    expect(s().projectTabBusy).toBe(false);
    expect(s().projectTabError).toContain("changed");
    expect(s().projectRestoreError).toBe("");
    expect(nativeBridge.removeTrack).not.toHaveBeenCalled();
    expect(nativeBridge.dismissProjectRecovery).not.toHaveBeenCalled();
    expect(commandManager.undo()).toBe(true);
    await commandManager.whenIdle();
    expect(s().tracks[0].clips[0].volumeDB).toBe(0);
  });
  it("does not quit if a native edit arrives during the last checkpoint", async () => {
    useDAWStore.setState({ isModified: false, projectTabsEnabled: true });
    vi.mocked(nativeBridge.saveProjectTabSession).mockImplementationOnce(async () => {
      s().setModified(true);
      return true;
    });
    expect(await s().requestQuit()).toBe(false);
    expect(nativeBridge.quitApplication).not.toHaveBeenCalled();
    expect(s().isModified).toBe(true);
    expect(s().projectTabBusy).toBe(false);
    await s().requestQuit();
    expect(s().showUnsavedChangesDialog).toBe(true);
  });
  it("keeps edits made during launcher reset and republishes the same slots before allowing launches", async () => {
    s().resizeClipLauncher(1, 1);
    s().assignLauncherTrack(0, "shared");
    s().setSlotClip(0, 0, "C:/loop.wav", "Loop", 1);
    expect(s().clipLauncher.slots[0][0]?.clip.filePath).toBe("C:/loop.wav");
    const epoch = getProjectEpoch(), launcher = s().clipLauncher, tracks = s().tracks;
    const configure = vi.spyOn(nativeBridge, "configureClipLauncher").mockResolvedValue({ success: true });
    const controller = new ClipLauncherSyncController(nativeBridge, () => s().launcherRuntime,
      launcherRuntime => useDAWStore.setState({ launcherRuntime }));
    const sync = () => controller.update(s().clipLauncher, s().tracks, getProjectEpoch(), s().launcherRuntime.retry);
    await sync();
    const previous = s().launcherRuntime;
    expect(previous.ready).toBe(true);
    const started = deferred<void>(), reset = deferred<boolean>();
    vi.mocked(nativeBridge.resetClipLauncher).mockImplementationOnce(() => {
      started.resolve();
      return reset.promise;
    });
    const switching = s().addProjectTab("Incoming");
    await started.promise;
    s().setProjectAuthor("Late edit");
    reset.resolve(true);
    expect(await switching).toBe(false);
    expect(getProjectEpoch()).toBe(epoch);
    expect(s()).toMatchObject({ activeTabId: firstId, projectAuthor: "Late edit", projectRestoreError: "", isModified: true });
    expect(s().projectTabError).toContain("changed");
    expect(nativeBridge.removeTrack).not.toHaveBeenCalled();
    expect(s().tracks).toBe(tracks);
    expect(s().clipLauncher).toBe(launcher);
    expect(s().launcherRuntime.ready).toBe(false);
    await sync();
    expect(configure).toHaveBeenCalledTimes(2);
    expect(configure.mock.calls[1][1]).toEqual(configure.mock.calls[0][1]);
    expect(s().launcherRuntime.ready).toBe(true);
    expect(s().launcherRuntime.revision).not.toBe(previous.revision);
    expect(commandManager.undo()).toBe(true);
    expect(s().clipLauncher.slots[0][0]).toBeNull();
    controller.dispose();
  });
  it("leaves a queued job pending if the active project's recovery save fails", async () => {
    const prepare = vi.fn(async () => JSON.stringify(document()));
    vi.mocked(nativeBridge.saveProjectToFile).mockResolvedValueOnce(false);
    await expect(s().runRenderQueueTransaction(prepare, vi.fn())).rejects.toThrow(/recovery copy/);
    expect(prepare).not.toHaveBeenCalled();
    expect(s().activeTabId).toBe(firstId);
    expect(s().projectTabBusy).toBe(false);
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
    expect(saved![5]).toEqual({ otherPaths: ["C:/first.osproj"] });
  });
  it("does not save or dismiss a retained tab if its path now aliases the active file", async () => {
    await s().openProjectTab("C:/second.osproj");
    const second = s().activeTabId;
    s().setClipVolume("clip", -7);
    await s().switchProjectTab(firstId);
    vi.mocked(nativeBridge.fileExists).mockImplementation(async path => path !== "C:/second.wav");
    expect(await s().closeProjectTab(second)).toBe(true);
    vi.mocked(nativeBridge.saveProjectToFile).mockClear();
    vi.spyOn(nativeBridge, "findProjectPathConflict").mockResolvedValue(0);
    await s().resolveUnsavedChanges("save");
    expect(s().pendingProjectAction).toEqual({ type: "closeRetainedTab", tabId: second });
    expect(s().projectTabs).toHaveLength(2);
    expect(nativeBridge.saveProjectToFile).not.toHaveBeenCalled();
  });
  it("does not publish or close a retained tab after Cancel during path verification", async () => {
    await s().openProjectTab("C:/second.osproj");
    const second = s().activeTabId;
    s().setClipVolume("clip", -7);
    await s().switchProjectTab(firstId);
    vi.mocked(nativeBridge.fileExists).mockImplementation(async path => path !== "C:/second.wav");
    expect(await s().closeProjectTab(second)).toBe(true);
    const started = deferred<void>(), lookup = deferred<number>();
    vi.spyOn(nativeBridge, "findProjectPathConflict").mockImplementation(() => {
      started.resolve();
      return lookup.promise;
    });
    vi.mocked(nativeBridge.saveProjectToFile).mockClear();
    const saving = s().resolveUnsavedChanges("save");
    await started.promise;
    await s().resolveUnsavedChanges("save");
    await s().resolveUnsavedChanges("cancel");
    lookup.resolve(-1);
    await saving;
    expect(nativeBridge.findProjectPathConflict).toHaveBeenCalledOnce();
    expect(nativeBridge.saveProjectToFile).not.toHaveBeenCalled();
    expect(s().pendingProjectAction).toBeNull();
    expect(s().projectTabs).toHaveLength(2);
  });
  it("checks inactive dirty tabs on Quit and excludes explicitly discarded state",async()=>{
    await s().addProjectTab("Second");const second=s().activeTabId;expect(await s().requestQuit()).toBe(true);expect(s().activeTabId).toBe(firstId);expect(s().showUnsavedChangesDialog).toBe(true);expect(nativeBridge.quitApplication).not.toHaveBeenCalled();
    await s().resolveUnsavedChanges("discard");expect(nativeBridge.quitApplication).toHaveBeenCalledOnce();expect(parseProjectTabSession(savedSession).documents.map(tab=>tab.id)).toEqual([second]);
  });
  it.each(["save","discard","cancel"] as const)("can %s an inactive dirty tab during Quit even if its media disappeared", async choice => {
    useDAWStore.setState({isModified:false});
    expect(await s().openProjectTab("C:/second.osproj")).toBe(true);
    const second=s().activeTabId;
    s().setClipVolume("clip",-7);
    expect(await s().switchProjectTab(firstId)).toBe(true);
    vi.mocked(nativeBridge.fileExists).mockImplementation(async path => path !== "C:/second.wav");
    expect(await s().requestQuit()).toBe(true);
    expect(s().pendingProjectAction).toMatchObject({type:"closeRetainedTab",tabId:second,quitDiscardedTabIds:[]});
    expect(s().activeTabId).toBe(firstId);
    expect(s().projectRestoreError).toBe("");
    await s().resolveUnsavedChanges(choice);
    const saved=vi.mocked(nativeBridge.saveProjectToFile).mock.calls.find(([path,,recovery])=>path==="C:/second.osproj"&&!recovery);
    if (choice==="cancel") {
      expect(nativeBridge.quitApplication).not.toHaveBeenCalled();
      expect(s().projectTabs.find(tab=>tab.id===second)?.isModified).toBe(true);
      expect(saved).toBeUndefined();
      return;
    }
    expect(nativeBridge.quitApplication).toHaveBeenCalledOnce();
    const retained=parseProjectTabSession(savedSession).documents.find(tab=>tab.id===second);
    if (choice==="save") {
      expect(JSON.parse(saved![1]).tracks[0].clips[0].volumeDB).toBe(-7);
      expect(retained?.isModified).toBe(false);
    } else {
      expect(saved).toBeUndefined();
      expect(retained).toBeUndefined();
    }
  });
  it("keeps an offline tab and re-prompts if Quit is cancelled at a later tab", async () => {
    expect(await s().openProjectTab("C:/second.osproj")).toBe(true);
    const second=s().activeTabId;
    s().setClipVolume("clip",-7);
    vi.mocked(nativeBridge.fileExists).mockImplementation(async path => path !== "C:/first.wav");
    expect(await s().requestQuit()).toBe(true);
    expect(s().pendingProjectAction).toMatchObject({type:"closeRetainedTab",tabId:firstId});
    await s().resolveUnsavedChanges("discard");
    expect(s().pendingProjectAction).toMatchObject({type:"quitTabs",tabId:second});
    await s().resolveUnsavedChanges("cancel");
    expect(nativeBridge.quitApplication).not.toHaveBeenCalled();
    expect(s().projectTabs).toHaveLength(2);
    expect(await s().requestQuit()).toBe(true);
    expect(s().pendingProjectAction).toMatchObject({type:"closeRetainedTab",tabId:firstId,quitDiscardedTabIds:[]});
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
  it.each([
    ["C:/projects/first.osproj", "C:\\PROJECTS\\.\\tmp\\..\\FIRST.osproj"],
    ["\\\\server\\share\\First.osproj", "//SERVER/share/tracks/../first.osproj"],
    ["/home/studio/First.osproj", "/home/studio//tmp/.././First.osproj"],
  ])("protects the owner of %s against equivalent paths even when offline", async (original, alias) => {
    useDAWStore.setState({ projectPath: original });
    await s().addProjectTab("Second");
    const lookup = vi.spyOn(nativeBridge, "findProjectPathConflict");
    vi.spyOn(nativeBridge, "showSaveDialog").mockResolvedValue(alias);
    vi.mocked(nativeBridge.saveProjectToFile).mockClear();
    expect(await s().saveProject(true)).toBe(false);
    expect(nativeBridge.saveProjectToFile).not.toHaveBeenCalled();
    expect(await s().openProjectTab(alias)).toBe(true);
    expect(s().activeTabId).toBe(firstId);
    expect(s().projectPath).toBe(original);
    expect(lookup).not.toHaveBeenCalled();
  });
  it("preserves distinct POSIX names and rechecks other tab paths at publication", async () => {
    useDAWStore.setState({ projectPath: "/home/First.osproj" });
    await s().addProjectTab("Second");
    const lookup = vi.spyOn(nativeBridge, "findProjectPathConflict").mockResolvedValue(-1);
    vi.spyOn(nativeBridge, "showSaveDialog").mockResolvedValue("/home/first.osproj");
    expect(await s().saveProject(true)).toBe(true);
    expect(lookup).toHaveBeenCalledWith("/home/first.osproj", ["/home/First.osproj"]);
    expect(nativeBridge.saveProjectToFile).toHaveBeenLastCalledWith("/home/first.osproj", expect.any(String),
      false, 3, expect.any(String), { otherPaths: ["/home/First.osproj"] });
    expect(await s().saveNewVersion()).toBe(true);
    expect(nativeBridge.saveProjectToFile).toHaveBeenLastCalledWith("/home/first_v2.osproj", expect.any(String),
      false, 3, expect.any(String), { otherPaths: ["/home/First.osproj"], createOnly: true });
    lookup.mockClear();
    expect(await s().saveProject(false, true)).toBe(true);
    expect(lookup).not.toHaveBeenCalled();
    expect(nativeBridge.saveProjectToFile).toHaveBeenLastCalledWith("/home/first_v2.osproj", expect.any(String),
      true, 3, expect.any(String));
  });
  it.each(["tab", "ordinary", "load"])("preserves the retained owner's edits on a physical alias via %s Open", async kind => {
    s().setClipVolume("clip", -4);
    await s().addProjectTab("Second");
    useDAWStore.setState({ isModified: true });
    const alias = "D:/linked.osproj";
    const lookup = vi.spyOn(nativeBridge, "findProjectPathConflict").mockResolvedValue(0);
    vi.spyOn(nativeBridge, "showSaveDialog").mockResolvedValue(alias);
    vi.mocked(nativeBridge.saveProjectToFile).mockClear();
    expect(await s().saveProject(true)).toBe(false);
    expect(nativeBridge.saveProjectToFile).not.toHaveBeenCalled();
    expect(await s().requestOpenProject(alias, { bypassFX: true })).toBe(false);
    const opened = kind === "tab" ? await s().openProjectTab(alias)
      : kind === "ordinary" ? await s().requestOpenProject(alias) : await s().loadProject(alias);
    expect(opened).toBe(true);
    expect(lookup).toHaveBeenCalledWith(alias, ["C:/first.osproj"]);
    expect(nativeBridge.loadProjectFromFile).not.toHaveBeenCalled();
    expect(s().activeTabId).toBe(firstId);
    expect(s().tracks[0].clips[0].volumeDB).toBe(-4);
    expect(s().isModified).toBe(true);
  });
  it("refuses Save As and Open when file identity cannot be checked", async () => {
    await s().addProjectTab("Second");
    const active = s().activeTabId;
    vi.spyOn(nativeBridge, "findProjectPathConflict").mockRejectedValue(new Error("Drive unavailable"));
    vi.spyOn(nativeBridge, "showSaveDialog").mockResolvedValue("D:/linked.osproj");
    vi.mocked(nativeBridge.saveProjectToFile).mockClear();
    expect(await s().saveProject(true)).toBe(false);
    expect(await s().openProjectTab("D:/linked.osproj")).toBe(false);
    expect(await s().requestOpenProject("D:/linked.osproj")).toBe(false);
    expect(nativeBridge.saveProjectToFile).not.toHaveBeenCalled();
    expect(nativeBridge.loadProjectFromFile).not.toHaveBeenCalled();
    expect(s().activeTabId).toBe(active);
  });
  it("does not apply a late owner lookup to a different active tab", async () => {
    await s().addProjectTab("Second");
    const lookup = deferred<number>();
    vi.spyOn(nativeBridge, "findProjectPathConflict").mockReturnValueOnce(lookup.promise);
    const opening = s().openProjectTab("D:/linked.osproj");
    expect(nativeBridge.findProjectPathConflict).toHaveBeenCalledOnce();
    expect(await s().switchProjectTab(firstId)).toBe(true);
    lookup.resolve(-1);
    expect(await opening).toBe(false);
    expect(nativeBridge.loadProjectFromFile).not.toHaveBeenCalled();
    expect(s().activeTabId).toBe(firstId);
    expect(s().projectTabs).toHaveLength(2);
  });
  it("focuses an already open path and preserves the existing dirty document",async()=>{
    await s().openProjectTab("C:/second.osproj");const second=s().activeTabId;s().setClipVolume("clip",-3);await s().switchProjectTab(firstId);
    expect(await s().openProjectTab("C:\\SECOND.osproj")).toBe(true);expect(s().activeTabId).toBe(second);expect(s().projectTabs).toHaveLength(2);expect(s().tracks[0].clips[0].volumeDB).toBe(-3);
  });
  it("rechecks ownership when Save As claims a tab path during an open request", async () => {
    const read = deferred<string>();
    vi.mocked(nativeBridge.loadProjectFromFile).mockReturnValueOnce(read.promise);
    const opening = s().openProjectTab("C:/Second.osproj");
    vi.spyOn(nativeBridge, "showSaveDialog").mockResolvedValue("C:\\SECOND.osproj");
    expect(await s().saveProject(true)).toBe(true);
    read.resolve(JSON.stringify(document()));
    expect(await opening).toBe(true);
    expect(s().projectTabs).toHaveLength(1);
    expect(s().activeTabId).toBe(firstId);
    expect(s().projectName).toBe("First");
    expect(await s().saveProject()).toBe(true);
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
  it.each(["lexical", "physical"])("keeps both restored edits without assigning two tabs to one %s file", async kind => {
    s().setClipVolume("clip", -4);
    await s().openProjectTab("C:/second.osproj");
    s().setClipVolume("clip", -8);
    await s().saveProjectTabSession();
    const session = parseProjectTabSession(savedSession);
    session.documents[1].projectPath = kind === "lexical" ? "C:/tmp/../FIRST.osproj" : "D:/linked.osproj";
    savedSession = JSON.stringify(session);
    expect(await s().newProject()).toBe(true);
    useDAWStore.setState({ projectTabs: [{ id: s().activeTabId, name: "Empty", isActive: true }] });
    vi.spyOn(nativeBridge, "findProjectPathConflict").mockResolvedValue(0);
    expect(await s().restoreProjectTabSession()).toBe(true);
    expect(s().projectTabs.map(tab => tab.projectPath)).toEqual(["C:/first.osproj", null]);
    expect(s().tracks[0].clips[0].volumeDB).toBe(-8);
    expect(s().isModified).toBe(true);
    const dialog = vi.spyOn(nativeBridge, "showSaveDialog").mockResolvedValue("");
    expect(await s().saveProject()).toBe(false);
    expect(dialog).toHaveBeenCalledOnce();
    expect(await s().switchProjectTab(firstId)).toBe(true);
    expect(s().tracks[0].clips[0].volumeDB).toBe(-4);
    expect(s().isModified).toBe(true);
  });
  it.each(["edit", "new tab"])("keeps newer work during a tab-session read (%s)", async kind => {
    expect(await s().saveProjectTabSession()).toBe(true);
    const session = savedSession;
    expect(await s().newProject()).toBe(true);
    const read = deferred<string>();
    vi.mocked(nativeBridge.readProjectTabSession).mockReturnValueOnce(read.promise);
    const restoring = s().restoreProjectTabSession();
    expect(nativeBridge.readProjectTabSession).toHaveBeenCalled();
    if (kind === "new tab") expect(await s().addProjectTab("Newer")).toBe(true);
    else useDAWStore.setState({ tracks: [track("Newer")], isModified: true });
    const before = s();
    vi.mocked(nativeBridge.dismissProjectRecovery).mockClear();
    read.resolve(session);
    expect(await restoring).toBe(false);
    expect(s().activeTabId).toBe(before.activeTabId);
    expect(s().tracks).toBe(before.tracks);
    expect(s().projectTabs).toEqual(before.projectTabs);
    expect(nativeBridge.dismissProjectRecovery).not.toHaveBeenCalled();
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
