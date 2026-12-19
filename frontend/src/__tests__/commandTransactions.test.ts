import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CommandManager, commandManager, type Command } from "../store/commands";
import { nativeBridge } from "../services/NativeBridge";
import { createDefaultTrack, useDAWStore } from "../store/useDAWStore";
import { createChordTrack, diatonicProgression } from "../utils/compositionHarmony";
import { createStepSequencer } from "../utils/drumPatterns";
import { createLauncherDocument, resizeLauncher } from "../utils/clipLauncher";
import { commandSearchGroups } from "../utils/commandSearch";
import { executeAvailableRegisteredAction, getRegisteredActionAvailability, getRegisteredActions, registerScopedActionExecutor } from "../store/actionRegistry";
import { activateShortcutContext, getActiveShortcutContext, resetShortcutContextForTests } from "../utils/shortcutContext";
import { usePitchEditorStore } from "../store/pitchEditorStore";

function deferred() { let resolve!: (value: boolean) => void; const promise = new Promise<boolean>(done => { resolve = done; }); return { promise, resolve }; }
const command = (overrides: Partial<Command> = {}): Command => ({type:"EDIT",description:"Edit",timestamp:1,execute:()=>{},undo:()=>{},...overrides});

describe("ordered native command history", () => {
  it("keeps positions and prevents repeated undo/redo until native completion", async () => {
    const manager = new CommandManager(), done = deferred(); manager.push(command({undo:()=>done.promise}));
    expect(manager.undo()).toBe(true); expect(manager.isBusy()).toBe(true); expect(manager.getUndoStack()).toHaveLength(1);
    expect(manager.undo()).toBe(false); expect(manager.redo()).toBe(false); expect(manager.canRedo()).toBe(false);
    done.resolve(true); expect(await manager.whenIdle()).toBe(true); expect(manager.getUndoStack()).toHaveLength(0); expect(manager.canRedo()).toBe(true);
  });
  it("retains a failed entry for retry and reports errors to all subscribers", async () => {
    const manager = new CommandManager(), first = vi.fn(), second = vi.fn(); manager.subscribe(first); const unsubscribe = manager.subscribe(second);
    manager.push(command({undo:async()=>{throw new Error("native refused");}})); expect(manager.undo()).toBe(true);
    expect(await manager.whenIdle()).toBe(false); expect(manager.getError()).toContain("native refused"); expect(manager.canUndo()).toBe(true); expect(manager.canRedo()).toBe(false);
    expect(first).toHaveBeenCalled(); expect(second).toHaveBeenCalled(); unsubscribe(); const count = second.mock.calls.length; manager.clear(); expect(second).toHaveBeenCalledTimes(count);
  });
  it("archives persisted metadata without advertising fake executable Undo", () => {
    const manager = new CommandManager(); manager.deserialize({version:1,undoStack:[{type:"OLD",description:"Old edit",timestamp:1}],redoStack:[]});
    expect(manager.canUndo()).toBe(false); expect(manager.undo()).toBe(false); expect(manager.getArchivedHistory().undoStack[0].description).toBe("Old edit");
    manager.execute(command()); manager.undo(); expect(manager.getArchivedHistory().undoStack).toHaveLength(1); expect(manager.serialize().redoStack).toHaveLength(1);
  });
  it("does not publish completion into a newly opened document", async () => {
    const manager = new CommandManager(), done = deferred(); const pending = manager.execute(command({execute:()=>done.promise})); manager.clear(); done.resolve(true);
    expect(await pending).toBe(false); expect(manager.canUndo()).toBe(false); expect(manager.getError()).toBe("");
  });
  it("uses one full-document boundary and retires later resource redo closures", async () => {
    const manager = new CommandManager(); manager.push(command()); await manager.execute(command({documentBoundary:true,description:"Template",execute:async()=>true,undo:async()=>true}));
    manager.push(command({description:"Later edit"})); manager.undo(); expect(manager.getRedoStack()).toHaveLength(1);
    manager.undo(); await manager.whenIdle(); expect(manager.getRedoStack().map(c=>c.description)).toEqual(["Template"]); expect(manager.getArchivedHistory().undoStack).toHaveLength(1);
  });
  it("awaits async child replay before advancing through a compound history entry", async () => {
    const manager = new CommandManager(), done = deferred(), order: string[] = [];
    manager.runBatch({type:"BATCH",description:"Compound"}, () => {
      manager.push(command({undo:()=>{order.push("first");}}));
      manager.push(command({undo:async()=>{order.push("second start");await done.promise;order.push("second end");}}));
    });
    manager.undo(); expect(order).toEqual(["second start"]); done.resolve(true); await manager.whenIdle();
    expect(order).toEqual(["second start","second end","first"]); expect(manager.canRedo()).toBe(true);
  });
});

