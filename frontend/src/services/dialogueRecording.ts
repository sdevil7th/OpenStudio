import { recordingInProgress } from "../utils/recordingStop";
import { commandManager } from "../store/commands";
import { useDialogueRecording } from "../store/dialogueRecordingStore";
import { isDialogueRehearsalActive } from "../store/dialogueRehearsalStore";
import { useDAWStore, type DialoguePunch } from "../store/useDAWStore";
import { getProjectActivation } from "../utils/projectLifetime";
import { isRenderBatchActive } from "../utils/renderBatch";
import type { LyricCue, VocalSource } from "../utils/productionDocument";
import { attachDialogueTake } from "./dialogue";
import { nativeBridge } from "./NativeBridge";
import { useProductionJob } from "./productionJobs";

type CompletedTake = Awaited<ReturnType<typeof nativeBridge.getLastCompletedClips>>[number];
interface Run {
  punch: DialoguePunch;
  cue: LyricCue;
  activation: number;
  rights: VocalSource["rights"];
  evidence: string;
  started: boolean;
  cancelled: boolean;
  stopping: boolean;
  lastTime: number;
  lastAdvance: number;
  timer?: ReturnType<typeof setTimeout>;
  wake?: () => void;
}
let owner: Run | undefined;
const state = useDAWStore.getState;
const current = (run: Run) => owner === run && getProjectActivation() === run.activation;
const phase = (value: string) => {
  if (useDialogueRecording.getState().phase !== value) useDialogueRecording.setState({ phase: value });
};

async function finish(run: Run, result: string, error = "") {
  if (owner !== run) return;
  clearTimeout(run.timer);
  const s = state();
  if (current(run) && !s.transport.isRecording && !s.isPreparingToRecord && !s.recordSession) {
    try {
      const t = s.transport;
      if (!await nativeBridge.setPunchRange(t.punchStart, t.punchEnd, t.punchEnabled)) throw Error();
    } catch { error += " The previous punch setting could not be confirmed."; }
  }
  if (owner === run) {
    owner = undefined;
    useDialogueRecording.setState({ active: false, phase: result, error: error.trim() });
  }
}

/** Called only after the native recording-finalization barrier. A failed or
 * cancelled take falls through to ordinary timeline insertion and recovery. */
export async function finalizeDialogueRecording(punch: DialoguePunch, completed: CompletedTake[]) {
  const run = owner;
  if (!run || !current(run) || run.punch.id !== punch.id) return false;
  clearTimeout(run.timer);
  run.stopping = true;
  try {
    if (run.cancelled) { await finish(run, "Recording cancelled"); return false; }
    const cue = state().productionDocument.cues.find(c => c.id === run.cue.id);
    const clip = completed[0];
    if (completed.length !== 1 || clip.trackId !== punch.trackId || Math.abs(clip.startTime - punch.start) > 1 / punch.sampleRate
      || JSON.stringify(cue) !== JSON.stringify(run.cue)) throw Error("The cue or completed recording changed.");
    await attachDialogueTake(run.cue.id, {
      filePath: clip.filePath, label: "ADR take " + ((cue?.dialogue?.takes.length ?? 0) + 1),
      rights: run.rights, evidence: run.evidence,
    }, { start: punch.start, end: punch.end, current: () => current(run) && !run.cancelled });
    await finish(run, "Take added to cue");
    return true;
  } catch (error) {
    await finish(run, "Take unavailable", String(error) + (completed.length ? " The recording is retained on its track." : ""));
    return false;
  }
}

async function stopOwned(run: Run) {
  if (!current(run) || run.stopping) return;
  if (state().recordSession?.id !== run.punch.id) return;
  run.stopping = true;
  clearTimeout(run.timer);
  phase("Finalizing recording");
  try { await state().stop(); }
  finally { if (owner === run) await finish(run, "Stopped", "The recorder did not confirm a completed take."); }
}

export async function releaseUnfinalizedDialogueRecording(punch: DialoguePunch) {
  if (owner?.punch.id === punch.id) {
    await finish(owner, "Stopped", "The recorder did not confirm a completed take.");
  }
}

export function cancelPendingDialogueStart() {
  const run = owner;
  if (!run || run.started || run.stopping || state().recordSession || !current(run)) return;
  run.cancelled = true;
  run.wake?.();
}

export async function cancelDialogueRecording() {
  const run = owner;
  if (!run || !current(run)) return;
  run.cancelled = true;
  run.wake?.();
  await stopOwned(run);
}

// At timeline zero a full visual lead-in needs a short stopped phase.
// Recording boundaries are always set by the native sample clock.
async function countBeforeTimeline(run: Run, seconds: number) {
  const end = performance.now() + seconds * 1000;
  while (current(run) && !run.cancelled) {
    const remaining = end - performance.now();
    if (remaining <= 0) return;
    phase("Count-in " + Math.ceil(run.cue.start + remaining / 1000));
    await new Promise<void>(resolve => {
      const timer = setTimeout(resolve, Math.min(remaining, 100));
      run.wake = () => { clearTimeout(timer); resolve(); };
    });
    run.wake = undefined;
  }
}

