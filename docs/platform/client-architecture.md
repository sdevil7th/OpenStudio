# Client engineering and desktop reuse

[Build sequence](README.md) · [Automatic storage](automatic-storage.md) · [Mobile instruments](instruments.md)

This inventory describes the active desktop checkout, including local work outside the branch point. Recount dependencies after the parent branch incorporates that work.

**The current Vite preview simulates critical DAW operations.** In the active parent working tree, the review found 486 distinct literal native function registrations in [MainComponent.cpp](../../Source/MainComponent.cpp), and 199 non-test TypeScript/TSX files referencing `nativeBridge` or `__JUCE__`, including 29 of 40 store action modules. [NativeBridge.ts](../../frontend/src/services/NativeBridge.ts) contains simulated browser save and render paths. These counts measure coupling. A credible reuse percentage needs a working prototype.

| Reuse level | Where to begin | Required change |
|---|---|---|
| High · document and editing math | [Project validation](../../frontend/src/utils/projectValidation.ts), [snap](../../frontend/src/utils/snapToGrid.ts), [MIDI](../../frontend/src/utils/midiNotes.ts), [drums](../../frontend/src/utils/drumPatterns.ts), [chords](../../frontend/src/utils/compositionHarmony.ts), [pitch session](../../frontend/src/utils/pitchEditSession.ts) | Separate pure logic from imported singletons. Keep exact musical and sample boundaries and share golden fixtures. |
| High · drawing algorithms | [Clip index](../../frontend/src/utils/timelineClipIndex.ts), [hit testing](../../frontend/src/utils/timelineClipHitTest.ts), [waveform tiles](../../frontend/src/utils/waveformTiles.ts), [geometry](../../frontend/src/utils/waveformGeometry.ts), [packed peaks](../../frontend/src/utils/packedWaveformPeaks.ts) | Keep source-rate-aware, bounded caches and explicit trims. Replace the peak provider. Budget fewer tiles on low-memory phones. |
| High · design and music assets | [Theme](../../frontend/src/index.css), [controls](../../frontend/src/components/ui), [icons](../../frontend/src/components/icons.tsx), [starter data](../../frontend/src/data/starterContent.ts) | Reuse the OpenStudio look. Add touch geometry, accessible alternatives and portable stock preset serialization. |
| Adapt · workspace | [App](../../frontend/src/App.tsx), [timeline](../../frontend/src/components/Timeline.tsx), [piano roll](../../frontend/src/components/PianoRoll.tsx), [mixer](../../frontend/src/components/MixerPanel.tsx), [transport](../../frontend/src/components/TransportBar.tsx), [pitch canvas](../../frontend/src/components/PitchEditorCanvas.ts) | Separate rendering, input and workspace layout. Remove requirements for hover, right click, native dialogs or detached windows. |
| Adapt · actions and state | [Store](../../frontend/src/store/useDAWStore.ts), [actions](../../frontend/src/store/actions), [registry](../../frontend/src/store/actionRegistry.ts), [history](../../frontend/src/store/commands/CommandManager.ts) | Inject platform services. Preserve one command per committed edit and begin/commit for continuous gestures. Serialize operations separately from local closures. |
| Adapt · projects and jobs | [Serializer](../../frontend/src/store/actions/project.ts), [media discovery](../../frontend/src/utils/projectMedia.ts), [AI workflow data](../../frontend/src/data/aiWorkflows.ts), [job owner](../../frontend/src/services/aiGenerationJobs.ts), [collaboration](../../frontend/src/services/collaboration.ts) | Use stable asset IDs, request ownership and versioned host commands. Preserve reviewed conflict handling and rollback. |
| Extract selectively · C++ | [EQ routing](../../Source/BuiltInEQRouting.h), [voice allocation](../../Source/BuiltInVoiceAllocation.h), [reverb damping](../../Source/BuiltInReverbDamping.h), [MIDI lifetimes](../../Source/PreparedMIDINoteLifetimes.h) | Start with dependency-light helpers. Extract one complete signal path at a time, with matching native and WASM tests. |
| Rework · engine internals | [Playback](../../Source/PlaybackEngine.cpp), [recording](../../Source/AudioRecorder.cpp), [writer](../../Source/RecordingDiskWriter.cpp), [peaks](../../Source/PeakCache.cpp), [pitch](../../Source/PitchAnalyzer.cpp), [stock FX](../../Source/BuiltInEffects.cpp) | Reuse algorithms, invariants and fixtures. Replace JUCE-specific reader, processor, device, threading and file ownership at host boundaries. |
| Leave desktop-specific | [AudioEngine dependencies](../../Source/AudioEngine.h), [plug-in manager](../../Source/PluginManager.cpp), [script engine](../../Source/ScriptEngine.cpp), [AI installer](../../tools/install_ai_tools.py) | Keep native plug-in scanning/editors, desktop drivers, shell tools, Python setup and updater out of browser and phone builds. |
| New implementation | Browser engine, Android host, optional sync adapters, identity, moderation, community, publishing and delivery kit | The existing [two-client prototype](../realtime-collaboration.md) is local to one machine. Reuse its conflict handling in portable revisions. Online services store only limited community data. |

