import type { DAWActions, DAWState, RenderJob } from "../useDAWStore";
import { nativeBridge } from "../../services/NativeBridge";
import { appDialogs } from "../../services/appDialogs";
import { planDurableRender } from "../../utils/durableRenderPlan";

type State=DAWState & DAWActions;
type SetFn=(update:Partial<State>|((state:State)=>Partial<State>))=>void;
export function parseDurableRenderJobs(value:unknown):RenderJob[] {
  if(!Array.isArray(value)||value.length>8)throw new Error("Invalid native render queue.");
  const seen=new Set<string>();
  return value.map(raw=>{
    if(!raw||typeof raw!=="object"||typeof raw.id!=="string"||seen.has(raw.id)||raw.durable!==true||!raw.options||typeof raw.options!=="object"
      ||!["pending","rendering","done","error","interrupted","cancelled"].includes(raw.status)
      ||!Array.isArray(raw.completedFiles)||raw.completedFiles.some((path:unknown)=>typeof path!=="string")
      ||!Array.isArray(raw.warnings)||raw.warnings.some((text:unknown)=>typeof text!=="string")
      ||!Number.isInteger(raw.outputCount)||raw.outputCount<1||raw.outputCount>128)throw new Error("Invalid retained render job.");
    seen.add(raw.id);return raw as RenderJob;
  });
}
export const renderQueueActions=(set:SetFn,get:()=>State)=>{
  let busy=false,cancelRequested=false;
  const fail=(error:unknown)=>{const message=String(error);set({renderQueueError:message});get().showToast(message,"error");};
  const refresh=async()=>{
    const result=await nativeBridge.durableRenderQueue("list");
    set({renderQueue:parseDurableRenderJobs(result.jobs),renderQueueError:""});
  };
  const exclusive=async(work:()=>Promise<void>)=>{
    if(busy)return;busy=true;set({renderQueueBusy:true,renderQueueError:""});
    try{await work();}catch(error){fail(error);}finally{busy=false;set({renderQueueBusy:false});}
  };
  return {
    refreshRenderQueue:async()=>{if(!busy)await exclusive(refresh);},
    addToRenderQueue:async(options:RenderJob["options"])=>{
      if(busy)return false;let added=false;
      // Clone settings/selections before any awaited capture; the graph is locked below.
      const state=get(),snapshot=structuredClone({...options,metadata:options.metadata??state.renderMetadata,
        projectName:state.projectName,tracks:options.tracks??state.tracks.map(({id,name})=>({id,name})),
        regions:options.regions??state.regions,selectedTrackIds:options.selectedTrackIds??state.selectedTrackIds,
        selectedClipIds:options.selectedClipIds??state.selectedClipIds,selectedRegionIds:options.selectedRegionIds??state.selectedRegionIds,
        razorEdits:options.razorEdits??state.razorEdits,ditherType:options.ditherType??state.ditherType,
        secondaryOutputFormat:options.secondaryOutputFormat??state.secondaryOutputFormat});
      await exclusive(async()=>{
        const plans=planDurableRender(snapshot,state);
        await get().runRenderQueueTransaction(null,async json=>{
          await nativeBridge.durableRenderQueue("enqueue",{id:crypto.randomUUID(),json,sourceProject:state.projectPath||"",options:snapshot,plans});
          added=true;
        });
        await refresh();
        set({showRenderQueue:true});
      });return added;
    },
    removeFromRenderQueue:async(id:string)=>exclusive(async()=>{await nativeBridge.durableRenderQueue("remove",{id});await refresh();}),
    clearRenderQueue:async()=>exclusive(async()=>{
      await refresh();for(const job of get().renderQueue){if(job.status==="rendering")throw new Error("Cancel the running render first.");await nativeBridge.durableRenderQueue("remove",{id:job.id});}await refresh();
    }),
    retryRenderQueueJob:async(id:string)=>exclusive(async()=>{await nativeBridge.durableRenderQueue("retry",{id});await refresh();}),
    cancelRenderQueueJob:async(id:string)=>{
      if(busy&&get().renderQueue.some(job=>job.id===id&&job.status==="rendering")){
        cancelRequested=true;try{await nativeBridge.cancelDurableRender();set({projectLoadingMessage:"Cancelling render and restoring your project…"});}catch(error){fail(error);}return;
      }
      await exclusive(async()=>{await nativeBridge.durableRenderQueue("cancel",{id});await refresh();});
    },
    executeRenderQueue:async()=>exclusive(async()=>{
      await refresh();const jobs=get().renderQueue.filter(job=>job.status==="pending");if(!jobs.length)return;
      const warnings=[...new Set(jobs.flatMap(job=>job.warnings??[]))];
      if(warnings.length&&!await appDialogs.confirm(`Review external dependencies before rendering:\n\n${warnings.join("\n\n")}\n\nContinue with these unchanged resources?`))return;
      cancelRequested=false;
      const {requireRestorableProject}=await import("../../services/linkedMediaRecovery");
      for(const job of jobs){
        if(cancelRequested||get().projectRestoreError)break;
        // Prepare changes a durable job to rendering. Do not consume a saved
        // job when the active project cannot be put back afterwards.
        await requireRestorableProject(get());
        let preparing = false, finished = false, groups = 0;
        try{
          await get().runRenderQueueTransaction(async () => {
            preparing = true;
            const prepared=await nativeBridge.durableRenderQueue("prepare",{id:job.id});
            if(typeof prepared.json!=="string")throw new Error("The captured project could not be read.");
            const preparedJob=parseDurableRenderJobs([prepared.job])[0];
            set(state=>({renderQueue:state.renderQueue.map(item=>item.id===job.id?preparedJob:item)}));
            groups=(preparedJob.outputCount??1)/(job.options.secondaryOutputEnabled?2:1);
            return prepared.json;
          },async()=>{
            for(let index=0;index<groups;index++){
              if(cancelRequested)throw new Error("Render cancelled.");
              await nativeBridge.durableRenderQueue("render",{id:job.id,index});
              const result=await nativeBridge.durableRenderQueue("list");set({renderQueue:parseDurableRenderJobs(result.jobs)});
            }
            if(cancelRequested)throw new Error("Render cancelled.");
            await nativeBridge.durableRenderQueue("finish",{id:job.id});
            finished = true;
          });
        }catch(error){
          // An active-session blocker belongs to the queue, not to any job.
          // Likewise a failed restore must not rewrite a completed export.
          if (!preparing || finished) {
            if (finished) await refresh();
            throw error;
          }
          try{await nativeBridge.durableRenderQueue("fail",{id:job.id,error:String(error)});}catch(journalError){fail(`${String(error)}. Queue checkpoint also failed: ${String(journalError)}. Retained files will be reviewed on restart.`);}
        }
        await refresh();
      }
      set({showRenderQueue:true});
    }),
    toggleRenderQueue:()=>set(state=>({showRenderQueue:!state.showRenderQueue})),
  };
};
