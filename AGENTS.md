# OpenStudio

A hybrid DAW (Digital Audio Workstation) with a **JUCE C++ backend** for audio processing and a **React/TypeScript frontend** rendered in a platform WebView (WebView2 on Windows).

## Architecture

```
C++ (JUCE) Backend          React/TypeScript Frontend
┌─────────────────────┐     ┌──────────────────────────┐
│ AudioEngine          │◄───►│ NativeBridge.ts          │
│ PlaybackEngine       │     │   (window.__JUCE__)      │
│ AudioRecorder        │     ├──────────────────────────┤
│ TrackProcessor       │     │ useDAWStore.ts (Zustand)  │
│ PluginManager        │     ├──────────────────────────┤
│ MIDIManager          │     │ Timeline.tsx (Konva)      │
│ Metronome            │     │ MixerPanel / ChannelStrip │
│ MainComponent        │     │ TransportBar / MenuBar    │
│   (WebBrowserComponent)    │ FXChainPanel / PianoRoll  │
└─────────────────────┘     └──────────────────────────┘
```

- **C++ backend** handles: audio I/O, recording to disk, clip playback with sample-rate conversion, VST3 plugin hosting, MIDI device management, metering, offline render/export
- **React frontend** handles: all UI, state management (Zustand), canvas-based timeline (Konva/react-konva), keyboard shortcuts, drag-and-drop, project save/load
- **Communication**: asynchronous bridge via `window.__JUCE__.backend.*` functions (wrapped as Promises in NativeBridge.ts, exposed in MainComponent.cpp)

## Directory Structure

