import type { Track } from "../store/useDAWStore";
export const WORKSPACE_REGIONS = [
  { id: "tracks", name: "Track controls" },
  { id: "timeline", name: "Timeline" },
  { id: "transport", name: "Transport" },
  { id: "midi", name: "MIDI editor" },
  { id: "mixer", name: "Mixer" },
  { id: "toolbar", name: "Main toolbar" },
] as const;
export type WorkspaceRegion = (typeof WORKSPACE_REGIONS)[number]["id"];
let availabilitySnapshot: Set<string> | undefined;
const regionElements = new WeakMap<Document, { elements: HTMLElement[]; observer: MutationObserver; dirty: boolean }>();
function currentRegionElements(owner: Document): HTMLElement[] {
  const selector = "[data-workspace-region]", Observer = owner.defaultView?.MutationObserver;
  if (!Observer) return [...owner.querySelectorAll<HTMLElement>(selector)];
  let entry = regionElements.get(owner);
  const invalidate = (records: MutationRecord[]) => {
    if (!entry || entry.dirty) return;
    entry.dirty = records.some(record => record.type === "attributes" || [...record.addedNodes, ...record.removedNodes]
      .some(node => node.nodeType === 1 && ((node as Element).matches(selector) || (node as Element).querySelector(selector))));
  };
  if (!entry) {
    entry = { elements: [], dirty: true, observer: new Observer(invalidate) };
    entry.observer.observe(owner, { subtree: true, childList: true, attributes: true, attributeFilter: ["data-workspace-region"] });
    regionElements.set(owner, entry);
  }
  // Synchronous callers can arrive before the observer's microtask delivery.
  invalidate(entry.observer.takeRecords());
  if (entry.dirty) { entry.elements = [...owner.querySelectorAll<HTMLElement>(selector)]; entry.dirty = false; }
  return entry.elements;
}
/** Cache element membership; visibility/inert state is checked afresh each pass. */
export function withWorkspaceRegionAvailability<T>(read: () => T): T {
  if (availabilitySnapshot || typeof document === "undefined") return read();
  availabilitySnapshot = new Set(currentRegionElements(document)
    .filter(element => element.getClientRects().length > 0 && !element.closest("[inert]"))
    .map(element => element.dataset.workspaceRegion!));
  try { return read(); } finally { availabilitySnapshot = undefined; }
}
export function workspaceRegionAvailable(id: WorkspaceRegion): boolean {
  if (availabilitySnapshot) return availabilitySnapshot.has(id);
  if (typeof document === "undefined") return false;
  return [
    ...document.querySelectorAll<HTMLElement>(
      `[data-workspace-region="${id}"]`,
    ),
  ].some((element) => element.getClientRects().length > 0 && !element.closest("[inert]"));
}
/** Wait for modal ownership to retire before moving focus into the workspace. */
export function requestWorkspaceFocus(id: WorkspaceRegion): void {
  if (
    typeof document === "undefined" ||
    typeof requestAnimationFrame === "undefined"
  )
    return;
  let attempts = 0;
  const focus = () => {
    if (document.querySelector('[data-modal-root="true"]')) {
      if (++attempts < 40) requestAnimationFrame(focus);
      return;
    }
    const element = [
      ...document.querySelectorAll<HTMLElement>(
        `[data-workspace-region="${id}"]`,
      ),
    ].find(
      (item) => item.getClientRects().length > 0 && !item.closest("[inert]"),
    );
    element?.focus();
  };
  requestAnimationFrame(focus);
}
export interface ArrangementEntry {
  key: string;
  trackId: string;
  clipId?: string;
  kind: "track" | "audio" | "midi";
  name: string;
  trackName: string;
  start: number;
  duration?: number;
  muted?: boolean;
  locked?: boolean;
}
export function arrangementEntries(
  tracks: readonly Track[],
  query: string,
): ArrangementEntry[] {
  const words = query.toLocaleLowerCase().trim().split(/\s+/).filter(Boolean),
    result: ArrangementEntry[] = [];
  for (const track of tracks) {
    const trackText = [track.name, track.type, track.notes ?? ""].join(" ");
    const matches = (text: string) =>
      words.every((word) => text.toLocaleLowerCase().includes(word));
    if (matches(trackText))
      result.push({
        key: `track:${track.id}`,
        trackId: track.id,
        kind: "track",
        name: track.name,
        trackName: track.name,
        start: 0,
      });
    const clips = [
      ...track.clips.map((clip) => ({ ...clip, kind: "audio" as const })),
      ...track.midiClips.map((clip) => ({ ...clip, kind: "midi" as const })),
    ].sort((a, b) => a.startTime - b.startTime || a.name.localeCompare(b.name));
    for (const clip of clips)
      if (matches(`${trackText} ${clip.name} ${clip.kind}`))
        result.push({
          key: `${clip.kind}:${track.id}:${clip.id}`,
          trackId: track.id,
          clipId: clip.id,
          kind: clip.kind,
          name: clip.name,
          trackName: track.name,
          start: clip.startTime,
          duration: clip.duration,
          muted: clip.muted,
          locked: clip.locked,
        });
  }
  return result;
}
