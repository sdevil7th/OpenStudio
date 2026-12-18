# Four live NAM Racks at 16 samples · December 15, 2026

**fail** · None of six half-hour runs reached zero misses. The last
Windows Debug run had three distinct measured failures in 5.4 million
callbacks. The two largest were consecutive. Earlier aligned traces
show missing monitored audio during kernel interruptions longer than
the entire 333.33 µs budget. Exact offline PCM comparisons passed.
Audibility and listener approval remain **not_asserted**.

| 30-minute run | Engine / worker / host | Distinct measured frames with engine or parallel failure | Missing rack calls | Driver xruns |
| --- | ---: | ---: | ---: | ---: |
| Windows Debug, `m0-debug30` | 26 / 22 / 28 | 33 | 2 | not_asserted |
| Windows Release, `m0-release30` | 21 / 19 / 24 | 23 | 3 | not_asserted |
| Windows Debug relink, external counter reader, `m0-finalclock30` | 4 / 5 / 4 | 5 | 0 | not_asserted |
| Windows Debug relink, `m0-finalplain30` | 3 / 3 / 3 | 3 | 4 | not_asserted |
| Linux Debug, private PipeWire/JACK, `jack-live30` | 7 / 4 / 10 | 8 | 0 | 0 |
| Linux Debug, direct ALSA, `alsa-live30` | 75 / 60 / 79 | 101 | 20 | 0 |

Each run measured 5,400,000 callbacks. Worker and host counters include
6,000 warmup calls. The counts overlap. The distinct-frame column uses
the union of measured engine and parallel markers. Host-only overruns
have no frame number. Missing rack calls include warmup and exclude
jobs that completed too late to mix. All 24 dry files matched the
reference hashes. The underlying devices, build settings and background
load differ. These rows do not establish a platform ranking.

The [run index](nam-monitoring-runs.csv) contains nine new Windows and
17 new Linux reports. Rechecked all 26 SHA-256 identities against the
retained JSON files. Five bounded capacity passes and 21 failures
include diagnostic builds and the rejected DSP trial. All six
half-hour runs failed, covering 32,400,000 measured callbacks.

The [bottleneck review](nam-bottlenecks-2026-12-15.md) covers earlier
binaries. This follow-up uses Audient ASIO on Windows at 48 kHz, 16 frames
(333.33 µs), two synthetic guitars and two synthetic bass inputs. The
fixtures use the saved clean presets, 4× embedded Drive, the existing guitar
headroom and mix levels, four backing tracks, four dry recordings, Pad,
Reverb and two editor instances with live changes. The hardware outputs
are silent. The synthetic probe ignores the device inputs. See the
[run index](nam-monitoring-runs.csv) for identities and capacity results.
Keep captures and settings local under `D:/OpenStudio-QA/nam-p0-dec15`.
No wait window, spin, extra buffering or recovery grace was added.

## P0.1 and P0.2 · Timing and missing audio

The diagnostic job CSV reports `embedded_drive_v2_all_intervals`.
It sums the intervals ending at each `drive.*` marker and `nam.drive`.
Older Drive reports include only the last interval. Do not compare their
Drive column with this one. The cabinet total includes all new nested
intervals, including setup and recombination. Head and tail columns
measure just the two computation paths across channels.

Add `--probe-monitor-trace` to a diagnostic four-track, single 16-frame
live probe with job timing. For each block in a saved window,
`buffer-16-monitor.csv` indexes one row of `buffer-16-monitor.f32` with
five stereo pairs of 16 little-endian Float32 samples, planar, four
post-fader sends by synthetic input and the stereo mix with backing.
A set mask bit means the send was actually included, even for silence.
The capture owns 128 preallocated pages. A control block at the end
of warmup, a late engine or worker block, or a missing send retains
up to 64 preceding and 64 following blocks. Nearby triggers share the
window. Saving happens after drain. Zero contribution from an omitted
lane does not mean that the hardware played a click.

Use `python tools/check_nam_monitor_capture.py <run>` to verify the
markers, finite signals, empty missing lanes, stage totals and coverage.
A verified capture can document a capacity failure. The checker preserves
the reported capacity verdict. Use `python tools/analyze_nam_dispatch.py <run>`
to join the claims, job stages and final mix stages by frame. Never assign
a late stage to DSP arithmetic based on elapsed time alone.

