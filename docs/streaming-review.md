# Streaming, read-ahead, seeks and storage-pressure review

Roadmap item 3, reviewed 13 November 2026 in the unshipped working tree after
`e989f7af0371e445be88fe5af112bf433fc7d640`. This review covers native clip
playback, source preparation/restoration, offline read failure, read-ahead
ownership and waveform-cache residency. It does not qualify physical storage
throughput, native WebView readiness or subjective sound.

## Findings and changes

| Finding | Implemented work and reason |
| --- | --- |
| Restoring a streaming source could set a shared reader's timeout to 250 ms, making a concurrent audio callback inherit that wait. | Published readers permanently retain timeout zero. Control-side readiness polls nonblocking reads with a bounded deadline; it never changes the callback's policy. Nonfinite, negative and out-of-range source hints reject before sample conversion. Invalid transport seek values also reject before mutation. |
| Priming only one frame could report readiness immediately before a cold page boundary. Idle read-ahead scheduling could add about 100 ms to a stopped/control-side seek. | Prime a bounded 1,024-frame source window including the preceding interpolation sample. A control-only JUCE helper publishes the position and wakes its scheduler. Its scheduling lock is never called from the audio callback. Playing transport seeks retain the earlier atomic publication path. |
| Repeated clips decoded the same short file separately. When the 256 MiB decoded budget was pinned, another eligible file could be fully decoded and then discarded. | Share immutable decoded PCM by path/size/mtime through logical clip aliases. Reserve capacity before allocation/decoding, including concurrent preparation; go directly to streaming when pinned capacity is unavailable. Alias-aware eviction protects every referenced source and invalidates prepared bindings; promotion to shared PCM retires the superseded streaming buffer. Clip geometry, gain and offsets remain independent. |
| Streaming reads could be larger than the window guaranteed across two buffered pages. A failed oversized read concealed the entire requested portion. | Limit live streaming source reads to 32,768 frames and split larger/high-rate requests into prepared sub-windows. Fully decoded and offline sources retain their larger scratch limit. Available chunks survive; genuinely unavailable chunks still report misses and use the existing bounded continuity behavior. |
| Reader destruction could wait on slow storage while holding the playback publication lock. Removing clips did not trim an existing stream-budget overcommit until another import. | Move retired readers out under the lock, then destroy them after releasing it. Document clear swaps resource ownership before reclamation. Clip/track removal immediately attempts to return the stream cache to its target, protecting remaining references. |
| JUCE cached failed source reads as failed pages indefinitely at the same position. Short EOF windows also kept requesting work because they could never contain the full nominal page count. | The pinned background worker retries failed pages at its existing 100 ms idle cadence and recognizes a complete short EOF window. There is no new callback I/O, lock or wake-up. The patch validates both source/header contexts before writing and is idempotent. JUCE remains at 9.0.1. |
| Native waveform entries had a per-file safety limit but no aggregate resident-payload limit. | Add a 256 MiB LRU budget, update recency on reads and account for invalidation/replacement. Evicted entries can reload validated sidecars. In-flight readers retain immutable views safely. Normal reads no longer create unused generation-map entries. |

Code owners: `Source/PlaybackEngine.{h,cpp}`, `Source/RealtimeSourceReadWindow.h`
(existing tiny-block reuse), `Source/AudioEngine.cpp`, `Source/PeakCache.{h,cpp}`,
and `cmake/ApplyJUCEStreamingPatches.cmake`. The existing realtime JUCE patch
still supplies try-only buffered reads. No persistence schema or musical edit
semantics changed; existing source Undo/Redo paths use the revised preparation.

## Cache and read-ahead policy

| Resource | Policy | What it does not bound |
| --- | --- | --- |
| Fully decoded PCM | At most 64 MiB per source and 256 MiB retained per PlaybackEngine; capacity is reserved before preparation. Repeated logical clips share a matching immutable source. | All application memory, decoder scratch and short-lived ownership during publication/reclamation. Audition/launcher engines have their own budgets. Path/size/mtime identity is not a content hash or automatic external-file-change tracking. |
| Streaming readers | November 14 follow-up: hard 128 MiB admission for PCM pages and callback reuse windows, including prepared/published/retiring ownership, with at most 256 admitted readers. Independent cursors near the playhead are preferred; deferred sources retain reload metadata. | Decoder-private scratch, file handles during header inspection, thread stacks, clip/request metadata, fully decoded PCM and other engines are separate. This is not a whole-application memory cap. |
| Native waveform payload | 256 MiB aggregate retained mipmap data per PeakCache, with LRU eviction. Existing per-file validation remains. | Immutable views retained by active requests, concurrently loaded/generated entries, metadata, boundary aggregates or sidecar disk usage. |
| Frontend waveforms | Existing estimated 32 MiB tile payload and 64 joined windows; four active/128 queued requests. | Full JS heap, artwork, DOM, undo history and native peak storage. See [item 2](large-session-performance.md). |

