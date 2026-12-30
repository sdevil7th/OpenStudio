import type { MIDIEvent } from "../store/useDAWStore";
import { emptyMediaPreview, MediaPreviewController, type MediaPreviewPort, type MediaPreviewState } from "./mediaPreview";

export interface DrumPreviewRequest { events: MIDIEvent[]; duration: number }
export interface DrumPreviewAddress { trackId: string; fxIndex: number; instanceId: string }
export interface DrumPreviewResult { success: boolean; filePath?: string; duration?: number; tailTruncated?: boolean; attenuationDb?: number; error?: string; cancelled?: boolean }
export interface DrumPreviewPort extends MediaPreviewPort {
  renderDrumPatternPreview(id: string, address: DrumPreviewAddress, request: DrumPreviewRequest): Promise<DrumPreviewResult>;
  cancelDrumPatternPreview(id: string): Promise<boolean>;
  discardDrumPatternPreview(path: string): Promise<boolean>;
}
export interface DrumPreviewState { busy: boolean; error: string; tailTruncated: boolean; audio: MediaPreviewState }
export const emptyDrumPreview: DrumPreviewState = { busy: false, error: "", tailTruncated: false, audio: emptyMediaPreview };

/** Own both a cancellable render and an isolated output-player lease. Late
 * results are discarded, and a temporary file is deleted only after stop. */
export class DrumPatternPreviewController {
  private revision = 0;
  private requestId = "";
  private file = "";
  private disposed = false;
  private state = { ...emptyDrumPreview };
  private readonly player: MediaPreviewController;
  constructor(private readonly port: DrumPreviewPort, private readonly changed: (state: DrumPreviewState) => void) {
    this.player = new MediaPreviewController(port, audio => {
      this.update({ audio, ...(audio.error ? { error: audio.error } : {}) });
      if (["ended", "error"].includes(audio.state)) void this.stop();
    });
  }
  private update(patch: Partial<DrumPreviewState>) { this.state = { ...this.state, ...patch }; if (!this.disposed) this.changed(this.state); }
  async stop() {
    ++this.revision;
    const id = this.requestId, path = this.file; this.requestId = ""; this.file = "";
    this.update({ busy: false });
    if (id) void this.port.cancelDrumPatternPreview(id).catch(() => undefined);
    await this.player.stop();
    if (path) await this.port.discardDrumPatternPreview(path).catch(() => false);
  }
  async start(address: DrumPreviewAddress, request: DrumPreviewRequest, current: () => boolean = () => true) {
    const stopping = this.stop(), revision = this.revision;
    await stopping;
    if (this.disposed || revision !== this.revision || !current()) return;
    const id = crypto.randomUUID(); this.requestId = id;
    this.update({ busy: true, error: "", tailTruncated: false });
    try {
      const result = await this.port.renderDrumPatternPreview(id, address, request);
      if (this.disposed || revision !== this.revision || !current()) {
        if (!this.disposed && revision === this.revision) { this.requestId = ""; this.update({ busy: false }); }
        if (result.filePath) await this.port.discardDrumPatternPreview(result.filePath); return;
      }
      this.requestId = "";
      if (!result.success || !result.filePath || !Number.isFinite(result.duration) || result.duration! <= 0 || result.duration! > 64.01) {
        if (result.filePath) await this.port.discardDrumPatternPreview(result.filePath);
        this.update({ busy: false, error: result.cancelled ? "" : result.error || "The drum audition response was invalid." }); return;
      }
      this.file = result.filePath; this.update({ busy: false, tailTruncated: result.tailTruncated === true });
      await this.player.start(result.filePath);
    } catch (error) {
      if (revision === this.revision && !this.disposed) { this.requestId = ""; this.update({ busy: false, error: `Pattern audition failed: ${String(error)}` }); }
    }
  }
  poll() { return this.player.poll(); }
  volume(value: number) { return this.player.volume(value); }
  dispose() { this.disposed = true; void this.stop().finally(() => this.player.dispose()); }
}
