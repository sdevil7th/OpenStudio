export interface MediaPreviewState {
  state: "idle" | "loading" | "playing" | "stopped" | "ended" | "error";
  path: string;
  position: number;
  duration: number;
  volumeDb: number;
  error: string;
}

export const emptyMediaPreview: MediaPreviewState = {
  state: "idle", path: "", position: 0, duration: 0, volumeDb: -12, error: "",
};

export interface MediaPreviewPort {
  previewAudioFile(path: string, owner: string, range?: { start: number; end: number; match?:boolean }): Promise<MediaPreviewState>;
  stopPreview(owner: string): Promise<MediaPreviewState>;
  getMediaPreviewState(owner: string): Promise<MediaPreviewState>;
  seekMediaPreview(owner: string, seconds: number): Promise<MediaPreviewState>;
  setMediaPreviewVolume(owner: string, decibels: number): Promise<MediaPreviewState>;
}

// One owner per visible panel lifetime. Late replies may not resurrect stopped
// previews; cleanup from an older panel may not stop a newer panel's audition.
export class MediaPreviewController {
  private readonly owner = crypto.randomUUID();
  private revision = 0;
  private disposed = false;
  private polling = false;
  private state: MediaPreviewState = { ...emptyMediaPreview };

  constructor(private readonly port: MediaPreviewPort, private readonly changed: (state: MediaPreviewState) => void) {}

  private update(state: MediaPreviewState) {
    this.state = state;
    this.changed(state);
  }

  private async command(request: () => Promise<MediaPreviewState>) {
    if (this.disposed) return;
    const revision = ++this.revision;
    try {
      const state = await request();
      if (!this.disposed && revision === this.revision) this.update(state);
    } catch (error) {
      if (!this.disposed && revision === this.revision) {
        this.update({ ...this.state, state: "error", error: `Preview unavailable: ${error instanceof Error ? error.message : String(error)}` });
        void this.port.stopPreview(this.owner).catch(() => undefined);
      }
    }
  }

  start(path: string, range?: { start: number; end: number; match?:boolean }) {
    if (this.disposed) return Promise.resolve();
    this.update({ ...this.state, path, state: "loading", position: 0, duration: 0, error: "" });
    return this.command(() => this.port.previewAudioFile(path, this.owner, range));
  }

  stop() {
    if (this.disposed || !this.state.path) return Promise.resolve();
    this.update({ ...this.state, state: "stopped", error: "" });
    return this.command(() => this.port.stopPreview(this.owner));
  }

  seek(seconds: number) {
    return this.command(() => this.port.seekMediaPreview(this.owner, seconds));
  }

  volume(decibels: number) {
    return this.command(() => this.port.setMediaPreviewVolume(this.owner, decibels));
  }

  async poll() {
    if (this.disposed || this.polling || !["playing", "loading"].includes(this.state.state)) return;
    const revision = this.revision;
    this.polling = true;
    try {
      const state = await this.port.getMediaPreviewState(this.owner);
      if (!this.disposed && revision === this.revision) this.update(state);
    } catch (error) {
      if (!this.disposed && revision === this.revision) {
        this.update({ ...this.state, state: "error", error: `Preview status unavailable: ${String(error)}` });
        void this.port.stopPreview(this.owner).catch(() => undefined);
      }
    } finally {
      this.polling = false;
    }
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    ++this.revision;
    void this.port.stopPreview(this.owner).catch(() => undefined);
  }
}
