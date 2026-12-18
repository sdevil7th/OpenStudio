import { describe, expect, it, vi } from "vitest";
import { AudioSettingsSession, audioDeviceLatencySummary } from "../utils/audioSettingsSession";
import type { AudioDeviceSetupResponse } from "../services/NativeBridge";

const setup = (deviceGeneration = 1): AudioDeviceSetupResponse => ({
  deviceGeneration,
  current: { audioDeviceType: "ASIO", inputDevice: "Interface", outputDevice: "Interface",
    sampleRate: 48000, bufferSize: 64, audioDeviceRunning: true, inputLatencySamples: 96, outputLatencySamples: 144 },
  outputs: ["Interface"], inputs: ["Interface"], sampleRates: [48000, 96000], bufferSizes: [64, 128],
});

describe("device changes while editing settings", () => {
  it("refreshes a clean draft after disconnect and reconnect without applying a device", async () => {
    const query = vi.fn(); const session = new AudioSettingsSession(query);
    await session.load(async () => setup());
    const stopped = setup(2); stopped.current.audioDeviceRunning = false;
    session.observeApplied(stopped);
    expect(session.getSnapshot().setup?.current.audioDeviceRunning).toBe(false);
    session.observeApplied(setup(3));
    expect(session.getSnapshot().setup?.current.audioDeviceRunning).toBe(true);
    expect(query).not.toHaveBeenCalled();
  });
  it("retains pending edits and invalidates a late query when native state changes", async () => {
    let resolve!: (value: AudioDeviceSetupResponse) => void;
    const session = new AudioSettingsSession(() => new Promise(done => { resolve = done; }));
    await session.load(async () => setup());
    const pending = session.select({ bufferSize: 128 });
    const stopped = setup(2); stopped.current.audioDeviceRunning = false;
    session.observeApplied(stopped);
    resolve(setup()); await pending;
    expect(session.getSnapshot().setup?.current.bufferSize).toBe(128);
    expect(session.getSnapshot().applied?.current.audioDeviceRunning).toBe(false);
    expect(session.getSnapshot().error).toContain("Retry");
    expect(session.getSnapshot().resolving).toBe(false);
  });
  it("does not let repeated polls clear the required refresh or dirty draft", async () => {
    const session = new AudioSettingsSession(async draft => ({ ...setup(), current: { ...setup().current, ...draft } }));
    await session.load(async () => setup()); await session.select({ bufferSize: 128 });
    const added = setup(2); added.outputs?.push("New interface");session.observeApplied(added);
    session.observeApplied(structuredClone(added));
    expect(session.getSnapshot().error).toContain("Retry");
    expect(session.getSnapshot().setup?.current.bufferSize).toBe(128);
    await session.select({});expect(session.getSnapshot().error).toBeNull();
  });
  it("ignores older native generations and leaves pending queries valid for generation-only changes", async () => {
    let resolve!: (value: AudioDeviceSetupResponse) => void;
    const session = new AudioSettingsSession(() => new Promise(done => { resolve = done; }));
    await session.load(async () => setup(3));const pending = session.select({ bufferSize: 128 });
    const old = setup(2); old.current.audioDeviceRunning = false;session.observeApplied(old);session.observeApplied(setup(4));
    const answer=setup(4);answer.current.bufferSize=128;resolve(answer);await pending;
    expect(session.getSnapshot().setup?.current.bufferSize).toBe(128);
    expect(session.getSnapshot().applied?.deviceGeneration).toBe(4);
    expect(session.getSnapshot().error).toBeNull();
  });
});

describe("reported device latency", () => {
  it("converts driver samples at the active rate without adding a guessed round trip", () => {
    expect(audioDeviceLatencySummary(setup().current)).toEqual({ inputMs: 2, outputMs: 3, bufferMs: 64/48 });
    expect(audioDeviceLatencySummary({ ...setup().current, sampleRate: 96000 })).toEqual({ inputMs: 1, outputMs: 1.5, bufferMs: 64/96 });
  });
  it("distinguishes unknown, valid zero, stopped and invalid sample rates", () => {
    expect(audioDeviceLatencySummary({ ...setup().current, inputLatencySamples: -1, outputLatencySamples: 0 })).toMatchObject({ inputMs: null, outputMs: 0 });
    expect(audioDeviceLatencySummary({ ...setup().current, inputLatencySamples: null, outputLatencySamples: undefined })).toMatchObject({ inputMs: null, outputMs: null });
    expect(audioDeviceLatencySummary({ ...setup().current, audioDeviceRunning: false })).toBeNull();
    expect(audioDeviceLatencySummary({ ...setup().current, sampleRate: Number.NaN })).toBeNull();
  });
});