```
OpenStudio/
├── Source/                      # C++ backend
│   ├── Main.cpp                 # JUCE app entry point
│   ├── MainComponent.h/cpp      # Hosts WebBrowserComponent + AudioEngine, exposes native functions to JS
│   ├── AudioEngine.h/cpp        # Core audio callback, device management, track graph, render, pitch correction entry point
│   ├── PlaybackEngine.h/cpp     # Clip playback scheduling, sample-rate-aware mixing, replaceClipAudioFile
│   ├── AudioRecorder.h/cpp      # Prepared RecordingDiskWriter FIFO capture, background drain and recovery
│   ├── TrackProcessor.h/cpp     # Per-track juce::AudioProcessor: metering, FX chain, input monitoring
│   ├── PluginManager.h/cpp      # VST3/CLAP/LV2 plugin scanning and loading
│   ├── PluginWindowManager.h/cpp# Native plugin editor window management
│   ├── CLAPPluginFormat.h/cpp   # CLAP plugin hosting (parameter discovery, GUI, state)
│   ├── MIDIManager.h/cpp        # MIDI device enumeration and input routing
│   ├── MIDIClip.h/cpp           # MIDI note event storage and time-range queries
│   ├── Metronome.h/cpp          # Click track generation (BPM, time sig, accent patterns)
│   ├── AudioConverter.h/cpp     # Channel/sample-rate conversion utilities
│   ├── PeakCache.h/cpp          # REAPER-style multi-resolution peak cache (.ospeaks sidecar files)
│   ├── AudioAnalyzer.h/cpp      # Audio analysis utilities
│   ├── BuiltInEffects.h/cpp     # Built-in audio effects (EQ, compressor, etc.)
│   ├── BuiltInEffects2.h/cpp    # Additional built-in effects
│   │
│   │   # Pitch Editor / Correction Pipeline (see "Pitch Editor Subsystem" below)
│   ├── PitchAnalyzer.h/cpp      # YIN monophonic pitch detection, note segmentation, pitchDrift
│   ├── PitchDetector.h/cpp      # Low-level YIN pitch detection algorithm
│   ├── PitchMapper.h/cpp        # Maps detected pitch to corrected pitch (scale/key snapping)
│   ├── PitchResynthesizer.h/cpp # Offline graphical pitch correction via native VSF pitch-only renderer
│   ├── PolyPitchDetector.h/cpp  # Polyphonic pitch detection via Basic-Pitch ONNX model
│   ├── PolyResynthesizer.h      # Header-only failure stubs; polyphonic detection is separate
│   ├── OpenStudioPitchCorrector.h/cpp  # Real-time inline pitch corrector (auto-tune style)
│   │
│   │   # Plugin System
│   ├── JSFXProcessor.h/cpp     # JSFX/Lua script-based audio processor (wraps YSFX)
│   ├── JSFXGfxEditor.h/cpp     # JSFX @gfx rendering via juce::Image framebuffer at 30fps
│   ├── OpenStudioPluginEditors.h/cpp   # Built-in plugin editor windows
│   ├── OpenStudioScriptWindow.h/cpp    # Lua gfx API framebuffer window
│   ├── ScriptEngine.h/cpp       # Lua scripting engine (sol2)
│   │
│   │   # Other Features
│   ├── StemSeparator.h/cpp      # Six-stem separation (vocals/drums/bass/guitar/piano/other); workflow in docs/stem-workflow.md
│   └── ARAHostController.h/cpp  # ARA plugin hosting controller
│
├── frontend/
│   ├── src/
│   │   ├── App.tsx              # Main layout: MenuBar → MainToolbar → workspace(TCP + Timeline) → TransportBar → LowerZone → Modals
│   │   ├── main.tsx             # React entry point
│   │   ├── index.css            # Tailwind theme with daw-* custom colors
│   │   ├── store/
│   │   │   ├── useDAWStore.ts   # Zustand store — all app state and actions (~3400 lines)
│   │   │   ├── actionRegistry.ts # Centralized action defs for Command Palette, shortcuts, menus
│   │   │   ├── pitchEditorStore.ts # Pitch editor Zustand store: notes, viewport, tools, undo, poly mode
│   │   │   ├── automationParams.ts # Automation parameter definitions
│   │   │   └── commands/        # Undo/redo: CommandManager.ts, TrackCommands.ts, ClipCommands.ts
│   │   ├── services/
│   │   │   └── NativeBridge.ts  # Type-safe bridge to C++ backend (with mock fallbacks for dev)
│   │   ├── utils/
│   │   │   └── snapToGrid.ts   # Musical grid snapping (bar, beat, subdivisions)
│   │   └── components/
│   │       ├── Timeline.tsx     # Konva canvas: clips, waveforms, rulers, zoom, drag, selection (~2100 lines)
│   │       ├── TransportBar.tsx # Bottom bar: play/stop/record, BPM, time display, loop, metronome
│   │       ├── MixerPanel.tsx   # Horizontal mixer with ChannelStrip components
│   │       ├── ChannelStrip.tsx # Track volume fader, pan, solo/mute, FX, meter
│   │       ├── ChannelStripEQModal.tsx # Per-channel EQ editor
│   │       ├── TrackHeader.tsx  # Track name, arm, solo, mute, input selector
│   │       ├── TrackRoutingModal.tsx   # Track I/O routing configuration
│   │       ├── SortableTrackHeader.tsx # @dnd-kit wrapper for track reordering + context menu
│   │       ├── FXChainPanel.tsx # Plugin browser + FX chain management (input FX + track FX)
│   │       ├── PianoRoll.tsx    # MIDI note editor (Konva canvas)
│   │       ├── VirtualPianoKeyboard.tsx # 88-key on-screen MIDI keyboard
│   │       ├── MainToolbar.tsx  # Top toolbar: transport, undo/redo, snap, mixer toggle, settings
│   │       ├── MenuBar.tsx      # File/Edit/View/Insert/Help dropdown menus
│   │       ├── SettingsModal.tsx # Audio device configuration (driver, I/O, sample rate, buffer)
│   │       ├── RenderModal.tsx  # Export dialog (format, bit depth, channels, normalize, tail)
│   │       ├── PreferencesModal.tsx # Tabbed prefs: General, Editing, Display, Backup
│   │       ├── ProjectSettingsModal.tsx # Project-level settings
│   │       ├── KeyboardShortcutsModal.tsx # Searchable action/shortcut reference (from actionRegistry)
│   │       ├── CommandPalette.tsx # Ctrl+Shift+P fuzzy action search
│   │       ├── PluginBrowser.tsx # VST3/CLAP/LV2 plugin selection UI
│   │       ├── LowerZone.tsx    # Bottom panel container (pitch editor, clip properties, etc.)
│   │       ├── ClipPropertiesPanel.tsx  # Clip property inspector
│   │       ├── ClipLauncherView.tsx     # Ableton-style clip launcher grid
│   │       │
│   │       │   # Pitch Editor UI
│   │       ├── PitchCorrectorPanel.tsx  # Real-time inline corrector (auto-tune style, key/scale/retune)
│   │       ├── PitchEditorLowerZone.tsx # Graphical pitch editor: canvas host, tools, controls, interaction handlers
│   │       ├── PitchEditorCanvas.ts     # Imperative canvas renderer (60fps RAF loop): notes, contour, grid, piano keys
│   │       ├── OpenStudioPitchEditor.tsx       # Pitch editor wrapper/container
│   │       ├── pitchCorrectorPresets.ts # Preset definitions for real-time pitch corrector
│   │       │
│   │       │   # Other
│   │       ├── StemSeparationModal.tsx  # AI stem separation UI
│   │       ├── EnvelopeManagerModal.tsx # Automation envelope management
│   │       ├── TimecodeSettingsPanel.tsx # Timecode display settings
│   │       ├── ThemeEditor.tsx  # Theme customization + REAPER theme import
│   │       ├── GettingStartedGuide.tsx  # First-run guide
│   │       ├── HelpOverlay.tsx  # Contextual help overlay
│   │       ├── MasterTrackHeader.tsx    # Master track control strip
│   │       ├── Playhead.tsx     # Timeline playhead cursor
│   │       ├── PeakMeter.tsx    # Audio level meters
│   │       ├── icons.tsx        # SVG icon components
│   │       ├── menus/           # MenuDropdown.tsx, EditMenu.tsx
│   │       └── ui/              # Base components: Button, Input, Select, NativeSelect, Slider, Modal, Checkbox, Textarea, TimeSignatureInput
│   ├── package.json
│   ├── vite.config.ts
│   └── tsconfig.json
│
├── tools/                       # FFmpeg runtime setup, stem_separator.py, setup scripts
├── resources/                   # ONNX models, presets, resources
├── build/                       # CMake build output
├── CMakeLists.txt               # C++ build: JUCE 9.0.1, ASIO SDK, WebView2, VST3, ONNX Runtime
├── build.py                     # Python orchestrator: cmake + npm + vite dev server
├── docs/roadmap.md              # Open release/product work; completed implementation history stays in Git
└── WORKFLOWS.md                 # Dev workflow docs
```

