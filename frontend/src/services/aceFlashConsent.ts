// This choice belongs to the local user, never a track, project or imported preset.
const key = "openstudio.ace-music-v1-flash.community-license.v1";
const changed = "openstudio-flash-consent";
let session: boolean | undefined;

export function flashAccepted(): boolean {
  try { return session ?? (localStorage.getItem(key) === "accepted"); }
  catch { return session ?? false; }
}

export function setFlashAccepted(accepted: boolean) {
  try {
    if (accepted) localStorage.setItem(key, "accepted");
    else localStorage.removeItem(key);
    session = undefined;
  } catch { session = accepted; }
  window.dispatchEvent(new Event(changed));
}

export function subscribeFlashConsent(notify: () => void) {
  const storage = (event: StorageEvent) => {
    if (event.key === key || event.key === null) notify();
  };
  window.addEventListener(changed, notify);
  window.addEventListener("storage", storage);
  return () => {
    window.removeEventListener(changed, notify);
    window.removeEventListener("storage", storage);
  };
}
