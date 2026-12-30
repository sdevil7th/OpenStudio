import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createDefaultTrack, createFreshProjectDocumentState, useDAWStore, type MIDIClip } from "../store/useDAWStore";
import { commandManager } from "../store/commands";
import { nativeBridge } from "../services/NativeBridge";
import { advanceProjectEpoch, getProjectEpoch } from "../utils/projectLifetime";
import { capturedLauncherTracks, createLauncherDocument, emptyLauncherRuntime, launcherAudioSources, launcherKey, launcherWireDocument, parseLauncherDocument, relinkLauncher, resizeLauncher, type LauncherCapture } from "../utils/clipLauncher";
import { launcherMIDISnapshot, capturedLauncherMIDITracks } from "../utils/launcherMIDI";
import { musicalWarpClock } from "../utils/audioWarp";
import { serializeMIDIClipsForBackend } from "../utils/midiClipSerialization";
import { parseValidatedProject } from "../utils/projectValidation";
import { reconcileLauncherRuntime } from "../services/clipLauncherSync";

const initial = useDAWStore.getState(), state = () => useDAWStore.getState();
const clip = (): MIDIClip => ({ id: "original-midi", name: "Phrase", startTime: 4, duration: 1, sourceStart: 0, offset: .25, loopEnabled: false, color: "#123456",
  events: [{ type: "programChange", timestamp: 0, value: 5, channel: 2 }, { type: "cc", timestamp: .1, controller: 64, value: 127, channel: 2 },
    { type: "noteOn", timestamp: .2, note: 69, velocity: 100, channel: 2, notePairId: "source-pair" },
    { type: "polyPressure", timestamp: .3, note: 69, value: 55, channel: 2 }, { type: "noteOff", timestamp: .75, note: 69, velocity: 31, releaseVelocity: 31, channel: 2, notePairId: "source-pair" },
    { type: "pitchBend", timestamp: .8, value: 10000, channel: 2 }, { type: "cc", timestamp: 1, controller: 64, value: 0, channel: 2 }] });
const clock = () => musicalWarpClock(120, [{ time: 4.5, tempo: 60 }]);
const document = () => { const d = resizeLauncher(createLauncherDocument(), 2, 2); d.trackIds = ["instrument", "audio"]; d.slots[0][0] = launcherMIDISnapshot(clip(), clock()); return d; };
beforeEach(() => {
  commandManager.clear(); useDAWStore.setState({ ...initial, ...createFreshProjectDocumentState(),
    tracks: [{ ...createDefaultTrack("instrument", "Instrument", undefined, "instrument"), midiClips: [clip()] }, createDefaultTrack("audio", "Audio")],
    transport: { ...initial.transport, isPlaying: false, isRecording: false }, clipLauncher: document(),
    launcherRuntime: { ...emptyLauncherRuntime(), captureId: "take", captureReady: true, captureEpoch: getProjectEpoch() },
    syncClipsWithBackend: vi.fn(async () => {}), globalLocked: false, lockSettings: { ...initial.lockSettings, items: false }, isProjectLoading: false, projectRestoreError: "" });
  vi.spyOn(nativeBridge,"setTrackMIDIClips").mockResolvedValue(true);
  vi.spyOn(nativeBridge,"discardLauncherCapture").mockResolvedValue(true);
});
afterEach(async () => { await commandManager.whenIdle(); vi.restoreAllMocks(); commandManager.clear(); useDAWStore.setState(initial); });

