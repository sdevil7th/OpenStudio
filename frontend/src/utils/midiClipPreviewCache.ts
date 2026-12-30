import type { MIDIClip, MIDIEvent } from "../store/useDAWStore";
import { visitVisibleMIDIEventsForClip } from "./midiClipSerialization";
import { MIDIThumbnailIndex } from "./midiPreview";

/** Historical previews have a separate budget from document data and mounted
 * visible clips. An oversized preview is owned only by its mounted component. */
export class MIDIClipPreviewCache {
  private entries = new Map<MIDIClip, { index: MIDIThumbnailIndex; events: number }>();
  private eventCount = 0;
  constructor(private readonly maximumEvents = 65536, private readonly maximumEntries = 128) {}

  get(clip: MIDIClip): MIDIThumbnailIndex {
    const cached = this.entries.get(clip);
    if (cached) {
      this.entries.delete(clip); this.entries.set(clip, cached);
      return cached.index;
    }
    // Thumbnails need timing, pitch and note-on/off semantics, not copied
    // expression metadata, pair IDs or editor note objects. Count every emitted
    // event for the existing budget, even controllers that cannot draw a bar.
    const events: Array<MIDIEvent & { order: number }> = [];
    let eventCount = 0;
    const append = (source: MIDIEvent, order: number, timestamp: number,
      note = source.note, channel = source.channel, velocity = source.velocity) => {
      eventCount++;
      if (note !== undefined && (source.type === "noteOn" || source.type === "noteOff")) {
        events.push({ type: source.type, timestamp, note, channel, velocity, order });
      }
    };
    visitVisibleMIDIEventsForClip(clip, { note: append, event: append });
    events.sort((a, b) => a.timestamp - b.timestamp || a.order - b.order);
    const index = new MIDIThumbnailIndex();
    index.update(events);
    if (eventCount > this.maximumEvents || this.maximumEntries < 1) return index;
    while (this.entries.size > 0 && (this.entries.size >= this.maximumEntries
      || this.eventCount + eventCount > this.maximumEvents)) {
      const oldest = this.entries.keys().next().value!;
      this.eventCount -= this.entries.get(oldest)!.events;
      this.entries.delete(oldest);
    }
    this.entries.set(clip, { index, events: eventCount });
    this.eventCount += eventCount;
    return index;
  }

  clear(): void { this.entries.clear(); this.eventCount = 0; }
  get statistics() { return { entries: this.entries.size, events: this.eventCount }; }
}
