import { beforeEach, describe, expect, it, vi } from "vitest";
import { nativeBridge } from "../services/NativeBridge";
import {
  bootstrapTONE3000Session,
  cancelTONE3000Picker,
  clearTONE3000Session,
  ensureTONE3000Session,
  getTONE3000SessionSnapshot,
  resetTONE3000SessionForTests,
  startTONE3000InteractiveAuth,
} from "../services/tone3000Session";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((accept, fail) => { resolve = accept; reject = fail; });
  return { promise, resolve, reject };
}

describe("TONE3000 shared session", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    resetTONE3000SessionForTests();
  });

  it("ignores late cancellation errors from a previous picker", async () => {
    const stopped = { status: "canceled", success: false };
    const first = deferred<typeof stopped>();
    const second = deferred<typeof stopped>();
    const cleanup = deferred<typeof stopped>();
    vi.spyOn(nativeBridge, "startTONE3000AuthFlow")
      .mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const cancel = vi.spyOn(nativeBridge, "cancelTONE3000AuthFlow")
      .mockReturnValueOnce(cleanup.promise).mockResolvedValueOnce({ status: "canceled", success: true });
    await cancelTONE3000Picker();
    expect(cancel).not.toHaveBeenCalled();

    const a = startTONE3000InteractiveAuth();
    const stopA = cancelTONE3000Picker();
    first.resolve(stopped);
    await a;
    const b = startTONE3000InteractiveAuth();
    await cancelTONE3000Picker();
    cleanup.reject(Error("Old cleanup failed"));
    await stopA;
    expect(getTONE3000SessionSnapshot().picker).toBe("canceling");
    await cancelTONE3000Picker();
    expect(cancel).toHaveBeenCalledTimes(2);
    second.resolve(stopped);
    await b;
    expect(getTONE3000SessionSnapshot().picker).toBeUndefined();
  });

  it("keeps a live picker cancellable after a failed stop and accepts a concurrent valid return", async () => {
    const response = deferred<{ status: string; success: boolean; selectionCanceled: boolean }>();
    vi.spyOn(nativeBridge, "startTONE3000AuthFlow").mockReturnValue(response.promise);
    vi.spyOn(nativeBridge, "cancelTONE3000AuthFlow").mockResolvedValue({ status: "failed", success: false });
    vi.spyOn(nativeBridge, "getTONE3000AuthStatus").mockResolvedValue({
      success: true, authenticated: true, expired: false, clientId: "client",
    });
    const action = startTONE3000InteractiveAuth();
    await expect(cancelTONE3000Picker()).rejects.toThrow();
    expect(getTONE3000SessionSnapshot().picker).toBe("waiting");
    await expect(startTONE3000InteractiveAuth()).rejects.toThrow(/already open/);
    response.resolve({ status: "connected", success: true, selectionCanceled: true });
    await action;
    expect(getTONE3000SessionSnapshot().status?.authenticated).toBe(true);
    expect(getTONE3000SessionSnapshot().picker).toBeUndefined();
  });

  it("rechecks a transient status read without repeating sign-in and reports unverified returns", async () => {
    const start = vi.spyOn(nativeBridge, "startTONE3000AuthFlow").mockResolvedValue({ success: true, status: "connected" });
    const read = vi.spyOn(nativeBridge, "getTONE3000AuthStatus")
      .mockRejectedValueOnce(Error("busy"))
      .mockResolvedValueOnce({ success: true, authenticated: true, expired: false, clientId: "client" })
      .mockRejectedValue(Error("unavailable"));
    expect((await startTONE3000InteractiveAuth()).status).toBe("connected");
    expect(read).toHaveBeenCalledTimes(2);
    expect(start).toHaveBeenCalledTimes(1);
    expect((await startTONE3000InteractiveAuth()).status).toBe("unverified");
    expect(getTONE3000SessionSnapshot().busy).toBe(false);
  });

  it("uses a valid stored token on startup without opening browser auth", async () => {
    const startAuth = vi.spyOn(nativeBridge, "startTONE3000AuthFlow");
    const refresh = vi.spyOn(nativeBridge, "refreshTONE3000Auth");
    vi.spyOn(nativeBridge, "getTONE3000AuthStatus").mockResolvedValue({
      success: true,
      authenticated: true,
      expired: false,
      hasRefreshToken: true,
      clientId: "client-id",
    });

    await bootstrapTONE3000Session();

    expect(refresh).not.toHaveBeenCalled();
    expect(startAuth).not.toHaveBeenCalled();
    expect(getTONE3000SessionSnapshot().status?.authenticated).toBe(true);
  });

  it("loads the connected username and avatar once for the stored session", async () => {
    vi.spyOn(nativeBridge, "getTONE3000AuthStatus").mockResolvedValue({ success: true, authenticated: true, expired: false, clientId: "client", expiresAtMs: 10000 });
    const profile = vi.spyOn(nativeBridge, "getTONE3000User").mockResolvedValue({ success: true, user: { id: 7, username: "guitarist", avatar_url: "https://example.com/avatar.png" } });
    await bootstrapTONE3000Session();
    await bootstrapTONE3000Session();
    expect(profile).toHaveBeenCalledTimes(1);
    expect(getTONE3000SessionSnapshot().user).toMatchObject({ username: "guitarist", avatar_url: "https://example.com/avatar.png" });
  });

  it("discards a delayed account profile after sign-out", async () => {
    vi.spyOn(nativeBridge, "getTONE3000AuthStatus").mockResolvedValue({ success: true, authenticated: true, expired: false, clientId: "client" });
    let finishProfile!: (value: Awaited<ReturnType<typeof nativeBridge.getTONE3000User>>) => void;
    vi.spyOn(nativeBridge, "getTONE3000User").mockImplementation(() => new Promise(resolve => { finishProfile = resolve; }));
    vi.spyOn(nativeBridge, "clearTONE3000Auth").mockResolvedValue({ success: true, authenticated: false });
    await bootstrapTONE3000Session();
    await clearTONE3000Session();
    finishProfile({ success: true, user: { username: "previous_user" } });
    await Promise.resolve();
    expect(getTONE3000SessionSnapshot().user).toBeNull();
    expect(getTONE3000SessionSnapshot().status?.authenticated).toBe(false);
  });

  it("silently refreshes an expired stored token once on startup", async () => {
    let refreshed = false;
    const startAuth = vi.spyOn(nativeBridge, "startTONE3000AuthFlow");
    vi.spyOn(nativeBridge, "getTONE3000AuthStatus").mockImplementation(async () => ({
      success: true,
      authenticated: true,
      expired: !refreshed,
      hasRefreshToken: true,
      clientId: "client-id",
    }));
    const refresh = vi.spyOn(nativeBridge, "refreshTONE3000Auth").mockImplementation(async () => {
      refreshed = true;
      return { success: true, authenticated: true, hasRefreshToken: true, clientId: "client-id" };
    });

    const status = await bootstrapTONE3000Session();

    expect(refresh).toHaveBeenCalledTimes(1);
    expect(startAuth).not.toHaveBeenCalled();
    expect(status?.authenticated).toBe(true);
    expect(status?.expired).toBe(false);
  });

  it("does not open browser auth when no stored token exists", async () => {
    const startAuth = vi.spyOn(nativeBridge, "startTONE3000AuthFlow");
    vi.spyOn(nativeBridge, "getTONE3000AuthStatus").mockResolvedValue({
      success: true,
      authenticated: false,
      hasRefreshToken: false,
    });

    const result = await ensureTONE3000Session("live search");

    expect(result.ok).toBe(false);
    expect(result.message).toContain("Connect TONE3000");
    expect(startAuth).not.toHaveBeenCalled();
  });

  it("connects a first-time user through the native browser flow without exposing a token", async () => {
    const getStatus = vi.spyOn(nativeBridge, "getTONE3000AuthStatus")
      .mockResolvedValueOnce({
        success: true,
        authenticated: false,
        hasRefreshToken: false,
        configuredClientId: true,
      })
      .mockResolvedValue({
        success: true,
        authenticated: true,
        expired: false,
        hasRefreshToken: true,
        configuredClientId: true,
        clientId: "publishable-client-id",
      });
    const startAuth = vi.spyOn(nativeBridge, "startTONE3000AuthFlow").mockResolvedValue({
      success: true,
      status: "connected",
      clientId: "publishable-client-id",
    });

    await bootstrapTONE3000Session();
    const result = await startTONE3000InteractiveAuth();

    expect(result.status).toBe("connected");
    expect(startAuth).toHaveBeenCalledWith({});
    expect(getStatus).toHaveBeenCalledTimes(2);
    expect(getTONE3000SessionSnapshot().status).toMatchObject({
      authenticated: true,
      hasRefreshToken: true,
    });
  });

  it("reports reconnect after invalid refresh without repeating browser prompts", async () => {
    const startAuth = vi.spyOn(nativeBridge, "startTONE3000AuthFlow");
    vi.spyOn(nativeBridge, "getTONE3000AuthStatus").mockResolvedValue({
      success: true,
      authenticated: false,
      expired: true,
      hasRefreshToken: true,
      clientId: "client-id",
    });
    vi.spyOn(nativeBridge, "refreshTONE3000Auth").mockResolvedValue({
      success: false,
      oauthError: "invalid_grant",
      error: "Refresh token expired",
    });

    const result = await ensureTONE3000Session("loading the tone");

    expect(result.ok).toBe(false);
    expect(result.message).toContain("Refresh token expired");
    expect(startAuth).not.toHaveBeenCalled();
  });
});
