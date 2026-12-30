import { nativeBridge } from "./NativeBridge";
import type { LinkedVideo } from "../utils/linkedVideo";

interface ThumbnailSource {
  filePath: string;
  sourceBytes: number;
  sourceModified: number;
  stream: number;
}

export interface VideoThumbnailRequest extends ThumbnailSource {
  key: string;
  time: number;
  absoluteTimestamp: true;
  thumbnail: true;
}

export type ThumbnailRole = "head" | "tail" | "visible";

export function videoThumbnailRequest(video: LinkedVideo, sourceOffset: number, role: ThumbnailRole = "head"): VideoThumbnailRequest {
  let offset = Math.max(0, sourceOffset);
  if (role === "visible") {
    // A representative frame in the middle of a wide clip can share a cache
    // entry over small scroll steps. A cut boundary needs its actual source time.
    const fps = video.frameRate.numerator / video.frameRate.denominator;
    offset = Math.floor(offset * fps + 1e-7) / fps;
  }
  const boundary = Math.round((video.startTimestamp + offset) * 1e9);
  // FFmpeg samples this clock in nanoseconds. Clip ends are exclusive.
  const timeNs = Math.max(Math.round(video.startTimestamp * 1e9), boundary - (role === "tail" ? 1 : 0));
  return {
    key: JSON.stringify([video.filePath, video.sourceBytes, video.sourceModified, video.videoStream, timeNs]),
    filePath: video.filePath, sourceBytes: video.sourceBytes, sourceModified: video.sourceModified, stream: video.videoStream,
    time: timeNs / 1e9, absoluteTimestamp: true, thumbnail: true,
  };
}

export interface VideoThumbnail { image?: HTMLImageElement; error?: string }
type Listener = (value: VideoThumbnail) => void;
interface Entry {
  request: VideoThumbnailRequest;
  value?: VideoThumbnail;
  listeners: Set<Listener>;
  bytes: number;
  used: number;
  generation: number;
  started: boolean;
  batchId?: string;
}

interface BatchRequest extends ThumbnailSource {
  requestId: string;
  times: number[];
}
interface ThumbnailReader {
  frame: (request: VideoThumbnailRequest) => Promise<unknown>;
  batch?: (request: BatchRequest) => Promise<unknown>;
  cancel?: (requestId: string) => Promise<unknown>;
}
const nativeReader: ThumbnailReader = {
  frame: request => nativeBridge.productionLibrary("videoFrame", request),
  batch: request => nativeBridge.productionLibrary("videoThumbnailBatch", request),
  cancel: requestId => nativeBridge.productionLibrary("videoThumbnailBatchCancel", { requestId }),
};
const decode = (data: string) => new Promise<HTMLImageElement>((resolve, reject) => {
  const image = new Image();
  image.onload = () => resolve(image);
  image.onerror = () => reject(Error("Thumbnail image could not be read."));
  image.src = data;
});
const unavailable = { error: "Video thumbnail unavailable" };
const maxBatchFrames = 8;
const maxBatchSeconds = 4;

// One owner per timeline. Mounted images can temporarily outlive cache eviction.
export class TimelineVideoThumbnails {
  private entries = new Map<string, Entry>();
  private queue: Entry[] = [];
  private waiters = new Set<() => void>();
  private batches = new Map<string, Entry[]>();
  private active = 0;
  private generation = 0;
  private disposed = false;
  private pumpScheduled = false;
  private clock = 0;
  private bytes = 0;

  constructor(private reader: ThumbnailReader = nativeReader, private decodeImage = decode, private budget = 16 * 1024 * 1024) {}

  subscribe(request: VideoThumbnailRequest, listener: Listener): () => void {
    if (this.disposed) return () => {};
    let entry = this.entries.get(request.key);
    if (!entry) {
      if (this.queue.length >= 64) {
        if (this.waiters.size >= 256) { listener({ error: "Thumbnail queue busy" }); return () => {}; }
        let release: (() => void) | undefined;
        const retry = () => { release = this.subscribe(request, listener); };
        this.waiters.add(retry);
        return () => { this.waiters.delete(retry); release?.(); };
      }
      entry = { request, listeners: new Set(), bytes: 0, used: 0, generation: this.generation, started: false };
      this.entries.set(request.key, entry);
      this.queue.push(entry);
    }
    entry.used = ++this.clock;
    entry.listeners.add(listener);
    if (entry.value) listener(entry.value);
    if (!this.reader.batch) this.pump();
    else if (!this.pumpScheduled) {
      this.pumpScheduled = true;
      queueMicrotask(() => { this.pumpScheduled = false; this.pump(); });
    }
    const owned = entry;
    return () => {
      owned.listeners.delete(listener);
      if (!owned.started && !owned.value && !owned.listeners.size) {
        if (this.entries.get(request.key) === owned) this.entries.delete(request.key);
        this.queue = this.queue.filter(item => item !== owned);
      }
      if (owned.batchId && !owned.value && !owned.listeners.size) {
        const id = owned.batchId;
        // Give the next React commit's subscriptions a chance to reuse the job.
        queueMicrotask(() => this.cancelIfOffscreen(id));
      }
    };
  }

