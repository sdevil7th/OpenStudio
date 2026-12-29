import { useEffect, useRef, useState } from "react";
import { openModelSetup } from "../services/aiSetup";
import { deformerLabels, deformerStems, separateDeformer, type DeformerDevice, type DeformerStem } from "../services/deformer";
import { useHubModelStatus } from "../services/hubModels";
import { useDAWStore } from "../store/useDAWStore";
import { hardwareGuidance } from "../utils/aiHardwareGuidance";
import { recheckProductionTask, useProductionJob } from "../services/productionJobs";
import { Button, Checkbox } from "./ui";

export default function DeformerPanel({ trackId, clipId }: { trackId: string; clipId: string }) {
  const model = useHubModelStatus("deformer");
  const hardware = useDAWStore(s => s.aiToolsStatus.hardware);
  const job = useProductionJob();
  const [selected, setSelected] = useState<DeformerStem[]>(["vocals"]);
  const [device, setDevice] = useState<DeformerDevice>("auto");
  const [requestId, setRequestId] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const running = useRef<AbortController | null>(null);
  useEffect(() => () => {
    running.current?.abort();
    running.current = null;
  }, []);
  const busy = !!requestId;
  const owned = busy && job.busy && requestId === job.requestId;
  const separate = async () => {
    if (running.current) return;
    const controller = new AbortController();
    running.current = controller;
    setMessage("");
    setError("");
    try {
      await separateDeformer(trackId, clipId, selected, device, controller.signal, setRequestId);
      if (running.current === controller)
        setMessage("Stems added below the original track. Click S on a new track to hear it on its own.");
    } catch (e) {
      if (running.current === controller) setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (running.current === controller) {
        running.current = null;
        setRequestId("");
      }
    }
  };

  return (
    <section aria-label="DeFormer" className="space-y-2">
      <p className="text-sm text-daw-text-secondary">Each sound gets a new track below the original, starting at the same time as your clip.</p>
      <p className="rounded bg-daw-dark p-2 text-xs text-daw-text-secondary">DeFormer · CC BY-NC 4.0 · Noncommercial use only. Attribution required.</p>
      <label className="flex flex-wrap items-center gap-2 text-sm text-daw-text-secondary">
        Processing device
        <select className="min-w-0 flex-1 rounded border border-neutral-700 bg-daw-dark p-1.5 text-daw-text"
          disabled={busy} value={device} onChange={event => setDevice(event.target.value === "cpu" ? "cpu" : "auto")}>
          <option value="auto">Automatic</option>
          <option value="cpu">CPU only</option>
        </select>
      </label>
      <p className="text-xs text-daw-text-secondary">{device === "cpu"
        ? "Try a short clip first. On CPU, a few seconds of audio can take several minutes to separate."
        : hardwareGuidance("deformer", hardware, "original", model)}</p>
      <fieldset disabled={busy} className="space-y-2" aria-label="Instruments and sounds">
        <div className="flex flex-wrap items-center gap-2">
          <span className="mr-auto text-sm text-daw-text">Instruments and sounds</span>
          <Button size="sm" onClick={() => setSelected([...deformerStems])}>Select all</Button>
          <Button size="sm" onClick={() => setSelected([])}>Clear</Button>
        </div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {deformerStems.map(stem => (
            <Checkbox key={stem} checked={selected.includes(stem)} label={deformerLabels[stem]}
              className="rounded bg-daw-dark px-2 py-1.5" onChange={() => setSelected(current =>
                current.includes(stem) ? current.filter(item => item !== stem) : [...current, stem])} />
          ))}
        </div>
      </fieldset>
      {busy ? (
        <div className="space-y-2">
          <p role="status" className="break-words text-sm">{owned ? job.phase || "Separating instruments…" : "Adding the new tracks…"}</p>
          <p className="text-xs text-daw-text-secondary">Keep this window open. Closing it or switching models cancels this separation.</p>
          {owned && job.error && <p role="alert" className="break-words text-sm text-red-300">{job.error}</p>}
          <div className="flex gap-2">
            <Button variant="danger" onClick={() => running.current?.abort()}>Cancel separation</Button>
            {owned && job.error && <Button onClick={() => void recheckProductionTask()}>Recheck task</Button>}
          </div>
        </div>
      ) : model.checking ? <p role="status">Checking DeFormer…</p> : !model.ready ? (
        <div className="space-y-2">
          <p className="break-words text-sm">{model.error || "Install DeFormer in AI Tools Setup to separate these sounds."}</p>
          <Button variant="primary" onClick={() => openModelSetup("deformer")}>Open AI Tools Setup</Button>
        </div>
      ) : (
        <Button variant="primary" disabled={!selected.length || job.busy} onClick={() => void separate()}>
          Separate and add tracks
        </Button>
      )}
      {message && <p role="status" className="text-sm">{message}</p>}
      {error && <p role="alert" className="break-words text-sm text-red-300">{error}</p>}
    </section>
  );
}
