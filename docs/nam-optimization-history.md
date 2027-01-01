# NAM Rack optimization and crackle investigation

Use this page to decide whether a proposed test would answer a new question.
The [run index](nam-monitoring-runs.csv) identifies the individual measurements.
The linked reviews retain the detailed methods, failed trials and limitations.
Dates refer to the work, including changes in the development checkout.

## December 21 — offline guitar model selection

The [PR #42 guitar checks](pr-42-release-plan.md#9-guitar-input-and-model-selection)
use the same FreePats direct guitar riff and restored preset for all models.
NAM Core's standard A1 benchmark passed 17 objective checks. The A2
architecture example with generated weights failed the peak and wrong-input
checks. The standalone Fender Twin capture failed the activity check with
the test cabinet. The complete saved preset passed its checks. Keep these
failures visible when selecting either model explicitly. Revisit the capture
with measured gain at each stage and the saved cabinet before attributing
the low level to routing. Local comparisons and artifacts are under
`pr42-20261221/di-official` and `pr42-20261221/di-recheck`. These are
offline signal checks. They do not measure callback deadlines or establish
audible quality.

## Worker scheduling history

On December 21 the [PR #42 follow-up](pr-42-release-plan.md) exercised
one-lane workgroups, resizing across zero and clearing the retained policy
on stop. The Mac executor passed 23 checks and the engine passed 50.
These device-free tests do not replace the four-rack trials. The earlier
six-lane setup did not hit either configuration edge. Keep the duration
and workload unchanged for the next scheduling or processing change.

The [December 19 default worker review](nam-mac-workers-2026-12-19.md)
covers Mac scheduling in the ordinary app. Both 30-minute Audient runs
used four racks. Worker misses became much less frequent, but both
16 and 64 samples still lost rack calls. The review separates those
failures from dry recording and the Linux controls.

For the [December 19 Mac and Linux review](nam-mac-linux-2026-12-19.md),
distinguish the JUCE aggregate callback size from the named CoreAudio
device's buffer readback. Neither the Mac iD14 nor the onboard Linux ALSA
device accepted eight frames. The virtual JACK control missed deadlines.
The review includes the Apple Silicon preset and EQ regression results.

For the [December 16 band session](band-session-2026-12-16.md), use the
five-input results with two 8× racks, stereo drums and a mono vocal. The
8- and 16-sample monitoring checks failed. The 30-minute `band-long16`
follow-up had 17 distinct measured failures, including five that would be
missed by checking only the outer timer. Each rack missed three calls.
All five dry channels passed independent decoding. The first failure came
after nine minutes. Keep the same load for any follow-up and use a longer
window with a targeted timing trace or a specific scheduling change.
These numbers predate the restoration of automatic input monitoring on arm.
New runs also mix the armed drums and vocal. Record that difference when
comparing timings.
A separate recording failure at
64 samples exposed a 6.016-second WAV write on the shared disk thread.
See the linked report for the bounded reserve change and retests.

For four 4× racks, start with the [December 15 qualification](nam-qualification-2026-12-15.md)
for the trials, rejected DSP shortcut and recovery checks.
The 26 new reports include six 30-minute failures. The last Windows
Debug run had three distinct failed frames and four missing rack calls.
Use the raw frame check and rack totals even when recording passes.
The preceding [December 15 bottleneck review](nam-bottlenecks-2026-12-15.md)
explains the control selection.
It joins retained Windows scheduler and job events, checks actual rack
invocations on both platforms and identifies a Drive timing undercount.
Read it before another wake, affinity or pedal experiment.

## Linux monitoring

The [December 15 live editor follow-up](nam-qualification-2026-12-15.md#linux-editor-load)
adds simultaneous editor changes, a traced process launch, the Linux
account lookup change and fresh capacity measurements. The shorter
`confirm` runs below predate those changes.

December 14–15, 2026. The Linux tests use the native optimized Debug
engine on the Ryzen host, 48 kHz, four alternating guitar/bass racks,
4× Drive, Pad and Reverb, two seconds of warmup and no added processing
buffer or grace. Four independent synthetic mono sources go through the
engine. The output device receives silence. Worker and JUCE host counters
include warmup. The engine timer covers measured blocks. Several counters
may describe one late block. Read capacity separately from probe success.

Direct ALSA used the onboard SN6186. Its kernel readback was stereo
S32_LE at 48 kHz, 16 frames per period and 64 frames in the hardware
ring. PipeWire used a private server and a JACK client sink at 48 kHz
and quantum 16. Its scheduling and port callbacks are real. The sink is
virtual. The [optional ASIO adapter](linux-installation-and-qualification-plan.md#experimental-linux-asio)
used a software clock. The Audient was absent. No global server, IRQ,
realtime permission or power policy was changed.

| Run | Path and change | Seconds | Mean / p99 / max µs | Engine / worker / host misses |
| --- | --- | ---: | --- | --- |
| base-hw | ALSA, original wake and default pool | 10 | 145.0 / 216.1 / 433 | 2 / 7 / 4 |
| base-jack | PipeWire/JACK, original wake and default pool | 8 | 160.3 / 244.8 / 327 | 0 / 14 / 2 |
| b3-a, b3-j | Original wake, three helpers, ALSA then JACK | 20 each | 46.6 / 74.2 / 214 and 60.8 / 99.0 / 247 | 0 / 0 / 0 both |
| auto-a | ALSA, futex, default pool | 40 | 49.0 / 92.4 / 402 | 1 / 2 / 1 |
| auto-j | PipeWire/JACK, futex, default pool | 40 | 48.7 / 85.9 / 270 | 0 / 0 / 0 |
| bind-a, bind-j | Trial placement of three helpers only | 45 each | 53.0 / 82.0 / 267 and 74.1 / 105.5 / 244 | 0 / 0 / 0 both |
| pinned-a | ALSA, optional placement | 120 | 48.3 / 72.9 / 376 | 1 / 1 / 1 |
| pinned-j | PipeWire/JACK, optional placement | 120 | 52.9 / 78.1 / 260 | 0 / 0 / 0 |
| pinned-asio | Synthetic ASIO, optional placement | 60 | 52.4 / 74.2 / 268 | 0 / 0 / 0 |
| trace-a | ALSA, placement and job timing | 90 | 49.9 / 74.2 / 248 | 0 / 0 / 0 |
| trace-j | PipeWire/JACK, placement and job timing | 45 | 57.3 / 104.2 / 224 | 0 / 0 / 0 |
| final-asio | Synthetic ASIO, first-block miss | 35 | 52.9 / 74.2 / 228 | 0 / 1 / 1 |
| load-a | ALSA, recording and playback | 60 | 54.3 / 78.1 / 291 | 0 / 0 / 0 |
| load-j | PipeWire/JACK, recording and playback | 60 | 58.1 / 80.7 / 207 | 0 / 0 / 0 |
| load-asio | Synthetic ASIO, recording and playback | 60 | 62.9 / 104.2 / 328 | 0 / 1 / 0 |
| alt-a | ALSA, helpers on 3, 5, 7 | 60 | 77.0 / 125.0 / 270 | 0 / 1 / 1 |
| alt-j | PipeWire/JACK, helpers on 3, 5, 7 | 60 | 76.5 / 101.6 / 288 | 0 / 1 / 1 |
| alt-asio | Synthetic ASIO, helpers on 3, 5, 7 | 60 | 76.3 / 106.8 / 188 | 0 / 1 / 1 |
| guard-a | ALSA, same-CPU wake suppression | 60 | 78.2 / 126.3 / 238 | 0 / 0 / 0 |
| guard-j | PipeWire/JACK, same-CPU wake suppression | 60 | 85.3 / 128.9 / 261 | 0 / 0 / 0 |
| guard-asio | Synthetic ASIO, same-CPU wake suppression | 60 | 78.7 / 125.0 / 157 | 0 / 1 / 1 |
| confirm-a | ALSA, suppression and helpers on 9–11 | 60 | 54.8 / 78.1 / 272 | 0 / 0 / 0 |
| confirm-j | PipeWire/JACK, suppression and helpers on 9–11 | 60 | 62.5 / 97.7 / 252 | 0 / 0 / 0 |
| confirm-asio | Synthetic ASIO, suppression and helpers on 9–11 | 60 | 57.7 / 80.7 / 289 | 0 / 0 / 0 |

**diagnostic_only** · A private futex replaces the mutex-backed worker
event on Linux. The callback publishes an auto-reset token before waking a
sleeping helper. A signal before the wait remains visible. The generation
handshake, callback's first job, job stealing, cancellation, quarantine
and deadline are unchanged. The initial averages varied even before the
change. Do not attribute the entire difference to the futex.

* Serial execution missed 21 ALSA and five JACK host deadlines in 12 s.
  One and two helpers raised p99 versus three. Three helpers with a 360 µs
  spin consumed close to three busy cores and still missed on ALSA. No
  polling is enabled by default. Keeping the entire process and test graph
  on cores 2–7 with polling made things worse (14 and 169 worker misses).
  Do not repeat that placement without a new scheduling hypothesis.
* Only the three helpers were pinned to logical CPUs 9, 10 and 11 in the
  initial placement trials. The onboard audio interrupt was on CPU 28. The
  callback and graph retained their normal scheduling. These CPU numbers
  are specific to this host. No machine-specific default is built in.
  The 376 µs ALSA miss at frame 252336 also exceeded the worker cutoff.
  The following traced trials retained 16,236 and 8,295 batches with zero
  dropped trace rows. Neither captured that intermittent failure.
* The ASIO sample rejected the 16-frame request at setup (actual 256).
  The separate synthetic driver missed one worker batch in the first
  25-second unpinned run. Its xrun count is unsupported. Do not infer
  hardware stability or effective latency from a synthetic timer.

### Loaded session and helper placement

Runs starting with `load`, `alt`, `guard` and `confirm` recorded four
independent mono tracks while playing four more and polling meters.
All used job timing with no spin. The 333.3 µs block leaves about 321 µs
for job collection. A recorded dry file passes independently of the
monitoring result. The first two seconds count for job and host failures
even though the measured maximum excludes them.

* **fail** · At frame 268224 in `load-asio`, all four jobs started by
  5 µs. Two on CPUs 9 and 11 were still running at collection. The
  callback returned in 328 µs and the next block was quarantined.
  Job start time cannot explain this missed deadline. No kernel trace
  was captured, so the cause of that interruption remains unresolved.
* **diagnostic_only** · The `alt` runs moved only the helpers to 3, 5
  and 7. In `alt-a` frame 32432 the callback and first helper shared CPU
  3. The callback spent 1,007 µs inside its first wake interval. The
  helper processed three racks on CPU 3 and the reserved rack was
  cancelled. The alternate JACK and ASIO failures started at frame zero.
* The `guard` build skips a wake when a helper is explicitly bound to the
  dispatching logical CPU. Its job remains available to the other threads.
  In the ALSA trace, all 6,700 retained matching checks skipped the wake.
  Their maximum elapsed time fell to 1 µs. The JACK trace skipped all
  10,376 matching wakes. The ASIO trace likewise skipped all 3,406
  matching wakes. Its first callback nevertheless took
  384 µs on CPU 31, with the callback thread processing two racks.
  No hard-coded CPU assignment or global scheduling change is warranted.

**pass** · The three matched `confirm` runs on the revised binary completed
180,000 measured callbacks each. All 186,000 batches per route including
warmup finished with no missed deadlines, rejected or cancelled jobs or
quarantines. The engine verified four active 4× Drive paths. All 12 raw
recordings passed at 2,976,000 frames each. All 48 dry files across the
four loaded groups passed the sample comparison. The final Linux executor
and host suites passed 18 and 47 checks, respectively. Windows passed
18 and 50. See `analysis.log`, `confirm-timing.txt`, `guard-results.txt`
and `summary.txt` in the evidence directory.

**fail** · Of 45 measured 16-frame cases, 21 failed capacity across the
controls and revisions. The 24 bounded passes do not establish sustained
reliability. The next useful test is a matched cold start and long run
with kernel scheduling data for helpers already inside a job.

**diagnostic_only** · The last ALSA run had 7,694 callback intervals
above 500 µs, versus 23 on JACK and 31 on synthetic ASIO. Scheduling
and device batching affect intervals. ALSA and JACK both reported zero
driver xruns on those runs. No ASIO xrun counter was available.

**not_asserted** · Audible crackle, tone, physical duplex monitoring,
vendor ASIO, sustained editor load, the 30-minute acceptance gate and
Release remain open. No DSP coefficients, model, gain staging defaults,
oversampling factor or host buffering changes were made for these tests.

To repeat on an isolated Linux host, supply the private QA presets with
verified model and IR paths. Use an exclusive output device or an isolated
JACK server. Give each run a new report directory.

```sh
build/OpenStudio_artefacts/Debug/OpenStudio \
  --nam-live-callback-probe "$output_name_fragment" --probe-linux-output-type ALSA \
  --output-dir "$new_report_dir" --probe-rate 48000 --probe-buffers 16 \
  --probe-tracks 4 --probe-oversampling 4 --probe-workers 3 \
  --probe-warmup-seconds 2 --probe-seconds 120 --probe-load-pad \
  --probe-mix-headroom --probe-guitar-headroom \
  --guitar-preset "$guitar" --bass-preset "$bass"
```

Use `JACK` or `ASIO` for the other clocks. Add `--probe-job-timing` for
CPU IDs and wall-clock dispatch and job CSVs. Linux cycle fields are
unavailable. Add `--probe-recording --probe-session-load` for four raw
recordings, four backing tracks and meter polling. The probe always takes
worker count and polling from its flags. For the ordinary app at up to
32 frames, `OPENSTUDIO_LINUX_AUDIO_WORKERS` accepts zero through the
recommended pool size and `OPENSTUDIO_LINUX_AUDIO_SPIN_US` accepts 0–500.
`OPENSTUDIO_LINUX_HELPER_CPUS` optionally assigns a comma-separated list
of distinct allowed CPUs in helper order in both modes. Check the log for
accepted placement. Remove the variables for normal scheduling.

Local reports, logs, traces and scripts are in
`output/review/linux-nam-dec14/`. The [run index](nam-monitoring-runs.csv)
includes setup failures and all measured cases. The initial ambiguous
ALSA name was replaced by the direct-hardware name. The disabled build
correctly declined ASIO. The final enabled app rejected a missing driver
and a simulated driver start failure. A separate JACK run with an invalid
ASIO path and duplicate worker CPU list passed. The fallback script first
expected a different error message and was corrected to accept the actual
start refusal. The 52 indexed reports contain 47 measured cases, including
two SDK runs at 256 frames, and five setup failures or negative tests.
Keep private presets, audio and raw logs local.

## Windows finding · December 14, 2026

**fail** · All 27 indexed 30-minute trials of four racks at 16 samples
and 4× Drive missed the monitoring target. They span different binaries,
controls and tracing loads. Compare matched runs within a review. The
[acceptance target](nam-rack.md#four-track-live-monitoring-acceptance-target)
requires complete work in the current block, with no extra buffering.
At 48 kHz that allows 333.3 µs. At 44.1 kHz it allows 362.8 µs.

**pass** · The final cabinet build matched 33,456,000 offline pedal
and headroom sample values and 3,456,352 cabinet sample values.
All four dry files in the sustained test passed their recording checks. A dry tap precedes monitoring FX, so
recording can succeed while a monitored block fails.

**diagnostic_only** · The [combined DSP, cycles and ETW recording](monitoring-pedals-workspace-review.md#december-14-combined-dsp-and-kernel-trace)
preserved all seven jobs still running at collection. Three failed
callbacks overlapped system pool queries. The same NVIDIA Display
Container service thread was active at four of the eight failed
batch starts and 449 of 125,004 uniformly sampled starts. The
uninstrumented control had three engine and four worker misses in
5,400,000 callbacks. Its four distinct failed blocks lack kernel
attribution. At [44.1 kHz with fixed helpers](monitoring-pedals-workspace-review.md#december-14-default-placement-at-441-khz)
one untraced block cancelled all four jobs. The following cycle
capture missed twice during measurement and once in warmup.

The [hardware wait comparison](monitoring-pedals-workspace-review.md#december-13-hardware-wait-comparison)
reduced the median time from dispatch to first job from 4.1 to 0.6 µs
in the first short pair. The 30-minute event, 64 µs and 32 µs tests
with DPS running missed seven, 21 and 15 engine deadlines. The 64 µs
service-off trial missed 68. DPS is back to Running / Automatic.
Leave both the service and event sleep at their normal settings.

The [first-job investigation](monitoring-pedals-workspace-review.md#december-13-dispatch-and-first-rack-start)
measured two slow wake checks that still met both deadlines. On the
next captured pair of periodic misses, all four racks started in the
first 14 µs. The earlier 1,094.1 µs callback cancelled all four jobs
before any of their DSP ran. Treat those as different observations.

**not_asserted** · The Audient driver returned −1 for its xrun count.
Silent synthetic tests cannot establish audible continuity, physical
round-trip latency or player approval of tone. The original two-input
8-sample complaint, today's four-track target and deferred 96 kHz/16
qualification are separate tests.

## What changed and why

| When | Question or approach | Outcome and evidence |
| --- | --- | --- |
| July–August | What was already in the rack? | Git `e9d1baad` introduced NAM Rack, `4b0edee1` added the approved pedals and `415ac854` documented off-callback model construction and bounded processing. These are design and implementation records. They establish no minimum usable buffer. |
| October 22 | Was Fuzz or Octaver responsible? | [Audit](testing.md#nam-audit-october-22-2026) found both off in the saved presets, and the heavy 8-frame fixture missed every deadline with Fuzz either way. A separate Octaver re-entry defect was reproduced. [Repairs](testing.md#nam-implementation-qualification-october-22-2026) included exact-boundary retirement, unchanged-control coefficient caching, contiguous resampling and idle Delay handling. Preserve the routing and re-entry tests. |
| October 23 | Would more cores solve it? | [Serial and parallel measurements](testing.md#multicore-nam-live-qualification-october-23-2026) support keeping same-block parallel execution. Four-track 48 kHz/16 Release means fell from 338.2 to 169.6 µs. The parallel run still had 12 engine and 171 worker misses. The 48 short Debug and Release recordings passed. Low mean under heavy quarantine can reflect skipped work. |
| November 5–14 | Is first use doing avoidable work? | Git `fa87409e` and `bba16515` addressed host block preparation and capacity. [Low-latency review](low-latency-review.md) covers reserving the longest eligible chain, type checks, scratch pre-touch, prepared filter targets, bypass histories and skipping idle EQ banks. Cold and steady failures survived quieter runs and cache-pressure controls. Revisit with a specific allocation, page or stage trace. |
| November 13–14 | Was every long job computing DSP? | [Scheduling trace](low-latency-review.md#scheduling-trace-and-remaining-work) attributed most of two worker intervals on CPU 1 to graphics interrupts. [Separate worker traces](low-latency-review.md#worker-misses-are-retained-separately) saw delays before and inside processing even with Pro Audio priority. These device-free tests established mechanisms to check on hardware. |
| November 16 | Was the comparison with Nolly measuring an external cab? | [Correction](nam-nolly-comparison-plan.md#results) records a full-rig capture suppressing the separate IR. A loaded amp can also execute while switched off. Require actual stage execution, model type and IR readback before comparing costs. |
| November 16 | Cache nonlinear calculations? | [Distortion experiment](nam-distortion-optimisation.md) retained settled clipping-bias reuse. Large-delta antiderivative memoization matched PCM but added state without a convincing speed gain. It was removed. Keep smoothing and circuit behavior intact. |
| November 18 | Does recording survive disk and UI load? | The [ordinary-buffer recording review](low-latency-review.md#ordinary-buffer-recording-acceptance-plan) verified two 125-second tests at 48 kHz/256 and cycle take continuity. This answers a different question from 16-sample live monitoring. |
| December 1 | Had Pad, Shimmer and Reverb already been compared? | Yes. The four archived Release reports in `output/review/crackle-test-1-20261201-210821/` opened no device. The first failed resource validation with zero cases. The isolated, extra and waveform runs reported misses in 5/32, 8/24 and 2/12 case rows respectively. All three failed the separate native catalog check. Preserve these as failed offline attempts. |
| December 12 | Can shared pedal work and the full bass model run faster? | [Pedal comparisons](audio-and-speech-qualification.md#pedal-processing-at-16-samples) support sharing only matching channel histories. The mono four-pedal gain did not carry over to independent stereo. [Bass model](audio-and-speech-qualification.md#eight-channel-bass-model) and [cabinet changes](audio-and-speech-qualification.md#changes-under-test) used exact short-block matrix kernels and spread older convolution work. Keep the model size, IR, order and output timing. |
| December 13 | Can EQ and Reverb do less per sample? | [JUCE parity and alternating executable tests](monitoring-pedals-workspace-review.md#december-13-eq-and-reverb-comparison) support fixed-order EQ state and preparing fixed Reverb taps once per block. Average Pad and Reverb case times fell roughly 4–5%. Some tail times increased. All four sustained rate and bass combinations failed. |

## Controls that should guide the next experiment

| Hypothesis | What the tests showed | When a repeat would be useful |
| --- | --- | --- |
| Poll longer or change the wake method | [October polling](testing.md#multicore-nam-live-qualification-october-23-2026), [December 120/420 µs tests](audio-and-speech-qualification.md#changes-under-test) and the [34 µs comparison](monitoring-pedals-workspace-review.md#elevated-windows-traces) still had misses. Windows auto-reset events removed a shared mutex. Event sleep remains the default. | Measure a particular signal call, ready-to-running delay or handoff change. Extra grace still counts as a missed deadline. |
| Move work to different cores | [Live traces](audio-and-speech-qualification.md#scheduler-and-interrupt-evidence) matched 18 baseline overruns to graphics work on CPU 1. [Fixed and flexible placement](monitoring-pedals-workspace-review.md#spare-cores-and-final-debug-comparisons) both failed sustained tests. Moving a frequently late helper off CPU 22 still left nine engine misses in `nam-p0-dec13/flex-mid44`. | Use a new topology or trace that identifies contention on a particular lane. A core change cannot bypass a simultaneous all-core interruption. |
| The 16-minute recurrence explains every miss | [With the DAW closed](monitoring-pedals-workspace-review.md#the-16-minute-stall-with-openstudio-closed), paired Windows pool queries associated with Diagnostic Policy Service interrupted every selected audio CPU for longer than one block. The [temporary service comparison](monitoring-pedals-workspace-review.md#december-13-service-comparison) still had two engine misses with DPS stopped. The service was restored. | Leave DPS running. Identify overlapping kernel work at the exact failing timestamp. Similar spacing alone does not identify the caller. |
| Reverb and Pad clash, or editors cause the loss | [48 kHz controls](monitoring-pedals-workspace-review.md#december-13-eq-and-reverb-comparison) missed twice with both wet effects disabled and six times with editors closed. The three-minute bypass control passed. [Headroom measurements](monitoring-pedals-workspace-review.md#isolating-headroom) found guitar protection activity even with Reverb off. Pad increased it on this signal. | For a tonal complaint compare matched native-level renders and audition copies. For a deadline complaint keep the full chain active and examine the individual late block. |
| A short clean run qualifies 16 samples | [One 510-second run](monitoring-pedals-workspace-review.md#december-13-per-block-kernel-trace) passed 1,530,000 measured callbacks. The following two failed. The [32/64/128 controls](monitoring-pedals-workspace-review.md#sustained-session-and-short-controls) passed their shorter windows. | Use short runs for setup and isolation. Keep warmup failures, host overruns and all longer failures visible. |
| Slow start caused the recurring pair | [Dispatch captures](monitoring-pedals-workspace-review.md#december-13-dispatch-and-first-rack-start) show 188.9 and 209.1 µs wake intervals on recovered blocks. All six failed blocks in `auto-first` reached the first claim by 12.9 µs. The revised executor avoids signalling after hard expiry and combines counter writes. `auto-queue` missed in warmup. `auto-proof` failed over 30 minutes. The paired misses in `auto-phase` started all four jobs by 13.6 and 11.2 µs. | Preserve host ownership and the deadline. Do not tune spin or wake strategy for those two early-start blocks. Revisit signalling if an all-cancelled block is caught in a specific wake check. |

## What the simultaneous capture established

The [December 13 evening trace](monitoring-pedals-workspace-review.md#december-13-simultaneous-kernel-and-rack-timing)
matched a live 556.2 µs callback to a 436.2 µs Windows pool query on
its CPU. All four jobs finished within 99.6 µs. Every processor was
interrupted for longer than one period. The same DPS thread waited
for each of two calls. This cannot be avoided by placing the callback
on another processor. Keep DPS running. Its earlier controlled stop
still had two engine misses. Keep the 333.3 µs gate unchanged.

The earlier 549.8 and 351.8 µs jobs remain unattributed because their
recording lacked ETW. Do not infer the cause of an untraced block
from 960-second spacing. In the new trace the pool queries fell about
eight minutes before the extrapolated time.

## What remains after the helper tests

The [reverse-order trials](monitoring-pedals-workspace-review.md#december-13-shorter-helper-waits)
include a 522.4 µs callback with zero event signals and all four
jobs started by 5.5 µs. Another callback spent 424.1 µs after
collection. In the combined December 14 capture one callback spent
353.2 µs in track reduction and serial work. Elsewhere a cabinet
stage spanned 801.0 µs. Its job was still running when each of the
next three callbacks began.
The same NVIDIA service thread was scheduled across both intervals
on a different processor. Keep NVIDIA services running as requested.
The matched comparison below gives insufficient evidence to
change the cab, Reverb or Pad processing.
Further extending the wait or stopping DPS cannot resolve those
observations on its own. The 1,200 µs prototype was removed.

What kept all three ready helpers from running for over 420 µs at
frame 49,763,456? And what delayed the first signal for 227.7 µs
at frame 33,513,760? The scheduler did not switch out the host and
no host interrupt covered either delay. A long graphics DPC on a
different CPU coincided with the second case. That alone cannot
identify a dependency. Check these specific intervals before testing
another wake policy. Distinguish these from the established all-core
interruption and the three CPU 22 driver or power-management overlaps.
The [single-helper comparison](monitoring-pedals-workspace-review.md#december-13-fixed-helper-comparison)
verified fixed placement on CPU 12 in place of CPU 22. Both 35-second
checks passed. Over 30 minutes the alternate and normal placement
missed 17 and 56 engine deadlines respectively. Retain the opt-in
comparison for trace-confirmed interference. Leave the default alone.

Use `python tools/analyze_nam_dispatch.py <run-folder>` on the
four-track `--probe-thread-cycles` evidence. Inspect a future
all-cancelled frame separately for time before dispatch, publication,
each signal and the hard cutoff. Keep the first device callback in
the gate. No new trace can attribute frame 3,945,008 in
`nam-p0-dec13/auto-final48` retrospectively. Repeat without extra
timing for capacity.

## December 14 · compact editor build and normal services

The [visual changes](visual-repairs-2026-12-14.md) affected the short
rack layout. The following requalification used the new Debug executable
`ae3566afe214`, synthetic guitar and clean bass, four racks, 48 kHz, 16
samples, 4× Drive, Pad and Reverb, backing playback, four dry recordings
and repeated control edits. No service, IRQ, power, process affinity,
driver or tone setting was changed. NVIDIA Display Container and DPS
stayed running. Local evidence is in `D:/OpenStudio-QA/nam-stages-dec14`
and `output/playwright/repairs-dec14`.

* **fail** · The first 250-second run `m0-ui-dec14` incorrectly supplied
  the literal placement override `default`. The selector accepts `auto`
  for normal operation and declined this override. Callback CPU −1 and
  zero placed helpers failed the wrapper assertion. Retain this as an
  accidental unplaced comparison only. It recorded 682 engine misses,
  851 worker misses, 69 quarantined blocks and 44 cancelled jobs. The
  nearest marked callback to the projected 960-second recurrence was
  618 ms away. An extrapolated time cannot establish a kernel event.
* **pass** · Repeating with `auto`, `m0-ui-auto-dec14` verified
  callback CPU 16 and helpers 18, 20 and 22. The cycle-traced 250 seconds
  had 750,000 measured callbacks, 10,080 writes and no marked failure in
  measurement or warmup. Mean 59.34 µs, p99 95.05, p99.9 121.09 and max
  241.7. Uniform dispatch to first claim median 3.7 µs, p99 4.8 and
  max 11.3 across 44,118 samples. The unplaced sample had p99 7.9 and
  max 261.0. Retain automatic placement. This short run cannot qualify
  sustained monitoring and the probe does not certify a visible editor's
  painting cost.
* **fail** · The 30-minute uninstrumented `m0-ui-long-dec14` follow-up
  on the same build completed 5,400,000 measured callbacks with 72,072
  live editor writes. Mean 64.17 µs, p99 100.26, p99.9 125.0, maximum
  534.4. The four worker misses coincided with all four engine misses.
  JUCE reported five host overruns. No batches or jobs were rejected,
  cancelled or quarantined. Zero added buffering, grace or configured
  spin. The driver xrun count is unavailable. **pass** for all four dry
  recordings at 86,496,000 frames each, including two seconds of warmup.
  **not_asserted** for tone and audible crackle. This run preceded the
  final EQ-only popup clipping fix, which did not change the executable
  or NAM DSP.

  | Frame | Engine µs | Arrival interval µs |
  | ---: | ---: | ---: |
  | 6,560,896 | 497.5 | 72.1 |
  | 6,560,912 | 534.4 | 503.3 |
  | 52,598,416 | 410.3 | 1,195.3 |
  | 84,281,056 | 484.0 | 930.6 |

  Callback starts from the first to third miss were 959.015 s apart.
  The fourth followed the third by 659.986 s. The first two were
  consecutive blocks. All three distinct clusters started within 20 ms
  of an integer performance-counter second, about 415 s out of phase
  with the old extrapolation for the first cluster. These times do not
  identify a kernel caller. Correlate around actual timestamps instead
  of predicting a fixed phase. Keep both services running.

  **diagnostic_only** · To check whether this was specific to the new
  build, `phase.py` read all 26 original CSVs. Deduplicate engine and
  worker markers by start tick and group adjacent markers no more than
  100 ms apart. In the preceding 25 trials 24 of 400 clusters began in
  the first 20 ms of a counter second, versus 32,561 of 1,627,620
  uniform observations. In the new trial the counts were 3/3 and
  1,299/65,061. Ten earlier trials also contained a pair 958–962 seconds
  apart. This retrospective window was chosen after seeing the new
  result. The runs mix builds, controls and instrumentation. A subsequent
  paired trace should compare on-time and missed blocks from the same
  phase and CPU, with service settings unchanged. See `phase.log`.
* **diagnostic_only** · Reused the simultaneous `m0-paired` ETW and
  cycle capture. A ±20 ms bracket yielded no pairs because dispatch
  sampling was too sparse. At ±60 ms all 226 uniform dispatch samples
  starting during thread 5632 had a preceding and following nonoverlapping
  control, 452 unique controls. Callback median and p99 were 70.0 and
  127.6 µs against 68.6 and 141.5. Publication to first claim medians were
  4.15 and 4.1 µs. Post-collection medians were 10.35 and 10.2 µs.
  Charged host cycle medians were 324,770 and 318,190. Four of eight
  failed batch starts overlapped that thread, but all eight first claims
  were within 6.3–9.9 µs of callback entry. Routine overlap alone does
  not explain the tail. The original 449/125,004 combined sample includes
  another stream. See `paired.py`, `paired60.log` and the two dispatch
  JSON reports. Revisit if a specific stack or all-core event separates
  failing and successful windows. Do not repeat placement or wait sweeps
  for this evidence.

## December 14 · matched interrupt windows and cabinet work

**diagnostic_only** · Re-read the retained `m0-paired` trace around
each of eight failed published batches and 12 distinct successful batches
per failure. Match the same host thread on CPU 16, after warmup, on the
uniform dispatch stride, within 1 ms of the same fractional QPC second.
Exclude all markers and times within one second of a failure from the
control pool. Take the nearest unused matches. The most distant control
was 145 seconds away. The ETW reader reported zero lost events. The
results are retrospective and share a single recording.

| Observation | Failed published batches | 96 matched controls |
| --- | ---: | ---: |
| Callback entry to earliest claim | 6.3–9.9 µs | 5.8–11.9 µs |
| Callback duration | 331.2–516.2 µs | 61.6–130.3 µs |
| Longest individual wake check | 449.0 µs | 3.5 µs |
| Longest interval after collection | 355.0 µs | 18.1 µs |
| Host interrupt time over one period within the callback | 3/8 | 0/96 |
| Thread 5632 scheduled across the first 333.3 µs | 4/8 | 0/96 |
| Gap over 200 µs in retained events across CPUs in that window | 4/8 | 18/96 |

The host interrupt intervals were 435.8, 437.0 and 372.1 µs.
For the other five failures, the host was charged 1,551,000 to
1,905,850 cycles against at most 610,530 in controls. Four overlapped
the display service thread. The other included a 291.5 µs second wake
check while a graphics DPC ran on CPU 1. The 226 successful starts
during that service thread in the earlier analysis matter here. Neither
this scheduling association nor gaps alone establish a driver cause.
No scheduling, service, power or tone setting changed. The first claim
remains within the ordinary range even where later work is late.

The analyzer now reports the last recorded DSP mark separately for a
lane still running at collection. In seven such lanes, four marks were
after callback return by 7.0, 24.5, 546.5 and 16.8 µs. The 546.5 µs
overhang at frame 54,809,504 coincided with three quarantined blocks.
The mark precedes cycle readback and publication. Never count it as
completion at the deadline. The adjacent short run had zero events
across 44,118 uniform dispatch observations. See
`D:/OpenStudio-QA/nam-phase-dec14/{choose.py,compare.log,windows.log,dispatch.json,short.json}`.

### Mono cabinet path and live requalification

Both fixed presets use mono responses (9,600 and 20,000 samples). The
new build prepares only the dual-mono convolver for mono IRs. It avoids
a redundant stereo input copy, result copy and identical interpolation
in steady state, and skips the dry buffer round trip at full wet.
Mode smoothing keeps its sample order even with a mono response. During
IR swaps both old and new paths still participate. Stereo files retain
both engines. No EQ, Drive, oversampling, Pad, Reverb, latency or saved
preset change. The comparison leaves the ASIO policy on automatic and
both NVIDIA Display Container and DPS running.

**pass** · The two executables `67295cf22b4e` and `fdcdcf8b0832`
matched 3,456,352 stereo sample values across 24 cabinet cases each.
The original mono responses and a generated asymmetric 44.1 kHz stereo
IR each ran with both IR mode settings at fixed 16 and 128 samples
and a repeating 13/47/8/32/64/3/127 pattern. The audio was generated
at 48 kHz with 4× Drive, Reverb and Pad. No callback allocation or free
was recorded. The first attempt used the descriptive input field as a
case ID and failed validation before rendering. Corrected to the actual
input key. See `before.log`, `before2.log`, `after2.log` and `cab.py`
in `D:/OpenStudio-QA/nam-phase-dec14`.
**fail** · Offline deadline misses appeared in 8/24 baseline and
10/24 revised cases. These short renders verify integrity and are
unsuitable for ranking capacity. The baseline ran during a build.

**fail** · The first 60-second Audient run had five measured engine
misses, six worker misses including one warmup miss, six host overruns,
three quarantined blocks and zero cancellations. The first callback
took 402.4 µs. A later wake sequence took 289.7 µs, but the other
four measured engine misses had first claims within 14.4 µs. This
Debug build records cycles without per-stage instrumentation. See
`live-short.json` and `m0-cab-short`.

**fail** · At 48 kHz, 16 samples and 4× Drive over 30 minutes without
extra timing probes, `m0-cab-sustain` measured 5,400,000 callbacks,
71,288 editor writes, 33 engine and 26 worker misses with 25 overlaps,
seven quarantines, seven cancelled jobs, 34 host overruns and no
all-zero block. 41 distinct frames carried a marker including quarantines.
All four dry recordings passed. Mean 77.10 µs, p99 158.85, p99.9 199.22
and maximum 570.0. The process averaged 0.767 equivalent cores over
1,790 seconds. The prior `m0-ui-long-dec14` measured 0.657. The new
uniform five-minute medians ranged from 63.0 to 82.9 µs, compared
with 60.9 to 61.1 in that earlier run. This recording has no ETW.
Do not attribute individual stalls from their spacing.

**diagnostic_only** · A subsequent A/B/B/A comparison ran both builds
with byte-identical packaged web assets, the same device, settings,
presets and synthetic workload, 75 seconds each without extra probes.
Each processed 225,000 measured callbacks. All six new live runs passed
recording and integrity checks. A is before the cabinet change. B is
after it. See `live.log`, `a1.log`, `b1.log`, `b2.log` and `a2.log`.

| Run | Mean µs | p99 µs | Max µs | Engine / worker / host | Result |
| --- | ---: | ---: | ---: | --- | --- |
| A1 | 64.40 | 123.70 | 324.9 | 0 / 1 / 1 | fail |
| B1 | 69.80 | 136.72 | 318.2 | 0 / 0 / 0 | pass |
| B2 | 57.66 | 100.26 | 217.6 | 0 / 0 / 0 | pass |
| A2 | 57.37 | 92.45 | 279.0 | 0 / 1 / 1 in warmup | fail |

Keep the smaller mono engine footprint and measured sample parity.
No consistent reduction in total callback time was demonstrated.
**not_asserted** · Driver-specific xruns, tone and audible crackle.
A useful next capture would isolate wall time and charged cycles around
the convolution head and tail in a live build, alongside kernel stacks.
A host interrupt longer than the entire period remains a separate hard
limit. Do not retest service stops or add buffering to obtain a pass.

### Final comparison with the earlier processing path

**pass** · The Debug executable with SHA-256 prefix `fdcdcf8b0832` passed
206 native checks with no failures, 18 **diagnostic_only** results and
eight **not_asserted** checks. Coverage includes IR swaps, state recall
and bypass. See `nam-phase-dec14/cab-full.log`. The signal review compared
the same synthetic guitar and bass inputs against `nam-stages-dec14`.
Six headroom cases matched 5,184,000 PCM values. The 31 pedal cases
matched 28,272,000 more. See `headroom/review.json`, `pedals/review.json`
and the matched audition page `pedals/listening/index.html` in
`D:/OpenStudio-QA/nam-phase-dec14`. These comparisons exercise offline
output. The live deadline result remains **fail**. Listener approval
of tone remains **not_asserted**.

## Keeping the history current

The [CSV](nam-monitoring-runs.csv) is an append-only index of native
probe `result.json` files. The December 14 inventory covers 243 distinct
reports, 298 measured case rows and one setup failure. The original
October roots are under `output/review/` and the December roots under
`D:/OpenStudio-QA/`. Append `/result.json` to the run identifier under
the relevant parent to locate the evidence. The report hash identifies
the original bytes. Keep recordings, traces, presets and user paths local.

* Filter by build, preset hashes, workload, rate, requested and final period,
  track count, oversampling, recording, editors, worker settings, duration
  and instrumentation. Equal folder names under different roots are different
  runs. Preset hash prefixes are `1afc0598dc23` for guitar, `ba8eb65ebeff` for
  clean bass and `0464402ad758` for driven bass.
* For `nam-handoff-dec13`, the number following `m` is the requested
  hardware wait in µs. Verify `workerDiagnostics.workerMonitorMicroseconds`
  in the report. The CSV's active spin field is separate. Only
  `m64-comparison` in that directory used the service stop.
* Blank fields mean the source did not report a value. A row with no case
  number preserves a failed setup. Preserve failed integrity rows and exclude
  them from speed comparisons. Use each report's original capacity rules.
  Older probes lack some current host and worker checks. Engine, worker and
  JUCE host counts can overlap. Never add them as distinct audible events.
* After a new test, add the hypothesis, changed variable, comparison,
  decision, evidence identifier and reason to revisit it here or in a linked
  review. Include a failed or stopped attempt even when it wrote no JSON.
  Note external tracing and temporary placement overrides explicitly.

From the repository root, pass the named evidence folder containing the
run directories. Re-indexing unchanged reports adds no rows.

```powershell
python tools/index_nam_live_runs.py D:/OpenStudio-QA/nam-stages-dec14
```

## Browser monitoring

The [browser A1 monitoring review](../frontend/web/live/nam-performance.md) records the separate worker timing gate, muted AudioWorklet comparisons and local allocation instrumentation. These trials produced no native live probe reports.