Small decoded sources can play directly from memory. Long sources use two
background read-ahead lanes with separate clip cursors and two 32,768-frame
pages. A stalled read can delay other readers on its lane. The callback
returns without waiting: a discontinuous cold seek starts with no old tail,
ordinary misses use the existing decay, and recovery blends over 64 output
samples. Concealment represents missing source work, not successful delivery or
an inaudibility claim. Offline export uses synchronous bounded source reads and
fails closed on source-read failure instead of accepting concealed audio.

Control preparation can poll for at most 250 ms; ordinary seek hints request
read-ahead without waiting for storage. Waking the scheduler does not cancel an
already blocked OS/decoder call. Playing seeks intentionally avoid taking the
playback publication lock. Healthy buffered readers now poll atomic position
hints at a five-millisecond idle cadence; failed reads retain 100 ms backoff.
Cold pages and actual scheduling/storage delays can still cause misses.
Initial read-ahead does not guarantee every rate/buffer combination fits
the currently available pages.

## Evidence and acceptance

The baseline headless build reproduced four failures: duplicate decoded payloads,
shared-reader timeout contamination, oversized live source reads and reader
retirement holding the publication lock during stalled storage.

In the repeated-file fixture, 32 logical clips of a one-second stereo file used
12,288,000 decoded bytes before sharing and 384,000 bytes afterward, with the same
independent-offset PCM checks. These figures count retained PCM, not total memory.

Before the scheduler wake-up change, three Release seek probes recorded longest
control-prime waits of 101.15, 101.84 and 105.98 ms. This isolates a scheduling
delay on a warm local file; it does not measure cold physical-drive throughput.
Timing is diagnostic only and is not an audio callback deadline qualification.
After the control-side wake-up change, the same three-run probe recorded longest
waits of 4.00, 4.99 and 6.00 ms. These observations do not establish a hard seek
latency bound, particularly under physical storage pressure.

The final executable, including superseded-stream reclamation, passes all 51
assertions in three Release runs and one Debug run. Final Release control-prime
maxima were 3.01, 4.54 and 6.00 ms (diagnostic only). Media preview passes 38
checks, export passes 436 objective checks, and all four patch tests pass.