Use `python tools/check_nam_live_capacity.py <run> [<run> ...]` on the
ordinary probe directories. The checker exits nonzero unless every
report demonstrates sustained synthetic capacity. It checks marker
counts against uniform coverage and warmup, each rack invocation count
against total frames, active effects and per-track recording results.
It requires 30 minutes without internal cycle or job timing for that
verdict. External instrumentation has to be identified from the run log.
It reads native recording checks and does not read arbitrary file paths
from the report. Independent raw hash checks are listed below. The
expanded harness suite now passes 24 tests.

## P0.3 · Worker scheduling

**diagnostic_only** · With the default placement and event wait, compare
the normal MMCSS priority to `OPENSTUDIO_ASIO_HELPER_PRIORITY=critical`
on the three placed ASIO helpers. No process, device, service or permanent
priority change. All three requests succeeded in the second trial.
Each two-minute trial had 360,000 measured callbacks and 4,876 editor
writes. Neither reproduced a miss. This does not establish a reliability
improvement. Retain the normal priority by default. Revisit this comparison
if a paired trace shows higher-priority work blocking ready helpers.

## P0.4 · Recovery

**pass** · In the offline host fixture, one helper deliberately holds
lane 1. Lanes 0, 2 and 3 produce fresh output in each of the next two
16-frame calls. The diagnostic capture also checks mask 13 and zero
stale data for the missing send. No new batch is published. Acquisition
of the completed job state follows release of all processor guards.
Recovery of additional helper lanes requires a batch of at most four,
the same routing snapshot, context, one-rack chain and graph generation.
The callback checks the existing 12 µs reserve before each extra lane.
A quarantined block remains a failure even when other tracks continue.

## P0.5 and P0.6 · DSP and mix

* The embedded classic circuit skips configuration of unused colour
  filters. Standalone transitions retain configuration. Settled filters
  skip computing the smoothing coefficient. The circuit, oversampling
  factor and histories remain in place.
* **fail** · A trial skipped copying a mirrored pre-diode channel.
  The v6 native test caught stale right-channel scratch in
  `drive_matching_cell_histories`. Restored the complete two-channel
  copy. The one-minute `m0-dsp` measurement includes that rejected trial.
* **pass** · The corrected v7 diagnostic build passed 18 executor and
  52 engine checks plus eligibility. Constant master gain matches the
  scalar computation for Float32 and Hybrid64 at 1, 16 and 37 frames,
  with mono downmix and one, two and four output channels. Automated
  lanes retain per-sample processing. Empty MIDI buffers skip counting.
* The callback's snapshot guard already holds the publication through
  reduction. Only an incomplete batch needs an additional pin to
  survive the callback. A closed, reader-free executor gate avoids a
  second withdrawal. The host regression covers drain and delayed jobs.

## Short diagnostics

**pass** · All four runs met their short timing gates and recording
checks. None qualifies sustained operation. Raw times include the
diagnostic instrumentation. All values are in µs.

| Run | Seconds | Mean | p99 | p99.9 | Maximum | Engine / worker / host |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| m0-monitor | 35 | 61.56 | 106.77 | 131.51 | 236.9 | 0 / 0 / 0 |
| m0-control | 120 | 63.05 | 114.58 | 144.53 | 291.1 | 0 / 0 / 0 |
| m0-sched | 120 | 63.40 | 111.98 | 139.32 | 249.6 | 0 / 0 / 0 |
| m0-dsp, rejected copy trial | 60 | 62.13 | 105.47 | 130.21 | 221.8 | 0 / 0 / 0 |

The first diagnostic build reached the post-build identity step, where
an inherited empty Git configuration entry failed inside MSBuild. The
subsequent builds omitted that environment override within the child
shell only. The checkout and saved Git configuration were preserved.

## P0.7 · Simultaneous Windows, stage and wet-signal trace

**fail** · `m0-kernel`, v7 diagnostic Debug `ad7d8c8ceab6`,
18 minutes and 3,240,000 measured blocks. Five engine and four worker
misses, all four overlapping, four cancelled jobs, no quarantine and
five host overruns. Driver counters unavailable. Mean 80.77 µs, p99
144.53, p99.9 169.27, maximum 467.8. The 31,884 editor writes and
four dry recordings passed. No whole mix block was silent.

**pass** · The recorder stopped and merged with zero reported events
lost. All 32 checked boundaries of the 16 jobs that ran in those
five blocks match the scheduled threads. The wet trace verified 645
blocks across five windows, including 641 full masks and four partial
or empty masks. All 16 completed lane records in the detailed capture
matched their split cabinet and Drive intervals. The traces preserve
running jobs through drain. Missing records at collection do not imply
that a job never ran.

