# Recovery, faults and lifecycle review — November 13, 2026

Item 8 reviews the development working tree after app commit
`e989f7af0371e445be88fe5af112bf433fc7d640`. Targeted corrections and local
qualification are complete; installed upgrades, native window behavior and
cross-platform acceptance remain release gates. No installer was published.

## Recording checkpoint follow-up — November 14, 2026

The recorder now owns a checkpoint worker separate from PCM consumption. It
coalesces updates per take, journals the first accepted input origin and drains
final publication at shutdown. Failed writes do not advance durable completion;
a later request or final shutdown retries them. A final failure suppresses the
clean-session marker so the last durable checkpoint remains discoverable. Initial
journal/header creation still happens before admitting audio. This does not move
physical WAV flushes or preparation/finalization off the control thread.

The combined crash runner now checks its deliberately added fault relative to
the existing fault count and propagates an early self-test failure as a nonzero
exit. Earlier recovery faults are preserved. See the current [recording and
deadline evidence](low-latency-review.md#host-bypass-history-and-recording-journals--november-14-2026)
and [Testing](testing.md); installed and hardware qualification remain open.

## Existing implementation retained

Project saves already use checked temporary writes, atomic publication and
rotating recovery generations. Untitled documents have session-owned recovery;
live sessions are excluded from discovery, and reminder dismissal retains files.
Recording recovery preserves originals and repairs complete frames into a copy.
AI/stem results have separate durable journals and explicit import/restart flows.

Processor safety already latches C++ exceptions, nonfinite output and invalid
buffer contracts, with explicit reset and deferred fault reporting. Isolated
scanning distinguishes valid scanner errors from abnormal helper exits. Optional
process isolation and unavailable-FX state recovery are separate mechanisms;
ordinary in-process hosting cannot contain arbitrary access violations, corrupt
heaps or uncooperative vendor hangs. No new crash-proof hosting claim is made.

The updater already verifies signed manifests, package hashes, compatibility and
staged downloads on restart. Store-managed, native Linux package and direct
installer routes remain distinct. macOS/Linux prepared replacement still needs
explicit quit consent and primary frontend readiness; retained rollback journals
do not authorize blind replacement. The shared WebView options, writable Windows
profile, startup watchdog and deferred detached-window destruction are retained.

## Corrections

| Finding | Result |
| --- | --- |
| Recovered-FX history launched asynchronous Undo/Redo without returning its completion, so rejection could still advance history. | History waits for the native transaction. Rejected removal/reload retains the history position; replay requires stopped transport and no project load. |
| Overlapping recovery discovery could restore an older list after dismissal. A rejected Restore closed the dialog. | Only the newest request can publish. Dismiss, Later and active work retire earlier replies. Failed restores retain the entry and show a retryable error; the plugin troubleshooting choice is retained. |
| JUCE's permissive JSON parsing could accept trailing text or non-JSON syntax in a saved/recovery document. | Project publication and recovery discovery validate the entire bounded JSON document before parsing. An invalid newest generation falls back to a valid older one. Discovery skips symbolic-link roots, sessions, documents and snapshots. |
| Work-journal publication used JUCE's POSIX replacement fallback, which can copy over a destination after rename fails. | Journal publication uses the existing same-directory atomic rename primitive on POSIX. Windows retains checked temporary replacement. This is a source correction; POSIX execution was not available locally. |
| Updater state used a text helper without a checked write/flush contract. | Staged-download metadata uses the shared checked atomic JSON publisher; existing signature and package revalidation remain required. |
| Update installation checked dirty/transport state but not pending recovery/history or incomplete project restoration. | These conditions block installation before and after Save, before prepared replacement consent, and at update-specific Quit. The verified download remains available for retry. |
| A delayed `boot-started` report could overwrite `ready`, `failed` or `timedOut`. | Both startup transports use the same guarded transition. Terminal states survive delayed initial messages, and closing windows reject them. This does not establish visible WebView readiness. |

## Evidence and remaining qualification

See [dated tests](testing.md#recovery-plugin-faults-startup-and-update-lifecycle-november-13-2026).
Local Windows Debug/Release contracts, isolated crash/recovery fixtures, updater
verification, simulated Store transport and browser interactions are distinct
from installed acceptance. No physical input/output or subjective audio claim is
derived from them. Existing native copied-project restoration uncertainty and
the earlier vendor render/Preview failures remain open.

Before release, run the existing installed Windows normal/safe startup and
old-to-new upgrade matrix, including UAC cancellation. Run the macOS/Linux
installer helper and journal permission-failure cases on those platforms;
qualify Gatekeeper/quarantine, FUSE/package-manager behavior, Store-flight
delivery, every detached window role and actual third-party faults. Sustained
recovery discovery in large profiles, fault-time MIDI continuity and hardware
driver failures remain qualification work. Do not equate the startup dependency
self-test or these state-transition tests with a visible ready application.

All review items 1–8 now have scoped development findings. Their retained
deadline, capacity, hardware, vendor and release gates remain open; completing
this pass does not mark OpenStudio release-qualified.