Final test/build results and timing observations are recorded in
[dated qualification](testing.md#streaming-read-ahead-seeks-and-storage-pressure-november-13-2026).
Tests cover actual stereo WAV files just above the 64 MiB decoded threshold
(approximately 174.76 seconds at 48 kHz), independent distant
cursors, forward/backward/loop seeks across page edges, EOF, pinned PCM capacity,
257 referenced streams and reclamation, injected stalls/failures, old/new waveform
publication, LRU reloads, callback scratch and offline failure propagation.
The physical-storage and listening status remains **not_asserted**.

## Remaining capacity work

- The November 14 admission/prefetch implementation replaces the soft reader
  target; verify it on sustained unique-media and high-overlap sessions in the
  native application. A finite budget can defer audible sources, so the warning
  and missing-source counters are part of acceptance, not successful delivery.
- A stalled decoder can delay other readers assigned to its lane; both lanes can
  be stalled simultaneously. Safe cancellation of arbitrary OS/codec calls,
  multi-hour sources, long-running growth and
  compressed/network/removable storage need additional qualification. The native
  per-file peak-data safety limit can prevent waveform generation for extreme
  source lengths/channel counts; bounded playback does not establish a usable
  waveform for every such source. Disk-full/write-pressure acceptance
  belongs with recording/recovery and export review; these fixtures do not
  simulate every OS/filesystem failure.
- Cold playing seeks can still miss data. The new scheduling wake-up belongs to
  control preparation and stopped seek hints. Do not move its locking operation
  onto the audio callback to hide this remaining limit.
- Broader hardware deadlines, actual monitored recording and exact-artifact
  listening remain open. The [item 1 failures](low-latency-review.md) and
  [item 2 scrolling limits](large-session-performance.md) remain unchanged.

The targeted review/fixes are implemented; capacity qualification is open.
The [cross-item follow-up](items-1-8-follow-up-review.md) retains these limits
and the roadmap orders the remaining work.

## Reproduction

Build the desired configuration, then from the repository root run:

```powershell
./tools/run-streaming-review.ps1 -Configuration Release -Runs 3
python tools/test_juce_streaming_patch.py
```

The runner launches a hidden device-free process, records the executable hash
and preserves per-run reports/logs. It refuses to overwrite evidence and exits
nonzero if any contract fails. Generated WAVs live in an owned temporary folder
and are retired after the checks. The gate fixtures deliberately stall/fail a
synthetic reader; they are not measurements of the user's drive. Timing values
remain diagnostic even when the generous stall-watchdog assertions pass.

Retained local evidence: `output/item3-baseline/`, `output/item3-final-release/`
(before scheduling wake-up), `output/item3-qualified-release/` (wake-up probe),
`output/item3-complete-release/`, `output/item3-complete-debug/`,
`output/item3-patch-tests.log`, and the final reports
listed in [testing](testing.md). The native fixture implementation is
`Source/PlaybackStreamingRegression.inc`.

## Bounded streaming admission and read-ahead — November 14, 2026

The previous 256-reader soft target could grow with every referenced clip,
including clips at distant timeline positions. The new per-PlaybackEngine
admission policy caps **streaming PCM payload at 128 MiB** and admitted readers
at **256**. Each lease includes two published JUCE pages, one page under
construction and the 512-frame callback reuse window. The stereo reservation is
790,528 bytes, allowing at most 169 such readers; mono reservations are smaller.
Preparation, published ownership, shared control-side references and retired
readers all retain their leases. A stalled retirement cannot lend its memory to
a replacement. Decoder-private memory, metadata, stacks, other engines and the
separate decoded-source/waveform caches are not included in this PCM limit.

Streaming clips retain lightweight reload descriptors when a reader is absent.
An owned worker considers current demand and the next two timeline seconds,
including rendered-preview segments and intervening original-source ranges.
Recent actual source demand takes priority over speculative prefetch; ties are
stable during overload. Each clip keeps its independent offset/cursor. The audio
callback publishes scalar demand under its existing try-lock; it creates no
reader, reserves no memory, opens no file and wakes no scheduler. Retired readers
leave the publication lock before reclamation. Clip removal and document clear
remove obsolete descriptors and invalidate prepared bindings.

Deferred file opening uses at most two queued/running preparation jobs, each
admitted before opening its decoder. A failed deferred open backs off before
retrying. Two read-ahead lanes prevent one blocked decoder from stopping both
lanes; retirement has separate owned workers. These additional workers are
created when streaming is first needed. Shutdown joins owned preparation and retirement before
destroying their dependencies. A blocked OS/codec call can still delay shutdown;
there is no unsafe thread termination or promise that arbitrary storage calls
can be cancelled. Both lanes or preparation slots can be blocked simultaneously.

Healthy JUCE readers now poll their atomic position hint at a five-millisecond
idle cadence, including EOF. Failed reads retain the 100 ms retry backoff.
The pinned patch remains transactional and idempotent, rejecting unknown source
or scheduler contexts before writing either file. A cold playing seek can still
miss data while storage catches up; this change establishes no callback deadline
or physical seek-latency guarantee.

When the wanted set cannot be admitted, the main window shows **Playback
streaming capacity reached**, with the count of sources waiting for memory.
It explains that audio may be omitted and suggests fewer overlapping sources.
Sources retry automatically and the warning clears when pressure clears;
dismissing it does not change admission. Diagnostics retain the published-page
capacity and add reserved-byte/limit values. Missing or concealed source audio
continues to count as missing work. Offline export retains synchronous bounded
reads and its explicit failure contract.

Native fixtures cover referenced-source overload without memory overcommit,
automatic admission at a distant cursor, prefetch before a clip starts, exact PCM
after reload, warning/recovery, one stalled read-ahead lane, reservations retained
through blocked retirement, and delayed preparation rejected after document
clear. Real background admission is tested in addition to manually stepped
fixtures. Results are in [dated verification](testing.md#streaming-memory-and-read-ahead-follow-up-november-14-2026).
Hardware/storage throughput, native WebView interaction and listening remain
**not_asserted**. The 96 kHz/16-sample deadline qualification remains **pending**
at the user's request; no new deadline matrix is part of this work.
