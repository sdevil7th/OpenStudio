import { useSyncExternalStore } from "react";
import { invalidateTONE3000AccountSession } from "./namExplorerSession";
import {
  nativeBridge,
  type TONE3000AuthFlowOptions,
  type TONE3000AuthFlowResult,
  type TONE3000AuthResult,
  type TONE3000AuthStatus,
  type TONE3000User,
} from "./NativeBridge";

export type TONE3000SessionState = {
  status: TONE3000AuthStatus | null;
  user: TONE3000User | null;
  busy: boolean;
  picker?: "waiting" | "canceling";
  bootstrapped: boolean;
  lastError: string;
  lastUpdatedAt: number;
};

type EnsureResult = {
  ok: boolean;
  status: TONE3000AuthStatus | null;
  message?: string;
};

// Only an invalidation signal crosses realms; native secure storage owns tokens.
const sessionChannel = typeof window !== "undefined" && typeof BroadcastChannel !== "undefined"
  ? new BroadcastChannel("openstudio-tone3000-session") : null;
const announceSessionChange = () => sessionChannel?.postMessage({ kind: "session-changed" });
if (sessionChannel) sessionChannel.onmessage = event => {
  if (event.data?.kind === "session-changed") void refreshTONE3000SessionStatus().catch(() => undefined);
};
if (typeof window !== "undefined") window.addEventListener("focus", () => {
  if (state.bootstrapped && !state.busy) void refreshTONE3000SessionStatus().catch(() => undefined);
});

const listeners = new Set<() => void>();

let state: TONE3000SessionState = {
  status: null,
  user: null,
  busy: false,
  bootstrapped: false,
  lastError: "",
  lastUpdatedAt: 0,
};

let bootstrapPromise: Promise<TONE3000AuthStatus | null> | null = null;
let refreshPromise: Promise<TONE3000AuthResult> | null = null;

function emit() {
  for (const listener of listeners) listener();
}

