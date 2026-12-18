import { useDAWStore } from "../store/useDAWStore";
import { commandManager } from "../store/commands";
import { nativeBridge } from "./NativeBridge";
import { productionLibrary, cancelProductionTask, runProductionTask, useProductionJob } from "./productionJobs";
import { beginRenderBatch } from "../utils/renderBatch";
import { getProjectActivation } from "../utils/projectLifetime";
import { prepareForManualRender } from "../utils/renderPreparation";
import { planVideoExport, type VideoExportOptions } from "../utils/videoExport";

import { deliveryAudio } from "../utils/dialoguePlacement";
type ProjectState=ReturnType<typeof useDAWStore.getState>;
export function exportVideo(options:VideoExportOptions){
  return renderSelection("videoExport",s=>planVideoExport(s.tracks,s.productionDocument.cues,options,s.productionDocument.voices));
}
export function previewDub(mode:"original"|"dialogue"|"mix",locale:string,bed:string,start:number,end:number,partial:boolean){
  return renderSelection("dubPreview",s=>{
    const document=s.productionDocument;
    if(!Number.isFinite(end)||!Number.isFinite(start)||end<=start||end-start>60)throw Error("Choose a preview range of up to 60 seconds.");
    const items=mode==="original"?s.tracks.filter(t=>t.linkedVideoOwner&&!t.muted).flatMap(t=>t.clips.filter(c=>c.linkedVideo?.hasAudio&&!c.linkedVideo.audioRemoved&&!c.muted&&c.startTime<end&&c.startTime+c.duration>start)
      .map(c=>({trackId:t.id,clipId:c.id,filePath:c.filePath,start:c.startTime,duration:c.duration,offset:c.offset}))):
      deliveryAudio(s.tracks,document.cues,document.voices,locale,mode==="mix"&&bed?[bed]:[],start,end,partial).items;
    if(!items.length)throw Error("No source audio in the preview range.");
    return {start,end,deliveryItems:items};
  });
}
async function renderSelection(mode:"videoExport"|"dubPreview",makePlan:(s:ProjectState)=>Record<string,unknown>) {
  if (!nativeBridge.hasNativeBackend()) throw new Error("Video export requires the desktop app.");
  const initial = useDAWStore.getState();
  if (initial.transport.isPlaying || initial.transport.isRecording || initial.isProjectLoading || initial.projectRestoreError || commandManager.isBusy() || useProductionJob.getState().busy) throw new Error("Stop transport and finish the current task before exporting video.");
  const batch = beginRenderBatch(useDAWStore.getState), activation = getProjectActivation();
  let unsubscribe = () => {};
  try {
    await prepareForManualRender(initial.syncClipsWithBackend,"video-export",batch.assertCurrent);
    return await nativeBridge.withRenderAutomationSnapshot(async()=>{
      batch.assertCurrent();
      if (activation !== getProjectActivation()) throw new Error("The active project changed.");
      const s = useDAWStore.getState(), plan = makePlan(s);
      const unchanged = () => {
        const n = useDAWStore.getState();
        return activation===getProjectActivation() && n.tracks===s.tracks && n.productionDocument===s.productionDocument && n.tempoMarkers===s.tempoMarkers && n.transport.tempo===s.transport.tempo
          && n.masterVolume===s.masterVolume && n.masterPan===s.masterPan && n.isMasterMuted===s.isMasterMuted && n.masterMono===s.masterMono && n.masterFxCount===s.masterFxCount && n.masterAutomationLanes===s.masterAutomationLanes
          && !n.transport.isPlaying && !n.transport.isRecording && !n.isProjectLoading;
      };
      let changed = false;
      unsubscribe=useDAWStore.subscribe(()=>{if(!changed&&!unchanged()){changed=true;void cancelProductionTask();}});
      const result = await runProductionTask(mode,plan);
      try{batch.assertCurrent();if(changed)throw Error("The project changed during rendering.");}catch(error){if(mode==="dubPreview"&&result.token)await productionLibrary("dubPreviewRelease",{token:result.token});throw error;}

      return result;
    });
  } finally { unsubscribe(); batch.release(); }
}