async function tick(run: Run) {
  if (!current(run)) { await finish(run, "Project changed"); return; }
  // An external Stop clears recordSession immediately and subsequently hands its
  // finalized files to finalizeDialogueRecording. Never stop a replacement take.
  if (run.stopping || state().recordSession?.id !== run.punch.id) return;
  try {
    const time = await nativeBridge.getTransportPosition();
    if (!current(run) || run.stopping || state().recordSession?.id !== run.punch.id) return;
    if (!Number.isFinite(time) || time < run.lastTime - .1) throw Error("The recording clock changed.");
    if (time > run.lastTime) run.lastAdvance = performance.now();
    if (performance.now() - run.lastAdvance > 5000) throw Error("The recording clock stopped. Check the input device.");
    run.lastTime = time;
    if (time >= run.punch.end + run.punch.inputLatencySeconds) { await stopOwned(run); return; }
    phase(time < run.punch.start ? "Count-in " + Math.ceil(run.punch.start - time) : "Recording cue");
    run.timer = setTimeout(() => void tick(run), 40);
  } catch (error) {
    if (!current(run)) return;
    run.cancelled = true;
    await stopOwned(run);
    useDialogueRecording.setState({ error: String(error) });
  }
}

export async function recordDialogueCue(cueId: string, trackId: string, countIn: number, rights: VocalSource["rights"], evidence: string) {
  const s = state();
  const cue = s.productionDocument.cues.find(c => c.id === cueId);
  const armed = s.tracks.filter(t => t.armed);
  if (!nativeBridge.hasNativeBackend() || !cue || cue.kind !== "speech" || s.cueDrafts.has(cueId)
    || !evidence.trim() || evidence.trim().length > 2000 || !["self", "permission", "licensed"].includes(rights)
    || !Number.isInteger(countIn) || countIn < 0 || countIn > 10 || cue.end <= cue.start || cue.end - cue.start > 600
    || (cue.dialogue?.takes.length ?? 0) >= 32) throw Error("Choose a saved speech cue, count-in and recording permission.");
  if (owner || isDialogueRehearsalActive() || s.projectTabBusy || s.globalLocked || s.lockSettings.items
    || recordingInProgress(s) || s.transport.isPlaying || s.transport.loopEnabled
    || s.recordMode === "replace" || s.metronomePracticeEnabled || s.metronomePracticePending
    || s.isProjectLoading || s.projectRestoreError || commandManager.isBusy() || isRenderBatchActive() || useProductionJob.getState().busy
    || s.launcherRuntime.launchPending || s.launcherRuntime.capturing || s.launcherRuntime.slots.some(x=>x.state==="playing"||x.state==="queued")) {
    throw Error("Stop transport and launcher, turn off Loop and leave Replace recording before starting ADR.");
  }
  if (armed.length !== 1 || armed[0].id !== trackId || armed[0].recordSafe || armed[0].frozen
    || armed[0].linkedVideoOwner || armed[0].type !== "audio" || armed[0].inputType === "midi") {
    throw Error("Arm one audio input track and select it as the ADR destination.");
  }
  const punch = { id: crypto.randomUUID(), trackId, start: cue.start, end: cue.end, inputLatencySeconds: 0, sampleRate: 0 };
  const begin = Math.max(0, cue.start - countIn);
  const run: Run = { punch, cue, activation: getProjectActivation(), rights, evidence: evidence.trim(),
    started: false, cancelled: false, stopping: false, lastTime: begin, lastAdvance: performance.now() };
  owner = run;
  useDialogueRecording.setState({ active: true, cueId, phase: "Preparing recording", error: "" });
  try {
    const { current: device } = await nativeBridge.getAudioDeviceSetup();
    if (device.audioDeviceRunning !== true || !Number.isFinite(device.sampleRate) || device.sampleRate < 8000
      || typeof device.inputLatencySamples !== "number" || !Number.isInteger(device.inputLatencySamples) || device.inputLatencySamples < 0
      || (device.numActiveInputChannels ?? 0) < 1) throw Error("Select an active audio input with a reported recording latency in Audio Settings.");
    // Native recording timestamps compensate for input latency. Shift the capture
    // gate equally so the first retained sample belongs at the saved cue start.
    punch.sampleRate = device.sampleRate;
    punch.inputLatencySeconds = device.inputLatencySamples / device.sampleRate;
    if (countIn > cue.start) await countBeforeTimeline(run, countIn - cue.start);
    if (!current(run) || run.cancelled || state().transport.isPlaying || recordingInProgress(state())) {
      if (run.cancelled) { await finish(run, "Recording cancelled"); return; }
      throw Error("Recording preparation interrupted.");
    }
    await s.seekTo(begin);
    if (run.cancelled) { await finish(run, "Recording cancelled"); return; }
    if (!current(run) || state().productionDocument !== s.productionDocument) throw Error("Recording preparation cancelled.");
    await state().record(punch);
    if (!current(run) || state().recordSession?.id !== punch.id) throw Error("The recorder did not start this cue.");
    run.started = true;
    run.lastAdvance = performance.now();
    if (run.cancelled) await stopOwned(run);
    else await tick(run);
  } catch (error) {
    await finish(run, "Stopped", String(error));
    throw error;
  }
}
