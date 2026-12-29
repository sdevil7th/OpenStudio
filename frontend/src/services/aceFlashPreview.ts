// Temporary previews expire with the owning job. Do not save them with a project.
let preview: { owner: string; path: string } | undefined;
const listeners = new Set<() => void>();
export function subscribeFlashPreview(notify: () => void) {
  listeners.add(notify);
  return () => { listeners.delete(notify); };
}
export function getFlashPreview(owner: string) {
  return preview?.owner === owner ? preview.path : "";
}
export function publishFlashPreview(owner: string, path = "") {
  if ((!path && preview?.owner !== owner) || getFlashPreview(owner) === path) return;
  preview = path ? { owner, path } : undefined;
  listeners.forEach(notify => notify());
}
