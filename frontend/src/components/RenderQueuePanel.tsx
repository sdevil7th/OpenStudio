import { useEffect } from "react";
import { X, Trash2, Play, CheckCircle, AlertCircle, Clock } from "lucide-react";
import { useDAWStore, RenderJob } from "../store/useDAWStore";
import { useShallow } from "zustand/shallow";
import { Button } from "./ui";

function StatusIcon({ status }: { status: RenderJob["status"] }) {
  switch (status) {
    case "pending":
      return <Clock size={14} className="text-neutral-400" />;
    case "rendering":
      return <div className="w-3.5 h-3.5 border-2 border-daw-accent border-t-transparent rounded-full animate-spin" />;
    case "done":
      return <CheckCircle size={14} className="text-green-400" />;
    case "cancelled":
    case "interrupted":
    case "error":
      return <AlertCircle size={14} className="text-red-400" />;
  }
}

export function RenderQueuePanel() {
  const {
    renderQueue, removeFromRenderQueue, clearRenderQueue,
    executeRenderQueue, toggleRenderQueue, refreshRenderQueue, retryRenderQueueJob, cancelRenderQueueJob, renderQueueBusy, renderQueueError,
  } = useDAWStore(useShallow((s) => ({
    renderQueue: s.renderQueue,
    removeFromRenderQueue: s.removeFromRenderQueue,
    clearRenderQueue: s.clearRenderQueue,
    executeRenderQueue: s.executeRenderQueue,
    toggleRenderQueue: s.toggleRenderQueue, refreshRenderQueue:s.refreshRenderQueue, retryRenderQueueJob:s.retryRenderQueueJob, cancelRenderQueueJob:s.cancelRenderQueueJob, renderQueueBusy:s.renderQueueBusy,renderQueueError:s.renderQueueError,
  })));

  useEffect(()=>{void refreshRenderQueue();},[refreshRenderQueue]);
  const pendingCount = renderQueue.filter((j) => j.status === "pending").length;
  const isRunning = renderQueue.some((j) => j.status === "rendering");

  return (
    <div className="flex flex-col w-[min(28rem,calc(100vw-1rem))] max-h-[70vh] bg-daw-panel border border-daw-border rounded shadow-lg text-sm text-daw-text">
      {/* Header */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 px-3 py-2 border-b border-daw-border">
        <h3 aria-live="polite" aria-atomic="true" className="text-xs font-semibold uppercase text-daw-text-muted">
          Render Queue ({renderQueue.length})
        </h3>
        <Button variant="ghost" size="icon-sm" onClick={toggleRenderQueue} aria-label="Close render queue">
          <X size={14} />
        </Button>
      </div>

      <p className="px-3 py-2 text-xs text-daw-text-muted">Captured projects · 8 jobs maximum · existing exports are kept. Retry recovered jobs explicitly.</p>
      {renderQueueError&&<p role="alert" className="max-h-24 shrink-0 overflow-y-auto break-words bg-red-950 px-3 py-2 text-xs text-red-100">{renderQueueError}</p>}
      {/* Queue List */}
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        {renderQueue.length === 0 ? (
          <div className="px-3 py-4 text-daw-text-muted text-xs text-center">
            No jobs in queue. Use "Add to Queue" in the Render dialog.
          </div>
        ) : (
          renderQueue.map((job) => (
            <div
              key={job.id}
              role="group" aria-label={`Render job ${job.options.fileName}`}
              className="flex flex-wrap items-center gap-2 px-3 py-1.5 border-b border-daw-border/50 hover:bg-daw-darker/50"
            >
              <StatusIcon status={job.status} />
              <div className="flex-1 min-w-0">
                <div className="select-text break-all text-xs">
                  {job.projectName} · {job.options.fileName}.{job.options.format}
                </div>
                <div className="text-[10px] text-daw-text-muted">
                  {job.options.source} / {job.options.channels} / {job.options.format === "mp3"
                    ? `${job.options.mp3Bitrate}kbps`
                    : job.options.format === "ogg"
                      ? `quality ${job.options.oggQuality}`
                      : `${job.options.bitDepth}bit`}
                </div>
                <div className="text-[10px] text-daw-text-muted">{job.status} · {job.outputCount} outputs · {job.durable?"captured project":"legacy job: queue again"}</div>
                {!!job.warnings?.length&&<details className="text-xs"><summary>External resources ({job.warnings.length})</summary><p className="break-words whitespace-pre-wrap">{job.warnings.join("\n")}</p></details>}
              </div>
              {job.error && (
                <span className="basis-full select-text break-words rounded bg-red-950 p-2 text-xs text-red-100" title={job.error}>
                  {job.error}
                </span>
              )}
              {!!job.completedFiles?.length && (
                <details className="min-w-0 text-xs text-daw-text-secondary">
                  <summary className="cursor-pointer">{job.completedFiles.length} saved</summary>
                  <ul className="mt-1 select-text break-all">
                    {job.completedFiles.map((file, index) => <li key={index}><bdi>{file}</bdi></li>)}
                  </ul>
                </details>
              )}
              {["error","interrupted","cancelled"].includes(job.status)&&<Button size="sm" disabled={renderQueueBusy} onClick={()=>void retryRenderQueueJob(job.id)}>Retry</Button>}
              {["pending","rendering"].includes(job.status)&&<Button size="sm" disabled={renderQueueBusy&&job.status!=="rendering"} onClick={()=>void cancelRenderQueueJob(job.id)}>Cancel job</Button>}
              <Button
                variant="ghost"
                size="icon-sm"
                onClick={() => void removeFromRenderQueue(job.id)}
                disabled={renderQueueBusy||job.status === "rendering"}
                title="Remove"
                aria-label={`Remove ${job.options.fileName} from render queue`}
              >
                <Trash2 size={12} />
              </Button>
            </div>
          ))
        )}
      </div>

      {/* Footer */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 px-3 py-2 border-t border-daw-border">
        <Button
          variant="ghost"
          size="sm"
          onClick={()=>void clearRenderQueue()}
          disabled={renderQueueBusy||isRunning || renderQueue.length === 0}
        >
          Clear All
        </Button>
        <Button
          variant="primary"
          size="sm"
          onClick={() => void executeRenderQueue()}
          disabled={renderQueueBusy||isRunning || pendingCount === 0}
        >
          <Play size={12} className="mr-1" />
          {isRunning ? "Rendering..." : `Render ${pendingCount} Job${pendingCount !== 1 ? "s" : ""}`}
        </Button>
      </div>
    </div>
  );
}
