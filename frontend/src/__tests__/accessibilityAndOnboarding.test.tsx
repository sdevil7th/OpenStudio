import {dispatchGlobalShortcut} from "../utils/globalShortcutDispatcher";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import {
  Input,
  Textarea,
  Select,
  NativeSelect,
  Button,
} from "../components/ui";
import { fieldDescription } from "../utils/fieldAccessibility";
import {
  ACCESSIBILITY_KEY,
  normalizeAccessibility,
  readAccessibilityPreferences,
} from "../utils/accessibilityPreferences";
import {
  FIRST_SESSION_KEY,
  FIRST_SESSION_TASKS,
  defaultFirstSession,
  firstSessionComplete,
  normalizeFirstSession,
  readFirstSession,
} from "../utils/firstSession";
import { useFirstSessionStore } from "../store/firstSessionStore";
import { arrangementEntries } from "../utils/workspaceNavigation";
import { commandManager } from "../store/commands";
import {
  createDefaultTrack,
  useDAWStore,
  type AudioClip,
} from "../store/useDAWStore";
import {
  getRegisteredAction,
  executeAvailableRegisteredAction,
} from "../store/actionRegistry";
const initial = useDAWStore.getState(),
  initialProgress = useFirstSessionStore.getState().progress;
let storage: Map<string, string>;
beforeEach(() => {
  storage = new Map();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  });
  commandManager.clear();
  useDAWStore.setState({
    ...initial,
    isModified: false,
    globalLocked: false,
    isProjectLoading: false,
    historyBusy: false,
    tracks: [],
  });
  useFirstSessionStore.setState({ progress: defaultFirstSession() });
});
afterEach(() => {
  commandManager.clear();
  useDAWStore.setState(initial);
  useFirstSessionStore.setState({ progress: initialProgress });
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
describe("durable presentation preferences", () => {
  it.each([
    null,
    {},
    { fontScale: NaN, motion: "invalid", comfortableControls: "true" },
  ])("rejects malformed settings without non-finite rendering", (value) =>
    expect(normalizeAccessibility(value)).toEqual({
      fontScale: 1,
      motion: "system",
      comfortableControls: false,
    }),
  );
  it.each([
    [0.1, 0.75],
    [9, 1.5],
    [1.25, 1.25],
  ])("clamps font scale %s to %s", (value, expected) =>
    expect(normalizeAccessibility({ fontScale: value }).fontScale).toBe(
      expected,
    ),
  );
  it("persists font, motion and comfortable controls without touching project Undo or dirty state", () => {
    const s = useDAWStore.getState();
    s.setUIFontScale(1.3);
    s.setAccessibilityOptions({
      motionPreference: "reduce",
      comfortableControls: true,
    });
    expect(readAccessibilityPreferences()).toEqual({
      fontScale: 1.3,
      motion: "reduce",
      comfortableControls: true,
    });
    expect(JSON.parse(storage.get(ACCESSIBILITY_KEY)!)).toEqual(
      readAccessibilityPreferences(),
    );
    expect(useDAWStore.getState().isModified).toBe(false);
    expect(commandManager.canUndo()).toBe(false);
  });
  it("survives corrupt or blocked storage", () => {
    storage.set(ACCESSIBILITY_KEY, "{");
    expect(readAccessibilityPreferences().fontScale).toBe(1);
    vi.stubGlobal("localStorage", {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    });
    expect(() => useDAWStore.getState().setUIFontScale(1.2)).not.toThrow();
    expect(useDAWStore.getState().uiFontScale).toBe(1.2);
  });
  it("keeps a panel preference within its compact usable minimum", () => {
    useDAWStore.getState().setLowerZoneHeight(5);
    expect(useDAWStore.getState().lowerZoneHeight).toBe(96);
  });
});
describe("first-session checklist ownership and recall", () => {
  it.each([
    null,
    { version: 2, goal: "record", done: ["record:take"] },
    { version: 1, goal: "bad", done: ["bad:task", null, 42] },
  ])("reads safe progress defaults", (value) => {
    const p = normalizeFirstSession(value);
    expect(p.goal).toBeNull();
    expect(p.done).toEqual([]);
  });
  it("retains per-goal user progress across local recall without inferring a recording/export", () => {
    const s = useFirstSessionStore.getState();
    s.chooseGoal("record");
    s.toggleTask("record:audio");
    s.chooseGoal("import");
    s.toggleTask("import:import");
    s.setReminder(false);
    expect(readFirstSession()).toEqual({
      version: 1,
      goal: "import",
      done: ["record:audio", "import:import"],
      remind: false,
    });
    expect(firstSessionComplete(readFirstSession())).toBe(false);
    expect(useDAWStore.getState().transport.isRecording).toBe(
      initial.transport.isRecording,
    );
    expect(useDAWStore.getState().isModified).toBe(false);
    expect(commandManager.canUndo()).toBe(false);
  });
  it("marks completion only after the user checks every step for that goal", () => {
    const s = useFirstSessionStore.getState();
    s.chooseGoal("midi");
    for (const task of FIRST_SESSION_TASKS.midi)
      s.toggleTask(`midi:${task.id}`);
    expect(firstSessionComplete(useFirstSessionStore.getState().progress)).toBe(
      true,
    );
    s.toggleTask("midi:render");
    expect(firstSessionComplete(useFirstSessionStore.getState().progress)).toBe(
      false,
    );
  });
  it("drops unknown and duplicate tasks and resets only onboarding state", () => {
    const p = normalizeFirstSession({
      version: 1,
      goal: "record",
      done: ["record:audio", "record:audio", "unknown"],
      remind: false,
    });
    expect(p.done).toEqual(["record:audio"]);
    useFirstSessionStore.setState({ progress: p });
    const project = useDAWStore.getState().tracks;
    useFirstSessionStore.getState().reset();
    expect(JSON.parse(storage.get(FIRST_SESSION_KEY)!)).toEqual(
      defaultFirstSession(),
    );
    expect(useDAWStore.getState().tracks).toBe(project);
  });
  it("keeps the task catalogue connected to real registry commands and never starts transport", () => {
    for (const tasks of Object.values(FIRST_SESSION_TASKS))
      for (const task of tasks) {
        expect(getRegisteredAction(task.action), task.action).toBeDefined();
        expect(task.action).not.toMatch(/^transport\./);
      }
  });
  it("honors editing locks when a task launches a data-changing command", () => {
    useDAWStore.setState({ globalLocked: true });
    expect(
      executeAvailableRegisteredAction("insert.audioTrack", {
        kind: "application",
      }),
    ).toBe("claimed_noop");
    expect(useDAWStore.getState().tracks).toEqual([]);
  });
});
describe("dialog button keyboard ownership",()=>{
 it("leaves Space to a focused dialog control while preserving transport on the dialog background",()=>{
  const execute=vi.fn(),prevent=vi.fn();
  const event={key:" ",code:"Space",source:"browser",ctrlKey:false,shiftKey:false,altKey:false,metaKey:false,targetIsModal:true,targetIsNonTextControl:true,preventDefault:prevent} as const;
  expect(dispatchGlobalShortcut(event,"windows",{role:"main",executeAction:execute})).toBe(false);expect(execute).not.toHaveBeenCalled();expect(prevent).not.toHaveBeenCalled();
  expect(dispatchGlobalShortcut({...event,targetIsNonTextControl:false},"windows",{role:"main",executeAction:execute})).toBe(true);expect(execute).toHaveBeenCalledWith(expect.objectContaining({id:"transport.play"}));
 });
});
describe("form semantics survive wrappers", () => {
  it("combines caller descriptions with changing help/error content", () => {
    expect(fieldDescription("hint hint other", "error", true)).toBe(
      "hint other error",
    );
    expect(fieldDescription(undefined, "error", false)).toBeUndefined();
    const html = renderToStaticMarkup(
      <Input
        id="name"
        label="Name"
        required
        error="Name is required"
        aria-describedby="hint"
      />,
    );
    expect(html).toContain('required=""');
    expect(html).toContain('aria-invalid="true"');
    expect(html).toContain('aria-describedby="hint name-message"');
    expect(html).toContain('id="name-message" role="alert"');
  });
  it("associates helper text for textareas and preserves a caller-owned invalid state", () => {
    const html = renderToStaticMarkup(
      <Textarea
        id="notes"
        label="Notes"
        required
        helperText="Describe the take"
        aria-invalid="grammar"
      />,
    );
    expect(html).toContain('aria-describedby="notes-message"');
    expect(html).toContain('aria-invalid="grammar"');
    expect(html).toContain('required=""');
  });
  it.each([Select, NativeSelect])(
    "forwards select names, IDs and error descriptions",
    (Component) => {
      const html = renderToStaticMarkup(
        <Component
          id="device"
          aria-label="Audio device"
          name="output"
          aria-describedby="device-help"
          error="Choose a device"
          required
          options={[{ value: "a", label: "Device A" }]}
        />,
      );
      expect(html).toContain('name="output"');
      expect(html).toContain('aria-label="Audio device"');
      expect(html).toContain('aria-describedby="device-help device-message"');
      expect(html).toContain('id="device-message" role="alert"');
    },
  );
  it("retains loading-button names and exposes off/on only for actual toggles", () => {
    expect(
      renderToStaticMarkup(<Button loading>Save project</Button>),
    ).toContain("Save project");
    expect(
      renderToStaticMarkup(<Button loading>Save project</Button>),
    ).toContain('aria-busy="true"');
    expect(renderToStaticMarkup(<Button>Save</Button>)).not.toContain(
      "aria-pressed",
    );
    expect(
      renderToStaticMarkup(<Button active={false}>Mute</Button>),
    ).toContain('aria-pressed="false"');
    expect(
      renderToStaticMarkup(
        <Button role="tab" active>
          Media
        </Button>,
      ),
    ).not.toContain("aria-pressed");
  });
});
describe("keyboard-visible arrangement inventory", () => {
  const audio: AudioClip = {
    id: "same",
    name: "Verse",
    filePath: "C:/take.wav",
    startTime: 12,
    duration: 3,
    offset: 0,
    volumeDB: 0,
    fadeIn: 0,
    fadeOut: 0,
    color: "#fff",
    muted: true,
    locked: true,
  };
  it("finds audio and MIDI by track notes and keeps cross-track IDs distinct", () => {
    const tracks = [
      { ...createDefaultTrack("a", "Lead"), notes: "Harmony", clips: [audio] },
      {
        ...createDefaultTrack("b", "Piano"),
        midiClips: [
          {
            id: "same",
            name: "Verse",
            startTime: 2,
            duration: 4,
            events: [],
            color: "#fff",
          },
        ],
      },
    ];
    const all = arrangementEntries(tracks, "Verse");
    expect(all.map((entry) => entry.key)).toEqual([
      "audio:a:same",
      "midi:b:same",
    ]);
    expect(arrangementEntries(tracks, "Harmony Verse")[0]).toMatchObject({
      trackId: "a",
      kind: "audio",
      start: 12,
      duration: 3,
      muted: true,
      locked: true,
    });
    expect(arrangementEntries(tracks, "piano missing")).toEqual([]);
  });
  it("includes only active arrangement clips, leaving retained-source inventory in the Media Pool", () => {
    const track = {
      ...createDefaultTrack("a", "Lead"),
      clips: [audio],
      takes: [[{ ...audio, id: "hidden", name: "Old take" }]],
    };
    expect(arrangementEntries([track], "Old take")).toEqual([]);
    expect(arrangementEntries([track], "audio Verse")).toHaveLength(1);
  });
});
