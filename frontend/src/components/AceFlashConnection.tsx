import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { CheckCircle2, CircleAlert, Download, ExternalLink, FolderOpen, LoaderCircle, Play, RefreshCw, Square } from "lucide-react";
import { ACE_MUSIC_FLASH_MODEL_ID } from "../data/aiWorkflows";
import { useModelSetupRevision } from "../services/aiSetup";
import { flashAccepted, setFlashAccepted, subscribeFlashConsent } from "../services/aceFlashConsent";
import {
  aceMusicPending, flashConnection, type AceMusicAction, type AceMusicStatus, type FlashReadiness,
} from "../services/aceFlashService";
import { nativeBridge, type AIGenerationPreflight } from "../services/NativeBridge";
import { placementLabel } from "../utils/aiReadiness";
import { Button, Checkbox } from "./ui";

const releases = "https://github.com/ACE-Music/ACE-Music-V1-Flash/releases/latest";
const terms = "https://huggingface.co/ACE-Music/ACE-Music-V1-Flash/blob/main/LICENSE";

function External({ href, children }: { href: string; children: string }) {
  return <a href={href} data-no-drag data-no-select className="inline-flex items-center gap-1 rounded-sm text-daw-text underline underline-offset-2 hover:text-daw-accent focus-visible:outline-2 focus-visible:outline-daw-accent"
    onClick={event => { event.preventDefault(); event.stopPropagation(); void nativeBridge.openExternalURL(href); }}>
    {children}<ExternalLink aria-hidden size={12} />
  </a>;
}

export function AceFlashAttribution({ compact = false }: { compact?: boolean }) {
  return <span className="shrink-0 text-xs text-daw-text-secondary">{!compact && "Powered by "}<External href="https://acemusic.ai">ACE Music</External></span>;
}

export type { FlashReadiness } from "../services/aceFlashService";

type Snapshot = {
  status?: AceMusicStatus;
  report?: AIGenerationPreflight;
  pending?: AceMusicAction;
  error?: string;
};

// Write actions only run on a click. Polling a native operation never retransmits
// it. A newer action retires an outstanding poll, including its external probe.
export function useFlashManager(selected: boolean) {
  const revision = useModelSetupRevision();
  const [snapshot, setSnapshot] = useState<Snapshot>({});
  const version = useRef(0);
  const timer = useRef<number | undefined>(undefined);
  const writing = useRef(false);
  const inspecting = useRef(selected);
  const send = useCallback(async (action: AceMusicAction, knownReady?: AIGenerationPreflight) => {
    if (writing.current) return;
    const request = ++version.current;
    window.clearTimeout(timer.current);
    if (action !== "status") {
      writing.current = true;
      setSnapshot(current => ({ status: current.status, pending: action }));
    }
    let status: AceMusicStatus;
    try {
      const accepted = (action === "start" || action === "install") && flashAccepted();
      status = await nativeBridge.manageAceMusic(action, accepted);
    } catch {
      if (version.current === request) setSnapshot({ error: "Could not check Flash setup. Recheck the connection before continuing." });
      return;
    } finally {
      if (version.current === request) writing.current = false;
    }
    if (version.current !== request) return;
    const poll = (delay: number, cached?: AIGenerationPreflight) => {
      timer.current = window.setTimeout(() => { if (version.current === request) void send("status", cached); }, delay);
    };
    if (aceMusicPending(status.state) || (inspecting.current && status.busy)) {
      setSnapshot({ status });
      poll(status.busy ? 2000 : 1000);
      return;
    }
    // The catalog needs file and service state while browsing another model,
    // but must not launch the separate Python identity probe in the background.
    if (!inspecting.current) {
      setSnapshot({ status });
      if (status.owned && status.state === "ready") poll(10000);
      return;
    }
    if (knownReady && status.owned && status.state === "ready") {
      // Watch for idle retirement without launching a Python probe per poll.
      setSnapshot({ status, report: knownReady });
      poll(10000, knownReady);
      return;
    }
    // This probe only checks the service. No project prompt, score or lyrics leave the editor.
    setSnapshot({ status, pending: "status" });
    try {
      const report = await nativeBridge.getAIGenerationPreflight(ACE_MUSIC_FLASH_MODEL_ID, "text-to-music", {});
      if (version.current !== request) return;
      setSnapshot({ status, report });
      if (report.loading && inspecting.current) poll(8000);
      else if (status.owned && status.state === "ready" && report.status === "ready") poll(10000, report);
    } catch {
      if (version.current === request) setSnapshot({ status, error: "Flash did not reply. Recheck the local connection." });
    }
  }, []);
  useEffect(() => {
    // Leaving the detail pane must not retire a pending folder picker or
    // installation. Keep its one watcher until setup itself closes.
    inspecting.current = selected;
    if (selected && !writing.current) {
      setSnapshot(current => ({ status: current.status, pending: "status" }));
      void send("status");
    }
  }, [selected, send, revision]);
  useEffect(() => {
    if (!inspecting.current) void send("status");
    return () => { ++version.current; window.clearTimeout(timer.current); };
  }, [send]);
  return useMemo(() => ({ ...snapshot, send }), [snapshot, send]);
}

