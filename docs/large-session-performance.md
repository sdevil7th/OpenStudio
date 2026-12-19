# Large-session timeline, waveform, meter and state review

Reviewed 13 November 2026 against the unshipped working tree after
`e989f7af0371e445be88fe5af112bf433fc7d640`. This is roadmap item 2. It does
not qualify native WebView performance, audio deadlines or a shipped release.

## Findings and implemented changes

The timeline already culled rendered clips, requested bounded source tiles,
deduplicated waveform requests and used packed native peak responses. Meter
state was already separate from the tracks array. The review preserved those
paths and addressed the remaining measured work:

| Finding | Change and correctness boundary |
| --- | --- |
| Detached-window command availability repeatedly flattened the arrangement and collected navigation boundaries on ordinary position and meter updates. The CPU profile concentrated samples in these paths. | Cache selected clips, arrangement extent and navigation boundaries against their immutable inputs. Empty selection returns immediately. Indexed split availability still checks the current position, locks and selection. Display-only meter/automation updates no longer reevaluate command guards. Other state changes still do. |
| Workspace command predicates repeatedly searched the full DOM for the same six regions. | Share one availability snapshot within each synchronous catalog pass. Cache region membership with mutation invalidation, including undelivered observer records; check visibility and inert state afresh each pass. |
| Playback auto-stop walked every clip on every position tick; timeline extent was recomputed on renders. | Retain content bounds until tracks or loop settings change, and memoize timeline extent. Arrangement replacement and Undo invalidate the relevant inputs. Auto-stop decisions are unchanged. |
| Hit geometry and viewport selection scanned clips outside the visible time/track range. | Query an interval index for arrays of at least 64 clips and restrict hit geometry to visible rows/time. Small arrays remain linear. Inclusive boundaries, long overlaps, unsorted clips and original paint/hit precedence are preserved. Index ownership is weak and follows immutable clip arrays. |
| Track headers, channel strips and the mixer subscribed to hot meter values; invisible meter canvases kept drawing. | Isolate track meters from controls, observe viewport intersection and suspend off-screen subscriptions to changing levels and canvas drawing. Revealed meters read the latest retained values. Controls remain mounted; MIDI/audio precedence, clip reset identity and fader Undo are preserved. |
| Automation display changes replaced unchanged per-track maps. | Reuse unchanged maps, while removing disabled/retired lanes. This changes display publication, not native automation timing. |
| Unrelated waveform tile arrivals rebuilt joined visible arrays, invalidating artwork reuse. Document replacement could retain old cache entries or queued publication. | Reuse joined windows while their backing tiles are identical; prune on replacement/eviction. Clear document-owned preview/artwork/index/tile queues at project boundaries. Check project epoch again at deferred publication so old replies cannot repaint or release a new request's guard. |

Source owners: `Timeline.tsx`, `timelineClipIndex.ts`, `timelineClipHitTest.ts`,
`waveformTiles.ts`, `App.tsx`, `transportAutoStop.ts`, `actionRegistry.ts`,
`mixerWindowSync.ts`, `workspaceNavigation.ts`, `TrackMeters.tsx`, `PeakMeter.tsx`
and `store/actions/metering.ts` under `frontend/src/`. No native audio or DSP
implementation changed for this item; no persistence schema changed.

## Measured evidence — diagnostic only

The repeatable fixture uses development React in headless Chromium, a simulated
waveform bridge, 256 audio tracks with 128 clips each (32,768 total), eight shared
sources and a 1440 × 1000 viewport. Each phase applies one update per animation
frame: 24 meter updates, 60 clock updates, 24 horizontal and 24 vertical scrolls.
This stresses UI publication rather than reproducing native meter-event cadence.

One baseline and three final runs used the same fixture. State-update time is
synchronous store publication including subscribers; update-to-next-frame time
also includes rendering and display cadence. Instrumentation adds overhead.

| Phase | Baseline state update p50 | Final state update p50 range | Baseline update-to-next-frame p50 | Final update-to-next-frame p50 range | Final update-to-next-frame p95 range |
| --- | ---: | ---: | ---: | ---: | ---: |
| Meter | 79.0 ms | 3.7–4.1 ms | 414.2 ms | 17.1–20.2 ms | 20.7–25.1 ms |
| Clock | 71.2 ms | 4.5–6.0 ms | 93.0 ms | 16.7–16.9 ms | 17.4–23.1 ms |
| Horizontal scroll | 74.2 ms | 5.2–6.4 ms | 144.8 ms | 35.5–41.8 ms | 55.8–57.6 ms |
| Vertical scroll | 69.6 ms | 4.7–7.0 ms | 103.4 ms | 24.5–27.4 ms | 29.0–35.9 ms |

Meter-phase canvas background paints fell from 6,192 to 160 in each final run.
The final render instrumentation reports no App, Timeline, MixerPanel,
ChannelStrip or TrackHeader renders during meter or clock phases; the meter
children still update, as do other time-dependent UI components. Baseline render
counts included parent bailouts, so those counts are not used for a before/after
comparison. Tracks retained their array identity in all measured phases.

Each final run made 136 distinct waveform requests over the complete scroll
sequence, with none during steady meter/clock phases. The visible timeline
contained 369 Konva shapes in a 1126 × 485 canvas. These are fixture observations,
not universal bounds on rendered nodes or source requests.

Two document-retirement probes reduced reported JS heap from approximately
219 MB and 297 MB to 90 MB after explicit garbage collection. This is diagnostic only;
it neither proves absence of leaks nor establishes a memory budget. The existing
32 MiB estimate applies to cached peak payloads, not total JS heap. Joined
windows are limited to 64; existing requests remain bounded to four active,
128 queued and 4,096 peaks per tile. Peak objects, artwork, DOM, React state and
Undo history have separate costs. Retired in-flight requests continue counting
toward concurrency until they return.

## Correctness and build qualification

- **Pass:** 3,699 frontend tests across 294 files. Ten new tests cover interval
  parity/reuse and immutable replacement, visible hit geometry, auto-stop bounds,
  waveform window identity/eviction, automation map reuse, command invalidation,
  display-only availability filtering and visibility observer lifecycle/fallback.
- **Pass:** 17 browser checks cover off-screen/revealed meters, MIDI versus audio,
  native reset identity through the simulated bridge, fader edit/Undo, geometry
  and keyboard reachability at 1440/900/480 pixels, region insertion/removal/inert
  changes, document-retired waveform replies, four-request concurrency, current
  reply publication and retired meter-node/drawing cleanup.
- **Pass:** dependency notices, TypeScript/Vite build and CMake Debug build with
  zero C++ warnings. All 172 distribution files match the Debug `webui` copy.
  Existing chunk-size, dynamic-import and Tailwind sourcemap advisories remain.