| Frame | Callback µs | Rack sends included | What the aligned clocks show |
| ---: | ---: | --- | --- |
| 6,496,160 | 341.4 | All four | All jobs finished by 105.8 µs. Reduction and serial work spanned 229.9 µs. No recorded host interrupt or switch there. |
| 9,730,960 | 460.1 | None | The first wake check overlapped 439.4 µs of a Windows pool query. The other audio CPUs spent 430.1–436.2 µs there. All jobs cancelled. |
| 9,730,976 | 467.8 | 0 and 2 | A second pool query occupied 372.4 µs on the host and 365.5–370.0 on helpers. Two late Reverb intervals include 370.0 and 366.1 µs inside this kernel work. |
| 20,621,824 | 419.3 | 0, 1 and 3 | A different kernel operation, `KiSwapDirectoryTableBaseTarget`, occupied 277.6–285.0 µs across the audio CPUs during two Drive and two amp intervals. |
| 49,908,672 | 350.0 | 0, 1 and 2 | All four began by 9.8 µs. Helper 22 finished at 383.0 µs. Its Reverb interval spanned 321.0 µs with no recorded interrupt or switch. |

**diagnostic_only** · The first pair matched `ExpGetPoolTagInfoTarget`
on the selected CPUs. A thread in the running DPS process waited and
resumed at both boundaries. Neither DPS nor NVIDIA was changed. The
paired host interruptions each exceed the entire period. Faster DSP
or higher helper priority cannot recover those two blocks in time.
The other three misses need separate treatment. No claim about
physical output follows from a retained software mix.

The final helper's sampled instruction at QPC 9686389290754 fell
inside its recorded Reverb interval 9686389287653–9686389290863.
It resolves to the Windows Debug CRT `fdtest+0x77`. This is a point
sample, not evidence that one function consumed 321 µs. The follow-up
replaces repeated calls to floating-point classification inside Reverb
with a C++17 alias-safe IEEE binary32 exponent check. Both signs, all
256 exponents and five mantissas per exponent are checked against
`std::isfinite`. Reverb still repairs invalid values and retains every
finite sample. No filter, oversampling, Pad or feedback setting changed.

Local evidence includes `long-wpr.log`, `long.etl`, `parsed/reader.log`,
`parsed/joined.json`, `parsed/app-modules.tsv`, `paired.log` and the
`m0-kernel/buffer-16*` files. The executable and PDB for this recording
belong to the diagnostic build. Use matching module bases for attribution.

### Cost of a typical four-track block

**diagnostic_only** · In 61,132 regularly sampled on-time batches after
warmup, the following medians include instrumentation. Each row is one
lane, in µs. The four jobs run concurrently. Head and tail are part of
the cabinet cost. Drive includes every nested interval. See `rank.py`
and `rank.log` for the split counters in `m0-kernel`. The earlier short
controls predate the split and cannot be used for that calculation.

| Lane | Job | Drive | Amp | Post effects | Cabinet | Head | Tail |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Guitar 1 | 48.1 | 13.4 | 7.3 | 15.8 | 3.2 | 2.4 | 0.4 |
| Bass 1 | 44.2 | 2.8 | 10.5 | 18.8 | 4.7 | 2.2 | 2.2 |
| Guitar 2 | 45.2 | 12.8 | 6.7 | 15.3 | 2.9 | 2.2 | 0.3 |
| Bass 2 | 45.4 | 2.8 | 11.1 | 19.1 | 4.9 | 2.3 | 2.2 |

Grouping by frame modulo 256, the median longest tail at offset 0
was 21.3 µs compared with 2.0–2.7 µs at the other 15 offsets. The
median longest job rose to 67.9 µs there. The position is relative to
probe start. A skipped call can change a rack's phase. Any proposal to
redistribute the remaining transform must preserve sample boundaries,
summation order and output parity.

At frame 9,730,960 the four preceding sends peaked at 0.08978, 0.03413,
0.16148 and 0.01801. All four sends vanished for 16 samples. Backing
audio kept the mix peak at 0.01001. The next block had only guitars.
All four returned on the third. The other partial blocks also had
nonzero sends immediately before and after each omission. See
`period.py` and `period.log`. This explains why whole-mix silence and
dry recording tests cannot detect all missing monitored audio.

## P0.8 · Final Windows qualification

