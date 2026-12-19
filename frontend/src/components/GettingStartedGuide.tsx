import { FirstSessionGuide } from "./FirstSessionGuide";
import { Modal } from "./ui";
import { useState, useMemo } from "react";
import { useShallow } from "zustand/shallow";
import {
  Sparkles,
  Navigation,
  Settings2,
  Music,
  Mic,
  Keyboard,
  Scissors,
  SlidersHorizontal,
  Download,
  Wand2,
  HelpCircle,
} from "lucide-react";
import { useDAWStore } from "../store/useDAWStore";
import { Button } from "./ui";
import {
  getKeyboardShortcutProfile,
  getKeyboardShortcutProfilePresentation,
  KEYBOARD_SHORTCUT_PROFILES,
} from "../utils/shortcutProfiles";
import {
  getEffectiveShortcutLabel,
  getTimelineWheelHelp,
} from "../utils/inputProfileHelp";
import { getShortcutPlatform } from "../utils/platform";
import { getMouseBehaviorProfile } from "../utils/mouseBehaviorProfiles";
interface GuideStep {
  icon: React.ReactNode;
  title: string;
  description: string;
  details: string[];
  tip?: string;
}

function shortcut(actionId: string, fallback: string): string {
  return getEffectiveShortcutLabel(actionId, fallback);
}

