import { commandManager } from "../store/commands";
import { AUDIO_FILE_FILTER, VIDEO_FILE_FILTER } from "../utils/fileDialogFilters";
import { getProjectActivation } from "../utils/projectLifetime";
import { nativeBridge } from "./NativeBridge";
import { appDialogs } from "./appDialogs";
import { useDAWStore } from "../store/useDAWStore";

export type MediaImportKind = "audio" | "midi" | "media";
export const audioImportFilter = `${AUDIO_FILE_FILTER};*.wave;*.m4a;*.aac;*.wma;*.opus`;
export const midiImportFilter = "*.mid;*.midi";
let importing = false;

/** Hold only the history group across probes. Each state change stays inside its own
 * synchronous command step so another UI edit cannot join the import. */
export async function withAudioImportGroup(count:number,run:(step:<T>(f:()=>T)=>T)=>Promise<void>) {
  if(count<2||commandManager.isBatchStep()) return run(f=>f());
  const activation=getProjectActivation();
  const ok=await commandManager.runBatchAsync({type:"IMPORT_AUDIO_BATCH",description:"Import "+count+" audio files",
    isCurrent:()=>getProjectActivation()===activation},()=>run(f=>commandManager.withBatchStep(f)));
  if(!ok&&activation===getProjectActivation()) throw Error(commandManager.getError()||"Finish the current edit before importing files.");
}

/** Menu, command palette and shortcuts use the same actions as timeline drops. */
export async function importMediaWithDialog(kind: MediaImportKind): Promise<void> {
  if (importing || useDAWStore.getState().globalLocked) return;
  importing = true;
  const activation = getProjectActivation();
  const initial = useDAWStore.getState();
  const startTime = initial.transport.currentTime;
  const selectedId = initial.selectedTrackIds[0] ?? initial.selectedTrackId ?? undefined;
  const filter = kind === "audio" ? audioImportFilter : kind === "midi" ? midiImportFilter
    : `${audioImportFilter};${midiImportFilter};${VIDEO_FILE_FILTER}`;
  try {
    const paths = await nativeBridge.showImportFilesDialog(`Import ${kind === "midi" ? "MIDI" : kind === "audio" ? "Audio" : "Media"} Files`, filter);
    if(paths.length>1 && paths.every(path=>/\.(wav|wave|aac|m4a|aiff?|flac|mp3|ogg|opus|wma)$/i.test(path))){
      const failures:string[]=[]
      await withAudioImportGroup(paths.length,async step=>{
        for(const filePath of paths){
          if(getProjectActivation()!==activation || useDAWStore.getState().globalLocked)return
          try { await step(()=>useDAWStore.getState().importExternalMediaAtTimeline({filePath,startTime})) }
          catch(error){failures.push(error instanceof Error?error.message:String(error))}
        }
      })
      if(failures.length)await appDialogs.alert(failures.join("\n"))
      return
    }
    for (const filePath of paths) {
      if (getProjectActivation() !== activation || useDAWStore.getState().globalLocked) return;
      const state = useDAWStore.getState();
      const selected = state.tracks.find((track) => track.id === selectedId);
      if (/\.(mid|midi)$/i.test(filePath)) {
        await state.importExternalMIDIAtTimeline({ filePath, startTime,
          targetTrackId: paths.length === 1 && (selected?.type === "midi" || selected?.type === "instrument") ? selected.id : undefined });
      } else {
        await state.importExternalMediaAtTimeline({ filePath, startTime,
          trackId: paths.length === 1 && selected?.type === "audio" ? selected.id : undefined });
      }
    }
  } catch (error) {
    await appDialogs.alert(`Import failed: ${error instanceof Error ? error.message : String(error)}`);
  } finally { importing = false; }
}
