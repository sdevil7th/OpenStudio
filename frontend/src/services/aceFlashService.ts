import type { AIGenerationPreflight } from "./NativeBridge";

export type AceMusicAction = "status" | "refresh" | "choose" | "install" | "cancel" | "start" | "stop";
const states = ["missing", "incomplete", "available", "installed", "installing", "starting",
  "ready", "stopping", "stopped", "error", "checking", "unsupported"] as const;

export interface AceMusicStatus {
  state: typeof states[number];
  message: string;
  root: string;
  progress?: number;
  owned: boolean;
  installed: boolean;
  needsConnector?: boolean;
  busy: boolean;
}

export function unmanagedAceMusic(message = ""): AceMusicStatus {
  return { state: "unsupported", message, root: "", owned: false, installed: false, busy: false };
}

// Never infer that an install exists, that a service is owned or that the
// device is idle from a malformed bridge reply. External verification remains available.
export function parseAceMusicStatus(value: unknown): AceMusicStatus {
  const invalid = () => unmanagedAceMusic("Could not verify managed Flash setup. Recheck the local connection.");
  if (!value || typeof value !== "object" || Array.isArray(value)) return invalid();
  const data = value as Record<string, unknown>;
  const state = states.find(candidate => candidate === data.state);
  if (!state || typeof data.message !== "string" || typeof data.root !== "string"
      || typeof data.owned !== "boolean" || typeof data.installed !== "boolean" || typeof data.busy !== "boolean") return invalid();
  const progress = typeof data.progress === "number" && Number.isFinite(data.progress)
    && data.progress >= 0 && data.progress <= 1 ? data.progress : undefined;
  return { state, message: data.message.slice(0, 4096), root: data.root.slice(0, 32768),
    ...(data.needsConnector === true ? { needsConnector: true } : {}),
    installed: data.installed, owned: data.owned, busy: data.busy, progress };
}

export function aceMusicPending(state: AceMusicStatus["state"]) {
  return state === "checking" || state === "starting" || state === "stopping" || state === "installing";
}

export type FlashReadiness = "checking" | "loading" | "offline" | "license" | "ready" | "autostart";

/** A verified local installation and a service on the port are separate facts.
 * Never offer to launch a second server over a busy, warming or wrong-model server. */
export function flashConnection(status: AceMusicStatus | undefined, report: AIGenerationPreflight | undefined,
  accepted: boolean, pending: boolean) {
  const state = status?.state;
  const waiting = !!state && aceMusicPending(state);
  const check = pending || !status || (!waiting && !status.busy && !report);
  const managed = !!status && state !== "unsupported";
  const ready = !check && !waiting && !status?.busy && report?.status === "ready";
  const offline = !check && !waiting && !status?.busy && !status?.owned
    && report?.status === "unavailable" && report.offline === true;
  const installed = status?.installed && (state === "installed" || state === "stopped");
  const canStart = !!(managed && offline && (installed || (state === "error" && status?.installed)));
  // Without the private connector a clean Windows machine cannot run the
  // probe yet. Setup checks the port before touching the service or weights.
  const bootstrap = status?.needsConnector === true && !status.installed && !status.owned
    && !status.busy && !check && report?.status === "unavailable";
  const canInstall = managed && (offline || bootstrap) && (state === "missing" || state === "available" || state === "incomplete" || state === "error");
  const canStop = !!status?.owned && (state === "starting" || state === "ready" || state === "error");
  const readiness: FlashReadiness = check || state === "checking" ? "checking"
    : waiting || report?.loading ? "loading"
    : !ready && !(canStart && installed) ? "offline"
    : !accepted ? "license" : ready ? "ready" : "autostart";
  return { readiness, check, waiting, ready, canStart, canInstall, canStop };
}
