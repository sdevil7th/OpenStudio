import { useMemo, useRef, useState } from "react";
import { useShallow } from "zustand/shallow";
import { useDAWStore } from "../store/useDAWStore";
import { getRegisteredActionAvailability, getRegisteredActions } from "../store/actionRegistry";
import { CUSTOM_ACTION_STEP_IDS, MAX_CUSTOM_ACTION_STEPS, customActionProblem } from "../utils/customActions";
import { getActiveShortcutContext } from "../utils/shortcutContext";
import { Modal, Button, Input } from "./ui";

export function CustomActionsEditor({isOpen,onClose}: {isOpen:boolean;onClose:()=>void}) {
  const {customActions,historyBusy} = useDAWStore(useShallow(s=>({customActions:s.customActions,historyBusy:s.historyBusy})));
  const origin = useRef(getActiveShortcutContext());
  useDAWStore(useShallow(s=>[s.tracks,s.selectedClipIds,s.globalLocked,s.lockSettings,s.transport.isPlaying,s.transport.isRecording]));
  const [selectedId,setSelectedId] = useState("");
  const [name,setName] = useState("");
  const [steps,setSteps] = useState<string[]>([]);
  const [nextStep,setNextStep] = useState("edit.duplicateClips");
  const catalog = useMemo(()=>getRegisteredActions().filter(action=>CUSTOM_ACTION_STEP_IDS.has(action.id)),[]);
  const selected = customActions.find(action=>action.id===selectedId);
  const problem = customActionProblem({name,steps});
  const dirty = !selected || selected.name!==name.trim() || JSON.stringify(selected.steps)!==JSON.stringify(steps);
  const availability = getRegisteredActionAvailability(`custom.${selectedId}`,origin.current);
  const load = (id: string) => {
    const action=customActions.find(item=>item.id===id);setSelectedId(id);setName(action?.name??"");setSteps([...(action?.steps??[])]);
  };
  const move = (index:number,delta:number) => setSteps(old=>{const result=[...old];[result[index],result[index+delta]]=[result[index+delta],result[index]];return result;});
  const save = () => {
    const store=useDAWStore.getState();
    if (selected ? store.updateCustomAction(selectedId,name,steps) : store.addCustomAction(name,steps)) {
      if (!selected) { const actions=useDAWStore.getState().customActions;setSelectedId(actions[actions.length-1].id); }
    }
  };
  return <Modal isOpen={isOpen} onClose={onClose} title="Custom Actions" size="lg">
    <div className="flex min-w-0 flex-col gap-4 text-sm text-daw-text">
      <p className="text-xs text-daw-text-muted">Run 1–{MAX_CUSTOM_ACTION_STEPS} arrangement edits in order with one Undo. Playback must be stopped. A failed step rolls back completed steps. Commands with dialogs, scripts, transport or project replacement are excluded.</p>
      <div className="flex flex-col gap-2">
        <label className="flex min-w-0 flex-1 flex-col gap-1">Saved custom action
          <select aria-label="Saved custom action" value={selectedId} onChange={event=>load(event.target.value)} className="h-9 min-w-0 rounded border border-daw-border bg-daw-dark px-2 focus-visible:outline focus-visible:outline-daw-accent">
            <option value="">New custom action</option>{customActions.map(action=><option key={action.id} value={action.id}>{action.name}</option>)}
          </select>
        </label>
        <div className="flex flex-wrap gap-2">
          <Button onClick={()=>load("")}>New</Button>
          <Button disabled={!selected||historyBusy} onClick={()=>{if(useDAWStore.getState().removeCustomAction(selectedId))load("");}}>Delete saved action</Button>
        </div>
      </div>
      <Input label="Custom action name" aria-label="Custom action name" value={name} maxLength={80} onChange={event=>setName(event.target.value)} fullWidth inputClassName="min-w-0" />
      <ol aria-label="Ordered steps" className="flex max-h-[35dvh] flex-col gap-2 overflow-y-auto empty:hidden">
        {steps.map((id,index)=><li key={index} className="flex min-w-0 flex-wrap items-center gap-2 rounded border border-daw-border p-2">
          <span className="min-w-0 flex-1 break-words">{index+1}. {catalog.find(action=>action.id===id)?.name??`Unavailable: ${id}`}</span>
          <div className="flex shrink-0 gap-1">
            <Button size="sm" aria-label={`Move step ${index+1} up`} disabled={index===0} onClick={()=>move(index,-1)}>↑</Button>
            <Button size="sm" aria-label={`Move step ${index+1} down`} disabled={index===steps.length-1} onClick={()=>move(index,1)}>↓</Button>
            <Button size="sm" aria-label={`Remove step ${index+1}`} onClick={()=>setSteps(old=>old.filter((_,i)=>i!==index))}>Remove</Button>
          </div>
        </li>)}
      </ol>
      <div className="flex flex-wrap items-end gap-2">
        <label className="flex min-w-0 flex-1 flex-col gap-1">Command to add
          <select aria-label="Command to add" value={nextStep} onChange={event=>setNextStep(event.target.value)} className="h-9 min-w-0 rounded border border-daw-border bg-daw-dark px-2 focus-visible:outline focus-visible:outline-daw-accent">
            {catalog.map(action=><option key={action.id} value={action.id}>{action.name}</option>)}
          </select>
        </label>
        <Button disabled={steps.length>=MAX_CUSTOM_ACTION_STEPS} onClick={()=>setSteps(old=>[...old,nextStep])}>Add step</Button>
      </div>
      {problem&&<p role="status" className="text-xs text-daw-text-muted">{problem}</p>}
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" disabled={!!problem||!dirty||historyBusy} onClick={save}>Save custom action</Button>
        <Button disabled={!selected||dirty||!!problem||historyBusy||!availability.enabled} title={dirty?"Save the draft before running.":availability.reason||"Run on the current arrangement selection."} onClick={()=>void useDAWStore.getState().executeCustomAction(selectedId,origin.current)}>Run saved action</Button>
      </div>
      <p className="text-xs text-daw-text-muted">Saved actions appear in the Command Palette and Toolbar Editor. Assign a key in Keyboard, Mouse &amp; Trackpad. Saving, deleting or editing a sequence changes preferences; Undo applies to its project edits.</p>
    </div>
  </Modal>;
}