type ConnectionProps = {
  compact?: boolean;
  onOpenSetup?: () => void;
  setupBusy?: boolean;
  onReadyChange?: (status: FlashReadiness) => void;
};

export function AceFlashConnection(props: ConnectionProps) {
  const manager = useFlashManager(true);
  return <AceFlashPanel {...props} manager={manager} />;
}

export function AceFlashPanel({ manager, compact = false, onOpenSetup, onReadyChange, setupBusy = false }:
  ConnectionProps & { manager: ReturnType<typeof useFlashManager> }) {
  const accepted = useSyncExternalStore(subscribeFlashConsent, flashAccepted);
  const { status, report, pending, error, send } = manager;
  const { readiness, ready, waiting, check, canInstall, canStart, canStop } =
    flashConnection(status, report, accepted, !!pending);
  const state = status?.state;
  const installLabel = state === "available" ? "Use existing installation"
    : state === "error" && status?.installed ? "Verify and repair"
    : state === "incomplete" || state === "error" ? "Retry setup" : "Install and start";
  const heading = error ? "Flash needs attention"
    : pending === "choose" ? "Choose a storage folder"
    : check || state === "checking" ? "Checking this computer…"
    : state === "installing" ? "Setting up Flash…"
    : state === "starting" || report?.loading ? "Starting Flash…"
    : state === "stopping" ? "Stopping Flash…"
    : status?.busy ? "Another AI task is running"
    : ready ? "Flash is ready"
    : report?.status === "blocked" || state === "error" ? "Flash needs attention"
    : canStart ? "Flash is installed"
    : canInstall && state === "available" ? "Existing Flash installation found"
    : canInstall ? "Set up Flash on this computer" : "Connect ACE Music";
  const external = state === "unsupported" && !ready && !waiting && !check;
  const working = !error && (check || waiting || report?.loading);
  const progress = status?.progress;
  const disabled = !!pending || setupBusy || !!status?.busy;
  useEffect(() => {
    onReadyChange?.(error ? "offline" : readiness);
    return () => onReadyChange?.("checking");
  }, [error, readiness, onReadyChange]);

  return <section aria-label="Flash connection" className="min-w-0 space-y-3 rounded-lg border border-daw-border-light bg-daw-dark/60 p-3 text-xs leading-5 text-daw-text-secondary">
    <div className="flex flex-wrap items-center gap-3">
      <div className="flex min-w-0 flex-1 basis-52 items-start gap-2" role="status" aria-live="polite">
        {working ? <LoaderCircle aria-hidden size={16} className="mt-0.5 shrink-0 animate-spin motion-reduce:animate-none" />
          : ready ? <CheckCircle2 aria-hidden size={16} className="mt-0.5 shrink-0 text-daw-accent" />
          : <CircleAlert aria-hidden size={16} className="mt-0.5 shrink-0" />}
        <div className="min-w-0 break-words">
          <p className="text-sm font-medium text-daw-text">{heading}</p>
          {error && <p>{error}</p>}
          {ready && report && <p>{[report.deviceName, placementLabel(report), report.precision,
            !status?.owned && "External service"].filter(Boolean).join(" · ")}</p>}
          {!ready && !pending && !error && status?.message &&
            (report?.status !== "blocked" || !report.notes.length || state === "error") && <p>{status.message}</p>}
          {!ready && !canStart && !canInstall && report?.notes.map((note, index) => <p key={index}>{note}</p>)}
          {report?.loading && <p>This window will check again automatically.</p>}
          {compact && readiness === "autostart" && <p>Generate starts Flash automatically.</p>}
        </div>
      </div>
      {canStart && <Button size="sm" icon={<Play size={13} />} variant={compact ? "secondary" : "primary"}
        disabled={!accepted || disabled} onClick={() => void send("start")}>Start Flash</Button>}
      {canStop && (!compact || !ready) && <Button size="sm" icon={<Square size={13} />}
        disabled={disabled || (state === "ready" && report?.status === "blocked" && !report.loading)}
        onClick={() => void send("stop")}>Stop Flash</Button>}
      {state === "installing" && <Button size="sm" variant="danger" disabled={!!pending}
        onClick={() => void send("cancel")}>Cancel setup</Button>}
      {!waiting && <Button size="sm" icon={<RefreshCw size={13} />} disabled={!!pending}
        onClick={() => void send(status?.owned ? "status" : "refresh")}>Recheck</Button>}
    </div>
    {state === "installing" && <div className="flex items-center gap-3">
      <progress aria-label="Flash setup progress" value={progress} max={1} className="h-2 min-w-0 flex-1 accent-daw-accent" />
      {progress !== undefined && <span className="tabular-nums">{Math.round(progress * 100)}%</span>}
    </div>}
    {compact && (canInstall || external || state === "installing") &&
      <Button size="sm" variant="primary" onClick={onOpenSetup}>Open AI Tools Setup</Button>}
    {!compact && (canInstall || state === "installing" || status?.installed) && <div className="space-y-1 rounded-md border border-daw-border bg-daw-panel p-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="min-w-0 flex-1 basis-40">Flash storage
          <bdi className="block select-text break-all text-daw-text">{status?.root || "Choose a folder"}</bdi>
        </span>
        {canInstall && <Button size="sm" disabled={disabled} icon={<FolderOpen size={14} />}
          onClick={() => void send("choose")}>Choose folder</Button>}
      </div>
      {canInstall && <p>{state === "available" ? "Verify the existing files and start Flash."
        : "Allow 25 GB for setup. On Linux with AMD ROCm, allow 34 GB, or 39 GB for a shared-memory Radeon 8060S (gfx1151). Setup verifies local files and starts Flash when ready."}</p>}
    </div>}
    {!compact && ready && <p>Choose <strong>Insert → New AI Track</strong>, open AI generation parameters and select Flash.</p>}
    {!compact && status && state !== "unsupported" && <p>Flash started by OpenStudio stops after 10 idle minutes or when OpenStudio closes. A separate ACE Music app stays open.</p>}
    {(!compact || !accepted) && <p>The local ACE Music library keeps the description, lyrics, score and song. OpenStudio imports the finished audio. Stopping a request can leave a partial song in ACE Music.</p>}
    <details open={!accepted || !compact} className="border-t border-daw-border pt-2">
      <summary className="cursor-pointer text-daw-text">{accepted ? "License accepted on this device" : "Review the Flash license"}</summary>
      <div className="mt-2 space-y-2">
        <External href={terms}>Community License and Acceptable Use Policy</External>
        <label className="flex cursor-pointer items-start gap-2 text-daw-text">
          <Checkbox checked={accepted} disabled={waiting || !!pending} onChange={event => setFlashAccepted(event.target.checked)} />
          <span>I’ve read and accepted the ACE Music V1 Flash license and use policy.</span>
        </label>
      </div>
    </details>
    {!compact && canInstall && <Button variant={canStart ? "secondary" : "primary"} icon={<Download size={14} />}
      disabled={disabled || !accepted || !status?.root} onClick={() => void send("install")}>{installLabel}</Button>}
    {!compact && (external || (canInstall && !status?.installed)) && <details open={external || undefined}>
      <summary className="cursor-pointer text-daw-text">Use the separate ACE Music app</summary>
      <p className="mt-1"><External href={releases}>Get ACE Music</External> and select V1 Flash.
        Keep it open on this computer, wait for Flash to load, then choose Recheck.</p>
    </details>}
    {!compact && <AceFlashAttribution />}
  </section>;
}