**pass** · CMake Debug `757a9e01cd73` and internal Release
`0f3b95b8ba66` each passed 18 executor checks, graph eligibility,
53 engine checks and 206 native NAM checks. The NAM suite also has
18 **diagnostic_only** and eight **not_asserted** checks per build.
Both builds had diagnostics off and matched the 178 packaged web files
and five checked worker scripts. Fourteen Python harness tests passed
at this stage, with 24 passing after the evidence checks were expanded.

**pass** · Compared each build with the earlier local `nam-phase-dec14`
sets. All 28,272,000 pedal, 5,184,000 headroom and 3,456,352 cabinet
stereo PCM values matched exactly, including the Pad and Reverb cases.
The checker compares input and output hashes, effective rack state,
resources, frames and configuration and validates the WAVs. The first
headroom trial used the default 3 dB reduction. The tool rejected it
against the saved 7 dB comparison. Reran with the original setting.
The Debug hook measured zero callback allocations or frees in these
offline checks. The stock review tool rejected the first Release run
because the hook is Debug-only. For Release, used the saved case manifests
and the same PCM comparator separately after checking render success,
resources, effective controls and model execution. Release heap activity
is **not_asserted**. See `D:/OpenStudio-QA/nam-p0-parity-dec15`,
including `debug-pedals/listening/index.html`, `match-headroom`, `match2`,
`rel.py` and `rel.log`. Timing during offline rendering is excluded from
capacity comparisons.

**fail** · The first two 30-minute device runs, each with 5,400,000
measured callbacks, two seconds of warmup, unchanged default helper
priority, no ETW, cycle sampling or nested timing. The host and worker
counters include warmup. A frame can have multiple failure markers.

| Run | Mean / p99 / p99.9 / max µs | Engine / worker / host | Quarantine / cancelled | Distinct measured frames with engine or parallel failure | Editor writes |
| --- | --- | --- | --- | ---: | ---: |
| m0-debug30 | 76.25 / 156.25 / 199.22 / 519.0 | 26 / 22 / 28 | 5 / 0 | 33 | 61,020 |
| m0-release30 | 78.74 / 157.55 / 199.22 / 1,257.8 | 21 / 19 / 24 | 2 / 1 | 23 | 57,632 |

**pass** · All eight dry files passed raw input checks and matched the
previous `kernel-dec12c/flex-proof` files byte for byte at 86,496,000 frames
per file. No whole mix silence, nonfinite output, emergency mute or rejected
job was recorded. Both runs retained 4× Drive on every rack.

**diagnostic_only** · Expected rack calls were 5,406,000 per lane including
warmup. Debug had deficits of 0, 0, 1 and 1. Release had 0, 0, 1 and 2.
Subtracting cancelled jobs, the new recovery path processed 13 of 15
possible helper lanes across five Debug quarantine blocks and four
of six across two Release blocks. A completed call can still miss the
mix. Exact inclusion in these uninstrumented runs is unknown. The first
Release warmup block also had a parallel failure at 432.9 µs. Host-only
overruns have no frame identifier. Do not add them to the table.

The first and last five-minute medians in Debug were 60.0 and 94.0 µs.
The last ten minutes contributed 26 of the 33 marked frames. Release
had ten of 23 in its first five minutes. Neither timing pattern proves
a cause. Mean process usage was 0.758 and 0.749 equivalent cores over
1,790 seconds. See `gates.log`, `gate.py`, `report.py`, both live reports
and the raw CSVs. The actual driver xrun count, hardware round trip,
audible crackles and listener approval of tone remain **not_asserted**.

### Windows relink

The later Linux-only change in MainComponent caused a Windows Debug
relink to `e3c092852481`. The 18 executor checks, eligibility, 53 engine
checks, 206 NAM passes, 178 web assets and five worker comparisons
passed again. The same 36,912,352 offline PCM values matched the earlier
fixtures. See `debugfinal-rt.json`, `finaldebug-rack.json`, the
`final-pedals` and `final-headroom` reviews and `final-cab.log`.

**fail** · `m0-finalclock30` ran the relink for 5,400,000 measured
callbacks with an external Windows performance counter reader at 1 Hz.
Four engine misses overlapped five worker misses. Four host overruns,
no quarantine or cancellations. All four racks ran 5,406,000 times.
All four recordings matched the previous reference bytes. Mean / p99 /
p99.9 / maximum were 64.97 / 113.28 / 140.63 / 506.9 µs. The editors
made 53,516 writes. Mean process use was 0.659 equivalent cores over
1,790 seconds.