function buildGuideSteps(): GuideStep[] {
  const state = useDAWStore.getState();
  const shortcutPlatform = getShortcutPlatform();
  const keyboardProfile = getKeyboardShortcutProfile(
    state.keyboardShortcutProfileId,
  );
  const keyboardPresentation = getKeyboardShortcutProfilePresentation(
    state.keyboardShortcutProfileId,
    shortcutPlatform,
  );
  const mouseProfile = getMouseBehaviorProfile(
    state.mouseBehaviorProfileId,
    shortcutPlatform,
  );
  const wheelHelp = getTimelineWheelHelp(
    state.mouseBehaviorProfileId,
    shortcutPlatform,
  );
  const commandPaletteShortcut = shortcut(
    "view.commandPalette",
    "Ctrl+Shift+P",
  );
  const audioTrackShortcut = shortcut("insert.audioTrack", "Ctrl+T");
  const midiTrackShortcut = shortcut("insert.midiTrack", "Ctrl+Shift+T");
  const instrumentTrackShortcut = shortcut(
    "insert.quickAddInstrument",
    "Ctrl+Shift+I",
  );
  const recordShortcut = shortcut("transport.record", "R");
  const preferencesShortcut = shortcut("options.preferences", "Ctrl+,");
  const importShortcut = shortcut("insert.mediaFile", "Insert");
  const saveShortcut = shortcut("file.save", "Ctrl+S");
  const renderShortcut = shortcut("file.render", "Ctrl+Alt+R");
  const helpShortcut = shortcut("help.contextualHelp", "F1");
  const splitToolShortcut = shortcut("tools.splitTool", "B");
  const splitShortcut = shortcut("edit.splitAtCursor", "S");
  const playShortcut = shortcut("transport.play", "Space");
  const mixerShortcut = shortcut("view.toggleMixer", "Ctrl+M");
  const virtualKeyboardShortcut = shortcut(
    "view.toggleVirtualKeyboard",
    "Alt+B",
  );
  const availableProfileNames = KEYBOARD_SHORTCUT_PROFILES.map(
    (profile) => profile.shortName,
  ).join(", ");

  return [
    {
      icon: <Sparkles size={32} className="text-daw-accent" />,
      title: "Welcome to OpenStudio",
      description:
        "OpenStudio is a modern desktop DAW for recording, editing, MIDI work, mixing, and advanced production tasks. This guide focuses on the first-session actions that matter most, then points you toward deeper features.",
      details: [
        "C++ audio engine with a modern React timeline and mixer UI",
        "Audio, MIDI, instrument, and bus tracks in one session",
        "Integrated plugin workflow, pitch tools, routing, and export",
        "Advanced tools like stem separation, scripting, and project utilities",
      ],
      tip: `Press ${commandPaletteShortcut} at any time to search for actions instead of hunting through menus.`,
    },
    {
      icon: <Keyboard size={32} className="text-daw-accent" />,
      title: "Choose Familiar Controls",
      description:
        "Keyboard shortcuts and mouse behavior are independent profiles, so you can use the key map from one DAW and the scroll or drag conventions from another.",
      details: [
        `Current keyboard profile: ${keyboardProfile.name}`,
        `Current mouse & scroll profile: ${mouseProfile.name}`,
        `Choose from ${availableProfileNames}`,
        "Custom action bindings override the selected keyboard profile",
        keyboardPresentation.policyLabel,
        keyboardPresentation.availabilityLabel,
      ],
      tip: "Open Keyboard, Mouse & Trackpad to switch profiles or rebind any global, Timeline, Piano Roll, Pitch Editor, Mixer, browser, or plug-in scoped action.",
    },
    {
      icon: <Navigation size={32} className="text-daw-accent" />,
      title: "Essential Navigation Gestures & Hotkeys",
      description: `Learn these controls first. The displayed hotkeys follow ${keyboardProfile.name}, and the gestures follow ${mouseProfile.name}.`,
      details: [
        ...wheelHelp.items.map((item) => `${item.gesture}: ${item.action}`),
        `${playShortcut}: Play / Stop`,
        `${recordShortcut}: Start recording on armed tracks`,
        `${audioTrackShortcut}: New audio track`,
        `${mixerShortcut}: Toggle mixer`,
        `${splitShortcut}: Split at playhead | ${splitToolShortcut}: Split tool`,
      ],
      tip: `${helpShortcut} opens the Help Reference, and ${commandPaletteShortcut} is the fastest way to find any feature or command.`,
    },
    {
      icon: <Settings2 size={32} className="text-daw-accent" />,
      title: "Set Up Audio First",
      description:
        "Before recording, choose the right audio driver, hardware input/output, sample rate, and buffer size so monitoring and latency feel right.",
      details: [
        "Open Audio Settings from the toolbar or View > Audio Settings",
        "Choose your driver and hardware devices",
        "Set sample rate and buffer size for a good latency/CPU balance",
        "Return to Preferences for editing, display, mouse, and backup options",
      ],
      tip: `Use ${preferencesShortcut} for Preferences. Shortcut rebinding is handled in Keyboard, Mouse & Trackpad, not inside Preferences.`,
    },
    {
      icon: <Music size={32} className="text-daw-accent" />,
      title: "Create the Right Track Type",
      description:
        "OpenStudio supports different track types for different jobs, so the quickest path is to pick the right one at the start.",
      details: [
        `${audioTrackShortcut}: audio track for microphones, line inputs, and imported audio`,
        `${midiTrackShortcut}: MIDI track for note data and MIDI devices`,
        `${instrumentTrackShortcut}: instrument track for playing a plugin immediately`,
        "Bus/group tracks are used for routing and submixing later in the mix",
      ],
      tip: `If you are starting from a synth or sampler, use ${instrumentTrackShortcut} so the plugin browser opens in the right workflow.`,
    },
    {
      icon: <Mic size={32} className="text-daw-accent" />,
      title: "Record Audio",
      description:
        "Arm an audio track, choose the correct input, and record from the transport. Recorded takes appear directly on the timeline as audio clips.",
      details: [
        "Arm the track in the header or mixer",
        "Pick the hardware input and enable monitoring if needed",
        `Press ${recordShortcut} to record and ${playShortcut} to stop`,
        "Recorded clips appear in place and are ready to edit immediately",
      ],
      tip: "If monitoring feels late, lower the buffer size in Audio Settings until it feels comfortable without overloading the CPU.",
    },
    {
      icon: <Keyboard size={32} className="text-daw-accent" />,
      title: "Record MIDI & Instruments",
      description:
        "MIDI and instrument tracks record note performance instead of audio waveforms. Instrument tracks also let you hear the loaded plugin while you play.",
      details: [
        "Choose a MIDI input device on the track",
        "Load an instrument plugin for instrument tracks",
        `Use ${virtualKeyboardShortcut} for the on-screen keyboard if no controller is connected`,
        "Recorded MIDI clips open into the Piano Roll for note editing",
      ],
      tip: 'Use an instrument track when you want the fastest "play and hear" workflow from a plugin.',
    },
    {
      icon: <Scissors size={32} className="text-daw-accent" />,
      title: "Edit on the Timeline",
      description:
        "The timeline is where you arrange, trim, split, mute, and move both audio and MIDI clips. Most day-to-day editing starts here.",
      details: [
        "Drag clip bodies to move them",
        "Drag clip edges to trim timing",
        `${splitShortcut}: split at the playhead`,
        `${splitToolShortcut}: switch into split-tool editing`,
        `${shortcut("edit.delete", "Delete")}: remove selected clips or tracks`,
        `${importShortcut}: import media at the current position`,
      ],
      tip: "Use the ruler to place the playhead before splitting, looping, or importing.",
    },
    {
      icon: <SlidersHorizontal size={32} className="text-daw-accent" />,
      title: "Mixing, FX & Snapshots",
      description:
        "Once material is on the timeline, move into the mixer for balancing, panning, mute/solo work, plugin access, and snapshot comparisons.",
      details: [
        `${mixerShortcut}: open the mixer`,
        "Use channel strips for volume, pan, mute, solo, arm, and FX access",
        "Open plugin editors from the FX chain workflow",
        "Use mixer snapshots to compare alternate balances quickly",
        "The mixer can also be detached into its own native window",
      ],
      tip: "Monitoring FX are for what you hear while working, not for what gets rendered into the final export.",
    },
    {
      icon: <Download size={32} className="text-daw-accent" />,
      title: "Render & Deliver",
      description:
        "Render creates the final output of your session. Use it for standard exports, delivery files, and broader session management tasks.",
      details: [
        `${renderShortcut}: open Render / Export`,
        "Choose file format, bit depth, and output settings",
        "Project tools also include MIDI export, session archive, and delivery helpers like DDP where available",
      ],
      tip: `Save first with ${saveShortcut}, then render once the mix and routing are where you want them.`,
    },
    {
      icon: <Wand2 size={32} className="text-daw-accent" />,
      title: "Advanced Capabilities Overview",
      description:
        "OpenStudio includes deeper tools that go beyond the basic record-edit-mix loop. You do not need them on day one, but they are worth knowing about early.",
      details: [
        "Turn text into a voiceover with Insert → Text to Speech. For video, choose Dub to picture from the video track menu.",
        "Pitch editing and pitch correction inside the session",
        "Stem separation for remixing, cleanup, practice, and creative extraction",
        "AI tracks: ACE-Step music, MiniMax Music 3 lyrics and Song Sections, Stable Audio 3 text-to-audio",
        "Optional AI Tools Setup downloads models and shows progress; some models require access approval",
        "ACE-Step and Stable Audio clip workflows for variation, inpaint selection, and continuation",
        "Routing matrix, buses, sends, and monitoring FX for larger mixes",
        "Theme editing, toolbar customization, scripting, templates, and project utilities",
      ],
      tip: `Use ${commandPaletteShortcut} to jump straight into advanced tools once you know what you want.`,
    },
    {
      icon: <HelpCircle size={32} className="text-daw-accent" />,
      title: "Where to Go Next",
      description:
        "Once you know the core gestures and shortcuts, the fastest next step is to use the built-in references instead of memorizing everything immediately.",
      details: [
        `${helpShortcut}: Help Reference for searchable feature guidance`,
        "Keyboard, Mouse & Trackpad window for profiles, the full shortcut list, and scoped rebinding",
        `Preferences (${preferencesShortcut}) for editing, display, mouse, and backup settings`,
        `Command Palette (${commandPaletteShortcut}) to find actions by name`,
      ],
      tip: "If a shortcut behaves differently than expected, check the Keyboard, Mouse & Trackpad window first because its scoped binding or selected profile may have changed.",
    },
  ];
}

