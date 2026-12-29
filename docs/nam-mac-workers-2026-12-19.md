# NAM Rack default workers, 19–20 December 2026

The normal Mac app uses the revised pool automatically. The new path
reduced the frequency of missed worker deadlines in these trials. Both
30-minute Mac trials still failed the zero-loss requirement.

## Change and workload

At device start, the Mac pool uses the CoreAudio workgroup's recommended
parallelism, leaving one lane for the callback. Each selected helper
requests a preemptible time constraint based on the device period and
asks JUCE to join the workgroup on that thread. The helper releases its
token on exit. An unavailable group or rejected policy leaves ordinary
high-priority scheduling available. Each helper has a preallocated Mach
semaphore with coalesced signals. Signalling no longer takes the mutex
inside the former JUCE event. Deadlines, monitoring latency and the
processing chain are unchanged.

On this Mac mini the pool had 11 threads. Five helpers received the
realtime policy and requested workgroup membership. JUCE does not
independently confirm OS acceptance. Each four-rack batch can wake three
helpers. The callback owns the first job and can claim further work.
The two long runs counted 16,217,830 and 4,054,452 helper jobs respectively.
Neither used a serial override, extra polling, deadline grace or job tracing.

The [run index](nam-monitoring-runs.csv) records the local Debug builds
based on `f1a1fc1072f1`. Look under `mac-workers-id14-dec19` and
`nam-evo-workers-dec19`. See the [probe instructions](testing.md) for
the arguments. Both platforms used 48 kHz, alternating guitar and bass
racks with 4× Drive, Pad and Reverb, four backing tracks and four dry
recordings. The guitar trim adjustment was −3 dB and track faders were
−12 dB. The inputs were synthetic and the physical outputs silent.
Editors were inactive. Each long case measured 86,400,000 frames after
96,000 warmup frames in its own process.

## Mac with Audient iD14

| Run | Measured callbacks | Engine misses | Worker misses | Host overruns | Distinct failed blocks | Missing rack calls | p99 µs | Max µs |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| default-16-30m | 5,400,000 | 9 | 11 | 12 | 15 | 14 | 95.1 | 614.1 |
| default-64-30m | 1,350,000 | 32 | 21 | 37 | 39 | 31 | 322.9 | 11,503.2 |

Distinct failures count the union of measured deadline and parallel-failure
frames. Host counts include warmup and can overlap both. The Mac traces
retained every failure marker. At 16 samples all marked failures occurred
between 93.55 and 250.03 seconds into measurement. Two blocks were
quarantined and the rack deficits were 3, 4, 3 and 4 calls. At 64 samples
ten blocks were quarantined and the deficits were 6, 9, 8 and 8.
CoreAudio logged 11 and 24 skipped cycles in the respective app processes.
Background workloads varied. These observations do not establish the
cause of a particular stall.

The same executable handled both cases. An independent decoder checked
all eight mono WAV files against the individual inputs within two 16-bit
PCM steps. Each contained 86,496,000 frames. Corresponding PCM hashes
matched across buffer sizes. Neither mix contained nonfinite samples,
clipping or completely silent blocks. These checks cannot detect every
missing contribution to the mix.

JUCE and the named output in the test process agreed on both sizes.
The probe explicitly requested the HAL buffer in addition to the JUCE
aggregate setting. It restored 44.1 kHz and 512 frames after each run
and the saved setup bytes were unchanged. See the [device readback
limitations](nam-mac-linux-2026-12-19.md). Driver xrun counts, the USB
period, round-trip latency, physical input and listening remain
`not_asserted`.

### Controls

* Before the change, `pool16-before` missed 25 worker deadlines and
  skipped 13 calls in 30 measured seconds. The earlier
  `mac-id14-dec19/pool64-four` missed 38 and skipped 30 in 15 seconds.
  These controls were shorter and ran under different system load.
* `serial16-control` skipped no calls in 45 seconds but missed one engine
  deadline and had two host overruns. The previous `serial64-four`
  passed 30 seconds.