## Build & Dev

### Release notes are a required release gate

Before preparing or publishing any release, review the exact Git range since the
previous application tag and write `docs/releases/<version>.md`. Describe concrete
user-visible changes, fixes, known limitations and upgrade steps. Distinguish
verified changes in the tagged source from unshipped working-tree changes; never
copy a template, a raw commit list, or claim hardware/platform testing not run.
Include a comparison/commit/PR link, review the prose, then run
`python tools/validate-release-notes.py --version <version>` before building or
publishing. The same notes feed GitHub and updater metadata. CI and local release
entry points must fail closed when notes are missing, mismatched or unfinished.
Do not bypass the gate or fabricate notes just to make a release pass.
For a cumulative release page, review its main release PR as well as later
hotfixes. Cover the main features and label the hotfix-only comparison separately;
the immediately preceding tag can already contain the main feature release.

```bash
# Full dev (installs deps, builds C++ Debug, starts Vite HMR, launches app)
python build.py dev --run

# Frontend only (no C++ rebuild needed for UI changes)
cd frontend && npm run dev

# C++ rebuild only — Debug (for Source/ changes, skips cmake configure if already done)
cmake --build build --config Debug

# C++ rebuild only — Release
cmake --build build --config Release

# Production (reviewed notes required; builds frontend + Release C++ and copies webui/runtime files)
python build.py prod --version <candidate-version>
```

`build.py dev` uses Debug and `build.py prod` uses Release. Read `CMakeLists.txt` and the platform packaging scripts for current dependency, feature and signing options; do not assume every backend is enabled on every platform.

### Manual Testing Handoff Requirement

When handing work to the user for manual testing, assume the user will run exactly:

```bash
python build.py dev --run
```

Before asking for manual testing:
- Make sure the latest frontend code is built into `frontend/dist` when packaged fallback could be used.
- Run `cmake --build build --config Debug` after frontend or C++ changes so the Debug app and copied `webui` assets are current.
- Do not require the user to pre-run Vite, npm, or any other server. `python build.py dev --run` must start what it needs.
- Stop any Codex-started dev servers, harness browsers, or background Vite/npm processes before handing off. Verify port `5183` is not left occupied by a Codex-started process.
- In the handoff, state that the CMake Debug build was completed and that no pre-running server is required.

### Branding and website documentation

- The approved 2160 px master is `assets/branding/openstudio-logo-source.png`.
  Run `node tools/generate-icons.mjs` after installing frontend dependencies to
  regenerate native, frontend, menu-bar and README icons. Follow
  [docs/branding.md](docs/branding.md) for all consumers and cache versions.
- Keep the master synchronized with `../openstudio-website/assets/branding/`.
  The website owns its favicon, social card and Store promotional exports; the
  app owns native package icons and MSIX resources. New source icons do not update
  already-built or installed binaries. Follow the existing release smoke checklist.
- Product guides describe the source checkout unless tied to a released tag.
  Update the app manual and the relevant website guides when public behavior
  changes; the website lives in the separate `../openstudio-website` repository.
  Its guides record an app commit and release/development status.
- Verify menu names and bindings against `MenuBar.tsx`, `actionRegistry.ts`,
  `shortcutProfiles.ts` and `mouseBehaviorProfiles.ts`. The current window is
  **Keyboard, Mouse & Trackpad** in Options and Help. `F1` opens Help Reference.
  Keyboard and mouse profiles are independent; platform, scope and custom
  overrides can change a displayed shortcut. See [docs/input-profiles.md](docs/input-profiles.md).
- The website owns shared legal policy and public app/update metadata. Keep
  stable download/appcast contracts compatible with shipped clients, and only
  advertise new models/features as released after checking the actual app tag.

## Key Technical Details

