/**
 * Contextual help texts for the Help Reference.
 * Entries are generated dynamically so displayed shortcuts stay in sync
 * with the user's current custom global shortcut overrides.
 */

import { useDAWStore } from "../store/useDAWStore";
import {
  getEffectiveShortcutLabel,
  getTimelineWheelHelpSentence,
} from "./inputProfileHelp";
import { getShortcutPlatform } from "./platform";
import { CLICK_ONLY_METRONOME_SHORTCUT, getKeyboardShortcutProfile } from "./shortcutProfiles";

export interface HelpEntry {
  title: string;
  description: string;
  shortcut?: string;
  action?: { id: string; label: string };
}

function shortcut(actionId: string, fallback: string): string {
  return getEffectiveShortcutLabel(actionId, fallback);
}

function buildHelpTexts(): Record<string, HelpEntry> {
  const state = useDAWStore.getState();
  const keyboardProfile = getKeyboardShortcutProfile(state.keyboardShortcutProfileId);
  const wheelHelp = getTimelineWheelHelpSentence(
    state.mouseBehaviorProfileId,
    getShortcutPlatform(),
  );
  const playShortcut = shortcut("transport.play", "Space");
  const recordShortcut = shortcut("transport.record", "R");
  const startShortcut = shortcut("transport.rewind", "1");
  const zoomInShortcut = shortcut("view.zoomIn", "+");
  const zoomOutShortcut = shortcut("view.zoomOut", "-");
  const loopShortcut = shortcut("transport.loop", "L");
  const newAudioTrackShortcut = shortcut("insert.audioTrack", "Ctrl+T");
  const newMidiTrackShortcut = shortcut("insert.midiTrack", "Ctrl+Shift+T");
  const newInstrumentTrackShortcut = shortcut("insert.quickAddInstrument", "Ctrl+Shift+I");
  const mixerShortcut = shortcut("view.toggleMixer", "Ctrl+M");
  const helpShortcut = shortcut("help.contextualHelp", "F1");
  const commandPaletteShortcut = shortcut("view.commandPalette", "Ctrl+Shift+P");
  const saveShortcut = shortcut("file.save", "Ctrl+S");
  const renderShortcut = shortcut("file.render", "Ctrl+Alt+R");
  const splitToolShortcut = shortcut("tools.splitTool", "B");
  const splitAtCursorShortcut = shortcut("edit.splitAtCursor", "S");
  const muteClipShortcut = shortcut("edit.muteClips", "U");
  const deleteShortcut = shortcut("edit.delete", "Delete");
  const keyboardShortcut = shortcut("view.keyboardShortcuts", "Help menu");
  const preferencesShortcut = shortcut("options.preferences", "Ctrl+,");
  const virtualKeyboardShortcut = shortcut("view.toggleVirtualKeyboard", "Alt+B");
  const clipPropertiesShortcut = shortcut("view.clipProperties", "F2");
  const commandPalettePath = `${commandPaletteShortcut}: Command Palette`;

  return {
    "settings.permissions": {
      title: "macOS microphone and Documents access",
      description: "Playback and editing do not need microphone access. macOS asks when you enable hardware monitoring, record audio, or apply an input device. If denied, enable OpenStudio under System Settings > Privacy & Security > Microphone. Documents access is used for your recordings, scripts, effects, chosen files, and the first import of existing OpenStudio plugin settings. Internal macOS logs and plugin settings use Library folders.",
    },
    "settings.windowsInstall": {
      title: "Windows installation and prerequisites",
      description: "Open Setup normally and approve its Windows elevation request. Setup installs machine-wide VC++ and WebView2 prerequisites when needed. If repair fails, use Retry or the official download link shown in the error. The error includes an exit code and log path. Restart Windows if Setup requests it, then launch OpenStudio from the Start menu.",
    },
    "settings.updates": {
      title: "Application Updates",
      description: "Open Help > Check for Updates to check, download, cancel, or install a release. Automatic checks do not install silently. Signed metadata, platform requirements, and package hashes are checked; completed downloads are verified again after restart. Stop playback/recording and save your project before installing. Debug builds must be rebuilt instead.",
    },
    "settings.updateRecovery": {
      title: "macOS/Linux Update Installation and Recovery",
      description: "Install update & restart supports eligible user-owned macOS app bundles and Linux AppImages. Protected or package-manager installations need manual updates. The previous application is retained for recovery; an early startup exit triggers verified rollback. Unsigned macOS updates still require Gatekeeper approval when macOS requests it. The update panel shows status and retained paths; keep backups until the new version works. Older releases need a first manual upgrade to gain this flow.",
    },
    "transport.clickOnly": {
      title: "Click-only Metronome Practice",
      description: "Play click only / Stop click only in Metronome Settings toggles standalone practice, also available with the dialog closed. While transport is stopped, the click plays with live monitoring without playing clips or moving the playhead. It follows Play/Record and can resume when transport stops. Stop click only leaves Enable unchanged, so the transport-driven click can still sound during playback or recording. Sound, accents, volume, and render-as-track settings are shared.",
      shortcut: shortcut("transport.metronomePractice", CLICK_ONLY_METRONOME_SHORTCUT),
    },
    "project.recovery": {
      title: "Recover an Interrupted Session",
      description: "Restore copy opens a recovery snapshot as an unsaved project; use Save As after reviewing it. Open without plugins for troubleshooting avoids loading effects and instruments. Enable periodic snapshots in Preferences > Backup (off by default); they also cover untitled projects and do not replace a normal Save. Later postpones recovery; Dismiss reminder retains the files.",
    },
    "project.workRecovery": {
      title: "Recover Recordings and AI Work",
      description: "In Recover an interrupted session, Preview copy and Import recovered audio retain original files and recover complete samples on disk, not audio lost before writing. Completed AI output can resume its original import when valid. Restart generation starts sampling again with the saved request and seed, not from a step checkpoint. Save the project containing recovered work or explicitly dismiss its reminder.",
    },
    "project.recordingFailure": {
      title: "Recording Storage Failed",
      description: "If storage fails, affected takes stop accepting audio while other tracks and monitoring continue. Stop recording to finalize available samples, then check free space and the recording destination before starting another take. Recovery can only use audio that reached disk.",
    },
    "fx.isolation": {
      title: "Separate Plugin Process",
      description: "In the Plugin Browser, enable Separate process (crash protection) for an external plugin. The change applies the next time you load that plugin. It adds the displayed latency, supports up to 32 active audio channels and disables ARA integration. Reload after bus layout changes. If the worker fails, open the editor and choose Restart worker to restore the last acknowledged state.",
    },
    "fx.tone3000Login": {
      title: "Connect NAM Rack to TONE3000",
      description: "Choose Browse or Connect TONE3000 in the amp, pedal or cabinet IR library. Sign in to open the picker. Select a tone, or click × in TONE3000’s toolbar after signing in to connect without a tone. Keep the browser tab open until you see Connected to OpenStudio, then switch back to NAM Rack. If you closed the tab early, cancel the request in NAM Rack and choose Browse again. No API key is needed. Login is remembered for this OS user and computer. Local captures and IR files work without login. A new computer needs its own first login.",
    },
    "navigation.essentials": {
      title: "Navigation & Essential Controls",
      description: `${wheelHelp} Keyboard labels follow ${keyboardProfile.name}.`,
      shortcut: `${playShortcut}: Play | ${recordShortcut}: Record | ${helpShortcut}: Help`,
    },
    "navigation.hotkeys": {
      title: "Core Hotkeys",
      description:
        `Use ${startShortcut} to seek to absolute project time zero and reveal the beginning. ${zoomInShortcut} and ${zoomOutShortcut} zoom the timeline. Play, Record, Add Track, Toggle Mixer, Split, Delete, Save, Help Reference, and Command Palette are also available. Custom bindings can override global and named editor scopes; an intentionally unassigned custom binding stays disabled.`,
      shortcut: `${playShortcut} | ${recordShortcut} | ${newAudioTrackShortcut} | ${mixerShortcut} | ${splitAtCursorShortcut} | ${splitToolShortcut} | ${deleteShortcut} | ${saveShortcut} | ${commandPaletteShortcut}`,
    },
    "timeline": {
      title: "Timeline",
      description:
        "The main arrange view for audio and MIDI clips. Drag clips to move them, trim edges to edit timing, and use scroll gestures to navigate and zoom.",
      shortcut: `${splitToolShortcut}: Split Tool | ${splitAtCursorShortcut}: Split at Playhead | ${muteClipShortcut}: Mute Clip`,
    },
    "timeline.ruler": {
      title: "Time Ruler",
      description:
        "Click the ruler to move the playhead. Drag to create or adjust a project range, and Shift+click to extend an existing time selection.",
    },
    "timeline.clip": {
      title: "Audio & MIDI Clips",
      description:
        "Clips hold audio recordings or MIDI note data. Drag the body to move, drag the edges to trim, and use the top corners for fades when available.",
      shortcut: `${splitAtCursorShortcut}: Split | ${muteClipShortcut}: Toggle Mute | ${clipPropertiesShortcut}: Clip Properties | ${deleteShortcut}: Delete`,
    },
    "timeline.tools": {
      title: "Timeline Tools",
      description:
        "OpenStudio includes Select, Split, Mute, and Smart tools for editing. The Smart tool adapts between move, trim, and fade zones depending on pointer position.",
      shortcut: `${splitToolShortcut}: Split Tool | ${shortcut("tools.selectTool", "V")}: Select Tool | ${shortcut("tools.muteTool", "X")}: Mute Tool | ${shortcut("tools.smartTool", "Y")}: Smart Tool`,
    },
    "transport": {
      title: "Transport Bar",
      description:
        "Controls playback, recording, looping, metronome, and timeline position. Record starts a take on armed audio, MIDI, or instrument tracks; pressing Record again finalizes it. The same command follows normal, overdub, replace, loop, and punch recording settings. Go to Start seeks to absolute time zero regardless of the time selection or loop range.",
      shortcut: `${playShortcut}: Play/Pause | ${recordShortcut}: Record | ${startShortcut}: Go to Start | ${loopShortcut}: Loop`,
    },
    "transport.loopPunch": {
      title: "Loop, Punch & Metronome",
      description:
        "Use loop mode for repeated playback and punch-style recording workflows. The metronome and time-signature controls live alongside transport controls for quick setup.",
      shortcut: `${loopShortcut}: Loop | ${shortcut("options.tapTempo", "T")}: Tap Tempo`,
    },
    "tracks.types": {
      title: "Track Types",
      description:
        "OpenStudio supports audio, MIDI, instrument, and bus/group tracks. Choose the track type that matches whether you are recording sound, sequencing MIDI, hosting instruments, or routing a submix.",
      shortcut: `${newAudioTrackShortcut}: Audio | ${newMidiTrackShortcut}: MIDI | ${newInstrumentTrackShortcut}: Instrument`,
    },
    "tracks.recording": {
      title: "Recording Workflow",
      description:
        "Arm a track, choose the correct input, then record from the transport. Audio tracks capture audio clips, while MIDI and instrument tracks capture MIDI clips.",
      shortcut: `${recordShortcut}: Record`,
    },
    "tracks.inputs": {
      title: "Track Inputs & Monitoring",
      description:
        "Audio tracks use hardware input channels. MIDI and instrument tracks use MIDI device selection and monitoring so you can hear what you play while recording.",
    },
    "midi.instrument": {
      title: "MIDI & Instrument Workflow",
      description:
        "MIDI tracks sequence notes for devices or instruments. Instrument tracks combine MIDI recording with an instrument plugin so you can play and hear the result immediately.",
      shortcut: `${newMidiTrackShortcut}: MIDI Track | ${newInstrumentTrackShortcut}: Instrument Track | ${virtualKeyboardShortcut}: Virtual Keyboard`,
    },
    "midi.pianoroll": {
      title: "Piano Roll",
      description:
        "Use the Piano Roll to add, move, resize, and velocity-edit MIDI notes. This is the main editor for MIDI clips after recording or manual entry.",
    },
    "mixer": {
      title: "Mixer",
      description:
        "The mixer provides channel strips for tracks plus a dedicated master strip. Use it for level balancing, panning, mute/solo, FX access, and mixer snapshots.",
      shortcut: `${mixerShortcut}: Toggle Mixer`,
    },
    "mixer.master": {
      title: "Master Strip & Detached Mixer",
      description:
        "The master strip contains the final mix controls, metering, mono, FX, and automation access. The mixer can also be detached into its own native window for a dual-screen workflow.",
    },
    "mixer.snapshots": {
      title: "Mixer Snapshots",
      description:
        "Save and recall named mixer states to compare balances quickly. Snapshots are useful for trying alternate mix decisions without losing your current setup.",
    },
    "fx.chain": {
      title: "FX Chains",
      description:
        "Tracks can host input FX, track FX, and instrument plugins. Use FX chains for insert processing, ordering plugins, opening plugin editors, and bypassing processing.",
    },
    "fx.browser": {
      title: "Plugin Browser",
      description:
        "Use the Plugin Browser to scan, search, and insert plugins. Instrument-track creation and plugin loading flow through this browser.",
    },
    "fx.monitoring": {
      title: "Monitoring FX",
      description:
        "Monitoring FX live on the monitor path rather than in renders. Use them for headphone correction, monitor processing, or audition-only effects that should not print into exports.",
    },
    "automation": {
      title: "Automation",
      description:
        "Automation lets you write changes over time for volume, pan, mutes, and plugin parameters. Tracks and the master strip can expose automation lanes for detailed control.",
    },
    "pitch.editor": {
      title: "Pitch Editor & Pitch Correction",
      description:
        "Use the pitch tools for detailed correction, note editing, contour analysis, and advanced vocal tuning workflows directly inside the session.",
      shortcut: `${shortcut("edit.editPitch", "P")}: Open Pitch Editing`,
    },
    "ai.overview": {
      title: "AI Music & Assisted Audio",
      description:
        "OpenStudio keeps AI workflows inside the DAW session: generate new music, create source-conditioned variations, inpaint a selected range, continue a clip, extract stems, or convert audio to MIDI while keeping the results editable on tracks.",
      shortcut: `${shortcut("insert.aiTrack", "Ctrl+Alt+T")}: AI Track | ${commandPalettePath}`,
    },
    "ai.tools": {
      title: "AI Tools Setup",
      description:
        "AI generation and stem separation use optional local AI Tools. Select a feature/model in AI Tools Setup. Stable Audio 3 and MiniMax offer Download and Set Up from Hugging Face or Import Local Model. Stable Audio requires approved gated-model access and conversion; accepting the license checkbox alone does not grant access. Setup shows download totals, remaining bytes, cache reuse, and logs. Closing the panel keeps setup running while OpenStudio stays open; Cancel Setup stops it.",
    },
    "ai.textToMusic": {
      title: "Text to Music",
      description:
        "Use an AI track to generate a fresh music clip from a style or arrangement prompt. ACE-Step workflows include controls such as lyrics, BPM, duration, time signature, language, key/scale, seed, diffusion steps, and turbo shift.",
      shortcut: `${shortcut("insert.aiTrack", "Ctrl+Alt+T")}: Insert AI Track`,
    },
    "ai.lyricsStyle": {
      title: "Lyrics + Style",
      description:
        "Lyrics + Style uses ACE-Step or MiniMax Music 3 with lyrics and a musical prompt. MiniMax also offers Song Sections with separate verse, chorus, bridge, vocal-direction, and arrangement fields. Its Maximum length is a limit; songs can finish earlier. MiniMax does not offer clip variation, inpaint, or continuation.",
    },
    "ai.textToAudio": {
      title: "Text to Audio",
      description:
        "Stable Audio 3 Medium generates audio from a sound description, duration, seed, and steps when its runtime/model is installed. The distilled workflow uses fixed guidance; it does not expose negative-prompt, CFG, or LoRA controls.",
    },
    "ai.progress": {
      title: "AI Generation Progress and Hardware Check",
      description: "Generation reports its current stage and elapsed time, with actual denoising steps or MiniMax audio frames during sampling. Loading and decoding may be indeterminate; a stage percentage is not a whole-job time estimate. Closing and reopening the panel preserves the running job. Hardware check is advisory: refresh after closing other apps; the worker makes the final memory decision. Supported workers use memory-aware offloading and release idle model caches after about two minutes; longer requests can still exceed available memory.",
    },
    "ai.variation": {
      title: "Create Variation",
      description:
        "Create Variation starts from a selected audio clip and generates a related version on a new track. Use source-preservation or variation controls to decide how closely the result should follow the original.",
    },
    "ai.inpaint": {
      title: "Inpaint Selection",
      description:
        "Inpaint Selection regenerates only the selected time range inside a source clip while trying to match the audio around it. Create a time selection that overlaps the clip before launching this workflow.",
    },
    "ai.continue": {
      title: "Continue Clip",
      description:
        "Continue Clip generates a continuation tail from the selected audio clip. Use the direction prompt and tail-length/source controls to preserve the existing idea or intentionally steer the next section.",
    },
    "stem.separation": {
      title: "Stem Separation",
      description:
        "Stem Separation can split a source clip into vocals, drums, bass, and other stems for remixing, cleanup, practice, arrangement, or sound-design work. It uses the optional AI Tools runtime and imports generated stems back into the project.",
    },
    "routing": {
      title: "Routing & Buses",
      description:
        "Use sends, buses, track routing, and the Routing Matrix to build submixes, effect returns, and more complex signal flows.",
    },
    "routing.matrix": {
      title: "Routing Matrix",
      description:
        "The Routing Matrix gives you a visual overview of signal flow between tracks and buses so you can manage sends and destinations more quickly.",
    },
    "render.export": {
      title: "Render & Export",
      description:
        "Render the project to audio, export MIDI, archive a session, or prepare delivery formats such as DDP. Use Render when you are ready to create distributable output.",
      shortcut: `${renderShortcut}: Render / Export`,
    },
    "render.queue": {
      title: "Render Queue",
      description:
        "Use the Render Queue to manage pending or repeated exports without rerunning the same setup each time. It is useful for iterative delivery, stem passes, and overnight renders.",
    },
    "render.regionMatrix": {
      title: "Region Render Matrix",
      description:
        "The Region Render Matrix helps batch-render named regions and delivery combinations more efficiently than exporting each section by hand.",
    },
    "media.management": {
      title: "Media Explorer, Media Pool & Missing Media",
      description:
        "Browse source files, inspect project media, and resolve missing files from the dedicated media-management tools instead of hunting through the filesystem manually.",
    },
    "media.explorer": {
      title: "Media Explorer",
      description:
        "The Media Explorer is the audition-and-import browser for source files. Use it to preview material, navigate recent paths, and bring media into the session quickly.",
    },
    "media.pool": {
      title: "Media Pool",
      description:
        "The Media Pool tracks the media referenced by the current project so you can inspect usage, keep assets organized, and prepare cleanup or archive workflows.",
    },
    "media.batchConverter": {
      title: "Batch File Converter",
      description:
        "Use the Batch File Converter when you need to convert multiple source files outside the current timeline workflow, such as format normalization or delivery prep.",
    },
    "media.missing": {
      title: "Missing Media Resolver",
      description:
        "If files were moved or renamed, the Missing Media resolver helps reconnect project references instead of rebuilding clips manually.",
    },
    "project.management": {
      title: "Project Management",
      description:
        "OpenStudio includes templates, project compare, project tabs, backups, archive tools, and save/load actions to support larger real-world sessions.",
      shortcut: `${saveShortcut}: Save | ${shortcut("file.open", "Ctrl+O")}: Open | ${shortcut("file.new", "Ctrl+N")}: New`,
    },
    "project.templates": {
      title: "Project & Track Templates",
      description:
        "Templates help you start from repeatable routing, track layouts, and instrument setups instead of rebuilding the same session structure every time.",
    },
    "project.compare": {
      title: "Project Compare",
      description:
        "Project Compare lets you review the current state against the saved version so you can spot what changed before committing, saving, or rolling back decisions.",
    },
    "project.archive": {
      title: "Archive & Clean Project Tools",
      description:
        "Archive and cleanup tools help collect assets, trim unused project clutter, and prepare sessions for backup, handoff, or long-term storage.",
    },
    "markers.regions": {
      title: "Markers, Regions & Navigation",
      description:
        "Markers help you label points in the timeline, while regions define reusable sections for arrangement, looping, and targeted rendering. The Region/Marker Manager keeps both easy to navigate.",
      shortcut: `${shortcut("insert.marker", "M")}: Marker | ${shortcut("insert.regionFromSelection", "Shift+R")}: Region from Selection`,
    },
    "editing.crossfades": {
      title: "Crossfade Editor",
      description:
        "Use the Crossfade Editor to shape transitions between clips more precisely than a quick drag fade, especially for comping and cleanup work.",
    },
    "scripting": {
      title: "Scripting & Command Palette",
      description:
        "Use the Script Editor for extensibility and the Command Palette to find actions without memorizing every menu or shortcut.",
      shortcut: commandPalettePath,
    },
    "scripting.lua": {
      title: "Script Editor",
      description:
        "The Script Editor is the Lua-based automation and utility environment for building custom workflows, project tools, and repeatable actions.",
      shortcut: commandPalettePath,
    },
    "customization": {
      title: "Preferences, Mouse Modifiers & Themes",
      description:
        "Preferences control editing, display, backup, and mouse-modifier behavior. Theme and toolbar tools let you adapt the workspace to your own workflow.",
      shortcut: `${preferencesShortcut}: Preferences`,
    },
    "customization.themeEditor": {
      title: "Theme Editor",
      description:
        "The Theme Editor lets you tune the look of the workspace instead of being locked to the built-in presets. Use it when you want stronger visual contrast or a more personal layout feel.",
    },
    "customization.toolbarEditor": {
      title: "Toolbar Editor",
      description:
        "Use the Toolbar Editor to tailor the main toolbar to the actions you reach for most often, reducing menu-diving in repetitive workflows.",
    },
    "customization.screensets": {
      title: "Screensets",
      description:
        "Screensets store alternate workspace layouts so you can jump quickly between editing, mixing, mastering, or other task-focused views.",
      shortcut: `${shortcut("view.loadScreenset1", "Ctrl+1")} / ${shortcut("view.saveScreenset1", "Ctrl+Shift+1")}`,
    },
    "customization.mouseModifiers": {
      title: "Mouse Modifiers",
      description:
        "Mouse modifiers in Preferences let you adapt click-and-drag behavior to your own editing habits without changing the core timeline model.",
      shortcut: preferencesShortcut,
    },
    "shortcuts": {
      title: "Keyboard, Mouse & Trackpad",
      description:
        "The Keyboard, Mouse & Trackpad window is the searchable reference for profile and custom bindings in every supported scope. Use it to review commands, print a cheat sheet, rebind shortcuts, or reset them.",
      shortcut: `${keyboardShortcut}: Keyboard, Mouse & Trackpad Window`,
    },
    "shortcuts.custom": {
      title: "Custom Shortcut Editing",
      description:
        "Custom shortcuts are edited in the Keyboard, Mouse & Trackpad window, not in Preferences. Global, Timeline, Piano Roll, Pitch Editor, Mixer, browser, plug-in, automation, track-control, and modal scopes are rebindable.",
      shortcut: `Open Keyboard, Mouse & Trackpad from the Help menu, then choose Rebind on any action`,
    },
    "settings.audio": {
      title: "Audio Settings",
      description:
        "Configure audio driver type, hardware devices, sample rate, and buffer size before recording. Low-latency audio setup starts here.",
    },
    "settings.preferences": {
      title: "Preferences",
      description:
        "Use Preferences for editing, display, mouse, and backup settings. Shortcut rebinding lives in Keyboard, Mouse & Trackpad, while mouse behavior lives in the Mouse tab here.",
      shortcut: preferencesShortcut,
    },
    "settings.timecode": {
      title: "Timecode & Big Clock",
      description:
        "Timecode settings and the Big Clock help when you need larger visual timing feedback, alternate display formats, or external sync-oriented workflow checks.",
    },
    "metering.loudness": {
      title: "Loudness Meter",
      description:
        "The loudness meter helps you judge integrated and short-term loudness for delivery targets instead of relying on peak level alone.",
    },
    "metering.phase": {
      title: "Phase Correlation Meter",
      description:
        "Use the phase correlation meter to watch stereo compatibility and quickly spot mono-collapse or polarity issues while mixing.",
    },
    "speech.narrate": {
      title: "Turn text into a voiceover",
      description:
        "Open Insert → Text to Speech (TTS), choose a language and voice, then generate and listen. Use Add my voice for your own recording. Insert at playhead places the selected take on the timeline.",
      action: { id: "view.production.lyrics", label: "Open Narrate" },
    },
    "video.dubbing": {
      title: "Dub to picture",
      description:
        "Open View → Dialogue & Dubbing to link video, import subtitles or add dialogue at the playhead. Compare takes against the available time, approve each line and insert the scene.",
      action: { id: "view.production.dialogue", label: "Open Dub to picture" },
    },
    "video.window": {
      title: "Video Window",
      description:
        "The Video Window supports scoring-to-picture and other timeline-to-video workflows by keeping playback in view alongside the edit session.",
    },
    "session.clipLauncher": {
      title: "Clip Launcher / Session View",
      description:
        "The Clip Launcher gives you a performance-oriented session view for triggering clips and experimenting with arrangement ideas outside the linear timeline alone.",
    },
  };
}

export function getHelpText(elementId: string): HelpEntry | undefined {
  return buildHelpTexts()[elementId];
}

export function getAllHelpTexts(): Record<string, HelpEntry> {
  return buildHelpTexts();
}