Do not port all 486 calls one-for-one. Define typed interfaces for transport, recording, engine graph, media, projects, peaks, MIDI, renders, device capabilities and AI. Initially implement them with the existing bridge. Switch one vertical workflow at a time to real web and mobile adapters. Restrict mocks to tests and explicit previews. A missing capability must give a reason, a safe alternative or an honest error. A simulated save must never mark a real document clean.

## Audio and data architecture

```text
                  React Studio · desktop / browser / installed apps
                        document + actions + local undo
                                     │
                     typed commands and small telemetry
                  ┌──────────────────┼────────────────────┐
          desktop adapter      web + Apple PWA         Android host
          JUCE + plug-ins       worklet + WASM         Android I/O
                  └──────────────────┼────────────────────┘
                     shared C++ scheduling, mix and DSP
                                     │
                  prepared PCM blocks and bounded queues
                                     │
         local files / browser workers / native recording journal
                                     │
                  optional revision sync → personal storage

        separate publishing action → approved public URL → artist page
```

**One authority for each kind of state.** The document owns edits, the local engine owns sample time and monitoring, and versioned manifests describe accepted revisions in personal storage. The UI sends semantic edits and receives compact status, meter peaks and a timestamped playhead. No per-sample calls through React, network round trips on the monitoring path, or file work in an audio callback. Loading, decoding, peaks, render, AI and synchronization use background workers.

### Browser

