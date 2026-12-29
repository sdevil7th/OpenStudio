import { describe, expect, it } from "vitest";
import type { AIGenerationPreflight } from "../services/NativeBridge";
import { normalizeAIPreflight, placementLabel } from "../utils/aiReadiness";
import {
  aceMusicPending, flashConnection, parseAceMusicStatus, unmanagedAceMusic, type AceMusicStatus,
} from "../services/aceFlashService";

const stopped: AceMusicStatus = {
  state: "stopped", owned: false, busy: false, installed: true, root: "E:/ACE-Music", message: "",
};
const active: AceMusicStatus = { ...stopped, state: "ready", owned: true };
const offline: AIGenerationPreflight = { status: "unavailable", memory: [], notes: [], offline: true };
const ready: AIGenerationPreflight = { status: "ready", memory: [], notes: [] };

describe("ACE Music service control", () => {
  it("identifies ROCm on an AMD GPU while preserving native placement and other devices", () => {
    const report = { deviceName: "AMD GPU", placement: "cuda" };
    expect(placementLabel(report)).toBe("ROCm");
    expect(report.placement).toBe("cuda");
    expect(placementLabel({ deviceName: "Radeon 8060S", placement: "cuda:0" })).toBe("ROCm:0");
    expect(placementLabel({ deviceName: "NVIDIA", placement: "cuda" })).toBe("cuda");
    expect(placementLabel({ deviceName: "AMD GPU", placement: "cpu" })).toBe("cpu");
    expect(placementLabel({ placement: "cuda" })).toBe("cuda");
  });
  it("can set up a missing Windows connector without offering unchecked startup", () => {
    const missing = parseAceMusicStatus({ ...stopped, installed: false, state: "missing", needsConnector: true });
    const unknown = { ...offline, offline: undefined };
    expect(flashConnection(missing, unknown, true, false)).toMatchObject({ canInstall: true, canStart: false });
    expect(flashConnection(missing, ready, true, false).canInstall).toBe(false);
    expect(flashConnection({ ...missing, busy: true }, unknown, true, false).canInstall).toBe(false);
    expect(flashConnection({ ...missing, needsConnector: false }, unknown, true, false).canInstall).toBe(false);
  });
  it("requires an explicit port refusal, never a timeout or malformed reply, for startup", () => {
    expect(normalizeAIPreflight(offline).offline).toBe(true);
    for (const malformed of [
      { ...offline, offline: "true" }, { ...offline, offline: 1 }, { ...offline, offline: undefined },
      { ...offline, status: "blocked" }, { ...offline, notes: null }, { ...offline, status: "warning" },
    ]) {
      const report = normalizeAIPreflight(malformed);
      expect(report.offline).toBeUndefined();
      expect(flashConnection(stopped, report, true, false)).toMatchObject({ canStart: false, readiness: "offline" });
    }
  });

  it("drops malformed native replies and invalid progress without granting service ownership", () => {
    for (const bad of [null, [], true, { ...active, state: "unknown" }, { ...active, owned: "yes" }, { ...active, busy: 0 }]) {
      expect(parseAceMusicStatus(bad)).toMatchObject({ state: "unsupported", owned: false, installed: false });
    }
    for (const progress of [undefined, NaN, -1, 10, null, "0.9"])
      expect(parseAceMusicStatus({ ...active, progress }).progress).toBeUndefined();
    expect(parseAceMusicStatus({ ...stopped, progress: 0.87 })).toMatchObject({ ...stopped, progress: 0.87 });
  });

  it("reserves automatic startup for an installed, idle service with acceptance and a completed offline probe", () => {
    for (const state of ["installed", "stopped"] as const) {
      const status = { ...stopped, state };
      expect(flashConnection(status, offline, true, false)).toMatchObject({ readiness: "autostart", canStart: true });
      expect(flashConnection(status, offline, false, false).readiness).toBe("license");
      expect(flashConnection(status, undefined, true, false).readiness).toBe("checking");
      expect(flashConnection(status, offline, true, true).readiness).toBe("checking");
      for (const report of [{ ...offline, status: "blocked" as const }, { ...offline, status: "warning" as const }])
        expect(flashConnection(status, report, true, false)).toMatchObject({ readiness: "offline", canStart: false });
      expect(flashConnection({ ...status, busy: true }, offline, true, false)).toMatchObject({ readiness: "offline", canStart: false });
    }
  });

  it("never offers service controls over an external app", () => {
    for (const status of [unmanagedAceMusic(), stopped, { ...stopped, state: "missing" as const, installed: false }]) {
      expect(flashConnection(status, ready, true, false)).toMatchObject({
        readiness: "ready", canInstall: false, canStart: false, canStop: false,
      });
      expect(flashConnection(status, ready, false, false).readiness).toBe("license");
    }
    expect(flashConnection(unmanagedAceMusic(), offline, true, false)).toMatchObject({
      readiness: "offline", canStart: false, canInstall: false,
    });
  });

  it("separates setup, verification, manual retry and stopping an owned process", () => {
    for (const state of ["available", "missing", "incomplete"] as const)
      expect(flashConnection({ ...stopped, state, installed: false }, offline, true, false))
        .toMatchObject({ readiness: "offline", canInstall: true, canStart: false });
    expect(flashConnection({ ...stopped, state: "error" }, offline, true, false))
      .toMatchObject({ readiness: "offline", canInstall: true, canStart: true });
    expect(flashConnection(active, ready, true, false)).toMatchObject({ readiness: "ready", canStop: true });
    expect(flashConnection({ ...active, busy: true }, ready, true, false).ready).toBe(false);
    expect(flashConnection({ ...active, state: "starting" }, undefined, true, false))
      .toMatchObject({ readiness: "loading", canStop: true });
  });

  it("keeps stale readiness from enabling Generate during native transitions", () => {
    for (const state of ["installing", "starting", "stopping", "checking"] as const) {
      expect(aceMusicPending(state)).toBe(true);
      expect(flashConnection({ ...active, state }, ready, true, false)).toMatchObject({
        ready: false, canInstall: false, canStart: false, waiting: true,
      });
    }
    expect(flashConnection(stopped, { ...offline, status: "blocked", loading: true }, true, false))
      .toMatchObject({ readiness: "loading", canInstall: false, canStart: false });
  });
});