function setState(patch: Partial<TONE3000SessionState>) {
  state = { ...state, ...patch, lastUpdatedAt: Date.now() };
  emit();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function getSnapshot() {
  return state;
}

let pickerGeneration = 0;
let profileGeneration = 0;
let profileKey = "";
async function fetchStatus() {
  const status = await nativeBridge.getTONE3000AuthStatus();
  setState({ status, lastError: status.error || "" });
  const nextProfileKey = status.authenticated && !status.expired ? `${status.clientId}:${status.expiresAtMs}` : "";
  if (nextProfileKey !== profileKey) {
    invalidateTONE3000AccountSession();
    profileKey = nextProfileKey;
    const generation = ++profileGeneration;
    setState({ user: null });
    if (nextProfileKey) void nativeBridge.getTONE3000User().then((result) => {
      if (generation === profileGeneration) setState({ user: result.success ? result.user ?? null : null });
    }).catch(() => undefined);
  }
  return status;
}

async function refreshStoredSession(clientId = "") {
  if (!refreshPromise) {
    refreshPromise = nativeBridge.refreshTONE3000Auth(clientId).finally(() => {
      refreshPromise = null;
    });
  }
  return refreshPromise;
}

export function useTONE3000Session() {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

export function getTONE3000SessionSnapshot() {
  return state;
}

export function resetTONE3000SessionForTests() {
  profileGeneration += 1;
  profileKey = "";
  bootstrapPromise = null;
  refreshPromise = null;
  state = {
    status: null,
    user: null,
    busy: false,
    bootstrapped: false,
    lastError: "",
    lastUpdatedAt: 0,
  };
  emit();
}

export async function refreshTONE3000SessionStatus() {
  try {
    return await fetchStatus();
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not read TONE3000 auth status.";
    setState({ lastError: message });
    throw error;
  }
}

export async function bootstrapTONE3000Session() {
  if (bootstrapPromise) return bootstrapPromise;

  bootstrapPromise = (async () => {
    setState({ busy: true });
    try {
      const status = await fetchStatus();
      if (status.hasRefreshToken && (!status.authenticated || status.expired)) {
        const refreshed = await refreshStoredSession(status.clientId || "");
        if (!refreshed.success) {
          const latest = await fetchStatus().catch(() => status);
          setState({
            status: latest,
            bootstrapped: true,
            lastError: refreshed.error || String(refreshed.oauthError || ""),
          });
          return latest;
        }

        const latest = await fetchStatus();
        setState({ status: latest, bootstrapped: true, lastError: "" });
        return latest;
      }

      setState({ status, bootstrapped: true, lastError: "" });
      return status;
    } catch (error) {
      const message = error instanceof Error ? error.message : "TONE3000 session bootstrap failed.";
      setState({ bootstrapped: true, lastError: message });
      return state.status;
    } finally {
      setState({ busy: false });
      bootstrapPromise = null;
    }
  })();

  return bootstrapPromise;
}

export async function refreshTONE3000Session(clientId = "") {
  setState({ busy: true, lastError: "" });
  try {
    const result = await refreshStoredSession(clientId);
    const latest = await fetchStatus().catch(() => state.status);
    if (!result.success) {
      setState({
        status: latest,
        bootstrapped: true,
        lastError: result.error || String(result.oauthError || ""),
      });
      return result;
    }

    setState({ status: latest, bootstrapped: true, lastError: "" });
    announceSessionChange();
    return result;
  } catch (error) {
    const message = error instanceof Error ? error.message : "TONE3000 token refresh failed.";
    setState({ lastError: message });
    throw error;
  } finally {
    setState({ busy: false });
  }
}

// Only the system-browser picker owns a cancellation handle. A token refresh,
// profile lookup or manual login must never cancel another rack's sign-in.
export async function cancelTONE3000Picker() {
  if (state.picker !== "waiting") return;
  const generation = pickerGeneration;
  setState({ picker: "canceling" });
  try {
    const result = await nativeBridge.cancelTONE3000AuthFlow();
    if (!result.success) throw Error(result.error || "Could not stop the TONE3000 request.");
  } catch (error) {
    if (generation !== pickerGeneration || getTONE3000SessionSnapshot().picker !== "canceling") return;
    setState({ picker: "waiting" });
    throw error;
  }
  // The pending start call owns the final outcome, including a simultaneous return.
}

export async function startTONE3000InteractiveAuth(options: TONE3000AuthFlowOptions | string = {}) {
  if (state.picker) throw Error("A TONE3000 picker is already open.");
  ++pickerGeneration;
  setState({ busy: true, picker: "waiting", lastError: "" });
  try {
    const result: TONE3000AuthFlowResult = await nativeBridge.startTONE3000AuthFlow(options);
    setState({ picker: undefined });
    if (result.status === "connected") {
      // A successful exchange is distinct from reading the newly stored account.
      // Retry a transient bridge failure once, without reopening the browser.
      const account = await fetchStatus().catch(() => fetchStatus().catch(() => null));
      announceSessionChange();
      if (!account?.authenticated || account.expired) return { ...result, status: "unverified" };
    } else {
      // Provider callback details can include untrusted query text.
      setState({ lastError: result.status === "canceled" ? "" : "Could not connect to TONE3000. Choose Browse to retry." });
    }
    return result;
  } catch (error) {
    setState({ lastError: "TONE3000 sign-in could not start." });
    throw error;
  } finally {
    setState({ busy: false, picker: undefined });
  }
}

export async function completeTONE3000ManualAuth(code: string, stateValue = "", clientId = "", redirectUri = "") {
  setState({ busy: true, lastError: "" });
  try {
    const result = await nativeBridge.exchangeTONE3000OAuthCode(code, stateValue, clientId, redirectUri);
    if (result.success) {
      await fetchStatus().catch(() => null);
      announceSessionChange();
    } else {
      setState({ lastError: result.error || "" });
    }
    return result;
  } catch (error) {
    const message = error instanceof Error ? error.message : "TONE3000 authorization could not be completed.";
    setState({ lastError: message });
    throw error;
  } finally {
    setState({ busy: false });
  }
}

export async function clearTONE3000Session() {
  invalidateTONE3000AccountSession();
  profileGeneration += 1;
  profileKey = "";
  setState({ user: null, status: state.status ? { ...state.status, authenticated: false } : null });
  setState({ busy: true, lastError: "" });
  try {
    const status = await nativeBridge.clearTONE3000Auth();
    setState({ status, bootstrapped: true, lastError: status.error || "" });
    announceSessionChange();
    return status;
  } catch (error) {
    const message = error instanceof Error ? error.message : "TONE3000 session could not be cleared.";
    setState({ lastError: message });
    throw error;
  } finally {
    setState({ busy: false });
  }
}

export async function ensureTONE3000Session(actionLabel: string, clientId = ""): Promise<EnsureResult> {
  let status = state.status ?? await bootstrapTONE3000Session();
  if (!status) {
    return { ok: false, status: null, message: `TONE3000 auth status is unavailable before ${actionLabel}.` };
  }

  if (status.authenticated && !status.expired) {
    return { ok: true, status };
  }

  if (!status.authenticated && !status.hasRefreshToken) {
    return { ok: false, status, message: `Connect TONE3000 before ${actionLabel}.` };
  }

  if (!status.hasRefreshToken) {
    return { ok: false, status, message: `TONE3000 token expired. Reconnect before ${actionLabel}.` };
  }

  const refreshed = await refreshTONE3000Session(status.clientId || clientId || "");
  status = state.status ?? await fetchStatus().catch(() => null);
  if (!refreshed.success) {
    const invalidGrant = refreshed.oauthError === "invalid_grant";
    return {
      ok: false,
      status,
      message: refreshed.error || (invalidGrant
        ? `Reconnect TONE3000 before ${actionLabel}.`
        : `Token refresh failed before ${actionLabel}.`),
    };
  }

  if (!status?.authenticated || status.expired) {
    return { ok: false, status, message: `TONE3000 token refresh did not complete. Reconnect before ${actionLabel}.` };
  }

  return { ok: true, status };
}
