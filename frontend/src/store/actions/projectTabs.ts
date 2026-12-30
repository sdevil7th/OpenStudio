import type { DAWActions, DAWState } from "../useDAWStore";
import { createFreshProjectDocumentState } from "../useDAWStore";
import { nativeBridge } from "../../services/NativeBridge";
import { CommandManager, activateCommandManager, getActiveCommandManager, commandManager } from "../commands/CommandManager";
import { activateProjectLifetime, captureProjectLifetime, createProjectLifetime, getProjectActivation, getProjectEpoch, projectSaveIsBusy, retireProjectActivation, serializeProjectSave, type ProjectLifetime } from "../../utils/projectLifetime";
import { drainProjectBridgeMutations } from "../../utils/projectBridgeLifetime";
import { recordingInProgress } from "../../utils/recordingStop";
import { MAX_PROJECT_TABS, parseProjectTabSession, projectTabView, type ProjectTabSession, type SavedProjectTab } from "../../utils/projectTabs";
import { findProjectPathOwner, projectPathOwners } from "../../utils/projectTabPaths";
import { applyProjectDocument, captureSerializedProject, projectJsonReplacer, watchProjectEdits } from "./project";
import { parseValidatedProject } from "../../utils/projectValidation";
import { rebindPluginParameterManifestLifetime } from "../../utils/pluginParameterManifest";
import { isRenderBatchActive, beginRenderBatch } from "../../utils/renderBatch";
import { activeGenerationJob } from "../../services/aiGenerationJobs";
import { useStemJob } from "../../services/stemJobs";
import { useInterchange } from "../../services/sessionInterchange";
import { isDialogueRehearsalActive } from "../dialogueRehearsalStore";
import { useDialogueRecording } from "../dialogueRecordingStore";
import { useProductionJob } from "../../services/productionJobs";
import { usePitchEditorStore } from "../pitchEditorStore";
import { appDialogs, getAppDialog } from "../../services/appDialogs";
import { flushBuiltInHostBypassHistory } from "../../utils/builtInHostBypassHistory";
import { activateProjectFXInstances,remapProjectFXInstances,retainProjectFXInstances,projectFXHistoryInstances,type ProjectFXInstance } from "../../utils/projectFXInstances";

type State=DAWState & DAWActions;
type StoreSet=(value:Partial<State>|((state:State)=>Partial<State>))=>void;
interface DocumentOwner { snapshot:SavedProjectTab; history:CommandManager; lifetime:ProjectLifetime; local:Partial<State>; fxInstances?:ProjectFXInstance[]; fxAliases:Map<string,string> }
const localKeys=["clipboard","midiNoteClipboard","midiRangeClipboard","pluginABStates","razorEdits","cueDrafts","translationDrafts","productionCueId","pictureDialogueDraft"] as const;
const localState = (state: Partial<DAWState>) => {
  const defaults = { clipboard: {}, midiNoteClipboard: {}, midiRangeClipboard: {}, pluginABStates: {}, razorEdits: [], cueDrafts: new Map(), translationDrafts: new Map(), productionCueId: "", pictureDialogueDraft: null };
  return structuredClone(Object.fromEntries(localKeys.map(key => [key, state[key] ?? defaults[key]]))) as Partial<State>;
};

