# Bounded feature expansion plan

Planning baseline: development checkout after `e989f7af`, 16 November 2026.
This is a backlog and an execution contract, not an implementation-complete or
release promise. The current initial workflows are described in
[the roadmap](roadmap.md) and [implemented features](implemented_features.md).
The user requested explicit stopping conditions after repeated optimisation work.

## Order and rules

**November 16 execution update:** the user explicitly authorised feature work
after the bounded Distortion pass while manual testing is deferred. That pass
is closed after two approaches; see [results](nam-distortion-optimisation.md).
Completed bounded development slices are export metadata, richer comping, groove
exchange, library expansion, MIDI clip launching, independent project tabs and
durable render queues. The previous selected slice was **realtime launcher stretching**:
the one-slot experimental prototype is implemented, with production go/no-go
pending user audition. The latest research slice, **polyphonic pitch correction**,
is closed with no production promotion after one fixed prototype; see section 6.
The preceding selected section was **speech synthesis and voice cloning**. Its first
stock-voice slice is implemented through the installed Windows engine. The separately
authorised cloning continuation now implements one experimental pinned local Qwen
workflow with explicit permissions and encrypted references; listening and installed
Windows acceptance remain open (section 7). The latest selected slice is the
**November 17 realtime-collaboration prototype**: one local two-client shared
placement board, with production cross-machine/service work held (section 8).
This authorisation allows
development before release checks below; it does not waive recording, vendor-export,
installation or listening acceptance. No adjacent feature or second research approach starts automatically.