### State Management
- **Zustand** store in `useDAWStore.ts` holds all application state (~3400 lines)
- `useShallow` selectors prevent unnecessary re-renders
- Undo/redo via CommandManager pattern (TrackCommands, ClipCommands)
- Multi-clip selection: `selectedClipIds: string[]`, multi-track: `selectedTrackIds: string[]`
- Clipboard supports single and multi-clip with track position info
- **Action Registry** (`actionRegistry.ts`): centralized list of all actions with id, name, category, shortcut, execute. Used by CommandPalette, KeyboardShortcutsModal, and menus
- **Modal state pattern**: each modal follows `showX: boolean` + `toggleX()` in store + useShallow selector in App.tsx + keyboard shortcut + menu item + action registry entry

### Undo/Redo Requirement (IMPORTANT)

**Every new action/function that modifies clip or track data MUST be tracked via `commandManager.push()` or `commandManager.execute()`.** This includes but is not limited to:

- Adding, removing, moving, splitting, resizing clips
- Changing clip properties: volume, pan, fades, color, mute, lock, groupId, reverse
- Paste, nudge, quantize, normalize operations
- Time selection operations (cut, delete, insert silence)
- Razor edit content deletion
- Track property changes (name, color, volume, pan, mute, solo, armed)

**Pattern for adding undo support:**

1. **Before** the `set()` call, capture old state (snapshot or specific values)
2. **After** the `set()` call, capture new state
3. Call `commandManager.push({ type, description, timestamp, execute: () => set(newState), undo: () => set(oldState) })`
4. Call `set({ canUndo: commandManager.canUndo(), canRedo: commandManager.canRedo() })`

For **continuous edits** (faders, knobs), use the begin/commit pattern: `beginXEdit()` captures initial state, intermediate `setX()` calls update live without undo, `commitXEdit()` pushes a single undo command covering the full range.

**Do not skip undo tracking** — users expect Ctrl+Z to undo any data-modifying action.

Comp playlists share each `TakeComp.sources` bank by stable source index; never
reorder/remove bank entries without rebasing every saved playlist. Timeline take
lane height must remain separate from clip-body geometry and precede automation.
Comp bounce uses the isolated offline PlaybackEngine before track FX and retains
sources/files for Undo/Redo. Named playback clip publication is idempotent per
track/clip ID; project recall plus frontend sync must not add a second voice.
See [the comping contract](docs/take-comping.md).

