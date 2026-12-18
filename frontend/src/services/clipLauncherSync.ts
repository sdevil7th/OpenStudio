import { emptyLauncherRuntime, LAUNCH_QUANTIZE, launcherKey, launcherWireDocument, type LauncherDocument, type LauncherNativeState, type LauncherRuntime, type LauncherSlotState } from "../utils/clipLauncher";
import type { Track } from "../store/useDAWStore";

export interface LauncherSyncPort {
  configureClipLauncher(id: string, doc: LauncherDocument): Promise<{ success: boolean; error?: string; cancelled?: boolean }>;
  resetClipLauncher(): Promise<boolean>;
  setClipLauncherQuantize(mode: number): Promise<boolean>;
  getClipLauncherState(): Promise<LauncherNativeState>;
}
const slotFields = ["trackIndex", "slotIndex", "clipId", "state", "stopQueued", "preparing", "stretchLatencySamples", "stretchPayloadBytes", "position", "error"] as const satisfies readonly (keyof LauncherSlotState)[];
function equalSlot(left: LauncherSlotState | undefined, right: LauncherSlotState): boolean {
  if (!left) return false;
  for (const key of slotFields) if (!Object.is(left[key], right[key])) return false;
  return true;
}
/** Native polls create fresh wire objects even while stopped. Preserve equal
 * slots and skip publication entirely when nothing observable has changed. */
export function reconcileLauncherRuntime(current: LauncherRuntime, patch: Partial<LauncherRuntime>): LauncherRuntime {
  let slots = patch.slots;
  if (slots && slots !== current.slots) {
    let next: LauncherSlotState[] | undefined;
    for (let i = 0; i < slots.length; i++) {
      const old = current.slots[i], incoming = slots[i];
      const equal = equalSlot(old, incoming);
      if (!equal && !next) next = current.slots.slice(0, i);
      if (next) next.push(equal ? old : incoming);
    }
    slots = next ?? (slots.length === current.slots.length ? current.slots : current.slots.slice(0, slots.length));
  }
  for (const key in patch) {
    const field = key as keyof LauncherRuntime;
    if (!Object.is(current[field], field === "slots" ? slots : patch[field])) {
      return { ...current, ...patch, slots: slots ?? current.slots };
    }
  }
  return current;
}
export class ClipLauncherSyncController {
  private sequence = 0;
  private epoch = -1;
  private key = "";
  private quantize = "";
  private revision = "";
  private disposed = false;
  private polling = false;
  constructor(private readonly port: LauncherSyncPort, private readonly current: () => LauncherRuntime, private readonly changed: (runtime: LauncherRuntime) => void) {}
  private patch(value: Partial<LauncherRuntime>) {
    if (this.disposed) return;
    const current = this.current(), next = reconcileLauncherRuntime(current, value);
    if (next !== current) this.changed(next);
  }
  async update(doc: LauncherDocument, tracks: Track[], epoch: number, retry = 0) {
    if (this.disposed) return;
    const key = launcherKey(doc, tracks), context = `${epoch}:${retry}:${key}`;
    const newEpoch = this.epoch !== epoch; this.epoch = epoch;
    if (this.quantize !== doc.quantize) { this.quantize = doc.quantize; void this.port.setClipLauncherQuantize(LAUNCH_QUANTIZE.indexOf(doc.quantize)).catch(() => undefined); }
    if (context === this.key) return;
    this.key = context; const sequence = ++this.sequence, revision = crypto.randomUUID(); this.revision = "";
    if (newEpoch) this.changed({ ...emptyLauncherRuntime(), retry });
    this.patch({ ready: false, loading: true, error: "", key });
    try {
      if (newEpoch) await this.port.resetClipLauncher();
      if (this.disposed || sequence !== this.sequence) return;
      const result = await this.port.configureClipLauncher(revision, launcherWireDocument(doc, tracks));
      if (this.disposed || sequence !== this.sequence) return;
      if (!result?.success) { this.patch({ loading: false, ready: false, error: result?.cancelled ? "" : result?.error || "Launcher preparation failed." }); return; }
      this.revision = revision; this.patch({ revision, key, ready: true, loading: false, slots: [], error: "" }); await this.poll();
    } catch (error) { if (sequence === this.sequence) this.patch({ loading: false, ready: false, error: `Launcher preparation failed: ${String(error)}` }); }
  }
  async poll() {
    if (this.disposed || !this.revision || this.polling) return;
    this.polling = true; const revision = this.revision;
    try {
      const state = await this.port.getClipLauncherState();
      if (this.disposed || revision !== this.revision || state?.revision !== revision) return;
      if (!Array.isArray(state.slots) || state.slots.length > 256) throw new Error("Invalid launcher state.");
      const error = this.current().error;
      this.patch({ ...state, ready: true, error: error.startsWith("Launcher status unavailable:") ? "" : error });
    } catch (error) { if (revision === this.revision) this.patch({ ready: false, error: `Launcher status unavailable: ${String(error)}` }); }
    finally { this.polling = false; }
  }
  dispose() { this.disposed = true; ++this.sequence; this.revision = ""; void this.port.resetClipLauncher().catch(() => undefined); }
}
