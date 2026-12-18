import type { AudioDeviceConfig, AudioDeviceDraft, AudioDeviceSetupResponse } from "../services/NativeBridge";

export const wasapiModes = [
  { value: "Windows Audio", label: "Shared" },
  { value: "Windows Audio (Exclusive Mode)", label: "Exclusive" },
  { value: "Windows Audio (Low Latency Mode)", label: "Shared Low Latency" },
];
export const isWasapiType = (type: string) => wasapiModes.some((mode) => mode.value === type);

export const audioDeviceDraft = (current: AudioDeviceDraft): AudioDeviceDraft => ({
  audioDeviceType: current.audioDeviceType,
  inputDevice: current.inputDevice,
  outputDevice: current.outputDevice,
  sampleRate: current.sampleRate,
  bufferSize: current.bufferSize,
});

/** A successful driver restart can still choose a different rate or buffer. */
export function audioDeviceAcceptanceNotice(requested: AudioDeviceDraft, accepted: AudioDeviceDraft): string | null {
  const changes: string[] = [];
  if (requested.bufferSize > 0 && requested.bufferSize !== accepted.bufferSize)
    changes.push(`Requested ${requested.bufferSize} samples; the driver accepted ${accepted.bufferSize} samples.`);
  if (requested.sampleRate > 0 && requested.sampleRate !== accepted.sampleRate)
    changes.push(`Requested ${requested.sampleRate} Hz; the driver accepted ${accepted.sampleRate} Hz.`);
  return changes.length ? changes.join(" ") : null;
}

/** Driver readback is distinct from one processing buffer and measured loopback. */
export function audioDeviceLatencySummary(current: AudioDeviceConfig) {
  if (current.audioDeviceRunning === false || !Number.isFinite(current.sampleRate) || current.sampleRate <= 0) return null;
  const milliseconds = (samples: number | null | undefined) => typeof samples === "number" && Number.isFinite(samples) && samples >= 0
    ? samples * 1000 / current.sampleRate : null;
  return { inputMs: milliseconds(current.inputLatencySamples), outputMs: milliseconds(current.outputLatencySamples),
    bufferMs: current.bufferSize > 0 ? milliseconds(current.bufferSize) : null };
}

interface SettingsState {
  setup: AudioDeviceSetupResponse | null;
  applied: AudioDeviceSetupResponse | null;
  loading: boolean;
  resolving: boolean;
  error: string | null;
}

/** Owns one modal session. Only the latest revision may publish async results. */
export class AudioSettingsSession {
  private revision = 0;
  private listeners = new Set<() => void>();
  private state: SettingsState = { setup: null, applied: null, loading: false, resolving: false, error: null };

  constructor(private query: (draft: AudioDeviceDraft) => Promise<AudioDeviceSetupResponse>) {}

  getSnapshot = () => this.state;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
  private publish(next: Partial<SettingsState>) {
    this.state = { ...this.state, ...next };
    this.listeners.forEach((listener) => listener());
  }
  invalidate = () => { ++this.revision; };
  setError = (error: string | null) => this.publish({ error });

  async load(read: () => Promise<AudioDeviceSetupResponse>) {
    const revision = ++this.revision;
    this.publish({ setup: null, loading: true, resolving: false, error: null });
    try {
      const setup = await read();
      if (revision !== this.revision) return;
      this.publish({ setup, applied: setup, loading: false });
    } catch (error) {
      if (revision === this.revision)
        this.publish({ loading: false, error: error instanceof Error ? error.message : String(error) });
    }
  }

  acceptApplied(setup: AudioDeviceSetupResponse, preserveDraft = false) {
    ++this.revision;
    this.publish({ applied: setup, setup: preserveDraft ? this.state.setup : setup, error: null, resolving: false });
  }

  /** Observe cached native changes without overwriting edits or late-query guards. */
  observeApplied(setup: AudioDeviceSetupResponse) {
    const previous = this.state.applied;
    if (!previous || this.state.loading) return;
    if (setup.deviceGeneration !== undefined && previous.deviceGeneration !== undefined
      && setup.deviceGeneration < previous.deviceGeneration) return;
    if (JSON.stringify(setup) === JSON.stringify(previous)) return;
    const pending = this.state.resolving || (this.state.setup &&
      JSON.stringify(audioDeviceDraft(this.state.setup.current)) !== JSON.stringify(audioDeviceDraft(previous.current)));
    const { deviceGeneration: _oldGeneration, ...oldDetails } = previous;
    const { deviceGeneration: _newGeneration, ...newDetails } = setup;
    if (JSON.stringify(oldDetails) === JSON.stringify(newDetails)) {
      this.publish({ applied: setup });
      return;
    }
    ++this.revision;
    this.publish({ applied: setup, setup: pending ? this.state.setup : setup, resolving: false,
      error: pending ? "The audio device changed. Your pending choices are retained; choose Retry to refresh their available options." : null });
  }

  async select(change: Partial<AudioDeviceDraft>) {
    if (!this.state.setup) return;
    const revision = ++this.revision;
    const current = { ...this.state.setup.current, ...change };
    const deviceChanged = (["audioDeviceType", "inputDevice", "outputDevice"] as const)
      .some((key) => change[key] !== undefined && change[key] !== this.state.setup!.current[key]);
    if (deviceChanged) {
      current.sampleRate = change.sampleRate ?? 0;
      current.bufferSize = change.bufferSize ?? 0;
    }
    this.publish({ setup: { ...this.state.setup, current, adjustments: [] }, resolving: true, error: null });
    try {
      const setup = await this.query(audioDeviceDraft(current));
      if (revision !== this.revision) return;
      // Failed discovery can return the still-running device's snapshot. Keep
      // the requested choices for Retry/correction, while retaining the failed
      // result's unavailable capabilities and error so it cannot be applied.
      const pendingSetup = setup.error
        ? { ...setup, current: { ...setup.current, ...audioDeviceDraft(current) } }
        : setup;
      this.publish({ setup: pendingSetup, resolving: false, error: setup.error || null });
    } catch (error) {
      if (revision === this.revision)
        this.publish({ resolving: false, error: error instanceof Error ? error.message : String(error) });
    }
  }
}