export function projectTabsBlocked(state:State,queueTransaction=false):string {
  const pitch=usePitchEditorStore.getState();
  if (useDialogueRecording.getState().active) return "Finish the dialogue recording before changing tabs.";
  if(state.projectTabBusy||state.isProjectLoading||state.projectRestoreError||state.globalLocked||state.showUnsavedChangesDialog||getAppDialog())return "Finish the current project operation or dialog before changing tabs.";
  if(isDialogueRehearsalActive()||state.transport.isPlaying||recordingInProgress(state)||state.metronomePracticeEnabled||state.metronomePracticePending)return "Stop playback, finish recording finalization and stop click-only practice before changing tabs.";
  if(commandManager.isBusy()||projectSaveIsBusy()||isRenderBatchActive()||state.automationRecoveryBusy
    ||state.audioWarpJob||state.takeCompBounceJob||state.drumTrackBusy||Object.keys(state.audioConversionJobs??{}).length
    ||activeGenerationJob()||useStemJob.getState().phase!=="idle"||useInterchange.getState().busy||useProductionJob.getState().busy
    ||pitch.isAnalyzing||pitch.isApplying||pitch.isRestoring||["queued","processing","preview_processing","final_processing"].includes(pitch.applyState)
    ||!queueTransaction&&state.renderQueue.some(job=>job.status==="rendering"))return "Finish or cancel the current render, analysis, generation or media task before changing tabs.";
  if(state.launcherRuntime.captureId||state.launcherRuntime.capturing||state.launcherRuntime.launchPending)return "Insert or discard the launcher capture and finish its pending request before changing tabs.";
  return "";
}

