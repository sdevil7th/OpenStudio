import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { getAIExecutionPreference, getGenerationSession, setGenerationSession, subscribeAIExecutionPreferences } from "../services/aiExecutionPreferences";
import { nativeBridge, type AIGenerationPreflight } from "../services/NativeBridge";
import { placementLabel } from "../utils/aiReadiness";
import { Button } from "./ui";

// Serialize checks across both generation surfaces. Ignore obsolete requests before
// starting their native probe so typing cannot queue multiple Torch processes.
let pendingCheck: Promise<unknown> = Promise.resolve();
const gib = (bytes: number | null) => bytes == null ? "Unknown" : `${(bytes / 1024 ** 3).toFixed(3)} GiB`;

export function AIGenerationHardwareCheck({ modelId, workflowId, params, enabled }: {
  modelId: string; workflowId: string; params: Record<string, unknown>; enabled: boolean;
}) {
  const [refresh, setRefresh] = useState(0);
  const [releasing, setReleasing] = useState(false);
  const [releaseMessage, setReleaseMessage] = useState("");
  const [state, setState] = useState<{ key: string; report?: AIGenerationPreflight }>({ key: "" });
  const executionPreference = useSyncExternalStore(subscribeAIExecutionPreferences,
    () => getAIExecutionPreference(modelId), () => "standard" as const);
  const requestKey = JSON.stringify({ modelId, workflowId, params, executionPreference });
  const latest = useRef(requestKey);
  latest.current = requestKey;
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      const run = async () => {
        if (cancelled || latest.current !== requestKey) return;
        setState({ key: requestKey });
        let report: AIGenerationPreflight;
        try {
          const request = JSON.parse(requestKey);
          report = await nativeBridge.getAIGenerationPreflight(request.modelId, request.workflowId, request.params);
        } catch {
          report = { status: "unavailable", memory: [], notes: ["Hardware check did not complete. Refresh to try again; generation still validates its requirements."] };
        }
        if (!cancelled && latest.current === requestKey) setState({ key: requestKey, report });
      };
      pendingCheck = pendingCheck.then(run, run);
    }, 1000);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [enabled, requestKey, refresh]);
  const report = state.key === requestKey ? state.report : undefined;
  const mini = modelId === "minimax-music-3" && params.modelVariant === "int8";
  const original = params.modelVariant === "original" && executionPreference === "standard";
  const sessionModel = mini ? undefined : modelId;
  const readSession = () => getGenerationSession(sessionModel);
  const session = useSyncExternalStore(subscribeAIExecutionPreferences, readSession, readSession);
  const canPreload = mini ? report?.directInt8 : original && report?.directOriginal;
  const selection = JSON.stringify([modelId, params.modelVariant, executionPreference]);
  const attempted = useRef(false);
  useEffect(() => { attempted.current = false; }, [selection, session.preload]);
  useEffect(() => {
    if (!enabled || !canPreload || !session.preload || attempted.current) return;
    attempted.current = true;
    void nativeBridge.preloadAudioModel(modelId, mini ? "int8" : "original").catch(() => false);
  }, [mini, modelId, enabled, canPreload, session.preload]);
  if (!enabled) return null;
  const caution = report && report.status !== "ready";
  const releaseMemory = async () => {
    attempted.current = true;
    setReleasing(true); setReleaseMessage("");
    try {
      const result = await nativeBridge.releaseIdleAIMemory();
      setReleaseMessage(result.success ? result.released ? "Idle AI memory released. Rechecking the request…" : "No idle generation worker was using memory. Rechecking…"
        : result.error || "Idle memory could not be released. Finish or cancel active AI work first.");
      setRefresh(value => value + 1);
    } catch { setReleaseMessage("Memory release was not confirmed. Recheck local AI status before retrying."); }
    finally { setReleasing(false); }
  };
  return (
    <section aria-label="Generation hardware check" className={`min-w-0 rounded border p-4 ${caution ? "border-amber-700/50 bg-amber-950/20" : "border-neutral-700 bg-neutral-950/40"}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-semibold text-daw-text">Hardware check{!report ? " — checking…" : report.status === "blocked" ? " — requirements unmet" : caution ? " — review before generating" : " — estimated to fit"}</p>
        <Button variant="secondary" size="sm" onClick={() => { setState({ key: requestKey }); setRefresh((value) => value + 1); }} disabled={!report}>Refresh hardware check</Button>
      </div>
      {(mini || canPreload) && <div className="mt-3 flex flex-wrap items-center gap-3 text-xs text-daw-text-secondary">
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={session.preload}
            onChange={e => setGenerationSession({ ...session, preload: e.target.checked }, sessionModel)} />
          Preload {mini ? "INT8" : "Original"} after the hardware check
        </label>
        <label className="flex items-center gap-2">Release after
          <select className="rounded border border-neutral-700 bg-neutral-900 p-1 text-daw-text" value={session.seconds}
            onChange={e => setGenerationSession({ ...session, seconds: Number(e.target.value) }, sessionModel)}>
            {[2, 10, 30].map(minutes => <option key={minutes} value={minutes * 60}>{minutes} minutes idle</option>)}
          </select>
        </label>
        <span>Applies on the next load or generation. Low memory can release weights sooner.</span>
      </div>}
      <div role="status" aria-live="polite" className="mt-2 space-y-2 break-words text-xs leading-5 text-daw-text-secondary">
        {report && <>
          {report.deviceName && <p>{report.deviceName} · {report.precision} · {placementLabel(report)?.split("-").join(" ")}</p>}
          {report.memory.map((row) => <div key={row.label} className="flex flex-wrap gap-x-4 gap-y-1">
            <span className="font-semibold">{row.label}</span>
            <span>Estimated need: {gib(row.requiredBytes)}</span><span>Available now: {gib(row.availableBytes)}</span>
            {!!row.shortfallBytes && <span className="text-amber-200">Short by {gib(row.shortfallBytes)}</span>}
          </div>)}
          {report.estimateBasis && <p>{report.estimateBasis}</p>}
          {report.checkedAt && <p>Checked at {new Date(report.checkedAt * 1000).toLocaleTimeString()}. Refresh after closing other applications.</p>}
          {report.notes.map((note, index) => <p key={index}>{note}</p>)}
          {caution && report.status !== "blocked" && <p>For a memory shortfall, close other GPU applications or choose a supported lower-memory model version. Recheck after making changes.</p>}
          {(caution || mini) && <Button size="sm" disabled={releasing} onClick={() => void releaseMemory()}>{releasing ? "Releasing idle memory…" : "Release idle AI memory"}</Button>}
          <p>Other allocations can include a reusable, idle model cache. This check is advisory; the generation worker makes the final memory decision.</p>
        </>}
      </div>
      {releaseMessage && <p role="status" className="mt-2 break-words text-xs text-daw-text-secondary">{releaseMessage}</p>}
    </section>
  );
}