describe("registry command surfaces", () => {
  const initial = useDAWStore.getState(), pitch = usePitchEditorStore.getState();
  afterEach(()=>{vi.restoreAllMocks(); useDAWStore.setState(initial); usePitchEditorStore.setState(pitch); resetShortcutContextForTests();});
  it("checks locks and compatibility again at invocation", () => {
    const split = vi.fn(); useDAWStore.setState({splitClipAtPlayhead:split,selectedClipIds:[],selectedClipId:null,historyBusy:false,isProjectLoading:false});
    expect(getRegisteredActionAvailability("edit.splitAtCursor").enabled).toBe(false); expect(executeAvailableRegisteredAction("edit.splitAtCursor")).toBe("claimed_noop"); expect(split).not.toHaveBeenCalled();
    useDAWStore.setState({historyBusy:true}); expect(getRegisteredActionAvailability("insert.audioTrack").reason).toContain("Wait");
  });
  it("preserves pitch history ownership beneath a menu or palette", () => {
    const undo = vi.fn(), projectUndo = vi.fn(); useDAWStore.setState({undo:projectUndo,canUndo:true,historyBusy:false,isProjectLoading:false});
    usePitchEditorStore.setState({undo,undoStack:[{}] as any}); activateShortcutContext({kind:"modal"});
    expect(getRegisteredActionAvailability("edit.undo",{kind:"pitch_editor"}).enabled).toBe(true);
    expect(executeAvailableRegisteredAction("edit.undo",{kind:"pitch_editor"})).toBe("handled"); expect(undo).toHaveBeenCalledOnce(); expect(projectUndo).not.toHaveBeenCalled(); expect(getActiveShortcutContext().kind).toBe("modal");
  });
  it("addresses the exact originating editor instance without changing modal focus", () => {
    const run = vi.fn(()=>"handled" as const), context = {kind:"piano_roll",sessionId:"one"} as const;
    const unregister = registerScopedActionExecutor(context,run,["midi.selectAll"]);
    try { activateShortcutContext({kind:"modal"}); expect(executeAvailableRegisteredAction("midi.selectAll",context)).toBe("handled"); expect(run).toHaveBeenCalledWith("midi.selectAll"); expect(getActiveShortcutContext().kind).toBe("modal"); }
    finally {unregister();}
  });
  it("searches descriptions/keywords and flattens exactly the rendered category order", () => {
    const actions=getRegisteredActions(); const matches=commandSearchGroups(actions,"audition samples",[],()=>""); expect(matches.flatMap(g=>g.actions).map(a=>a.id)).toContain("view.mediaExplorer");
    const groups=commandSearchGroups(actions,"",["unknown","edit.undo","edit.undo"],()=>""); expect(groups[0].category).toBe("Recent"); expect(groups[0].actions.map(a=>a.id)).toEqual(["edit.undo"]);
    const flat=groups.flatMap(g=>g.actions); expect(new Set(flat.map(a=>a.id)).size).toBe(actions.length);
  });
  it("uses the same transport conditions for palette/menu and keyboard availability", () => {
    useDAWStore.setState({isProjectLoading:false,historyBusy:false,transport:{...initial.transport,isPlaying:false,isRecording:false}});
    expect(getRegisteredActionAvailability("transport.pause").enabled).toBe(false);
    useDAWStore.setState({transport:{...initial.transport,isPlaying:true}});
    expect(getRegisteredActionAvailability("transport.pause").enabled).toBe(true);
  });
  it("retains a real FX bypass undo entry when the native slot rejects replay", async () => {
    commandManager.clear();
    useDAWStore.setState({tracks:[createDefaultTrack("fx","FX","#fff","audio")],historyBusy:false,isProjectLoading:false});
    vi.spyOn(nativeBridge,"getTrackFX").mockResolvedValue([{index:0,name:"Gate",bypassed:false}]);
    vi.spyOn(nativeBridge,"bypassTrackFX").mockResolvedValueOnce(true).mockResolvedValue(false);
    expect(await useDAWStore.getState().setFXSlotBypassedWithUndo("fx",0,"track",true)).toBe(true);
    useDAWStore.getState().undo(); expect(await commandManager.whenIdle()).toBe(false);
    expect(commandManager.getUndoStack()).toHaveLength(1); expect(commandManager.canRedo()).toBe(false);
    commandManager.clear();
  });
});