  private cancelIfOffscreen(id: string) {
    const group = this.batches.get(id);
    if (!group || group.some(entry => entry.listeners.size || entry.value)) return;
    for (const entry of group) {
      if (this.entries.get(entry.request.key) === entry) this.entries.delete(entry.request.key);
    }
    this.batches.delete(id);
    void this.reader.cancel?.(id).catch(() => {});
  }

  private takeGroup(first: Entry) {
    const group = [first];
    const source = first.request;
    let low = source.time, high = source.time;
    if (!this.reader.batch) return group;
    // Share a decoder among nearby visible endpoints from the same source.
    // Far-apart head and tail frames retain their independent reads.
    for (let i = 0; i < this.queue.length && group.length < maxBatchFrames;) {
      const next = this.queue[i], r = next.request;
      const begin = Math.min(low, r.time), end = Math.max(high, r.time);
      if (r.filePath === source.filePath && r.stream === source.stream && r.sourceBytes === source.sourceBytes &&
          r.sourceModified === source.sourceModified && end - begin <= maxBatchSeconds &&
          !group.some(entry => entry.request.time === r.time)) {
        group.push(next);
        this.queue.splice(i, 1);
        low = begin; high = end;
      } else ++i;
    }
    return group.sort((a, b) => a.request.time - b.request.time);
  }

  private pump() {
    while (!this.disposed && this.active < 2 && this.queue.length) {
      const first = this.queue.shift()!;
      const group = this.takeGroup(first);
      for (const entry of group) entry.started = true;
      ++this.active;
      void this.load(group);
    }
    if (!this.disposed && this.queue.length < 64 && this.waiters.size) {
      const retry = this.waiters.values().next().value!;
      this.waiters.delete(retry);
      retry();
    }
  }

  private current(entry: Entry) {
    return !this.disposed && entry.generation === this.generation && this.entries.get(entry.request.key) === entry;
  }

  private publish(entry: Entry, value: VideoThumbnail, size: number) {
    if (entry.value || !this.current(entry)) return;
    entry.value = value;
    entry.bytes = size;
    entry.used = ++this.clock;
    this.bytes += size;
    for (const listener of entry.listeners) listener(value);
    this.prune();
  }

  private async acceptImage(entry: Entry, data: unknown) {
    if (!this.current(entry)) return;
    try {
      if (typeof data !== "string" || !data.startsWith("data:image/jpeg;base64,") || data.length > 128 * 1024) throw Error();
      const image = await this.decodeImage(data);
      if (!image.naturalWidth || image.naturalWidth > 160 || !image.naturalHeight || image.naturalHeight > 90) throw Error();
      this.publish(entry, { image }, data.length * 2 + image.naturalWidth * image.naturalHeight * 4 + 1024);
    } catch {
      this.publish(entry, unavailable, 1024);
    }
  }

  private async load(group: Entry[]) {
    const first = group[0];
    let id: string | undefined;
    try {
      if (group.length === 1) {
        const reply = await this.reader.frame(first.request) as { success?: boolean; image?: unknown } | null;
        if (reply?.success !== true) throw Error();
        await this.acceptImage(first, reply.image);
      } else {
        id = crypto.randomUUID();
        this.batches.set(id, group);
        for (const entry of group) entry.batchId = id;
        const { filePath, sourceBytes, sourceModified, stream } = first.request;
        const reply = await this.reader.batch!({
          requestId: id, filePath, sourceBytes, sourceModified, stream, times: group.map(entry => entry.request.time),
        }) as { success?: boolean; frames?: { time?: number; image?: unknown }[] } | null;
        if (reply?.success !== true || !Array.isArray(reply.frames) || reply.frames.length !== group.length ||
            !reply.frames.every((frame, i) => typeof frame?.time === "number" && Number.isFinite(frame.time) &&
              Math.round(frame.time * 1e9) === Math.round(group[i].request.time * 1e9))) throw Error();
        await Promise.all(reply.frames.map((frame, i) => this.acceptImage(group[i], frame.image)));
      }
    } catch {
      for (const entry of group) this.publish(entry, unavailable, 1024);
    } finally {
      if (id) this.batches.delete(id);
      --this.active;
      this.pump();
    }
  }

  private prune() {
    if (this.bytes <= this.budget && this.entries.size <= 192) return;
    const ready = [...this.entries.values()].filter(entry => entry.value).sort((a, b) => a.used - b.used);
    for (const entry of ready) {
      if (this.bytes <= this.budget && this.entries.size <= 192) break;
      this.entries.delete(entry.request.key);
      this.bytes -= entry.bytes;
    }
  }

  clear() {
    ++this.generation;
    this.entries.clear();
    this.queue = [];
    this.waiters.clear();
    this.bytes = 0;
    for (const id of this.batches.keys()) void this.reader.cancel?.(id).catch(() => {});
    this.batches.clear();
  }

  dispose() { this.disposed = true; this.clear(); }
  diagnostics() {
    return { active: this.active, queued: this.queue.length, waiting: this.waiters.size, entries: this.entries.size, bytes: this.bytes };
  }
}
