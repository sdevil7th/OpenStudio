export type FirstSessionGoal = "record" | "import" | "midi";
export interface FirstSessionTask {
  id: string;
  title: string;
  detail: string;
  action: string;
  button: string;
  context?: "timeline";
}
const finish: FirstSessionTask[] = [
  {
    id: "save",
    title: "Save your work",
    detail:
      "Choose a project name and location. Keep the original media in place, or use Project Manager to collect an audio copy later.",
    action: "file.save",
    button: "Save project",
  },
  {
    id: "render",
    title: "Try an export",
    detail:
      "Open Render, choose the source range and destination, and run an export when ready. Check this step after checking your exported file.",
    action: "file.render",
    button: "Open Render",
  },
];
export const FIRST_SESSION_TASKS: Record<FirstSessionGoal, FirstSessionTask[]> =
  {
    record: [
      {
        id: "audio",
        title: "Choose your input and output",
        detail:
          "Open Audio Settings, choose your devices, and Apply. Confirm that your intended output works before recording. This checklist cannot verify physical connections.",
        action: "file.settings",
        button: "Open Audio Settings",
      },
      {
        id: "track",
        title: "Add an audio track",
        detail:
          "Add a track, choose its hardware input, and enable Record Arm. Enable monitoring only if you need to hear the input through OpenStudio.",
        action: "insert.audioTrack",
        button: "Add audio track",
      },
      {
        id: "take",
        title: "Record and check a short take",
        detail:
          "Go to track controls to check input and arm state. Start and stop Record from the transport, then play the take. Recording is always started by you.",
        action: "view.focus.tracks",
        button: "Go to track controls",
      },
      ...finish,
    ],
    import: [
      {
        id: "import",
        title: "Import an audio file",
        detail:
          "Choose a file. OpenStudio references its source location; moving that source later requires relinking. Import uses the current edit cursor and a compatible selected track.",
        action: "file.importAudio",
        button: "Import audio",
      },
      {
        id: "arrange",
        title: "Find and edit your clip",
        detail:
          "Use the workspace navigator to reveal an audio clip. Open Clip Properties or use the Timeline shortcuts to trim, move or split it. Undo restores an edit.",
        action: "view.workspaceNavigator",
        button: "Find my clip",
      },
      ...finish,
    ],
    midi: [
      {
        id: "instrument",
        title: "Choose an instrument",
        detail:
          "Add an armed, monitored instrument track and open the plugin browser. Choose an instrument to hear MIDI notes.",
        action: "insert.quickAddInstrument",
        button: "Add instrument track",
      },
      {
        id: "clip",
        title: "Create a MIDI clip",
        detail:
          "Select your MIDI/instrument track first. Insert a new empty MIDI clip at the edit cursor, then find it with Navigate Workspace & Clips and choose Edit MIDI.",
        action: "insert.emptyMidiClip",
        button: "Insert empty MIDI clip",
        context: "timeline",
      },
      {
        id: "notes",
        title: "Edit and audition notes",
        detail:
          "Use Navigate Workspace & Clips to open Edit MIDI. Draw notes or use Piano Roll commands. The virtual keyboard can play the selected instrument; it does not create notes by itself unless recording or step input is enabled.",
        action: "view.workspaceNavigator",
        button: "Find MIDI clip",
      },
      ...finish,
    ],
  };
export interface FirstSessionProgress {
  version: 1;
  goal: FirstSessionGoal | null;
  done: string[];
  remind: boolean;
}
export const FIRST_SESSION_KEY = "openstudio_firstSession_v1";
export const defaultFirstSession = (): FirstSessionProgress => ({
  version: 1,
  goal: null,
  done: [],
  remind: true,
});
export function normalizeFirstSession(value: unknown): FirstSessionProgress {
  const v = value as Partial<FirstSessionProgress> | null;
  if (!v || v.version !== 1) return defaultFirstSession();
  const goal =
    v.goal === "record" || v.goal === "import" || v.goal === "midi"
      ? v.goal
      : null;
  const known = new Set(
    Object.entries(FIRST_SESSION_TASKS).flatMap(([goal, tasks]) =>
      tasks.map((task) => `${goal}:${task.id}`),
    ),
  );
  return {
    version: 1,
    goal,
    done: Array.isArray(v.done)
      ? [
          ...new Set(
            v.done.filter((id) => typeof id === "string" && known.has(id)),
          ),
        ]
      : [],
    remind: v.remind !== false,
  };
}
export function readFirstSession(): FirstSessionProgress {
  try {
    return normalizeFirstSession(
      JSON.parse(localStorage.getItem(FIRST_SESSION_KEY) || "null"),
    );
  } catch {
    return defaultFirstSession();
  }
}
export function firstSessionComplete(progress: FirstSessionProgress): boolean {
  return (
    !!progress.goal &&
    FIRST_SESSION_TASKS[progress.goal].every((task) =>
      progress.done.includes(`${progress.goal}:${task.id}`),
    )
  );
}
