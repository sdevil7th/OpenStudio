import { afterEach, describe, expect, it, vi } from "vitest";
import {preset,finishParameters} from '../../utils/masterFinish'
import {stripParameters} from '../../utils/assistedStrip'
import {defaultTone} from '../../../web/render/tone'
import {archive, desktopArrangement, desktopOverdub, desktopReturn, openSession, unpack} from "../../../web/archive";
import { addTake, blank, edit, RATE } from "../../../web/session";
import { nativeBridge } from "../../services/NativeBridge";
import { createDefaultTrack, useDAWStore, type AudioClip } from "../../store/useDAWStore";
import { captureSerializedProject, projectJsonReplacer } from "../../store/actions/project";
import { pitchSessionSourceRevision } from "../../utils/pitchEditSession";
import { parseValidatedProject } from "../../utils/projectValidation";
import { createTakeComp } from "../../utils/takeComp";
import { planPortablePlayback, type PlaybackSources } from "./portablePlayback";
import { createAudioProject, readPortableProject, toAudioProject, writePortableProject } from "./portableProject";

const plugin = "/plugins/Fixture.vst3";
const state = "Y2FwdHVyZQ==";
const clip = (id: string, offset: number, sampleRate = 48000): AudioClip & { sampleRate: number } => ({
  id, name: id, offset, sampleRate, filePath: "media/" + id + ".wav", startTime: 16,
  duration: 2, color: "#47d7ba", fadeIn: 0, fadeOut: 0, volumeDB: 0,
});

// Construct the fixture from the actual desktop writer. Only the external FX host
// is simulated. Deliberately retain hidden dry takes and a nested extension.
async function desktopFixture() {
  const guitar = clip("dry", 5, 44100);
  const voice = { ...clip("voice", 1), takes: [clip("alt", 2)] };
  const comp = createTakeComp(voice);
  comp.playlists = [
    { id: "keep", name: "Main", regions: comp.regions, crossfadeMs: 5 },
    { id: "backup", name: "Alt", regions: [{ id: "alt", source: 1, start: 0, end: 2 }], crossfadeMs: 10 },
  ];
  comp.activePlaylistId = "keep";
  const corrected = clip("correction", 0);
  corrected.startTime = 18;
  corrected.pitchSession = {
    version: 1, sourceRevision: pitchSessionSourceRevision(corrected), duration: 2, ranges: [[0, 2]],
    notes: [{ id: "note", startTime: 0, endTime: 1, voiced: true, detectedPitch: 60.2, correctedPitch: 60,
      driftCorrectionAmount: 0, vibratoDepth: 0, vibratoRate: 0, transitionIn: 0, transitionOut: 0,
      formantShift: 0, gain: 0, pitchDrift: [0.1, -0.1] }],
    scaleKey: 0, scaleType: "major", snapMode: "chromatic", status: "ready",
  };
  const tracks = [
    { ...createDefaultTrack("guitar", "Guitar"), clips: [guitar], trackFxCount: 1 },
    { ...createDefaultTrack("vocals", "Vocals"), clips: [voice, corrected], takeComps: [comp],
      automationLanes: [{ id: "gain", param: "volume", points: [{ id: "point", time: 16, value: 0.8 }] }] },
    { ...createDefaultTrack("keys", "Keys", "#54a5ff", "midi"), midiClips: [
      { id: "keys-1", startTime: 16, duration: 2, offset: 0, events: [
        { type: "noteOn", note: 60, velocity: 100, channel: 1, timestamp: 0, notePairId: "a" },
        { type: "noteOff", note: 60, channel: 1, timestamp: 1, notePairId: "a" },
      ] },
    ] },
  ];
  vi.spyOn(nativeBridge, "getTrackFX").mockImplementation(async id =>
    id === "guitar" ? [{ pluginPath: plugin, type: "plugin" }] : []);
  vi.spyOn(nativeBridge, "getPluginState").mockResolvedValue(state);
  const document = await captureSerializedProject({ ...useDAWStore.getState(), tracks, projectSampleRate: 48000 }, true);
  document.tracks[1].clips[1].pitchSession.notes[0].future = { algorithm: "alternate" };
  return JSON.stringify(document, projectJsonReplacer);
}

const sources: PlaybackSources = {
  media: new Map([
    ["media/dry.wav", { sampleRate: 44100, frameCount: 7 * 44100 }],
    ["media/voice.wav", { sampleRate: 48000, frameCount: 3 * 48000 }],
    ["media/correction.wav", { sampleRate: 48000, frameCount: 2 * 48000 }],
    ["media/amp.wav", { sampleRate: 48000, frameCount: 3 * 48000 }],
  ]),
  supportedTracks: new Set(["vocals"]),
  prints: new Map([["guitar", { filePath: "media/amp.wav", startTime: 16, stage: "postInsert" }]]),
};

afterEach(() => vi.restoreAllMocks());