describe("MIDI slot source and migration", () => {
  it("retains immutable trim history for native note/controller chase and maps event beats through tempo changes", () => {
    const source = clip(), snapshot = launcherMIDISnapshot(source, clock());
    expect(snapshot.lengthBeats).toBeCloseTo(1.5); expect(snapshot.beatEvents!.find(e => e.type === "noteOn")!.timestamp).toBeCloseTo(-.1);
    expect(snapshot.beatEvents!.find(e => e.type === "noteOff")!.timestamp).toBeCloseTo(1);
    expect(snapshot.beatEvents!.find(e => e.type === "noteOff")!.releaseVelocity).toBe(31);
    source.events[2].velocity = 1; expect(snapshot.midiSource!.events[2].velocity).toBe(100);
    expect(snapshot.beatEvents!.find(e => e.type === "noteOn")!.velocity).toBe(100);
  });
  it("materialises bounded repeated source loops", () => {
    const source = { ...clip(), duration: 2, offset: 0, loopEnabled: true, sourceLength: 1, loopLength: 1 };
    const snapshot = launcherMIDISnapshot(source, musicalWarpClock(120, []));
    expect(snapshot.beatEvents!.filter(e => e.type === "noteOn")).toHaveLength(2); expect(snapshot.lengthBeats).toBe(4);
  });
  it("bakes deterministic chance/mute and source MIDI modifiers once", () => {
    const source = clip(); source.events[2].probability = 0;
    expect(launcherMIDISnapshot(source,clock()).beatEvents!.some(e => e.type === "noteOn")).toBe(false);
    const shifted = launcherMIDISnapshot(clip(),clock(),[{id:"pitch",type:"pitch",enabled:true,semitones:12}]);
    expect(shifted.beatEvents!.find(e => e.type === "noteOn")!.note).toBe(81);
  });
  it("round-trips old audio and new MIDI documents without resolving snapshots again", () => {
    const d = document(); const parsed = parseValidatedProject(JSON.stringify({ tracks: state().tracks, clipLauncher: d }));
    expect(parsed.clipLauncher).toEqual(d); expect(launcherAudioSources(d)).toEqual([]);
    expect(relinkLauncher(d,"","C:/wrong.wav")).toEqual(d);
    expect(parseLauncherDocument({ numTracks:1,numSlots:1,quantize:"none",slots:[[{filePath:"C:/old.wav",name:"Old",duration:1}]] },[{id:"audio"}]).slots[0][0]!.clip.filePath).toBe("C:/old.wav");
  });
  it("routes MIDI to instrument/MIDI tracks alongside ordinary arrangement MIDI", () => {
    const d = document(); expect(launcherWireDocument(d,state().tracks).trackIds[0]).toBe("instrument");
    expect(launcherWireDocument(d,[{...state().tracks[0],type:"audio"}]).trackIds[0]).toBeNull();
    expect(launcherWireDocument(d,[{...state().tracks[0],frozen:true}]).trackIds[0]).toBeNull();
    expect(launcherKey(d,state().tracks)).toBe(launcherKey(d,[{...state().tracks[0],midiClips:[]},state().tracks[1]]));
  });
  it.each(["toggle","next","bad-channel","bad-event","bad-position","many-events","mixed"])("rejects unsupported or malformed %s slots", variant => {
    const d = document(), slot = d.slots[0][0]!;
    if (variant === "toggle") slot.mode = "toggle";
    if (variant === "next") slot.follow = "next";
    if (variant === "bad-channel") slot.beatEvents![0].channel = 17;
    if (variant === "bad-event") (slot.beatEvents![0] as any).type = "sysex";
    if (variant === "bad-position") slot.beatEvents![0].timestamp = NaN;
    if (variant === "many-events") slot.beatEvents = Array(8193).fill(slot.beatEvents![0]);
    if (variant === "mixed") d.slots[0][1] = {id:"audio",clip:{id:"a",name:"A",filePath:"C:/a.wav",startTime:0,duration:1,color:"#fff",offset:0,volumeDB:0,fadeIn:0,fadeOut:0},mode:"loop",follow:"none",followBeats:4};
    expect(() => parseLauncherDocument(d)).toThrow();
  });
  it("bounds expansion before attempting a huge source loop/trim projection", () => {
    expect(() => launcherMIDISnapshot({...clip(),loopEnabled:true,loopLength:.01,sourceLength:.01,offset:1000000},clock())).toThrow("8,192");
  });
  it("copies MIDI with one ordinary slot Undo/Redo", () => {
    useDAWStore.setState({selectedClipId:clip().id,clipLauncher:resizeLauncher(createLauncherDocument(),1,2)});
    state().copySelectedClipToLauncher(0,0); const slot=state().clipLauncher.slots[0][0];expect(slot?.kind).toBe("midi");
    state().undo();expect(state().clipLauncher.slots[0][0]).toBeNull();state().redo();expect(state().clipLauncher.slots[0][0]).toEqual(slot);
  });
});

