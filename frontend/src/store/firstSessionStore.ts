import { create } from "zustand";
import {
  FIRST_SESSION_KEY,
  normalizeFirstSession,
  readFirstSession,
  defaultFirstSession,
  type FirstSessionProgress,
  type FirstSessionGoal,
} from "../utils/firstSession";
interface FirstSessionStore {
  progress: FirstSessionProgress;
  chooseGoal: (goal: FirstSessionGoal) => void;
  toggleTask: (id: string) => void;
  setReminder: (value: boolean) => void;
  reset: () => void;
}
export const useFirstSessionStore = create<FirstSessionStore>((set, get) => {
  const update = (value: FirstSessionProgress) => {
    const progress = normalizeFirstSession(value);
    try {
      localStorage.setItem(FIRST_SESSION_KEY, JSON.stringify(progress));
    } catch {
      /* Keep session progress when storage is unavailable. */
    }
    set({ progress });
  };
  return {
    progress: readFirstSession(),
    chooseGoal: (goal) => update({ ...get().progress, goal, remind: true }),
    toggleTask: (id) => {
      const p = get().progress;
      update({
        ...p,
        done: p.done.includes(id)
          ? p.done.filter((task) => task !== id)
          : [...p.done, id],
      });
    },
    setReminder: (remind) => update({ ...get().progress, remind }),
    reset: () => update(defaultFirstSession()),
  };
});
