import { afterEach, describe, expect, it, vi } from "vitest";
import { createDefaultTrack, useDAWStore, type AudioClip } from "../store/useDAWStore";
import { getRegisteredActions } from "../store/actionRegistry";
import { queryTimelineClips } from "../utils/timelineClipIndex";
import { buildTimelineClipHitMap, findTimelineClipHit, TimelineClipHitIndex } from "../utils/timelineClipHitTest";
import { createPlaybackContentBoundsReader, getPlaybackContentBounds, shouldAutoStopPlayback } from "../utils/transportAutoStop";
import { planWaveformTiles, pruneWaveformWindows, readWaveformTileWindow } from "../utils/waveformTiles";
import { nativeBridge } from "../services/NativeBridge";
import { startMixerUISync } from "../utils/mixerWindowSync";
const initial = useDAWStore.getState();
afterEach(() => { vi.restoreAllMocks(); useDAWStore.setState(initial, true); });
const audio = (id: string, startTime: number, duration = 1): AudioClip => ({
  id, name: id, filePath: 'source.wav', startTime, duration, offset: 0, volumeDB: 0, fadeIn: 0, fadeOut: 0, color: '#456',
});

describe("large-session work bounds", () => {
  it("shares primary audio command lookup across scroll ticks and invalidates deletion/Undo", () => {
    let reads = 0;
    const clips = Array.from({ length: 1000 }, (_, i) => ({ ...audio(String(i), i), get id() { reads++; return String(i); } }));
    const tracks = [{ ...createDefaultTrack('commands', 'Commands'), clips }];
    const commands = getRegisteredActions().filter(a => a.id === 'edit.takeComp' || a.id === 'edit.audioWarp');
    useDAWStore.setState({ tracks, selectedClipIds: [], selectedClipId: null });
    expect(commands.every(c => !c.canHandleShortcut!())).toBe(true);
    expect(reads).toBe(0);
    useDAWStore.setState({ selectedClipId: '999' });
    expect(commands.every(c => c.canHandleShortcut!())).toBe(true);
    reads = 0;
    for (let i = 0; i < 60; i++) {
      useDAWStore.setState({ scrollX: i * 100, scrollY: i * 50 });
      expect(commands.every(c => c.canHandleShortcut!())).toBe(true);
    }
    expect(reads).toBe(0);
    useDAWStore.setState({ tracks: [{ ...tracks[0], clips: [] }] });
    expect(commands.every(c => !c.canHandleShortcut!())).toBe(true);
    useDAWStore.setState({ tracks });
    expect(commands.every(c => c.canHandleShortcut!())).toBe(true);
  });
  it("matches a linear reference for unsorted overlaps, long clips, and inclusive edges", () => {
    const clips = Array.from({ length: 1000 }, (_, i) => audio(String(i), (i * 37) % 300, i % 31 === 0 ? 1000 : i % 13));
    for (let time = 0; time < 1300; time += 7) {
      expect(queryTimelineClips(clips, time, time + 5)).toEqual(clips.filter(c => c.startTime <= time + 5 && c.startTime + c.duration >= time));
    }
    expect(queryTimelineClips(clips, NaN, 2)).toEqual([]);
  });
  it("reuses the immutable interval index and follows replacement arrays through Undo", () => {
    let reads = 0;
    const clips = Array.from({ length: 10000 }, (_, i) => ({ duration: 1, get startTime() { reads++; return i * 2; } }));
    expect(queryTimelineClips(clips, 100, 110)).toHaveLength(6);
    reads = 0;
    expect(queryTimelineClips(clips, 200, 210)).toHaveLength(6);
    expect(reads).toBe(0);
    const changed = clips.map((clip, i) => i === 100 ? { startTime: 99999, duration: 1 } : clip);
    expect(queryTimelineClips(changed, 200, 210)).toHaveLength(5);
    expect(queryTimelineClips(clips, 200, 210)).toHaveLength(6);
  });
  it("builds visible hit geometry with original track indices and overlap precedence", () => {
    const tracks = Array.from({ length: 128 }, (_, i) => ({ ...createDefaultTrack(String(i), `Track ${i}`),
      clips: Array.from({ length: 128 }, (_, j) => audio(`${i}-${j}`, j * 3, 4)) }));
    const args = { tracks, trackYs: tracks.map((_, i) => i * 100), trackHeight: 100, pixelsPerSecond: 100, scrollX: 3000 };
    const all = buildTimelineClipHitMap(args);
    const visible = buildTimelineClipHitMap({ ...args, viewport: { width: 1000, top: 1000, height: 300 } });
    expect(visible.length).toBeLessThan(30);
    for (let y = 1010; y < 1300; y += 30) for (let x = 0; x <= 1000; x += 25)
      expect(findTimelineClipHit(visible, x, y)).toEqual(findTimelineClipHit(all, x, y));
  });
  it("queries hit geometry lazily and matches paint order at fractional edges after edits and Undo", () => {
    let reads = 0;
    const tracks = Array.from({ length: 12 }, (_, i) => ({ ...createDefaultTrack(String(i), `Track ${i}`),
      clips: Array.from({ length: 100 }, (_, j) => ({ ...audio(`${i}-${j}`, 0, j % 13),
        get startTime() { reads++; return (j * 37) % 99 + .123; } })),
      midiClips: [{ id: `m-${i}`, name: 'MIDI', startTime: 10.123, duration: 8, events: [], color: '#456' }] }));
    const owner = new TimelineClipHitIndex();
    const args = { tracks, trackYs: tracks.map((_, i) => i * 80), trackHeight: 80,
      pixelsPerSecond: 73.791, scrollX: 771.125, viewport: { width: 1400, top: 40, height: 800 } };
    for (let i = 0; i < 1000; i++) owner.update({ ...args, scrollX: i * .71 });
    expect(reads).toBe(0); // Scroll commits do not enumerate clip rectangles.
    const compare = (view: typeof args | Omit<typeof args, 'viewport'>) => {
      owner.update(view);
      const reference = buildTimelineClipHitMap(view);
      for (const h of reference) for (const x of [h.x - 1e-9, h.x, h.x + 8, h.x + h.width / 2, h.x + h.width, h.x + h.width + 1e-9])
        for (const y of [h.y - .01, h.y, h.y + h.height, h.y + h.height + .01])
          expect(owner.find(x, y)).toEqual(findTimelineClipHit(reference, x, y));
    };
    compare(args);
    compare({ ...args, viewport: { ...args.viewport, top: 600, height: 150 }, scrollX: 1000 });
    const edited = tracks.map((t, i) => i ? t : { ...t, clips: [audio('0-99', 12.71, 3)], midiClips: [] });
    compare({ ...args, tracks: edited, trackYs: tracks.map((_, i) => i * 95), trackHeight: 95 });
    compare(args); // Immutable Undo, with the same IDs.
    compare({ ...args, tracks: tracks.slice(0, 2), viewport: undefined });
    owner.clear(); expect(owner.find(0, 50)).toBeNull();
  });
  it("reuses split availability on unrelated UI updates and invalidates every edit constraint", () => {
    const split = getRegisteredActions().find(a => a.id === 'edit.splitAtCursor')!.canHandleShortcut!;
    let reads = 0;
    const tracks = [{ ...createDefaultTrack('a', 'A'), clips: [{ ...audio('a', 0, 4),
      get startTime() { reads++; return 0; } }] },
      { ...createDefaultTrack('b', 'B'), clips: [{ ...audio('b', 0, 4), locked: true }] }];
    useDAWStore.setState({ tracks, selectedClipIds: [], selectedClipId: null, selectedTrackIds: [],
      globalLocked: false, lockSettings: { ...initial.lockSettings, items: false },
      transport: { ...initial.transport, currentTime: 2 } });
    expect(split()).toBe(true); reads = 0;
    for (let i = 0; i < 100; i++) { useDAWStore.setState({ scrollX: i, scrollY: i * 10 }); expect(split()).toBe(true); }
    expect(reads).toBe(0);
    useDAWStore.setState({ selectedClipIds: ['b'] }); expect(split()).toBe(false);
    useDAWStore.setState({ selectedClipIds: [], selectedClipId: 'b' }); expect(split()).toBe(false);
    useDAWStore.setState({ selectedClipId: 'missing', selectedTrackIds: ['b'] }); expect(split()).toBe(false);
    useDAWStore.setState({ selectedTrackIds: ['a'] }); expect(split()).toBe(true);
    useDAWStore.setState({ globalLocked: true }); expect(split()).toBe(false);
    useDAWStore.setState({ globalLocked: false, lockSettings: { ...initial.lockSettings, items: true } }); expect(split()).toBe(false);
    useDAWStore.setState({ lockSettings: { ...initial.lockSettings, items: false } }); expect(split()).toBe(true);
    useDAWStore.setState({ tracks: tracks.map(t => ({ ...t, frozen: true })) }); expect(split()).toBe(false);
    useDAWStore.setState({ tracks }); expect(split()).toBe(true);
    for (const currentTime of [0, 4, NaN]) {
      useDAWStore.setState({ transport: { ...initial.transport, currentTime } }); expect(split()).toBe(false);
    }
    useDAWStore.setState({ transport: { ...initial.transport, currentTime: 2 }, tracks: [] }); expect(split()).toBe(false);
    useDAWStore.setState({ tracks }); expect(split()).toBe(true);
  });
  it("caches playback bounds across clock ticks and invalidates content and loop edits", () => {
    const tracks = [{ clips: [audio('a', 10, 5)], midiClips: [] }];
    const read = createPlaybackContentBoundsReader();
    const loop = { loopEnabled: true, loopStart: 10, loopEnd: 15 };
    const before = read(tracks, loop);
    expect(read(tracks, { ...loop })).toBe(before);
    const outside = read(tracks, { ...loop, loopStart: 20, loopEnd: 30 });
    expect(outside).toEqual(getPlaybackContentBounds(tracks, { ...loop, loopStart: 20, loopEnd: 30 }));
    expect(outside.loopHasContent).toBe(false);
    const changed = [{ clips: [audio('a', 25, 10)], midiClips: [] }];
    expect(read(changed, loop).latestEndTime).toBe(35);
    const transport = { ...initial.transport, currentTime: 14.99, isPlaying: true, isRecording: false, loopEnabled: false };
    const options = { tracks, transport, metronomeEnabled: false, nextTime: 15.01 };
    expect(shouldAutoStopPlayback({ ...options, contentBounds: read(tracks, transport) })).toEqual(shouldAutoStopPlayback(options));
  });
  it("keeps joined waveform windows stable on unrelated arrivals and retires changed or evicted tiles", () => {
    const requests = planWaveformTiles('file.wav', 64, 0, 400000);
    const peak = { channels: [{ min: -.2, max: .2 }] };
    const sources = new Map(requests.map(r => [r.key, [peak]]));
    const windows = new Map();
    const first = readWaveformTileWindow(requests, sources, windows);
    const extended = new Map(sources).set('unrelated', [peak]);
    pruneWaveformWindows(extended, windows);
    expect(readWaveformTileWindow(requests, extended, windows)).toBe(first);
    extended.set(requests[0].key, [{ channels: [{ min: -.9, max: .9 }] }]);
    expect(readWaveformTileWindow(requests, extended, windows)).not.toBe(first);
    extended.delete(requests[1].key); pruneWaveformWindows(extended, windows);
    expect(windows.size).toBe(0);
    expect(readWaveformTileWindow(requests, extended, windows)).toBeUndefined();
  });
  it("preserves unchanged automation display identities and removes disabled lanes", () => {
    const track = (id: string, end: number) => ({ ...createDefaultTrack(id, id), automationReadEnabled: true,
      automationLanes: [{ id: `lane-${id}`, param: 'volume', visible: true, armed: false, readEnabled: true, mode: 'read' as const,
        points: [{ time: 0, value: .2 }, { time: 10, value: end }] }] });
    useDAWStore.setState({ tracks: [track('constant', .2), track('moving', .8)], masterAutomationLanes: [],
      automatedParamValues: {}, transport: { ...initial.transport, currentTime: 0 } });
    useDAWStore.getState().updateAutomatedValues();
    const before = useDAWStore.getState().automatedParamValues;
    useDAWStore.setState({ transport: { ...initial.transport, currentTime: 5 } });
    useDAWStore.getState().updateAutomatedValues();
    const after = useDAWStore.getState().automatedParamValues;
    expect(after.constant).toBe(before.constant); expect(after.moving).not.toBe(before.moving);
    useDAWStore.setState({ tracks: useDAWStore.getState().tracks.map(t => ({ ...t, automationReadEnabled: false })) });
    useDAWStore.getState().updateAutomatedValues(); expect(useDAWStore.getState().automatedParamValues).toEqual({});
  });
  it("refreshes cached command selection after replacement, locking, and Undo", () => {
    const actions = getRegisteredActions(), pitch = actions.find(a => a.id === 'edit.editPitch');
    expect(pitch).toBeDefined();
    const track = { ...createDefaultTrack('commands', 'Commands'), clips: [audio('clip', 0)] };
    useDAWStore.setState({ tracks: [track], selectedClipIds: ['clip'], selectedClipId: 'clip', globalLocked: false,
      lockSettings: { ...initial.lockSettings, items: false }, showPitchEditor: false });
    expect(pitch!.canHandleShortcut!()).toBe(true);
    const original = useDAWStore.getState().tracks;
    useDAWStore.setState({ tracks: [{ ...track, clips: [{ ...track.clips[0], locked: true }] }] });
    expect(pitch!.canHandleShortcut!()).toBe(false);
    useDAWStore.setState({ tracks: original }); expect(pitch!.canHandleShortcut!()).toBe(true);
    useDAWStore.setState({ selectedClipIds: [], selectedClipId: null }); expect(pitch!.canHandleShortcut!()).toBe(false);
  });
  it("does not reevaluate detached action predicates for display-only store changes", () => {
    vi.spyOn(nativeBridge, 'publishMixerUISnapshot').mockResolvedValue(true);
    vi.spyOn(nativeBridge, 'subscribe').mockReturnValue(() => {});
    let reads = 0;
    const track = { ...createDefaultTrack('meter', 'Meter'), clips: [audio('clip', 0)], get midiClips() { reads++; return []; } };
    useDAWStore.setState({ tracks: [track], selectedClipIds: [], selectedClipId: null });
    const stop = startMixerUISync();
    try {
      reads = 0;
      useDAWStore.setState({ meterLevels: { meter: .5 }, peakLevels: { meter: .5 }, automatedParamValues: { meter: { volume: .1 } } });
      expect(reads).toBe(0);
    } finally { stop(); }
  });
});