### Timeline Rendering
- **Konva** (react-konva) for canvas-based rendering
- Waveform peaks are requested through `getWaveformPeaks(filePath, samplesPerPixel, startSample, numPixels, sourceRangeStartSample, sourceRangeEndSample)`, backed by native PeakCache. The frontend does not read audio files directly. Preserve explicit source offsets and trim bounds.
- `samplesPerPixel` uses the clip's `sampleRate` (not hardcoded) with power-of-2 quantization for cache stability
- Zoom: exponential scaling via `Math.exp(-deltaY * sensitivity)`, anchored to cursor position
- Zoom debounce: suppresses waveform re-fetches during active zoom (`isZoomingRef`, 200ms timeout)
- Scroll debounce: suppresses waveform re-fetches during active scrolling (`isScrollingRef`, 200ms timeout)
- In-flight request dedup: `inFlightRef` prevents duplicate concurrent bridge calls for the same waveform cache key
- Zoom range: 1–1000 pixels/second (clamped in both Timeline.tsx and store's `setZoom`)
- `NativeBridge.getWaveformPeaks` prefers packed float32 peaks via `decodePackedWaveformPeaks`; legacy responses use `decodeLegacyWaveformPeaks`. Other preview APIs still use `parseFlatPeaks`. Do not assume every peak response has the legacy flat-array envelope.
- Source tiles contain up to 4,096 peaks; the timeline queue allows four active and 128 queued requests, with a 32 MiB peak-payload accounting budget and at most 64 joined windows. Timeline packed peaks remain Float32 buffers; count the complete backing buffer plus metadata. Legacy object arrays retain a conservative object/array estimate. Joined compact windows reference tiles without copying their payload; actual tile reads refresh eviction recency. This is not a total heap cap. Historical completed MIDI previews are limited to 128 entries / 65,536 projected events; mounted visible previews own their working index separately. Retire recording thumbnail indices with their recording generation. Reuse joined windows while tile identities match; prune on eviction/invalidation and reject retired project replies at publication.
- Keep waveform payload/index maps under one clearable owner. Old React/Konva event handlers can outlive a render and must not own immutable whole-cache snapshots. Publish through a revision notification and clear both maps on document retirement/unmount. Command-availability memos use weak, single-entry ownership so retained action lists cannot pin a closed tracks array or accumulate derived data across Undo history.
- `queryTimelineClips` indexes immutable clip arrays of at least 64 entries. Preserve immutable edits/Undo, original paint order and inclusive hit boundaries. Meter display lives in isolated visible children; off-screen canvas drawing pauses without affecting audio. See [docs/large-session-performance.md](docs/large-session-performance.md).

- Ordinary waveform polygons retain only double-precision Y coordinates; X is
  implicit in each forward/reverse pixel span (`waveformGeometry.ts`). Preserve
  source alignment, per-channel extrema, fades/gain and fractional grid behavior.
- `TimelineClipHitIndex` owns the latest committed viewport and queries clips on
  pointer demand; do not rebuild per-clip hit rectangles on every scroll. Preserve
  pixel-space inclusive edges and audio/MIDI/track paint precedence. Clear its
  owner on unmount; source interval indexes have weak document ownership.
- `perfectDrawEnabled={false}` is safe for simple shapes with only fill or stroke
  and no shadow. Do not blanket-disable it on combined transparent fill/stroke
  or shadow artwork; verify geometry and browser pixels when changing drawing.

- Mounted `createStateFieldSelector` owners retain only their selected values,
  not a complete input store snapshot. Keep `useShallow` at the subscription
  boundary, and do not put document-retaining projections in module globals.
- Launcher polling preserves equal slot/runtime identity and skips unchanged
  publications. Keep all live position/capture/readiness/error fields observable;
  extend reconciliation coverage when the native status protocol changes.
- `TimelineClipDecoration` batches only noninteractive backgrounds and MIDI
  frames/end caps. Preserve layer order, parent opacity and real hit/edit nodes;
  compare browser pixels with the preceding Rect paths when changing it.

### Audio Engine
- Sample rate conversion in PlaybackEngine: cubic fractional interpolation, with an integer-cursor same-rate fast path. Large source windows split to prepared scratch capacity; no callback scratch growth.
- Render uses same PlaybackEngine.fillTrackBuffer() — automatically handles rate conversion
- FX plugins: per-track input FX chain + track FX chain + master FX chain
- Render re-prepares plugins for offline block size, restores state after

### Pitch Editor Subsystem

The pitch editor enables vocal pitch correction with both real-time (auto-tune style) and graphical (Melodyne-style) modes. Current open work and release decisions live in `docs/roadmap.md`; renderer evidence is retained only in the dedicated pitch research notes.

**Architecture**:
```
Monophonic graphical pitch pipeline:
  PitchAnalyzer (YIN) -> PitchNotes -> AudioEngine::applyPitchCorrection() -> selected native renderer branch

Graphical offline apply:
  Native VSF pitch-only rendering is the production path; historical renderer research lives in docs only.

Polyphonic detection:
  PolyPitchDetector (Basic-Pitch ONNX) -> PolyNotes -> Audio to MIDI
  PolyResynthesizer process/soloNote are stubs returning empty audio; historical spectral helpers do not establish usable polyphonic correction.

Real-time corrector:
  OpenStudioPitchCorrector (per-block, key/scale aware) -> inserted as FX plugin on track
```

**Key data flow** (graphical editor):
1. User opens pitch editor → `pitchEditorStore.open()` → `nativeBridge.analyzePitchContourDirect()`
2. C++ `PitchAnalyzer` runs YIN detection, returns frames (per-hop pitch data) + notes (segmented note objects)
3. Frontend renders notes as blobs on canvas (`PitchEditorCanvas.ts`), user edits correctedPitch/drift/vibrato/etc.
4. On edit commit (400ms auto-apply debounce) → `nativeBridge.applyPitchCorrection(trackId, clipId, notes)`
5. C++ `AudioEngine::applyPitchCorrection()`:
   - Loads original clip audio → extracts window around edited notes
   - Runs the selected renderer branch and composites the corrected region back into the clip
   - Writes a uniquely named correction output → `PlaybackEngine::replaceClipAudioFile()` swaps it in (resets `clip.offset = 0`). Prior outputs are retained for undoable restoration; they are not rotating slots.

Accepted graphical notes/coverage and committed scale/snap settings are stored in optional `AudioClip.pitchSession`. Reopening restores notes without implicitly rendering; source-contour refresh preserves recalled edits. Native-confirmed restore and A/B use `replacePlaybackClipSource` with explicit expected/replacement offsets and publication identity. See [docs/pitch-editing.md](docs/pitch-editing.md) for bounds and unsupported research scope.

**PitchResynthesizer engine**: graphical offline pitch apply uses the native VSF pitch-only path. Preview/scrub audio and the realtime pitch-corrector FX use Signalsmith Stretch directly.

**Historical DSP names:** old notes name standalone PitchShifter, WORLD/FormantPreserver
and spectral-mask helper files which are absent from the current Source tree.
Do not use those diagrams as evidence of a current fallback or fixed latency.
Inspect the selected renderer and its actual adapter. The bounded offline polyphonic
probe lives under tools only; it is not linked into the app and does not replace
PolyResynthesizer's failure stubs. See [research scope](docs/polyphonic-pitch-research.md).

**Polyphonic detection**: Uses Spotify's Basic-Pitch ONNX model (22050 Hz, 256 hop). Thresholds are tunable: `noteThreshold=0.15`, `onsetThreshold=0.3`. Onset bypass accepts sustained notes ≥200ms even without detected onset.

**Frontend state**: `pitchEditorStore.ts` (separate Zustand store from main DAW store) — holds notes, viewport, selectedNoteIds, tools (Select/Pitch/Drift/Vibrato/Transition), undo/redo stack, poly mode toggle, auto-apply debounce.

### Audio QA Rules

- For NAM Rack crackling or performance work, start with [the experiment history](docs/nam-optimization-history.md) and [run index](docs/nam-monitoring-runs.csv). Check earlier controls before repeating a test. Record what changed, failures as well as passes, the evidence location and what would justify another trial. Use `tools/index_nam_live_runs.py` for native probe reports. Keep raw recordings, presets and traces local.
- Do not claim pitch/formant/stutter/artifact audio quality is fixed from harness metrics alone. User audition is the final veto for subjective audio quality.
- The lightweight pitch harness may assert only deterministic invariants: exact relative semitone request, renderer branch recorded, `formantCurveUsed=false` for pitch-only, route/source state, output file sanity, and explicit no-op render parity when that test is requested.
- Mel, formant, spectrogram, double-voice, naturalness, target-sample closeness, and "entry clean" reports are diagnostic only unless calibrated against user-approved examples. Mark these as `diagnostic_only` or `not_asserted`, never as proof of "done".
- Reference samples are QA oracles only. Production rendering must not read or depend on them.
- Work one audible issue per iteration. If app playback and rendered files disagree, debug route/render state before DSP. If render-only noise exists, pause pitch DSP and fix the render chain first.
- Exact `+4/-4` pitch tests must be relative semitone shifts from the detected note center, not chromatic snap targets.
- The default pitch harness is `tools/run-pitch-headless-regression.ps1`; it must stay headless and must not open an OpenStudio app window. Use visible UI harnesses only with explicit opt-in for UI integration debugging.
- Final audio-work summaries must say what is `pass`, `fail`, `diagnostic_only`, or `not_asserted`; never say "fixed", "natural", or "close" unless the user auditioned that exact artifact and agreed.

### Audio Thread Safety (REAPER-inspired)

- MIDI scheduling and chase use the same absolute sample-clock quantization.
  Do not floor relative double deltas or mix raw-time chase boundaries with
  quantized event boundaries. Export/freeze must exclude live MIDI queues.
- CLAP uses advertised audio/note ports and prepared disjoint audio storage.
  Cached raw pointers require `setNotClear()` after clearing the output buffer.
  Output-capable MIDI plugins replace their input stream, including an empty
  result; honor event/byte limits and preserve cleanup after overflow.
- Keep the item 4 headless protocol/routing checks and existing CLAP automation
  case passing together. See [MIDI/CLAP review](docs/midi-clap-review.md) for
  supported dialects, state limits and unqualified hardware/vendor scope.

- **PlaybackEngine::fillTrackBuffer()** uses `ScopedTryLock` (not `ScopedLock`). Publication-lock and streaming misses use bounded continuity concealment; discontinuous seeks reset old history. Concealment is missing source work, not proof of inaudibility or deadline success. Never use blocking locks on the audio thread.
- **Pre-allocated buffers**: `PlaybackEngine` has a `reusableFileBuffer` member that is reused across clips/callbacks. Never heap-allocate (`new`, `AudioBuffer<float>(...)`) on the audio thread.
- **Prepared readers**: `addClip()` and bounded background streaming admission prepare readers outside the audio callback. Streaming PCM leases include preparation, published and retiring readers; deferred source descriptors support later reload. The audio thread uses cached bindings/lookups and scalar demand updates — never creates readers, opens files, reserves memory or wakes read-ahead workers. See `docs/streaming-review.md` for capacity and qualification limits.
- **Source budgets**: eligible decoded PCM is shared by path/size/mtime, with logical clip aliases and a 64 MiB per-source / 256 MiB per-engine budget. Reserve capacity before decoding; source lifetime and eviction must invalidate prepared bindings. Streaming cursors remain independent per clip. Streaming PCM admission has a hard 128 MiB budget and at most 256 readers per engine, including readers being prepared or retired. Deferred sources retain descriptors for later retry; decoder scratch and other engines are outside this budget. Retire readers outside the publication lock. See `StreamingReadAheadBudget.h` and `PlaybackStreamingWorkingSet.inc`.
- **Read-ahead control**: published readers keep timeout zero permanently. `primeStreamingReader` may poll only on a control/worker thread; the pinned JUCE `requestReadAhead` scheduling wake-up takes a lock and must never enter the audio callback. Preserve nonblocking reads, bounded windows, failure status and the separate synchronous offline-reader policy. See [docs/streaming-review.md](docs/streaming-review.md).
- **Cached pan gains**: `TrackProcessor` pre-computes `cos`/`sin` pan gains as `std::atomic<float>` (`cachedPanL`, `cachedPanR`) when `setPan()` or `setVolume()` is called on the message thread. `processBlock()` on the audio thread loads these atomics cheaply — no trig computation per callback.
- **AudioRecorder::writeBlock()** also uses `ScopedTryLock` — same pattern.

### PeakCache System (.ospeaks)

- REAPER-inspired multi-resolution peak cache stored as `.ospeaks` sidecar files alongside audio files
- 4 mipmap levels at strides: 64, 256, 1024, 4096 samples per peak
- File format: `PeakFileHeader` (magic `0x4f53504b` / "OSPK", version, source file size/timestamp for invalidation, sample rate, channels, level count) followed by flat float arrays per level
- Waveform requests use validated PeakCache data. Generation/load and clipped-edge source reads belong on workers, never the audio callback. Retained mipmap payloads have a 256 MiB LRU budget; an active reader can retain an immutable evicted view. This is not a total heap limit, and a miss can reload an existing sidecar.
- Peak generation is triggered automatically in the background when recording stops (`peakCache.generateAsync()` for each completed clip)
- `PeakCache::buildPeaks()` scans source audio once into the finest mip level, then derives the coarser levels from it. Source-generation/identity checks protect publication and invalidation.
- Background generation uses a `juce::ThreadPool` with 1 thread; completion callbacks fire on the message thread via `juce::MessageManager::callAsync`

### Bridge Pattern
- `NativeBridge.ts` wraps `window.__JUCE__.backend.*` calls
- All methods have mock fallbacks for frontend-only development
- Real-time metering via event system (`addEventListener`/`removeEventListener`)
- Async: all bridge calls return Promises

### Theme
- Tailwind CSS v4 with custom `daw-*` color tokens defined in `index.css`
- Dark theme: `daw-dark` (#121212), `daw-panel` (#1a1a1a), `daw-accent` (#0078d4)
- Semantic colors: `daw-record` (red), `daw-mute` (green), `daw-solo` (yellow), `daw-fx` (lime)
- UI components in `components/ui/` use variant pattern (default, primary, success, danger, etc.)

### Frontend Styling and Visual QA

- Do not generate stylesheet strings at runtime, mount JSX `<style>` blocks, or use `!important`.
- Use Tailwind for ordinary layout, spacing, sizing, typography, responsive, and state styling. Use component-owned CSS (or CSS Modules where practical) for hardware artwork, pseudo-elements, gradients, keyframes, and scene geometry; every component imports the stylesheet it owns.
- Prefer Flexbox for one-dimensional layout and Grid only for genuinely two-dimensional relationships. Keep static layout out of JSX `style`; pass runtime geometry through typed CSS custom properties.
- Resizable hosts should prefer container queries and fluid `clamp()` sizing. Keep one owner for each styling rule, remove superseded selectors in the same change, and do not build compensating override piles.
- Bitmap-backed controls are authored in intrinsic source pixels. Safe zones are measured against the visible alpha bounds, not transparent canvas padding; both visual and hit envelopes must remain inside named zones. Stationary art, labels, wells, and recesses belong in the asset, with only moving or interactive DOM layered above it.
- Validate responsive geometry, focus visibility, accessible names, hit targets, truncation, wrapping, overlap, clipping, and overflow in a real browser. Tests should assert behavior and geometry rather than exact CSS source text.
- Do not bump a persistence schema or DSP version until migration and round-trip coverage exists for old project, preset, Compare, and portable state.

### Embedded Browser, Window, and Dependency Reliability

- A startup self-test proves prerequisites, not visible UI readiness. Every main or detached WebView role must reach the frontend `boot-ready` signal; Debug success is not evidence that the Windows Release WebView path works.
- Preserve the shared embedded-browser option factory, startup watchdog, per-user writable WebView2 user-data directory, and delayed/retired teardown contract for closing browser-backed windows.
- Treat JUCE upgrades as isolated dependency changes. The exact pin and realtime patches must fail closed, and compile success is insufficient: qualify audio devices, plugin hosting/editors, packaging, and main/detached window lifecycle on supported platforms.
- Signed artifacts can still trigger reputation warnings, and removing quarantine is a diagnostic action rather than proof of a trustworthy first-launch flow.

## When You're Stuck

**If you encounter the same error in a loop (3+ attempts) or need admin/system-level access you don't have (installing software, modifying system PATH, registry, etc.), STOP and immediately ask the user for help.** Do not keep retrying the same failing approach. Clearly explain:
1. What you're trying to do
2. What's failing and why
3. What the user needs to do (step by step)

## Coding Preferences

- Prefer targeted, minimal fixes over large refactors
- During Vite development, frontend edits update through HMR without recompiling C++; follow the Debug build/copy requirement above before a manual-testing handoff.
- C++ changes require `cmake --build build --config Debug` (or Release)
- C++ builds should compile with **zero warnings** (`/W4` is enabled) — use `juce::ignoreUnused()` for required-but-unused params, avoid C macro name collisions, use `const auto&` for rvalue refs
- Run `npm run build` in `frontend` for the dependency-notice check, TypeScript and Vite build. Do not waive diagnostics based on a historical list of known errors.
- Use `npx tsc --noEmit` in `frontend` for a focused TypeScript check during iteration.

## Known Pitfalls & Past Issues

### useShallow Is Required for ALL useDAWStore Consumers

**Every** component that calls `useDAWStore()` must use a `useShallow` selector. The RAF-based `setCurrentTime` loop fires at 60fps during playback, so any bare `useDAWStore()` (no selector) causes 60fps re-renders. With N tracks this multiplies. Always use `useShallow((s) => ({ ... }))` and only pick the fields you need.

For repeated controls, return stable projections before `useShallow`: its object
comparison can itself allocate entries/maps on unrelated updates. Fixed-key
selectors may use `createStateKeySelector`; prop-dependent meter/MIDI selectors
are owned per mounted control. Meter projections keep their owner across
visibility/track changes, including equal idle values; MIDI routing selectors
follow track identity. Keep `useShallow` around these selectors, preserve live updates and
document retirement, and measure allocations in the packaged app.

### Meter State Must Be Isolated from Tracks Array

`meterLevels` and `peakLevels` are separate top-level maps in the store, NOT inside `tracks[]`. Never return a new `tracks` reference when only meters changed — otherwise every track-dependent component re-renders at 60fps.

### syncBackend Must Pass Explicit Track IDs

`App.tsx`'s `syncBackend` must call `nativeBridge.addTrack(track.id)` with the Zustand track ID. Without the ID, C++ creates tracks with auto-generated UUIDs that don't match Zustand's — causing `setTrackRecordArm` etc. to silently fail.

### Dual Clamping on Zoom

Zoom (`pixelsPerSecond`) is clamped in **two places**: `Timeline.tsx` constants AND `setZoom` in `useDAWStore.ts`. They must agree.

### Konva Event Bubbling & Click Handlers

In Konva, `onMouseDown` fires before `onClick`. Handle all selection logic in `onMouseDown` with modifier keys, not in `onClick`. To detect "background click" for deselection, check `e.target.name() === "timeline-bg"` — don't use `!targetName` as unnamed clip shapes also match.

### Waveform samplesPerPixel Must Use File's Sample Rate

`samplesPerPixel` must use the **file's** sample rate (`clip.sampleRate`), not a hardcoded 44100. Current timeline requests use source-aligned tiles with explicit `startSample` and trim bounds; they do not fetch every peak from sample zero. Include `clip.offset` and the source window when planning tiles and drawing their local indices. Preserve bounds at trim edges so samples outside the clip cannot leak into boundary peaks.

### PlaybackEngine Sample Rate Mismatch

`fillTrackBuffer()` uses the file's own sample rate for source positions and cubic interpolation for fractional/rate-converted playback. Integer same-rate cursors use direct samples. Preserve the source-rate and bounded-window contract when editing playback; assuming the device rate changes pitch/speed.

### Plugin Channel Safety & Render State

Some VST3 plugins (e.g., Amplitube) expect specific channel counts — `TrackProcessor` and the render path prepare sufficient channel capacity before processing. Re-prepare all FX plugins with the actual offline block capacity and reset them, then restore the live configuration and state. Do not assume the historical 512-frame block size or infer vendor audio parity from successful preparation.

### Render and Export Documentation

- The current renderer supports selected output sample rates, selected-track/stem
  sources and dither; the old notes saying these are ignored are obsolete.
- Verify source selection and queue behavior in `frontend/src/store/actions/rendering.ts`
  and `frontend/src/utils/renderJobPlanning.ts`, and native rendering in
  `Source/AudioEngine.h/cpp`. Do not infer behavior solely from visible controls.
- Keep [the user manual](docs/USER_MANUAL.md#12-rendering-and-exporting) and
  [the implemented-feature inventory](docs/implemented_features.md) aligned.
  Metadata embedding is opt-in: WAV/MP3 support seven fields, Ogg omits ISRC,
  and FLAC/AIFF/RAW omit tags explicitly. Old saved text stays disabled until
  opted in; queued jobs capture metadata independently. See the current
  [export review](docs/export-delivery-review.md) for queue and plugin-tail limits.

### C++ Naming Conflicts with C Standard Library Macros

Never use `stderr`, `stdout`, `stdin`, or `errno` as C++ variable names — they are macros. Use names like `errOutput` instead.
