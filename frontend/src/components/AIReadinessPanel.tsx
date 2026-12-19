import { useShallow } from "zustand/react/shallow";
import { useDAWStore } from "../store/useDAWStore";
import type { AiToolsStatus } from "../services/NativeBridge";
import { aiModelReadiness } from "../utils/aiReadiness";
import { Button } from "./ui";

export function AIReadinessPanel({ modelId, variant, status, onOpenSetup }: {
  modelId: string; variant: "original" | "int8"; status: AiToolsStatus; onOpenSetup?: () => void;
}) {
  const { loading, refresh, checkedAt } = useDAWStore(useShallow(state => ({ loading: state.aiToolsStatusLoading,
    refresh: state.refreshAiToolsStatus, checkedAt: state.aiToolsStatusLastUpdatedAt })));
  const readiness = aiModelReadiness(status, modelId, variant);
  const owner = status.resources?.owner;
  return <section aria-label="Local AI readiness" className="min-w-0 space-y-3 rounded border border-daw-border bg-daw-dark/50 p-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p className="text-sm font-semibold">Local AI readiness</p>
      <Button size="sm" disabled={loading} onClick={() => void refresh(true)}>{loading ? "Checking local AI…" : "Recheck local AI"}</Button>
    </div>
    <p role="status" className="break-words text-xs leading-5 text-daw-text-secondary">{readiness.message}</p>
    <dl className="flex flex-wrap gap-x-6 gap-y-2 text-xs">{readiness.checks.map(check => <div key={check.label}>
      <dt className="text-daw-text-muted">{check.label}</dt><dd className="mt-1 font-medium">{check.value}</dd>
    </div>)}</dl>
    {readiness.missingFiles.length > 0 && <details className="break-all text-xs"><summary className="cursor-pointer">Missing model files</summary><ul className="mt-2 list-inside list-disc">{readiness.missingFiles.map((file, index) => <li key={`${index}:${file}`}>{file}</li>)}</ul></details>}
    {status.statusWarning && <p role="alert" className="break-words text-xs text-amber-300">{status.statusWarning}</p>}
    <p className="text-xs leading-5 text-daw-text-muted">
      {checkedAt ? `Status received at ${new Date(checkedAt).toLocaleTimeString()}. ` : "Status has not been checked yet. "}
      {owner && owner !== "idle" ? `AI resources: ${owner.replace(/-/g, " ")}. Finish or cancel that work before starting another job. `
        : status.resources?.generationWorkerWarm ? "A reusable generation worker is idle. Setup or model changes can release it; the next request may reload. " : "Models load when generation starts. "}
      Readiness checks files and dependencies; it does not guarantee free memory or output quality.
    </p>
    {onOpenSetup && !readiness.ready && <Button size="sm" onClick={onOpenSetup}>Open model setup</Button>}
  </section>;
}