- Start with current desktop Chromium. Qualify Safari and Firefox independently for recording, playback, MIDI, storage and effects. Mobile browser links should open a usable preview even when full Studio is unavailable.
- Serve Studio over HTTPS on a dedicated origin. Unlock the audio context on user action. Capture with [getUserMedia](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia), request music-appropriate microphone settings, inspect the applied rate and channels, and handle denied permission. [Web MIDI](https://developer.mozilla.org/en-US/docs/Web/API/Navigator/requestMIDIAccess) is optional. Keep typing, pad entry and MIDI file exchange usable everywhere.
- Run a minimal WASM mixer and scheduler in an [AudioWorklet](https://developer.mozilla.org/en-US/docs/Web/API/AudioWorkletProcessor/process). Precompile, preallocate and queue edits for block boundaries. Read the actual frame count. At 48 kHz a 128-frame block gives about **2.67 ms** for the entire graph. End-to-end monitoring adds other sources of latency. [Emscripten](https://emscripten.org/docs/api_reference/wasm_audio_worklets.html) [Chrome audio design patterns](https://developer.chrome.com/blog/audio-worklet-design-pattern)
- Use bounded, single-writer/single-reader ring buffers between decoding, capture and audio processing. For shared memory enable COOP `same-origin` and COEP `require-corp` with compatible asset headers and test `crossOriginIsolated`. Keep embeds on the public origin. Use top-level OAuth redirects and a dedicated callback on the exact registered client origin. If isolation fails, use a separately tested reduced mode with transferable blocks or restrict to playback/review. [Isolation rules](https://developer.mozilla.org/en-US/docs/Web/API/Window/crossOriginIsolated)
- Store media and a recoverable recording journal in the [origin private file system](https://developer.mozilla.org/en-US/docs/Web/API/File_System_API/Origin_private_file_system) from workers. Use IndexedDB for manifests and pending operations, a service worker for versioned app assets, and explicit portable download/backup. Check quota before capture and model installation. Browser data can be evicted or cleared. [Storage limits](https://developer.mozilla.org/en-US/docs/Web/API/Storage_API/Storage_quotas_and_eviction_criteria)
- Stream source windows into prepared buffers. Mix and encode offline in a worker with the same DSP and timing. Never hold all decoded files or a long complete output in memory. Freeze tracks as the graph approaches its budget.

### Mobile audio and device policies

- **iPhone and iPad.** Use the browser engine above in a [Home Screen web app](https://developer.apple.com/videos/play/wwdc2023/10120/). Qualify Safari and installed mode separately. Start with foreground recording. Journal partial takes during capture, monitor suspension, finalize recoverable blocks after an interruption and resume only on user intent. Never reopen an input with loudspeaker monitoring enabled. Check whether saved projects and credentials are visible in the installed context before inviting a user to switch. A future native host could use [AVAudioSession](https://developer.apple.com/documentation/avfaudio/avaudiosession/category-swift.struct/playandrecord) and Core MIDI. The PWA has no dependency on those APIs.
- **Android.** Use [Oboe low-latency guidance](https://developer.android.com/games/sdk/oboe/low-latency-audio) and [native MIDI](https://developer.android.com/ndk/guides/audio/midi). Probe actual burst size, sample rate, hardware input and device changes. Use a stable higher-buffer mode on devices that need it. If background recording is offered, implement [microphone foreground-service rules](https://developer.android.com/develop/background-work/services/fgs/service-types) and visible controls.
- **Android shell.** App-private files, SQLite metadata/journal, native file pickers, share/export, deep links, secure device credentials and OS permission flows. Load only bundled trusted Studio code into the privileged view. Keep public user content separate. Native code owns recording, metering and file completion if the web view is suspended or recreated. Reattach UI to existing state on return.
- **Measure two latencies.** Correct recorded placement using measured input/output offsets per route. Measure what the singer hears separately. Warn about wireless delay and offer wired or direct monitoring when available. Do not advertise a universal track limit or latency.

### One compatible project

The current [serializer](../../frontend/src/store/actions/project.ts) writes `.osproj` JSON with schema `1.2.0` and persistent IDs. Add a **portable manifest around this document** before changing the desktop schema. Preserve the original file. Open the compatible project in place when safe. Preserve an independent copy for a lossy conversion or an unresolved conflict.

1. Collect assets through [projectMedia.ts](../../frontend/src/utils/projectMedia.ts). Use immutable asset IDs, hash, byte count, sample rate, channels, frame count and role. Resolve IDs to a local path or file handle only at the host boundary. Preserve originals, takes, comp source indices, pitch sources, sampler files, click samples, freeze renders and permitted video. Separate sensitive and nonredistributable content.
2. Use source frames for trims, a canonical timeline time base for placement and musical positions for MIDI/tempo. Keep versioned conversions and one absolute sample-clock quantization rule for playback, chase and export. Cache waveform data locally. Never silently discard an unknown extension.
3. Mark a track **editable**, **rendered** or **missing**. For unsupported instruments or FX retain opaque state and a time-aligned print with gain stage, tail, latency and routing metadata. Avoid applying printed effects or gain twice. If a sidechain or shared return cannot be isolated, print the subgroup or offer a reference mix. Lock incompatible edits, allow a new overdub and explain what desktop is needed to regenerate.
4. Edit locally first and sync only approved manifests and changed assets. A one-time storage grant covers routine edits within the chosen scope. Store explicit operations with author, operation ID, base revision and affected object versions. [CommandManager](../../frontend/src/store/commands/CommandManager.ts) keeps executable closures and serializes display metadata. Those closures cannot double as a network log. Persist conflict copies instead of silently overwriting a peer.
5. Validate old sessions, templates, presets, Compare, missing files, unsupported versions and archive round trips before any schema/DSP bump. Opening a project twice or retrying sync must never double the playback voice. Keep rollback and original revisions recoverable.

**Round trip.** A guitar clip starts at bar 9, five seconds into its source, with a desktop-only amplifier. Print the processed part at its actual timeline position including the tail. A phone plays that print once, with no second five-second trim. Its new vocal lands on a new track. Reopening on desktop restores the dry guitar, original trim and amplifier state, bypasses the print when the original chain is available and retains the vocal.

## Keep it recognizably OpenStudio

Preserve track colors, waveforms, typography, icons, meter direction, snap behavior, transport order, clip vocabulary, audition controls, shortcuts where supported and the same Undo semantics. Reuse the design tokens and drawing code. Keep social navigation outside the editing surface. The main app can open **Home, Explore, Create, Library and Profile**. Studio opens directly into the arrangement with an explicit return to the library. Offer an “open last project” preference.

| Situation | Desktop web and wide screens | Phone portrait and landscape |
|---|---|---|
| Arrangement | Project tabs, menus and toolbar above track headers and the timeline. Optional media explorer, resizable lower editor and mixer, bottom transport. | Project name, save/sync, Undo/Redo and add-track on top. Compact left headers, recognizable clips and ruler. Keep bottom transport in reach. Landscape adds inspector space. |
| Selecting audio | Existing selection, handles, context menu and action palette | Tap for split, duplicate, fade, gain and more. Drag a selected clip body to move, large handles to trim. Show a time magnifier and numeric nudge. Long-press starts multi-select. |
| Navigating time | Cursor-anchored zoom, scroll and shortcuts | Pan empty space, pinch around the touch midpoint, drag the ruler to scrub, tap a section name to jump. Resolve scroll versus drag before starting an edit. Cancel restores the old state. |
| Tracking | Arm and monitor in the track header or mixer | Tap the header for input, monitoring, tuner, cue mix and lyrics. After first permission/setup, **Create → Voice → Record**. Keep the last safe input, show headphones/feedback status and save locally on stop. |
| Mixing | Dockable strips, precision entry and routing | Swipe through the same strips with pinned master. Tap a channel for full-height fader, sends, inserts and automation. Long fader travel for precision, tap value for exact entry. |
| MIDI and pitch | Docked or expanded editor | Expand the lower editor into a full-screen piano roll, drum grid or pitch lane. Let users audition while editing. Return without resetting scroll, loop, selection or transport. |
| AI and guitar | Existing panels and preset lists | **Clip → Separate Stems → BS-RoFormer SW → Preview → Insert**. Guitar opens on tuner, input and rig with advanced routing one level deeper. |
| Publish | Review a chosen revision, credits and delivery settings | **Share** offers invite, private review, public link and export for a distributor separately. Preview the exact rendition and recipients before publication. |

**Tablets.** On iPad and Android tablets, use available width and input mode. Keep track headers, timeline, transport and a resizable lower editor visible in wide mode. Offer a mixer side panel and support touch, stylus, keyboard and trackpad. Split view collapses panels into focus sheets without losing selection, playback, unsaved automation or editor zoom. Browser limits still apply on iPad.

On a narrow phone open the focused editor as a sheet. A wide tablet gets desktop panels even when using touch. On resize preserve the current gesture or safely cancel it, and restore focus to the initiating control.

Use the same action registry across keyboard, pointer, menu and touch. Keep destructive actions out of ambiguous gestures. Provide a non-canvas track and clip navigator, visible focus, accessible values and actions, reduced motion, contrast and support for text scaling. Aim for [44-point iOS targets](https://developer.apple.com/videos/play/wwdc2024/10085/) and [48 dp Android targets](https://developer.android.com/guide/topics/ui/accessibility/apps). Check actual WebView scaling, system insets and keyboard occlusion. Smaller control artwork can still have a generous touch area.