**diagnostic_only** · Compared the four CPUs' actual frequency counters
with uniform callbacks between successive QPC time stamps. Across 1,799
intervals with at least 30 samples, the slowest core per interval ranged
from 5.297 to 5.515 GHz. During the five different marked frames the
interval values ranged from 5.345 to 5.469 GHz. Five-minute medians stayed
between 60.3 and 61.1 µs. The extended slowdown in the earlier run did
not recur. One-second averages cannot resolve sub-millisecond pauses.
At frame 10,228,448 the 331.0 µs callback overlapped a 430.1 µs counter
read. The other four misses were more than 17 ms from any read. No
samples were excluded. See `cpuclock.py`, `clockbins.py` and
`finalclock30-{clocks.csv,joined.csv,bins.log,gate.log}`.

Two of the earlier Release engine misses were 960.023 seconds apart at
frames 34,874,784 and 80,960,272. The first was immediately followed
by another miss. Spacing alone cannot attribute them to a pool query.

**fail** · `m0-finalplain30` repeated the same Debug build without the
external sampler. There were three measured engine misses and three
worker misses at the same frames, plus three host overruns. No warmup
failure or quarantine. The four cancellations account for one missing
call on each rack. All four files matched the dry reference. The editors
made 64,580 writes. Mean / p99 / p99.9 / maximum were 65.94 / 115.89 /
141.93 / 617.3 µs. Mean process use was 0.668 equivalent cores over
1,790 seconds.

| Frame | Measured seconds | Arrival interval µs | Engine µs |
| ---: | ---: | ---: | ---: |
| 18,736,304 | 388.340 | 852.1 | 617.3 |
| 18,736,320 | 388.340 | 630.6 | 396.0 |
| 75,854,624 | 1,578.305 | 257.2 | 343.7 |

There is no kernel or wet trace for these three frames. In particular,
the cancellation counters do not identify the frame where each rack
was omitted. Neither relink run recorded any measured failures at frame
offset 0 modulo 256. The ordinary transform peak is insufficient to
explain their misses. See `finalplain30.log`, `finalplain30-gate.log`,
`audit.jsonl` and `m0-finalplain30/analysis.json`.

Another identical run cannot establish prevention of the measured
system-wide interruptions. The next comparison needs a host or kernel
configuration where the same all-core query is absent or demonstrably
shorter. On this PC a user-mode thread cannot execute during the two
measured host interruptions. Keep the audio period, timing requirements
and effect chain unchanged. Investigate unrelated slow serial work and
processing stalls independently with matched scheduler and stage data.
There is no evidence for changing service defaults.

## Linux editor load

The Linux Debug build used an isolated home and Xvfb on the Ryzen host.
Four synthetic inputs, four live 4× racks with Pad and Reverb, four
backing tracks, four recordings and both editors ran at 48 kHz and 16
frames. Three helpers on logical CPUs 9–11 used the previous no-spin
configuration. ALSA opened the SN6186 directly at 16 frames per period
and 64 in the hardware ring. JACK connected to a private PipeWire
server with a virtual sink at quantum 16. The session had no realtime
priority allowance. No system audio configuration changed.

### Startup interruption

**diagnostic_only** · In `alsa-vm`, a background TONE3000 account lookup
started a child while the audio device was live. A system call trace
shows 2,980 µs in the parent fork. Frame 37,152 started about 379 µs
after the fork began. The worker cutoff expired. The next callback
interval was 2,634 µs. The trace adds overhead and another miss occurred
earlier. This overlap cannot explain every miss.

Linux lookup and clear now use the existing owned child process with
`posix_spawn`, a bounded stdout drain, separate stderr, cancellation and
a timeout. Credential writes already used spawn. In `alsa-spawn-vm` the
parent waited 465 µs in `clone3` with `CLONE_VM | CLONE_VFORK`. Neither
engine nor worker missed. A host overrun still failed the eight-second
run. These times measure background calls, not audio processing time.
See `spawn-timing.json` for the clock alignment without arguments or
tool output.

**pass** · The final Linux binary `71609d6e253a` passed 18 executor
checks, eligibility and 50 engine checks. A synthetic catalog test
verified a 64 KiB reply, a missing item and an unavailable tool.
The first NAM run failed four model checks because the isolated build
kept NAM Core outside the fixture search path. Pointing the expected
temporary dependency directory at that same checkout restored the
fixtures. The canonical A1 JSON matched Windows. The repeat passed 205
NAM checks with 18 **diagnostic_only** and nine **not_asserted**.
See `rtfinal.json`, `namfinal.json` and `namlinked.json`.

