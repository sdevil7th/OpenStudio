import { describe, expect, it } from "vitest";
import {
  createAudioProject, readPortableProject, toAudioProject, writePortableProject,
  type AudioProjectInput,
} from "./portableProject";

const input: AudioProjectInput = {
  id: "a1d537eb-3723-4aa8-8599-6007e6d0aace",
  name: "First session",
  sampleRate: 48000,
  tempo: 96,
  tracks: [{
    id: "track-1", name: "Vocal", color: "#54a5ff", volume: 0.5, muted: false, soloed: true,
    clips: [
      { id: "clip-1", name: "Opening", filePath: "media/Singer 1.wav", offset: 0.25, duration: 2, startTime: 4, sampleRate: 44100 },
      { id: "clip-2", name: "Ending", filePath: "media/Singer 2.wav", offset: 1, duration: 0.5, startTime: 6, sampleRate: 48000 },
    ],
  }],
};

describe("browser audio document boundary", () => {
  it("round trips through text while retaining mixed sample rates and source offsets", () => {
    const saved = writePortableProject(createAudioProject(input));
    const document = readPortableProject(saved);
    expect(toAudioProject(document)).toEqual(input);
    expect(writePortableProject(document)).toBe(saved);
    expect(document.data.mediaPathMode).toBe("project-relative-v1");
    expect(document.data.tracks[0]).toMatchObject({ volumeDB: expect.closeTo(20 * Math.log10(0.5), 7), armed: false, monitorEnabled: false });
  });

  it("applies desktop defaults and exports zero gain at the native silence floor", () => {
    const document = createAudioProject({ ...input, tempo: undefined, tracks: [{ id: "t", name: "T", clips: [], volume: 0 }] });
    expect(document.data.tracks[0]).toMatchObject({ muted: false, soloed: false, volumeDB: -60 });
    expect(toAudioProject(document).tempo).toBe(120);
  });

  it("admits reordered keys, preserves opaque state exactly and refuses lossy editing", () => {
    const { data } = createAudioProject(input);
    const reordered = Object.fromEntries(Object.entries(data).reverse());
    expect(toAudioProject(readPortableProject(JSON.stringify(reordered)))).toEqual(input);
    const unusual = JSON.stringify({
      ...reordered, tracks: [{ ...data.tracks[0], extension: { reference: "revision-1" } }],
    }, null, 4);
    const project = readPortableProject(unusual);
    expect(() => toAudioProject(project)).toThrow(/unsupported desktop/);
    expect(writePortableProject(project)).toBe(unusual);
    expect(Object.isFrozen(project.data.tracks[0].extension)).toBe(true);
  });

  it.each(["1.1.0", "1.2.1", "2.0.0", 1.2, undefined])("rejects unsupported version %s", version => {
    expect(() => readPortableProject(JSON.stringify({ version, tracks: [] }))).toThrow(/version/);
  });

  it.each(["~/take.wav", "../main.wav", "media/../main.wav", "C:/private.wav", "media//take.wav",
    "/tmp/take.wav", "https://example.invalid/x", "media\\song.wav", "aux.wav",
    "media/../", "media/.hidden./take.wav", "media/foo\u0000.wav", "media/COM1.wav",
  ])("rejects a non-portable export path %s", filePath => {
    const track = input.tracks[0];
    expect(() => createAudioProject({ ...input, tracks: [{ ...track, clips: [{ ...track.clips[0], filePath }] }] }))
      .toThrow(/project-relative/);
  });

  it("rejects duplicate playback identities, malformed timing and unsafe content", () => {
    const track = input.tracks[0];
    expect(() => createAudioProject({ ...input, tracks: [track, track] })).toThrow(/Duplicate/);
    const base = createAudioProject(input).data;
    const clip = track.clips[0];
    expect(() => readPortableProject(JSON.stringify({ ...base, tracks: [{ ...track, midiClips: [clip] }] })))
      .toThrow(/Duplicate/);
    expect(() => createAudioProject({ ...input, tracks: [{ ...track, clips: [{ ...clip, offset: NaN }] }] }))
      .toThrow(/timing/);
    expect(() => readPortableProject('{"version":"1.2.0","tracks":[],"__proto__":{}}')).toThrow(/Unsafe/);
    expect(() => readPortableProject('{"version":"1.2.0","tracks":[],"tempo":1e999}')).toThrow(/finite/);
    expect(() => readPortableProject('{"version":"1.2.0","tracks":[],"x":' + "[".repeat(70) + "]".repeat(70) + "}"))
      .toThrow(/limit/);
  });
});
