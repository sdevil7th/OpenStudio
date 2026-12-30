# Automation capture, playback and export review

## Ordinary-buffer Preview investigation plan

Play existing project audio on the physical device at 48 kHz and 256 samples.
Trace the first Preview edit, its native mutation dispatch and result, browser
response, advancing transport, Punch and Stop. Capture timestamps independently
of the frontend slider Promise so an unresolved operation leaves a last known
checkpoint. Retain the October 8-sample timeout as a separate historical result.

**November 18 Release result.** The copied 31-track project played an existing
guitar track on the Audient ASIO device at 48 kHz and 256 samples. The first
value adjustment returned in 3.6 ms in the initial run. An independent native
trace recorded receipt, message-thread dispatch and completion for both
Preview changes. Punch held −12 dB and wrote the envelope. A separate final
run resumed playback over the saved AutoJoin boundary and read −12 dB from
the native parameter after the join completed. Browser response and callback
position continued advancing. See `output/review/automation-device-autojoin`.
This qualifies the ordinary-buffer path on this build. The cause of the
historical 8-sample stall remains undetermined.

This is item 6 of the agreed review phase, in the November 13, 2026 unshipped
working tree after `e989f7af0371e445be88fe5af112bf433fc7d640`. The source baseline
and hashes are retained in `output/item6-source-baseline`. No installer or
release was prepared. [Automation contracts](automation-host-review.md) and the
[manual](USER_MANUAL.md#1010-audible-preview-and-capture) describe the workflows;
[testing](testing.md#automation-capture-playback-and-export-november-13-2026)
records the run evidence.

## What was traced

The review follows frontend gesture/capture ownership, lane identity and Safe,
write sessions and native Stop, Preview/Capture/range Commit/Punch/AutoJoin,
Trim coalescing, the deferred native mutation queue, AutomationList evaluation,
track/master processing, SDK delivery and offline rendering. These workflows
already existed. In particular, range Commit already rechecks current points
and Safe after waiting for native Preview cancellation. Two added tests verify
that a curve or protection change during that wait cannot overwrite edits or
create history. No replacement implementation was needed.

## Corrections

**A prepared AutoJoin could be heard but never saved.** Native audio schedules
the held value independently of animation frames. When no frame ran between the
join and Stop, the frontend had no active writer to finish and discarded the
scheduled interval. A shared promotion step now runs at ordinary write ticks
and at the actual native Stop boundary. It validates the project, lane, points,
metadata, Read, Safe and writer ownership, records the exact join point and
extends through Stop. It does not re-arm native audio after stopping. One Undo
restores the original pass, and Redo restores the captured interval. The new
frontend regression failed before this change and passes afterward.

**Equivalent sample times could disagree by one sample.** Scalar/block curve
evaluation used strict double comparisons while SDK point delivery used a
tolerance. Constructing the same position through block start plus sample
offset could leave a discrete point or scheduled hold one sample late. A shared
boundary comparison now allows floating-point representation error (at least
1 ps, scaled to four double ULPs for long sessions). Interpolation fractions are
clamped to their valid range. Quarter-sample future points remain future, and
infinite boundaries do not become immediate. The change adds no callback lock,
allocation or I/O. Six baseline native assertions failed at 44.1/48/96 kHz;
all pass with the correction, including checks at a ten-hour timeline offset.

**Envelope Manager could not close with Escape from its controls.** The browser
review found that its automation command context displaced the modal Close
executor. Local dialog Close now addresses the top modal owner explicitly while
preserving the editor context and effective key binding. Nested blocking dialogs
still prevent closure. Two focused regressions failed before this correction
and pass afterward; closing also releases the live Preview.

## Objective coverage

`tools/run-automation-review.ps1` launches a device-free fixture using explicit
offline engine construction. It refuses an executable without the review flag
before launch. Existing Preview, Trim and FX-stage assertions are combined with
scalar/block/SDK sample-boundary checks and actual callback-versus-export audio
comparison. The latter uses track volume and master Trim at 44.1/48/96 kHz,
unequal 31/64-frame callback partitions and the normal float-WAV render path.
Every sample is compared; this is not a listening-quality assessment.
Playback is also checked against the expected volume/Trim gain at every sample,
so silence or automation ignored in both paths cannot pass as agreement.

The queue fixture injects a held worker lock, submits 24 Preview mutations,
releases the lock and verifies FIFO completion while simulated audio callbacks
run. It checks final readback, Punch and cancellation without a retained hold.
Fresh engines isolate the existing fixtures. Three Release runs and one Debug
run pass all 90 assertions. The related MIDI/CLAP and export suites also pass.

Frontend tests cover missed-frame AutoJoin Stop/Undo/Redo and deferred Commit
ownership alongside the existing writing/history suite. Browser checks use the
mounted Envelope Manager with a simulated bridge for keyboard Preview, Capture,
range Commit/history, Punch, displayed Stop boundary, missed-frame AutoJoin,
closing cleanup and compact layouts. They do not exercise a native WebView.

## Remaining qualification

- **Fail retained:** the October 6 played-guitar native run timed out three times
  after `change_preview`, with Preview still active and transport running. The
  simulated queue test passes but cannot clear that 8-sample hardware/native
  WebView failure. The original visible/hardware harness was not repeated.
- **Not_asserted:** physical controls, vendor editors, listening, cross-platform
  behavior and native WebView responsiveness. Suspended-UI multiple-loop and
  recording passes need dedicated qualification; this Stop fix covers a forward
  interval, not reconstruction of missed loop cycles.
- **Existing limit:** ordinary fallback/built-in FX parameters are applied once
  per processing block. Core curve evaluation agreement does not turn every
  processor into sample-accurate automation or prove vendor export parity.
  Supported VST3/CLAP SDK offsets retain their separate contract.
- The AmpliTube cold/repeated-export discrepancy remains open for item 7.
  Synthetic parity and parameter restoration are not evidence that it is solved.

One initial attempted launch used the previous executable while a rebuild was
still in progress, opening the ordinary app and blocking the linker. That
task-owned process was stopped; the attempt produced no valid report and is
excluded. The completed baseline and final fixtures use the new offline entry
point. The runner's executable-marker guard prevents repeating that mistake.