export function GettingStartedGuide() {
  const [tour, setTour] = useState(false);
  return tour ? (
    <FeatureTour onTasks={() => setTour(false)} />
  ) : (
    <FirstSessionGuide onTour={() => setTour(true)} />
  );
}
function FeatureTour({ onTasks }: { onTasks: () => void }) {
  const { customShortcuts, keyboardShortcutProfileId, mouseBehaviorProfileId } =
    useDAWStore(
      useShallow((s) => ({
        customShortcuts: s.customShortcuts,
        keyboardShortcutProfileId: s.keyboardShortcutProfileId,
        mouseBehaviorProfileId: s.mouseBehaviorProfileId,
      })),
    );
  const [currentStep, setCurrentStep] = useState(0);
  const steps = useMemo(
    () => buildGuideSteps(),
    [customShortcuts, keyboardShortcutProfileId, mouseBehaviorProfileId],
  );
  const step = steps[currentStep];
  const close = () => useDAWStore.getState().toggleGettingStarted();
  return (
    <Modal
      isOpen
      onClose={close}
      title="Getting Started: Feature Tour"
      size="lg"
    >
      <div
        data-comfortable-controls
        className="flex min-w-0 flex-col gap-4 text-sm text-daw-text"
      >
        <p role="status">
          Step {currentStep + 1} of {steps.length}
        </p>
        <progress
          aria-label="Guide progress"
          max={steps.length}
          value={currentStep + 1}
          className="h-2 w-full"
        />
        <h3 className="flex flex-wrap items-center gap-3 text-xl font-semibold">
          <span aria-hidden="true">{step.icon}</span>
          {step.title}
        </h3>
        <p>{step.description}</p>
        <ul className="list-disc space-y-2 pl-5">
          {step.details.map((detail, i) => (
            <li key={i} className="break-words">
              {detail}
            </li>
          ))}
        </ul>
        {step.tip && (
          <p className="rounded border border-daw-accent p-3 text-xs">
            Tip: {step.tip}
          </p>
        )}
        <nav aria-label="Guide steps" className="flex flex-wrap gap-1">
          {steps.map((item, i) => (
            <Button
              key={i}
              size="sm"
              aria-label={`Go to step ${i + 1}: ${item.title}`}
              aria-current={i === currentStep ? "step" : undefined}
              onClick={() => setCurrentStep(i)}
            >
              {i + 1}
            </Button>
          ))}
        </nav>

        <div className="flex flex-wrap justify-end gap-2">
          <Button onClick={onTasks}>First-session tasks</Button>
          <Button
            disabled={!currentStep}
            onClick={() => setCurrentStep((value) => value - 1)}
          >
            Previous
          </Button>
          <Button
            variant="primary"
            onClick={() =>
              currentStep === steps.length - 1
                ? close()
                : setCurrentStep((value) => value + 1)
            }
          >
            {currentStep === steps.length - 1 ? "Finish" : "Next"}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