### Matched short runs

Each cell gives engine / worker / host misses. Counters overlap. Driver
xruns were zero. Each one-minute case measured 180,000 callbacks after
6,000 warmup callbacks with 2,500 editor writes. The last two rows use
the revised executable. All runs in the table include job timing.

| Control | ALSA | PipeWire/JACK |
| --- | --- | --- |
| Default editor rendering, `editor` | 1 / 5 / 5 | 7 / 8 / 10 |
| Two software renderer threads, `lp2` | 5 / 14 / 10 | 14 / 18 / 18 |
| UI processes on separate cores, `ui2` and `ui` | 3 / 7 / 5 | 7 / 16 / 9 |
| WebKit compositing disabled, `soft` | 0 / 2 / 2 | 0 / 2 / 2 |
| Same disabled setting after spawn change, `spawn` | 0 / 1 / 1 | 8 / 13 / 9 |
| Default editor rendering after spawn change, `fixed` | 0 / 2 / 2 | 0 / 0 / 0 |

**fail** · The first `alsa-ui` control recorded 3 / 7 / 7 but did not
move any UI processes. Its detector ran before the recording files
appeared. Only `alsa-ui2` used verified placement. The controls do not
support changing default renderer settings or process affinity.

**fail** · In `alsa-fixed`, both late blocks occurred during warmup.
At frames 60,368 and 60,784 all four jobs started within 8 µs. The
callback's own first job spanned 487 and 363 µs. No job was cancelled.
All four racks processed all 186,000 calls. Fast dispatch and zero
measured engine misses alone would conceal this failure.

**pass** · In `jack-fixed` all 186,000 batches completed on time, with
no quarantine or lost calls. Mean 56.42 µs, p99 91.15, maximum 298.0.
The four dry hashes matched `alsa-fixed`. This was a bounded test.

### Sustained Linux runs

**fail** · `jack-live30` used the default editor settings without
internal job timing. In 5,400,000 measured callbacks, seven engine
misses, four worker misses, ten host overruns and zero reported driver
xruns. Mean / p99 / p99.9 / maximum were 65.94 / 117.19 / 144.53 /
716 µs. The first warmup block took 396 µs. Eight separate measured
frames had engine or parallel markers. One quarantine, no cancellations.
All four racks ran 5,406,000 times and all four dry files matched the
Windows reference hashes. The editors made 72,684 writes.

**fail** · `alsa-live30` used the onboard device for 5,400,000
measured callbacks with 72,660 editor writes. Mean / p99 / p99.9 /
maximum were 65.43 / 154.95 / 216.15 / 1,528 µs. There were 75 engine
misses, 60 worker misses, 79 host overruns, zero driver xruns, 18
quarantines and nine cancellations. Deficits by rack were 3, 7, 8
and 2 calls. No failures in warmup. There were 101 distinct marked
frames after warmup. The four dry files again matched the Windows
reference bytes. The SSH session reset after 18 minutes. The same
process and controller continued recording to completion. The report
shows one device start and no early stop.

**diagnostic_only** · ALSA had 77 of its 101 marked frames between
minutes 10 and 15, before the SSH reset. In 99 of the 101 cases the
preceding callback interval was between 250 and 416 µs. The six
longest marked callbacks had intervals of 333–340 µs. The process
was often late after a normal arrival. JACK's eight marked frames also
followed intervals of 250–416 µs. These are separate runs on different
output paths. Driver counts and system workload cannot identify which
thread or interrupt consumed that time. To distinguish preemption from
DSP work on Linux, pair per-job timing and kernel scheduler events.
This host restricted perf access and offered no realtime allowance to
the test account. Leave those system settings unchanged.

**pass** · The relink matched all 178 web files and 12 checked speech
files. Verified 17 sets of four raw recordings with one hash set per
duration. The checker found one bounded capacity pass and 16 failures.
Local reports, CSVs, the dry hashes and sanitized spawn timing are in
`D:/OpenStudio-QA/nam-linux-dec15`. See `aggregate.txt`, `audit.jsonl`,
`cadence.log`, `dry-hashes.json` and `verify-final.log`. Verified the
archive before retiring the temporary Linux build, private presets,
recordings and tracing workspace.

**not_asserted** · Physical duplex, vendor Linux ASIO, an actual
credential store, desktop appearance and listening. Xvfb emitted
X_GetProperty BadAtom messages during the editor runs. Editor activity
was checked by initialization and control changes.
