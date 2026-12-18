# NAM monitoring and Speech & Voices

December 12, 2026 · development checkout based on `e989f7af`

## What to do next

The [December 12 editor-load and pedal follow-up](monitoring-pedals-workspace-review.md)
records the 30-minute editor run, two bass presets, separate rack and
master headroom, native PCM comparisons and app-wide UI checks. The
[speech report](speech-workspace-validation.md) retains the latest
portable and Windows native results. Earlier trials below used different
workloads. Keep the failed windows when deciding on live monitoring.

The [NAM contract](nam-rack.md#four-track-live-monitoring-acceptance-target),
[original dubbing plan](dubbing-implementation-plan.md) and
[approved speech increments](speech-workspace-validation.md#approved-plan-and-open-qualification)
cover different tests. The following order uses completed work as a baseline.
The local December 11 design and implementation plan remain under
`build/speech-design-approval/`. The checkout includes changes outside these
areas. This review is focused on the audio callbacks, DSP, workers and delivery.

| Priority | Work and dependencies | Evidence required to close |
| --- | --- | --- |
| P0 · Monitoring interruptions | Retain the [scheduler and interrupt evidence](#windows-scheduling-investigation) and all failed trials. Repeat sustained 44.1 and 48 kHz runs with both bass tones, 4× Drive, open editors, live parameter changes, playback and recording. Correlate any remaining losses with the exact callback and worker timeline. | Every monitored block completes at 16 samples, with zero skipped, cancelled or rejected jobs, no host overruns and verified continuous raw takes. Report unsupported driver counters separately. Keep 8 samples as a separate stretch test. Preserve the model, IR, tone and latency. |
| P0 · Actual guitar and bass | With instruments reconnected, record dry inputs separately using the reported presets and settings. Keep a local reference take and timestamp any crackle. Compare the same passage in the monitor and offline render. Lower track faders until the sum has headroom, then compare Pad off, Reverb off and the original state at matched levels, allowing tails to drain. | Identify whether each event is present in the raw take, in an isolated rack render, in the summed mix, or only in monitoring. Recheck any proposed change against the same passage and get the player's verdict. Never treat a silent test output as a listening pass. |
| P0 · Bengali quality | Keep the failed 12.13 s case, both intervals, the 5.97 s experiment and the 84-file matrix. Obtain [permitted, transcribed, matched recordings](speech-workspace-validation.md#recordings-for-the-next-listening-pass). First compare one consenting bilingual speaker. Hold text, seed, reference trim and model revision fixed. Compare IndicF5 Hindi and Bengali with same-language and cross-language prompts, and BanglaBox Bengali. | Score inserted or lost words, negatives, endings, numbers, names, mixed words, pauses and naturalness separately. Use three native speakers and at least 20 held-out lines per language for broader acceptance. Only trial a bounded timing change on mismatched scripts if listening confirms improvement without regressions on already working references. Keep subtitle text and provenance unchanged. |
| P1 · Speech under load | Reuse installed packs. Alternate playback-only windows with cold and warm generation at ordinary buffers on the same session. Extend to sustained real projects with FX, then test worker concurrency limits if misses recur. Measure time to first nonzero output, completion, memory, host and worker misses separately. | Repeatable uninterrupted playback, cancellation and prompt reuse with no cross-project state. Retain failures at small buffers. Measure actual audible latency separately by loopback. |
| P1 · Capture and picture | Select the physical mic in the app with the speaker present. Compare the reviewed interval to the stored one, retake, interrupt the input, switch projects and reopen. Use a flash and click on a known frame to measure display and output latency. Check overlapping lines and a long replacement by ear. | Exact reviewed interval, no leaked private words, verified recovery, measured offset and listener sign-off on the delivered scene. The ambient microphone and file decoding checks do not measure physical sync. |
| P1 · Setup and recovery | Use a spare removable drive and isolated data root. Measure free space before staging. Exercise gated access refusal, first dependency install, cancellation, disconnect during staging, restart, repair, offline reopen and removal. | Script and old receipt survive failures, only owned files are removed, no large fallback writes to C:, and offline readiness is verified after repair. |
| P2 · Wider acceptance | Check real OS scaling, five first-time users, each supported Qwen narration language, and separate native Linux and Mac device, storage and project runs. | Record machine, build, actual language and failures. Retain full and focused browser outcomes separately. |

HDR delivery, camera capture, research engines, 96 kHz/16-sample qualification,
installed builds and release certification remain separate work. Publishing and
deployment stay with the maintainer.

## How the interruption can happen

The callback reserves slot zero for its own thread before publishing the
remaining independent NAM jobs. A late helper can still own its processor
after the callback has to return. Previously, while that worker was active,
the next callback skipped every lane queued in that batch. This could silence
both tracks even when the callback's own lane had finished.

On an unchanged routing snapshot the callback now checks the frozen slot
index directly. It processes fresh input on its completed reserved lane while
leaving all helper slots alone. The same-graph check is linear in the number
of tracks across the block, replacing a scan per track. A changed snapshot
still uses processor identity. The snapshot remains pinned and no new batch
starts until all owners retire. The raw recording tap and summation order are
unchanged. A missed helper can still interrupt its own track.

The Pad's upper noise layer uses parallel low-pass outputs 12 through 22 to
form bands 13 through 23. Both channels now skip 12 unused filters each.
The full-band envelope bank, modulation, carrier, recursive tank and tail
rules remain intact. Fixed per-band thresholds and weights are computed at
compile time. No new audio-thread allocation, lock, oversampling change,
gain compensation or device buffer is involved.

## Pedal processing at 16 samples

December 12 Windows Debug follow-up, original executable `f5eb21a34232`
and revised executable `c6e053def77d`. The [pedal processing rules](nam-rack.md#four-track-live-monitoring-acceptance-target)
preserve the clipping curves, all three warm Fuzz voices, the Octaver filter
bank and the selected oversampling. The saved presets and device preference
were left in place.

**pass** · The realtime self-test passed 15 executor checks, 47 engine
checks and the eligibility fixture including 96 blocks of exact serial and
worker parity. The full headless NAM suite recorded 206 pass, 0 fail,
18 diagnostic_only and 8 not_asserted. The drive check compares each lane with an independent
reference at 2×, 4× and 8×, including the diode stage and final blend.
Fuzz matched two mono instances through voice changes, gate activity, an
isolated impulse, bypass and reactivation. Octaver matched separate mono
outputs and excitation gains at all six resampling phases through a profile
morph, a one-sample stereo split, wet voice retirement and return. Its
nonfinite-input test counted both affected lanes.

**pass** · The isolated pedal matrix used synthetic guitar and bass through
their respective rack profiles. It covered 16-frame mono and independent
stereo at 4×, uneven 7/17/3/128/11-frame mono blocks at 2× and 16-frame mono
at 8×. All 44 cases ran three times per executable. All 264 channel hashes
and 44 exported WAVs matched between executables. Both versions completed
215,208 measured blocks without a deadline miss. The callback probe reported
zero allocations and frees. See `D:/OpenStudio-QA/pedals-dec12/` under
`baseline` and `candidate` for the manifests, reports, audio and hashes.

**diagnostic_only** · Median of three per-run mean processing times in
microseconds at 48 kHz, 16 frames and 4×. Each time includes one complete
rack callback with amp, cab, EQ, compressor and time effects disabled. The
four-pedal setting enables Octaver, Fuzz, Precision Drive and Distortion.
These are local wall-clock timings with the offline process limited to
logical processors 16, 18, 20 and 22. They exclude device and worker overhead.

| Active pedals | Guitar before | Guitar after | Bass before | Bass after |
| --- | ---: | ---: | ---: | ---: |
| Bypassed | 13.14 | 13.13 | 16.26 | 16.27 |
| Fuzz | 15.05 | 14.13 | 18.17 | 17.34 |
| Distortion | 25.15 | 24.07 | 28.37 | 26.70 |
| Octaver | 19.92 | 16.60 | 23.14 | 19.78 |
| Four pedals, mono | 34.94 | 29.47 | 37.91 | 32.73 |
| Four pedals, independent stereo | 43.67 | 43.25 | 52.64 | 52.54 |

At 8× and 16 frames, the same four-pedal mono comparison measured
46.55 to 39.87 µs for guitar and 49.99 to 42.76 µs for bass. These are
offline pedal figures. The live runs below explicitly request 4×.

**diagnostic_only** · In the shorter run, independent stereo guitar p99
increased from 50.7 to 63.2 µs. The longer comparison (`control`, `revised`)
repeated 16 configurations five times with a 300 ms warmup and 1.6 seconds
of measurement. Stereo guitar p99 was 50.2 and 49.9 µs respectively. Mean
times for independent stereo changed by less than 0.2 µs for both instruments
with all four pedals on. The repeatable gain was on centred mono input.

| Four pedals, mono | Original mean | Revised mean | Reduction | Original p99 | Revised p99 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Guitar | 34.85 µs | 29.57 µs | 15.1% | 40.5 µs | 34.3 µs |
| Bass | 38.03 µs | 32.15 µs | 15.4% | 44.2 µs | 37.3 µs |

**pass** · The longer test matched another 160 channel hashes and 16 WAVs
and reported zero deadline misses or callback allocations and frees over
384,000 measured blocks per version. Each timing column uses the median of
the five repeats. The local scripts `bench.py`, `pair.py`, `compare.py` and
`compare-pair.py` accompany the reports. The initial discarded manifest
overrode the effective cabinet switch alone and failed preset readback.
The measured runs set both the requested and effective cabinet switches
off and checked the restored values before timing.

**pass** · With amps and cabinets restored, all 48 exported WAVs matched
the original full-rack references in `rack-review-dec12/before-wav`.
The 72 two-rack runs passed signal integrity and reported zero callback
allocations or frees. The matrix includes the clean and driven bass presets,
guitar with Distortion on, and four Reverb/Pad configurations.

**fail** · In that serial offline matrix, 22 of 24 eight-frame runs missed
at least one deadline (181 of 216,000 measured blocks), as did 14 of 24
sixteen-frame runs (121 of 108,000). All 13,512 measured 128-frame blocks
met their budgets. This test runs two racks sequentially on the test thread.

**pass** · A separate comparison limited both offline executables to the
same four logical processors. It repeated all eight 16-frame configurations
four times. Both builds completed 144,000 measured blocks each with zero
misses, callback allocations or frees. All 128 output channel hashes and 16
WAVs matched. Both versions restored the driven bass preset without an
external cabinet IR. See `duo-control`, `duo-new` and `duo-comparison.json`.

**diagnostic_only** · For the saved Reverb and Pad settings with guitar
Distortion enabled, the median of the four mean two-rack times went from
82.40 to 80.19 µs with clean bass and 57.79 to 57.07 µs with driven bass.
Those presets leave Fuzz and Octaver off. The change in scheduling
conditions prevents attributing the earlier misses to a particular pedal.
The application process affinity and the existing live ASIO policy are
unchanged by this pedal work.

**pass** · Two short parallel Audient ASIO tests at 48 kHz, 16 frames and
4× used four armed racks, four synthetic playback tracks, meter polling,
−12 dB track faders and the production recorder. Each measured 60 seconds
after a two-second warmup. The probe discarded physical input and silenced
physical output. All eight raw mono files had the expected 2,976,000 frames
and every sample matched the synthetic source within the 16-bit tolerance.
There were zero worker deadline misses, rejected or cancelled jobs,
quarantined blocks or reported host overruns. The device settings file
retained its original SHA-256 digest. See `live-clean` and `live-driven`.

| Bass preset | Measured callbacks | Mean | p99 | Maximum | Engine misses |
| --- | ---: | ---: | ---: | ---: | ---: |
| Clean | 180,000 | 58.42 µs | 85.94 µs | 271.8 µs | 0 |
| Driven | 180,000 | 50.53 µs | 71.61 µs | 147.1 µs | 0 |

**not_asserted** · Real-instrument tone, perceived crackle and long-session
stability require separate listening and sustained monitoring. The ASIO
driver does not expose a separate underrun counter. The earlier
[system-wide pause](#recurring-pause-with-nam-bypassed) with the racks
bypassed remains relevant.

## Windows scheduling investigation

December 12, Windows 11, Ryzen 9 7900X, Audient USB ASIO. The private
files are in `D:/OpenStudio-QA/nam-scheduler-dec12/`. Keep the kernel ETL
local. The synth feeds separate guitar, bass, guitar and bass inputs into
four armed tracks. The recording tap is dry. Only the test faders are
lowered 12 dB, after the racks. The capture, cabinet, Pad, Reverb and 4×
Drive settings remain loaded. Physical inputs are discarded and hardware
outputs stay silent.

### Scheduler and interrupt evidence

**fail** · Baseline Debug `9c5f936c691e`, 48 kHz, 16 frames, two seconds
of warmup plus 24 seconds per take, with thread-cycle telemetry enabled.
The engine timer covers the measured interval. Worker and JUCE host
counters include startup. Their misses can overlap.

| Bass | Measured blocks | Engine misses | Worker misses | Quarantined | Host overruns |
| --- | ---: | ---: | ---: | ---: | ---: |
| Clean | 72,000 | 14 | 43 | 16 | 15 |
| Driven | 72,000 | 4 | 8 | 1 | 5 |

**diagnostic_only** · Windows Performance Recorder captured context switches,
ready threads, image loads, interrupts and deferred procedure calls. The
reader reported 1,234,052 selected switches, 622,765 ready events, 441,927
interrupt and deferred-work records and zero lost events. Matching the
10 MHz QPC clock, CPU and thread ID succeeded on every retained callback
start (72,012 rows). The uniform sample includes every second callback,
supplemented with every engine duration miss.

All 18 measured overruns started on logical CPU 1. None showed the
callback switched off CPU in the timed interval. The union of overlapping
`dxgkrnl.sys` and `nvlddmkm.sys` interrupt and deferred-work intervals
was 263.9–369.8 µs for clean bass and 266.3–353.6 µs for driven bass.
The entire block budget is 333.33 µs. This overlap explains lost time
on this machine. It does not establish a driver defect or explain every
late job. Of 29 clean-case jobs unfinished at collection, 27 were bass
jobs and only six overlapped more than 10 µs of interrupt work.
The first batch on both openings missed without a large interrupt.
See `parsed/read.log`, `attribution.json` and `interrupts-by-cpu.json`.

### Changes under test

* The 20,000-sample clean bass cabinet put a burst of historical partition
  products on a single block. In a stressed 120 µs polling trial, 628 of
  638 adjacent miss intervals were multiples of 16 callbacks or one
  callback beyond. A 256-sample tail partition spans 16 such callbacks.
  JUCE now accumulates the older spectra as the input window fills. This
  preserves the prior sum order, current FFT, overlap and output timing.
* The eight-channel model uses an AVX kernel on supported MSVC x64
  systems with SSE2 fallback. An isolated 16-frame product measured
  105.7 ns in Eigen, 64.0 ns with SSE2 and 28.1 ns with AVX. These are
  medians of seven microbenchmark timings, **diagnostic_only** for the
  application. All 25,700 randomized products matched Eigen byte for
  byte across 1–257 frames. The app selects this path up to 128 frames.
* A [scoped ASIO policy](nam-rack.md#four-track-live-monitoring-acceptance-target)
  warms executable pages off the callback, then separates the callback
  and the first three workers on eligible systems. There is no added audio
  buffer. The 420 µs and 120 µs polling trials had 353 and 639 worker
  misses over 19 seconds each before the cabinet change. Event sleep
  remains the default. Process-wide masking, grace periods and permanent
  busy waiting are excluded.
* Three of four automatic-placement trials on `92364c32ce67` passed for
  30 seconds. In the fourth, the driven case missed once in warmup and
  once in measurement. At frame 766384 the jobs started about 300 µs
  after dispatch. JUCE's event signal takes a mutex shared with its
  waiter. Windows workers now use auto-reset kernel events prepared
  before publication and closed after join. This removes a blocking
  path. The timing trace alone cannot identify a particular lock owner.

### Signal and execution gates

**pass** · `rack-parity.json` records equal SHA-256 digests for all 48
original and revised WAVs across two bass presets, two racks per render,
8/16/128 frames and four saved or overridden Reverb/Pad configurations.
The shuffled serial matrix passed processing integrity in all 72 runs.
The Debug CRT probe reported zero allocations and frees during warmup and
measurement. The Windows self-test passed all 15 executor and 45 engine
checks, plus eligibility and 96 blocks of exact serial/worker parity.
The long stereo response matched byte for byte after reset across 256,
16 and uneven windows. A separate preparation test measured a maximum
PCM difference of 1.49 × 10⁻⁸ over 110,592 samples and zero added cabinet
latency.

**fail** · The offline timing gate recorded misses in 18/24 eight-frame
cases, 14/24 sixteen-frame cases and 0/24 at 128. At 16 frames the saved
clean pair's median p99 fell from 167.9 to 124.9 µs and the three repeats
had two misses versus 26 previously. The driven pair went from 93.2 to
85.5 µs with zero misses in both sets. These are separate serial tests
under variable machine load, **diagnostic_only** for live monitoring.

### Loaded ASIO trials

Debug `f5eb21a34232` ran the synthetic workload with four additional
backing tracks, transport, full recording and meter polling. The callback
used logical processor 16 and the first three helpers 18, 20 and 22 on
this device. Other machines select their own cores or skip placement.
Per-job cycle instrumentation, polling between batches, recovery grace
and kernel capture were off. Every trial opened the device anew.

**pass** · These four 45-second windows had zero engine, worker or host
misses, zero quarantined, cancelled or rejected jobs, no silent blocks
and no samples at full scale. All 541,088 batches including two seconds
of warmup per run completed. The raw files matched the requested frame
counts and all 34,629,632 samples across 16 tracks were within the
declared PCM16 tolerance. `verification.csv` records the per-run counts.

| Run | Rate | Bass | Measured blocks | Mean µs | p99 µs | Max µs | Budget µs |
| --- | ---: | --- | ---: | ---: | ---: | ---: | ---: |
| native-0 | 48,000 | Clean | 135,000 | 56.69 | 83.33 | 288.4 | 333.33 |
| native-1 | 48,000 | Driven | 135,000 | 56.27 | 108.07 | 220.6 | 333.33 |
| native-2 | 44,100 | Clean | 124,031 | 75.33 | 143.14 | 316.5 | 362.81 |
| native-3 | 44,100 | Driven | 124,031 | 66.34 | 128.97 | 262.3 | 362.81 |

**fail** · The longer clean-bass repeat at 48 kHz exposed a remaining
capacity loss. For `confirm-clean`, 540,000 measured callbacks over 180
seconds had a mean of 74.25 µs and p99 of 145.83 µs. Frames 1,120,016
and 2,070,000 took 484.4 and 352.6 µs. The worker deadline was crossed
four times and the JUCE host recorded three overruns. There were no
cancellations, quarantines, rejections, all-zero blocks or full-scale
samples. The four dry takes passed. This result keeps the sustained gate
open. No kernel trace accompanied these two individual events.

**pass** · The equivalent 180-second `confirm-Driven` repeat completed
540,000 measured callbacks, mean 57.17 µs, p99 106.77 µs and maximum
248.8 µs. Engine, worker and host misses were all zero. All four raw
takes verified. This is a bounded result for the driven preset.

### Sustained result at 48 kHz

| Bass | Seconds measured | Callbacks | Mean µs | p99 µs | Max µs | Engine / worker / host misses | Capacity |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| Clean | 1,800 | 5,400,000 | 65.29 | 98.96 | 527.5 | 1 / 1 / 1 | fail |
| Driven | 730 | 2,190,000 | 55.10 | 82.03 | 269.4 | 0 / 0 / 0 | pass for this window |

**fail** · At frame 40,571,136 of `long-clean`, 14:03.232 into the
measured interval, one job and one worker reader were outstanding at
collection. This misses the 333.33 µs budget. Keep the three counters
separate, as they can reflect the same event. No quarantine, cancellation
or all-zero block was necessary to fail. A missing individual rack can
be audible even when other tracks keep the mix nonzero.

**pass** · Including warmup, each of the four clean recordings contained
86,496,000 frames. All 345,984,000 samples were within the PCM16 tolerance.
The largest absolute error was 0.000030514, below 0.000061036. The monitor
peak was 0.568, with no clipped samples. The driven run verified another
140,544,000 dry samples. The full NAM regression on the handoff executable
reported 206 pass, 18 diagnostic_only, eight not_asserted and zero fail.
Seven focused checks on the shared convolution engine passed, including
IR preparation, source blending, motion and reverb crossfades.

**diagnostic_only** · In a separate three-minute clean capture with job
timing enabled, frames 8,000,912 and 8,000,928 took 528.0 and 470.9 µs.
All four jobs in the first batch started 4.3–7.3 µs after dispatch. Both
guitar jobs lasted over 510 µs but accumulated only 252k and 254k thread
cycles. Both bass jobs were still running at collection. The next callback
also had one unfinished bass job. There were no dropped job records.
The 90-second driven diagnostic had zero misses and peaked at 140.4 µs.
Thread cycles alone cannot separate descheduling, firmware and interrupts.
The second WPR recording did not start because Windows elevation remained
pending. The baseline ETL cannot attribute a later event to a driver.
The four short runs and both uninstrumented 180-second repeats preceded
that prompt. Windows still showed a consent process during the later
diagnostic, sustained and bypass runs, even after the requesting launcher
was stopped. Desktop activity was uncontrolled. Repeat with the normal
desktop and active editors before generalizing to an interactive session.

### Recurring pause with NAM bypassed

**diagnostic_only** · The 528.0 and 527.5 µs outliers started
959.979981 seconds apart on the same 10 MHz monotonic clock. Another
outlier had occurred 958.018635 seconds earlier. To test the timing
hypothesis, the next control ran across a predicted recurrence two
intervals after the 30-minute run's outlier. It kept the device, four
armed recordings, playback and meters active, with host bypass on all
four racks. A separate local program observed QPC and thread cycles on
logical CPUs 4, 8 and 12, outside the four selected audio lanes. It
sampled for 24 seconds around the prediction. Each CPU recorded exactly
two gaps of at least 75 µs. No records were dropped.

| Common gap | Start relative to prediction | Interval observed on all three CPUs |
| --- | ---: | ---: |
| First | +15.055 ms | 437.8 µs |
| Second | +15.567 ms | 386.6 µs |

The gaps were simultaneous across two cache groups. Each interval
exceeded one 48 kHz/16-frame budget. The observers counted just
8,460–14,100 thread cycles per gap. The bypassed callback itself passed
the 90-second control, peaking at 70.6 µs. The gaps therefore do not
require a loaded amp, cabinet, Pad or Reverb. They do not establish an
audible click or a specific cause. No matching event appeared within
three seconds in the enabled Windows System, Application or thermal
operational logs. Detailed Task Scheduler logging was disabled.
See `witness.cpp`, `witness.csv`, `control-check.json` and
`bypass-clock/result.json`. Treat the observed recurrence as a lead
for the next trace, not a guaranteed timer.

The [December 13 follow-up](monitoring-pedals-workspace-review.md#the-16-minute-stall-with-openstudio-closed)
captured the recurrence with simultaneous kernel scheduling, interrupt
and independent timing records. Two Windows memory-pool queries associated
with Diagnostic Policy Service interrupted every core while OpenStudio
was closed. Separate live runs still missed deadlines with both fixed
and flexible placement. Keep zero-miss acceptance, full model size,
4× Drive and same-block monitoring intact.

The [December 13 block-level trace](monitoring-pedals-workspace-review.md#december-13-per-block-kernel-trace)
recorded four other failed callbacks outside the pool queries. The
[EQ and Reverb checks](monitoring-pedals-workspace-review.md#december-13-eq-and-reverb-comparison)
cover the revised build with editors, changing controls, four recordings
and four backing tracks. At 16 samples the 30-minute flexible-placement
checks missed 5 and 8 engine deadlines at 48 kHz, and 14 each at 44.1 kHz.
Disabling Pad and Reverb together still left two misses in a separate
three-minute control. P0 remains open.

**not_asserted** · The ASIO driver returned −1 for its own xrun counter.
The JUCE host counter is independent. Callback arrival intervals include
driver batching and do not directly measure lost output. The headless
device probe excludes native editors and does not route sound to speakers.
Physical guitar and bass input, audible monitoring, round-trip latency,
listener acceptance, the 8× saved device preference and Release qualification
are separate from these 4× measurements. Keep 96 kHz/16 deferred.

## December 12 follow-up

The newer evidence is in `D:/OpenStudio-QA/rack-p0-dec12/`. Keep the earlier
measurements below for comparison. Windows Debug `16fb7406c688` includes
the drive changes and a stricter measurement. A JUCE host overrun fails
overall capacity even if the narrower engine timer passes. Build
`35af88b466a0` also optimizes the bass model. The final probe adds an
interruption guard. That earlier handoff executable was `9c5f936c691e`.

### What caused late blocks

**diagnostic_only** · At 48 kHz the whole 16-frame callback has 333.33 µs.
The 4× synthetic baseline with four loaded racks took 83.89 µs on average
over 15 seconds, yet had 18 engine duration misses, 26 worker deadline
misses, five quarantined blocks and 19 host overruns. Serial work averaged
230.73 µs with 2,243 duration misses in ten seconds. The figures include
different sources of delay and cannot be added. A 450 µs worker poll still
had nine worker misses. Pinning selected helpers in a diagnostic build
reduced some outliers but the callback itself still stalled. In one trace
56 of 64 missed batches involved the callback on logical processor 1.
One job took 394 µs with 354k thread cycles. That disparity is consistent
with time off CPU. It cannot identify a particular driver or interrupt.
That baseline used neither a CPU mask nor continuous polling by default.

Temporary stage instrumentation in `stage-0` found Drive the longest guitar
stage in 2,590/2,626 and 2,623/2,627 sampled jobs. The bass amp dominated
both bass lanes. Late wakeups and unusually long jobs after timely wakeups
both occurred. No single average load number predicts the loss. The
instrumented runs are for locating costs, separate from clean timing runs.

### Implementation and exact-output checks

The executor gives each spare helper first choice of the same lane for an
eligible batch. The shared queue can claim a delayed lane. One atomic state
transition owns each job. The callback retains its reserved lane, the same
deadline and the original mix order. The optional probe captures per-lane
timestamps, state, logical processor and cycles without reading the live
processor's buffers. A still-running job has no recorded finish time.

On identical stereo blocks, Precision, Screamer and the pre-diode
Distortion circuit can now compute one channel and mirror the samples
and state. Every channel history must match. This leaves different
inputs and unequal tails independent and keeps all 4× stages active.
There is no automatic change of gain, model, IR, lookahead or device period.

**pass** · All 15 executor checks, eligibility and 43 engine checks passed
on the drive, bass and handoff builds (`rt-final.json`, `rt-tile.json` and `rt-guard.json`). The drive test covers unequal
neighbours, an impulse confined to the final sample of one channel, rejoined
inputs and control changes at 2×/4×/8×. The drive and bass builds each ran the full NAM suite, which
reported 206 **pass**, 18 **diagnostic_only**, eight **not_asserted** and
zero failures. The 24 two-rack scenarios repeated three times with zero
processing-thread allocations or frees reported by the Debug CRT. All 48
output WAVs matched the original hashes from before both Pad and Drive
changes. See `drive.json`, `drive-full.log` and `rack-parity.json`.

**diagnostic_only** · The median average time of two independent offline
racks at 16 samples was 62.89 µs dry, 82.69 with Reverb and 102.18 with
Pad enabled. Saved-state runs measured 86.92 µs versus 85.92 before these
changes. At 128 samples the same saved comparison was 697.69 versus
765.74 µs. CPU load varied. These runs establish output identity on the
fixtures, without evidence for a uniform end-to-end speedup.

### Eight-channel bass model

**diagnostic_only** · The actual preset requests selected the smaller
three-channel A2 guitar network and the full eight-channel bass network.
Both have 23 dilated layers. In `control-jobs`, 293 of 296 jobs still running
at collection were on the two bass lanes. Of 209 missed batches, 145 had
at least one unfinished helper that started within 15 µs of dispatch.
Faster wakeup alone would leave those long-running jobs.

The pinned NAM Core patch uses SSE2 on baseline MSVC x64 to multiply an
8×8 matrix by four frames at a time. The final one to three frames use
the same dot products one frame at a time. It accumulates each product
before adding the destination, like the Eigen path. Larger blocks above
128 frames and other targets retain Eigen. The three-channel kernel,
weights, residuals, activation and history are unchanged. CMake now
invalidates the dependency patch step when the patch list changes.

**pass** · Direct randomized comparisons against Eigen covered lengths
1 through 257 with 100 inputs each on VS 2022 and VS 18. All 25,700
comparisons per compiler were bit-identical. On VS 18 the 16-frame median
was 105.1 ns for Eigen and 63.2 ns for four-frame tiles. See `small18.cpp`
and `small18.log`. With the new kernel, 72 offline runs had no measured
callback allocations or frees. All 48 WAVs again matched the original
hashes (`tile-parity.json`). The serial offline capacity check still
reported **fail**.

**diagnostic_only** · Median two-rack saved-state processing times at
8/16/128 samples changed from 47.84/86.92/697.69 to 42.83/78.13/601.15 µs.
The paired live traces show median bass job durations of 78.3 and 70.9 µs
before, 53.6 and 53.1 µs after. Median thread cycles fell from 370k and
335k to 253k and 251k. Case load and logical processor placement varied.
The new `tile-trace` still had 57 misses, including one during warmup.
All jobs were complete by observation in 49. The callback lane started on
logical processor 1 in 51. The 32 callback jobs over 250 µs all started
there and took a median 346.2 µs for 238k cycles, near the overall median
233k cycles. A thread cycle counter cannot identify the interrupt source.

### Audient ASIO, 4× Drive and synthetic recording

This is a silent Windows hardware callback, with physical inputs discarded.
Use the local `run-session.ps1`, `run-controls.ps1` and `run-tile.ps1` from
the repository root with fresh output names. The control faders were −12 dB
after the racks. All full cases include two seconds of warmup. Worker and
host counts include warmup. Engine duration counts exclude it.

**pass** · On the drive build, all 12 short 128-frame checks passed across
two and four tracks, both rates and both bass presets, including four
backing tracks and meter polling. Across the matrix, longer repeats and
controls, 104 raw recordings matched 50,946,048 expected frames and the
sample tolerance. **fail** · Only one of eight four-rack 16-frame cases
and one of four two-rack cases passed. The 24-second clean and driven
repeats had 309 and 16 worker misses. At 48 kHz with two guitars and two clean bass
racks, disabling Pad still gave 57 worker misses in 12 seconds. Disabling
Reverb gave 159. Host bypass reduced engine time to 13.63 µs on average
but one job was cancelled and the host counted one overrun. These were
separate runs. Their differences cannot rank effect quality or cost.

After the A2 change, each matched case below recorded four tracks for
ten measured seconds. Every 128-frame companion passed with zero engine,
worker or host misses. All 40 raw takes passed. The table shows 16 frames.

| Rate / bass | Additional load | Duration misses | Worker misses | Quarantines | Host overruns | Capacity |
| --- | --- | ---: | ---: | ---: | ---: | --- |
| 44.1 kHz clean | None | 0 | 2 | 2 | 0 | fail |
| 44.1 kHz driven | None | 23 | 30 | 0 | 28 | fail |
| 48 kHz clean | None | 1 | 10 | 4 | 1 | fail |
| 48 kHz driven | None | 0 | 0 | 0 | 0 | pass |
| 48 kHz clean | Four backing tracks and meter polling | 0 | 5 | 3 | 0 | fail |

**fail** · The next two 24-second attempts had device interruptions.
In `tile-repeat` the final block size was 8 instead of 16. Each dry file
matched the 622,672 delivered frames, short of the requested duration.
In `tile-driven-repeat` a gap reached 4.545 seconds. The recorder stopped
at 227,264 frames per track, but the harness counted 652,064 frames as
callbacks resumed. The writer reported no overflow. These runs are invalid
for timing comparison. Both restored the driver settings. Which process
or device event caused the interruption is unknown. The new guard stops
counting at an early device stop, restart or error and records the final
rate and period. It never treats subsequent silence as a valid take.

**pass** · The guarded retries completed on the final Debug build. Each
24-second run plus two seconds of warmup had one start, no early stop or
driver error, and final readback of 48 kHz/16. All eight raw files matched
1,248,000 frames each. **fail** · The processed signal still lost work.

| Bass | Mean µs | p99 µs | Engine misses | Worker misses | Quarantines | Cancelled jobs | Host overruns | All-zero blocks |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Clean | 119.06 | 234.38 | 15 | 187 | 111 | 4 | 23 | 0 |
| Driven | 94.67 | 162.76 | 13 | 95 | 59 | 12 | 15 | 2 |

The originals are `guard-clean/result.json` and `guard-Driven/result.json`.
An all-zero processed block with continuous dry inputs is a measurable
interruption. The counters cannot tell what the player heard. The summed
peaks were 0.512 and 0.530, so these failures did not require full scale.
The earlier unattenuated fixtures exceeded unity. Meter and deadline
problems need separate checks.

**diagnostic_only** · Four more 15-second traced runs alternated processor
placement on the test process. Excluding logical processors 0 and 1 gave
8 and 16 worker misses in the two clean runs, each with one host overrun.
The intervening unrestricted run had 104 worker misses and six overruns.
The restricted driven run passed its short window. No fixed processor
mask consistently prevented misses. All seven handoff measurements had
exact frame counts and raw samples within tolerance across 28 files
(`guard-counts.csv`). The full `audient-runs.csv` preserves 79 cases,
including the two invalid captures and earlier diagnostic executables.

The [later scheduler trace](#windows-scheduling-investigation) distinguishes
interrupt overlap from descheduling. Recheck clean and driven loads
interleaved, including the original instrument routing. A successful
short run does not supersede the failures.

**not_asserted** · The driver exposes −1 for its xrun count. Synthetic
monitoring here excludes audible output, real instruments and open native
editors. Keep the control and traced runs separate from uninstrumented
capacity measurements. The 30-minute target and live player review remain
open. No system power, priority or affinity preference was changed.

### App and speech coverage

The empty-project registry exposed 505 unique action IDs in 25 categories
(`actions.json`). The lookup index reuses definitions for an unchanged
macro list. Availability still reads live selection and history state.
Shared dialogs now have named headings, wrapping footers and consistent
close controls. Flyouts can open to the left and stay in the viewport.
The onboarding text has room to wrap. Project recovery explains missing
effects. The Zoom to Full Project menu uses the timeline context while
keyboard scope remains separate.

The final packaged screenshot pass visited 48 states at 1440×900 and
1024×640. All 74 detected dialog roots fit and no uncaught page errors
were recorded. See `output/playwright/rack-p0/final/report.json`. The
other 22 captures include docked panels and conditional surfaces. Store
fixtures and outer bounds do not cover every nested popup, physical
screen, vendor plug-in or feature state. The Chromium scenarios also
exercise keyboard focus, routing, menus, editing, MIDI, NAM, other effects,
recording, rendering, recovery, media, speech and AI setup. The stem
fixture now models request IDs, cancellation, history, review before
insertion, revalidation, source-clip mute and one-step Undo/Redo.

The broad Windows Chromium run began at 270 passes, 21 failures and
three opt-in skips. The revised run finished with 290 passes, one failure
and three skips. In the failing 800-pixel large-font case Chromium reported
`ERR_NO_BUFFER_SPACE` while fetching `nativeRequestId.ts` before the app
mounted. Separate runs at 800 and 1280 pixels passed three times each
(`ui-font.log`). The skips require a native tempo artifact and an explicitly
supplied source project. The local gallery at `output/playwright/rack-p0/final/index.html`
indexes the screenshots and actions on the review machine.

**pass** · Frontend build and browser test TypeScript passed. Vitest passed
4,274 tests across 341 files. The companion development guides typechecked.
CMake Debug and all 233 native speech, voice and preview checks passed.
All 178 packaged web files and the four copied speech workers matched.
See [speech verification](speech-workspace-validation.md) for Windows JUCE
and separate Linux and Mac browser checks, listening notes, setup and load.

## Earlier December 12 Windows measurements

All files are local under `D:/OpenStudio-QA/rack-review-dec12/`. The baseline
Debug executable starts with SHA-256 `d26bc142cd61` and the revised executable
with `986b06892769`. No source preset or preferred device setting was saved.

**pass** · The executor and engine suites passed 15 and 42 checks respectively,
and the eligibility suite passed. The new held-worker test requires distinct
sample values on three successive callbacks, no new batch, and no replay
after release. The existing changed-graph, raw recording, send and delay
compensation cases still pass. See `parallel.json`.

**pass** · The full NAM suite reported 206 passing checks, 18
`diagnostic_only` and eight `not_asserted`. It covered live Pad toggles at
small block sizes, dense-note carrier behavior, silence and tail drainage,
stereo levels, block partitioning, Shimmer and other Rack stages. See
`complete.log`. These checks do not override the capacity failures below.

**pass** · Each offline matrix used two independent racks, the two bass
presets, 8/16/128 frames, saved settings or both reverbs off, reverb with Pad
off, or reverb with Pad on. Each of 24 combinations ran three times in shuffled
order at 48 kHz. Both matrices passed all 72 integrity checks with zero Debug
CRT allocations or frees on the processing thread. All 48 exported 32-bit
float WAVs in `before-wav` and `after-wav` were byte-identical across builds.
That proves parity only for those signals. Offline timing **failed** in 39/72
baseline and 36/72 revised runs.

**diagnostic_only** · With the clean bass at 16 frames, the revised offline
median of three mean serial processing times was 78.75 µs with both reverbs
off, 97.81 µs with both on without Pad and 109.51 µs with both Pads on.
The saved pairing took 102.35 µs. The same no-reverb control also varied
between builds. These numbers identify additional work, without establishing
a speedup percentage. Offline timing omits the ASIO and mixer workload.

### Silent Audient ASIO tests

The full AudioEngine ran on the Audient callback at 48 kHz with 4× Drive,
Bestest clean! plus Distortion and either Bass clean with reverb (Sep 2) or
Bass Driven Reverb (Aug 12). The clean bass read back with Pad on and the
guitar with Pad off. The fixtures used distinct periodic signals. The device
received silence and the probe ignored physical inputs. There was no WebView.
Each period had two seconds of warmup and five seconds of measurement.
Duration misses and all-zero stereo blocks cover measurement only. Worker
misses, quarantine and host xruns include warmup. Counts can overlap.

| Run | Frames | Duration misses | Worker misses | Quarantined blocks | Host xruns | All-zero blocks | Peak | Engine capacity |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| before-clean | 8 | 8 | 375 | 835 | 9 | unmeasured | 1.23 | fail |
| before-clean | 16 | 16 | 29 | 9 | 17 | unmeasured | 1.19 | fail |
| before-clean | 128 | 0 | 0 | 0 | 0 | unmeasured | 1.17 | pass |
| before-driven | 8 | 13 | 22 | 11 | 18 | unmeasured | 1.41 | fail |
| before-driven | 16 | 0 | 0 | 0 | 0 | unmeasured | 1.35 | pass |
| before-driven | 128 | 0 | 0 | 0 | 0 | unmeasured | 1.35 | pass |
| after-clean | 8 | 2 | 32 | 25 | 5 | 0 | 1.21 | fail |
| after-clean | 16 | 1 | 15 | 4 | 5 | 0 | 1.22 | fail |
| after-clean | 128 | 0 | 0 | 0 | 0 | 0 | 1.17 | pass |
| after-clean-repeat | 8 | 57 | 106 | 22 | 74 | 3 | 1.19 | fail |
| after-clean-repeat | 16 | 0 | 1 | 1 | 0 | 0 | 1.17 | fail |
| after-driven | 8 | 7 | 10 | 1 | 7 | 0 | 1.35 | fail |
| after-driven | 16 | 0 | 0 | 0 | 0 | 0 | 1.35 | pass |
| after-driven | 128 | 0 | 0 | 0 | 0 | 0 | 1.35 | pass |
| pad-off | 8 | 6 | 152 | 127 | 9 | 0 | 1.15 | fail |
| pad-off | 16 | 0 | 3 | 2 | 0 | 0 | 1.18 | fail |
| no-reverb | 8 | 5 | 387 | 347 | 8 | 0 | 1.13 | fail |
| no-reverb | 16 | 0 | 5 | 4 | 1 | 0 | 1.11 | fail |
| four-loaded, recording | 16 | 0 | 3 | 3 | 0 | 0 | 1.97 | fail |
| four-loaded, recording | 128 | 0 | 0 | 0 | 0 | 0 | 1.96 | pass |

The following additional four-track recording runs used two seconds of warmup
and ten seconds of measurement. The clean 48 kHz case above used five seconds.

| Rate and bass preset | Frames | Duration misses | Worker misses | Quarantined blocks | Host xruns | All-zero blocks | Peak | Engine capacity |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| 44.1 kHz clean | 16 | 0 | 56 | 38 | 1 | 0 | 1.82 | fail |
| 44.1 kHz clean | 128 | 0 | 0 | 0 | 0 | 0 | 1.86 | pass |
| 44.1 kHz driven | 16 | 1 | 6 | 4 | 2 | 0 | 1.99 | fail |
| 44.1 kHz driven | 128 | 0 | 0 | 0 | 0 | 0 | 1.99 | pass |
| 48 kHz driven | 16 | 5 | 11 | 9 | 5 | 0 | 2.11 | fail |
| 48 kHz driven | 128 | 0 | 0 | 0 | 0 | 0 | 2.11 | pass |

### Current saved oversampling

At review time the saved device file requested **8× Drive**, 48 kHz and
16 frames. The reported earlier session used **4× Drive** and 8 frames.
These are distinct workloads. On the final Debug build (`849c94bc025e`),
the same two-track fixtures ran at 48 kHz with `--probe-oversampling 8`,
two seconds of warmup and five measured seconds. Readback confirmed 8×.

| Bass preset | Frames | Duration misses | Worker misses | Quarantined blocks | Host xruns | All-zero blocks | Peak | Engine capacity |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| Clean | 8 | 53 | 166 | 75 | 81 | 5 | 1.13 | fail |
| Clean | 16 | 0 | 0 | 0 | 0 | 0 | 1.18 | pass |
| Clean | 128 | 0 | 0 | 0 | 0 | 0 | 1.18 | pass |
| Driven | 8 | 56 | 68 | 1 | 63 | 2 | 1.34 | fail |
| Driven | 16 | 0 | 0 | 0 | 0 | 0 | 1.34 | pass |
| Driven | 128 | 0 | 0 | 0 | 0 | 0 | 1.34 | pass |

At eight frames the engine returned completely silent blocks despite
continuous input. Both 16-frame cases passed these short runs. The 4× runs
show why a one-off 16-frame pass is insufficient to recommend it universally.
The 39 live cases are in `audient-runs.csv`. The 48 before/after WAV hashes
are in `rack-parity.json`. The final build also passed the executor and engine
regressions again after the review settings change.

### Interpretation

**pass** · All 32 raw recordings across the four-track tests had the expected
frame counts and sample values within the probe's PCM tolerance. Each NAM
probe verified the settings XML hash independently. **fail** · Three all-zero blocks occurred with
continuous test inputs in the 8-frame repeat. A callback that returns before
its deadline can still lose a track, as the four-track 16-frame result shows.

**diagnostic_only** · Pad and Reverb add processing cost. Missing work also
occurred with both disabled. A serial baseline had 214 and 80 duration misses
at 8 and 16 frames. An optional 450 µs spin experiment still had 18 and one
worker misses respectively. Host bypass had one duration miss at 8 and none
at 16. The evidence supports scheduling and DSP pressure as risks, without
justifying a permanent busy wait or a change of model. Timing variability
prevents comparing individual runs as a measure of improvement.

The synthetic mix exceeded full scale even in successful 128-frame windows.
This is a separate headroom risk. The probe inspects floating-point engine
output before sending silence. **not_asserted** · Actual audible clipping,
driver xruns (reported as −1), player experience, and long-session stability.

### Reproduction

Run the Debug executable with `--realtime-track-self-test <new-report.json>`.
The offline runner is `tools/run-nam-rack-headless-regression.ps1 -SkipBuild
-CpuScenarios <manifest> -OutputRoot <new-directory>`. The local manifests
`before.json` and `after.json` record the exact preset paths and overrides.
Change the WAV destination to a fresh directory before repeating.

With the interface available, use `--nam-live-callback-probe Audient`,
`--guitar-preset` and `--bass-preset` with the chosen files, a fresh
`--output-dir`, and `--probe-rate 48000 --probe-buffers 8,16,128
--probe-warmup-seconds 2 --probe-seconds 5`. Add `--probe-disable-pad`
or `--probe-disable-reverb` separately for the controls. These overrides are
in memory only. Use `--probe-tracks 4 --probe-recording` for recording.
Inspect each result's capacity, recording and worker fields separately from
process exit. CSV files retain callback-level timing.

## Earlier review and build scope

The checkout at review start contained 281 modified and 607 untracked files.
The review inventoried the whole diff, checked conflict markers and examined
the callback, processor, worker, placement and export paths in detail. Static
checks included Python syntax, Node module syntax, PowerShell parsing,
JSON parsing, bare Zustand subscriptions and whitespace. This was not a
line-by-line audit of every unrelated change.

The rebuilt frontend and browser test types passed. Vitest passed 4,269
tests in 339 files. Vite still reported large chunks, three ineffective
dynamic imports and a Tailwind source map warning. Before changing import
boundaries, measure cold startup and editing latency, identify static importers
of linked video, the main store and the action registry, and check for module
cycles. Rebuild and repeat packaged browser checks if the assets change.
The CMake Debug build had no compiler warnings. All 178
web files and the four speech workers matched the source outputs. The
companion development guides passed the website typecheck. See
[speech verification](speech-workspace-validation.md) for the retained
remote runs, Bengali listening work, load tests and Windows export.
