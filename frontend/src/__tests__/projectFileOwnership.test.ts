import { afterEach, describe, expect, it, vi } from "vitest";
import { nativeBridge } from "../services/NativeBridge";

const native: typeof nativeBridge = Object.assign(Object.create(nativeBridge), { isNative: true });
afterEach(() => vi.unstubAllGlobals());

describe("native project file ownership", () => {
  it("never acknowledges an unavailable writer, including recovery saves", async () => {
    vi.stubGlobal("window", { __JUCE__: { backend: {} } });
    await expect(native.saveProjectToFile("/song.osproj", "{}")).rejects.toThrow("writer");
    await expect(native.saveProjectToFile("", "{}", true)).rejects.toThrow("writer");
  });

  it("keeps protected saves out of older native writers", async () => {
    const save = vi.fn();
    vi.stubGlobal("window", { __JUCE__: { backend: { saveProjectToFile: save } } });
    await expect(native.saveProjectToFile("/song.osproj", "{}", false, 3, "id", { createOnly: true }))
      .rejects.toThrow("Update OpenStudio");
    expect(save).not.toHaveBeenCalled();
  });

  it("checks physical aliases and forwards ownership to the native publication step", async () => {
    const find = vi.fn().mockResolvedValue(0);
    const save = vi.fn().mockResolvedValue(false);
    vi.stubGlobal("window", { __JUCE__: { backend: { findProjectPathConflict: find, saveProjectToFile: save } } });
    const path = "/song.osproj", otherPaths = ["/other.osproj"];
    expect(await native.findProjectPathConflict(path, [])).toBe(-1);
    expect(await native.findProjectPathConflict("", otherPaths)).toBe(-1);
    expect(find).not.toHaveBeenCalled();
    expect(await native.findProjectPathConflict(path, otherPaths)).toBe(0);
    expect(find).toHaveBeenCalledWith(path, otherPaths);
    const options = { otherPaths, createOnly: true };
    expect(await native.saveProjectToFile(path, "{}", false, 3, "id", options)).toBe(false);
    expect(save).toHaveBeenCalledWith(path, "{}", false, 3, "id", options);
  });

  it.each([-2, 1, null, 0.5, "0"])("rejects invalid identity result %s", async result => {
    vi.stubGlobal("window", { __JUCE__: { backend: { findProjectPathConflict: async () => result } } });
    await expect(native.findProjectPathConflict("/song.osproj", ["/other.osproj"])).rejects.toThrow("verify");
  });
});
