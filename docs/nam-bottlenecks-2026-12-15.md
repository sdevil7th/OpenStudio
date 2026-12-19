# NAM Rack at 16 samples · December 15, 2026

See the [subsequent implementation and device runs](nam-qualification-2026-12-15.md)
for the corrected Drive measurement and separate cabinet timings.

**fail** · No sustained Windows pass. At 48 kHz a 16-frame callback has
333.3 µs for the whole mix. The four racks run concurrently. A delayed
helper, one late processor or a stall while finishing the mix can exhaust
that time even when average CPU use looks low.

This is a reanalysis of [indexed probes](nam-monitoring-runs.csv) and
previous local traces. No new device run, build or system change. See
the [test history](nam-optimization-history.md) for earlier controls,
the [qualification target](nam-rack.md#four-track-live-monitoring-acceptance-target)
for acceptance and the [kernel review](monitoring-pedals-workspace-review.md#thirty-minutes-with-kernel-attribution)
for event collection. The tests used synthetic inputs and silent device output.

## What reached the racks

Checked report SHA-256 values for 27 Windows Debug half-hour trials
across 13 executable hashes. All ran four loaded racks at 16 frames,
4× embedded Drive, recording, zero extra buffering and no grace.
Twenty-six report editor load. Counted distinct measured engine
deadline frames in each raw CSV and reconciled them to the report.
Host, worker and engine counts can overlap.

| Sample rate | Runs | Engine misses | Measured callbacks | Minutes without an engine miss |
| --- | ---: | ---: | ---: | ---: |
| 48 kHz | 22 | 437 | 118,800,000 | 489 / 660 |
| 44.1 kHz | 5 | 40 | 24,806,250 | 129 / 150 |
| Combined | 27 | 477 | 143,606,250 | 618 / 810 |

**diagnostic_only** · In 23 runs even the first measured minute had
zero engine misses. Minutes are nonoverlapping, measured from the
first full block after warmup. A short engine-only check misses most
of the evidence. Builds, workload, controls and tracing differ. These
counts cannot rank sample rates or predict audible clicks.

**fail** · Checked each rack's `processedBlockCount` against
`processedFrames / 16`, including warmup. Across 21 runs there were
338 missing rack invocations. All 27 reports reconcile to 77 cancelled
jobs plus 261 missing rack calls over 86 quarantined blocks. That is
consistent with three or four skipped racks per quarantine. The latest cabinet run
alone fell short by 3, 9, 8 and 9 calls respectively. Its 33 measured
engine misses, 26 worker misses, 34 host overruns and 29 missing rack
calls describe different things.

The [engine](../Source/AudioEngine.cpp) keeps scratch and processors
owned by a pending batch out of the next block. On the same graph it
can still run the callback's own completed lane. It records the raw
input separately and only mixes finished work. Even a rack that runs
can finish too late for the current mix. Missing calls count actual
work omitted, without measuring how many wet samples a listener lost.
Never reuse in-flight state to cover a miss.

**pass** · All 27 dry recording and processing-integrity checks passed.
No reported read-ahead underruns, recording write-lock misses, model
processing failures, rack emergency mutes, wholly silent mix blocks,
nonfinite output or mix samples at full scale. These counters cannot
detect every partial loss of a track. Eleven runs missed deadlines
with zero rack peak-protection hits.

## Where the time went

Five complete job traces cover 157 measured engine misses.
One callback had no new batch. The table partitions the other 156 in
row order. Thresholds distinguish timing patterns for this review.
They do not change the deadline or identify a root cause. The older
`kernel-dec12c/live-long` contributes 125 misses and heavily influences
this distribution.

| First matching observation | Blocks | Implication |
| --- | ---: | --- |
| More than 100 µs from collection to return | 18 | Time after the parallel work matters. Include serial tracks and final summing in the trace. |
| Earliest recorded job start later than 50 µs | 11 | Some blocks really did lose time before any rack started. |
| First start by 50 µs, at least one other start later or missing | 45 | 34 used fewer than four distinct processors. A running lane can pick up another job. |
| Four starts by 50 µs | 82 | At least one job spanned over 200 µs in all 82. In 52, several did. In 29, all four did. |

Start means the timestamp just before running the job, measured from
probe entry. Count running work only through collection if the finish
was unavailable. In 136 of 156 batches a first job started by 20 µs.
In 90 batches at least one job was still running at collection.
The five runs were `live-long`, `flex-clean44`, `flex-mid44`,
`m0-paired` and `m0-cycles44`. The newest uninstrumented cabinet
run has no such attribution.

**diagnostic_only** · For each run, ranked 1,799 one-second intervals
by median uniformly sampled engine time. The seconds immediately
following the slowest 180 per run contained 173 of 477 engine misses
(36% of misses in 10% of time). Excluding the worst run leaves 138
of 352. This supports periods of reduced headroom alongside abrupt
interruptions. No cause can be assigned from these timings alone.

## What Windows actually delayed

**diagnostic_only** · A new join of scheduler ready and context-switch
events with the [94 kernel-covered engine misses](monitoring-pedals-workspace-review.md#thirty-minutes-with-kernel-attribution)
in `live-long` distinguishes two delays often described as a slow wake.

* 29 callbacks used only three processors. A processor ran two racks
  in every case. All jobs started, and 19 batches had four completed
  jobs by collection. For the absent helper, median ready-to-running
  time was **1,582.4 µs** compared with **5.6 µs** on the same helper
  in 29 nearby on-time blocks. Fifteen were runnable before callback
  entry. Twenty-one first ran after that block's deadline.
* In 20 of those 29 cases a priority-26 Discord thread was scheduled
  on the helper's CPU for over 200 µs, covering at least 98.9% of
  the ready wait. The helper switched in at priority 25. None of the
  paired controls had that overlap. Fifteen of the 20 were on CPU 22.
  This establishes specific competition in this recording. It cannot
  attribute later untraced failures to Discord or show that removing
  that competition would have made every block pass.
* Of the other 65 kernel-covered misses, nine overlapped system pool
  queries, six had processor power-management interruptions and ten
  spent over 100 µs after collection. The other 40 remain incompletely
  explained. In 22 of the 40, multiple racks spanned over 200 µs.
  The thread running across an interval does not prove continuous
  progress on DSP arithmetic.

Matched the nearest unused on-time uniform engine observation more
than 3 ms away in the same arrival-interval group (above 500 µs or
at most 500 µs), excluding engine and reported worker failures.
Maximum distance was 83 ms. Used the last ready event through 100 µs
after entry and its next switch onto that CPU. Verified helper identity,
priority and absence of an intervening ready event. Unstratified nearby
controls gave 5.2 µs median. Retained ETW windows reported no event loss.

**Hard limit** · The [recurring pool query](monitoring-pedals-workspace-review.md#the-16-minute-stall-with-openstudio-closed)
interrupted all 24 logical processors even with OpenStudio closed.
In the [December 14 simultaneous trace](monitoring-pedals-workspace-review.md#december-14-combined-dsp-and-kernel-trace),
three of eight failed published batches overlapped host interrupts
of 435.8, 437.0 and 372.1 µs. One interruption exceeds the entire
period. A different trace caught a 556.2 µs callback where all four
jobs finished by 99.6 µs. Moving cores or speeding up pedals cannot
recover that lost time within the same block.

The other five December 14 failures involved one 291.5 µs wake check,
one 353.2 µs reduction and serial interval, two long cabinet intervals
and one simultaneous Reverb and cabinet slowdown. The NVIDIA service
association is inconclusive. The controlled DPS stops still missed
deadlines. Keep services unchanged.

## What the DSP measurements mean

**diagnostic_only** · In 60,674 uniformly sampled measured batches of
`m0-paired`, the four lanes had median job times of 43.5–46.3 µs.
Post effects spanned 14.7–18.4 µs median, amp inference 6.4–10.6 µs
and cabinet 3.0–4.3 µs. Cabinet time varies with block position.
Grouping by frame modulo 256, the median longest job was 65.6 µs at
offset 0 and 62.5 µs at 240, versus about 47 µs at offsets 80–224.
The two exceptional cabinet intervals of 801.0 and 246.9 µs occurred
at offsets 160 and 16. Ordinary periodic work alone is a poor
explanation. These elapsed times include interruptions.

**Historical measurement defect** · Before the December 15 correction,
[LiveTrackTiming](../Source/LiveTrackTiming.h) added only the interval
ending at `nam.drive` to `drive_ticks`.
[Embedded Drive](../Source/BuiltInEffects2.cpp) also emits six earlier
`drive.*` intervals. Frame 4,587,792 slot 0 of `m0-paired` reports
1.0 µs, while the contiguous stages total 14.3 µs including 11.1 µs
in distortion. The whole job took 46.2 µs. Checked all 29 retained
noncancelled job sequences from the eight failures. The 22 already
finished at collection match this final-interval definition. Historical
uniform summaries lack the nested intervals needed to recompute a full
Drive distribution. Overall engine and job times remain valid.

The [Pad and Reverb controls](monitoring-pedals-workspace-review.md#december-13-eq-and-reverb-comparison)
lowered mean callback time from 80.84 to 51.61 µs with both disabled,
but deadlines were missed either way. [Peak protection](monitoring-pedals-workspace-review.md#isolating-headroom)
engaged more often with Pad on the guitar fixture. Level-dependent
distortion and intermittent loss of monitored work need separate tests.

## Decisions

1. Correct the probe's Drive aggregation before ranking pedal work.
   Validate the sum against nested markers and preserve the distinction
   from historical reports. Capture a bounded preallocated history of
   wet per-track contributions and the mix, keyed to the same frames as
   late, cancelled and quarantined jobs. Save after the run.
2. Reproduce missing helpers and delayed work separately using controlled
   synthetic stalls. Check whether the missing track changes the output
   and how quickly subsequent blocks recover. Trace cabinet head and
   tail work, final summing, cycles, helper readiness and kernel events
   together on the current binary. Use ordinary uninstrumented long runs
   for capacity. Avoid more uncontrolled wait, service and affinity sweeps.
3. Keep the zero-miss gate, gain, Drive factor and buffering unchanged.
   A repeat of the all-core pause requires investigation of its initiating
   system activity separately from app-side scheduling.

**pass** · Rechecked the [Linux reports](nam-optimization-history.md#linux-monitoring).
The final ALSA, isolated PipeWire/JACK and synthetic ASIO runs each passed
60 seconds with all four rack call counts intact. **fail** · 21 of 45
Linux cases across revisions and controls failed capacity. Thirteen of
those had no measured engine miss, highlighting worker, startup and host
coverage. A 1,007 µs same-CPU ALSA wake was addressed by the Linux guard.

**not_asserted** · How many clicks were audible, subjective tone, Windows
driver xruns (unsupported), Linux physical duplex and vendor ASIO operation,
and sustained qualification on the current Debug and Release apps.

Local analysis lives in `output/review/nam-bottlenecks-dec15/` including
`audit.py`, `counts.py`, `multi.py`, `prior.py`, `helper-irq.py`,
`matched-irqs.csv`, `stages.py` and `drive.py`. The original Windows
reports remain under `D:/OpenStudio-QA/`. Keep raw traces and media local.