describe("template document transactions", () => {
  const initial=useDAWStore.getState();
  beforeEach(()=>{
    commandManager.clear();
    // Native calls are observed at the bridge boundary; no device is opened.
    for (const key of Object.getOwnPropertyNames(Object.getPrototypeOf(nativeBridge))) {
      if (/^(set|add|remove|bypass|restore|reset|close|stop|panic)/.test(key) && typeof (nativeBridge as any)[key] === "function") vi.spyOn(nativeBridge as any,key).mockResolvedValue(true);
    }
    vi.spyOn(nativeBridge,"getNAMLibrary").mockResolvedValue({installed:[]} as any); vi.spyOn(nativeBridge,"getTrackInputFX").mockResolvedValue([]); vi.spyOn(nativeBridge,"getTrackFX").mockResolvedValue([]);
    vi.spyOn(nativeBridge,"getMasterFX").mockResolvedValue([]); vi.spyOn(nativeBridge,"getFXStageState").mockResolvedValue([]); vi.spyOn(nativeBridge,"getMIDILearnMappings").mockResolvedValue([]);
    vi.spyOn(nativeBridge,"saveProjectToFile").mockResolvedValue(true); vi.spyOn(nativeBridge,"fileExists").mockResolvedValue(true);
    vi.stubGlobal("localStorage",{setItem:vi.fn(),getItem:vi.fn()});
    useDAWStore.setState({...initial,tracks:[],projectTemplates:[],projectPath:"C:/original.osproj",projectName:"Original",projectRestoreError:"",isModified:true,isProjectLoading:false});
  });
  afterEach(()=>{vi.restoreAllMocks();vi.unstubAllGlobals();commandManager.clear();useDAWStore.setState(initial);});
  it("restores the prior document, native media/FX/routing and stable template IDs as one awaited edit", async () => {
    const templateTrack=createDefaultTrack("layout","Layout","#fff","audio"); templateTrack.sends=[{destTrackId:"bus",level:.5,pan:0,enabled:true,preFader:false,phaseInvert:false}];
    const bus=createDefaultTrack("bus","Bus","#fff","bus"); useDAWStore.setState({tracks:[templateTrack,bus]});
    expect(await useDAWStore.getState().saveAsTemplate("Layout")).toBe(true);
    const track=createDefaultTrack("original","Original","#abc","instrument"); track.trackFxCount=1;
    track.clips=[{id:"audio",name:"Audio",filePath:"C:/retained.wav",startTime:1,duration:2,offset:.2,sampleRate:48000,color:"#abc",volumeDB:-3,fadeIn:.1,fadeOut:.2}];
    track.midiClips=[{id:"midi",name:"MIDI",startTime:0,duration:1,offset:0,color:"#abc",events:[],ccEvents:[]}];
    const chord=createChordTrack();chord.regions=diatonicProgression(chord,0); const pattern=createStepSequencer();pattern.steps[0][0]=true;
    const launcher=resizeLauncher(createLauncherDocument(),1,1);launcher.trackIds[0]="original";
    useDAWStore.setState({tracks:[track],chordTrack:chord,stepSequencer:pattern,clipLauncher:launcher,markers:[{id:"mark",time:1,name:"Mark",color:"#fff"}],transport:{...initial.transport,tempo:137}});
    vi.mocked(nativeBridge.getTrackFX).mockImplementation(async id=>id==="original"?[{index:0,name:"OpenStudio Saturator",pluginPath:"OpenStudio Saturator",type:"builtin",bypassed:true,precisionOverride:"float32"}]:[]);
    vi.spyOn(nativeBridge,"getPluginState").mockResolvedValue("saturator-state");vi.spyOn(nativeBridge,"getSidechainSource").mockResolvedValue("");
    commandManager.push(command());
    expect(await useDAWStore.getState().loadTemplate(0)).toBe(true);
    const ids=useDAWStore.getState().tracks.map(t=>t.id); expect(ids).not.toContain("layout"); expect(useDAWStore.getState().tracks[0].sends[0].destTrackId).toBe(ids[1]);
    expect(commandManager.getUndoStack().map(c=>c.type)).toEqual(["LOAD_TEMPLATE"]); expect(nativeBridge.saveProjectToFile).toHaveBeenCalledWith("C:/original.osproj",expect.any(String),true,expect.any(Number),expect.any(String));
    useDAWStore.getState().undo(); expect(await commandManager.whenIdle()).toBe(true);
    expect(useDAWStore.getState()).toMatchObject({projectPath:"C:/original.osproj",projectName:"Original",chordTrack:chord,stepSequencer:pattern,clipLauncher:launcher,transport:{tempo:137}});
    expect(useDAWStore.getState().tracks[0].clips[0].id).toBe("audio"); expect(useDAWStore.getState().tracks[0].midiClips[0].id).toBe("midi");
    expect(nativeBridge.addPlaybackClip).toHaveBeenCalledWith("original","C:/retained.wav",1,2,.2,-3,.1,.2,"audio",undefined,undefined,0,0);
    expect(nativeBridge.addTrackBuiltInFX).toHaveBeenCalledWith("original","OpenStudio Saturator",false); expect(nativeBridge.setPluginState).toHaveBeenCalledWith("original",0,false,"saturator-state"); expect(nativeBridge.bypassTrackFX).toHaveBeenCalledWith("original",0,true); expect(nativeBridge.setTrackPluginPrecisionOverride).toHaveBeenCalledWith("original",0,false,"float32");
    useDAWStore.getState().redo(); expect(await commandManager.whenIdle()).toBe(true); expect(useDAWStore.getState().tracks.map(t=>t.id)).toEqual(ids);
  });
  it("rolls back a rejected native apply without pushing a successful history entry", async () => {
    const old=createDefaultTrack("old","Original","#fff","audio"),layout=createDefaultTrack("layout","Layout","#fff","audio");
    useDAWStore.setState({tracks:[old],projectTemplates:[{name:"Layout",tracks:[layout],masterVolume:1,masterPan:0,tempo:120,timeSignature:{numerator:4,denominator:4}}]});
    vi.mocked(nativeBridge.addTrack).mockResolvedValueOnce(false as any).mockResolvedValue("restored");
    expect(await useDAWStore.getState().loadTemplate(0)).toBe(false); expect(useDAWStore.getState().tracks[0].id).toBe("old"); expect(useDAWStore.getState().projectRestoreError).toBe(""); expect(commandManager.getUndoStack()).toHaveLength(0); expect(commandManager.getError()).toContain("could not");
  });
  it("leaves the document untouched if its retained backup cannot be written", async () => {
    useDAWStore.setState({tracks:[createDefaultTrack("old","Old","#fff","audio")],projectTemplates:[{name:"Empty",tracks:[],masterVolume:1,masterPan:0,tempo:120,timeSignature:{numerator:4,denominator:4}}]});
    vi.mocked(nativeBridge.saveProjectToFile).mockResolvedValue(false);expect(await useDAWStore.getState().loadTemplate(0)).toBe(false);expect(nativeBridge.removeTrack).not.toHaveBeenCalled(); expect(useDAWStore.getState().tracks[0].id).toBe("old");
  });
  it("removes a partially configured native track before restoring the original document", async () => {
    const old=createDefaultTrack("old","Old","#fff","audio"), layout=createDefaultTrack("layout","Layout","#fff","audio");
    useDAWStore.setState({tracks:[old],projectTemplates:[{name:"Layout",tracks:[layout],masterVolume:1,masterPan:0,tempo:120,timeSignature:{numerator:4,denominator:4}}]});
    vi.mocked(nativeBridge.setTrackPan).mockResolvedValueOnce(false).mockResolvedValue(true);
    expect(await useDAWStore.getState().loadTemplate(0)).toBe(false);
    const allocated = vi.mocked(nativeBridge.addTrack).mock.calls[0][0]; expect(nativeBridge.removeTrack).toHaveBeenCalledWith(allocated); expect(useDAWStore.getState().tracks.map(t=>t.id)).toEqual(["old"]); expect(useDAWStore.getState().projectRestoreError).toBe("");
  });
});
