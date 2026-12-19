import { useShallow } from "zustand/shallow";
import { usePitchEditorStore } from "../store/pitchEditorStore";
import { useDAWStore } from "../store/useDAWStore";
import { isClipEditLocked } from "../utils/clipEditLock";

export function PitchSessionControls() {
  const pitch = usePitchEditorStore(useShallow(s => ({ trackId: s.trackId, clipId: s.clipId,
    sessionProblem: s.sessionProblem, analysisError: s.analysisError, isAnalyzing: s.isAnalyzing,
    isApplying: s.isApplying, isRestoring: s.isRestoring, abCompareMode: s.abCompareMode, notes: s.notes,
    applyCorrection: s.applyCorrection, analyze: s.analyze, restoreOriginalAudio: s.restoreOriginalAudio, toggleABCompare: s.toggleABCompare,
  })));
  const daw = useDAWStore(useShallow(s => ({ tracks: s.tracks, globalLocked: s.globalLocked, lockSettings: s.lockSettings,
    historyBusy: s.historyBusy, isRecording: s.transport.isRecording })));
  const track = daw.tracks.find(t => t.id === pitch.trackId), clip = track?.clips.find(c => c.id === pitch.clipId);
  const locked = !clip || track?.frozen || isClipEditLocked(daw, clip);
  const busy = pitch.isApplying || pitch.isRestoring || daw.historyBusy || daw.isRecording;
  const button = "w-full rounded bg-neutral-800 px-2 py-1.5 text-left text-[10px] text-neutral-200 hover:bg-neutral-700 disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-sky-400 focus-visible:outline-offset-2";
  return <section aria-label="Pitch session" className="flex flex-col gap-1 border-b border-neutral-800 px-2 py-2">
    <div className="text-[10px] font-medium text-neutral-300">Pitch session</div>
    <p role={pitch.sessionProblem || pitch.analysisError ? "alert" : "status"} className="text-[10px] leading-snug text-neutral-400 break-words">
      {pitch.sessionProblem || pitch.analysisError || (pitch.abCompareMode ? "Auditioning original audio. Return to corrected audio to edit." :
        clip?.pitchSession?.status === "pending" ? "Saved edits need rendering. Reapply to use them in playback." :
        clip?.pitchSession?.status === "error" ? "Saved edits are retained. Reapply to retry rendering." :
        clip?.pitchSession ? "Accepted edits are included when you save the project." : "Committed note edits will be saved with this clip.")}
    </p>
    {pitch.analysisError && <button type="button" className={button} disabled={busy || pitch.isAnalyzing || !!pitch.sessionProblem}
      onClick={() => void pitch.analyze()}>Retry pitch analysis</button>}
    <button type="button" className={button} disabled={locked || busy || !!pitch.sessionProblem || pitch.abCompareMode || !clip?.pitchSession || !pitch.notes.length}
      onClick={() => void pitch.applyCorrection()}>Reapply saved pitch edits</button>
    <button type="button" className={button} disabled={locked || busy || (!clip?.pitchSession && !clip?.pitchCorrectionSourceFilePath)}
      onClick={() => void pitch.restoreOriginalAudio()}>Restore original audio</button>
    <button type="button" className={button} aria-pressed={pitch.abCompareMode}
      disabled={locked || busy || !!pitch.sessionProblem || !clip?.pitchCorrectionSourceFilePath}
      onClick={pitch.toggleABCompare}>{pitch.abCompareMode ? "B: original — return to corrected" : "A: corrected — audition original"}</button>
  </section>;
}
