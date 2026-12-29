import { useShallow } from "zustand/shallow";
import { useDAWStore } from "../store/useDAWStore";
import { useFirstSessionStore } from "../store/firstSessionStore";
import {
  FIRST_SESSION_TASKS,
  firstSessionComplete,
  type FirstSessionGoal,
} from "../utils/firstSession";
import {
  executeAvailableRegisteredAction,
  getRegisteredActionAvailability,
} from "../store/actionRegistry";
import { Modal, Button } from "./ui";
const goals: Record<FirstSessionGoal, string> = {
  record: "Record audio",
  import: "Import and edit audio",
  midi: "Make music with MIDI",
};
export function FirstSessionGuide({ onTour }: { onTour: () => void }) {
  const { progress, chooseGoal, toggleTask, setReminder, reset } =
    useFirstSessionStore(
      useShallow((s) => ({
        progress: s.progress,
        chooseGoal: s.chooseGoal,
        toggleTask: s.toggleTask,
        setReminder: s.setReminder,
        reset: s.reset,
      })),
    );
  useDAWStore(
    useShallow((s) => [
      s.tracks,
      s.selectedTrackIds,
      s.selectedClipIds,
      s.globalLocked,
      s.lockSettings,
      s.historyBusy,
      s.isProjectLoading,
      s.transport.isPlaying,
      s.transport.isRecording,
    ]),
  );
  const close = () => useDAWStore.getState().toggleGettingStarted();
  const tasks = progress.goal ? FIRST_SESSION_TASKS[progress.goal] : [];
  const done = progress.goal
    ? tasks.filter((task) =>
        progress.done.includes(`${progress.goal}:${task.id}`),
      ).length
    : 0;
  return (
    <Modal isOpen onClose={close} title="Getting Started" size="lg">
      <div
        data-comfortable-controls
        className="flex min-w-0 flex-col gap-4 text-sm text-daw-text"
      >
        <p>Choose a task, try each step, then check it off.</p>
        <div aria-label="First-session task" className="flex flex-wrap gap-2">
          {(Object.keys(goals) as FirstSessionGoal[]).map((goal) => (
            <Button
              key={goal}
              active={progress.goal === goal}
              onClick={() => chooseGoal(goal)}
            >
              {goals[goal]}
            </Button>
          ))}
        </div>
        {progress.goal && (
          <>
            <h3 className="font-semibold">{goals[progress.goal]}</h3>
            <p role="status">
              {done} of {tasks.length} steps checked
              {firstSessionComplete(progress)
                ? ". Checklist complete — reopen any step whenever you need it."
                : "."}
            </p>
            <ol className="flex min-w-0 flex-col gap-3">
              {tasks.map((task, index) => {
                const id = `${progress.goal}:${task.id}`,
                  availability = getRegisteredActionAvailability(task.action, {
                    kind: task.context ?? "application",
                  });
                return (
                  <li
                    key={id}
                    className="flex min-w-0 flex-col gap-2 rounded border border-daw-border p-3"
                  >
                    <label className="flex items-start gap-2">
                      <input
                        type="checkbox"
                        className="mt-1"
                        checked={progress.done.includes(id)}
                        onChange={() => toggleTask(id)}
                      />
                      <span className="min-w-0 break-words font-medium">
                        {index + 1}. {task.title}
                      </span>
                    </label>
                    <p className="text-xs leading-relaxed text-daw-text-muted">
                      {task.detail}
                    </p>
                    <div>
                      <Button
                        disabled={!availability.enabled}
                        title={availability.reason || task.button}
                        onClick={() => {
                          close();
                          executeAvailableRegisteredAction(task.action, {
                            kind: task.context ?? "application",
                          });
                        }}
                      >
                        {task.button}
                      </Button>
                    </div>
                    {!availability.enabled && (
                      <p className="text-xs text-amber-300">
                        {availability.reason}
                      </p>
                    )}
                  </li>
                );
              })}
            </ol>
          </>
        )}
        <div className="flex flex-wrap gap-2 border-t border-daw-border pt-3">
          <Button
            onClick={() => {
              close();
              executeAvailableRegisteredAction("view.keyboardShortcuts", {
                kind: "application",
              });
            }}
          >
            Keyboard, Mouse & Trackpad
          </Button>
          <Button
            onClick={() => {
              close();
              executeAvailableRegisteredAction("view.production.lyrics", { kind: "application" });
            }}
          >
            Turn text into a voiceover
          </Button>
          <Button onClick={onTour}>Feature tour</Button>
          <Button
            onClick={() => {
              close();
              executeAvailableRegisteredAction("options.preferences", {
                kind: "application",
              });
            }}
          >
            Display preferences
          </Button>
        </div>
        <p className="text-xs text-daw-text-muted">
          Your learning checklist is saved on this computer. Opening a window
          does not mark a step complete.
        </p>
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={progress.remind}
            onChange={(event) => setReminder(event.target.checked)}
          />
          Show a small task reminder while I work
        </label>
        <div className="flex flex-wrap justify-end gap-2">
          <Button
            disabled={!progress.goal && !progress.done.length}
            onClick={reset}
          >
            Reset checklist
          </Button>
          <Button onClick={close}>Close guide</Button>
        </div>
      </div>
    </Modal>
  );
}
export function FirstSessionReminder() {
  const { progress, setReminder } = useFirstSessionStore(
    useShallow((s) => ({ progress: s.progress, setReminder: s.setReminder })),
  );
  const { show, seen } = useDAWStore(
    useShallow((s) => ({
      show: s.showGettingStarted,
      seen: s.inputProfileOnboardingSeen,
    })),
  );
  if (
    !seen ||
    show ||
    !progress.goal ||
    !progress.remind ||
    firstSessionComplete(progress)
  )
    return null;
  return (
    <aside
      aria-label="First-session task reminder"
      data-comfortable-controls
      className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-daw-border bg-daw-panel px-4 py-2 text-sm text-daw-text"
    >
      <p>{goals[progress.goal]}</p>
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => useDAWStore.getState().toggleGettingStarted()}>
          Resume task guide
        </Button>
        <Button
          aria-label="Hide task reminder"
          onClick={() => setReminder(false)}
        >
          Hide
        </Button>
      </div>
    </aside>
  );
}