- **Diagnostic_only:** timings, CPU samples, canvas counts and heap observation.
  The frontend-only browser reports missing native startup acknowledgements;
  the measured runs report no uncaught page exceptions. This is not native
  main/detached-window readiness evidence.
- **Not_asserted:** installed/Release WebView interaction, physical audio/MIDI,
  audio continuity, subjective sound and cross-platform performance. Item 1's
  recorded deadline failures remain open. Manual testing is deferred.

## Remaining work

The initial targeted review and its fixes are implemented. Universal 60 fps interaction
is **not established**: horizontal scrolling still takes 35.5–41.8 ms median and
55.8–57.6 ms p95 in the stress fixture. Full track-control DOM and visible React/
Konva reconstruction remain candidates for subsequent measured work. Any broader
row virtualization must preserve drag/drop, focus, accessible navigation and
detached-window behavior. Very large immutable edits can still rebuild indexes;
retained Undo arrays also retain their associated indexes until released.

Production/native WebView traces, long-duration memory growth, many unique
sources, MIDI-heavy arrangements and real recording/zoom stress require further
qualification. The synthetic fixture does not establish those capacities.
The [cross-item follow-up](items-1-8-follow-up-review.md) retains these UI and
audio limits; current priorities are recorded in the roadmap.

## Reproduction and evidence

Use an isolated headless Playwright CLI session with the frontend dev server on
port 5183. From the repository root, run the scripts in order using
`playwright-cli -s=<session> run-code --filename <script>` (or the installed
`npx --no-install @playwright/cli` equivalent):

1. `tools/large-session-browser-review.js` installs the fixture and returns metrics.
2. Optionally `tools/large-session-cpu-review.js` captures the clock-update profile.
3. `tools/large-session-behavior-review.js` checks behavior and retires the fixture.

Rerun the first script after source reloads before profiling; a retained page
reference can otherwise point at an obsolete module/store. Dismiss the optional
Essential Controls onboarding card for unobscured meter screenshots. Close only
the task's browser session and stop its server afterward.

Local evidence (ignored `output/`): `item2-browser-baseline.json`,
`item2-browser-final-{1,2,3}.json`, `item2-cpu-baseline.log`,
`item2-cpu-second-pass.log`, `item2-browser-behavior{,-final}.json`,
`item2-frontend-tests.json`, `item2-frontend-build.log`, `item2-debug-build.log`,
`item2-validation-summary.json`, and `playwright/item2-meters-{1440,900,480}.png`.
The intermediate first-pass CPU capture used a retired module reference and is
excluded. Later visual-setup timings are not part of the three-run comparison.

## Scrolling follow-up — November 14, 2026

Reviewed the current implementation before making this follow-up. Clip interval
queries, visible-track culling, bounded waveform requests, meter isolation and
scroll/zoom RAF batching already existed and remain in use. No audio engine,
recording or deadline settings were changed. Deadline qualification stays pending
at the user's request; no low-latency matrix was run.

Implemented:

- **Batched canvas drawing:** the main timeline grid uses at most five style
  paths instead of one React/Konva node per line. Spectral preview uses one shape
  per visible clip and retains bounded cell instructions instead of hundreds of
  separate rectangles. The last column is clipped to the visible clip edge.
  This remains the existing peak-derived amplitude view, not a new FFT analysis.
- **Clip-local waveform geometry:** the memoized renderer retains stereo source
  points when a wholly visible clip translates. Edge windows, source arrivals,
  gain/fades, trim offsets, sample rate, zoom and vertical-scale changes still
  invalidate the relevant drawing. Visible mounted clips own artwork; the old
  256-entry artwork map is removed. Tile payload limits are unchanged.
- **Unused ruler work:** the main workspace no longer builds a second hidden
  ruler. Standalone timelines retain their ruler.
- **Scroll correctness:** programmatic vertical jumps and project replacement
  now align the native track controls with the canvas before paint. A queued
  newer wheel/trackpad update is preserved; impossible offsets clamp to the
  actual scroll range, including a smaller or empty document.

### Measured limits

Same 256-track / 32,768-clip, eight-source, 1440×1000 development-browser fixture;
simulated peaks, no audio transport or user media. Timings include development
React and the render-count observer and are **diagnostic_only**.

| Probe | Before | Final observation |
| --- | --- | --- |
| Ordinary waveform horizontal scroll | 35.5 ms median / 48.5 ms p95; 369 shapes | 34.1 ms / 78.2 ms; 295 shapes |
| Ordinary waveform vertical scroll | 21.7 ms / 27.3 ms, canvas-only jump | 37.1 ms / 46.5 ms, canvas **and native track controls** move |
| Spectral horizontal scroll, 12 steps | 112.6 ms / 216.8 ms; 12,162 shapes | 36.9 ms / 41.7 ms; 223 shapes, including 40 spectral shapes |

The structural spectral reduction is established; ordinary scrolling speed is
**not** accepted as improved. In particular, the final horizontal tail is worse
than this turn's initial observation. The earlier vertical fixture did not move
the native controls and is not an equivalent whole-workspace comparison. Final
CPU sampling still shows React development element creation, store selectors,
observer traversal and browser work. Do not interpret these measurements as
native Release performance or audio headroom. An off-screen DOM containment
experiment did not improve the diagnostic and was removed; track-control DOM,
focus and sorting behavior remain intact.

Final fixture preserves the tracks array across meter updates, causes no
Timeline/App/control rerenders on clock ticks, and makes 136 waveform requests
over the sequence. The one-hour spectral probe remains bounded to its viewport.
Unique-media/MIDI-heavy stress, native production traces, sustained memory growth
and real playback/recording while scrolling remain open. Production profiling
must distinguish selector/control-DOM costs from the development observer before
undertaking broader row virtualization.

### Verification and reproduction

