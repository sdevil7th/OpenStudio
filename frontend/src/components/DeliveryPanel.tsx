import {WorkflowHelp} from "./WorkflowHelp";
import { useEffect, useState } from "react";
import { useShallow } from "zustand/shallow";
import { useDAWStore } from "../store/useDAWStore";
import { nativeBridge } from "../services/NativeBridge";
import { useProductionJob, runProductionTask, writeProductionText } from "../services/productionJobs";
import { editProductionDocument } from "../services/productionWorkflows";
import { deliveryRecommendation, parseProductionDocument } from "../utils/productionDocument";
import { getProjectEpoch } from "../utils/projectLifetime";
import { VideoReferencePreview } from "./VideoReferencePreview";
import { LinkedVideoPanel } from "./LinkedVideoPanel";
import { VideoExportPanel } from "./VideoExportPanel";
import { Button, Input, NativeSelect } from "./ui";

function formatLoudness(value: unknown, unit: string, fallback = "Unavailable") {
  return typeof value === "number" && Number.isFinite(value) ? `${value.toFixed(2)} ${unit}` : fallback;
}

export function DeliveryPanel({ run, blocked }: { run: (fn: () => Promise<unknown> | unknown) => void; blocked: boolean }) {
  const video = useDAWStore(useShallow(s => s.productionDocument.video)), job = useProductionJob(useShallow(s => ({ mode: s.mode, result: s.result })));
  const [offset, setOffset] = useState(video?.offset ?? 0), [target, setTarget] = useState(-23), [ceiling, setCeiling] = useState(-1), [layout, setLayout] = useState("unverified");
  const [result, setResult] = useState<Record<string, unknown> | null>(job.mode === "deliveryAnalyze" ? job.result || null : null);
  useEffect(() => setOffset(video?.offset ?? 0), [video]);
  const integrated = typeof result?.integrated === "number" ? result.integrated : null, truePeak = typeof result?.truePeak === "number" ? result.truePeak : null;
  const recommendation = deliveryRecommendation({ integrated, truePeak }, target, ceiling);
  return <div className="space-y-4">
    <VideoReferencePreview />
    <LinkedVideoPanel run={run} blocked={blocked} />
    <details className="rounded border border-daw-border p-3"><summary className="cursor-pointer font-medium">Export video</summary><div className="pt-3"><VideoExportPanel run={run} blocked={blocked} /></div></details>
    <WorkflowHelp title="Delivery details">The viewer follows enabled linked video segments first. Without linked video tracks, it shows the independent reference below at its saved offset. Linked playback follows native transport with a retained decoder; the independent legacy reference remains a still-frame preview. Linked source audio plays through the arrangement. Use Export video delivery above for linked-picture projects; independent legacy references are not included in that export.</WorkflowHelp>
    <details className="rounded border border-daw-border p-3"><summary className="cursor-pointer text-sm">Independent reference & audio report</summary><div className="space-y-3 pt-3">
    <div className="flex flex-wrap gap-2"><Button disabled={blocked} onClick={() => run(async () => { const epoch = getProjectEpoch(), before = useDAWStore.getState().productionDocument, path = await nativeBridge.showOpenDialog("Link video reference", "*.mp4;*.mov;*.mkv;*.avi;*.webm"); if (!path) return; const r = await runProductionTask("videoProbe", { filePath: path }); if (epoch !== getProjectEpoch() || before !== useDAWStore.getState().productionDocument) throw new Error("The project changed while video was inspected."); const next = parseProductionDocument({ ...before, video: { ...r, filePath: path, offset: 0 } }); editProductionDocument(next, "Link video reference"); })}>Link video reference</Button>
      <Button disabled={blocked || !video} onClick={() => run(() => editProductionDocument({ ...useDAWStore.getState().productionDocument, video: null }, "Remove video reference"))}>Unlink reference</Button>
      <Button disabled={blocked} onClick={() => { useDAWStore.setState({ productionPanel: null }); useDAWStore.getState().toggleTimecodeSettings(); }}>Timecode / Sync Settings</Button></div>
    {video && <><p className="break-all text-xs">{video.filePath} · {video.width}×{video.height} · {video.fps} fps · {video.durationSeconds.toFixed(3)} s</p>
      <div className="flex flex-wrap items-end gap-2"><Input label="Video start on timeline (seconds)" type="number" min={-86400} max={86400} value={offset} onChange={e => setOffset(Number(e.target.value))} /><Button disabled={blocked} onClick={() => run(() => editProductionDocument({ ...useDAWStore.getState().productionDocument, video: { ...video, offset } }, "Set video timeline offset"))}>Save video offset</Button></div></>}
    <section aria-label="Audio delivery report" className="space-y-3 rounded border border-daw-border p-3">
      <h3 className="font-medium">Inspect an exported audio file</h3>
      <WorkflowHelp title="Delivery details">Measures the entire decoded 1–8-channel file (up to two hours) with FFmpeg loudnorm input statistics. This does not render the project or modify audio. The -23 LUFS / -1 dBTP starting values follow EBU R128 guidance; the actual recipient's delivery specification takes precedence. Silence/undefined readings never pass a target check. No certified compliance claim is made.</WorkflowHelp>
      <div className="flex flex-wrap gap-3"><Input label="Delivery target (LUFS)" type="number" min={-36} max={-9} value={target} onChange={e => setTarget(Number(e.target.value))} /><Input label="True peak ceiling (dBTP)" type="number" min={-9} max={0} value={ceiling} onChange={e => setCeiling(Number(e.target.value))} /></div>
      <NativeSelect label="Reviewed channel layout" value={layout} options={[{ value: "unverified", label: "Not verified — channel count only" }, { value: "mono", label: "Mono (1)" }, { value: "stereo", label: "Stereo L R (2)" }, { value: "5.1", label: "5.1 L R C LFE Ls Rs (6)" }, { value: "7.1", label: "7.1 L R C LFE Ls Rs Lrs Rrs (8)" }]} onChange={v => setLayout(String(v))} fullWidth />
      <Button disabled={blocked} onClick={() => run(async () => { const path = await nativeBridge.showOpenDialog("Analyze complete rendered audio", "*.wav;*.aiff;*.flac;*.ogg;*.mp3"); if (path) { setResult(null); setLayout("unverified"); setResult(await runProductionTask("deliveryAnalyze", { filePath: path })); } })}>Analyze full audio file</Button>
      {result && <div className="space-y-2 text-xs"><p className="break-all">{String(result.filePath)}<br />{String(result.durationSeconds)} s · {String(result.channels)} channels · {String(result.sampleRate)} Hz · {String(result.bits)} bit decoder precision</p>
        <dl aria-label="Measured loudness" className="grid grid-cols-[repeat(auto-fit,minmax(7rem,1fr))] gap-2">
          <div className="space-y-1 rounded border border-daw-border bg-daw-dark px-3 py-2">
            <dt className="text-daw-text-secondary">Integrated</dt>
            <dd className="text-sm font-medium tabular-nums text-daw-text">{formatLoudness(integrated, "LUFS", "Silence / unavailable")}</dd>
          </div>
          <div className="space-y-1 rounded border border-daw-border bg-daw-dark px-3 py-2">
            <dt className="text-daw-text-secondary">True peak</dt>
            <dd className="text-sm font-medium tabular-nums text-daw-text">{formatLoudness(truePeak, "dBTP")}</dd>
          </div>
          <div className="space-y-1 rounded border border-daw-border bg-daw-dark px-3 py-2">
            <dt className="text-daw-text-secondary">Loudness range</dt>
            <dd className="text-sm font-medium tabular-nums text-daw-text">{formatLoudness(result.range, "LU")}</dd>
          </div>
        </dl>
        <WorkflowHelp title="Delivery details">{String(result.layoutWarning)} {layout === "unverified" ? "Layout is unverified." : ({ mono: 1, stereo: 2, "5.1": 6, "7.1": 8 }[layout] !== result.channels ? "The reviewed layout does not match the channel count." : "Channel count matches your declared layout; channel order is your explicit review.")}</WorkflowHelp>
        <p className="break-words">Metadata: {String(result.metadata || "none")}</p>
        {recommendation && <WorkflowHelp title="Delivery details">Requested gain: {recommendation.desiredGain.toFixed(2)} dB · Peak-limited linear gain: {recommendation.safeGain.toFixed(2)} dB · Predicted integrated: {recommendation.predictedIntegrated.toFixed(2)} LUFS. {recommendation.needsDynamics ? "The target needs dynamics processing or a revised ceiling; linear gain cannot satisfy both." : "The linear estimate fits this peak ceiling. Re-analyze the actual delivered file."}</WorkflowHelp>}
        <Button disabled={blocked} onClick={() => run(async () => { const text = JSON.stringify({ format: "openstudio-delivery-report", version: 1, measuredAt: new Date().toISOString(), ...result, targetLUFS: target, ceilingDBTP: ceiling, declaredLayout: layout, recommendation, compliance: "not_asserted" }, null, 2), path = await nativeBridge.showSaveDialog("Delivery-report.json", "Save reviewed delivery report", "*.json"); if (path) await writeProductionText(path, text); })}>Save delivery report</Button>
      </div>}
    </section>
    </div></details>
  </div>;
}