* With the new scheduling, `rt16-first` failed on the first warmup
  callback. Its 45 measured seconds passed. `rt64-first` passed 30 seconds.
  Two four-second cold launches with job tracing (`start16-1` and
  `start16-2`) completed every job. The short tests alone would have
  missed the sustained failures.

### Timing evidence

The two-minute follow-up `trace-64` captured a batch at frame 258,496
with all four jobs started within 9.2 µs. Three finished by 202.5 µs.
The last helper still owned its job at collection, and the next block
was quarantined. At frame 395,776 all four jobs finished within 343.5 µs.
The engine returned at 1,487.8 µs, after the 1,333.3 µs deadline.
The two failures therefore involve different parts of the callback.
There was one worker miss, one measured engine miss and two host
overruns. All four racks still reached their expected call counts.
The two-minute `trace-16` repeat passed 360,000 measured callbacks
with zero missing calls. It does not supersede the longer failure.

## Linux on EVO

ALSA opened the onboard SN6186 directly. The kernel reported periods
of 16 and 64 frames respectively. There was no Audient on this host.
The ordinary pool had 15 helpers. Both 15-second baseline runs
(`before-default-16` and `before-default-64`) passed.

The first external-disk 16-sample attempt stopped after a recording
failure. All four journals recorded overflow (fault 4). A write took
2.89 seconds during competing I/O. Preserve the journals under
`failed-ssd-16`. There is no complete native report for that attempt.
To isolate recording from the disk, both full-duration trials recorded
to a temporary RAM filesystem. This limits conclusions about recording
directly to disk under load.

| Run | Measured callbacks | Engine misses | Worker misses | Host overruns | Distinct failed blocks | Missing rack calls | p99 µs | Max µs |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| long-ram-default-16 | 5,400,000 | 155 | 78 | 179 | 211 | 53 | 226.6 | 2,121 |
| long-ram-default-64 | 1,350,000 | 7 | 8 | 8 | 16 | 6 | 411.5 | 1,489 |

Both completed recordings passed the native checks. The driver reported
zero xruns for each. One additional parallel failure during warmup at
16 samples is excluded from the distinct measured count. The rack deficits
were 3, 25, 13 and 12 at 16 samples and 0, 0, 3 and 3 at 64 samples.
Both trials failed sustained processing capacity. The short baselines
cannot establish a change in rare-event frequency.

The independent decoder verified 86,496,000 frames on each of the
eight long-run recordings. Two 15-second controls using three helpers
passed at both periods. The native Linux executor object was identical
before and after the Mac scheduling change. The device start, callback
and five executor symbols also matched in the linked Linux executables.
Only five bytes differed in the 37,826,146-byte code section, all
corresponding to changed line numbers in existing Debug assertions.
The last Mac-only tracing and test additions were also compared using
the Linux preprocessor. No processing change was identified on Linux.
Startup, 18 executor checks, 50 engine checks and 84 MIDI/CLAP checks
passed on the candidate. All 124 output-channel hashes matched the
baseline across 30 offline cases and 62 rack instances. Unpaced timing
misses in 12 of those 30 cases are `diagnostic_only`.

## Verification and next trial

On Mac, 19 executor checks, eligibility, 50 engine checks, 68 device
checks, 64 device-free low-latency scenarios and 24 NAM tooling tests
passed. The executor tests include actual helper participation across
bursts, sleeps and three restarts. The NAM regression recorded 205
`pass`, 18 `diagnostic_only` and nine `not_asserted`. The ordinary
packaged app and `python build.py dev --run` each reached the main
window's ready signal with the same executable used for both long runs.

The device-start tests cover an available workgroup with six lanes.
A device recommending just one lane can still enter batch dispatch
with no helper wakes. Explicitly resizing an already running pool also
prepares it without a device until the next device start. Neither case
was exercised by normal startup or these live probes.

For another performance trial, correlate the CoreAudio overload timestamps
with job start and finish times, callback work after collection and
system scheduling under a controlled background workload. Check both
the helper that was still running and the time after collection. Keep
the current deadline, monitor all four rack call counts and retain the
dry recording checks. On Linux, verify disk recording separately under
controlled I/O pressure. None of the synthetic tests establishes
subjective audio quality.