The [dated testing entry](testing.md#large-session-scrolling-follow-up-november-14-2026)
records final tests/builds. New browser checks cover waveform identity/translation,
gain and drag Undo, hit selection, wheel axes, native/canvas alignment, long-clip
bounds, invalid-offset clamping and document shrink. Renderer checks cover trimmed
44.1 kHz stereo data, fades/gain, a tile beginning inside a clip, spectral scale/pan/
dB floor and exact solid/dashed grid pixels against individual Konva lines.
Existing meter, compact geometry, keyboard and document-retirement checks remain.

After installing the fixture with `tools/large-session-browser-review.js`, run
`tools/large-session-scrolling-behavior-review.js`,
`tools/large-session-spectral-review.js` (diagnostic timing),
`tools/timeline-artwork-parity-review.js`, then
`tools/large-session-behavior-review.js` (retires the fixture). The optional
`tools/large-session-scroll-cpu-review.js` profiles both scroll axes; run it after
fresh fixture installation, before the behavior scripts. Do not overlap timing
with builds/tests. Final local evidence lives in
`output/review/timeline-scrolling-20261114/`: `baseline.log`, `spectral-before.log`,
`final-accepted.log`, `spectral-accepted.log`, `cpu-final.log`,
`scrolling-behavior-final.log`, `artwork-parity-final.log`, `behavior-final.log`
and the test/build/integrity reports. `final-3.log` overlaps the frontend tests and
is excluded; other numbered runs are implementation diagnostics. The initial
long-clip test's simulated source ended at ten minutes; the fixture now supplies
two hours and clamps empty requests. That fixture error did not change product
code or qualify native long-media playback.

## Packaged waveform scrolling — November 14, 2026

This follow-up profiles the Windows **Release executable's packaged WebView2**,
using production React and native `.ospeaks` queries. It does not use Vite,
simulated peaks or the development render observer. The repeatable fixture has
256 tracks, 32,768 short trimmed clips, eight real 48 kHz stereo WAV paths and a
1440×1000 viewport with the mixer open. It is a synthetic frontend arrangement,
not a 256-track native playback graph or the user's shared project.

Implemented after inspecting the production CPU profile:

- Track headers, sortable rows and mixer strips share their unchanged store
  field projections. Every consumer retains `useShallow`; prop-dependent and
  per-track automation selectors remain independent. Selection, control edits,
  project replacement and Undo invalidate the appropriate projection.
- Take-comp and warp command availability share a primary audio-clip lookup.
  An empty selection no longer scans every clip on each scroll update.
- Scrollbar thumb sizing uses the existing resize observation instead of
  forcing a layout measurement on each render. Resizing and dragging remain
  checked at 480, 900 and 1440 pixels.
- Boundary waveform tiles omit empty bins before trimmed source audio, keep
  the original source peak grid and exact trim bounds, and cap requested trailing
  bins. Interior tiles remain shared; panning does not change a boundary key.
  Native stereo peaks match the retained slice of the old request exactly.
- Queued requests still cancel when their viewport is obsolete. Completed
  source tiles remain reusable across pans and zooms, within the existing 32 MiB
  frontend payload budget. Project identity and source-generation checks still
  reject retired data before both staging and publication. Previously, changing
  the viewport discarded valid responses and repeatedly requested them again.

### Production profile and remaining work

All timings are **diagnostic_only**, with the audio device explicitly disabled.
The accepted before/after comparison excludes startup-overlay runs. Each pass
contains 48 direct viewport updates per axis; separate wheel checks confirm real
input movement and matching native track-control offsets.

The initial clean baseline had horizontal median 24.4–25.4 ms / p95 30.7 ms,
vertical median 25.5–27.5 ms / p95 31.4–34.3 ms, and synchronous scroll dispatch
around 4.3–4.8 ms. After the changes, warmed horizontal passes are around 19 ms,
dispatch around 2 ms, and repeated horizontal passes issue **zero** peak queries
instead of 191–192. The final numeric report and checks are linked in the
[dated verification](testing.md#packaged-waveform-scrolling-november-14-2026).

These results do **not** establish universal 60 fps: vertical direct-update work
still exceeds one 16.7 ms frame, and React/Konva reconciliation, event-handler
updates, geometry and browser rendering remain visible in sampling. Wheel RAF
intervals are scheduling observations, not proof that every input was presented
within a frame. Next profile unique-media/MIDI-heavy content and sustained
sessions; use browser rendering traces to separate visible-canvas updates from
remaining control subscriptions before considering broader virtualization.
Preserve focus, sorting, native scroll alignment and ordinary Undo.

**Not asserted:** installed/signed package behavior, physical playback or
recording while scrolling, audio continuity, sustained memory growth, subjective
audio and other platforms. The separate 96 kHz/16-sample deadline qualification
remains **pending**, as requested.

### Reproduction

After building the frontend and Release app, run
`./tools/run-packaged-scrolling-review.ps1 -Output output/review/packaged-scroll`.
The explicit `--ui-performance-review` launch forces packaged UI and an offline
audio device, with a five-minute diagnostic lifetime. The wrapper requires a
free debugging port, uses a separate browser profile, and owns/cleans its child
process tree. It closes recovery reminders with **Later**; it does not restore,
import or dismiss user recovery items. No user project is opened or saved.

`tools/packaged-scrolling-review.mjs` records the executable and entry-asset
hashes, startup/device diagnostics, timing runs, CPU samples and actual wheel
movement. `tools/packaged-scrolling-behavior.mjs` checks controls, Undo, resize,
trimmed native peaks and delayed document-retirement responses after timing.
Do not overlap measurements with builds/tests. Local evidence is under
`output/review/packaged-scrolling-20261114/`; this mode is a UI diagnostic, not an
audio deadline test or a release qualification shortcut.

## Packaged vertical rendering — November 14, 2026

The next review uses the same production WebView/native-peak fixture, with the
audio device disabled. In addition to JavaScript sampling, it records browser
rendering traces and separately instruments Konva scene/hit drawing. The
instrumented pass alternates 10-pixel movements and 100-pixel row jumps. Ordinary
timings run without that instrumentation. `-VerticalProfile` positions the pointer
over the timeline before timing so hover hit-testing is exercised consistently.

The main measured bottleneck was **browser pointer hit-testing**, not repeated
waveform decoding or forced layout. Each positioned track-control row previously
participated in the surrounding stacking context. The browser walked that large
stack during scrolling even when the pointer was over the adjacent timeline.
The control panel now isolates its stacking context. Controls remain mounted,
focusable and sortable; there is no row virtualization or pointer disabling.
The drag preview is portalled to the document body so it can still appear above
adjacent panes. Context menus and other existing portals retain their behavior.

Two meter costs are also addressed:

- Channel meters share their host's visibility observation instead of observing
  the same area again for each canvas. Standalone meters retain their own
  observer. Hidden meters still avoid hot-level subscriptions and resume using
  current retained values when revealed.
- Settled silent meters retain their last canvas without a continuous RAF loop.
  New audio/MIDI/clip status, display settings, reset, resize and visibility wake
  drawing. Active input and visible RMS/peak decay keep the existing cadence;
  the change does not alter backend audio processing or meter calibration.

A same-process isolation experiment reduced aggregate `HitTest` duration from
426.6 to 7.4 ms over the same vertical sweep. The final trace, timing comparison
and checks are recorded in the [dated verification](testing.md#packaged-vertical-rendering-november-14-2026).
All timing is **diagnostic_only**. In particular, next-RAF timing and wheel RAF
cadence are not input-to-presentation latency measurements or a universal 60 fps
qualification.

Run `./tools/run-packaged-scrolling-review.ps1 -VerticalProfile` after frontend
and Release builds. It saves `vertical-trace.json`, `vertical-profile.json`,
`timing.json`, CPU sampling and interaction checks. The optional `-TimingOnly`
mode explicitly records that behavior checks were not run; use it only for a
controlled comparison, never as a substitute for the full verification run.
The new checks cover stopped-meter drawing, retained focus, context menus,
cross-pane drag preview, cancelled/undoable sorting, and audio/MIDI meter reveal.

Remaining work: visible React/Konva reconciliation and browser painting still
consume time; profile heavier unique-source and MIDI arrangements and sustained
sessions before a broader rendering refactor. Installed packages, hardware
playback/recording while scrolling, long-duration memory, listening and other
platforms remain unqualified. The separate **96 kHz/16-sample deadline gate stays
pending** at the user's request.


## Packaged unique-media and MIDI sessions — November 14, 2026

This follow-up replaces the eight-alias waveform fixture with 1,024 independent
PCM WAV files (mixed mono/stereo and 44.1/48 kHz), used by 32,768 clips on 256
tracks. The bounded tour requests 742 distinct sources. A separate 256-track MIDI
arrangement contains 4,096 clips and 1,048,576 events in distinct clip arrays.
These are synthetic frontend arrangements in the Release WebView, with native
waveform queries and the audio device disabled. They do not create an equivalent
256-track native playback graph or qualify physical storage/audio throughput.

Measured costs and changes:

- During the distinct-source tour, missing waveform tiles caused each visible
  clip to search the entire retained tile cache for fallback data. A per-source
  index now restricts the search to the clip's own file. It shares existing
  payloads and is replaced with the cache, preserving eviction, source bounds,
  source generations and document retirement.
- Native peak-ready notifications immediately retire the source generation, but
  cache invalidation and visual refresh are now combined once per animation
  frame. A burst of completed files no longer clones the cache and refreshes
  the timeline separately for every notification.
- MIDI clips repeatedly parsed unchanged events to infer their source loop
  length during scrolling. The existing weak, clip-identity preview cache now
  retains that length alongside the rendered events. Replacement clips, edits
  and Undo naturally invalidate or recall the correct preview.
- Sampled MIDI preview notes are painted in one noninteractive canvas shape per
  clip, retaining individual-note alpha, pitch/time geometry and the existing
  clip hit target. The note index, visible-window sampling and recording pitch
  band are unchanged; there is no change to MIDI playback or serialization.

The cold unique-source tour reduces measured JavaScript work from 2.696 to
1.332 seconds and total browser task time from 4.636 to 3.309 seconds. The tour's
two-RAF p95 falls from 39.0 to 30.3 ms. This does not imply all scrolling is faster:
the first ordinary vertical pass remains about 24.8 ms median, and warmed
vertical passes remain about 17 ms. New waveform generation and visible canvas
work still cost time. The [verification record](testing.md#packaged-unique-media-and-midi-sessions-november-14-2026)
contains exact runs, checks and the MIDI comparison. A second cold unique-source
run records 1.405 seconds of JavaScript and 3.349 seconds of total task time;
its two-RAF p95 is 37.2 ms, showing the remaining scheduling variability.
The MIDI comparison reduces warmed vertical median from 18.5–18.7 to 16.6 ms
and end-tour canvas shapes from 778 to 220; raster, loop/trim, selection and Undo
checks pass.

Reproduce after frontend and Release builds with
`./tools/run-packaged-scrolling-review.ps1 -SessionFixture unique -Output output/review/unique-review`
or `-SessionFixture midi` with a separate output directory. Unique mode generates
fixture media beside that output and removes only those generated WAVs' exact
`.ospeaks` sidecars before each run. This makes native peak caches cold; it does
not flush Windows filesystem caches. Timing passes precede behavior checks.
CPU profiles cover initial installation, ordinary scrolling and a 32-position
all-track tour. No build or other task-owned test is run alongside measurement.

**Remaining / not asserted:** sustained memory retention and cache turnover,
very long/dense individual MIDI clips, mixed audio/MIDI arrangements under live
playback/recording, physical source/decoder pressure, installed distributions,
other platforms and user listening. Browser heap samples include uncontrolled
GC and are not proof of a memory reduction. All timings are **diagnostic_only**;
the separate **96 kHz/16-sample deadline qualification stays pending**.


## Sustained mixed-session cache retention — November 14, 2026

The packaged follow-up uses 256 alternating audio/MIDI tracks, 16,384 audio
clips, 2,048 MIDI clips and 1,048,576 source MIDI events, with 1,024 independent
PCM files. Three full timeline sweeps revisit the same document at high waveform
resolution. A separate hot-source pass revisits the first source while enough
other files arrive to force eviction. Memory checkpoints explicitly collect
JavaScript garbage before measuring retained heap; allocation samples identify
which preview paths retain data. This is an offline-device UI arrangement, not
an equivalent native playback graph or a physical storage benchmark.

The earlier weak-key MIDI preview cache retained every visited clip's expanded
events because the open document kept all those clips alive. The baseline held
1,093,632 projected events after its first sweep, and retained them on subsequent
sweeps. This was excessive document-sized caching, not continuing unbounded
growth in that fixed fixture. Historical completed previews now share a cache
limited to 128 entries and 65,536 projected events. A mounted visible clip owns
its index independently, so a preview larger than the history budget is prepared
once while visible and released on unmount rather than reparsed for every pan.
Immutable edits and document epochs invalidate that working view. Loop-length
memoization retains only a number per immutable clip, not its expanded events.
Live recording indices retire when their track/generation leaves the current
recording preview; completed takes do not occupy that recording cache.

The old waveform eviction order reflected arrival time rather than use. Cache
hits and fallback display now refresh recency, protecting frequently revisited
tiles under insertion pressure. The 32 MiB estimate also now accounts for nested
peak/channel objects, arrays and references at twice the earlier per-peak weight.
Allocation sampling showed that the earlier scalar-oriented estimate substantially
understated JavaScript retention. The revised number remains an estimate, not a
limit on total browser memory. Joined windows share peak objects and continue to
retire on source invalidation/eviction; native peak and playback budgets remain
separate and unchanged.

See the [dated verification](testing.md#sustained-mixed-session-cache-retention-november-14-2026)
for exact heap measurements, cache counts, eviction and document-retirement
checks. After the third sweep, retained JavaScript heap falls from 257.5 to
150.9 MB (decimal), and the hot-source re-query disappears. Evicted previews
require reconstruction; full-sweep wall time rises from roughly 47 to 48–51
seconds. This pass improves memory retention without claiming faster scrolling. Reproduce with `./tools/run-packaged-scrolling-review.ps1 -SessionFixture mixed`
and a separate output directory after frontend/Release builds. The optional
`-RetiredHeap` runs a short cache-turnover/reset probe and writes a heap snapshot; it does
not replace the sustained sweeps. The wrapper owns its app/browser process tree,
uses native packaged assets, and leaves audio devices and user projects alone.

**Remaining:** multi-hour and repeated native-project/media lifecycle testing,
compressed/network/removable sources, total native playback/plugin memory,
physical simultaneous playback/recording, and cross-platform behavior. Very
large visible MIDI clips can still have a substantial initial preparation cost;
the history budget does not limit the source document or currently mounted work.
Heap checkpoints and timings are **diagnostic_only**, not audio or frame-deadline
qualification. **96 kHz/16-sample qualification remains pending.**

## Multi-hour mixed-session lifecycle — November 14, 2026

The next packaged review found a separate closed-document retention problem.
Even after derived caches cleared, a queued functional timeline-refresh update
kept its waveform-request scope reachable through React's update queue. That
scope held the complete store snapshot, including the closed project's million
source MIDI events. The initial reset probe retained the old track array and
104.9 MB of JavaScript heap after collection. Its heap snapshot records the strong
path through the timeline hook's `baseQueue`, update action and request context.

Timeline refresh now dispatches without an action to a module-owned reducer;
React's retained update no longer contains a render/request closure. Waveform
requests capture only zoom and scroll coordinates, and delayed retries also
check the document epoch before attempting to refresh. No project data or Undo
behavior changes. Three fresh-document reset probes release the old track arrays;
their post-GC heap readings are 15.3, 16.2 and 49.7 MB. The last reading illustrates
that collectible project data does not imply immediate release of every browser
allocation or React alternate view.

An opening-minute allocation sample also identified duplicate note pairing:
inferred MIDI loop length and visible-event projection each parsed the same
source. They now share one local analysis per projection. The analysis is not
cached across documents or added to the historical preview budget. Existing
event ordering, loop/trim boundaries and MIDI effect semantics are preserved.

`tools/run-packaged-scrolling-review.ps1 -SessionFixture mixed -MemorySoakMinutes 120`
uses real elapsed time, continuously visiting timeline positions and recreating
the same-sized mixed fixture every 20 minutes. It observes ordinary GC between
five-minute forced-GC checkpoints, captures DOM/cache/queue counts and samples
private committed bytes for the owned native app and WebView process tree.
Request diagnostics retain only 256 records; counters track cumulative traffic.
Old source arrays are checked with weak references after the two-second retry
window. A failed retirement writes a heap snapshot for the included inspection
tool. This tests frontend document lifecycle and real native PCM waveform reads;
it does not construct an equivalent native playback/recording graph or load FX.

The completed run covers 120.12 minutes, 103,888 navigation positions, five
mid-run project replacements and final document retirement. All six old track
arrays become collectible; all 15 endurance assertions pass with zero frontend
errors and zero audio-device starts/callbacks. Active post-GC JS heap stays at
149.0–150.0 MB; returning to the initial viewport ends at 151.6 MB. The owned
native host stays at 130.6–135.0 MB private bytes, while the combined app/WebView
process tree varies between 978 and 1,238 MB at active checkpoints. The final
document retirement leaves 50.6 MB JS heap and empty derived caches/queues.
See [testing](testing.md#multi-hour-mixed-session-lifecycle-november-14-2026)
for evidence and limits. This closes the two-hour offline-device UI fixture's
endurance check, not unrestricted session-capacity qualification.

Transient allocation remains substantial: unforced minute samples reach
1,466.6 MB JS heap. The opening-minute sampled allocation attributed to note
pairing falls from about 1,289 to 743 MB after sharing analysis, but these are
sampling diagnostics, not exact allocation totals or a frame-time comparison.
Packed peak decoding, waveform geometry and store selection remain churn sites
for future targeted work. A retained-cache budget cannot cap temporary objects,
visible document data, native graphics or plugin memory.
Process-private bytes include allocator/browser caches and are diagnostic, not
an additive measurement of physical RAM. Physical playback/recording, plugins,
compressed/network media and cross-platform qualification remain open.
**96 kHz/16-sample deadline qualification remains pending.**

## Temporary allocations in mixed sessions — November 15, 2026

The timeline now requests compact waveform storage from the existing validated
packed bridge. Peak samples remain interleaved Float32 buffers instead of being
expanded into a peak object, channel array and channel objects for every bin.
Other bridge consumers keep their object-array interface and legacy fallback.
Joined windows reference source tiles without copying sample payloads; eviction
and source replacement invalidate those views. The same 32 MiB accounting budget
counts complete backing buffers plus metadata, or the conservative legacy object
estimate. It does not limit the whole renderer or application.

Waveform polygons allocate their visible point array once instead of growing it.
MIDI pairing uses numeric keys for untagged notes and one packed successor table
across release queues. Source-order matching, explicit pair IDs, channel
wildcards and equal-time ordering are preserved. The app layout reuses its
unchanged 89-field store projection through `useShallow`; the shared projection
helper no longer creates a comparison closure per update.

Retirement checks exposed two additional retained references. An old React/Konva
event-handler closure kept an immutable waveform-cache snapshot alive after the
visible cache emptied. The timeline now owns stable, clearable payload/index
maps and publishes changes through a revision notification. A retained command
list also pinned a closed tracks array through its project-extent availability
memo. Selection, primary-audio, extent and boundary memos now use weak single-entry
ownership, which also bounds derived data while Undo owns older source arrays.
Neither fix changes project data, audio rendering, playback routes or history.

The fixed-work packaged review visits exactly 688 positions per pass, twice,
in a 256-track mixed fixture: 16,384 audio clips, 2,048 MIDI clips, 1,048,576 source
events and 1,024 independent PCM files. Sampling includes objects already
collected by GC, at a 131,072-byte interval. The audio device stays closed.

| Diagnostic | Baseline pass 1 / 2 | Final pass 1 / 2 |
| --- | --- | --- |
| Sampled allocation traffic, decimal GB | 4.818 / 4.203 | 4.206 / 3.148 |
| Post-GC JavaScript heap, decimal MB | 149.89 / 151.08 | 118.35 / 117.87 |
| Final backing storage, decimal MB | Not captured in baseline | 22.74 / 22.74 |
| Native waveform requests during the pass | 2,928 / 1,955 | 2,042 / 0 |

Sampled allocation traffic is about 13% lower on the first pass and 25% lower on
the second. All 1,024 compact tiles fit in 18.78 MB of cache accounting, where
the baseline retained 178 object tiles near 32 MiB. JS heap excludes backing
storage; these figures are not the same reduction in total RAM or a frame-rate
benchmark. The approximately 46–47-second passes include deliberate waits and
profiler overhead.

The final retirement regression deliberately retains a real command list with
all four availability memos populated. Its old tracks array and a representative
waveform backing buffer both become collectible, derived caches/queue empty,
and JS heap/backing storage return to 15.64/3.86 MB. All five fixed-work assertions
pass. Earlier failures and their heap graphs are preserved; see
[verification and remaining limits](testing.md#mixed-session-temporary-allocations-november-15-2026)
for the final repeated-retirement and packaged behavior results. The earlier
two-hour run belongs to the preceding frontend, not this increment.

The final six-minute follow-up completes 5,203 positions and three retirements
with all 12 stronger assertions passing. Each retired JS heap is 15.06–15.82 MB
and backing storage returns to about 3.86 MB, while populated command lists remain
alive. Final loaded heap/backing storage is 117.67/22.75 MB. Unforced samples
still reach 497.18 MB; these are bounded-run diagnostics, not unrestricted memory
or duration qualification. All 70 final packaged assertions pass with no frontend
errors or audio-device starts/callbacks.

The subsequent MIDI projection/selection follow-up is recorded below. Geometry
and browser allocations remain. Larger/changing working sets, full native playback/FX graphs, physical
simultaneous recording, compressed/network media and other platforms remain open.
**96 kHz/16-sample deadline qualification remains pending.**

## MIDI projection and store selections — November 15, 2026

This follow-up targets the remaining MIDI and subscription allocation sites in
the Windows Release packaged mixed fixture. Note matching now produces one
compact source-index table. Editor consumers still build their full note objects;
preview projection avoids those objects and their generated identities. A shared
visitor preserves the existing loop, trim, chance, velocity and event-order policy
for both full playback/export events and minimal thumbnail events. Controllers
still count toward the 128-entry / 65,536-event preview budget even when they
cannot draw a note. No extra document-wide cache is introduced.

Thumbnail indexing keeps a numeric pending-note slot for ordinary notes and uses
queues only for overlapping same-channel/pitch notes. It compacts consumed queue
prefixes in place during continuous overlap and updates each affected visibility
block once per event batch. Recording appends retain held notes and FIFO release
behavior. Matching also reuses its selection callback rather than allocating it
for every onset.

A separate post-profile selection census attributes repeated object comparisons
to track meters, name editors, MIDI routing controls and the timeline. These now
return unchanged selections before `useShallow` runs. Meter selection ownership
survives visibility and track changes: recreating an equal idle result causes
`useShallow` to keep its older object and repeat comparisons on every later tick.
The other controls still observe data/action replacements, and timeline lock
flags still follow both global and per-category locking.

The frozen pre-change MIDI projection oracle covers randomized unsorted and
overlapping events, explicit identities, channel wildcards, muted notes, chance,
velocity variance, expression, equal-time order, inferred/explicit loops and
source trims. Full event output and sampled thumbnail geometry agree. Tests also
cover FIFO recording appends, bounded consumed-queue storage, cache budgets,
selection identity through idle reveal, track replacement/removal and Undo.

The same 256-track, 16,384-audio-clip / 2,048-MIDI-clip fixture contains 1,048,576
MIDI source events and 1,024 independent PCM files. The fixed test visits 688
positions twice with native peaks and the audio device disabled. Allocation
sampling includes freed objects at a 131,072-byte interval.

| Diagnostic | This follow-up's baseline pass 1 / 2 | Final pass 1 / 2 |
| --- | --- | --- |
| Sampled allocation traffic, decimal GB | 4.172 / 3.197 | 2.638 / 1.802 |
| Post-GC JavaScript heap, decimal MB | 117.49 / 117.67 | 115.54 / 115.57 |
| Backing storage, decimal MB | 22.77 / 22.81 | 22.74 / 22.81 |
| Native peak requests during the pass | 2,039 / 3 | 2,039 / 4 |

**Diagnostic only:** sampled traffic falls about 37% / 44%. The baseline repeat
records 4.145 / 3.149 GB, supporting the same direction. The final 47.7-second
passes include deliberate waits and profiling overhead; they are not a speed or
frame-rate benchmark. Peak residency and the event budget are unchanged, and
this is not the same percentage reduction in total application RAM.

The separate 43-position census previously counted 37,522 / 39,424 meter,
37,376 name-editor and 18,688 MIDI-routing object-entry comparisons. Those
unchanged selections produce no such entries in the final census. This does
not claim zero allocations while meter values or track data actually change.
The first candidate still repeated idle-meter comparisons after visibility
changes; the final selector lifetime correction closes that observed issue.

All five fixed-work assertions pass. With a populated command list kept alive,
the closed source array and representative waveform buffer become collectible;
derived caches and queue empty. Retired JS heap/backing storage return to
14.94 / 3.86 MB. See [current verification](testing.md#midi-projection-and-store-selections-november-15-2026)
for packaged behavior and sustained-retirement results.

The final six-minute follow-up runs 6.13 minutes and 5,117 positions, with all
12 assertions passing across three document retirements. Retired JS heap stays
at 15.74-16.10 MB and backing storage returns to about 3.86 MB. Final loaded
heap/backing storage is 115.15/22.73 MB. Unforced heap samples span
157.46-265.78 MB; this bounded run does not establish unrestricted stability.

All 72 final packaged assertions pass, including meter reveal, MIDI routing,
control/clip Undo, source invalidation and bounded repeated retirement.

Remaining measured allocations include waveform point generation, timeline hit
maps, MIDI release-queue construction and browser/React/Konva work. Larger
individual MIDI clips, changing working sets, multi-hour final-build runs, full
native playback/plugin graphs, physical capture and other platforms remain
separate qualification. **96 kHz/16-sample deadline qualification stays pending.**


## Waveform geometry, hit queries and browser allocations — November 15, 2026

This follow-up profiles the preceding packaged frontend before changing code.
Allocation stacks identify ordinary waveform arrays and numeric peak reads,
repeated split-command interval queries during mixer synchronization, eager clip
hit rectangles, and Konva drawing/event bookkeeping. The allocation summarizer
now records mapped stacks as well as direct and nearest-application totals.

Ordinary waveforms retain one double-precision Y coordinate per polygon vertex;
the forward/reverse X grids are implicit. This halves the numeric slots for a
complete visible span without reducing precision or transferring the same data
to an unreported backing buffer. A scalar range reader aggregates both channel
extrema together and reuses its joined-tile position. Fractional span bounds keep
independent forward/reverse grids; missing channels, source alignment, fades,
crossfade layers, gain and vertical offsets retain their drawing behavior. Only
mounted waveforms own this geometry; there is no additional historical cache.

`TimelineClipHitIndex` keeps the committed viewport and creates a hit only on
pointer demand. The existing weak interval index finds candidates without a
sorted result array, with pixel-space edge checks and the same last-painted
track/MIDI/audio precedence. The owner clears on unmount and updates after
viewport, row-height and document changes. Split-at-playhead availability uses a
weak, one-entry document memo keyed by time and selection; global/item locks
remain immediate guards. Source edits, freezing, removal and Undo invalidate it.

Single-fill or single-stroke timeline shapes with no shadow skip Konva's
redundant buffer-eligibility work. Transparent combined fill/stroke and shadow
artwork retains its existing behavior. No vendor dependency was patched and
interactive handlers were not replaced with speculative wrappers.

The same device-free Windows Release workload visits 688 positions twice across
256 tracks, 1,024 PCM sources, 16,384 audio clips, 2,048 MIDI clips and 1,048,576
source events. Sampling includes freed objects at a 131,072-byte interval.

| Diagnostic | Fresh baseline pass 1 / 2 | Final pass 1 / 2 |
| --- | --- | --- |
| Sampled allocation traffic, decimal GB | 2.602 / 1.871 | 2.241 / 1.449 |
| Post-GC JavaScript heap, decimal MB | 116.32 / 116.41 | 115.81 / 116.21 |
| Backing storage, decimal MB | 22.74 / 22.74 | 22.56 / 22.82 |
| Native peak requests during the pass | 2,040 / 0 | 2,026 / 14 |

**Diagnostic only:** sampled traffic falls about 14% / 23%. Both runs make 2,040
peak requests across the two passes; completion timing changes their division.
The final passes take 46.7 / 46.6 seconds including waits and profiling. These
are not exact allocation totals, RAM savings, frame-rate or deadline claims.
In the second-pass samples, interval-query construction falls from about
104 MB to 1.4 MB, and Konva listener registration from 59 MB to 26 MB. Ordinary
waveform construction remains a measured cost after compacting its geometry.

**Pass:** all five fixed-work assertions and 3,793 frontend tests pass. A frozen
pre-change waveform renderer supplies independent coordinate checks for stereo,
44.1/48/96 kHz sources, fractional spans, tile gaps, all fade shapes, crossfade
layers and display gains. Hit queries match the old rectangle-map reference at
inclusive edges, overlaps, edits, row/viewport changes and Undo. Unrelated
scroll updates do not enumerate clip hit geometry or repeat split availability.
The packaged browser compares actual waveform pixels with Konva's previous Line
path at fractional translation and compares complete timeline layers with the
simple-shape flags restored; both are exact matches in this fixture.

All five command-availability memos are populated while the registry survives
project closure. The old tracks array and a representative waveform buffer are
collectible, caches and queue empty, and retired heap/backing storage return to
15.54 / 3.87 MB. The latest hit-view owner therefore does not retain the retired
project. See [verification](testing.md#waveform-geometry-hit-queries-and-browser-allocations-november-15-2026)
for sustained and functional checks of this exact frontend.

The sustained follow-up completes 6.10 minutes of navigation and 5,203 positions
(6.33 minutes including teardown), with all 12 assertions passing across three
project closures. Retired JS heap is 15.83–16.22 MB and backing storage about
3.86 MB. Unforced heap samples span 155.61–254.60 MB. Combined app/WebView
private bytes at the three closures are 801 / 800 / 865 MB; these include native
and browser residency and do not establish a total-RAM ceiling or multi-hour
stability. Final loaded heap/backing storage is 114.92 / 22.74 MB.

All 74 final packaged assertions pass on this frontend, including mixed,
shared-source, MIDI-heavy and unique-media behavior, with no frontend errors.

Remaining samples include waveform geometry construction, MIDI projection and
preview queues, unchanged-selector wrappers, launcher synchronization and Konva
node/property/event work. Future work should isolate these call stacks before
adding caches or changing event lifetimes. Larger individual MIDI clips,
changing working sets, multi-hour final-build memory, full native graphs,
physical capture and other platforms remain separate qualification. The earlier
two-hour run predates this frontend. **96 kHz/16-sample deadline qualification
stays pending; no deadline or hardware-device test was run.**


## Selectors, launcher synchronization and Konva — November 15, 2026

A fresh packaged profile identifies three related costs: unchanged native launcher
polls publish fresh runtime objects and wake store subscribers, UI projections
allocate candidate objects before shallow comparison, and ordinary clip artwork
creates multiple Konva nodes with their own caches and listener bookkeeping.

The launcher controller now reconciles every slot status field and all provided
runtime fields. Equal slots retain identity; an identical status publishes
nothing. Changed positions, queued stops, slot errors, capture flags/identity/
rows/overflow, readiness and recovery still publish at the existing polling rate.
Local capture ownership and launch-pending fields remain intact when omitted by
the native snapshot. Disposal also refuses later update calls. This does not
change native launch scheduling or stop a performance when its panel closes.

Mounted toolbar, mixer, transport, metronome and launcher-sync projections now
retain only their selected values and allocate a replacement only when one
changes. Nested transport fields and derived loading flags stay observable, and
`useShallow` remains at each subscription boundary. Owners are component-local,
so an unmounted control does not create a new global document-retention cache.
Detached-action dependency scanning avoids building the full store-key array;
boundary navigation uses a direct scan instead of copying/filtering/sorting an
already retained boundary list. Empty track selection returns before constructing
a complete track map. These paths preserve automatic dependency discovery,
selection fallbacks, unsorted/invalid boundary handling and Undo behavior.

`TimelineClipDecoration` combines each ordinary audio background/highlight into
one noninteractive shape, and each MIDI border/end-cap group into one. It uses
the pinned Konva rounded-rectangle path with direct fill/stroke drawing, avoiding
separate nodes and their fill/stroke eligibility bookkeeping. Text, source
waveforms, MIDI previews, real hit surfaces and edit handles retain their
existing paint/event order. No Konva/React/Zustand dependency was patched.

**Pass:** 3,801 frontend tests in 306 files, plus packaged pixel comparisons
against the preceding independent Rect artwork across narrow widths, fractional
translation, selected/muted states, small heights and parent opacity. Existing
focus, drag/sort, selection, route replacement and Undo checks pass. The new
launcher tests cover unchanged populated stopped slots, every status field,
reordering/removal/addition, retained local ownership, status recovery and
disposal, alongside the existing stale preparation and project-replacement tests.

The fixed test uses the same 256-track mixed fixture, 1,024 independent PCM
files, 16,384 audio clips, 2,048 MIDI clips and 1,048,576 MIDI source events.
Each pass visits 688 positions; allocation sampling includes freed objects at a
131,072-byte interval. The fresh, fully checked baseline is `baseline-focused`.
An earlier baseline completed both measured passes but failed its post-profile
command-retirement probe because the timeline did not own shortcut focus. The
harness now focuses the real timeline region before that probe; assertions were
not weakened. This focus change occurs after allocation sampling.

| Diagnostic | Baseline pass 1 / 2 | Final pass 1 / 2 |
| --- | --- | --- |
| Sampled allocation traffic, decimal GB | 2.235 / 1.445 | 1.952 / 1.188 |
| Post-GC JavaScript heap, decimal MB | 115.32 / 115.73 | 115.80 / 115.93 |
| Backing storage, decimal MB | 22.61 / 22.82 | 22.75 / 22.75 |
| Native peak requests during the pass | 2,032 / 11 | 2,041 / 0 |

**Diagnostic only:** sampled traffic falls about 13% / 18%. Retained heap is
roughly unchanged; these are not total-RAM savings or exact allocation counts.
The final 46.3 / 46.6-second passes include waits and profiler overhead, so they
are not a frame-rate or audio deadline benchmark. Peak-request variation is not
claimed as a cache-policy improvement.

The separate selection census no longer records object-entry comparisons for
the unchanged toolbar, mixer, transport, metronome and launcher-sync projections
(previously 146 each). This is not zero allocation when those controls change.
In second-pass samples, the launcher publication stack falls from about 79 MB
to no samples, and boundary resolution from about 45 MB to 3.7 MB. Konva shape
construction falls from about 54 MB to 40 MB. Text/interactive-node bookkeeping,
React/store updates, waveform construction and MIDI projection still allocate.

**Pass:** all six final fixed-work assertions. Six real native status polls in
650 ms produce zero launcher store publications. The retired tracks array and
representative waveform backing buffer are collectible with populated command
registries retained; caches/queue empty and retired heap/backing storage return
to 15.53 / 3.87 MB. Native telemetry reports zero device starts/callbacks.

The sustained follow-up passes all 12 assertions over 6.10 minutes of mixed
navigation and 5,203 positions (6.33 minutes including teardown), across three
project retirements with populated command registries retained. Retired JS heap
is 15.90 / 16.28 / 16.28 MB and backing storage about 3.87 MB. Final loaded
heap/backing storage is 115.11 / 22.74 MB; unforced heap samples span
143.34–202.76 MB. Combined app/WebView private bytes at retirement are
772 / 793 / 846 MB. Browser/native residency remains a separate longer-run
qualification; this bounded result does not establish a total-RAM ceiling.

See [current verification](testing.md#selectors-launcher-synchronization-and-konva-november-15-2026)
for the fixed allocation comparison, sustained retirement and final build identity.
All 77 assertions across the six final packaged runs pass, including shared,
unique-media, MIDI and mixed-session behavior. Release/Debug assets match the
tested frontend, and owned review apps and servers are stopped.
The November 15 diagnostics exercised the packaged Windows UI with real peaks
and the audio device disabled. The November 18 run below extends mixed-session
cache and document-retirement coverage to two hours on the final candidate.

## Two-hour Windows candidate endurance, November 18, 2026

**Pass for mixed-session timeline navigation and cache retirement.** The private
Windows 0.1.10 Release completed two hours of navigation, 120.14 elapsed minutes
including final sampling and retirement. The harness visited 99,459 positions
across 256 tracks, 16,384 audio clips from 1,024 independent PCM files and
2,048 MIDI clips holding 1,048,576 events. It closed and recreated the project
approximately every 20 minutes, with six retirements including the final close.
All 21 checks passed. The 131 samples were at most 63 seconds apart. The
WebView reported zero application errors. The owned app exited and released
the review port. [Packaged test runner](../tools/run-packaged-scrolling-review.ps1)

Waveform payload accounting peaked at 17.91 MiB of the 32 MiB budget. The MIDI
preview cache peaked at 65,148 events and 122 clips, within the limits of 65,536
and 128. All 7,170 waveform requests completed, with up to four outstanding.
There were no queued requests at the sampled checkpoints. On every retirement,
the derived caches and queue emptied and both the old tracks array and the
sampled waveform backing buffer became collectible while action registries
remained populated. [Run results](../output/review/dubbing-endurance/two-hours-a5e7d2d2/result.json)

| Retained memory, decimal MB | First loaded | Final loaded | First retired | Final retired |
| --- | ---: | ---: | ---: | ---: |
| JavaScript heap after collection | 107.37 | 116.19 | 16.05 | 17.01 |
| JavaScript backing storage | 4.37 | 22.89 | 4.01 | 4.01 |
| Native OpenStudio private bytes | 101.27 | 134.86 | 130.74 | 132.26 |
| Combined app and WebView process-tree private bytes | 1,155.03 | 1,182.22 | 800.29 | 914.58 |
| Combined process working sets, including shared pages counted per process | 1,134.90 | 1,217.52 | 853.88 | 897.57 |

The first loaded sample preceded navigation. After the first five minutes of
scrolling the collected heap was 114.39 MB and backing storage was 22.89 MB.
Across all six retirements the heap ranged from 16.05 to 17.16 MB and backing
storage stayed at 4.01 MB. Process-tree private bytes rose by 114.29 MB between
the first and last retirement. The observed WebView GPU process rose by 92.19 MB
and its renderer by 17.51 MB. These process counters leave the underlying
allocation lifetime unresolved. Longer process residency, changing working
sets, active playback/plug-in graphs, physical recording and other platforms
remain open. Native telemetry recorded zero device starts and callbacks.
**96 kHz/16-sample deadline qualification remains deferred.**
[Memory summary](../output/review/dubbing-endurance/two-hours-a5e7d2d2/endurance-summary.json)
and [raw samples](../output/review/dubbing-endurance/two-hours-a5e7d2d2/soak-samples.jsonl).

The independently staged bundle matched all 1,376 files in the source Release
after excluding debug symbols, including all 177 Web UI files. Native SHA-256
was `a5e7d2d2887cd055b0562358232288ecbd36c163abf8ad9e0e02287f1d8359d6`
and `webui/index.html` SHA-256 was
`82578fc4afa77711b26f78757f394218c4a358b17b3d2c5f5b0560afef2c9b16`.
This was a single continuous run on the final candidate. [Run identity](../output/review/dubbing-endurance/two-hours-a5e7d2d2/run-identity.json)
