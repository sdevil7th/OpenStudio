interface Interval { startTime: number; duration: number }
interface Entry { start: number; end: number; order: number }
interface Index { entries: Entry[]; maxEnd: Float64Array; size: number }
// Clip arrays are immutable store data. Weak ownership retires indexes with the
// document/history that owns them; scrolling never copies the complete session.
const indexes = new WeakMap<readonly Interval[], Index>();

function getIndex(clips: readonly Interval[]): Index {
  let index = indexes.get(clips);
  if (!index) {
    const entries = clips.map((clip, order) => ({ start: clip.startTime, end: clip.startTime + clip.duration, order }))
      .filter(entry => Number.isFinite(entry.start) && Number.isFinite(entry.end))
      .sort((a, b) => a.start - b.start || a.order - b.order);
    const size = 2 ** Math.ceil(Math.log2(Math.max(1, entries.length)));
    const maxEnd = new Float64Array(size * 2).fill(-Infinity);
    entries.forEach((entry, i) => { maxEnd[size + i] = entry.end; });
    for (let i = size - 1; i > 0; i--) maxEnd[i] = Math.max(maxEnd[i * 2], maxEnd[i * 2 + 1]);
    index = { entries, maxEnd, size }; indexes.set(clips, index);
  }
  return index;
}

export function queryTimelineClips<T extends Interval>(clips: readonly T[], start: number, end: number): T[] {
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return [];
  if (clips.length < 64) return clips.filter(clip => clip.startTime <= end && clip.startTime + clip.duration >= start);
  const index = getIndex(clips);
  const { entries, maxEnd, size } = index, orders: number[] = [];
  const visit = (node: number, lo: number, hi: number) => {
    if (lo >= entries.length || entries[lo].start > end || maxEnd[node] < start) return;
    if (hi - lo === 1) { orders.push(entries[lo].order); return; }
    const mid = (lo + hi) >>> 1;
    visit(node * 2, lo, mid); visit(node * 2 + 1, mid, hi);
  };
  visit(1, 0, size);
  // Preserve paint/hit precedence, including unsorted and overlapping clips.
  return orders.sort((a, b) => a - b).map(order => clips[order]);
}

// A hit needs only the last painted candidate, not a sorted array of every
// visible clip. Apply the pixel predicate at leaves so boundary rounding is
// identical to drawing; converting the pointer back to time can miss an edge.
function lastOrder<T extends Interval>(index: Index, clips: readonly T[], start: number, end: number,
  accepts: (clip: T) => boolean, node: number, lo: number, hi: number): number {
  if (lo >= index.entries.length || index.entries[lo].start > end || index.maxEnd[node] < start) return -1;
  if (hi - lo === 1) { const order = index.entries[lo].order; return accepts(clips[order]) ? order : -1; }
  const middle = (lo + hi) >>> 1;
  return Math.max(lastOrder(index, clips, start, end, accepts, node * 2, lo, middle),
    lastOrder(index, clips, start, end, accepts, node * 2 + 1, middle, hi));
}

export function findLastTimelineClip<T extends Interval>(clips: readonly T[], start: number, end: number,
  accepts: (clip: T) => boolean): T | undefined {
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return undefined;
  if (clips.length < 64) {
    for (let i = clips.length - 1; i >= 0; i--) {
      const clip = clips[i];
      if (clip.startTime <= end && clip.startTime + clip.duration >= start && accepts(clip)) return clip;
    }
    return undefined;
  }
  const index = getIndex(clips);
  const order = lastOrder(index, clips, start, end, accepts, 1, 0, index.size);
  return order < 0 ? undefined : clips[order];
}
