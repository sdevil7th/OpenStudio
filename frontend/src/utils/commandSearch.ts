import type { ActionDef } from "../store/actionRegistry";

/** Rendered grouping is also keyboard order. Ignore stale and duplicate recents. */
export function commandSearchGroups(actions: readonly ActionDef[], query: string, recentIds: readonly string[], shortcut: (id: string) => string | undefined) {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const recent = [...new Set(recentIds)].map(id => actions.find(action => action.id === id)).filter((action): action is ActionDef => !!action);
  const ordered = words.length ? actions : [...recent, ...actions.filter(action => !recent.includes(action))];
  const groups = new Map<string, ActionDef[]>();
  for (const action of ordered) {
    const text = [action.name, action.category, action.description, ...(action.keywords ?? []), shortcut(action.id)].join(" ").toLowerCase();
    if (!words.every(word => text.includes(word))) continue;
    const category = !words.length && recent.includes(action) ? "Recent" : action.category;
    const group = groups.get(category) ?? []; group.push(action); groups.set(category, group);
  }
  return [...groups].map(([category, actions]) => ({ category, actions }));
}