describe("desktop compatibility", () => {
  it("transfers a tempo map, assisted channel and master once through the desktop store and its actual writer", async()=>{
    const doc=addTake(blank(true),"voice","Voice",120,1000)
    const media=new Map([["voice",[new Float32Array(1000).fill(.25)]]])
    doc.tempo=105.5
    doc.tempoIntent="detected"
    doc.tempoMarkers=[{id:"move",frame:1440,tempo:101.1}]
    doc.tone={...defaultTone,style:"Neutral",finish:preset("Spiral")}
    const track=doc.tracks[0]
    track.volume=10**(-3/20)
    track.pan=.1
    track.phase=true
    track.recordSafe=true
    track.assistedMix={version:1,originalDb:0,originalPan:0,appliedDb:-3,appliedPan:.1,
      role:"Lead",strip:{low:-1,high:2,compression:.5}}
    const file=await desktopArrangement(doc,media)
    const bytes=Buffer.from(await file.arrayBuffer()), start=30+bytes.readUInt16LE(26)
    const text=bytes.toString("utf8",start,start+bytes.readUInt32LE(18))
    const before=useDAWStore.getState()
    const finish=vi.spyOn(nativeBridge,"setStudioFinish").mockResolvedValue(true)
    const strip=vi.spyOn(nativeBridge,"setAssistedStrip").mockResolvedValue(true)
    const publish=vi.spyOn(nativeBridge,"addPlaybackClip").mockResolvedValue(true)
    vi.spyOn(nativeBridge,"loadProjectFromFile").mockResolvedValue(text)
    try {
      expect(await before.loadProject("C:/OpenStudio-arrangement.osproj")).toBe(true)
      const loaded=useDAWStore.getState()
      expect(loaded.transport).toMatchObject({tempo:105.5,tempoIntent:"detected"})
      expect(loaded.tracks[0]).toMatchObject({pan:.1,phaseInverted:true,recordSafe:true,assistedMix:track.assistedMix})
      expect(finish).toHaveBeenLastCalledWith(finishParameters(doc.tone.finish,105.5))
      expect(strip).toHaveBeenCalledWith(track.id,stripParameters(track.assistedMix.strip))
      expect(publish).toHaveBeenCalledTimes(1)
      const saved=await captureSerializedProject(loaded,true)
      const serialized=JSON.stringify(saved,projectJsonReplacer)
      expect(parseValidatedProject(serialized)).toMatchObject({tempo:105.5,tempoIntent:"detected",masterFinish:doc.tone.finish,
        tracks:[{assistedMix:track.assistedMix}],tempoMarkers:[{time:1440/RATE,tempo:101.1}]})
      const printed=await desktopOverdub(new Blob([JSON.stringify({...JSON.parse(serialized),mediaPathMode:"project-relative-v1"})]),
        [new Float32Array(RATE)])
      expect(printed.doc.tempo).toBe(105.5)
      expect(printed.doc.tone).toBeUndefined()
      const reopened=await openSession(file)
      expect(reopened.doc.tone).toEqual(doc.tone)
      expect(reopened.doc.tracks[0].assistedMix).toEqual(track.assistedMix)
    }finally{useDAWStore.setState(before)}
  });
  it("recalls the original desktop arrangement plus a trimmed overdub, without a second printed voice", async () => {
    const text = JSON.stringify({
      ...JSON.parse(await desktopFixture()), mediaPathMode: "project-relative-v1",
      mediaOrigins: [{ relative: "media/dry.wav", original: "/original/dry.wav" }],
      extension: { tracks: ["an escaped \"tracks\" ]", { vendorId: "large" }] },
    }, null, 2).replace('"large"', "9007199254740993");
    const original = new Blob([text]);
    const before = parseValidatedProject(text);
    const start = await desktopOverdub(original, [new Float32Array(20 * RATE)]);
    expect(start.doc.tracks).toHaveLength(1);
    const take = addTake(start.doc, "take", "New take", 2 * RATE, 1200);
    const doc = edit(take, take.tracks[1].clips[0].id, "trim-start", 2 * RATE + 240);
    const samples = new Float32Array(1200);
    samples[240] = 0.125;
    const backup = archive(doc, start.media.set("take", [samples]));
    const bytes = Buffer.from(await backup.arrayBuffer());
    expect(bytes.includes(plugin)).toBe(false);
    expect(bytes.includes("/original/dry.wav")).toBe(false);
    const reopened = await unpack(backup);
    expect(reopened.doc).toEqual(doc);
    const result = await desktopReturn(reopened.doc, reopened.media, original);
    const zip = Buffer.from(await result.arrayBuffer());
    expect(zip.readUInt16LE(zip.length - 12)).toBe(2); // New descriptor and one new WAV only.
    const first = 30 + zip.readUInt16LE(26);
    const second = first + zip.readUInt32LE(18);
    const json = zip.subarray(first, second).toString();
    const saved = parseValidatedProject(json);
    const added = JSON.parse(json).tracks[3];
    expect(json.replace("," + JSON.stringify(added), "")).toBe(text);
    expect(saved.tracks.slice(0, 3)).toEqual(before.tracks);
    expect(saved.tracks).toHaveLength(4);
    const pcm = second + 30 + zip.readUInt16LE(second + 26);
    const filePath = zip.subarray(second + 30, pcm).toString();
    expect(filePath).toMatch(/^overdub-[a-f0-9-]+\/take-take.wav$/);
    expect(zip.readFloatLE(pcm + 58 + 240 * 4)).toBe(samples[240]);
    expect(saved.tracks[3]).toMatchObject({ clips: [{ filePath, sampleRate: RATE, duration: 960 / RATE,
      startTime: (2 * RATE + 240) / RATE, offset: 240 / RATE }] });
    expect(await original.text()).toBe(text);
  });

  it("keeps executable state opaque and preserves the exact desktop source across reopen", async () => {
    const text = await desktopFixture();
    const original = parseValidatedProject(text);
    const opened = readPortableProject(text);
    expect(() => toAudioProject(opened)).toThrow();
    const restored = writePortableProject(opened);
    expect(restored).toBe(text);
    expect(parseValidatedProject(restored)).toEqual(original);
    expect(original.tracks[0]).toMatchObject({ trackFXPaths: [plugin], trackFXStates: [state] });
    expect(original.tracks[1]).toMatchObject({ takeComps: [{ activePlaylistId: "keep", sources: [
      { offset: 1 }, { offset: 2 },
    ] }] });
    expect(JSON.parse(restored).tracks[1].clips[1].pitchSession.notes[0].future.algorithm).toBe("alternate");
    expect(original.tracks[2]).toMatchObject({ midiClips: [{ id: "keys-1" }] });
  });

  it("selects exactly one post-insert print or original path, preserving source rates and comp identity", async () => {
    const text = await desktopFixture();
    const makePlan = () => planPortablePlayback(readPortableProject(text), sources);
    const plan = makePlan();
    expect(makePlan()).toEqual(plan);
    expect(plan.get("guitar")).toEqual({ kind: "print", audio: {
      filePath: "media/amp.wav", startTime: 16, sourceStartFrame: 0, sourceEndFrame: 144000, sampleRate: 48000,
    } });
    expect(plan.get("keys")).toEqual({ kind: "missing", reason: "processing" });
    const vocals = plan.get("vocals");
    if (vocals?.kind !== "original") throw Error("Expected vocals.");
    expect([...vocals.clips.keys()]).toEqual(["voice", "correction"]);
    const project = readPortableProject(text);
    const supportedTracks = new Set(["guitar"]);
    const guitar = planPortablePlayback(project, { ...sources, supportedTracks }).get("guitar");
    if (guitar?.kind !== "original") throw Error("Expected original guitar.");
    expect(guitar.clips.size).toBe(1);
    expect(guitar.clips.get("dry")).toMatchObject({ sourceStartFrame: 220500, sourceEndFrame: 308700 });
    const missing = { ...sources, supportedTracks, media: new Map() };
    expect(planPortablePlayback(project, missing).get("guitar")).toEqual({ kind: "missing", reason: "source" });
  });

  it("accepts a browser session through the validator and publishes one named desktop clip per open", async () => {
    const doc = createAudioProject({ id: crypto.randomUUID(), name: "Take", sampleRate: 48000,
      tracks: [{ id: "v", name: "Voice", volume: 0.5, clips: [clip("take", 0.125, 44100)] }] });
    const loaded = parseValidatedProject(writePortableProject(doc));
    expect(loaded.tracks[0]).toMatchObject({
      volumeDB: expect.closeTo(20 * Math.log10(0.5), 7), clips: [{ id: "take", sampleRate: 44100, offset: 0.125, startTime: 16 }],
    });
    const before = useDAWStore.getState();
    const publish = vi.spyOn(nativeBridge, "addPlaybackClip").mockResolvedValue(true);
    vi.spyOn(nativeBridge, "loadProjectFromFile").mockResolvedValue(writePortableProject(doc));
    try {
      for (let pass = 0; pass < 2; pass++) {
        publish.mockClear();
        expect(await useDAWStore.getState().loadProject("C:/OpenStudio.osproj")).toBe(true);
        const state = useDAWStore.getState();
        expect(state.tracks).toHaveLength(1);
        expect(state.projectPersistentId).toBe(loaded.projectPersistentId);
        expect(publish).toHaveBeenCalledTimes(1);
        expect(publish.mock.calls[0].slice(0, 9)).toEqual(["v", "media/take.wav", 16, 2, 0.125, 0, 0, 0, "take"]);
      }
    } finally {
      useDAWStore.setState(before);
    }
  });
});
