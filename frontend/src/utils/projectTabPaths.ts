import { nativeBridge } from "../services/NativeBridge";
import type { DAWState } from "../store/useDAWStore";
import { getProjectActivation } from "./projectLifetime";

// Keep comparison keys separate from the user's path. JUCE collapses dot
// segments even for missing files, where a physical identity is unavailable.
function projectPathIdentity(path: string): string {
  const windows = /^(?:[a-z]:[\\/]|\\\\|\/\/[^/])/i.test(path);
  const value = windows ? path.replace(/\\/g, "/").toLowerCase()
    .replace(/^\/\/\?\/unc\//, "//").replace(/^\/\/\?\/(?=[a-z]:\/)/, "") : path;
  const root = value.match(/^(?:[a-z]:\/|\/\/[^/]+\/[^/]+\/|\/)/)?.[0];
  if (!root) return value;
  const parts: string[] = [];
  for (const part of value.slice(root.length).split("/")) {
    if (part === "..") parts.pop();
    else if (part && part !== ".") parts.push(part);
  }
  return root + parts.join("/");
}

export async function findProjectPathOwner(path: string, paths: string[]): Promise<number> {
  if (!path || !paths.length) return -1;
  const key = projectPathIdentity(path);
  const matching = paths.findIndex(other => projectPathIdentity(other) === key);
  if (matching !== -1) return matching;
  return nativeBridge.findProjectPathConflict(path, paths);
}

// The active tab's metadata can lag behind Save As. Keep its live path and
// the list of retained owners together across a native filesystem lookup.
export function projectPathOwners(
  get: () => Pick<DAWState, "projectTabs" | "activeTabId" | "projectPath">,
  exclude?: string,
) {
  const { projectTabs, activeTabId, projectPath } = get();
  const activation = getProjectActivation();
  const paths: string[] = [], ids: string[] = [];
  for (const tab of projectTabs) {
    const path = tab.id === activeTabId ? projectPath : tab.projectPath;
    if (!path || tab.id === exclude) continue;
    paths.push(path);
    ids.push(tab.id);
  }
  return {
    paths,
    find: async (path: string) => {
      const index = await findProjectPathOwner(path, paths);
      return index === -1 ? undefined : ids[index];
    },
    current: () => {
      const now = get();
      return activation === getProjectActivation() && projectTabs === now.projectTabs
        && activeTabId === now.activeTabId && projectPath === now.projectPath;
    },
  };
}
