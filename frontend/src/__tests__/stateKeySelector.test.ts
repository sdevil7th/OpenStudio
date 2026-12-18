import { describe, expect, it } from "vitest";
import { createStateKeySelector } from "../utils/stateKeySelector";

describe("shared control state projections", () => {
  it("retains selected identity across display ticks and compares once for all consumers", () => {
    let reads = 0;
    const actions = () => {};
    const select = createStateKeySelector<{ action: () => void; selected: string[]; scroll: number }>()(["action", "selected"]);
    const selected: string[] = [];
    const state = { action: actions, get selected() { reads++; return selected; }, scroll: 0 };
    const first = select(state);
    reads = 0;
    for (let i = 0; i < 512; i++) expect(select(state)).toBe(first);
    expect(reads).toBe(0);
    const tick = { ...state, scroll: 500 };
    expect(select(tick)).toBe(first);
    expect(select({ ...tick, selected: ["track-1"] }).selected).toEqual(["track-1"]);
  });
  it("refreshes actions and project data on replacement, then follows Undo", () => {
    const select = createStateKeySelector<{ action: () => void; tracks: string[]; value: number }>()(["action", "tracks", "value"]);
    const old = { action: () => {}, tracks: ["old"], value: NaN };
    const original = select(old);
    const next = { action: () => {}, tracks: ["new"], value: 0 };
    expect(select(next)).toEqual(next);
    expect(select(old)).toEqual(original);
    expect(select({ ...old })).toBe(select(old));
    expect(select({ ...next, value: -0 }).value).toBe(-0);
    expect(select(next).value).toBe(0);
  });
});
