/** Share a fixed, prop-independent store projection across mounted controls.
 * Zustand/useShallow still owns subscriptions; this avoids allocating and
 * comparing the same object hundreds of times for one scroll/meter update.
 * Only the latest state/projection is retained, including after document reset.
 */
export function createStateKeySelector<State>() {
  return <Key extends keyof State>(keys: readonly Key[]) => {
    let previousState: State | undefined;
    let selected: Pick<State, Key> | undefined;
    return (state: State): Pick<State, Key> => {
      if (state === previousState && selected) return selected;
      previousState = state;
      let changed = !selected;
      if (selected) for (const key of keys) {
        if (!Object.is(selected[key], state[key])) { changed = true; break; }
      }
      if (changed) {
        const next = {} as Pick<State, Key>;
        for (const key of keys) next[key] = state[key];
        selected = next;
      }
      return selected!;
    };
  };
}
