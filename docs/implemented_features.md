# Implemented DAW Features

This audit treats the codebase as the source of truth: `CMakeLists.txt`, `Source/*`, `frontend/src/App.tsx`, `frontend/src/store/useDAWStore.ts`, store action modules, `frontend/src/store/actionRegistry.ts`, and mounted React panels/modals.

Features are sorted by impact first, then complexity.

This inventory describes the current checkout, including working-tree changes.
It is not a shipped-release checklist; see the [release notes](releases/)
for a particular installer and the qualification caveats below.

Named-version history keeps the current Save As destination and the tab's
unimported picture dialogue. New loop recordings retain the timing of partial
passes through comp editing and bounce. Language-specific delivery checks
translation revisions and verifies approved sources with stored fingerprints.
The delivery manifest lists roles, timings and omission counts without local
source paths or skipped dialogue. DeFormer, YuE2 and Qwen4 repairs switch
to a separate installation after verification.

The November 18 checkout supports linked video/audio import, source-frame
thumbnails, moved-media repair, timeline editing, cue-driven recording,
reviewed local speech and translation, and edited H.264 or original-picture MP4
delivery. The supported Windows workflows include independently decoded output
from the supplied 1080p60 video and a 30-minute edited SDR fixture. Boundaries
for UHD, HDR10, language quality and physical sync are listed in the
[dubbing plan](video-dubbing-plan.md) and [verification record](testing.md#november-18-video-and-dubbing-verification).
The November 19 checkout adds tone-mapped SDR monitoring and lossless edited
10-bit PQ Matroska for qualifying static HDR10. [Scope and checks](testing.md#static-hdr10-color-managed-editing-november-19-2026)

The [November 13 review](low-latency-review.md) adds request-specific production/
AAF result recovery, stricter score validation and publication guards, and
native-confirmed launcher capture insertion with rollback. Bounded playback
scratch and prepared pitch audition remove identified callback allocation/
configuration sites. Multicore stress deadlines and physical NAM recording
capacity remain open; this is not a claim of universal low-latency readiness.

The [large-session review](large-session-performance.md) adds indexed viewport
queries, cached command/transport bounds, isolated visible meters, stable
automation display maps and project-scoped waveform cache publication. The
[packaged follow-up](large-session-performance.md#packaged-waveform-scrolling--november-14-2026)
reduces repeated control/command work, layout reads and trimmed waveform payloads,
and retains completed source tiles across viewport changes. Windows Release
WebView2 diagnostics use real native peaks with the audio device disabled;
sustained playback/recording, unique-source/MIDI capacity and a universal 60 fps
claim remain unqualified.

The [waveform geometry/hit-query follow-up](large-session-performance.md#waveform-geometry-hit-queries-and-browser-allocations--november-15-2026)
retains double-precision waveform heights with implicit horizontal coordinates,
queries the committed clip hit view only when a pointer needs it, and reuses
split-command availability across unrelated UI updates. Single-paint timeline
shapes skip redundant Konva buffer checks; combined fill/stroke/shadow behavior
is preserved. These are development changes, with measured limits below.

The [selector/launcher/Konva follow-up](large-session-performance.md#selectors-launcher-synchronization-and-konva--november-15-2026)
skips unchanged native launcher publications, retains equal slots and mounted
control selections, and removes temporary boundary/empty-selection work from
command availability. Audio backgrounds and MIDI border/end-cap artwork are
batched without changing hit surfaces, labels or edit handles. Live launcher
changes retain their existing polling rate; this is not native timing qualification.

The [vertical rendering follow-up](large-session-performance.md#packaged-vertical-rendering--november-14-2026)
isolates the track-control stack, preserves cross-pane drag previews, shares
meter visibility observations and pauses settled silent-meter drawing. Packaged
focus, menu, sorting/Undo, meter reveal and audio/MIDI display checks pass;
frame tails and sustained/hardware qualification remain open.

The [unique-media/MIDI follow-up](large-session-performance.md#packaged-unique-media-and-midi-sessions--november-14-2026)
indexes waveform fallback tiles by source, combines peak-ready display updates,
reuses MIDI loop analysis and batches preview-note painting per clip. Packaged
fixtures cover hundreds of independently decoded waveform sources and over one
million MIDI events. This is bounded UI verification, not native playback graph
capacity or long-duration memory acceptance.

The [mixed-session retention follow-up](large-session-performance.md#sustained-mixed-session-cache-retention--november-14-2026)
bounds historical MIDI previews by event count and entries, keeps oversized
visible previews owned by their mounted view, retires obsolete recording
indices, and applies waveform recency with a more conservative memory estimate.
Three packaged sweeps exercise repeated cache turnover. The subsequent two-hour
review below covers this UI fixture; full native graph memory and physical audio
capacity remain separate acceptance work.

The [document-lifecycle follow-up](large-session-performance.md#multi-hour-mixed-session-lifecycle--november-14-2026)
removes an old-project reference retained by queued timeline refreshes. Packaged
weak-reference checks verify that closed source arrays become collectible;
the real-elapsed two-hour memory/cache run passes six document retirements and
15 assertions. Active retained JS memory stays near 150 MB in this fixture;
these dated results precede the compact-buffer increment. The
[temporary-allocation follow-up](large-session-performance.md#temporary-allocations-in-mixed-sessions--november-15-2026)
keeps waveform peaks packed through drawing, shares tile windows, reduces MIDI
pairing scratch and reuses unchanged layout selections. Fixed-work packaged
samples show about 13% / 25% less allocation traffic on first / second passes.
Clearable cache/index ownership and weak single-entry command memos also
release closed-project data retained by older handlers and action lists.
The [MIDI projection/store-selection follow-up](large-session-performance.md#midi-projection-and-store-selections--november-15-2026)
uses compact pair indices and minimal drawing events, reuses matching scratch,
and bounds overlapping-note queues. Meter/name/MIDI-route and timeline selections
avoid repeat comparisons on unrelated ticks, including idle reveal. Its fixed
packaged comparison samples about 37% / 44% fewer allocated bytes than the
preceding build; full event/preview compatibility and retirement checks pass.
Remaining waveform geometry, browser allocations and full native/hardware
qualification stay open; JS heap figures exclude buffer backing storage.

The [streaming review](streaming-review.md) adds decoded-source sharing and
capacity reservations, nonblocking published-reader priming, control-side
read-ahead wake-up, deferred reader retirement, background read retries and a
256 MiB resident waveform-payload budget. Independent long-file cursors retain a
soft cache target; physical storage, playing-seek gaps and aggregate memory
capacity remain qualification work.

The [MIDI/CLAP review](midi-clap-review.md) adds sample-clock scheduling/chase,
declared port routing, bounded
event validation/SysEx, nonduplicating MIDI output, reset/offline-mode delivery,
safer state streams and MIDI cleanup through mute/solo transitions. Rendering
excludes live keys/CC input, rejects preparation/processing faults and restores
live settings. One MIDI 1/MPE
port is supported per direction; native note-ID expression, MIDI 2 and physical
device/vendor compatibility remain outside the qualified subset.

Inventory status rule: a feature belongs in the main tables only when a
user-facing workflow is mounted and has the necessary state, bridge, or backend
path. A real but incomplete, hardware-dependent, or code-path-only surface
belongs under [Implemented But Partial / Caveated](#implemented-but-partial--caveated)
and must not be advertised as a complete workflow.

The [automation review](automation-review.md) aligns core scalar/block/SDK curve
boundaries and commits a prepared AutoJoin at native Stop even when frontend
frames missed the join. Existing Preview/Capture/Punch, protected range Commit
and pass Undo are retained. Synthetic queue and volume/Trim export parity pass;
the historical native Preview timeout, vendor audio, sustained loops and hardware
remain unqualified. Fallback FX automation remains block-rate.

The [export delivery review](export-delivery-review.md) adds document-owned
manual/queue batches, copied queue settings, unique output paths across a run,
saved-file reporting after partial failure, CLAP tail reporting and deferred
runtime latency/tail refresh. Existing selected audio-item and staged-file
cleanup paths are retained and tested. Metadata embedding, named export presets,
bounded durable queue snapshots now have a November 16 development extension;
vendor cold/repeated-export parity remains open.

The [recovery/lifecycle review](recovery-lifecycle-review.md) connects recovered-FX
history to native completion, preserves retryable recovery UI, rejects malformed
project/recovery JSON, uses atomic work/update metadata publication and blocks
update consent during recovery or pending edits. Delayed startup progress cannot
downgrade a terminal state. Local deterministic checks pass; installed upgrades,
native WebView lifecycle, other platforms and vendor/hardware qualification
remain open. This completes the scoped review pass, not release qualification.

Ratings:

- `H`: High
- `M`: Medium
- `L`: Low

## Core Engine / Transport

| Feature | Impact | Complexity |
|---|---:|---:|
| JUCE audio engine with React/WebView2 frontend bridge | H | H |
| Real-time playback engine with sample-rate-aware clip mixing | H | H |
| Cancellable band-limited project-rate source copies, source Undo/Redo and optional import-copy policy; originals preserved (development) | H | H |
| Audio device setup: driver, I/O, sample rate, buffer, channels | H | H |
| Cached hot-plug/status refresh, retained pending settings, driver latency readback, input-only capture and interrupted-take finalization; simulated coverage, hardware qualification open ([development review](audio-device-review.md)) | H | H |
| Multitrack audio recording with armed tracks, monitoring, punch range | H | H |
| Record modes, record-safe state, input-channel selection, and set-loop-to-time-selection workflow | H | M |
| Transport: play, stop, pause, record, seek, loop, current time | H | M |
| Tempo, time signature, tap tempo, tempo markers | H | M |
| Metronome with accenting, volume, custom/reset click sounds, and render inclusion | M | M |
| Click-only metronome practice with live monitoring, parked playhead, and transport handover | M | M |
| Background waveform peak cache and recording waveform previews | H | H |
| MIDI recording preview and completed MIDI clip handoff | H | M |
| Meter events isolated from the track array to avoid playback-time UI churn | M | M |

## Arrangement / Editing

| Feature | Impact | Complexity |
|---|---:|---:|
| Konva-based timeline with ruler, grid, zoom, scroll, snap | H | H |
| Audio and MIDI clip creation, import, drag/drop, move, trim, resize | H | H |
| Divider insertion preserves mixed source-row order with compatible new tracks and one Undo (development) | M | H |
| Multi-clip and multi-track selection | H | M |
| Split, cut, copy, paste, duplicate, delete, nudge, fine nudge | H | M |
| Time selection editing: cut, copy, delete, insert silence | H | H |
| Razor edit areas and razor content deletion | H | H |
| Slip editing, free item positioning, ripple modes | H | H |
| Clip fades, clip volume, gain envelopes, mute, lock, color | H | M |
| Clip reverse, normalize, time stretch, pitch shift | H | H |
| Audio warp editor: bounded transient analysis, source/target markers, musical tempo-map quantise with strength/swing, project timing grooves and cancellable native rendering with retained source/undo/restore (development) | H | M |
| Groove Exchange: versioned timing/velocity files, UTF-8/size validation, visual pattern/MIDI preview, one-pass MIDI capture/application with native-confirmed Undo/Redo and shared audio-anchor timing; legacy timing-only project recall (development; hardware/listening acceptance open) | H | M |
| Auto-crossfade and crossfade editor | H | M |
| General selected-audio crossfades: contained/nested/same-edge handoffs, editable curves/lengths, preserved manual gain and one Undo (development) | H | M |
| Bounded multi-section audio/MIDI tempo analysis with pulse-family candidates, range/tap/count controls and explicit undoable base-tempo apply (development) | H | H |
| Isolated dry clip + click audition, adjustable phase/grouping and bounded MIDI guide tones; cancellation preserves project transport/source files (development) | M | H |
| Takes: add, select active, explode to tracks, and implode clips | M | M |
| Take-lane editor and inline waveform lanes, swipe/numeric ranges, 16 named comp playlists, bounded source audition, linear handoffs, native-confirmed dry single-file bounce, Undo/Redo, flatten/restore and retained project source banks (development; listening/hardware acceptance open) | H | M |
| Dynamic/transient split workflow | M | H |
| Track spacers and empty audio/MIDI items | M | M |
| Audio/MIDI clip launcher: immutable MIDI beat snapshots, loop/one-shot instrument routing, scoped key/pedal cleanup, native-confirmed additive MIDI capture, stable track routing, native queued/playing/error feedback, quantized scenes, modes/follow actions, undoable slot editing and one-step arrangement capture (development) | H | H |
| Markers, named markers, regions, region manager | H | M |
| Tempo marker support | H | M |
| Quantize selected clips | M | M |

## Mixing / Routing / Metering

| Feature | Impact | Complexity |
|---|---:|---:|
| Mixer panel, channel strips, master strip, detached mixer | H | H |
| Numeric track/master dB entry with draft cancellation and one-step Undo (development) | M | M |
| Persisted docked mixer resizing with pointer/keyboard controls and workspace bounds (development) | M | M |
| Track volume, pan, mute, solo, arm, monitor controls | H | M |
| Master volume, pan, mute, mono, master automation | H | M |
| Peak/RMS metering, master meter, clipping reset | H | H |
| Track sends, send pan/level/phase, pre/post routing | H | H |
| Routing matrix and track routing modal | H | H |
| Bus tracks, folder tracks, create bus from selected tracks | H | M |
| Track groups / linked group params | M | H |
| Sidechain routing into plugins | H | H |
| Phase invert, stereo width, pan law, DC offset handling | M | M |
| Output channel selection, track channel count, playback offset | M | M |
| LUFS measurement, phase correlation, spectrum data | M | H |
| Channel strip EQ modal | M | M |
| Mixer snapshots with save, recall, delete, backend sync, and undoable recall | M | H |
| Track/master automation lanes with read, write, touch, latch, range replacement, and envelope management | H | H |
| Move-envelopes-with-items option | M | M |

## Plugins / FX / Scripting

See [built-in plugin contracts and limits](free-plugins.md); implemented features do not establish commercial-reference fidelity.

| Feature | Impact | Complexity |
|---|---:|---:|
| VST3, CLAP and LV2 plugin scanning and loading. Development builds recognize macOS CLAP bundles and retain unavailable AU effects for project recovery. | H | H |
| Native plugin editor window management | H | H |
| Input FX, track FX, master FX, monitoring FX chains | H | H |
| Add, remove, bypass, reorder FX chains | H | M |
| Plugin parameters, presets, state save/load, A/B compare | H | H |
| Plugin MIDI learn and parameter mapping | H | H |
| Track, input, and master FX-chain presets | M | M |
| Stock FX Rack with nested serial/parallel containers, branch latency alignment, MIDI note/velocity/channel layers, eight host-automatable macros, undoable draft apply and portable presets (development) | H | H |
| Built-in FX preset save, load, and delete | M | M |
| Processing precision override / hybrid precision support | M | H |
| Plugin capability matrix, guardrails, release benchmark hooks | M | H |
| Built-in EQ, compressor, gate, limiter, delay, reverb, chorus, saturator | H | H |
| Fifteen dedicated non-NAM effect/instrument editors with profiled gestures, full-state presets/Compare and separate host bypass | H | H |
| Prepared dynamic/spectral EQ, 32-slot configuration-changing MIDI recall, portable convolution and continuous alignment | H | H |
| Independent drum output pairs and four-output convolution through complete atomic send restoration | H | H |
| Built-in real-time pitch corrector FX | H | H |
| Built-in FX editors and oversampling controls | M | H |
| NAM Rack A1/A2 pedal, amp, and full-rig capture hosting | H | H |
| NAM Rack Guitar/Bass voicing, native pedalboard, cabinet IR/Cabinet Space, Graphic EQ, modulation, delay, reverb/shimmer, tuner, calibration, presets, A/B, and project recall | H | H |
| NAM Rack multi-capture pack selection with per-capture topology, transactional audition/rollback, Use, replace, bypass, unload, and missing-asset recovery | H | H |
| JSFX / JSFX-style script effects with sliders and reload | H | H |
| JSFX `@gfx` native editor support | M | H |
| Lua script execution, script listing/editor, console output, and app-facing API reference | M | H |

## MIDI / Instruments

| Feature | Impact | Complexity |
|---|---:|---:|
| MIDI device enumeration, input open/close, output routing | H | H |
| MIDI track type, instrument track type, MIDI channel routing | H | M |
| MIDI clips with note storage and playback scheduling | H | H |
| MIDI recording into clips with live preview | H | H |
| Piano roll editor | H | H |
| Docked/detached piano-roll sessions with note, velocity, CC, pitch-bend, and range editing | H | H |
| Virtual piano keyboard | M | M |
| Piano-roll step input state/actions | M | M |
| MIDI panic and input-readiness checks | M | M |
| Quantize using last settings, reset quantize, and freeze quantize | M | M |
| MIDI transforms: transpose/octave, velocity scale, reverse, invert, and scale snap | M | M |
| Project chord track with key/scale, diatonic progressions, qualities/inversions, ruler lane, tempo-map-aware MIDI insertion and guarded updates (development) | H | H |
| Project articulation maps and track assignments; explicit keyswitch/CC/program baking with undo and MIDI export (development) | H | M |
| Per-note curve editor baking channel pitch/pressure/CC74, optional RPN range, conflict checks and neutral release resets (development) | H | H |
| MIDI import/export and project MIDI export | H | M |
| Join same-track MIDI clips with finite loop/source-window materialization and one Undo (development) | M | H |
| MIDI export retains channel/controller events and current project tempo/time-signature changes, rebased for clip exports (development) | H | H |
| Piano Roll note hover shows pitch name/number and velocity without pointer-driven React updates (development) | M | L |
| Load/open virtual instrument on instrument tracks | H | H |
| Built-in basic synth, piano, clean-guitar, drum, and fallback sampler paths | M | H |
| Starter Library with 30 factory sounds including [18 modeled Studio voices](platform/studio-instruments.md), three original editable MIDI sessions, sound sketches, saved learning steps and recovery/document Undo (development) | H | H |
| Local user-audio catalog with chosen roots, bounded worker scans, search/tags/favourites, missing/changed paths, rescan/cancel, atomic restart persistence; starter insertion on new tracks with optional tempo-map-aware MIDI and native-confirmed Undo/Redo (development) | H | H |
| Audio-to-MIDI creates an adjacent MIDI track with undo support | H | H |

## Pitch / Audio Analysis

| Feature | Impact | Complexity |
|---|---:|---:|
| Monophonic pitch analysis with YIN contour and note segmentation | H | H |
| Single-owner docked/detached pitch editor shared by clip and Pitch FX entry, with checkpoint recovery | H | H |
| Graphical pitch editor with blobs, contour, piano grid, zoom/scroll | H | H |
| Pitch tools: pitch, drift, vibrato, transition, draw, split | H | H |
| Scale/key snapping, chromatic snap, correct-pitch macro, scale detection | H | H |
| Offline monophonic pitch correction render/apply path | H | H |
| Pitch preview, scrub preview, HQ note/full-clip render states | H | H |
| Real-time auto-tune style pitch corrector plugin | H | H |
| Per-clip accepted pitch sessions, project recall, portable-media rebasing and explicit render retry (development) | H | M |
| Native-confirmed, undoable restoration of original pitch source/trim (development) | H | M |
| Pitch editor shared project undo/redo and actual original/corrected A/B source switching (development) | M | M |
| Transient detection and silent-region detection | M | M |
| Polyphonic pitch detection and MIDI extraction via Basic Pitch / ONNX (ONNX-enabled builds; current Windows/Linux release pipeline) | H | H |
| Stem-aware / AI-adjacent audio analysis plumbing | M | H |

## Rendering / Export / Interchange

The development build protects known playback media during direct exports.
Queued exports reserve their resolved folders and reject redirects or output
paths within queue storage. See [queue limits](durable-render-queues.md).

| Feature | Impact | Complexity |
|---|---:|---:|
| Offline project render through the same playback/FX engine | H | H |
| Render formats: WAV, AIFF, FLAC, MP3, OGG (OGG uses built-in Vorbis; MP3 and final FFmpeg conversions use the bundled audited binary on Windows and a system dependency on macOS/Linux) | H | H |
| Render options: sample rate, bit depth/quality, mono/stereo, normalize, tail | H | M |
| Dithered render path | M | H |
| Master and per-track stem render paths, plus region/razor range orchestration | H | H |
| Project, custom, time-selection, project-region, and selected-region bounds | H | M |
| Include-metronome and optional secondary-format output | M | M |
| Durable render queue: captured project/FX/known media, checked restart/retry/cancel, no-overwrite publication and shared-master secondary encoding (development; bounded local scope) | M | M |
| Add rendered output back into project | M | M |
| Render filename wildcards | M | M |
| Render in place, consolidate track, freeze/unfreeze | H | H |
| Batch audio converter | M | M |
| DDP export | M | H |
| Session archive/unarchive | M | H |
| Reviewed audio AAF import/export with consolidated media and explicit compatibility report (development; bounded subset) | H | H |

## Project / Media Management

The development build checks file ownership across tabs, preserves existing
numbered versions and blocks writes from an incomplete project reset.

| Feature | Impact | Complexity |
|---|---:|---:|
| Project new/open/save/save as/close, unsaved changes flow | H | H |
| Recent projects and startup recovery/diagnostics | M | M |
| Interrupted-session recovery: unsaved project copies, complete recording samples, and saved AI requests/results | H | H |
| Opt-in rotating recovery snapshots, including untitled projects, without overwriting the saved project | H | H |
| Independent retained project tabs (development): one active native graph, per-document project history/path/dirty/view/recovery, stopped transactional switching and checked session recall; eight documents / 64 MiB serialized snapshots | H | H |
| Project settings, notes, author/revision metadata | M | M |
| Project layout templates with captured instruments/FX, routing-ID remapping, retained recovery, awaited document Undo/Redo and apply rollback (development) | H | H |
| Safe-mode project open / FX bypass recovery path | H | M |
| Session archive/unarchive | M | H |
| Project Manager / Media Pool: mounted track/media/group/FX search, bulk rename/color/delete, folder/group navigation (development) | H | H |
| Collected audio copies and archives: relative paths, retained sources, exact path identities, relocation and comp/warp status; opaque plugin assets excluded (development) | H | H |
| Floating native/built-in plugin editor inventory with stable-window Focus/Close (development) | M | M |
| Media import and drag/drop handling | H | M |
| Missing media resolver and awaited, undoable project-wide relinking with readable-source/window checks and rollback (development) | H | M |
| Media explorer browse/import | M | M |
| Guarded project cleanup: shared retained-source/NAM/IR references, peak protection, no live history, explicit permanent deletion (development) | M | M |
| Project compare | M | M |
| Preferences, autosave/backup/display/editing settings | M | M |

## AI / Assisted Audio

| Feature | Impact | Complexity |
|---|---:|---:|
| AI tools runtime status, install, cancel, reset flow | H | H |
| Optional repair before opening the DAW after Windows/Linux updates, with accelerator validation, retained stem models and CPU-only setup preservation | H | H |
| AI Tools Setup for music, stems, speech, transcription, alignment and translation with readiness checks and progress (development) | H | H |
| Stem separation with selectable stems, CPU-only processing, rolling buffers, optional 30-second sections and qualified Linux gfx1151 FP16 acceleration | H | H |
| Project-linked stem request/results history, owned background jobs, confirmed cancellation/recheck and durable recovery (development) | H | H |
| Captured-interval source/stem audition and native-confirmed selected-set insertion, source-only clip muting and grouping (development) | H | H |
| Stable-ID selected-stem replacement, scoped Undo/Redo and portable uninserted result/source assets (development) | H | H |
| AI track type and AI track header controls | M | H |
| ACE-Step text-to-music and lyrics-plus-style generation | H | H |
| [ACE Music](https://acemusic.ai) V1 Flash setup with a dedicated storage folder, license confirmation, verification and retry, automatic start on generation and idle shutdown of OpenStudio’s own service. Can also connect to an existing local app. [Development setup and qualification](ace-music-flash.md) | H | H |
| Flash Instrumental and Lyrics + Style on AI tracks, ABC score input and transposition, opening preview when available, cancellation and undoable insertion of the finished take ([development workflow](USER_MANUAL.md#182-ai-tracks), Windows service 0.3.0) | H | H |
| Stable Audio 3 Medium text-to-audio generation with gated Hugging Face setup, optional local import and license acknowledgement | H | H |
| MiniMax Music 3 Lyrics + Style and Song Sections with Hugging Face setup or local import | H | H |
| ACE-Step/Stable Audio source-conditioned variation, inpaint-selection, and continue-clip workflows | H | H |
| AI setup totals, remaining bytes, cache reuse, persistent active-job display, and logs | M | H |
| AI generation stage/step/frame progress and cancellation | M | H |
| Optional local project organizer: bounded context and validated proposals, explicit review, ordinary metadata commands in one Undo batch, owned cancellation and local recovery receipts (development; real-model qualification unasserted) | M | H |
| Model/version-specific local readiness, bounded serialized rechecks, stale-reply protection, preserved setup handoff, explicit cached/local-import retry and failure/memory recovery guidance (development; real download/model/hardware acceptance unasserted) | H | H |
| Arrangement-aware cursor/selection/section requests, target-time musical context, bounded replacement alternatives/continuations, captured history/recovery scope and native-confirmed Undo/Redo (development; model adherence and listening unasserted) | H | H |
| Project-linked AI attempts/candidates with saved seeds and reported provenance, A/B output audition, names/notes/favorites, reusable cursor insertion, alternate takes, awaited native Undo/Redo and journal recovery (development) | H | H |
| Automatic generation memory planning across ACE-Step, Stable Audio and MiniMax, with request-growth checks, bounded MiniMax loading and shared worker handoff (development checkout; hardware scope in November qualification report) | H | H |

## Workflow / UI Customization

| Feature | Impact | Complexity |
|---|---:|---:|
| Central action registry powering fixed menu commands, shortcuts and palette with shared availability and originating-editor context (development) | H | H |
| Menu bar, main toolbar, custom toolbar strip/editor | H | M |
| Searchable/printable keyboard-shortcuts modal with 19 built-in DAW profile families | H | H |
| Independent keyboard and mouse/scroll profiles with platform-aware labels and documented gesture targeting | H | H |
| Scoped multi-binding, conflict checks, intentional unassignment, and named custom keyboard-profile import/export | H | H |
| Command palette: description/keyword search, disabled reasons, effective bindings and consistent keyboard row order (development) | H | M |
| Awaited asynchronous history, ordered history jumps and display-only saved metadata; template replacement retires earlier executable history (development) | H | H |
| Screensets/layout state | M | M |
| Theme editor and custom theme state | M | M |
| Persisted mouse modifier preferences and profile-specific wheel/drag behavior, synchronized to detached windows | M | H |
| Custom actions editor: 1–32 guarded arrangement steps, preference recall, stable registry/key/toolbar identity and one compound Undo with failure compensation (development, main window) | H | H |
| High-contrast theme, startup recovery surface, modal guards, and top-level error boundary | M | M |
| Big clock and timecode display settings | M | M |
| Resumable, locally retained first-session recording/import/MIDI checklists with real guarded commands, explicit user progress, reminders and retained profile-aware feature tour (development) | H | M |
| Workspace/arrangement navigator: keyboard focus handoff, active audio/MIDI clip reveal, folder Undo, MIDI editor entry and selection announcements (development) | H | M |
| Keyboard and pointer resizing for track width, docked MIDI height and Mixer; viewport-bounded shared modals/form semantics (development) | H | M |
| Retained text-scale, system/explicit motion and comfortable shell-control preferences; dialog controls retain native Space activation (development) | M | M |
| Help Reference and contextual help; broader assistive-technology/native-window acceptance remains open | M | M |
| App update checks, background download/cancel, save-before-install UI, and reverified staged-download restoration | M | H |
| Crash diagnostics source/module present | M | M |

## Production workflows (development)

| Feature | Impact | Complexity |
|---|---:|---:|
| Timed lyric/speech cues, SRT/LRC import/SRT export, playhead stamping/follow and supported AI lyrics handoff with Undo | H | M |
| Vocal recording rights/provenance, portable source assets and native-confirmed cue insertion | H | H |
| Offline Studio A/B stock speech on Windows, Mac and Linux using an optional eSpeak NG pack and 64-bit Python 3.10+. Preserves legacy Microsoft voice identities, recorded takes, history, explicit adoption and Undo (development) | H | M |
| Experimental Qwen3-TTS CPU cloning on Windows x64, Apple silicon with macOS 14+ and Linux x86-64 in the development checkout. Requires synthesis permission and protects references with the local account. Includes deletion, shared speech history, insertion, Undo and recall. | H | H |
| Optional IndicF5 (Hindi, Bengali) and BanglaBox (Bengali) voice packs for supported Windows, Mac and Linux desktops. Separate CPU environments with 64-bit Python 3.10 or 3.11 and optional NVIDIA CUDA where available. IndicF5 requires model access and reviewed reference words (development). | H | H |
| Media-inclusive named versions, document/track/clip comparison, recovery-first complete Undo/Redo restore and portable copies | H | H |
| Project/base-scoped review comments, .osreview handoff, explicit conflicts and undoable resolution | H | M |
| Local two-member TLS marker/audio-placement board, durable conflict/reconnect/author Undo, membership/media controls and explicit native-confirmed local application (prototype; production co-editing held) | M | H |
| Concert-pitch MusicXML import/export, pitch/timing preview, MIDI insertion and optional tempo/meter adoption | H | H |
| Full-file loudness/true-peak inspection, source identity, reviewed channel-count/layout checks and advisory delivery reports | H | H |

[Supported subsets](production-workflows.md) distinguish these mounted workflows
from production realtime co-editing, engraving, frame-locked video and
object/Atmos delivery, which are not claimed implemented. See the
[desktop platform comparison](platform-feature-availability.md) for supported
configurations and the [speech guide](speech-synthesis.md) for local setup.
The speech changes after `b553971` are unshipped development work.
Installed builds and voice likeness still need separate verification.

## Sync / Control / Video / Pro Tools

| Feature | Impact | Complexity |
|---|---:|---:|
| MIDI clock output/input | M | H |
| MTC output/input and sync status/source management | M | H |
| Control surface manager with MIDI learn/mappings | M | H |
| OSC connection support | M | H |
| MCU-style control surface support | M | H |
| Asynchronous video reference with saved offset, stale-reply protection and portable assets (development; four silent reference frames/second maximum) | M | H |
| Speech controls/timing fit (development): installed-language filtering, stock rate/pitch, measured duration/rate estimate and explicit retained 80–125% timing alternatives with provenance, cancellation, recovery and Undoable adoption; broader speech controls/phrase alignment and listening remain open | M | H |
| Character voice bindings (development): one exact stock voice/control set or protected cloning-reference identity per project character; explicit check/load/generate, Undoable save/replace/clear, accepted-take retention and save/collection recall; missing/changed identities reject without substitution, private reference audio is not bundled | M | H |
| Protected editable reference transcripts (development): reviewed English words for an existing permitted interval, encrypted save/clear, stale-revision and active-generation protection, Qwen reference-text conditioning and metadata-only project/provenance recall | M | H |
| Task-named project editors and linked-video start/end timeline thumbnails (development): responsive cue/script layout, on-demand Help, explicit speech-provider views, cached source/crop previews with trim/Undo and shared, cancellable decoding for nearby endpoints. [Dense-edit measurements](video-workflow-review.md#dense-linked-picture-edits-on-november-18-2026) | M | H |
| Optional original voice design (development): explicit pinned 1.7B setup, short described samples in ten languages, reviewed protected references and reusable character speech; encrypted private descriptions, metadata-only portable provenance, explicit preview/reference deletion and restart/collection checks; sound/attribute acceptance remains open | M | H |
| Reviewed dubbing extensions (development): English, Spanish and German picture drafts and word timing, OPUS and M2M100 translation drafts, conversational suggestions for single takes and overlapping characters, editable gaps with source and suggestion history, separate recordings or assigned stereo microphones, eSpeak NG stock onsets and en-US word-specific IPA/pauses, ten-language VoiceDesign direction and Qwen batch reuse. [Workflow](speech-synthesis.md#align-two-speakers-against-picture) · [Measured coverage](speech-synthesis.md#conversational-timing-results) | M | H |
| Dubbing preparation (development): catalogue stock-voice suggestions, project spoken-spelling dictionary, escaped stock SSML emphasis/line pauses in character bindings, reviewed phrase cues/translation alternatives and local durable sequential batches with stale-snapshot protection, explicit retry and Undoable adoption; broader model capabilities remain open | M | H |
| Explicit cloning output languages (development): ten pinned Qwen Base languages, matching cue/character labels, language-bound history/provenance, character reuse and timing fit; English reference transcripts remain separate and native-speaker acceptance is pending | M | H |
| Optional local English reference transcription (development): explicit pinned Whisper tiny.en setup, offline recognition of the owned 3–15 second interval into an editable draft, encrypted task result, review/save/discard/cancel and stale-reference protection; no automatic save, translation or accuracy claim | M | H |
| Dialogue & Rehearsal (development): speech cue sheet/SRT offset import, character/language labels, notes/status, retained recording/generated takes, explicit acceptance, no-truncation insertion/Undo, project collection and one-pass pre/post-roll rehearsal with picture and cue-driven ADR punch/count-in with automatic finalized take attachment; physical sync remains unqualified | M | H |
| Linked video (development): paired video/audio headers, shared timing, linked timeline move/trim/split and audio-only Delete, retained transport-clock preview, frame stepping, crop, Undo/Redo and project/media recall; H.264 via an available FFmpeg encoder on all desktops, with FFprobe and Media Foundation support bundled on Windows; bounded DAW-mix MP4/Matroska export, stems/SRT and compatible picture copy; physical/broader-platform qualification pending | M | H |
| Surround/channel layout and VBAP panner code paths | M | H |
| Track/master channel-format state | M | M |
| ARA host controller lifecycle and track ARA status plumbing | H | H |

## Implemented But Partial / Caveated

These have real code surfaces, but should not be counted as fully delivered DAW features yet.

| Feature | Status |
|---|---|
| Signed updates and macOS/Linux replacement | Current checkout authenticates manifests/packages and supports guarded replacement of eligible user-owned app bundles/AppImages with retained backups. Requires a new release; real installed upgrades, unsigned Gatekeeper acceptance, AppImage/FUSE, and Store delivery remain unqualified. See [updater guide](updater-security-and-migration.md) |
| Separate-process plugin hosting | Windows in 0.1.09. Development builds also support macOS and Linux. The per-plugin setting applies on next load, adds latency, allows 32 active audio channels and excludes ARA. Restart restores the last confirmed state. See [hosting limits and migration](USER_MANUAL.md#94-plugin-hosting). |
| AI hardware check and adaptive memory placement | Current checkout provides advisory request estimates and supported workers adapt placement/offloading; estimates are not admission guarantees, speed or quality claims, or proof of support on every GPU |
| Local generation optimization choices (development) | Qualified RTX 4080 ACE-Step disk offload and Stable Audio FP8 storage/compilation; isolated compiler setup validates real forwards before activation. Linux gfx1151 ACE-Step offers the qualified MIOpen startup recipe. Exact preview auditions and hardware/runtime limits are recorded in [November qualification](ai-optimization-qualification-2026-11-06.md); Automatic remains the default |
| Polyphonic pitch correction / solo-note resynthesis | Detection and MIDI extraction exist; `PolyResynthesizer::process/soloNote` return empty/failure. The [bounded November 16 research](polyphonic-pitch-research.md) closes with no production promotion; its isolated-template prototype does not supply general chord correction |
| Audio AAF interchange (development) | Reviewed composition/track mapping and relinking, native-confirmed Undo/Redo, consolidated PCM24 embedded export plus WAV media/report, owned cancel/recheck and atomic new-folder publication. Stereo/overlaps split to mono lanes; recipient L/R pan is manual. Effects, automation, routing, MIDI and timecode omitted. Python 3.10+ required; recipient DAW/listening/platform qualification remains open. See [scope](session-interchange.md) |
| RPP import and RPP/EDL export | Preliminary internal bridge helpers only; no supported menu workflow or recipient qualification. The legacy importSession AAF header stub remains separate from the working SessionExchange workflow |
| LTC output | Bridge stub exists, not a real implementation |
| Live capture start/stop | Bridge stubs exist |
| Media Explorer audio preview (development) | Native output audition with play/stop, seek, level, loading/error/EOF feedback and lifecycle cleanup. Mono/stereo files supported by the native decoders at 8–384 kHz; output 1–2 follows master controls and bypasses FX. Tempo/key matching and waveform audition remain open; bounded local indexing is available in the November 16 Starter Library extension; hardware/listening acceptance is separate |
| Drum editor / step sequencer (development) | Shared mounted editor with named/remappable lanes, 4–64 steps, velocity/chance/gate, straight/triplet grids, swing, project pattern library, ordinary MIDI insertion/update, snapshot reopening and undo. Isolated stock-Drums audition renders the same baked variation, bypasses mixer FX and caps its tail at four seconds. Other instruments receive inserted MIDI; arbitrary MIDI-to-grid conversion and live chance rerolls remain follow-ups |
| FX Rack (development) | Ten stock devices with exposed control subsets; track/input/master effect racks and track-chain instrument layers. 32 nodes, 16 devices, five levels, eight branches, eight macros and 64 mappings. Structural apply is stopped and resets voices/tails; macro Set is live. Project state, A/B and `.osrack` preset recall retain the document and values. Third-party/ARA/JSFX nesting, monitor-chain Rack editing, frequency crossovers and arbitrary child editor/preset state remain follow-ups; hardware/listening are unqualified |
| Clip launcher (development) | Audio source-speed playback and MIDI loop/one-shot beat scheduling through ordinary destination automation/instrument/FX, with scoped key/pedal cleanup. Up to 32 lanes/scenes and 256 populated slots; capture retains 4096 intervals with explicit partial-take handling. Saved slot documents migrate legacy indexing; live state/capture is session-only. MIDI capture adds ordinary clips with exact chase/releases and native-confirmed mixed Undo/Redo; tempo edits invalidate MIDI takes. A separate [experimental stretch prototype](realtime-launcher-stretching.md) supports exactly one audio loop at 48 kHz, declared beat/downbeat timing, 0.5–2 input/output rate, worker pre-roll and 30 seconds of printed pre-FX capture/provenance/Undo/recall; production go/no-go awaits audition. ARA/frozen destinations, MIDI follows/toggle, multi-slot/other-rate stretching, gate/legato and probabilistic follows remain outside these slices. Insert capture before offline export; hardware/listening remain unqualified |
| Media pool | Store toggles/actions exist, but no mounted full media-pool UI was found |
| Master FX reorder | Implemented through FX stage history, the native bridge and `AudioEngine::reorderMasterFX`; it is not a missing feature |
| Legacy `executeScript/loadScriptFile` bridge names | Stubbed, but newer `runScript/runScriptCode` paths are implemented |
| Public TONE3000 release | OAuth/catalog/download implementation and deterministic mocks exist; partner approval and a fresh-account release-candidate run remain external gates |
| NAM Rack sonic/noise acceptance | Deterministic DSP/state guards exist; tone, transition perception, and real-interface crackle/noise require audition of the exact release build |
| Selected-item render sources | Selected **audio** clip IDs are passed to the renderer and filter the source snapshot. Direct and via-master routes are implemented; MIDI items are excluded. Third-party plugin sound/recall parity still requires qualification |
| Render metadata (development) | Opt-in saved title/artist/album/genre/year/comment/ISRC, primary/secondary and copied queue settings. WAV/MP3 write all fields; Ogg omits ISRC; FLAC/AIFF/RAW omit tags with explicit UI guidance. Unicode/container/decoded-audio invariants are checked; installed cross-platform acceptance, artwork and BWF fields remain open. See [manual](USER_MANUAL.md#128-metadata) |
| Online render | Not implemented or offered by the current render dialog; legacy saved option state does not enable realtime export |
| Specialist delivery workflows | Region matrix, DDP, batch conversion, immersive delivery, broadcast metadata, and CD-mastering behavior need focused release smoke/hardware validation before strong public claims |
| External sync and control surfaces | MTC, MIDI clock, OSC, and MCU-style paths need release validation with real devices |
| Video reference / delivery inspection (development) | View > Video & Export… opens the independent reference, full-file loudness inspection and delivery reports. The linked-picture workflow supports edited and compatible picture-copy exports with the DAW mix. Physical sync, frame-lock and certified broadcast/immersive delivery remain open. See [scope](production-workflows.md) and [linked video review](video-workflow-review.md). |
| Surround/immersive delivery | Channel-layout and VBAP paths exist; dedicated workflow and hardware validation remain open |
| AI generation availability and quality | Optional runtime, model licenses, local hardware, RAM/VRAM, and user audition determine availability and results; large generation models are not bundled with the core app |
| Subjective audio quality | Pitch, formant, stem, generation, and NAM tone/artifact claims require audition; automated diagnostics alone are not acceptance evidence |

