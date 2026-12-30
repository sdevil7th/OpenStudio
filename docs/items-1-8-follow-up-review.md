# Items 1–8 follow-up review — November 13, 2026

This review covers the unshipped working tree after
`e989f7af0371e445be88fe5af112bf433fc7d640`, including the interaction between the
eight review items. It is a source and automated-correctness review, not release,
hardware, listening or cross-platform acceptance. The individual item reports
retain their dated measurements; the [roadmap](roadmap.md#remaining-work-after-the-items-1-8-follow-up-review)
orders the outstanding work.

## Scope checked

| Item | Paths reviewed and remaining limit |
| --- | --- |
| 1 — Low latency and multicore | Callback ownership, prepared scratch, worker retirement, routed processing and offline exclusion. Synthetic correctness does not close the recorded complete-work deadline failures or establish four monitored NAM tracks at 16 samples. |
| 2 — Large sessions | Viewport/hit indexing, waveform windows and document identity, visible meters, transport bounds, state references and mixer visibility. Horizontal scrolling, unique-source/MIDI-heavy sessions and sustained native-WebView memory still need capacity work. |
| 3 — Streaming/storage | Shared PCM reservations, published readers, seek wake-up, read bounds, retry/retirement and peak payload eviction. The November 13 soft reader target allowed referenced-stream overcommit. The [November 14 follow-up](streaming-review.md#bounded-streaming-admission-and-read-ahead--november-14-2026) replaces that policy with bounded streaming PCM admission and active-time prefetch; neither this nor the waveform budget is a whole-process memory cap. |
| 4 — MIDI/CLAP | Sample-edge scheduling/chase, port declarations, bounded events and cleanup, state and offline ownership. Constructor failure could invalidate the host before vendor destruction; fixed below. Native expression/multi-port and hardware qualification remain separate. |
| 5 — Devices/recording | Cached capabilities, generation-protected drafts/restart, explicit I/O masks, fault recovery and interruption finalization. Simulated devices cannot establish physical hot-plug, loopback or sustained recording. |
| 6 — Automation | Point/hold boundaries, capture ownership, Preview/Punch/AutoJoin, native Stop and dialog lifecycle. Strict recovered-FX automation publication needed correction; the earlier native played-guitar Preview timeout remains unresolved. |
| 7 — Export | Manual/queue ownership, filenames, project replacement, plugin state/prepare/restore, staged output and freeze cleanup. More failure paths needed containment; metadata, durable queues and vendor repeatability remain open. |
| 8 — Recovery/lifecycle | FX history compensation, recovery discovery/publication, startup state, update guards, signed staging and retired browser ownership. Installed upgrades, real vendor faults and main/detached native WebViews remain unqualified. |

## Corrections in this pass

| Defect | Change and reason |
| --- | --- |
| Tiny empty-graph processing returned early on muted MIDI blocks while the general path advanced PDC/EQ. Unmuting could expose different delayed audio. | The small-block path now advances the same silent delay/EQ state for MIDI cleanup blocks and discards their output before gains/meters. The existing 1/8/16-sample exact-parity fixture reproduced this at block 64; the assertion remains exact rather than accepting a tolerance. |
| Recovered-FX route suspension ignored native `false` replies. A rejected removal could leave automation disabled; failure after removal could advance or strand the transaction. | Recovery checks every route response and awaits all submitted point/mode operations before compensation. Failed Undo restores the active snapshot or reinstalls the removed processor. History stays in place; incomplete compensation blocks Save through the existing restoration error. Redo uses the install transaction's publication without a second fallible replay. |
| A project replacement between native render completion and frontend bookkeeping hid an already-written file. | Manual and queued batches record the completed path before rejecting remaining work for a retired project. The job ownership check still prevents publication into a replacement queue entry. |
| Wildcard replacement interpreted `$&` in names and expanded wildcard-looking text embedded in a project/track name. | One token pass uses literal replacement values. Existing filename sanitization and collision handling remain in force. |
| A failing CLAP constructor could destroy its host context before the factory called the plugin's destructor. | The factory retains host ownership through all throwing initialization; a successful instance takes ownership only at the end. Failed construction stops host callbacks while retaining the context for plugin cleanup. The fixture rejects an unsupported port layout and verifies cleanup access. |
| Export state capture could throw after earlier processors entered offline mode. Render-pass reset and final state restoration could also escape cleanup. Freeze had related capture/reset/restoration gaps. | Capture/preparation and pass restoration failures return failure, restore backed-up modes and retain the previous destination. Cleanup attempts each remaining processor even if one throws. Failed final restoration prevents export publication or deletes the temporary freeze file and leaves transport stopped. This is C++ exception handling, not containment of arbitrary vendor memory corruption or hangs. |
| Recovery browser tests could import a second updater store after hot reload. | The harness resolves the mounted panel's exact module URL. Earlier timed-out runs are excluded; this corrects test setup, not product behavior. |

Frontend regression cases reproduced the route/Undo, literal-name and completed
output failures before correction. Native fixtures separately cover state
capture, render-pass restoration, final restoration and freeze failures; the
failure assertions check modes and destination preservation. No subjective
audio-quality claim follows from these results.

## Evidence and exclusions

Current results and artifact locations are recorded in the
[testing log](testing.md#items-1-8-follow-up-review-november-13-2026).
Local evidence uses `output/items1-8-*`, `output/review/items1-8-*` and a
pre-review file/hash snapshot in `output/items1-8-review-baseline/`.

An initial native fixture threw across a CLAP C ABI callback and exited without
a report on MSVC. That invalid fixture was removed; neither no-report run counts
as passing evidence. The replacement tests use host-side layout rejection and
C++ processor callbacks. A subsequent reported failure exposed the render-pass
state exception and was corrected before the final run. Browser tests use
simulated native replies; startup-report timeouts in a plain browser are not
evidence about visible native WebView readiness.

**Fail retained:** complete-work deadline qualification and the earlier native
Preview/vendor-export discrepancies. **Diagnostic_only:** timing and historical
audio comparisons. **Not_asserted:** user audition, physical interfaces/MIDI,
installed updates, native WebView lifecycle, arbitrary vendor crash/hang
containment, macOS/Linux execution and sanitizer qualification.