const capture = (): LauncherCapture => ({ id:"take",ready:true,overflow:false,rows:[{kind:"midi",trackId:"instrument",slotId:"slot",clip:document().slots[0][0]!.clip,start:1,duration:.50002,sourcePosition:.5,audible:true,
  events:[{type:"cc",timestamp:0,channel:2,controller:64,value:127},{type:"noteOn",timestamp:0,channel:2,note:69,velocity:100},{type:"noteOff",timestamp:0,channel:2,note:69,velocity:31,releaseVelocity:31},{type:"cc",timestamp:.5,channel:2,controller:64,value:0}]}] });
describe("MIDI performance capture", () => {
  it("adds ordinary clips without deleting arrangement MIDI and preserves same-sample pedal-held releases", () => {
    const tracks = capturedLauncherMIDITracks(capturedLauncherTracks(state().tracks,capture()),capture());
    expect(tracks[0].midiClips).toHaveLength(2); expect(tracks[0].midiClips).toContain(state().tracks[0].midiClips[0]);
    const inserted=tracks[0].midiClips.find(c=>c.startTime===1)!;
    const events=serializeMIDIClipsForBackend([inserted])[0].events;
    expect(events.filter(e=>e.type==="noteOn"||e.type==="noteOff").map(e=>[e.type,e.timestamp,e.velocity])).toEqual([["noteOn",0,100],["noteOff",0,31]]);
    expect(events.find(e=>e.type==="cc"&&e.value===0)!.timestamp).toBe(.5);
  });
  it("retains a take and compensates UI/native state after rejected MIDI publication", async () => {
    vi.spyOn(nativeBridge,"getLauncherCapture").mockResolvedValue(capture()); vi.mocked(nativeBridge.setTrackMIDIClips).mockResolvedValueOnce(false);
    const before=structuredClone(state().tracks);await state().insertLauncherCapture();expect(state().tracks).toEqual(before);
    expect(nativeBridge.discardLauncherCapture).not.toHaveBeenCalled();expect(commandManager.canUndo()).toBe(false);expect(state().launcherRuntime.captureId).toBe("take");
  });
  it("uses one native-confirmed insertion/Undo/Redo with stable identities", async () => {
    vi.spyOn(nativeBridge,"getLauncherCapture").mockResolvedValue(capture());await state().insertLauncherCapture();
    const after=structuredClone(state().tracks);expect(nativeBridge.discardLauncherCapture).toHaveBeenCalledOnce();
    state().undo();await commandManager.whenIdle();expect(state().tracks[0].midiClips).toHaveLength(1);
    state().redo();await commandManager.whenIdle();expect(state().tracks).toEqual(after);
  });
  it("keeps Redo retryable after native rejection", async () => {
    vi.spyOn(nativeBridge,"getLauncherCapture").mockResolvedValue(capture());await state().insertLauncherCapture();state().undo();await commandManager.whenIdle();
    vi.mocked(nativeBridge.setTrackMIDIClips).mockResolvedValueOnce(false);state().redo();await commandManager.whenIdle();expect(state().tracks[0].midiClips).toHaveLength(1);expect(commandManager.canRedo()).toBe(true);
    state().redo();await commandManager.whenIdle();expect(state().tracks[0].midiClips).toHaveLength(2);
  });
  it("rejects missing/frozen destinations and explicit tempo invalidation", () => {
    expect(()=>capturedLauncherMIDITracks([],capture())).toThrow("missing");
    expect(()=>capturedLauncherMIDITracks([{...state().tracks[0],frozen:true}],capture())).toThrow();
    expect(()=>capturedLauncherMIDITracks(state().tracks,{...capture(),error:"Tempo changed"})).toThrow("Tempo changed");
  });
  it("retires late capture reads on project replacement", async () => {
    vi.spyOn(nativeBridge,"getLauncherCapture").mockImplementationOnce(async()=>{advanceProjectEpoch();useDAWStore.setState(createFreshProjectDocumentState());return capture();});
    await state().insertLauncherCapture();expect(state().tracks).toEqual([]);expect(nativeBridge.setTrackMIDIClips).not.toHaveBeenCalled();expect(nativeBridge.discardLauncherCapture).not.toHaveBeenCalled();
  });
  it("publishes capture-error changes while preserving equal runtime identity", () => {
    const before=emptyLauncherRuntime(),after=reconcileLauncherRuntime(before,{captureError:"Tempo changed"});expect(after).not.toBe(before);expect(after.captureError).toBe("Tempo changed");
    expect(reconcileLauncherRuntime(after,{captureError:"Tempo changed"})).toBe(after);
  });
});
