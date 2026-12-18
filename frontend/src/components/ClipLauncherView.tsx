import { useRef, useState, type KeyboardEvent } from "react";
import { useShallow } from "zustand/shallow";
import { useDAWStore } from "../store/useDAWStore";
import { nativeBridge } from "../services/NativeBridge";
import { getProjectEpoch } from "../utils/projectLifetime";
import { LAUNCH_QUANTIZE, type LauncherSlot } from "../utils/clipLauncher";
import { Button, Input, NativeSelect } from "./ui";

function NumberEdit({ label, value, min, max, step=1, change }: {label:string;value:number;min:number;max:number;step?:number;change:(value:number)=>void}) {
 const [draft,setDraft]=useState(String(value)); const previous=useRef(value);
 if(previous.current!==value){previous.current=value;setDraft(String(value));}
 return <Input label={label} aria-label={label} type="number" min={min} max={max} step={step} value={draft} className="w-24" onChange={e=>setDraft(e.target.value)} onBlur={()=>{const n=Number(draft);if(draft.trim()&&(step!==1||Number.isInteger(n))&&n>=min&&n<=max&&n!==value)change(n);setDraft(String(value));}} onKeyDown={e=>{if(e.key==="Enter")e.currentTarget.blur();}}/>;
}
export function ClipLauncherView() {
 const s=useDAWStore(useShallow(state=>({tracks:state.tracks,doc:state.clipLauncher,runtime:state.launcherRuntime,locked:state.globalLocked||state.lockSettings.items||state.transport.isRecording,
  trigger:state.triggerSlot,stop:state.stopSlot,scene:state.triggerScene,stopAll:state.stopAllSlots,stopTrack:state.stopLauncherTrack,load:state.setSlotClip,copy:state.copySelectedClipToLauncher,clear:state.clearSlot,
  resize:state.resizeClipLauncher,assign:state.assignLauncherTrack,edit:state.editLauncherSlot,rename:state.renameLauncherScene,quantize:state.setClipLauncherQuantize,close:state.toggleClipLauncher,
  capture:state.startLauncherCapture,finish:state.finishLauncherCapture,insert:state.insertLauncherCapture,discard:state.discardLauncherCapture,canUndo:state.canUndo,canRedo:state.canRedo,
 })));
 const [selected,setSelected]=useState({lane:0,scene:0}),[localError,setLocalError]=useState(""),[partial,setPartial]=useState(false),[pending,setPending]=useState(false);
 const [sceneName,setSceneName]=useState(""); const grid=useRef<HTMLDivElement>(null);
 const l=Math.min(selected.lane,Math.max(0,s.doc.numTracks-1)),c=Math.min(selected.scene,s.doc.numSlots-1),slot=s.doc.slots[l]?.[c];
 const selectedTrack=s.tracks.find(track=>track.id===s.doc.trackIds[l]);
 const status=s.runtime.slots.find(status=>status.trackIndex===l&&status.slotIndex===c&&status.clipId===slot?.id);
 const browse=async(lane:number,scene:number)=>{
  const epoch=getProjectEpoch(),document=useDAWStore.getState().clipLauncher;setPending(true);setLocalError("");
  try{const path=await nativeBridge.browseForFile("Choose launcher audio","*.wav;*.aiff;*.aif;*.flac;*.ogg;*.mp3");if(!path)return;
   const info=await nativeBridge.importMediaFile(path);if(epoch!==getProjectEpoch()||useDAWStore.getState().clipLauncher!==document)return;
   if(!info||!Number.isFinite(info.duration)||info.duration<.01)throw new Error("Choose a readable audio file at least 10 ms long.");
   s.load(lane,scene,path,path.split(/[/\\]/).pop()||"Audio",info.duration);
  }catch(e){setLocalError(String(e));}finally{setPending(false);}
 };
 const navigate=(e:KeyboardEvent<HTMLButtonElement>,lane:number,scene:number)=>{
  const movement:Record<string,[number,number]>={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]};const delta=movement[e.key];if(!delta)return;
  e.preventDefault();e.stopPropagation();const a=Math.max(0,Math.min(s.doc.numTracks-1,lane+delta[0])),b=Math.max(0,Math.min(s.doc.numSlots-1,scene+delta[1]));setSelected({lane:a,scene:b});grid.current?.querySelector<HTMLButtonElement>(`[data-launcher-cell="${a}-${b}"]`)?.focus();
 };
 const addTrack=()=>{
  const id=crypto.randomUUID(),state=useDAWStore.getState();state.addTrack({id,name:"Launcher audio",type:"audio"});
  if(!s.doc.numTracks)s.resize(1,s.doc.numSlots);s.assign(s.doc.numTracks?l:0,id);
 };
 return <section className="flex h-full min-w-0 flex-col overflow-y-auto bg-daw-dark text-sm" aria-label="Clip launcher">
  <div className="sticky top-0 z-20 flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-daw-border bg-daw-panel p-2">
   <h2 className="font-semibold">Session · Clip launcher</h2>
   <div className="flex flex-wrap items-end gap-2">
    <NativeSelect label="Launch quantize" value={s.doc.quantize} disabled={s.locked} onChange={value=>s.quantize(String(value))} options={LAUNCH_QUANTIZE.map(value=>({value,label:value==="none"?"Immediate":value==="1/4"?"Quarter bar":value==="1/2"?"Half bar":value.replace("bar"," bar")}))}/>
    <Button onClick={()=>void s.stopAll()} variant="danger">Stop all / arrangement</Button>
    <Button onClick={s.close} aria-label="Close clip launcher">Close</Button>
   </div>
  </div>
  <div className="flex min-w-0 flex-col gap-3 p-3">
   <p className="text-xs text-daw-text-secondary">Audio slots replace arrangement audio on their destination while active, through normal track FX and routing. Scenes stop lanes with empty slots. Closing this panel keeps playback running.</p>
   <div className="flex flex-wrap items-end gap-2">
    <NumberEdit label="Launcher lanes" value={s.doc.numTracks} min={0} max={32} change={n=>s.resize(n,s.doc.numSlots)}/>
    <NumberEdit label="Launcher scenes" value={s.doc.numSlots} min={1} max={32} change={n=>s.resize(s.doc.numTracks,n)}/>
    <Button disabled={s.locked||s.doc.numTracks>=32} onClick={()=>s.resize(s.doc.numTracks+1,s.doc.numSlots)}>Add lane</Button>
    <Button disabled={s.locked} onClick={addTrack}>Add audio track</Button>
    <Button disabled={!s.canUndo||s.locked} onClick={()=>useDAWStore.getState().undo()}>Undo</Button><Button disabled={!s.canRedo||s.locked} onClick={()=>useDAWStore.getState().redo()}>Redo</Button>
    <Button disabled={s.locked} onClick={()=>useDAWStore.setState(state=>({launcherRuntime:{...state.launcherRuntime,retry:state.launcherRuntime.retry+1}}))}>Retry sources</Button>
   </div>
   <div ref={grid} className="max-h-[55vh] min-h-24 overflow-auto rounded border border-daw-border" tabIndex={0} aria-label="Launcher grid, scroll for lanes and scenes">
    {s.doc.numTracks===0?<p className="p-3">Add a lane, copy an arrangement audio or MIDI clip, then choose its matching destination. Add audio track creates an audio lane and track.</p>:<table className="w-max border-collapse text-xs">
     <caption className="sr-only">Scene rows and destination lanes. Arrow keys move between slots; Enter launches or stops a slot.</caption>
     <thead className="sticky top-0 z-10 bg-daw-panel"><tr><th scope="col" className="sticky left-0 min-w-32 bg-daw-panel p-2">Scene</th>{s.doc.trackIds.map((id,i)=>{const track=s.tracks.find(t=>t.id===id);const midi=s.doc.slots[i]?.some(slot=>slot?.kind==="midi");const audio=s.tracks.filter(t=>!t.frozen&&(midi?["midi","instrument"].includes(t.type):t.type==="audio"&&!t.midiClips.length));return <th key={i} scope="col" className="min-w-48 border-l border-daw-border p-2">
      <NativeSelect label={`Lane ${i+1} destination`} value={id??""} disabled={s.locked} onChange={value=>s.assign(i,String(value)||null)} options={[{value:"",label:midi?"Choose MIDI/instrument track":"Choose audio track"},...(id&&!audio.some(t=>t.id===id)?[{value:id,label:`${track?.name??"Missing track"} · unavailable`}]:[]),...audio.map(t=>({value:t.id,label:t.name}))]}/>
      <Button size="sm" onClick={()=>void s.stopTrack(i)}>Stop lane {i+1}</Button>
     </th>;})}</tr></thead>
     <tbody>{s.doc.sceneNames.map((name,j)=><tr key={j}><th scope="row" className="sticky left-0 z-1 border-t border-daw-border bg-daw-panel p-1">
      <Button size="sm" disabled={s.locked||!s.runtime.ready} onClick={()=>void s.scene(j)} aria-label={`Launch ${name}`}>▶ {name}</Button>
     </th>{s.doc.slots.map((row,i)=>{const value=row[j],native=s.runtime.slots.find(n=>n.trackIndex===i&&n.slotIndex===j&&n.clipId===value?.id),active=native?.state==="playing",queued=native?.state==="queued";
      return <td key={i} className="border-l border-t border-daw-border p-1"><button type="button" data-launcher-cell={`${i}-${j}`} tabIndex={l===i&&c===j?0:-1}
       aria-label={`${value?active?"Stop":"Launch":"Load"} lane ${i+1} scene ${j+1}${value?` · ${value.clip.name}`:""}`} aria-pressed={active||queued} disabled={pending}
       onFocus={()=>setSelected({lane:i,scene:j})} onKeyDown={e=>navigate(e,i,j)} onClick={()=>{setSelected({lane:i,scene:j});if(s.locked)return;if(native?.error){setLocalError(native.error);return;}if(value&&!s.runtime.ready)return;if(!value)void browse(i,j);else if(active||queued)void s.stop(i,j);else void s.trigger(i,j);}}
       className={`flex min-h-16 w-48 flex-col justify-center gap-1 rounded border px-2 text-left focus-visible:outline-2 focus-visible:outline-white ${active?"border-green-500 bg-green-900/40":queued?"border-amber-400 bg-amber-900/30":native?.state==="error"?"border-red-500":"border-daw-border bg-daw-panel"} ${l===i&&c===j?"ring-1 ring-daw-accent":""}`}>
       <span className="block w-full truncate">{value?value.clip.name:"＋ Load audio"}</span><span className="text-[10px] text-daw-text-secondary">{native?.error?"Source unavailable":value?`${native?.preparing?"Priming":native?.stopQueued?"Stop queued":native?.state??"Preparing"} · ${native?.position?.toFixed(2)??"0.00"} ${value.kind === "midi" ? "beats" : "s"}`:"Empty slot"}</span>
      </button></td>;
     })}</tr>)}</tbody></table>}
   </div>
   <div className="flex flex-wrap items-end gap-2" aria-label="Selected launcher slot">
    <span className="pb-2">Selected: lane {l+1}, scene {c+1}</span>
    <Button disabled={s.locked||pending||!s.doc.numTracks} onClick={()=>void browse(l,c)}>Load selected slot</Button>
    <Button disabled={s.locked||!s.doc.numTracks} onClick={()=>s.copy(l,c)}>Copy selected arrangement clip</Button>
    <Button disabled={s.locked||!slot} onClick={()=>s.clear(l,c)}>Clear selected slot</Button>
    {slot&&<><NativeSelect label="Slot mode" value={slot.mode} disabled={s.locked||!!slot.stretch} onChange={value=>s.edit(l,c,{mode:String(value) as LauncherSlot["mode"]})} options={slot.kind === "midi" ? [{value:"oneShot",label:"One shot"},{value:"loop",label:"Loop"}] : [{value:"oneShot",label:"One shot"},{value:"loop",label:"Loop"},{value:"toggle",label:"Toggle (retrigger stops)"}]}/>
     <NativeSelect label="Follow action" value={slot.follow} disabled={s.locked||slot.kind==="midi"||!!slot.stretch} onChange={value=>s.edit(l,c,{follow:String(value) as LauncherSlot["follow"]})} options={["none","next","previous","random","stop"].map(value=>({value,label:value}))}/>
     {slot.kind!=="midi"&&<NumberEdit label="Follow quarter beats" value={slot.followBeats} min={1} max={4096} change={followBeats=>s.edit(l,c,{followBeats})}/>}
     {slot.kind!=="midi"&&<>
      <NativeSelect label="Audio timing" value={slot.stretch?"tempo":"source"} disabled={s.locked} onChange={value=>s.edit(l,c,value==="tempo"?{stretch:{mode:"tempo",beats:4,downbeatSeconds:0},mode:"loop",follow:"none"}:{stretch:undefined})}
        options={[{value:"source",label:"Source speed"},{value:"tempo",label:"Tempo stretch (experimental · one slot)"}]}/>
      {slot.stretch&&<><NumberEdit label="Loop quarter beats" value={slot.stretch.beats} min={1} max={64} change={beats=>s.edit(l,c,{stretch:{...slot.stretch!,beats}})}/>
       <NumberEdit label="Downbeat source seconds" value={slot.stretch.downbeatSeconds} min={0} max={Math.max(0,slot.clip.duration-.000001)} step={.001} change={downbeatSeconds=>s.edit(l,c,{stretch:{...slot.stretch!,downbeatSeconds}})}/>
       <p role="status" className="max-w-lg text-xs text-amber-200">Experimental: one lane/slot, 48 kHz output, 0.1–8 s loops, 0.5–2× input/output rate. Launch prepares for at least 250 ms before quantization. Tempo markers work; live tempo-map edits stop this prototype. Capture at most 30 s. Sound quality awaits audition.</p>
       {!!status?.stretchLatencySamples&&<span className="text-xs">Prepared DSP lookahead: {(status.stretchLatencySamples/48).toFixed(1)} ms · PCM payload: {((status.stretchPayloadBytes??0)/1048576).toFixed(1)} MiB</span>}
      </>}
     </>}
     <Button disabled={s.locked||!s.runtime.ready||status?.state==="error"} onClick={()=>void s.trigger(l,c)}>Launch selected slot</Button><Button onClick={()=>void s.stop(l,c)}>Stop selected slot</Button></>}
   </div>
   {s.runtime.captureError&&<p role="alert" className="text-red-300">{s.runtime.captureError}</p>}
   {status?.error&&<p role="alert" className="text-red-300">{status.error}</p>}
   <div className="flex flex-wrap items-end gap-2">
    <Input label="Selected scene name" aria-label="Selected scene name" value={sceneName} placeholder={s.doc.sceneNames[c]} maxLength={80} className="w-48" onChange={e=>setSceneName(e.target.value)}/>
    <Button disabled={s.locked||!sceneName.trim()} onClick={()=>{s.rename(c,sceneName);setSceneName("");}}>Rename scene</Button>
    <Button disabled={s.locked||!s.runtime.ready||!!s.runtime.captureId} onClick={()=>void s.capture()}>Capture performance</Button>
    <Button disabled={!s.runtime.captureId||s.runtime.captureReady} onClick={()=>void s.finish()}>Finish capture / stop clips</Button>
    <Button disabled={s.locked||!s.runtime.captureReady||s.runtime.captureOverflow&&!partial||!!s.runtime.captureError} onClick={()=>void s.insert(partial)}>Insert captured arrangement</Button>
    <Button disabled={!s.runtime.captureReady} onClick={()=>void s.discard()}>Discard captured take</Button>
   </div>
   {s.runtime.captureOverflow&&<label className="flex items-center gap-2 text-amber-200"><input type="checkbox" checked={partial} onChange={e=>setPartial(e.target.checked)}/>Allow insertion of the retained partial take (4096-interval capture limit reached)</label>}
   <p role="status" aria-live="polite">{s.runtime.loading?"Preparing launcher sources…":s.runtime.capturing?`Capturing performance · ${s.runtime.captureRows} completed intervals`:s.runtime.captureReady?`Captured take ready · ${s.runtime.captureRows} intervals`:s.runtime.ready?"Launcher ready":"Launcher is not ready"}</p>
   {(s.runtime.error||localError)&&<p role="alert" className="text-red-300">{s.runtime.error||localError}</p>}
   <p className="text-xs text-daw-text-secondary">Slot/destination edits stop active launches. Audio defaults to source speed; the experimental one-slot tempo loop is opt-in. Quarter/half/bar timing uses the project meter; follow timing uses quarter-note beats. Capture replaces ordinary arrangement audio only in performed ranges, preserving surrounding audio with one Undo. Insert the take before changing projects; uncommitted capture is session-only. Copy an arrangement MIDI clip into a MIDI/instrument lane for loop/one-shot launching. MIDI capture adds clips alongside the arrangement; shared MIDI 1 keys/pedals release after both owners finish. Source MIDI modifiers are baked into the snapshot; later modifier edits do not change it. MIDI follows, gate/legato, ARA and production multi-slot stretching remain outside this slice. MIDI-enabled grids require an unchanged tempo map during capture.</p>
   {selectedTrack?.frozen&&<p role="status">Unfreeze the destination before launching or capturing.</p>}
  </div>
 </section>;
}