The November 18 Windows checks exercised ordinary and cyclic recording on the
Audient, automation Preview/Punch/AutoJoin, and first/repeated export of the
saved AmpliTube guitar part against REAPER. The desktop and Store test packages
also exercised the supplied real movie. The [current roadmap](roadmap.md#testing-and-release-gates)
lists pending listening, physical loopback, installed upgrade and distribution
checks. Network/removable media, extreme storage and 96 kHz/16-sample
deadline qualification remain deferred.

Recommended later order: export metadata; comping/library extensions; MIDI
launching; independent project documents; durable render snapshots; launcher
stretching. Research items below require a feasibility decision before a product
implementation. Do not automatically start the next feature when one is done.

For each selected feature:

1. Record the exact supported workflow, exclusions, old-state migration and
   acceptance examples before editing. Recheck existing implementation first.
2. Deliver one vertical slice from UI through native execution, saved state,
   failure handling and Undo. Follow existing commands rather than parallel history.
3. Run focused correctness checks, frontend build and CMake Debug; qualify relevant
   packaged/native behaviour. Update manual and website guides for changed behaviour.
4. For performance, fix only a measured regression or an agreed bottleneck.
   Use one baseline, one final comparison and at most two candidate approaches per
   investigation. If neither helps, record the result and propose a separate task;
   do not open a chain of adjacent optimisation work. New evidence can justify
   more work, but requires a stated new scope. A correctness failure still needs
   correction or explicit unsupported scope; it cannot be counted as a pass.
5. Stop when the listed acceptance conditions pass. Report remaining limitations
   separately, including user audition. A new adjacent idea becomes a backlog item.

Research has a different endpoint: one bounded prototype and a go/no-go report
listing resource cost, quality evidence, dependencies, licences and required
external services. If a required engine/provider or acceptable result is absent,
stop before presenting a production feature. No DAW-parity or quality guarantee
follows from an offline metric.

## 1. MIDI clip launching

**Existing base:** the audio launcher has stable track destinations, quantised
scenes, modes/follows, runtime status and audio arrangement capture. MIDI clip
data, sample-clock scheduling/chase and cleanup already exist elsewhere.

**First supported slice:** loop/one-shot MIDI clips feeding the destination
track's instrument, with quantised scene changes and arrangement capture.

**November 16 execution:** the user selected this slice after library expansion,
with manual testing deferred and deadline qualification kept pending.

Work:

- Extend slot types and the native launcher document to carry immutable MIDI
  source snapshots, trim/loop geometry and explicit track identity. Migrate audio-only
  projects without changing existing slot behaviour.
- Schedule note/CC/program/pitch events on the same absolute sample clock as
  timeline MIDI. Define same-boundary ordering, chase and retrigger behaviour.
- Track launcher-owned notes independently; stop, replacement, mute, track deletion,
  project change, overflow and device loss must clean up their notes/sustain.
  Avoid switching off unrelated notes owned by the arrangement or live keyboard.
- Route through the ordinary instrument/FX chain and capture launches as ordinary
  MIDI clips with one Undo. Preserve source notes/expressive messages and tempo changes.
- Extend slot editing/status, error states, relinking where relevant, project recall
  and command availability. No ordinary UI polling may schedule note events.

**Done:** native event-boundary fixtures pass across tempo changes/loops, overlap
and cleanup; audio slots retain parity; capture/Undo/Redo and old/new project
round-trips pass; a stock instrument plays the intended notes in the packaged app.
Third-party instrument/hardware audition remains explicit acceptance.
Gate/legato, probabilistic follows and native note-ID expression are later slices.

**Selected November 16 MIDI-launching slice — implementation contract:** keep
existing audio-slot documents compatible. Copy a selected arrangement MIDI clip
into a self-contained slot snapshot: materialise its visible trim/source loops,
resolve the existing deterministic note-expression/chance projection, preserve
ordinary MIDI 1 note/release/channel, CC, bank/program, pitch and pressure messages,
and store beat positions/length using the source-time project tempo map. Bound
snapshots to 8,192 projected events per slot and 65,536 per grid. MIDI slots support
loop and one-shot only, without follows/gate/legato. A lane has one stable audio
or MIDI/instrument destination and cannot mix audio/MIDI slot kinds. Existing
instrument and track FX process the emitted MIDI normally; this slice does not
create an instrument or open hardware MIDI devices automatically.

Use absolute rounded sample times for MIDI boundaries and the native launcher
clock for scene requests, tempo-map changes, loop wraps and replacement cleanup.
Prepare all event storage outside callbacks. Keep MIDI cleanup scoped to the
launcher owner: merge same-channel/key ownership and sustain/sostenuto with the
ordinary arrangement/live stream. MIDI 1 cannot independently address overlapping
same-channel/key voices: retain the shared key until both owners release it.
Channel-wide program/controller effects remain shared; no per-note-ID isolation
is implied. Stop/reset/replacement, mute/solo, seek, overflow and route retirement
must not leave launcher-held notes or pedals. A missed nonblocking launcher lease
retires its MIDI owner instead of carrying stale notes indefinitely.

Capture MIDI performance as additive ordinary MIDI clips in performed ranges,
retaining arrangement/live coexistence and one native-confirmed mixed audio/MIDI
Undo/Redo. Retain the capture's tempo-map snapshot for materialisation; changing
the map/base tempo while a take is running invalidates that take explicitly.
Project tempo maps that already contain changes are supported. Capture is
session-only with the existing 4,096-interval bound; uncommitted takes are not
saved. Polling observes status only. Keep project/media relinking limited to
audio slots, and cover old/new project round-trips and slot/capture Undo.

Acceptance: deterministic native scene/note boundaries, source loops, tempo-map
crossings, end/stop/replacement/chase, overlapping-owner notes/pedals, bounded
overflow and audio-slot parity; frontend migration/trim/expression/capture,
publication failure/retirement and Undo/Redo; real packaged stock-instrument PCM,
project recall and layout checks. Build frontend and CMake Debug. Sound quality,
third-party instruments and physical MIDI/device-loss audition remain unasserted.
Keep 96 kHz/16-sample deadline qualification pending and stop after this slice.

**November 16 implementation:** immutable source-window/loop/chance/modifier
snapshots and canonical MIDI 1 beat events now reach the native scene clock and
existing instrument/FX route. Source preparation, chase and bounded capture
materialisation run outside callbacks; the capture bridge materialises on a
worker. Per-track key/pedal leases protect ordinary notes during launcher cleanup,
including deferred duplicate Note Off drainage, controller resets that preserve
held keys and protection against unmatched releases from the other owner. Live
tempo edits preserve the running phrase's beat position. Destination velocity
automation also applies to launched notes. MIDI capture adds exact-timing ordinary clips;
mixed insertion, compensation, Undo/Redo and project recall are connected. Tempo
edits invalidate takes from MIDI-enabled grids; legacy audio-only capture keeps
its previous live-tempo behavior. A MIDI-enabled track admits at most 2,048
unreleased note leases and 8,192 combined events per block; source and capture
limits report errors rather than silently omitting cleanup.

All 3,900 frontend tests, 55 native launcher checks, ten MIDI/CLAP review cases,
510 native export checks and 17 packaged assertions pass. The packaged review
uses real configured stock-synth processing with opt-in synthetic 48 kHz/1,024
sample callbacks, real capture/insertion and save/reopen. Both generated audio
files pass finite/nonzero signal and intended-MIDI-message checks. PCM/frequency
comparisons are diagnostic only. See [scope](midi-clip-launching.md) and
[verification](testing.md#midi-clip-launching-november-16-2026). This closes this
bounded development slice; independent project documents and other expansion
slices remain planned. Listening, third-party instruments, physical I/O and
installed cross-platform acceptance remain unasserted. **96 kHz/16-sample
deadline qualification remains pending.**

## 2. Independent project tabs

**Starting base:** the old tabs were labels over one document, native graph and
history owner. The November 16 bounded implementation replaces that label-only base.

**First supported slice:** multiple retained documents with exactly one active
audio graph. Switching requires stopped transport and no conflicting active job.

**November 16 selected slice — execution contract:** replace label-only tabs with
at most eight retained documents and a 64 MiB aggregate serialized-snapshot bound.
Each owns project data, path/dirty identity, selection/view, runtime Undo/Redo and
recovery identity. Global audio devices, preferences and the plugin catalogue stay
shared. Inactive documents retain state and media paths, not running native graphs
or plugin editor windows. Native graph reload is a stopped-transport transaction:
capture complete FX state, drain old bridge mutations, silence processing, validate
and restore the target, and roll back before resuming if any required operation
fails. A failed rollback blocks editing/saving and retains recovery copies.

Keep document lifetime separate from activation generation so returning to a tab
can replay its own history while late native replies from a retired activation
are rejected. Busy recording/preparation, render batches, generation/separation,
interchange/production, pitch/warp/bounce/conversion and uninserted launcher capture
block switching. Closing a dirty inactive tab selects it before Save/Don't Save/
Cancel. Quit considers every dirty tab. Provide explicit checked Save Tab Session
and Restore Tab Session, plus checkpointing at successful switches; session recall
restores project state/views and archived history metadata, not executable Undo
closures across an application restart. Existing project files do not change schema.
Do not start durable render queues or simultaneous-project playback in this slice.

Acceptance: alternate two projects with reused track IDs and different media,
tempo/routing/FX; independent edits/Undo/Redo/path/dirty/view; stale reply rejection;
busy/unsaved/cancel paths; missing-plugin/native-publication rollback; checked
session recall after an app restart; packaged main/detached-editor retirement and
stock-instrument processing. Listening, physical I/O and installed macOS/Linux
remain unasserted. Deadline qualification stays pending. Stop after this slice.

Work:

- Introduce a document owner containing project data, dirty/save identity, selection,
  view, command history, recovery scope and outstanding-job generation. Separate
  global device/preferences/plugin catalogue state from document state.
- Replace global-history assumptions with document-scoped command managers. Route
  save/autosave/Undo and every asynchronous completion to its captured document.
- Implement transactional native graph switching: prepare/validate the target,
  publish only on success, restore the old graph after failure, and prevent late
  meter/waveform/plugin/editor replies from entering another document.
- Define plugin/editor retirement and reload; retain required complete plugin state
  and report missing resources. Account for memory and release inactive resources.
- Add new/open/select/close tabs, per-tab unsaved prompts, recovery and session recall.

**Done:** alternate between two projects with different media, routing and plugin
states; edit/Undo/save/close one without affecting the other; reject stale replies;
recover cleanly from failed switches and missing plugins. First release does not
play multiple projects simultaneously or keep unlimited inactive native graphs.

**November 16 implementation:** retained document owners now keep data, path/dirty
identity, project history, selection/view, recovery identity and local clipboards/
Compare state. The later durable queue is application-wide. A stable history facade selects the active document's manager;
activation generations retire old bridge replies and queued saves independently of
retained command lifetimes. Exact restored FX slots can rebind resource history,
without reviving deleted/replaced instances. History-owned aliases are pruned;
rack and bypass replay await native results. Editor writes/requests drain and
all document WebViews retire before the paused native graph is reloaded. Required
media/plugin/publication failure rolls back; failed rollback stays silent and
blocks saving. Native file existence is now actually registered and checked.

Closing/Save/Cancel and Quit cover inactive documents too, with retained-snapshot
save/close if an inactive document's resources cannot load. Checked native session
storage retains snapshots, order and views. Recalled checkpoints are marked dirty;
runtime history callbacks, editor-local history and pending queues/jobs are not
persisted. The first slice stops at eight tabs / 64 MiB serialized snapshots with
one graph. See [guide](independent-project-tabs.md) and
[verification](testing.md#independent-project-tabs-november-16-2026).
All 3,936 frontend tests, 519 native export checks, 55 launcher checks, ten MIDI/CLAP
cases and 35 packaged assertions pass. Both packaged processes exit normally;
controlled PCM comparisons remain diagnostic only. This closes the bounded
development slice. Durable render snapshots and simultaneous playback remain planned. Hardware,
vendor/listening and installed cross-platform acceptance remain unasserted.
**96 kHz/16-sample deadline qualification remains pending.**

## 3. Richer comping, grooves and libraries

Ship these as three separate slices; completion of one must not expand its scope.

**Comping:** expose existing take sources/segments as timeline-inline lanes;
add named comp playlists with stable source ownership; keep source-relative ranges
and handoffs valid after trims/relinking; add a single-file bounce with retained
sources and undoable source replacement. Done when adjacent/overlapping swipe
boundaries, crossfades, flatten/restore, bounce cancellation and project recall
pass. User audition decides handoff quality.

**Selected November 16 slice — implementation contract:** extend the existing
take-comp editor and ordinary playback clips. Add one expandable take stack per
track, aligned to the timeline viewport, with the existing keyboard range editor
as its accessible alternative. Keep the existing 128-source/2,048-region limits.
Add at most 16 named playlists per comp; each stores source-bank indices, regions
and crossfade settings, sharing the retained source bank. Saving, replacing,
renaming, selecting and deleting playlists use ordinary Undo and project recall.
Relinking/collection must preserve all playlists and their source-relative ranges.
External piece trims/moves keep the existing stale-comp protection: do not silently
discard those edits when loading a playlist or bouncing. Trimmed take stacks opened
before comping must preserve their explicit source offsets.

Bounce only the current, unchanged comp to a unique stereo float WAV before
track/input/master FX, using the ordinary offline PlaybackEngine and composed
clip envelopes. Replace its pieces with one clip in one native-confirmed Undo;
retain sources/playlists, the bounced file for Redo and original-stack restoration.
Bound a bounce to 30 minutes, 44.1/48/88.2/96 kHz and 2,048 pieces. Non-unity
playback-rate/pitch transforms or reversed take sources require rendering first.
Cancellation, project replacement, source edits/locks and failed native publication
must leave the comp unchanged and retire owned partial outputs. No durable queue,
track-FX bake, new crossfade DSP or adjacent groove/library work enters this slice.
Run boundary/ownership/Undo/recall/cancel tests and device-free native PCM checks,
then packaged UI review, frontend build and CMake Debug. Subjective handoff quality
and physical recording remain unasserted; deadline qualification remains pending.

**November 16 status — implemented in development:** inline waveform lanes,
16 named region/crossfade playlists, retained-bank recall/relinking and dry float
single-file bounce are connected. Bounce replacement, Undo and Redo await native
playback acceptance; failed publication restores the current comp and retires
unreferenced owned output. A packaged recall comparison exposed duplicate native
publication of named clips: these now replace the same logical item instead of
adding another voice. The native regression and before/after bounce graph renders
cover that correction. See [scope](take-comping.md) and
[verification](testing.md#richer-comping-november-16-2026). Subjective audition,
physical multi-pass recording and installed cross-platform acceptance remain
open. Groove exchange and library expansion were separate subsequent slices,
recorded below. **Deadline qualification remains pending.**

**Grooves:** define a versioned portable timing/velocity document; add import,
export, preview and strength/swing controls; apply to ordinary MIDI and supported
audio anchors through existing commands; preserve note identity/duration rules,
source bounds and Undo. Done when old projects, malformed templates, triplets,
tempo changes, quantise strength zero/full and cross-project exchange pass.
Multitrack phase-coherent audio warping remains a separate DSP milestone.

**Selected November 16 groove slice — implementation contract:** extend the
existing project timing-groove bank (64 entries) with optional per-step velocity
targets. Exchange one version-1 `.osgroove` JSON document at a time, limited to
64 KiB and 2–64 grid steps. Store quarter-note timing offsets, an explicit grid,
name and optional velocity targets; no media paths, project IDs or runtime state.
Import validates the complete document before adding a freshly identified,
uniquely named project entry in one Undo. Export snapshots an entry and reports
write failure without changing the project. Keep old timing-only projects valid.

Add a Groove Exchange window with a visual pattern and before/after MIDI preview,
timing/velocity strength and swing controls. Capture/apply one ordinary MIDI clip
at a time (up to 8,192 events / 4,096 paired notes) using the project tempo map and
the visible source window. Keep note duration, explicit identities, release
velocity and expression metadata; establish stable IDs for edited legacy pairs.
Leave controller timestamps and notes crossing trim boundaries untouched. Repeated
source loops require conversion to one pass first; do not ambiguously edit all
repetitions across tempo changes. Zero strengths must be an exact no-op. MIDI
application and Undo/Redo await native schedule acceptance and compensate failure.

Imported timing offsets also feed the existing audio-warp anchor draft, including
strength/swing and tempo changes. Keep source offsets, pinned endpoints, marker
ordering/stretch limits and existing Apply/Restore/Undo behavior. Velocity has no
audio-anchor meaning. Preview is visual; this slice adds no realtime audition,
new stretching DSP, foreign proprietary groove formats or multitrack warping.
Verify malformed/oversized files, cross-project exchange, triplets, tempo changes,
source bounds, zero/full strength, rollback, persistence and packaged native
bridge behavior. Keep subjective warp quality and hardware acceptance unasserted;
96 kHz/16-sample deadline qualification remains pending.

**November 16 groove implementation:** the main-window Edit menu and docked MIDI
Transform menu open Groove Exchange. Bounded UTF-8 import and atomic export,
fresh IDs/names, project-bank removal, visual pattern/before-after preview,
timing/velocity/swing controls, MIDI capture and native-confirmed application with
Undo/Redo are connected. Imported timing also uses the existing audio-anchor
draft/render/restore path. Legacy timing-only projects remain compatible.
All 3,856 frontend tests, 494 device-free native export checks and 31 packaged
groove checks pass. The final packaged review covers a second project, rejected
files, save/reopen, audio-anchor rendering and late-import retirement, with no
device starts/callbacks. Native file reads/writes are real; operating-system
chooser interaction is bypassed with fixture paths. See [scope](groove-exchange.md)
and [verification](testing.md#groove-exchange-november-16-2026). This closes this
bounded development slice. User audition, physical timing, chooser interaction
and installed cross-platform acceptance remain unasserted. The groove slice
started no library work or deadline qualification; library implementation follows below.

**Libraries:** index user-selected roots outside the interface/audio threads;
add favourites/tags/search, stale-path detection and explicit rescans; insert a
starter sound/pattern into the current document with one native-confirmed Undo.
Separate audition from insertion and protect existing track/FX state.
Done when missing/duplicate assets, cancelled scans, project replacement, restart
and current-session insertion pass. No network index or giant bundled sample pack
is implied.

**Selected November 16 library slice — implementation contract:** extend the
existing Starter Library with a local user-audio index and insertion into the
current project. Index at most 16 explicitly chosen local roots, 10,000 unique
file paths and 50,000 visited filesystem entries per scan, with a 16-level depth
limit. Skip symbolic links/reparse aliases rather than following directory cycles.
Support WAV/AIFF/FLAC/Ogg/MP3 file discovery without decoding audio during scans.
Duplicate/overlapping roots must not duplicate paths. Keep missing indexed paths
visible, detect changed size/mtime on queried results, and offer explicit rescan
and cancellation. Cancel retires unfinished scans; an atomic save already in
progress may finish. Bound query results
to 100 rows per page and keep scanning, query/file checks and atomic catalog writes
off the UI and audio threads. Persist roots, index, favourites and up to eight
user tags per file in a versioned application-local catalog, separate from project
history; reject unreadable/future catalogs without silently overwriting them.
No automatic filesystem watcher, content-hash deduplication, network index,
MIDI/preset-file indexing or bundled sample pack enters this slice.

Keep audio audition on the existing media-preview controller, independent of
insertion and stopped on panel/project retirement. User audio opens its folder in the existing Media Explorer for ordinary import;
missing/changed files are reported before preview. Starter sessions/sounds can instead insert new instrument tracks
at the stopped playhead with a captured complete factory state and optional
original phrase. Map phrase beats through the current tempo map; keep project
tempo/meter/key, existing tracks, FX and routing untouched. Fresh track/clip/note
identities, native-confirmed preparation/removal, failure compensation, epoch
retirement and one Undo/Redo cover the whole insertion. Do not start playback or
arm/open live inputs. Capture preset state for Redo rather than looking up a
possibly changed factory preset again. Existing Open as new project remains.

Acceptance: duplicate/overlapping/missing roots, missing/changed audio, tags/search,
restart persistence, scan cancellation, malformed/future catalog, insertion at a
nonzero cursor with tempo changes, Undo/Redo/native rejection and project
replacement. Run focused tests, native catalog checks, packaged UI, frontend build
and CMake Debug. Subjective audition, native folder-picker interaction, physical
I/O and installed cross-platform qualification remain unasserted. Deadline
qualification stays pending; stop after this slice.

**November 16 library implementation:** Starter Library now includes chosen local
audio roots, bounded worker discovery, paged all-word path/tag search, favourites,
missing/changed-path feedback, rescan/cancel and a checked versioned catalog that
survives a real app restart. Media Explorer links back to the library, and indexed
audio opens its ordinary folder/import workflow. Starter sounds/sessions insert
new disarmed tracks with complete captured factory states and optional phrases
mapped through the current tempo map, with native-confirmed Undo/Redo. Existing
tracks, native FX, project settings and notes are retained.

All 3,879 frontend tests, 510 device-free native checks (16 catalog assertions)
and 32 packaged checks across initial/restarted app processes pass. Final native
coverage includes pre-publication/queued cancellation, external catalog edits,
malformed/deep/trailing-data/invalid-UTF8 catalogs and 100-row paging; packaged
coverage includes unavailable roots, Unicode annotations, missing/changed files,
real starter preparation/removal, save/reopen and sound-only insertion. See
[scope](library-expansion.md) and [verification](testing.md#library-expansion-november-16-2026).
This closes the selected development slice. No adjacent expansion was started;
native picker interaction, user audition, physical I/O and installed platform
acceptance remain unasserted. **Deadline qualification remains pending.**

## 4. Export metadata and durable render queues

**Base before this slice:** output presets and session-only queues copied settings
but used the live audio/FX graph; secondary output rendered again.

**Metadata slice:** select explicit fields supported by each codec/container;
connect project/render UI to native writers or the existing pinned converter;
handle Unicode, limits and unavailable encoders; verify round-trip values using
an independent reader. Hide or clearly reject unsupported fields. Done after
format-specific round-trips and audio/sample-count preservation checks pass.

**November 16 implementation:** opt-in, project-saved title, artist, album, genre,
year, comment and ISRC are connected through the Render dialog, primary/secondary
outputs and copied queue settings. WAV/MP3 support all seven; Ogg supports six
without ISRC. FLAC/AIFF/RAW omit tags with an explicit dialog explanation. Legacy
text remains disabled until opted in. Unicode/limits/year/ISRC validation occurs
before rendering; the native bridge rejects invalid/unsupported requests before
replacing a destination. Native and independent RIFF/Vorbis/ID3 checks compare
tagged/control audio. See [verification](testing.md#bounded-distortion-and-export-metadata-november-16-2026)
and [manual](USER_MANUAL.md#128-metadata). This completes this bounded metadata
slice in development; cross-platform installed encoding and user testing are
not asserted. Album artwork, track numbers, BWF delivery fields and tags in other
formats are separate follow-ups. The durable-queue extension is recorded below.

**November 16 durable-queue execution contract (recorded before implementation):**
retain at most eight local jobs, 16 MiB project JSON and 2 GiB collected media per
job, with an 8 GiB aggregate retained-media bound. Freeze selections, expanded
output paths, tempo/routing, complete available FX state and known media at Add
to Queue. Keep this application queue separate from project tabs. Use a stopped,
exclusive, silent graph transaction to restore each captured project for offline
rendering, then restore the user's active document and executable history. Preserve
a recovery copy before graph replacement. No simultaneous editing/playback during
queue execution. Do not auto-run recovered work: interrupted/error/cancelled jobs
require explicit retry, dependency validation and destination checks. Never overwrite
an existing output. Publish each completed output atomically and journal its identity;
retain completed outputs on later failure/cancel. Reuse one float master per output
range for primary/secondary encoding, with independent metadata/quantization and
no repeated FX render. Validate snapshot/media/app/plugin identities; expose opaque
plugin-owned resources and require acknowledgement rather than promise portability.
Jobs with unavailable FX, unsafe/unidentifiable resources or unsupported state fail
closed. Do not implement background playback, automatic plugin installation, cloud
queues, arbitrary job editing or remote/removable-media qualification in this slice.
Acceptance includes A captured then edited/closed while B is active, native encoding
and metadata, restart/interruption/retry, cancellation, changed/missing dependencies,
destination collision and failed journal writes. Hardware/listening and 96 kHz /
16-sample deadline qualification remain pending.

**Durable queue slice:** reuse named-version/media-inventory foundations to capture
an immutable document, tempo/routing, media identities, complete FX state, range,
output settings and destination policy per job. Identify opaque external plugin
resources instead of promising portable fidelity. Build/restore an offline graph
from the captured snapshot; later live edits must not affect it. Persist states
for queued/running/completed/failed/interrupted jobs atomically, with explicit
retry/cancel and partial-file cleanup. Resume must validate media/plugin identities
and report changes before rendering. Generate secondary encodings from a completed
lossless master where supported; preserve dither/normalisation/tail semantics.

**Done:** enqueue project A, change/close it and open B; the job still renders A.
Restart/crash/cancel, missing media/plugin, disk-full and existing destinations
must behave predictably. All formats retain their own qualified scope. Do not
claim identical output from nondeterministic vendors without evidence.

**November 16 closure — implemented in development:** the selected queue contract
is complete within the local bounds above. Add to Queue captures native state and
collected media independently of tabs; stopped exclusive replay preserves a recovery
copy and restores the active document/history/FX aliases. Eight native-owned jobs
persist status and output intents; explicit retry validates snapshot, copied media,
app/encoder, known plugin binaries/bundle membership and NAM/IR references. Pending
and running cancellation, no-overwrite atomic publication, completed-output retention
and interrupted intent reconciliation are connected through the queue/progress UI.
Primary/secondary queue formats encode the same completed float master with separate
metadata, quality and integer quantization. Manual secondary output remains a second
render. The shared collection path now checks copy budgets before and during copy;
queue capture does not acknowledge/discard the user's work-recovery reminders.

Verification: 3,937 frontend tests / 312 files, 543 native export checks (24 new queue
checks) plus the existing six independent metadata/container/PCM cases, and 31 real
packaged-app checks across an induced process termination and a fresh app/profile.
Seven delivery/reference files are finite/non-silent, 48,000 stereo frames; independent
WAV/Ogg Unicode tags pass. A captured after its first reference export still matches
that reference after A is edited/closed and its original removed. Restored B and the
retried B snapshot match the B reference in these deterministic stock fixtures
(**diagnostic_only** comparisons, not listening approval). Widths 480/900/1440 were
checked. Debug and packaged assets are current; owned review processes stop at handoff.
See [scope](durable-render-queues.md) and [evidence](testing.md#durable-render-queues-november-16-2026).

Remaining: opaque/vendor asset portability, nondeterministic vendor fidelity, hung
plugin cancellation, physical disk-full/power-loss endurance, other installed platforms,
background graphs and cloud distribution. Existing format limitations (including
artwork/BWF fields) remain. Hardware/listening are **not_asserted** and **96 kHz /
16-sample deadline qualification remains pending**. Do not automatically start launcher
stretching or another expansion slice.

## 5. Realtime launcher stretching

**November 16 selected prototype — execution contract (before implementation):**
add an explicitly experimental, pitch-preserving tempo-loop mode for exactly one
populated audio slot. Existing source-speed and MIDI grids migrate unchanged.
Support 0.1–8-second mono/stereo source windows, manually declared 1–64 quarter
beats and a source-window downbeat offset, at 48 kHz output and 0.5–2 input/output
rate. Decode/resample/gain preparation and Signalsmith configuration/reset/pre-roll
belong on workers; a launch has a declared 250 ms preparation lead plus the chosen
quantization. The callback reads prepared PCM, uses fixed 64-output-frame groups
and preallocated storage, with no file access, blocking wait, reset or capacity
growth. A 5 ms source-loop overlap is accounted for inside the declared beat cycle.
Existing tempo markers are followed; live map/base-tempo edits, unsupported rates,
out-of-range ratios and late preparation stop/reject explicitly. No pitch transpose,
follows, one-shot stretching or simultaneous stretched slots in this prototype.

Capture retains at most 30 seconds of the actual pre-track-FX stretched PCM in a
prepared buffer; materialize it on a worker, retain source/mapping provenance and
insert through the existing native-confirmed capture Undo/Redo. Ordinary playback/
export of the baked capture must not stretch it again. Discard removes only owned,
uninserted products; accepted products remain available for Undo/project recall.
Check source trims/gain, repeated start/stop, queued cancellation, tempo boundaries,
capture limits/failure/recall and worker retirement. Run one fixed transient,
vowel-like and sustained set at declared ratios, with functional/heap checks and
CPU/memory/latency diagnostics. The user has deferred audition: label this a
prototype awaiting go/no-go, not production-quality approval. Stop after this
bounded slice; do not add a second engine or begin another feature. Hardware,
listening and 96 kHz/16-sample deadline qualification remain pending.

**Dependency:** evaluate the already integrated Signalsmith path before adding
another engine. Verify licensing, supported ratios, prepared capacity and latency.

Work:

- Define beat length/downbeat and stretch mode per slot; migrate source-speed slots
  unchanged. Retain explicit pitch/tempo-follow semantics.
- Prototype one audio slot with prepared buffers and a declared latency budget;
  prime outside the audio callback, preserving source bounds and sample-rate conversion.
- Implement quantised start, stop, loop crossfade and tempo-map/tempo-change handling.
  No callback allocation, file access or unbounded reset is acceptable.
- Capture enough source/mapping identity for arrangement playback/export to use
  the same intended mapping; connect Undo, project recall and cancellation.

**Go/no-go:** one bounded set of drum/transient, vocal and sustained inputs at
declared ratios, with latency/CPU/memory diagnostics and user audition. If quality
or capacity is unacceptable, stop and retain source-speed launching. A later
production slice completes multiple-slot scheduling and failure handling.
No Ableton-equivalent transient quality or unrestricted ratio promise.

**November 16 closure — prototype implemented; production go/no-go pending:**
Signalsmith 1.3.2 (existing MIT dependency) now supplies the isolated worker-primed,
48-kHz one-loop path. Saved opt-in timing, source trim/gain, downbeat rotation,
5-ms tail-to-head overlap, fixed 64-frame processing, quantized launch/stop and
known tempo markers are connected. Unsupported ratios/rates, live clock edits,
late/retired work and the 30-second capture bound fail explicitly. Actual pre-FX
PCM prints on a worker and inserts as ordinary audio with retained provenance,
file-lifetime protection, media relinking and native-confirmed Undo/Redo/recall.
Existing source-speed/MIDI grids migrate unchanged.

The fixed synthetic transient/vowel-like/sustained set covers 0.5/1/2 ratios.
All 3,946 frontend tests, 100 native launcher checks, 17 packaged checks and 13
independent file/signal checks pass. Callback heap instrumentation records zero
allocations/frees in its measured scope. Evidence is recorded in
[testing](testing.md#realtime-launcher-stretching-november-16-2026); see
[limits/resources and manual go/no-go](realtime-launcher-stretching.md). CPU and
frequency/PCM comparisons are **diagnostic_only**; a synthetic vowel does not
qualify real vocals. Stop at this prototype. Audition and intended-device capacity
must justify any later multi-slot/other-rate/live-tempo/mode expansion. Hardware,
listening and installed-platform acceptance are **not_asserted**; **96 kHz/16-sample
deadline qualification remains pending**. No production-quality or DAW-parity claim.

## 6. Polyphonic pitch correction

**Existing base:** Basic-Pitch detection/audio-to-MIDI exists. `PolyResynthesizer`
render/solo methods are stubs; historical spectral helpers do not form a product.

**November 16 selected research slice — execution contract (before prototype):**
review the April renderer notes, November pitch recall/restoration work, current
Basic-Pitch implementation and reachable Git history before choosing a branch.
Do not reopen the monophonic seam/HPSS/WSOLA/proxy-restoration loop. Historical
SMS removal is documented, but absent old spectral helper files are not evidence
of a completed or auditioned polyphonic engine.

Run exactly one offline, checkpoint-free prototype: score-conditioned fixed
spectral templates learned only from isolated regions of the same mixture,
nonnegative activation fitting, one linked stereo mask, the existing vendored
Signalsmith pitch shifter and a dry-plus-shifted-minus-original-component edit.
Limit to 48-kHz mono/stereo inputs of at most eight seconds, two sustained
notes, one edited note at exact relative +4/-4 semitones and a fixed edit interval.
Retain the residual and copy samples outside that interval exactly. No-op is an
explicit copy. Reject sources without isolated template support; do not guess
shared harmonic ownership. Include a synchronous octave/unison ambiguity control
and a deliberately changing-timbre case. Known fixture notes/stems are QA oracles;
only mixture/declared score enter the prototype. No automatic transcription,
training, live callback work, model downloads, new production dependency or UI.

Record source hashes, parameters, exact artifacts, no-op/unchanged-region/sample
invariants, cancellation/limits and resource diagnostics. Separation/leakage,
phase/transient/timbre and target closeness are diagnostic_only; audition remains
not_asserted. Evaluate current primary-source alternatives, including separate
code/checkpoint licensing. Stop after this one implementation and fixed corpus;
production editing/Undo/A-B and any stronger model need a separate acceptance
and licensing decision. Keep 96 kHz/16-sample deadline qualification pending.

**Research only:** choose a limited input class (for example sparse sustained
chords); identify a licensed usable engine or prototype separation/masks,
per-note rendering and reconstruction; preserve unchanged regions and explicit
source identity. Test timing, finite samples, no-op parity when requested and
resource bounds separately from audible leakage/phasiness/transient damage.
Collect exact before/after artifacts and obtain user audition.

**Go/no-go:** stop after the fixed examples and one prototype. If independent
note edits are audibly unacceptable, leave detection/audio-to-MIDI supported and
defer resynthesis. Production editing, persistence, Undo and A/B follow only after
an accepted engine. No Melodyne-class promise or metric-only sound-quality pass.

**November 16 research closure — no production promotion:** earlier renderer notes,
pitch restoration/detection work, current source and reachable Git history were
reviewed. One isolated-template/NNLS/residual prototype with the existing Signalsmith
shifter completed its fixed synthetic corpus: 53 deterministic checks and 21
independent file checks pass. No-op and samples outside the edit remain exact.
Synchronous octave ownership is rejected; changing-timbre separation is materially
less faithful in the diagnostic oracle comparison. These are not listening-quality
passes. Detection and Audio to MIDI remain the product scope; the polyphonic
render/solo stubs and production UI are unchanged. Stale architecture descriptions
and the April note's current-versus-historical status were corrected.

[Research, prior attempts, primary sources, artifacts and resource limits](polyphonic-pitch-research.md)
record the stop decision. NoteSep is a closer future score-conditioned candidate,
but its separate checkpoint terms remain unestablished and mono/16-kHz scope is
not the app's stereo contract; no weights were downloaded/run. Real-recording/user
audition and any stronger engine need a separate gate. Do not start production
editing, repeat mask/seam tuning or begin another feature. Hardware/listening are
**not_asserted** and **96 kHz/16-sample deadline qualification remains pending**.

## 7. Speech synthesis and voice cloning

**November 17 follow-up:** the user adopted all compared OmniVoice capabilities
and selected the first linked-video-import slice in the
[video dubbing plan](video-dubbing-plan.md). That plan owns the sequence from linked
picture/audio through synchronized video delivery and expanded timed speech. The
earlier bounded speech/cloning closures below remain historical evidence, not
completion of this larger dubbing workflow. Deadline qualification stays pending.
P0.1 linked import is now implemented in development with one header, shared
picture/audio intervals, explicit linked edits, remove/restore source audio,
Undo/Redo and portable project media. User acceptance and the FFprobe runtime
archive remain open. The P0.2 continuation now adds paired picture/audio headers, retained native-clock
preview, linked timeline gestures and crop. Physical sync and broad video-format
qualification remain open. P0.3 now adds bounded edited video delivery with the
DAW mix, conservative picture copying, stems/SRT, cancellation and staged
publication. MPEG-4/AAC MP4 and FFV1/PCM Matroska are implemented; H.264 encoding,
physical/installed-platform acceptance and expanded speech controls retain their
own gates in the [dubbing plan](video-dubbing-plan.md#p03-implementation-and-bounds).
P1.1 adds the dialogue cue sheet, offset speech-SRT import, character/language
labels, retained takes and reviewed acceptance, no-truncation insertion, and
one-pass arrangement rehearsal with picture and pre/post-roll. Native save/reopen,
collection, insertion/export timing and controlled-clock checks close that bounded
development slice. Recording remains the ordinary separate-track workflow;
automatic ADR punch/repeats/beeps and physical sync are not claimed.
See [P1.1 scope](video-dubbing-plan.md#p11-implementation-and-bounds).

The November 17 P1.2 continuation adds installed-language filtering, stock pitch/rate,
measured duration feedback and explicit retained timing-fit alternatives using the
existing renderer. Its next bounded continuation now adds one reusable stock
voice/language/rate/pitch or protected cloning-reference identity per project
character. Explicit check/load/generate and Undoable save/replace/clear preserve
accepted takes; character rename, project recall and collection retain bindings.
Missing voices, changed permission/reference identity and language conflicts reject
without substitution. No private reference audio or setup/download is added to a
project. See [character binding scope](video-dubbing-plan.md#p12-reusable-character-voice-and-control-bindings)
and [checks](testing.md#character-voice-bindings-november-17-2026).

Protected editable reference transcripts are also implemented as a separate bounded
continuation: English words for the retained interval, explicit review/save/clear,
encrypted versioned storage, stale-write/generation protection and reference-text
conditioning using the existing Qwen adapter. Project/history retain fingerprints
only, accepted audio stays unchanged and character bindings require explicit review
after edits. See [transcript scope](video-dubbing-plan.md#p12-protected-editable-reference-transcripts).
These bounded implementations are complete in development. Optional local English
reference transcription now uses explicitly installed pinned Whisper tiny.en and
the existing speech environment; encrypted drafts require review/save and do not
automatically edit the vault/project. See [scope](video-dubbing-plan.md#p12-optional-local-reference-transcription).
The bounded language continuation now exposes all ten output languages in the
pinned model, with exact binding/result retention and cue checks; native-speaker
acceptance remains open. See [language scope](video-dubbing-plan.md#p12-expanded-cloning-output-languages).
The preparation continuation adds stock catalogue suggestions, spoken-spelling
dictionaries, stock SSML emphasis/line pauses, reviewed phrase cues and pasted
translation alternatives, and durable sequential cue batches with explicit resume/
retry. See [scope and gates](video-dubbing-plan.md#p12p2-dubbing-preparation-and-resumable-batches).
Original-voice design now has a bounded optional checkpoint/sample/protected-reference
workflow with real generation/reuse/recall checks; see [scope](video-dubbing-plan.md#optional-original-voice-design--november-17).
Voice-attribute/listening acceptance, emotional/non-verbal/phonetic control, automatic alignment,
warm-model/prompt reuse, machine translation and exact-artifact listening remain open. No automatic continuation into another model or performance cycle.
**Deadline qualification remains pending.**

**Selected voice-cloning slice — November 16 execution contract:** one local
Qwen3-TTS-12Hz-0.6B-Base checkpoint, English only, CPU inference in a separate
per-user Python environment. Pin the inference package, all installed dependencies,
checkpoint/configuration/tokenizer files and licences. Show download/storage/RAM
requirements before explicit setup; generation runs offline without provider accounts.
Use saved speech cues (at most 160 characters, normal rate), one explicitly selected
3–15 second mono/stereo speech reference, and at most 20 seconds of output. Reference
registration requires an explicit self/permission assertion, identity label and
allowed-use evidence/scope. Store an owned, hashed reference encrypted for the current
Windows user; never infer cloning rights from an ordinary vocal-source entry.

Reuse speech request journals, cancellation/owned process teardown, staged output,
inspection/adoption, insertion and document Undo/recall. Keep references outside
project media collection; deleting a reference must leave original recordings and
accepted output intact. Do not retain speaker embeddings. Validate failures and
restart/changed/deleted references, plus real short output where a permitted QA
reference is available. Listening/likeness remain unasserted until user audition.
Stop after this single engine and bounded workflow; no training, conversion,
singing, cloud service, extra languages or adjacent feature. Deadline qualification
remains pending.


**Existing base:** timed lyrics/provenance and existing generation integration;
no dedicated speech/cloning engine is implied.

**November 16 selected slice — execution contract (before implementation):**
implement stock speech first through the Windows installed Microsoft SpeechSynthesizer
API, plain text only. Enumerate actual installed voice IDs/languages, choose rate
0.75–1.5 and generate explicitly from a saved Speech/dialogue cue (1–1000 characters).
No credentials, app service charge, voice download, cloud request or project-audio
upload is introduced. Other platforms report unavailable. Do not claim neural or
ElevenLabs-quality speech, commercial voice-output rights or pronunciation acceptance.

Reuse the owned production worker for generation/cancel/recheck. Persist at most
64 request histories per project with captured cue/text/voice/rate, terminal errors
and interrupted-request recovery; retain validated WAV outputs for explicit reuse.
Limit output to mono/stereo native WAV at 8–48 kHz, 60 seconds / 16 MiB, with a
90-second control-thread timeout. Failed/retired tasks cannot mutate a replacement
project. Explicit adoption creates a synthetic vocal-source record/provenance and
optionally links the unchanged original cue in one Undo. Existing native-confirmed
vocal insertion/Undo trims to the saved cue, without fitting/stretching/padding;
show the duration consequence. Preview is explicit and uses the existing player.
Save/load/collection/relinking preserve source and provenance. Forgetting a request
removes its journal, never a retained audio file needed by Undo or another project.

Test real native voices/output plus cancellation, missing voice/provider, bounds,
restart/history recovery, source/publication failures, project replacement, adoption,
clip insertion/Undo/recall/export and packaged controls at narrow/desktop widths.
Audition/intelligibility/voice quality remain not_asserted until the user tests.
Stop after this stock-voice integration. Cloning remains the separately gated slice
below: no reference upload, cloning engine, training or identity imitation is added.
Record a concrete permitted-engine/rights/storage gate for that follow-up. Keep
96 kHz/16-sample deadline qualification pending.

**First slice:** integrate one permitted provider/model for text-to-speech with
stock voices. Specify API/local runtime, supported languages, streaming/file output,
credentials, cost visibility and offline availability. Reuse request ownership,
cancel/recheck/history, source attribution, sample-rate validation, native-confirmed
insertion and Undo. Report real provider errors and interrupted jobs.

**Separate cloning slice:** only after selecting a provider/model that permits
the intended use, add explicit voice-source permission/provenance, reference
requirements, protected storage/deletion, provider data-transfer disclosure and
voice identity selection. Do not silently send project audio to a service.

**Done:** a real request generates an audible valid file, cancellation/recovery
and project replacement behave correctly, insertion round-trips, and the user
accepts representative pronunciation/voice results. New model training, universal
voice likeness and service availability are outside the implementation promise.

**November 16 stock-voice closure — implemented in development:** the installed
Windows Microsoft SpeechSynthesizer path enumerates actual voices/languages and
writes validated native-rate WAVs from saved speech cues. No credentials, app
service charge, model download or online speech request is introduced. Owned
production jobs support cancel/recheck; 64 project-scoped persistent journals retain
errors/interrupted requests and recover completed publications. Adoption is explicit,
with one Undo and saved attribution; ordinary cue insertion/Undo/Redo, export,
project recall, media collection/relinking and journal-only forgetting are connected.
Output bytes/flush/source identity and bounds are checked; completion never silently
edits a cue or replacement project. Other platforms report unavailable.

All 3,960 frontend tests, 17 real-voice native speech checks, 29 existing native
production checks and 27 packaged checks in two fresh processes pass. Four output
files pass independent decoding/identity checks. The packaged test found and
corrected a disabled initial preview control. [Scope, recovery and cloning gate](speech-synthesis.md)
and [verification](testing.md#local-stock-speech-november-16-2026) distinguish these
functional checks from pronunciation/voice quality and hardware acceptance.

**Stock-slice closure before the separately authorised continuation:** the above
stock-only checks did not add cloning. Exact-artifact user audition remains open.

**November 16 cloning continuation — bounded development slice complete:** one
pinned Qwen3-TTS 0.6B Base/12-Hz codec with Apache-2.0 notices and a fully hashed
Windows/Python 3.13 CPU package/model lock. Explicit setup is isolated from shared
AI tools. The reference vault requires synthetic-voice permission/scope/evidence,
retains only the selected 3–15 second mono interval encrypted with user-scope DPAPI,
checks its identity and offers explicit deletion without deleting originals or
accepted output. No embeddings are saved; references do not join project media.
Saved English cues (160 characters, normal rate) use owned/cancellable local jobs,
shared persistent history, staged publication, explicit adoption/insertion and
Undo/Redo/recall. Complete output must be under 20 seconds with an actual EOS token.

One artificial spoken QA reference/script exposed a greedy token-cap failure;
that baseline is superseded, not accepted audio. The corrected pinned upstream
sampling policy with seed 42 produced a 3.44-second EOS-complete file, and 27 actual
packaged checks pass across fresh processes, including reference deletion followed
by continued source verification/export. Native reference/cancel/timeout checks,
stock speech and existing production checks pass. Independent decoding also exposed
an existing integer sample-boundary export truncation; the focused correction now
preserves exact export/recall frames, with all 543 native export checks passing.
See [scope/licences/resources](speech-synthesis.md)
and [dated verification](testing.md#local-voice-cloning-november-16-2026).

**Still open:** user audition with a permitted human reference for intelligibility,
pronunciation/likeness; physical preview/I/O and installed Windows/Store acceptance.
These are **not_asserted**, and no ElevenLabs-quality claim follows from file/UI
checks. The engine/reference set is closed for this task. Do not start another
provider, language, training, conversion or adjacent feature automatically.
**96 kHz/16-sample deadline qualification remains pending.**

## 8. Realtime collaboration

**Selected November 17 execution contract:** implement one Windows/local-machine,
self-hosted two-client placement-session prototype. The app explicitly starts/stops
its owned Python standard-library TLS service; no funded hosted service, internet
listener, account system, firewall change or certificate-store installation is
introduced. Per-user sealed credentials and explicit private invitation files grant
owner/editor/viewer membership. A dedicated shared board edits existing markers and
ordinary audio-clip positions; network updates never schedule audio or silently edit
the arrangement. Apply reviewed placements with native confirmation and one local
Undo/Redo. Plugin state, routing, tempo, recording and transport remain local.

Bound one room to two active members, 64 markers, 16 ordinary audio clips, eight
immutable PCM WAV assets (8 MiB each, 32 MiB total), 1,024 accepted operations and
32 durable queued edits per client. Require stable project/object identities,
server ordering and per-object compare-and-swap, idempotent retries, explicit stale
conflicts and author-aware shared Undo that cannot overwrite another accepted edit.
Keep offline queues through app/service restart. Reject viewer/revoked writes;
revocation and room deletion must invalidate access, with deletion removing owned
room media/state. Selected media uploads are explicit and hash/format/size checked;
missing media remains visible. No automatic sharing of project files or opaque FX.

Validate two real clients, concurrent same-object/different-object operations,
reordered/duplicate delivery, restart/reconnect, permissions, missing/changed assets,
TLS rejection, local publication rollback, Undo/Redo and project recall. This is a
research/prototype gate: success permits only this local planning workflow. Internet
hosting, cross-machine qualification, operational backup/abuse controls, automatic
arrangement co-editing and remote audio/jamming remain separate decisions. Stop
after this prototype and its go/no-go report. Deadline qualification stays pending.


**Existing base:** media-inclusive versions and review-file exchange, without live co-editing.

**First product decision:** hosted or self-hosted service, account/permission model,
storage/transfer cost and supported offline behaviour. No backend is assumed funded
or deployed. Prefer asynchronous project review improvements before realtime work.

**Bounded prototype:** two clients in one session editing markers/clip placement;
define document operations with stable IDs and server ordering/conflict rules;
connect reconnect/offline queues, duplicate delivery, stale revisions and author-aware
Undo. Store audio as immutable content-addressed assets with upload validation and
explicit missing-media state. Add membership permissions, encrypted transport,
revocation, quotas and deletion. Keep the local audio engine independent of network
latency; plugin state and hardware routing need explicit ownership rules.

**Go/no-go:** concurrent same-object edits, reconnect, reordered/duplicate messages,
permission removal and missing media converge without lost accepted edits. Then
scope production service operations/backups and broader commands independently.
Live remote audio/jamming is a separate latency/network product and is excluded.

**November 17 outcome — prototype closed:** a Windows-local self-hosted service now
supports a two-member board for existing marker labels/times and ordinary audio-clip
positions. TLS uses app-local trust, sealed credentials/queues, versioned ordered
operations and idempotent receipts. Same-object conflicts are retained explicitly;
shared Undo is author-scoped and cannot erase a later peer edit. Owner/editor/viewer
roles, revocation, media hash/format/quota validation, missing-media state and explicit
room deletion are connected. Native process-owned leases survive cross-thread
start/stop; failed process retirement blocks further requests. Shared network state
never silently mutates the arrangement. Reviewed stopped-project application uses
native publication/rollback and one ordinary local Undo/Redo; save/reopen preserves
placements without credentials.

**Go for local user testing; no-go for production realtime co-editing.** The bounded
prototype has 3,988 frontend checks, 21 server/TLS/queue checks, 24 native protocol
checks and 31 checks across two packaged native app instances. See
[workflow/resources/security boundary](realtime-collaboration.md) and
[dated evidence](testing.md#local-collaboration-prototype-november-17-2026).
Two instances under one Windows account validate the protocol, not tenant isolation,
verified personal identity or internet service operations. Cross-machine/LAN/internet
transport, separate-user qualification, accounts, backup/migration/renewal, abuse
controls, automatic arrangement co-editing and broader commands require a new scope.
Real user, physical I/O and installed-platform acceptance remain **not_asserted**.
Do not start advanced notation or another adjacent feature automatically.
**96 kHz/16-sample deadline qualification remains pending.**

## 9. Advanced notation

**Existing base:** bounded concert-pitch MusicXML import/export and score preview.

**First slice:** identify and license an established engraving component; preserve
the original supported MusicXML subset and report unsupported constructs. Extend
the score document for voices, durations/ties, rests, tuplets, clefs/key/meter,
transposition and articulations before presenting editable engraving. Define the
mapping between score beats and MIDI performance offsets; imported notation must
not silently erase expressive MIDI. Add selection, note entry, playback cursor,
Undo, MusicXML export and PDF/print only as each becomes supported.

**Go/no-go:** fixed scores with multi-voice rhythm, tuplets/ties, transposing
instruments and page breaks import/export with preserved meaning and acceptable
rendering. If the component cannot provide edit integration/licensing, stop at
view/export. Full publishing, orchestral layout and Dorico parity are separate scope.

## 10. Immersive / Atmos delivery

**First slice:** explicitly supported channel-based layouts, routing/panning,
monitor downmix and interleaved/multifile export with channel-order metadata and
independent verification. Audit current VBAP/layout code before claiming support;
layout labels and loudness reports do not establish spatial correctness.

**Separate Atmos feasibility:** identify a permitted renderer/workflow and its
object/bed, automation, ADM BWF and metadata interfaces; establish licensing and
tool/hardware access. Prototype interchange with an independent recipient/renderer,
validate object IDs, coordinates, timing, beds, channel mapping, loudness and
downmix. Do not label a generic multichannel WAV as an Atmos master.

**Go/no-go:** produce a fixed supported scene accepted by the intended renderer
and verify its playback/downmix. Without that dependency and evidence, ship only
qualified channel-based functionality and defer Atmos. Certification, binaural
quality and broad renderer compatibility remain independent acceptance.
