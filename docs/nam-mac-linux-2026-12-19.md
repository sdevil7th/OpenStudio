# NAM Rack on Mac and Linux, 19 December 2026

These local Debug builds started from `f1a1fc1072f1`. Compare the
[run index](nam-monitoring-runs.csv) entries under `mac-id14-dec19` and
`nam-linux-evo-dec19`. Each run name identifies a private directory containing
`result.json`, plus timing CSVs and dry recordings when a stream started.
Keep the raw material local. [Testing instructions](testing.md) explain the
probe switches and the separate processing and capacity verdicts.

## Model and preset checks

The first Apple Silicon run failed three of 205 objective checks. The Studio
reverb macro differed from the V4 reference with fused operations. A local
Clang contraction setting preserves the original rounding. Neutral EQ bands
were still running feedback with mathematically cancelling coefficients.
The prepared table now gives a 0 dB band an exact identity. The regression
checks the tone, pre-EQ and graphic tables in both profiles at 44.1, 48 and
96 kHz. The Mac and staged Linux runs each passed 205 checks at the existing
tolerances. Eighteen results remain `diagnostic_only` and nine
`not_asserted` per run.

All 11 standalone presets exercised their amp with finite, nonzero output.
On Mac the initial and revised 40-case matrices both passed processing.
Three and four cases respectively missed at least one offline deadline.
These included single racks at eight samples and the 96 kHz pair. This is
insufficient evidence of a speed change. After storage relocation a symlink
at the private validation directory caused every scenario to reject its
model. Returning that directory to a real user-owned directory with mode
0700 preserved the safety checks. The library stayed on the external drive.

The subsequent Mac matrix passed all 43 processing cases. Each standalone
preset ran at eight samples at 44.1 and 48 kHz and with irregular stereo
blocks (13, 47, 8, 32, 64, 3 and 127 frames). Three additional session edits
and seven embedded states ran at eight samples at 48 kHz. A legacy project
contained no saved amp. Linux passed all 23 staged processing cases, including
the 11 presets and three edits at eight frames. Eight Linux cases missed
offline deadlines. Offline timing is `diagnostic_only`.

## Audient iD14 on macOS

CoreAudio reported a lower limit of 14 frames at 44.1 kHz and 15 at 48 kHz.
Direct requests for eight returned success but read back those minima.
JUCE offered sizes from 16 through 4096. The app rejected eight before
streaming, including a mixed 8/16 request. Missing device, duplicate period,
invalid rate and unsupported five-input band requests also failed safely.

The first two-rack sweeps used 4× Drive, a two-second warmup, ten measured
seconds per setting, synthetic inputs, silent output and two dry recordings.
The sizes below are JUCE callback sizes. The initial probe saw only the
private aggregate. The original-rate sweep used a clean bass and the
48 kHz sweeps used a driven bass. Worker totals include warmup.

| Run | Frames | Worker misses in order | Missing bass rack calls |
| --- | --- | --- | --- |
| clean-sweep | 16, 32, 64, 128 | 101, 409, 31, 12 | 133, 515, 33, 6 |
| driven48 | 16, 64, 128, 256 | 3, 2, 4, 2 | 1, 0, 0, 0 |
| serial48 | 16, 64, 128, 256 | 0, 0, 0, 0 | 0, 0, 0, 0 |

Each dry recording passed. Both early 48 kHz reports failed the immediate
aggregate rate readback. An independent check after process exit found
44.1 kHz and 512 frames. A follow-up (`restore48`) checked the named output
through the HAL. Restoration passed, but the 16-frame JUCE callback ran
while the output buffer property still read 512. This invalidated hardware
qualification from the earlier sweeps. Keep those timings as diagnostics.

The next runs also requested the period directly on the named device
using `--probe-coreaudio-device-buffer`. In the probe process the physical
device property and callback size agreed. A second process reading the
same device still saw 512 while these streams ran. Treat these as
per-client observations. The tests establish neither the USB transfer
period nor the round-trip latency. The driver xrun counter was unavailable.

* `hardware8` rejected eight at 48 kHz. `hardware16` passed 30,000 measured
  callbacks in ten seconds with the driven pair and no helpers.
* `pool64-four` used four racks with Pad and Reverb, four backing tracks and
  four armed tracks at 48 kHz and 64 frames. With the default 11 helpers,
  15 seconds produced one measured engine miss, 38 worker misses, three
  host overruns and 30 skipped rack calls. The dry recordings passed.
* `serial64-four` used the same workload without helpers. It passed 22,500
  measured callbacks in 30 seconds without a missed call or reported
  engine, worker or host deadline failure.
* `serial16-pair` added four backing tracks to the driven pair. The
  one-minute 48 kHz run at 16 frames passed all 180,000 measured blocks
  with both dry recordings and no skipped rack calls.

An independent decoder checked all 38 Mac mono dry recordings against
the per-channel synthetic signals. Every frame matched within two 16-bit
PCM steps. The final readback returned to 44.1 kHz and 512 samples and
the saved audio setup was unchanged.

## Linux EVO

At 48 kHz, direct ALSA on the onboard SN6186 opened 16 frames for an
eight-frame request. The probe rejected it before measurement. With four
alternating 4× guitar and bass racks, Pad and Reverb, three helpers, four
backing tracks and four dry recordings, both 64-frame runs passed 15
measured seconds after two seconds of warmup. At 16 frames the initial run
passed and the staged run reported one host overrun. All 24 dry files
across six measured setups matched the expected synthetic signal.

A private JACK sink accepted eight. The first trial overlapped compilation
and missed five engine, eight worker and seven host deadlines. The staged
trial had no measured engine miss, one warmup worker miss and one host
overrun. These overlapping counts cannot be added. Virtual JACK does not
qualify a physical interface. The Audient was absent on Linux.

## What to test next

The [default worker follow-up](nam-mac-workers-2026-12-19.md) covers
the scheduling change and 30-minute tests in the ordinary Mac pool.
Serial processing remains a Debug control. Require accepted
sizes and direct device readbacks before another eight-frame hardware
trial. Repeat on Linux with the iD14 attached before drawing any
cross-platform interface conclusion. None of the silent tests establishes
physical input routing, sustained reliability or audible quality. These
remain `not_asserted`.
