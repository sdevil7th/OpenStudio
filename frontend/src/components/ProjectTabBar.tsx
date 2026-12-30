import { X, Plus, FolderOpen, Save, RotateCcw } from "lucide-react";
import { useDAWStore } from "../store/useDAWStore";
import { useShallow } from "zustand/shallow";
import { useContextMenu } from "./ContextMenu";

export function ProjectTabBar() {
  const state=useDAWStore(useShallow(s=>({tabs:s.projectTabs,active:s.activeTabId,name:s.projectName,dirty:s.isModified,path:s.projectPath,
    busy:s.projectTabBusy||s.isProjectLoading||s.historyBusy,playing:s.transport.isPlaying,recording:s.transport.isRecording,error:s.projectTabError,dialog:s.showUnsavedChangesDialog})));
  const {showContextMenu,ContextMenuComponent}=useContextMenu();
  const disabled=state.busy||state.playing||state.recording||state.dialog;
  const actions=()=>useDAWStore.getState();
  return <>
    <div className="shrink-0 border-b border-daw-border bg-daw-panel" aria-busy={state.busy}>
      <div className="flex min-h-8 items-center gap-1 overflow-x-auto px-1" role="tablist" aria-label="Project tabs">
        {state.tabs.map(tab=>{
          const active=tab.id===state.active, name=active?state.name:tab.name, dirty=active?state.dirty:tab.isModified, path=active?state.path:tab.projectPath;
          return <div key={tab.id} className="flex shrink-0 items-center gap-0.5 rounded border border-daw-border focus-within:ring-1 focus-within:ring-daw-accent"
            onContextMenu={e=>showContextMenu(e,[{label:"Close Tab",disabled,onClick:()=>{void actions().closeProjectTab(tab.id);}},
              {label:"New Project Tab",disabled:disabled||state.tabs.length>=8,onClick:()=>{void actions().addProjectTab();}},
              {label:"Open Project in New Tab…",disabled,onClick:()=>{void actions().openProjectTab();}}])}>
            <button type="button" role="tab" aria-selected={active} aria-label={`${name}${dirty?" (unsaved)":""}`} disabled={disabled}
              className={`max-w-48 truncate rounded px-2 py-1 text-xs focus-visible:outline-2 focus-visible:outline-daw-accent disabled:cursor-wait ${active?"bg-daw-accent/20 text-daw-text":"text-daw-text-muted hover:bg-daw-dark"}`}
              tabIndex={active?0:-1}
              onKeyDown={event=>{
                if(!["ArrowLeft","ArrowRight","Home","End"].includes(event.key)||disabled)return;
                event.preventDefault();const index=state.tabs.findIndex(item=>item.id===tab.id), count=state.tabs.length;
                const next=event.key==="Home"?0:event.key==="End"?count-1:(index+(event.key==="ArrowRight"?1:count-1))%count;
                const host=event.currentTarget.closest('[role="tablist"]');
                void actions().switchProjectTab(state.tabs[next].id).then(ok=>{if(ok)requestAnimationFrame(()=>host?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus());});
              }}
              title={`${name}${path?`\n${path}`:"\nNot saved to a project file"}${dirty?"\nUnsaved changes":""}`} onClick={()=>{void actions().switchProjectTab(tab.id);}}>{dirty?"● ":""}{name}</button>
            <button type="button" aria-label={`Close ${name} tab`} disabled={disabled} onClick={()=>{void actions().closeProjectTab(tab.id);}}
              className="rounded p-1 text-daw-text-muted hover:bg-daw-dark focus-visible:outline-2 focus-visible:outline-daw-accent disabled:opacity-40"><X size={12}/></button>
          </div>;
        })}
        <button type="button" aria-label="New project tab" title="New project tab" disabled={disabled||state.tabs.length>=8} onClick={()=>{void actions().addProjectTab();}} className="shrink-0 rounded p-1.5 text-daw-text-muted hover:bg-daw-dark focus-visible:outline-2 focus-visible:outline-daw-accent disabled:opacity-40"><Plus size={15}/></button>
        <button type="button" aria-label="Open project in new tab" title="Open project in new tab" disabled={disabled} onClick={()=>{void actions().openProjectTab();}} className="shrink-0 rounded p-1.5 text-daw-text-muted hover:bg-daw-dark focus-visible:outline-2 focus-visible:outline-daw-accent disabled:opacity-40"><FolderOpen size={15}/></button>
        <button type="button" aria-label="Save tab session" title="Save tab session (project snapshots and tab order)" disabled={disabled} onClick={()=>{void actions().saveProjectTabSession();}} className="shrink-0 rounded p-1.5 text-daw-text-muted hover:bg-daw-dark focus-visible:outline-2 focus-visible:outline-daw-accent disabled:opacity-40"><Save size={15}/></button>
        <button type="button" aria-label="Restore tab session" title="Restore tab session into an empty project" disabled={disabled} onClick={()=>{void actions().restoreProjectTabSession();}} className="shrink-0 rounded p-1.5 text-daw-text-muted hover:bg-daw-dark focus-visible:outline-2 focus-visible:outline-daw-accent disabled:opacity-40"><RotateCcw size={15}/></button>
      </div>
      {state.busy&&<p role="status" className="px-2 pb-1 text-xs text-daw-text-muted">Switching project…</p>}
      {state.error&&<p role="alert" className="max-h-20 overflow-y-auto px-2 pb-1 text-xs text-daw-record">{state.error}</p>}
    </div>
    {ContextMenuComponent}
  </>;
}