export const projectTabActions=(set:StoreSet,get:()=>State)=>{
  const owners=new Map<string,DocumentOwner>();
  const fail=(message:string)=>{set({projectTabError:message});get().showToast(message,"error");return false;};
  const changedDuringOperation = () => fail("The project changed during the operation. Review your edits and try again.");
  const metadata=()=>set(state=>({projectTabs:state.projectTabs.map(tab=>{
    const snapshot=tab.id===state.activeTabId?{name:state.projectName,isModified:state.isModified,projectPath:state.projectPath}:owners.get(tab.id)?.snapshot;
    return {...tab,...(snapshot?{name:snapshot.name,isModified:snapshot.isModified,projectPath:snapshot.projectPath}:{}),isActive:tab.id===state.activeTabId};
  })}));
  const currentOwner=()=>{
    const state=get(), id=state.activeTabId;
    for(const key of owners.keys())if(!state.projectTabs.some(tab=>tab.id===key))owners.delete(key);
    let owner=owners.get(id);
    if(!owner||owner.lifetime.epoch!==getProjectEpoch()){
      owner={snapshot:{id,name:state.projectName,projectPath:state.projectPath,isModified:state.isModified,data:{tracks:[]},view:projectTabView(state)},history:getActiveCommandManager(),lifetime:captureProjectLifetime(),local:localState(state),fxAliases:new Map()};
      owners.set(id,owner);
    }
    return owner;
  };
  const fxInstances=async():Promise<ProjectFXInstance[]>=>{
    const entries=await Promise.all([...get().tracks.flatMap(track=>(["input","track"] as const).map(async chain=>{
      const slots=await (chain==="input"?nativeBridge.getTrackInputFX(track.id):nativeBridge.getTrackFX(track.id));
      return slots.filter(slot=>slot.instanceId).map(slot=>({id:slot.instanceId!,trackId:track.id,chain,index:slot.index,path:slot.pluginPath||slot.name,type:slot.type||"plugin"}));
    })),...(["master","monitor"] as const).map(async chain=>{
      const slots=await (chain==="master"?nativeBridge.getMasterFX():nativeBridge.getMonitoringFX());
      const entries=await Promise.all(slots.map(async slot=>{
        const id=slot.instanceId??(slot.type==="builtin"?(await nativeBridge.getBuiltInPluginSchema({trackId:"master",chain,fxIndex:slot.index})).instanceId:undefined);
        return id?{id,trackId:"master",chain,index:slot.index,path:slot.pluginPath||slot.name,type:slot.type||"plugin"}:null;
      }));return entries.filter((slot):slot is NonNullable<typeof slot>=>slot!==null);
    })]);return entries.flat();
  };
  const capture=async()=>{
    const state=get(), owner=currentOwner(), epoch=getProjectEpoch();
    const data=parseValidatedProject(JSON.stringify(await captureSerializedProject(state,true),projectJsonReplacer));
    const instances=await fxInstances();
    if(epoch!==getProjectEpoch())throw new Error("The project changed while preserving its tab.");
    owner.snapshot={id:state.activeTabId,name:state.projectName,projectPath:state.projectPath,isModified:state.isModified,data,view:projectTabView(state)};
    owner.history=getActiveCommandManager();owner.lifetime=captureProjectLifetime();owner.local=localState(state);
    owner.fxInstances=instances;owner.fxAliases=retainProjectFXInstances(owner.fxAliases,instances,projectFXHistoryInstances([...owner.history.getUndoStack(),...owner.history.getRedoStack()],instances));activateProjectFXInstances(owner.fxAliases,instances);return owner;
  };
  const session=(active:string,documents:DocumentOwner[])=>{
    const saved:ProjectTabSession={version:1,activeTabId:active,documents:documents.map(owner=>owner.snapshot)};
    // Project data was sanitized at capture; the session also owns transient views.
    const json=JSON.stringify(saved);parseProjectTabSession(json);return json;
  };
  const visibleOwners=()=>get().projectTabs.map(tab=>{
    const owner=owners.get(tab.id);if(!owner)throw new Error("A retained tab has no document owner. Reopen its saved project before continuing.");return owner;
  });
  const checkpoint=async()=>{
    const json=session(get().activeTabId,visibleOwners());
    if(!await nativeBridge.saveProjectTabSession(json))throw new Error("Tab session checkpoint failed. Your open tabs remain in memory; use Save Tab Session before quitting.");
  };
  const begin=async()=>{
    if(recordingInProgress(get()))throw new Error("Finish recording before changing tabs.");
    set({projectTabBusy:true,projectTabRestoring:false,isProjectLoading:true,projectLoadingMessage:"Preserving project tab…",globalLocked:true,projectTabError:""});
    await drainProjectBridgeMutations();
    if(!await nativeBridge.flushAutomationEditorWrites())throw new Error("An editor write has not finished. Wait before changing tabs.");
    if(!await get().cancelAutomationPreview())throw new Error("Automation Preview could not be restored.");
    if(!await nativeBridge.closeAllPluginWindows())throw new Error("The previous project's plugin editors could not be closed.");
    await nativeBridge.panicMIDI();await nativeBridge.stopAllSlots();
    await flushBuiltInHostBypassHistory();retireProjectActivation();
    if(!await nativeBridge.setProjectDocumentContext(crypto.randomUUID(),true))throw new Error("The native audio graph could not be paused for a safe project switch.");
  };
  const finish=async()=>{
    // A failed rollback must stay silent until the user reopens a recovery copy.
    try {
      if(!get().projectRestoreError&&!await nativeBridge.setProjectDocumentContext(crypto.randomUUID(),false))
        set({projectRestoreError:"Project processing could not resume. Reopen a saved/recovery project before saving."});
    } catch(error) { set({projectRestoreError:`Project processing could not resume: ${String(error)}. Reopen a saved/recovery project before saving.`}); }
    finally { set({projectTabBusy:false,projectTabRestoring:false,isProjectLoading:false,projectLoadingMessage:"",globalLocked:false});metadata(); }
  };
  const load=async(owner:DocumentOwner, canReplace?:()=>boolean)=>{
    set({projectTabRestoring:true,isProjectLoading:true,projectLoadingMessage:"Restoring project tab…"});
    const snapshot=owner.snapshot;
    const data={...snapshot.data,monitorFXStageState:snapshot.data.monitorFXStageState??[]};
    const ok=await applyProjectDocument(JSON.stringify(data,projectJsonReplacer),"",{transaction:true,projectTab:true,projectPath:snapshot.projectPath,isModified:snapshot.isModified,canReplace},get,set);
    if(!ok)throw new Error(get().projectRestoreError||"The native project graph could not be restored.");
    set({isProjectLoading:true,projectLoadingMessage:"Activating project tab…"});
    await drainProjectBridgeMutations();
    const instances=await fxInstances();owner.fxAliases=remapProjectFXInstances(owner.fxAliases,owner.fxInstances,instances);owner.fxInstances=instances;
    const {currentTime=0,loop,...view}=snapshot.view;
    if(!await nativeBridge.setTransportPosition(currentTime))throw new Error("The saved tab position could not be restored.");
    set({...owner.local,...view,transport:{...get().transport,...loop,currentTime,isPlaying:false,isRecording:false},meterLevels:{},peakLevels:{},clippingStates:{},midiInputLevels:{},automatedParamValues:{}});
    activateProjectLifetime(owner.lifetime);activateProjectFXInstances(owner.fxAliases,instances);rebindPluginParameterManifestLifetime();activateCommandManager(owner.history);
  };
  const switchTo=async(target:DocumentOwner,removeId?:string,replacementOwners?:DocumentOwner[],onRollback?:()=>void)=>{
    const problem=projectTabsBlocked(get());if(problem)return fail(problem);
    const unchanged = watchProjectEdits(get);
    let before:DocumentOwner|undefined;
    try{
      await begin();
      // After a confirmed Close the departing tab is no longer retained.
      // Users must still be able to save and close an offline project.
      if (removeId !== get().activeTabId) {
        const {requireRestorableProject}=await import("../../services/linkedMediaRecovery");
        await requireRestorableProject(get());
      }
      before=await capture();
      const list=replacementOwners??get().projectTabs.map(tab=>tab.id===target.snapshot.id?target:owners.get(tab.id)!).filter(Boolean);
      if(!list.some(owner=>owner===target))list.push(target);
      const retained=list.filter(owner=>owner.snapshot.id!==removeId);
      session(target.snapshot.id,retained); // Bound and validate all documents before native teardown.
      if(!await nativeBridge.saveProjectToFile(before.snapshot.projectPath||"",JSON.stringify(before.snapshot.data,projectJsonReplacer),true,get().autoSaveMaxVersions,before.lifetime.recoveryDocumentId))throw new Error("The departing tab's recovery copy could not be written.");
      await load(target, unchanged);
      const retired=removeId?owners.get(removeId):replacementOwners?before:undefined;
      if(replacementOwners)owners.clear();
      for(const owner of retained)owners.set(owner.snapshot.id,owner);
      if(removeId)owners.delete(removeId);
      set({projectTabsEnabled:true,activeTabId:target.snapshot.id,projectTabs:retained.map(owner=>({id:owner.snapshot.id,name:owner.snapshot.name,isActive:owner===target,isModified:owner.snapshot.isModified,projectPath:owner.snapshot.projectPath}))});
      if(retired)await nativeBridge.dismissProjectRecovery(retired.lifetime.recoveryDocumentId,true).catch(()=>false);
      try{await checkpoint();}catch(error){fail(String(error));}
      return true;
    }catch(error){
      const reason=String(error);
      // Teardown retires the epoch. Never roll back to a stale snapshot
      // when a preflight check rejected the switch before that point.
      const changed = before && getProjectEpoch() !== before.lifetime.epoch;
      if(changed&&before){
        try{await load(before);set({projectRestoreError:""});onRollback?.();}
        catch(rollback){set({projectRestoreError:`${reason}. Previous-tab restoration also failed: ${String(rollback)}. Open the retained recovery copy before saving.`});}
      }
      return fail(reason+(changed&&!get().projectRestoreError?" The previous tab was restored.":""));
    }finally{await finish();}
  };
  const makeOwner=(snapshot:SavedProjectTab):DocumentOwner=>{
    const history=new CommandManager(50);history.deserialize(snapshot.data.undoHistory as Parameters<CommandManager["deserialize"]>[0]);
    return {snapshot,history,lifetime:createProjectLifetime(),local:localState(createFreshProjectDocumentState()),fxAliases:new Map()};
  };
  const newOwner=(name?:string)=>makeOwner({id:crypto.randomUUID(),name:name?.trim()||"Untitled Project",projectPath:null,isModified:false,
    data:{tracks:[],projectName:name?.trim()||"Untitled Project",projectPersistentId:crypto.randomUUID()},view:{scrollX:0,scrollY:0,pixelsPerSecond:50,currentTime:0}});
  const confirmPictureDraftLoss = async (ids: string[], allowDialog = true) => {
    const draftFor = (id: string) => id === get().activeTabId ? get().pictureDialogueDraft : owners.get(id)?.local.pictureDialogueDraft;
    const reviews = ids.map(id => ({ id, draft: draftFor(id) })).filter(({ draft }) => draft?.lines.length);
    if (!reviews.length) return true;
    if (!allowDialog) {
      get().showToast("Import or discard your picture dialogue drafts before restarting to update.", "error");
      return false;
    }
    const names = reviews.map(({ id, draft }) => {
      const name = id === get().activeTabId ? get().projectName : owners.get(id)?.snapshot.name;
      return `${name} (${draft!.clipName})`;
    });
    const discard = await appDialogs.confirm(`Discard the unimported picture dialogue in ${names.join(", ")}? Cancel to keep reviewing or import the cues before closing.`);
    return discard && reviews.every(({ id, draft }) => draftFor(id) === draft);
  };
  const closeInactive=async(id:string)=>{
    const problem=projectTabsBlocked(get());if(problem)return fail(problem);
    const owner=owners.get(id);if(!owner||id===get().activeTabId)return false;
    if (!await confirmPictureDraftLoss([id])) return false;
    try{
      await begin();await capture();const retained=visibleOwners().filter(item=>item!==owner);
      if(!await nativeBridge.saveProjectTabSession(session(get().activeTabId,retained)))throw new Error("The tab could not be closed safely because its session checkpoint failed.");
      owners.delete(id);set(state=>({projectTabs:state.projectTabs.filter(tab=>tab.id!==id)}));
      await nativeBridge.dismissProjectRecovery(owner.lifetime.recoveryDocumentId,true).catch(()=>false);return true;
    }catch(error){return fail(String(error));}finally{await finish();}
  };
  const closeApproved=async(id:string)=>{
    if(!get().projectTabs.some(tab=>tab.id===id))return false;
    const unchanged = watchProjectEdits(get);
    if (!await confirmPictureDraftLoss([id])) return false;
    if (!unchanged()) return changedDuringOperation();
    currentOwner();const others=get().projectTabs.filter(tab=>tab.id!==id), target=owners.get((others.find(tab=>tab.id===get().activeTabId)??others[others.length-1])?.id??"")??newOwner();
    return switchTo(target,id);
  };
  const promptRetained = (tabId: string, quitDiscardedTabIds?: readonly string[]) => {
    set({
      showUnsavedChangesDialog: true,
      pendingProjectAction: { type: "closeRetainedTab", tabId, ...(quitDiscardedTabIds && { quitDiscardedTabIds }) },
      pendingProjectActionLabel: (quitDiscardedTabIds ? "before closing OpenStudio" : "before closing this retained tab")
        + ". This tab could not be loaded. Save writes its last retained project state",
    });
    return true;
  };
  // A decision to discard belongs only to this chain of quit prompts. If a
  // switch fails, the next Quit must ask again, even for the same tab IDs.
  const continueQuit = async (discardedTabIds: readonly string[]) => {
    const problem = projectTabsBlocked(get());
    if (problem) return fail(problem);
    currentOwner();
    metadata();
    const dirty = get().projectTabs.find(tab => tab.isModified && !discardedTabIds.includes(tab.id));
    if (dirty) {
      if (dirty.id !== get().activeTabId) {
        const target = owners.get(dirty.id);
        if (!target) return fail("The requested tab is no longer available.");
        let rolledBack = false;
        if (!await switchTo(target, undefined, undefined, () => { rolledBack = true; })) {
          // Only a failed destination load with a successful rollback can
          // fall back to its retained snapshot. Never bypass a failed save.
          if (!rolledBack || get().projectRestoreError || owners.get(dirty.id) !== target) return false;
          return promptRetained(dirty.id, discardedTabIds);
        }
      }
      set({
        showUnsavedChangesDialog: true,
        pendingProjectAction: { type: "quitTabs", tabId: dirty.id, discardedTabIds },
        pendingProjectActionLabel: "before closing OpenStudio (each unsaved tab is checked)",
      });
      return true;
    }
    const unchanged = watchProjectEdits(get);
    if (!await confirmPictureDraftLoss(get().projectTabs.map(tab => tab.id))) return false;
    if (!unchanged()) return changedDuringOperation();
    try {
      await begin();
      await capture();
      const retained = visibleOwners().filter(owner => !discardedTabIds.includes(owner.snapshot.id));
      if (!retained.length) retained.push(newOwner());
      const active = retained.some(owner => owner.snapshot.id === get().activeTabId)
        ? get().activeTabId : retained[0].snapshot.id;
      if (!await nativeBridge.saveProjectTabSession(session(active, retained)))
        throw new Error("The tab session could not be saved before quitting.");
      if (!unchanged()) return changedDuringOperation();
      await nativeBridge.quitApplication();
      return true;
    } catch (error) {
      return fail(String(error));
    } finally {
      await finish();
    }
  };
  return {
    confirmPictureDraftLoss,
    runRenderQueueTransaction: async (source:string|null|(()=>Promise<string>), work:(captured:string)=>Promise<void>) => {
      const problem=projectTabsBlocked(get(),true);if(problem)throw new Error(problem);
      const unchanged = watchProjectEdits(get);
      const batch=beginRenderBatch(get);let before:DocumentOwner|undefined;
      try {
        await begin();
        const {requireRestorableProject}=await import("../../services/linkedMediaRecovery");
        await requireRestorableProject(get());
        before=await capture();
        const captured=JSON.stringify(before.snapshot.data,projectJsonReplacer);
        if(source!==null){
          if(!await nativeBridge.saveProjectToFile(before.snapshot.projectPath||"",captured,true,get().autoSaveMaxVersions,before.lifetime.recoveryDocumentId))
            throw new Error("The active project's recovery copy could not be saved; queue execution was stopped.");
          // A native prepare changes a pending job to rendering. Only consume it
          // once we own the graph and have a restorable copy of the active project.
          if (!unchanged()) throw new Error("The project changed before rendering. Review your edits and try again.");
          const json = typeof source === "function" ? await source() : source;
          await load(makeOwner({id:crypto.randomUUID(),name:"Queued render",projectPath:null,isModified:false,data:parseValidatedProject(json),view:{currentTime:0}}), unchanged);
          set({isProjectLoading:true,globalLocked:true,projectLoadingMessage:"Rendering captured project…"});
        }
        await work(captured);
      } finally {
        if(before && getProjectEpoch() !== before.lifetime.epoch){
          try{await load(before);set({projectRestoreError:""});}
          catch(error){set({projectRestoreError:`Queue restoration failed: ${String(error)}. Open the retained recovery copy before saving.`});}
        }
        try{await finish();}finally{batch.release();}
      }
      if(get().projectRestoreError)throw new Error(get().projectRestoreError);
    },
    addProjectTab:async(name?:string)=>{
      if(get().projectTabs.length>=MAX_PROJECT_TABS)return fail("Keep at most eight project tabs open. Close a tab before creating another.");
      currentOwner();return switchTo(newOwner(name));
    },
    switchProjectTab:async(id:string)=>{
      if(id===get().activeTabId)return true;
      currentOwner();const target=owners.get(id);return target&&get().projectTabs.some(tab=>tab.id===id)?switchTo(target):false;
    },
    openProjectTab:async(path?:string)=>{
      const problem=projectTabsBlocked(get());if(problem)return fail(problem);
      const activation = getProjectActivation();
      if(!path)path=await nativeBridge.showOpenDialog();if(!path)return false;
      if (activation !== getProjectActivation()) return changedDuringOperation();
      try{
        const initial = projectPathOwners(get);
        const already = await initial.find(path);
        if (!initial.current()) return changedDuringOperation();
        if (already) return get().switchProjectTab(already);
        if(get().projectTabs.length>=MAX_PROJECT_TABS)return fail("Close a tab before opening another project; the limit is eight.");
        const json = await nativeBridge.loadProjectFromFile(path);
        // Save As may have claimed the file while the read was outstanding.
        if (activation !== getProjectActivation()) return changedDuringOperation();
        if (!initial.current()) {
          const updated = projectPathOwners(get);
          const owner = await updated.find(path);
          if (!updated.current()) return changedDuringOperation();
          if (owner) return get().switchProjectTab(owner);
        }
        const blocked = projectTabsBlocked(get());
        if (blocked) return fail(blocked);
        const data=parseValidatedProject(json);
        currentOwner();return switchTo(makeOwner({id:crypto.randomUUID(),name:String(data.projectName||"Untitled Project"),projectPath:path,isModified:false,data,view:{scrollX:0,scrollY:0,pixelsPerSecond:50,currentTime:0}}));
      }catch(error){return fail(`Could not open project tab: ${String(error)}`);}
    },
    closeProjectTab:async(id:string)=>{
      const problem=projectTabsBlocked(get());if(problem)return fail(problem);
      if(!get().projectTabs.some(tab=>tab.id===id))return false;
      if(id!==get().activeTabId&&!await get().switchProjectTab(id)){
        if(get().projectRestoreError)return false;
        const retained=owners.get(id);if(!retained)return false;
        if(!retained.snapshot.isModified)return closeInactive(id);
        return promptRetained(id);
      }
      if(get().isModified){set({showUnsavedChangesDialog:true,pendingProjectAction:{type:"closeTab",tabId:id},pendingProjectActionLabel:"before closing this project tab"});return true;}
      return closeApproved(id);
    },
    saveProjectTabSession:async()=>{
      const problem=projectTabsBlocked(get());if(problem)return fail(problem);
      const unchanged = watchProjectEdits(get);
      try {
        await begin();
        await capture();
        await checkpoint();
        if (!unchanged()) return changedDuringOperation();
        set({projectTabsEnabled:true});
        get().showToast("Project tab session saved","success");
        return true;
      } catch(error){return fail(String(error));}finally{await finish();}
    },
    restoreProjectTabSession:async()=>{
      const problem=projectTabsBlocked(get());if(problem)return fail(problem);
      const activation = getProjectActivation();
      const unchanged = watchProjectEdits(get);
      const empty = () => get().projectTabs.length === 1 && !get().isModified && !get().projectPath && !get().tracks.length;
      if(!empty())return fail("Restore a tab session into a single empty project. Your open documents were kept.");
      try{
        const saved=parseProjectTabSession(await nativeBridge.readProjectTabSession());
        const current = () => activation === getProjectActivation() && empty() && unchanged();
        if (!current()) return changedDuringOperation();
        // Older sessions may contain multiple edits of the same file. Keep
        // every snapshot, but give only one tab permission to save in place.
        const claimed: string[] = [];
        let detached = false;
        for (const tab of saved.documents) {
          if (!tab.projectPath) continue;
          const conflict = await findProjectPathOwner(tab.projectPath, claimed);
          if (!current()) return changedDuringOperation();
          if (conflict === -1) claimed.push(tab.projectPath);
          else { tab.projectPath = null; detached = true; }
        }
        // A session is a checkpoint, not proof that its source project file is current.
        const documents=saved.documents.map(tab=>makeOwner({...tab,isModified:true})), target=documents.find(owner=>owner.snapshot.id===saved.activeTabId)!;
        currentOwner();
        const restored = await switchTo(target,undefined,documents);
        if (restored && detached)
          get().showToast("Multiple tabs used the same project file. Save the unsaved copies under new names.", "info");
        return restored;
      }catch(error){return fail(`Could not restore tab session: ${String(error)}`);}
    },
    requestQuitProjectTabs: () => continueQuit([]),
    resolveProjectTabUnsaved:async(choice:"save"|"discard"|"cancel")=>{
      const pending=get().pendingProjectAction;
      if(pending?.type!=="closeTab"&&pending?.type!=="closeRetainedTab"&&pending?.type!=="quitTabs")return false;
      if(choice==="cancel"){get().dismissUnsavedChangesDialog();return false;}
      if(recordingInProgress(get()))return fail("Finish recording before changing tabs.");
      if(pending.type!=="closeRetainedTab"&&pending.tabId!==get().activeTabId)return fail("The requested tab changed. Choose Close or Quit again.");
      if(pending.type==="closeRetainedTab"){
        const retained=owners.get(pending.tabId);if(!retained||pending.tabId===get().activeTabId)return fail("The retained tab changed. Choose Close again.");
        if(choice==="save"){
          if (projectSaveIsBusy()) return fail("Wait for the current save to finish before closing this tab.");
          const snapshot = retained.snapshot;
          let savedPath = snapshot.projectPath;
          const other = projectPathOwners(get, pending.tabId);
          const current = () => get().pendingProjectAction === pending && other.current()
            && owners.get(pending.tabId)?.snapshot === snapshot;
          const saved = await serializeProjectSave(async () => {
            try {
              if (!current()) return false;
              const path = snapshot.projectPath || await nativeBridge.showSaveDialog();
              if (!path || !current()) return false;
              const conflict = await other.find(path);
              if (!current()) return false;
              if (conflict) return fail("Choose a save path that is not owned by another open tab.");
              const options = other.paths.length ? [{ otherPaths: other.paths }] as const : [] as const;
              if (!await nativeBridge.saveProjectToFile(path, JSON.stringify(snapshot.data, projectJsonReplacer),
                false, get().autoSaveMaxVersions, retained.lifetime.recoveryDocumentId, ...options))
                return fail("The retained project could not be saved. Its tab was kept.");
              savedPath = path;
              return true;
            } catch (error) {
              return fail(`The retained project could not be saved: ${String(error)}`);
            }
          });
          if (!saved || !current()) return false;
          if (pending.quitDiscardedTabIds) {
            retained.snapshot = { ...snapshot, projectPath: savedPath, isModified: false };
            retained.lifetime.savepoint = undefined;
          }
        }
        if (get().pendingProjectAction !== pending) return false;
        get().dismissUnsavedChangesDialog();
        // Quit decisions remain provisional until the entire chain succeeds.
        // Cancel on a later tab must leave this one open too.
        if (pending.quitDiscardedTabIds) return continueQuit(choice === "discard"
          ? [...pending.quitDiscardedTabIds, pending.tabId] : pending.quitDiscardedTabIds);
        return closeInactive(pending.tabId);
      }
      if (choice === "save") {
        if (!await get().saveProject(!get().projectPath)) return false;
        if (get().pendingProjectAction !== pending || get().activeTabId !== pending.tabId) return false;
        if (get().isModified) return fail("There were new edits during Save. Save again before closing.");
      }
      get().dismissUnsavedChangesDialog();
      if (pending.type === "closeTab") return closeApproved(pending.tabId);
      return continueQuit(choice === "discard"
        ? [...pending.discardedTabIds, pending.tabId] : pending.discardedTabIds);
    },
  };
};
