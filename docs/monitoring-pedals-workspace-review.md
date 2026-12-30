# Monitoring, pedal and workspace review

Development checkout based on `e989f7af` · 12–13 December 2026

The [NAM optimization history](nam-optimization-history.md) connects this
review to the earlier investigations. Search the [live run index](nam-monitoring-runs.csv)
by evidence folder and run name to recover a specific comparison.

## Order of work

1. **P0 · Monitoring.** Recheck the predicted system pause with independent
   clocks. Exercise four armed synthetic inputs at 48 kHz, 16 frames and
   4×, four playback tracks, recording, meter updates, open editors and
   live parameter changes. Compare the two bass presets, stress Reverb with
   Pad and separate cabinet, model and scheduling costs. Run a sustained
   30-minute trial. Require zero late, rejected, skipped or cancelled work,
   no host overruns and complete raw recordings. Preserve misses and
   unsupported counters alongside the passing windows.
2. **P1 · Pedals.** Use identical synthetic dynamics, chords, low notes,
   bursts and trailing silence across the drive, distortion, fuzz, octave,
   compressor, delay and reverb paths. Check clean-up, gate tails, attacks,
   pitch components, nonlinear residuals, feedback and stereo behavior.
   Retain native-level files and level-matched comparison copies. Require
   reproducible defects and a listening decision for changes in voicing.
3. **P2 · Application.** Audit callback paths and cover actionable hazards
   with regression checks. Inventory dialogs, popups and plugin editor hosts,
   review shared focus and layout behavior with the app running, and repair
   confirmed defects. Reconcile speech work with the current evidence,
   repeat affected worker, browser and native checks and keep human
   reference material local. Verify Debug, packaged assets and shutdown.

The [prior measurements](audio-and-speech-qualification.md) remain part
of the record. Numerical checks use pass and fail. Listening diagnostics
and untested human or hardware claims use diagnostic_only and not_asserted.
No release, migration, deployment or change to the saved interface settings
is part of this work.

## P0 · What the live test measures

The Windows probe now accepts three explicit workload options:

* `--probe-editor-load` requires `--probe-session-load`, recording, at least
  two tracks, a single buffer size and active processing. It opens the production detached
  guitar and bass editors against the isolated engine. It requires both
  windows to reach frontend readiness and checks they remain open. Every
  third meter poll publishes a changing Distortion Tone or Reverb Tone
  through the message-thread parameter setter. This exercises real control
  changes, separate from writing an automation lane into a project.
* `--probe-load-pad` enables Reverb and Pad on each temporary preset state,
  retaining its nonzero Mix. A conflicting bypass request is rejected.
* `--probe-guitar-headroom` lowers the guitar Output by 3 dB in the temporary
  state and verifies the restored value. This changes level before the
  protective curve. The existing `--probe-mix-headroom` uses track faders
  after that curve. Neither option writes a preset.

All physical inputs are discarded. The ASIO outputs receive silence.
Two independently pitched guitar and two bass signals enter the real
armed-track and recorder paths. The engine's monitoring sum is measured
before the probe discards it. The production renderer, gate, oversampling,
protection threshold and Windows audio scheduling policy are unchanged.

**pass** · An initial 15-second 48 kHz/16/4× check verified both WebViews,
508 meter polls, 676 successful control writes, 45,000 measured callbacks
and four complete dry recordings. The peak summed level was 0.522 linear.
The two guitar racks had 953 and 308 protected frames, while the bass
racks had zero. No emergency mute fired. The first guitar's raw maximum
was 1.179 against the 0.95 knee. This explains the observed editor message.
It does not identify an audible crackle.

### Independent clock checks

**diagnostic_only** · The 85-second preliminary run had zero engine,
worker and host misses over 255,000 measured callbacks. Independent
observers on logical CPUs 4, 8 and 12 still recorded concurrent gaps of
117.3 and 609.3 µs. The second exceeded the 333.33 µs audio budget.
These observers were outside the audio lanes. The previous bypass test
also saw a common gap. Neither observation attributes a delay to a
particular driver or proves that a device buffer was lost.

### Profiling rules

The optional job trace samples every 17th callback in short tests plus
missed or missing batches. At 16 samples this covers all positions in a 256-sample
cabinet partition. The previous stride of 16 always sampled the same
position. For distributions, select only uniform rows with a finished
job, remove warmup, and count each slot separately. Keep every miss for
capacity reporting. An explicitly instrumented build additionally reports
amp inference, cabinet, drive and post-FX intervals in clock ticks. The
ordinary build compiles those probes out.

The offline scenario report now observes actual amp and pedal execution
when a model is loaded even if its output is bypassed. The earlier pedal
comparisons still measure full callbacks. In both bypassed amp cases the
diagnostic snapshot recorded 16 amp frames while the earlier execution
flag incorrectly read false. Neither the waveform nor the measured duration
depends on that flag.

### Sustained session and short controls

Local evidence is in `D:/OpenStudio-QA/qualification-dec12b/`. Each live
directory contains the native report, callback CSV and original recordings.
The user’s saved device preference is 8×. All rows below explicitly request
4× in the probe, leave the capture and IR at full size and use 16 frames.
The monitor mix uses reduced track levels. Editor rows include four backing
tracks, active metering, both open production editors and Reverb with Pad.
Only the temporary guitar rack Output differs in the −3 dB controls.

| Folder | Rate | Seconds | Mean / p99 / max µs | Engine / worker / host misses | Quarantines | Capacity |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| sustained · clean | 48k | 1800 | 73.65 / 141.93 / 610.40 | 4 / 3 / 5 | 0 | fail |
| edit-Driven-44100 · −3 dB | 44.1k | 60 | 66.28 / 124.72 / 224.60 | 0 / 0 / 0 | 0 | pass |
| edit-clean-44100 · −3 dB | 44.1k | 60 | 72.99 / 141.72 / 273.60 | 0 / 0 / 0 | 0 | pass |
| edit-Driven-48000 · −3 dB | 48k | 90 | 61.54 / 110.68 / 185.50 | 0 / 0 / 0 | 0 | pass |
| edit-clean-48000 · −3 dB | 48k | 100 | 94.55 / 175.78 / 329.00 | 0 / 3 / 0 | 2 | fail |
| final-clean · −3 dB | 48k | 1800 | 70.34 / 134.11 / 631.30 | 8 / 7 / 9 | 2 | fail |

**fail** · The first 30 minutes saw 5,400,000 measured blocks, p99.9
179.69 µs and 72,004 accepted editor changes. Four callbacks took 610.4,
479.6, 346.4 and 339.2 µs at 222.736, 616.886, 1073.605 and 1115.472
seconds after warmup. The counters overlap. Never sum them as distinct
audible events. A lower-priority instrumented build ran during the last
two overruns. The first two occurred before it started. No job was
rejected or cancelled. The 100-second control missed worker deadlines
inside the callback budget with zero guard activity on every rack.

**pass** · In the first sustained run the four recordings matched all
345,984,000 dry samples including warmup, with a single device start. The
monitored sum peaked at 0.599. There were no all-zero blocks, full-scale
samples or emergency mutes. Guitar slots 1 and 3 reached 1.372 and 1.268
before peak protection, with 131,937 and 32,917 protected frames. Both
bass slots registered zero. The short runs also passed dry comparison.

**fail** · The second full interval ran after the tap changes and
without concurrent builds, browser suites or inference jobs. It
recorded 72,048 control writes and 5.4 million measured callbacks,
p99.9 175.78 µs. All four dry files passed again. Output peaked at
0.475 with no full-scale, all-zero or nonfinite blocks. Guitar 1 had
two protected frames with a 0.9513 raw peak, the other three had none.
The eight callback overruns occurred 26.192, 26.602, 27.856, 29.077,
239.803, 459.385, 459.386 and 1419.443 seconds into measurement.
The paired 631.3 and 446.2 µs overruns were consecutive. The next
405.1 µs overrun began 959.957547 seconds after the first of that pair
on the Windows performance clock. That spacing resembles the previous
recurrence, shifted by about 300 s from the previous prediction. The
other misses have different spacing. The two full runs also differ in
level and background load, so neither is a controlled speed comparison.

**pass for the measured windows** · After the probe guard rebuild, three
83-second clean-bass controls retained the four live inputs, playback,
recording, both editors, changing controls, Pad, −3 dB guitar level and
4× oversampling at 48 kHz. All twelve dry files passed. Each row recorded
zero engine misses, worker misses, quarantines, rejected jobs, cancellations,
host overruns, all-zero blocks, full-scale samples or protected frames.

| Period | Blocks | Mean µs | p99 µs | Maximum µs | Budget µs |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 32 | 124,500 | 128.26 | 252.60 | 491.4 | 666.67 |
| 64 | 62,250 | 237.36 | 411.46 | 632.0 | 1,333.33 |
| 128 | 31,125 | 488.50 | 708.33 | 1,082.9 | 2,666.67 |

These windows are shorter than the observed recurrence interval. Try
32 samples first for low latency and allow more headroom at 64 or 128
if the full project needs it. Confirm with the connected instruments.
The probe restored the user's original rate, period and oversampling.

**diagnostic_only** · Windows interrupt and DPC performance counters
were recorded alongside independent clock observers on the retry around
the predicted recurrence. The first observer was launched too early for
its bounded window. The retry recorded 41 common gaps, the nearest to the
prediction lasted 83.9 µs. None of the four engine misses fell in this
capture. The 11–13 ms counter intervals around the prediction cannot
resolve individual 333 µs deadlines. No elevated kernel session was
available for this run. The prior ETL identifies the old graphics
interrupt overlap. It cannot identify the cause on the new processor
placement. No driver, timer, priority or power preferences were changed.

### A callback miss at the predicted recurrence

**fail** · The 90-second `recurrence-48` run used the final Debug binary,
48 kHz/16, 4×, four racks, backing, recording, editors, control changes,
Pad and the temporary −3 dB guitar Output. Thread cycle tracing was on.
Out of 270,000 measured callbacks, one missed the deadline. There was
also one hard worker miss and one JUCE host overrun. Mean, p99, p99.9
and maximum were 61.31, 97.66, 121.09 and 389.90 µs. No work was
cancelled, rejected or quarantined. All 17,664,000 dry samples passed.
The mix peaked at 0.425 and no rack triggered peak protection.

**diagnostic_only** · The previous two affected intervals on the Windows
performance clock were 959.957547 s apart. Extrapolating that interval
placed the next event at 780600.949281 s. The callback at frame
2,325,744 began 41.8879 ms after the prediction, **959.9994349 s after
the preceding miss**. All four jobs started promptly, unlike the earlier
serialized example. The following timestamps are relative to the start
of that callback.

| Measured activity | Start µs | End µs | Evidence |
| --- | ---: | ---: | --- |
| First simultaneous observer gap | −515.7 | −39.4 | 476.3 µs common to CPUs 4, 8 and 12 |
| Guitar on callback CPU 16 | 7.9 | 385.1 | 375,060 thread cycles |
| Bass on helper CPU 18 | 9.5 | — | Running when collected |
| Guitar on helper CPU 20 | 10.0 | 380.1 | 366,600 thread cycles |
| Bass on helper CPU 22 | 12.6 | — | Running when collected |
| Second simultaneous observer gap | 48.5 | 353.0 | 304.5 µs common to CPUs 4, 8 and 12 |
| Deadline | 333.3 | | 16 frames at 48 kHz |
| Collection and callback return | 385.6 | 389.9 | Next callback took 68.6 µs |

The second gap overlapped the deadline. If the audio lanes were stalled
for the same interval, only 28.8 µs of the budget remained for useful
work. The callback consumed 431,460 thread cycles over 389.9 µs. Nearby
uniform samples consumed 267,430–320,540 cycles over 57.2–68.6 µs.
The independent observers each counted just 12,690–14,100 cycles during
their respective second gaps. The observer program dropped no entries.
Another 1,376.3 µs common gap about two seconds earlier had no matching
callback overrun. The observer CPUs do not directly measure the four
audio threads.

The interval from −1.339 to +3.813 ms contained 12/22/21/22 interrupts
and 4/3/3/4 DPCs queued on CPUs 16/18/20/22. Those counters cannot
resolve duration or ownership at this time scale. They do not implicate
any particular device, driver, service or firmware. The evidence
supports a recurring system timing problem alongside the separately
observed serialization. It does not establish that all misses share
one cause. An elevated kernel scheduler and interrupt trace at the same
phase is the next discriminating test. Align by the current QPC, as
the phase can shift. Preserve the short period, capture and tone settings.

Files under the QA root include `recurrence-48/buffer-16.csv`,
`recurrence-48/buffer-16-jobs.csv`, `recurrence-witness.csv`,
`recurrence-interrupts.csv` and `recurrence-analysis.json`. The
independent programs and analysis remain beside the raw records.

### Elevated Windows traces

The local records are under `D:/OpenStudio-QA/kernel-dec12c/`. Three
separate elevated WPR recordings covered the middle of 91-second Audient
tests. The app ran without elevation. Each run measured 273,000 callbacks
after two seconds of warmup, with the same 48 kHz/16/4× workload, temporary
guitar headroom, four dry recordings, four backing tracks, both editors
and Reverb with Pad. The workers and JUCE host counter include warmup.

| Run | Mean / p99 / max µs | Engine / worker / host misses | Matched trace callbacks | Capacity |
| --- | --- | --- | --- | --- |
| control | 81.51 / 149.74 / 320.6 | 0 / 1 / 1 | 20,164 | fail |
| earlier | 64.24 / 113.28 / 951.9 | 1 / 1 / 1 | 20,288 | fail |
| expected | 73.49 / 136.72 / 252.5 | 0 / 1 / 1 | 20,499 | fail |

**pass** · Zero ETW events lost. All 60,951 sampled callbacks inside
the trace windows matched the running thread on the reported processor.
All three synthetic dry captures passed. See `parsed-*/read.log`,
`parsed-*/analysis.json`, `live-*/result.json` and both CSVs per run.

**fail** · The control and expected worker misses were both at frame
zero, on CPUs 10 and 1 respectively, before the callback moved to CPU 16.
In the earlier test the callback at frame 245,776 spent 945.4 µs between
dispatch and collection. All four jobs were cancelled before any DSP job
started. This happened 42.882 seconds before the predicted instant and
outside the ETW interval. The later prediction at QPC 785400.99117 s
had no simultaneous observer gap within 150 ms. Extrapolating a 960-second
timer is insufficient to capture the culprit reliably.

**diagnostic_only** · At control frame 2,669,952, Windows marked helpers
on CPUs 18, 20 and 22 ready 0.3, 1.2 and 2.6 µs after dispatch. They
first ran at 189.1, 188.4 and 191.5 µs. The callback took all four jobs
and collected at 210.9 µs. This is a real scheduling delay with enough
time left to recover. At a different instant, QPC 785096.5283753 s, the
three independent observers shared a 327.3 µs gap. No recorded ISR or
DPC occupied those lanes and all four audio CPUs were idle. It did not
overlap the 951.9 µs miss. Neither observation identifies the cause of
the earlier periodic overruns.

The 45-second event / poll / poll / event comparison used the same
workload. With 34 µs of bounded polling, helper wakeups fell to 156,877
and 202,431 for 423,000 helper opportunities. The p99 values in order
were 125.00, 121.09, 184.90 and 111.98 µs. Three runs passed. The last
failed on the first warmup block. No measured engine deadline was missed.
The extra polling costs CPU and the tail did not consistently improve,
so ordinary audio retains event sleep.

**Diagnostic correction** · At 3,000 blocks/s, the fixed 17-block
stride exhausted the 65,536-entry job trace in about 371 seconds.
The probe now sizes its stride from the entire requested run including
warmup, leaving room for at least 4,096 exceptional batches. A 30-minute
run plus two seconds at 48 kHz/16 uses stride 89, covering all cabinet
phases and the three positions in the observed ASIO bursts. Check
`jobTraceComplete` and `jobTraceDropped` before attributing late events.
All callback counts, extrema, histograms and deadlines are unchanged.

### Thirty minutes with kernel attribution

Debug `3276018B66C8` ran from 22:39 to 23:09 local time. The four armed
synthetic tracks, editors, live changes, backing, recording, Pad and Reverb
stayed active throughout. Polling and recovery grace were both zero.
The existing 8× device preference stayed unchanged, with a temporary 4×
override for the test. The full-size model and cabinet remained loaded.

**fail** · Out of 5,400,000 measured callbacks, 125 ran over 333.33 µs.
Mean / p99 / p99.9 / maximum were 103.00 / 186.20 / 230.47 / 1,731.0 µs.
There were 92 worker misses, 27 quarantined blocks, one cancelled job,
zero rejected batches or jobs and 130 JUCE host overruns. These counts
overlap. The maximum occurred about one second before WPR started.

**pass** · Four dry files each verified 86,496,000 frames including
warmup. The run made 45,195 meter polls and 60,260 control writes.
The monitoring sum peaked at 0.464, with zero wholly silent blocks.
The job trace retained all 125 late callbacks, dropping zero records.
Elevated WPR covered the last 21 minutes with zero lost events. All 329
callback timestamps checked in the selected ETW windows matched their
thread and CPU, including 94 measured misses. The first 31 misses have
no corresponding kernel recording.

**diagnostic_only** · The following groups account for the 94 covered
misses. For each callback check the host throughout, and helpers from
job start to finish or collection. First classify interrupt time above
50 µs on any such interval. For the remaining callbacks distinguish
missing lanes, then more than 100 µs after collection. These describe
observations and cannot attribute every cycle to a specific cause.

| Observation | Misses | Evidence |
| --- | ---: | --- |
| All-core memory pool query | 9 | Kernel deferred work on all 24 logical processors. Every affected audio lane lost more than an entire 16-frame budget in the longest example. |
| Processor power management | 6 | `nt!PpmCheckRun` on CPU 22 took 70.5–167.9 µs. Other work also contributed. |
| Fewer than four distinct lanes | 29 | A priority-26 Discord thread occupied the delayed core in 20 cases. The audio helpers ran at priority 25. Work stealing could still finish a second job on another lane. |
| Long time after collection | 10 | Median 223.1 µs after the worker collection timestamp. The trace does not separate every serial stage. |
| Other four-lane overruns | 40 | Median longest finished job 260.6 µs. The four sibling CPUs were busy for a combined median of 3.9 core equivalents during these callbacks. |

The Windows kernel addresses were resolved with the matching Microsoft
`ntkrnlmp.pdb`. At QPC 786656.2763103 s the 631.6 µs callback stayed
scheduled on CPU 16. `nt!ExpGetPoolTagInfoTarget` interrupted that CPU
for 489.9 µs and CPUs 18/20/22 for 488.4/484.7/482.9 µs respectively.
CPU 0 ran `nt!KiGenericCallDpcInitiatorDpc` for 515.7 µs. This leaves
no way for same-block processing to meet that deadline through faster
pedal arithmetic or moving to another core.

Across the entire ETL, 368 target events formed 16 calls in eight
pairs. For 15 calls the same thread in PID 5128 waited at the start
and became ready on CPU 0 within 3 µs of the initiator's end. Both
`tasklist /svc` and the service manager mapped this host solely to
Windows Diagnostic Policy Service (DPS). This strongly associates
the observed calls with DPS. The older 960-second events lack matching
ETW, so their exact caller remains unresolved. The closest measured
overruns to four extrapolated timestamps were −4.742, −25.048, −3.994
and +2.748 seconds away. One independent observer launch produced no
file data. Three subsequent captures completed without dropped entries.

**not_asserted** · The driver returns −1 for device xruns. There was no
physical guitar/bass input or audible speaker output. Dry PCM integrity
and engine timing do not establish crackle-free monitoring or subjective
tone. The run made no system service or power configuration changes.

Local evidence includes `long-wpr.log`, `long.etl`, `live-long/`,
`parsed-long/{focus.json,read.log,details.txt,attribution.json,pool.tsv,dps.tsv,summary.log}`,
the two C# readers, `attrib.py`, `driver.py` and `fullpool.py`.
The ETL and process information stay local.

### Spare cores and final Debug comparisons

The delayed worker observations suggested a narrow test. When a competing
thread occupies the preferred processor, let Windows choose an unused
physical core from the same last-level cache. Keep the driver on its
selected CPU and exclude the other helpers' primary cores from each mask.
Leave existing processor restrictions intact. The normal setting remains
fixed placement. The [optional development setting](nam-rack.md#four-track-live-monitoring-acceptance-target)
uses `OPENSTUDIO_ASIO_PLACEMENT=flex`. The extra placement checks run at
worker startup. No extra thread, audio buffer or polling is introduced.

**diagnostic_only** · In the preliminary 60-second flex / fixed / fixed /
flex trials, the callback claimed 52 / 274 / 210 / 203 jobs beyond its own.
Both flexible runs passed. The two fixed runs each counted one JUCE
overrun, one also counted a worker miss. All four measured engine windows
met their deadlines. The flexible trials had higher average and maximum
callback durations. In a separate event / poll / poll / event comparison
without thread-cycle tracing, all four 90-second runs had at least one
host overrun. Bounded polling did not resolve the problem.

Debug `140B3FB0E8B5` includes the optional placement mode. Both 45-second
smokes verified CPU 16 and the three placed helpers. `asioFlexibleHelpers`
read zero in automatic mode and three in flexible mode. Automatic passed.
Flexible missed the first warmup block on CPU 7 and failed capacity.
Both modes measured zero late callbacks after warmup.

**fail** · The two sustained comparisons on this build each used 30 minutes
of Audient 48 kHz/16, four monitored and recorded racks at 4×, backing
tracks, Pad and Reverb, changing controls, temporary headroom, both editors,
zero spin and zero recovery grace. WPR and thread-cycle tracing were off
for both. Use `flex-proof/result.json` and `auto-proof/result.json`.

| Placement | Mean / p99 / p99.9 / maximum µs | Engine misses / 5,400,000 | Worker / JUCE host misses | Quarantined blocks | Extra jobs on callback |
| --- | --- | ---: | ---: | ---: | ---: |
| Flexible | 82.45 / 143.23 / 171.88 / 538.1 | 2 | 2 / 3 | 1 | 1,625 |
| Fixed (default) | 83.66 / 161.46 / 196.61 / 607.6 | 9 | 5 / 10 | 0 | 5,411 |

No rejected jobs, cancellations or added buffering were reported in
either run. Flexible placement reduced the observed late work in this
pair, with one quarantine. Background activity differed, including
72,044 vs 55,064 editor writes. The trials do not establish a general
speedup or remove the Windows timing constraint.

**pass** · Each of the four original recording files had the same SHA-256
across the three 30-minute trials, with 86,496,000 frames per file and
maximum dry error below 0.000031. The final executable passed 15 executor
and 48 engine checks plus track eligibility. The NAM regression reported
206 pass, 18 diagnostic_only, eight not_asserted and zero failures.
Across 31 offline cases, all 28,272,000 output samples were identical to
the earlier dynamics review. See `rt-final.json`, `full.log`,
`final-pedals/review.json` and `final-pedals/listening/index.html`.
Offline signal equality cannot establish uninterrupted live output.

### The 16-minute stall with OpenStudio closed

**diagnostic_only** · A late callback in `flex-proof` began at QPC
790322.0257124 s. The first late callback in `auto-proof` began
959.9968080 seconds later, at 791282.0225204 s. A further pair began
899.9788837 seconds after that, at 792182.0014041 s. These two runs
did not have ETW enabled. Their precise callers are unknown.

With OpenStudio closed, three probes on logical CPUs 4, 8 and 12 then
observed a 418.6 µs and a 379.5 µs simultaneous gap. The first began
at 793142.0081623 s, 960.0067582 seconds after the preceding paired
overrun. To check the next recurrence directly, the elevated recorder
covered minutes 15, 16 and 17 in one continuous trace, still without the
DAW. At 794101.9881605 s, **959.9799982 seconds after the preceding
observer pair**, the same signature returned. WPR lost zero events.

| Kernel work | CPU 0 initiator µs | CPU 16 µs | CPU 18 µs | CPU 20 µs | CPU 22 µs | Common observer gap µs |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| First pool query | 500.6 | 471.2 | 468.4 | 465.9 | 463.4 | 483.9 |
| Second pool query | 423.2 | 397.8 | 394.9 | 392.7 | 388.2 | 411.3 |

Both calls ran `nt!KiGenericCallDpcInitiatorDpc` on CPU 0 and
`nt!ExpGetPoolTagInfoTarget` on each of the other 23 logical processors.
The same DPS thread (862728 in PID 5128) switched into a wait within
1 µs of each initiator starting and became ready 2.8 and 4.2 µs before
the respective initiators returned. It ran between the calls. This identifies the immediate
cause of the captured periodic stalls as a Windows-wide memory-pool
query associated with DPS. There was no OpenStudio process in this
trace. It does not establish the upstream reason for the queries or
that every historical overrun was one of these calls. In particular,
the 21-minute trace also showed other scheduling and workload effects.

Local records include `phase-1.csv`, `confirmed-wpr.log`, `confirmed.etl`,
`confirmed-794102.csv`, `parsed-confirmed/confirmation.log`,
`parsed-confirmed/pool.tsv` and `parsed-confirmed/dps.tsv`. The two
kernel addresses in the local filter are specific to this Windows boot.
Resolve them again against the matching kernel image and symbols after
a reboot or update.

The observed all-core interruptions exceed a 48 kHz/16-frame budget
even with zero DSP cost. The controlled comparison below checks whether
removing that source alone is sufficient for this setup.

### December 13 service comparison

**pass** · With owner approval, Windows Diagnostic Policy Service (DPS)
was stopped once at 01:52:04 local time and restored at 02:22:16.
The controller observed Stopped 1,785 times. An independent watchdog
verified Running with Automatic startup. The same service process
remained active through the repeat. No startup preference changed.

Both 30-minute trials used Debug `140B3FB0E8B5` with the same Audient
48 kHz/16 configuration, three flexible helpers, 4× Drive on all four
racks, recording and backing tracks, live editors, Pad, Reverb and the
same temporary headroom. WPR, per-job cycle tracing, polling between
batches and extra recovery time were off. The first row is the earlier
reference trial on that build. Each row covers 5,400,000 measured engine
callbacks. Worker and JUCE host totals include the two-second warmup.

| DPS state | Engine / worker / JUCE host misses | Quarantined blocks / cancelled jobs | Mean / p99 / maximum µs | Editor writes | Capacity |
| --- | --- | --- | --- | ---: | --- |
| Running, earlier reference | 2 / 2 / 3 | 1 / 0 | 82.45 / 143.23 / 538.1 | 72,044 | fail |
| Temporarily stopped | 2 / 2 / 3 | 0 / 0 | 76.82 / 151.04 / 1,099.1 | 54,340 | fail |
| Running after restoration | 26 / 13 / 26 | 4 / 7 | 80.68 / 175.78 / 713.2 | 71,984 | fail |

**pass** · The executable, workload configuration, restored rack states
and SHA-256 hashes of all four raw recording files matched across all
three runs. Each track had 86,496,000 frames, including warmup.
No nonfinite samples, entirely silent blocks or emergency mutes appeared.

**fail** · With DPS stopped, the engine took 1,099.1 and 647.6 µs at
172.516 and 495.578 seconds of measured input. The last worker failure
was at callback 5,123,295 of 5,406,000, outside both of these blocks.
It is unsafe to infer that equal engine and worker counts describe the
same events. Keep DPS running. Stopping it failed to meet the deadline
target and is not a recommended monitoring workaround.

**diagnostic_only** · Background load and editor update counts varied.
The 26-miss repeat cannot isolate the effect of the service. The two
misses with DPS stopped were 323.028 seconds apart on QPC. No event in
System, Application, resource exhaustion detection, DPS or kernel trace
administration logs matched within five seconds of either one. Their
specific cause remains unknown. Earlier ETW evidence still identifies
the separate recurring pair of all-core queries.

**not_asserted** · The ASIO device reported −1 for its own xrun count.
The test discarded physical inputs and silenced device output. It cannot
establish uninterrupted audible monitoring or a subjective tone verdict.

Local evidence under `D:/OpenStudio-QA/kernel-dec12c/dps-comparison-dec13/`
includes `service.log`, `watch-result`, `flex-service-off/`,
`flex-service-on/`, `events.csv`, `report.py` and `comparison.json`.

### Per-block failure attribution

The follow-up Debug build `3B5A1521CBE4` records `parallel_failure`
rows in the silent probe even without `--probe-thread-cycles`. A row
identifies the callback where the engine flagged late work, quarantine
or rejected processing. Join rows by frame and keep warmup separate.
The probe reads one existing atomic counter after timing the engine.
Storage is prepared before the device opens. The live DSP, timing
thresholds and capacity rules are unchanged.

**pass** · Deliberate one-worker stress at 16 samples retained all 111
affected blocks with cycle tracing and all 54 without it. Of the 54,
three were warmup blocks and 18 overlapped the 21 measured engine misses.
Both following 128-sample cases had zero stale markers and passed.
A 12-track overflow test retained the first 4,096 of 10,959 affected
blocks and reported 6,863 dropped rows. The capacity result stayed fail.
See `check-trace.log` and `test-trace.py` in the comparison directory.

**fail** · With the normal four-rack workload, DPS running, flexible
placement and thread cycles off, the follow-up 180-second check missed
one of 540,000 measured callbacks. Frame 5,710,416 appears in both
CSV categories at the identical QPC timestamp. It took 345.7 µs.
The run counted one hard worker miss, three cancelled jobs and one
JUCE host overrun. The parallel marker matches worker failure callback
356,902 exactly. This establishes which block was affected. The marker
alone does not identify what interrupted it. All four raw recordings
passed. See `flex-updated/result.json` and `flex-updated/buffer-16.csv`.

### December 13 per-block kernel trace

The morning test used Debug `4A3896B275A1` with block-prepared Reverb
delay taps. The Audient ran at 48 kHz/16 with four 4× racks, clean
bass, Reverb and Pad, four backing tracks, four dry recordings, both
editors and parameter changes. The probe used the same temporary
headroom and flexible helpers as the service comparison. DPS stayed
running. Worker polling, extra buffering and grace remained zero.

| Pass | Measured callbacks | Engine / worker / JUCE host misses | Mean / p99 / maximum µs | Capacity |
| --- | ---: | ---: | ---: | --- |
| Early, job timing, WPR joined near the end | 1,530,000 | 0 / 0 / 0 | 68.59 / 131.51 / 301.3 | pass |
| Trace with job timing | 1,518,000 | 2 / 3 / 2 | 76.18 / 154.95 / 388.4 | fail |
| Trace without job timing | 1,518,000 | 1 / 1 / 1 | 69.26 / 141.93 / 438.5 | fail |

**pass** · All twelve raw recordings passed their length and sample
checks. All four parallel failure markers were retained. The kernel
recording ran from 10:36:35 to 10:55:14 local time and lost zero events.

**fail** · The 333.3 µs engine budget and the earlier worker cutoff
are separate gates. The following times are relative to engine entry.

| Pass and frame | Engine µs | Scheduling and worker evidence |
| --- | ---: | --- |
| Job timing, 5,704,080 | 388.4 | Windows marked the helpers ready at 2.0, 167.9 and 169.2 µs. They first ran at 349.5–351.0 µs. The callback started its own job at 170.5 µs, took another job and cancelled the last two. |
| Job timing, 11,910,688 | 327.8 | All four jobs started by 13.8 µs. Two still ran at collection. No interrupt time was recorded on the four lanes during the callback. The worker gate failed even though engine time passed. |
| Job timing, 21,894,560 | 384.0 | All helpers were ready by 8.6 µs. One did three jobs on CPU 12. The callback began its reserved job at 296.0 µs. A 289.6 µs graphics DPC ran on CPU 1. CPU 16 recorded only 2.8 µs of interrupts. |
| No job timing, 15,274,208 | 438.5 | The last helper switched out at 263.7 µs. The callback stayed scheduled on CPU 16 with 31.4 µs of interrupt time, including 27.3 µs in `PpmCheckRun`. The trace lacks individual job finish times. |

**diagnostic_only** · The callback remained scheduled throughout each
of these four blocks. Gaps in recorded events do not by themselves
identify a firmware pause or explain what the processor executed.
The two `ExpGetPoolTagInfoTarget` calls on CPU 16 took 468.5 and
475.0 µs near QPC 829261.019 s. Neither overlapped these failures.
The earlier periodic query remains a separate risk.

Local evidence under `D:/OpenStudio-QA/nam-p0-dec13/` includes
`flex-early`, `flex-profile`, `flex-baseline`, `long.etl`,
`parsed/timeline.log`, `parsed/detail.log` and `parsed/methods.tsv`.
The sampled instruction counts include host polling and exclude time
outside the executable. They are useful for locating repeated work
but cannot attribute a rare scheduling stall to an effect.

### December 13 EQ and Reverb comparison

The first trace attributed 14.88% of sampled audio-thread instructions
in the executable to `OpenStudioReverb::processV3Block`, 4.12% to the
rack biquad safety function and 4.24% to JUCE's IIR sample routine
across all its callers. The revised Debug build `6023EF492A29` prepares
the fixed Reverb tap distances before the sample loop. The rack tone
and EQ filters use two state values per channel and the existing
normalized coefficients. Each bank retains independent histories,
crossfade timing and channel-local recovery.

**pass** · The realtime suite passed 15 executor and 49 engine checks
plus the eligibility tests. The new reference check compares the
second-order path directly against JUCE through a bank swap at 44.1,
48 and 96 kHz in mono and stereo. It also trips the left channel's
protection and checks that the right tail survives. This offline check
does not qualify 96 kHz/16 monitoring. The full NAM suite reported 206
pass, zero fail, 18 diagnostic_only and eight not_asserted.

**pass** · The 12 headroom cases matched all 5,184,000 output sample
values from `3B5A1521CBE4` and the 31 pedal cases matched all 28,272,000
values from the earlier listening set. The comparison includes both
channels, startup, the input hashes, effective controls, model and IR.
The harness reported zero callback allocations and frees for these
cases. The local results are in `eq/review.json`, `eq-pedals/review.json`,
`rt-eq.json` and `full-eq.log`.

**diagnostic_only** · Four serial offline runs used the original,
revised, revised and original executables in that order. Each used
48 kHz/16, 4× Drive, half a second of warmup and two seconds of
measurement per case. The Pad cases had four repetitions per run.
All revised samples matched the first run. The entries below are
medians of the per-case averages and p99s, in µs. Other work on the
machine can change individual tail measurements.

| Single rack | Original mean / p99 | Revised mean / p99 |
| --- | ---: | ---: |
| Guitar, dry | 29.39 / 52.55 | 28.78 / 52.75 |
| Guitar, Reverb | 37.10 / 59.05 | 35.92 / 65.55 |
| Guitar, Reverb and Pad | 43.75 / 77.15 | 41.85 / 74.60 |
| Bass, dry | 29.34 / 49.95 | 27.84 / 50.05 |
| Bass, Reverb | 36.45 / 66.80 | 34.38 / 61.65 |
| Bass, Reverb and Pad | 42.94 / 75.75 | 40.72 / 73.30 |

The Audient tests below kept four armed racks, 16 samples, 4× Drive,
Pad, Reverb, four backing tracks, two changing editors, the same probe
headroom and zero added buffering, spin or grace. Engine misses exclude
the two-second warmup. Worker and JUCE host totals include it. Each
30-minute run at 48 kHz measured 5,400,000 callbacks. At 44.1 kHz the
same interval measured 4,961,250.

| Rate, bass and placement | Engine / worker / JUCE host misses | Quarantines / cancellations | Mean / p99 / maximum µs | Capacity |
| --- | ---: | ---: | ---: | --- |
| 48 kHz clean, flexible | 5 / 5 / 6 | 2 / 4 | 72.43 / 141.93 / 1,046.8 | fail |
| 48 kHz clean, fixed with observers | 8 / 9 / 10 | 1 / 0 | 74.26 / 143.23 / 751.8 | fail |
| 44.1 kHz driven, flexible | 14 / 11 / 16 | 2 / 4 | 78.86 / 161.56 / 610.4 | fail |
| 44.1 kHz clean, flexible with job timing | 14 / 12 / 16 | 3 / 0 | 87.56 / 185.66 / 519.7 | fail |
| 48 kHz driven, flexible | 8 / 5 / 9 | 0 / 4 | 68.25 / 139.32 / 628.9 | fail |
| 44.1 kHz clean, test helper masks with job timing | 9 / 6 / 9 | 2 / 1 | 79.43 / 175.74 / 622.5 | fail |

**pass** · Both 48 kHz clean-bass runs restored the same rack settings
and matched all four earlier dry recording hashes. Each file had
86,496,000 frames. Switching to the driven tone changed the rack
readback while preserving the dry hashes. The 44.1 kHz raw recordings
passed their frame count and sample checks.

**diagnostic_only** · The fixed-placement run added independent
timing loops on logical CPUs 4, 8 and 12. Four of its eight late
callbacks overlapped no measured gap of at least 85 µs on any of those
three CPUs. At frame 63,198,960 all three showed gaps of 296.8–304.4
µs. The observers accumulated very few thread cycles during those
gaps and may themselves have been descheduled. They change the load.
This is insufficient to establish a firmware stall or to rank placement
policies. See `flex-proof`, `auto-watch`, `wide.csv`, `gaps.log`,
`flex-driven44`, `flex-clean44`, `flex-driven48` and
`eq-timing/metrics.json` under the same local root.

**diagnostic_only** · At 44.1 kHz with the clean bass, all 14 measured
engine misses used four distinct job lanes. Frame 4,682,784 spent
235.8 µs before dispatch. Frame 21,770,640 reached collection by
147.6 µs and spent another 361.6 µs before the timer stopped. Eleven
engine misses also failed the worker cutoff. The separate first warmup
block failed the worker gate. The engine miss at QPC 838382.0254991 s
preceded a 48 kHz driven-bass miss at 839342.0113931 s by 959.985894 s.
The second elevation request was canceled. No kernel trace identifies
the callers for this pair.

**diagnostic_only** · At collection, eight of the 14 late clean-bass
blocks at 44.1 kHz had an unfinished job that started on CPU 22. In
`flex-mid44` only the probe's own helper threads were temporarily
restricted to preferred CPUs 18, 20 and 12 with CPU 14 available to
each. The ASIO callback stayed on 16. Both runs failed capacity.
Keep the default placement policy unchanged. At frame 15,761,568 the
callback job took 556.5 µs, two helpers were still running and one job
was cancelled. Frame 15,761,584 then spent 521.1 µs in the engine with
no new parallel batch. The latter callback accrued 442,270 thread cycles
or 0.85 cycles per elapsed ns, compared with a median of 4.67 in 65,280
uniformly sampled callbacks. This ratio cannot distinguish a frequency
change, scheduling delay or interrupt. It is insufficient to attribute
the 521.1 µs to rack arithmetic. See `mid44.log` and the job CSV.

The 180-second controls used the same 48 kHz device, default fixed
placement, recording and backing tracks. The first four used driven
bass and the last used clean bass. Each covered
540,000 measured blocks. The bypass control omits the two editors and
their control changes. All dry recording checks passed.

| Control | Mean / max µs | Engine / worker / host misses | Capacity |
| --- | ---: | ---: | --- |
| `auto-short48` · loaded, editors active | 80.84 / 380.4 | 1 / 3 / 2 | fail |
| `auto-dry48` · Reverb and Pad disabled, editors active | 51.61 / 356.5 | 2 / 2 / 3 | fail |
| `auto-bypass48` · NAM bypassed, editors closed | 12.20 / 107.8 | 0 / 0 / 0 | pass |
| `auto-closed48` · loaded with Pad and Reverb, editors closed | 77.37 / 599.4 | 6 / 5 / 6 | fail |
| `auto-final48` · clean bass, loaded, editors active | 57.52 / 1,094.1 | 1 / 1 / 1 | fail |

The failure recurred without the wet effects and separately without
editor activity. Bypassing the entire chain reduced CPU time but removed
the requested tone. The short bypass result does not qualify loaded NAM.

**fail** · The final run's p99 was 89.84 µs. The only failed batch,
frame 3,945,008 at 80.188 seconds, coincided with the only measured
engine miss. Of 546,000 batches including warmup, 545,999 completed.
There were 546,055 jobs on the callback and 1,637,941 on helpers. The
four remaining jobs were cancelled before execution. The 1,094.1 µs
elapsed time therefore cannot be explained by DSP inside those four
jobs. There was no parallel quarantine, rejected batch, playback
read-ahead underrun or second failure. The probe had no kernel or
per-job timing for that callback, so the reason for the delay before
the jobs could run is unknown. Retain this distinction in the next
investigation. The initial trace cannot identify events in later runs.

**not_asserted** · The device's own xrun counter returned −1. Physical
inputs were ignored and the test silenced the device outputs. Sample
equality on these offline inputs and intact dry files cannot establish
uninterrupted monitoring or the player's tone verdict.

### December 13 dispatch and first rack start

Local evidence is in `D:/OpenStudio-QA/nam-dispatch-dec13/`. The
48 kHz/16 tests used four armed, monitored racks, the clean bass,
4× Drive, active Reverb and Pad, temporary guitar and mix headroom,
four backing tracks, four dry recordings, two changing editors and
fixed placement. The callback used CPU 16 with helpers on 18, 20
and 22. The device budget was 333.3 µs. No extra buffering, recovery
grace or worker spin was requested.

**diagnostic_only** · The trace now covers callback entry, preparation,
selection of the longest chain, publication, the first three wake checks,
the successful claims of the first four slots, collection and return.
Run `python tools/analyze_nam_dispatch.py <run-folder>` on a traced
case. The analyzer joins the job starts and failure markers by frame.
An interrupted wake check measures elapsed time on the caller. The
helper can already be running. The claim is sampled just after the
ownership change and before querying thread cycles. Zero timestamps
are unavailable. Summary percentiles use the regular sample after
warmup and exclude the additional rows retained for slow startup.

**fail** · The first 600-second capture, `auto-first` on build
`60215CD5EBB3`, measured 1,800,000 callbacks. Four measured engine
misses overlapped four of six collection misses. JUCE reported four
host overruns. No jobs were cancelled and no block was quarantined.
The mean was 77.40 µs, p99 was 147.14 µs and the maximum was 724.4 µs.

| Frame | First claim µs | Callback µs | Observation |
| ---: | ---: | ---: | --- |
| 1,287,152 | 6.0 | 326.6 | CPU 18 was still processing at collection. |
| 2,801,920 | 194.7 | 275.4 | Second wake took 188.9 µs. The block met both deadlines. |
| 4,237,824 | 7.8 | 327.9 | CPU 18 again had an unfinished job. Only the collection deadline failed. |
| 18,716,576 | 213.7 | 275.5 | First wake took 209.1 µs. The block met both deadlines. |
| 19,030,768 | 12.5 | 335.0 | CPU 22 took another job at 174.3 µs. That job had no finish at collection. |
| 19,985,216 | 10.6 | 492.5 | Three jobs took 455.8–471.8 µs. The fourth took 47.2 µs. |
| 22,480,208 | 9.7 | 338.4 | The callback job alone took 318.8 µs. |
| 27,551,776 | 12.9 | 724.4 | Three helpers were still running. Another 402.0 µs elapsed after collection. |

The two large wake delays were real but both recovered. All six failed
blocks claimed at least one job within 13 µs. On frame 19,985,216
the three slow jobs accrued 0.62–0.72 thread cycles per elapsed ns.
The fourth accrued 4.73. This separates elapsed time from cycles charged
to each thread. It cannot identify the reason for the gap. No new
trace can reconstruct the old all-cancelled frames in `kernel-dec12c/live-earlier`
or `nam-p0-dec13/auto-final48`.

The revised executor checks the hard cutoff between helper signals,
stops signalling when no new job can start, and combines the signal
counter updates after the callback's reserved job. It retains the
ordinary cancellation, ownership and deadline rules. There is no
new wait. Slot zero remains reserved. In the earlier
`nam-p0-dec13/flex-profile` frame 21,894,560, the one active helper
finished three jobs at 290.9 µs. The reserved job took 78.3 µs on
the callback. Even starting it at 290.9 µs at that cost would have
missed the deadline.

**pass** · The revised build `A5D0196DBCD6` passed the 17 executor
checks, the eligibility checks and 49 engine checks. The expired-batch
test covered event and bounded-poll workers. Each expired batch made
zero wake calls, counted one hard miss and cancelled all twelve jobs.
Both 600-second runs had identical rack readbacks and matching hashes
for each of four 28,896,000-frame dry files. The trace lost no rows.

**diagnostic_only** · Median / p99 elapsed times in µs across 58,065
regular samples per run, stride 31. These are sequential runs on a
live machine. The wall times changed throughout the callback, so this
pair cannot isolate the effect of combining the counter writes.

| Interval | `auto-first` | `auto-queue` |
| --- | ---: | ---: |
| Track preparation | 2.0 / 5.3 | 1.8 / 4.2 |
| Three helper wake checks | 4.0 / 7.4 | 3.8 / 5.9 |
| Dispatch to earliest job start | 4.5 / 7.5 | 4.2 / 6.2 |
| Callback timing start to earliest job start | 7.2 / 14.2 | 6.5 / 11.4 |
| End of wake checks to collection | 53.1 / 124.7 | 49.8 / 103.2 |
| After collection | 5.4 / 12.4 | 5.0 / 9.1 |

**fail** · `auto-queue` completed all 1,800,000 measured callbacks
within budget, with mean 65.75 µs, p99 119.79 µs and maximum 270.5 µs.
Frame zero in warmup took 385.0 µs. The host began on CPU 4 before
placement on 16. It spent 34.4 µs between engine entry and preparation,
15.2 µs preparing tracks and 10.0 µs checking wakes. First job start
was at 67.8 µs. The four jobs took 192.6–244.2 µs. Collection was at
328.8 µs and another 56.2 µs elapsed before return. That opening
had one worker miss and one host overrun. There were no cancellations
or quarantines. The first block remains part of the capacity result.

**fail** · With job and thread timing off, `auto-proof` on the same
build measured 5,400,000 blocks over 30 minutes. Mean, p99, p99.9 and
maximum were 68.77, 128.91, 162.76 and 496.1 µs. The eight engine
misses and six parallel failures overlapped on four frames, leaving
ten distinct affected blocks. The six parallel failures consisted of
four hard collection misses and two quarantines. Nine jobs were
cancelled. No jobs or batches were rejected. JUCE reported nine host
overruns with no independent per-frame attribution. Do not add the
host count to the other counters. No parallel failures were in warmup.
The driver xrun count was unavailable (−1).

**pass** · The 72,004 editor control writes ran alongside all four
dry recordings. Each 86,496,000-frame WAV matched its counterpart
in `kernel-dec12c/flex-proof` by SHA-256. The saved rack readbacks
also matched. These checks cover the dry inputs and setup.

**diagnostic_only** · At QPC 850922.0143972 s, frame 26,080,912
took 481.2 µs. Frame 26,080,944 began 573.8 µs later and took 411.9 µs.
The next two blocks were quarantined. Frame 72,117,120 began at
851881.0013519 s, 958.9869547 s after the start of that pair. Its
496.1 µs was the maximum. Earlier ETW evidence at QPC 787622.0236252 s
in `kernel-dec12c/live-long` shows an actual overlap with the first
of two pool queries. At that older frame 79,194,512 all four jobs
started within 15 µs. The new run had no kernel or job trace. Neither
the apparent recurrence nor the spacing between two short callbacks
identifies a caller. Among 65,061 regularly sampled arrivals, 43,276
were under half a period and 21,686 were over 1.5 periods. This
burst pattern also appeared in the earlier 16-sample probes.

**fail** · A follow-up with thread cycles enabled, `auto-phase`,
covered the next expected recurrence. Two of 2,280,000 measured blocks
missed both engine and collection deadlines in 760 seconds. JUCE
reported three overruns. No jobs were cancelled or quarantined and
no trace rows were dropped. Mean / p99 / maximum were 62.36 / 105.47 /
564.7 µs. Both misses fell on consecutive blocks starting at
852841.0292540 and 852841.0298241 QPC seconds. The first began
960.0279021 seconds after the previous run's maximum.

**diagnostic_only** · The callback CPU was 16 throughout both blocks.
Times are in µs from the probe timer start except for job duration.
Each row's four job starts follow slot order. Unfinished jobs have no
duration or cycle count at collection.

| Frame | Wake checks done | Job starts | Slot 0 duration | Slot 0 cycles | Unfinished CPUs | Callback |
| ---: | ---: | --- | ---: | ---: | --- | ---: |
| 29,758,768 | 7.9 | 8.2 / 9.6 / 10.6 / 13.6 | 549.8 | 265,550 | 20, 22 | 564.7 |
| 29,758,784 | 6.2 | 6.6 / 6.6 / 9.1 / 11.2 | 351.8 | 228,890 | 22 | 367.2 |

Across the 55,610 regular slot-zero samples the median was 44.6 µs
and 210,560 cycles. The two long jobs ranked at 92.09% and 84.56%
by cycles charged to their thread. CPU 18's first job took 547.3 µs
and 263,670 cycles (88.18%). On the second block the other two
finished helpers took 46.1 and 44.0 µs. The long wall times were
inside jobs that started promptly, with unexceptional cycle counts.
These values cannot distinguish kernel interruption, preemption or
changes in clock rate. This capture rules out a slow first start for
the pair. The earlier cancelled batch remains unattributed. The
normal user account lacked access to read the DPS process cycle
counter. The service remained running with automatic startup.

**pass** · All four follow-up dry recordings passed. The forced
one-helper checks (`trace-paired` and `trace-plain`) kept every
parallel failure at 16 samples and carried no stale marks into the
128-sample case. Both 128-sample cases passed. The deliberately
overloaded twelve-track `trace-limit` control retained 4,096 failure
rows and counted the remaining 7,606 as dropped. These fault tests
verify reporting. They are separate from four-track capacity.

**pass** · Final Debug regression on `A5D0196DBCD6` returned 206
objective passes, zero failures, 18 diagnostic_only and eight
not_asserted. The headroom and pedal renders matched 5,184,000 and
28,272,000 sample values against `nam-p0-dec13/eq` and
`nam-p0-dec13/eq-pedals`. See `full.log`, `headroom/review.json`,
`pedals/review.json` and `queue-rt.json` under the dispatch evidence
directory. All 178 Debug web assets matched the distribution, and
12 copied speech and voice files matched their sources.

**not_asserted** · Physical inputs and audible output, tone preference,
round-trip latency, driver-reported xruns and Release performance.
Neither exact offline samples nor intact dry recordings demonstrate
continuous monitoring under a missed deadline.

### December 13 simultaneous kernel and rack timing

The local directory is `D:/OpenStudio-QA/nam-kernel-dispatch-dec13/`.
`auto-paired` used Debug `A5D0196DBCD6` and the same four armed racks
at 48 kHz/16 samples with 4× Drive, clean bass, Reverb, Pad, recording,
four backing tracks, two changing editors and the same temporary
headroom. The callback and three fixed helpers used CPUs 16, 18, 20
and 22. No extra spin, recovery grace or buffering was enabled. Only
the Windows Performance Recorder controller ran elevated. DPS stayed
running with automatic startup.

**pass** · The 20-minute capture had zero lost ETW events, no dropped
job rows and 61,130 retained dispatch rows. In the selected windows
all 787 checked host timestamps and 3,143 job starts matched the
scheduled thread or process on their recorded CPU. The parser also
reproduced the two calls and 46 targets in the [earlier recording
with the DAW closed](#the-16-minute-stall-with-openstudio-closed).
Four dry files passed at 57,696,000 frames each. There were 38,200
editor control writes.

**fail** · Of 3,600,000 measured blocks, six missed the engine budget.
All six also missed the parallel gate. Eight hard collection misses
and one quarantine account for nine distinct parallel failures including
one cancelled job. No batches or jobs were rejected. JUCE counted
eight host overruns. Mean / p99 / p99.9 / maximum were 80.87 / 148.44 /
177.08 / 556.2 µs. This diagnostic run includes timing overhead.

**diagnostic_only** · Windows recorded a pair of all-processor memory
pool queries **during the live test**. QPC seconds below refer to
the initiator on CPU 0. Each of the other 23 logical processors ran
`nt!ExpGetPoolTagInfoTarget`. The same thread in the DPS service
process entered a wait within 1.8 µs of each initiator starting and
became ready within 2.2 µs of each return. This identifies the service
associated with this pair. It cannot assign the other failures to DPS.

| Initiator start, QPC s | CPU 0 µs | CPU 16 µs | CPU 18 µs | CPU 20 µs | CPU 22 µs | Shortest of 23 targets µs |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 861960.9820823 | 462.1 | 436.2 | 431.9 | 430.9 | 429.9 | 426.6 |
| 861960.9826659 | 444.9 | 422.6 | 420.8 | 419.1 | 416.4 | 410.2 |

Frame **14,204,656** began at QPC 861960.9820075 s. Its four jobs
started by 12.2 µs and finished by 99.6 µs. CPU 16 entered the first
pool query at 98.3 µs and returned at 534.5 µs. Collection occurred
at 535.0 µs and the callback ended at 556.2 µs. The interrupt alone
exceeded the 333.3 µs budget. The second query began after this
callback returned. No separate failed frame was matched to it. The
query pair fell about eight minutes before the estimate obtained by
extrapolating the prior 960-second interval. Capture a full window.

| Other affected frame | Observation |
| ---: | --- |
| 8,283,376 | CPU 22 had an unfinished job after 301.6 µs. No interrupt or thread switch was recorded during that job interval. |
| 33,162,784 and 33,455,824 | CPU 22 ran storage-class driver work (`CLASSPNP.SYS`) for 164.2 and 221.1 µs. The latter extended beyond collection. |
| 33,513,760 | The first wake check lasted 227.7 µs. Windows marked helper one ready at 5.5 µs, scheduled it at 233.3 µs and recorded the first job start at 234.2 µs. A 276.1 µs graphics DPC ran on CPU 1. CPU 16 had no recorded interrupt or switch. The cross-CPU overlap cannot establish causation. |
| 46,211,072 | CPU 22 recorded a 243.4 µs `nt!PpmCheckRun` power-management DPC inside the job interval. |
| 49,763,424 and 49,763,440 | CPU 22 still had an unfinished job. The next block was quarantined. |
| 49,763,456 | Helpers became ready by 6.2 µs. The first ran at 426.3 µs. The callback took three jobs and the fourth was cancelled. No audio CPU had an interrupt over 50 µs in that block. |

Two slow handoffs still met both deadlines. Frame 5,700,416 reached
its first job at 217.9 µs and finished at 274.7 µs. At 50,599,360
the third signal spanned 223.9 µs, but the first helper had started
at 11.5 µs. This is why a wake interval alone is insufficient to
diagnose an audible dropout.

During frame 49,763,456 Windows still showed the idle thread on CPUs
18, 20 and 22 until 431.7, 426.3 and 438.9 µs respectively. No other
user workload was scheduled on those logical CPUs during the wait.
The retained event streams had a 221.9 µs gap across all processors
from 199.2 to 421.1 µs. The next profile sample was in
`nt!HalpPCIReleaseConfigSpaceLock` on CPU 1 in the NVIDIA display
container. Two other samples at that instruction had preceding gaps
of only 6.0 and 4.8 µs. Sampling identifies an instruction at an
instant. It gives neither lock duration nor proof of a global stall.
See `pci.log` and `gaps.log`. No driver or service was changed.

For reproduction, `Long.ps1` and `clock.wprp` produced `long.etl`.
`focus.py` selects windows from the probe and the clock. The local
`reader/PairedRead.cs` retained context switches, ready events, samples
and interrupts within 150 ms of each selected time, plus interrupts
lasting at least 100 µs throughout the trace. `correlate.py` matches
QPC ticks and resolves kernel routines with the matching symbols.
See `parsed/read.log`, `parsed/blocks.json`, `parsed/pool.json`,
`parsed/summary.log` and `map.log`. Keep ETL and process information
local. No process ID or kernel address is a durable identifier.

### December 13 fixed helper comparison

**diagnostic_only** · In the complete recording, excluding pool targets,
CPU 22 had 88 interrupt or DPC events lasting at least 100 µs. CPU 12
had nine. The [placement comparison](nam-rack.md#four-track-live-monitoring-acceptance-target)
on Debug `0FC713DC915B` moved only the helper assigned to CPU 22 to
the first available spare on the same cache, CPU 12. This is different
from the earlier flexible comparison where several workers could move.
The driver callback stayed on 16 and the first two helpers stayed on
18 and 20. The process-only setting was
`OPENSTUDIO_ASIO_PLACEMENT=avoid-helper-22`. The normal policy is
unchanged. The comparison does not set process, driver or IRQ affinity.

**pass** · Both 35-second readback checks completed 105,000 measured
blocks with zero engine, worker and host misses. The job CSVs verified
the four distinct CPU assignments after warmup. The maximum times were
251.4 µs with normal placement and 224.2 µs with the alternate helper.
The 17 executor checks, eligibility checks and 50 engine checks passed,
including the single-helper topology, invalid selection and no-spare
cases.

**fail** · The two following 30-minute runs each measured 5,400,000
callbacks. Both used the full load and 4× Drive with no kernel or
job timing, no worker spin, no grace and zero added buffering. The
counts overlap. All parallel failures occurred after warmup.

| Run | Engine / worker / host misses | Quarantines / cancelled jobs | Distinct engine or parallel failure blocks | Mean / p99 / max µs | Control writes |
| --- | --- | --- | ---: | --- | ---: |
| `avoid-helper-22-sustained` | 17 / 15 / 18 | 5 / 5 | 25 | 82.15 / 160.16 / 623.2 | 52,900 |
| `auto-control` | 56 / 46 / 58 | 6 / 15 | 65 | 95.22 / 170.57 / 850.7 | 59,424 |

The engine and parallel markers overlapped on 12 and 43 frames
respectively. The host counter cannot be joined by frame. The second
run had more misses. Editor activity and machine load varied, and the
previous default run on the earlier build had eight engine misses.
This comparison does not support changing the default. Revisit the
alternate helper on hardware with repeated, trace-confirmed interference
on a single CPU. It cannot avoid the demonstrated all-CPU pause.

**pass** · Both sustained runs matched the earlier `kernel-dec12c/flex-proof`
rack state and all four 86,496,000-frame raw files byte for byte.
No jobs or batches were rejected. See `sustained.summary`, `control.summary`,
`fixed-rt.json` and the per-run `result.json` files in the same local
directory as the trace.

**pass** · On the new Debug build the full NAM regression reported
206 pass, zero fail, 18 diagnostic_only and eight not_asserted. All
5,184,000 headroom and 28,272,000 pedal sample values matched the
earlier native renders exactly. The 178 packaged web files and 12
speech and voice files matched their sources. The local `evidence.py`
checks the joined timings, service thread, recording hashes, helper
assignments and five new run digests against the saved files.

**not_asserted** · The ASIO driver reported −1 for its xrun count.
Synthetic sources and silent device outputs cannot qualify physical
monitoring, audible continuity or actual round-trip latency.

### December 13 hardware wait comparison

Local evidence lives under `D:/OpenStudio-QA/nam-handoff-dec13/`.
The [simultaneous capture](#december-13-simultaneous-kernel-and-rack-timing)
showed two different limits. A thread can wait hundreds of microseconds
between being marked ready and starting a rack. Separately, a kernel
routine ran on every processor for longer than one audio period. A helper
can avoid a scheduled wakeup when already waiting on the publication
itself. That does not protect the callback from a kernel interruption.
[Windows documents the priority of ordinary DPCs](https://learn.microsoft.com/en-us/windows-hardware/drivers/kernel/introduction-to-threaded-dpcs)
relative to threads.

**diagnostic_only** · This Ryzen 9 7900X advertised MONITORX in CPUID
with the hypervisor present. For 4,000 isolated publications the
median / p99 / maximum handoff took 4.6 / 9.7 / 1,678.5 µs with
events, 0.4 / 0.6 / 3,126.1 µs with the timed hardware wait and
0.1 / 0.2 / 12 µs with continuous polling. See `cpuid.log` and
`waitcheck.log`. This microbenchmark had no device or MMCSS load.

The [process-only setting](nam-rack.md#four-track-live-monitoring-acceptance-target)
arms MONITORX on the existing generation, rechecks it, and issues
a timed MWAITX only when unchanged. See the [AMD64 instruction
reference](https://www.scs.stanford.edu/~zyedidia/docs/x86/amd-manual-v3.pdf#page=301).
The worker checks the window between waits. The last timed wait can
extend past it. Once the window expires the helper announces sleep
and rechecks the generation before waiting on its event. All paths
require publication before taking a job. There is no new timer,
signal or wait on the audio thread.

**diagnostic_only** · Four one-minute runs on exploratory Debug
`F9CC747CFC2D` included job tracing. Each measured 180,000 callbacks
at 48 kHz/16 with 4× Drive, clean bass, Pad and Reverb, four backing
tracks, four recordings, two moving editors and the same headroom.
The callback ran on CPU 16 and helpers on 18, 20 and 22. Times below
are dispatch to first job from the uniform sample after warmup.
Signals include the two warmup seconds. CPU is the app process's
user plus kernel time divided by elapsed time over the middle 50 s.
It excludes browser subprocesses and is not a power measurement.

| Run | Window µs | Event signals | First job median / p99 µs | CPU equivalents | Engine / worker / host misses |
| --- | ---: | ---: | ---: | ---: | ---: |
| `m0-first` | 0 | 557,998 | 4.1 / 6.4 | 0.70 | 0 / 0 / 0 |
| `m64-short` | 64 | 187,701 | 0.6 / 6.1 | 0.94 | 0 / 0 / 0 |
| `m1200-long` | 1,200 | 1,197 | 0.6 / 0.9 | 3.25 | 32 / 112 / 53 |
| `m0-end` | 0 | 557,999 | 4.4 / 7.5 | 0.87 | 0 / 1 / 1 |

**pass** · The first two runs each met the short capacity check.
With the 64 µs window the three helper median starts moved from
5.0 / 5.9 / 7.3 µs after dispatch to 0.8 / 0.8 / 0.8 µs. The first
job began 2.9 µs after callback entry at the median, down from 6.4 µs.
The p99 for that interval increased from 11.6 to 12.1 µs.

**fail** · The long window left 162 quarantines and five cancelled
jobs. It was removed. The last event control missed on the first
device callback at 412.4 µs. Keep the warmup check. See `handoff.log`,
`handoff.summary`, `measures.log` and the individual dispatch analyses.

### December 13 sustained hardware wait and service control

**fail** · Debug `0D50C7506A13` accepts only 1–64 µs on supported
Windows x64 CPUs. These consecutive runs used the full workload above
with no job tracing or kernel recording. Each measured 5,400,000
callbacks in 30 minutes with two seconds of warmup, zero active polling
configured, zero grace and zero added samples. The CPU sample spans the
middle 1,790 s. Read the engine, hard worker and JUCE host counters
separately. Distinct blocks combine the engine and parallel markers,
including quarantines, by frame. Host overruns have no join key.

| Run | DPS | Engine / worker / host misses | Quarantines / cancellations | Distinct blocks | Mean / p99 / max µs | Signals | CPU equivalents | Control writes |
| --- | --- | --- | --- | ---: | --- | ---: | ---: | ---: |
| `m64-normal` | Running | 21 / 18 / 22 | 6 / 0 | 28 | 69.35 / 149.74 / 682.3 | 5,645,299 | 1.07 | 72,004 |
| `m0-standard` | Running | 7 / 7 / 8 | 3 / 8 | 11 | 67.74 / 118.49 / 1,361.3 | 16,217,981 | 0.68 | 61,404 |
| `m64-comparison` | Stopped for one test | 68 / 47 / 68 | 5 / 4 | 73 | 76.98 / 160.16 / 952.3 | 6,054,300 | 1.14 | 53,564 |

**diagnostic_only** · With DPS active, the 64 µs run issued 65.2%
fewer event signals than the event control. It used more process CPU
and did not establish better sustained reliability. In the service-off
test only three engine misses occurred in the first 20 minutes. There
were 65 in the final ten minutes, including 35 between 27:00 and 28:00.
Editor activity and background load varied. The comparison shows that
misses persist without DPS. It cannot identify the callers responsible
for those misses or establish that stopping DPS increased them.

**pass** · The approved one-off service test started with DPS running
and automatic startup. The elevated controller confirmed the independent
restart watchdog before stopping DPS at 22:56:07 IST. It sampled the
service throughout the probe and restored it at 23:26:19. The watchdog
and a fresh service query both verified Running / Automatic. See
`service.log`, `watch-result` and `comparison.summary`. Startup settings
were unchanged. Leave DPS enabled. No elevation was needed by the DAW.

**pass** · For all three trials the four rack states and four
86,496,000-frame dry recordings matched `kernel-dec12c/flex-proof`
byte for byte. No batches or jobs were rejected. All parallel failure
markers were retained, with 17, six and 47 overlaps with engine failures.
No failures fell in warmup. See `normal.summary`, `standard.summary`,
`comparison.summary` and each run's `analysis.json` and `cpu.json`.

### December 13 shorter helper waits

**diagnostic_only** · On the bounded build, seven one-minute runs
with job timing swept 16, 32 and 64 µs, then event sleep, then the
reverse order. Each made 2,476 editor control writes. The CPU column
uses the same process sample as the first short comparison. All other
settings including DPS were normal. See `narrow.log`, `narrow.summary`
and `narrow-measure.log`.

| Run | Signals | Dispatch to first job median / p99 µs | CPU equivalents | Engine / worker / host misses |
| --- | ---: | ---: | ---: | ---: |
| `m16-out` | 390,860 | 0.7 / 6.9 | 1.05 | 4 / 3 / 5 |
| `m32-out` | 272,797 | 0.6 / 7.2 | 0.99 | 1 / 1 / 2 |
| `m64-out` | 194,064 | 0.7 / 8.0 | 1.33 | 1 / 1 / 2 |
| `m0-turn` | 557,996 | 5.9 / 8.7 | 1.17 | 3 / 3 / 4 |
| `m64-back` | 196,134 | 0.6 / 7.2 | 1.10 | 0 / 1 / 1 |
| `m32-back` | 254,635 | 0.6 / 6.8 | 1.03 | 0 / 0 / 0 |
| `m16-back` | 287,763 | 0.8 / 6.6 | 0.85 | 0 / 0 / 1 |

**pass** · Only `m32-back` passed all three short timing checks.
**fail** · The other six failed. This includes a host-only overrun
in `m16-back` and the first callback of `m64-back`, followed by a
quarantine. The single event control had higher mean processing
time than either adjacent run. The runs cannot rank rare-event rates.

Three failures separate scheduling from the work after dispatch.

* `m64-out`, frame **2,008,000**. All three wake checks skipped the
  Windows signal. All four jobs started 5.2–5.5 µs after callback
  entry. They spanned 489.5–509.0 µs and the callback took 522.4 µs.
  The four thread counters recorded 355,320–432,400 cycles. The wake
  path was already short. This capture had no ETW to identify a caller.
* `m32-out`, frame **383,344**. Two helpers needed no signal. All
  four jobs started by 9.7 µs. The job on CPU 16 took 355.6 µs and
  recorded 1,673,670 cycles. Its three peers finished within 82 µs
  of entry. Check the CPU 16 lane and its processing stages if this
  pattern recurs. The counter alone cannot identify an expensive pedal.
* `m16-out`, frame **1,428,896**. The work was collected within
  101.2 µs. A further 424.1 µs elapsed before callback return. A
  shorter worker delay would not remove this interval.

**fail** · The 32 µs setting then ran without tracing from December
13 into December 14 with DPS active. In `m32-half` there were 15
engine, 11 worker and 16 JUCE host misses over 5,400,000 measured
callbacks. Four quarantines and 11 overlaps gave 19 distinct engine
or parallel failures. No jobs were cancelled or rejected. The mean /
p99 / maximum were 79.70 / 152.34 / 2,601.1 µs. It used 8,445,939
event signals and 1.08 CPU equivalents with 71,776 editor writes.
All four dry recordings matched the same baseline. See `half.summary`.
Reducing the window did not establish a sustained CPU advantage.
Leave hardware waiting off by default.

**pass** · The bounded build passed 18 executor checks, 50 engine
checks and the eligibility checks. This includes transitions back to
sleep, exactly-once execution, ownership of late work, configuration
limits and cancellation. All 11 instrumented runs retained complete
dispatch and job traces. See `bounded-rt.json` and `traces.log`.

**pass** · The December 14 offline checks on the same executable
reported 206 pass, zero fail, 18 diagnostic_only and eight
not_asserted. The headroom and pedal renders matched 5,184,000 and
28,272,000 sample values respectively against `nam-p0-dec13/eq` and
`nam-p0-dec13/eq-pedals`. The packaged 178 web files and 12 speech
and voice files matched their sources. The local `evidence.py` checks
the 15 report hashes, service test timestamps, saved recording
digests, four sustained results and the zero-signal failure. All 16
dispatch analysis, run index and low-latency review unit tests passed.

**not_asserted** · The ASIO driver still returned −1 for xruns. A
dry tap precedes the monitored rack. Silent synthetic runs and exact
offline samples cannot certify what a player hears or establish
physical round-trip latency.

### December 14 combined DSP and kernel trace

Local recordings, ETL and analysis are in
`D:/OpenStudio-QA/nam-stages-dec14/`. The `m0-paired` recording
used diagnostic Debug `4A08E738ABC3`, the Audient ASIO callback at
48 kHz/16 and the same four-rack 4× Drive load as the hardware wait
comparison. This includes clean bass, Pad, Reverb, two changing
editors, four backing tracks and four dry recordings. The normal
event strategy ran on CPUs 16 / 18 / 20 / 22 with no active polling,
hardware wait, grace or extra buffering. Only the Windows Performance
Recorder controller ran elevated. Windows services remained active
during this capture.

**pass** · A 35-second check completed 105,000 measured callbacks,
maximum 225.7 µs, with zero engine, worker and host misses. Each lane
supplied 38 stage intervals on the initial block. In the subsequent
30-minute recording, ETW lost zero events. The probe kept 60,754
dispatch rows, all failure markers and nine detailed batches including
the initial block. Of 32 job slots in the eight failed batches, three
were cancelled. The records for the other 29 include seven that
were still running at collection. The scheduled thread matched both
endpoints of all 29 stage sequences. All 672 host and 2,673 job start
checks in the selected windows matched the recorded thread or process.
Each of the four dry files matched its earlier 86,496,000-frame baseline.

**fail** · The 5,400,000 measured callbacks had seven engine misses,
seven worker misses, four quarantines, three cancelled jobs and
eight JUCE host overruns. Six engine and parallel markers overlapped,
giving 12 distinct marked frames. The first device callback also
took 394.0 µs during warmup. Host overruns lack a frame identifier.
Mean / p99 / p99.9 / maximum were 74.50 / 127.60 / 154.95 / 516.2 µs.
There were 62,340 control writes. Treat this run as instrumented.

**diagnostic_only** · Two pairs of system pool queries began 959.920 s
apart. Each pair involved a waiting thread in the Diagnostic Policy
Service (DPS) process. The same thread became ready at the end of
each call in its pair. All four calls involved the other 23 logical
CPUs. Three overlapped failed callbacks. In the 516.2 µs block the
four lanes were in four different stages when interrupted. Attributing
the elapsed times to those DSP algorithms would be misleading.

| Frame | Callback µs | Joined timing evidence |
| ---: | ---: | --- |
| 3,860,608 | 359.9 | Three lanes spent 290.9–291.1 µs in the Reverb interval and the other spent 287.3 µs in Cabinet. The last lane finished at 366.9 µs. |
| 4,587,792 | 409.2 | The interval covering track reduction and serial tracks after collection spanned 353.2 µs. |
| 17,580,192 | 477.0 | The wake checks took 450.8 µs, including a 435.8 µs pool callback on CPU 16. One helper's 433.8 µs track entry contained 431.4 µs of the same query on CPU 20. Three jobs were cancelled. |
| 45,856,608 | 369.7 | Wake check two took 291.5 µs. CPU 20 executed three lanes. The host started at 299.2 µs. A 294.1 µs graphics DPC ran on CPU 1. No host interrupt or switch explained the delay. |
| 54,809,504 | 333.8 | A late CPU 22 lane finished at 880.3 µs. Cabinet spanned 801.0 µs. Its entire job recorded 4,046,230 cycles. Three subsequent callbacks were quarantined. |
| 63,661,152 | 516.2 | Pool callbacks occupied 437.0 / 435.1 / 433.3 / 430.6 µs during Drive gates, pre-EQ, distortion and preparation for inference respectively. |
| 63,661,168 | 451.5 | A second query occupied 372.1 / 370.2 / 368.4 / 366.3 µs across post-EQ, delay, presentation and delay respectively. |
| 83,376,912 | 331.2 | CPU 18 spanned 246.9 µs in Cabinet. Its job finished at 348.0 µs with 1,566,980 cycles. The following callback was quarantined. |

**diagnostic_only** · The same thread in the NVIDIA Display Container
service was already scheduled on a different logical CPU at the start
of four of the eight failed published batches. These were frames
3,860,608, 4,587,792, 54,809,504 and 83,376,912. The corresponding
CPUs were 23, 3, 1 and 19. The full service thread history, independent
of failure-focused windows, gave 3,464 scheduled intervals totalling
6.549 s for that thread. It was active at 449 of 125,004 distinct
uniformly sampled callback starts (0.36%). These samples combine
the two uniform strides after warmup, with matching frames counted
once. The slow intervals include Cabinet, Reverb and the host reduction phase.
This association does not measure a driver stall or prove causation.
Sampling gaps also cannot establish what an unsampled processor did.

The probe uses the same clock domain as ETW. The local `focus.py`
selects windows for `PairedRead.exe` from the previous capture.
`correlate.py` matches context switches and interrupts. `joined.py`
intersects the retained stage intervals with those events and keeps
the host return phases separate. See `parsed/read.log`,
`parsed/summary.log`, `parsed/joined.json` and `parsed/pool.json`.
`ServiceSlices.cs` checks service scheduling across the full recording.
See `display-controls.py` and `display-controls.log`. Keep these files
local. Process and thread numbers are specific to the capture.

### December 14 comparison without instrumentation

**fail** · With the ordinary Debug executable `19F47AD65DE2`,
`m0-standard` measured another 5,400,000 callbacks at 48 kHz/16 with
4× Drive and 72,072 editor changes. Both services were running.
Mean / p99 / p99.9 / maximum were 63.74 / 89.84 / 114.58 / 359.5 µs.
Three engine misses overlapped three of the four worker failures.
JUCE reported three overruns. One job was cancelled. There were no
quarantines, rejected jobs or batches. The engine failures occurred
at 116.995, 116.998 and 1,634.853 s. The worker-only failure was at
1,728.730 s. No kernel trace was active. The overlap with the
service thread in the other run cannot identify these four events.

**pass** · The four dry recordings matched `kernel-dec12c/flex-proof`
byte for byte. The [run index](nam-monitoring-runs.csv) includes the
diagnostic build separately. Both builds passed 18 executor checks,
the eligibility checks and 50 engine checks. The dispatch, index
and low-latency analysis suites passed 18 tests, including rejection
of mismatched tail clocks and invalid stage joins.

### December 14 default placement at 44.1 kHz

**fail** · Earlier 30-minute tests at this rate used flexible helpers.
The ordinary Debug build now also has two 30-minute runs with the
default fixed placement, full editor and recording load, four racks,
16 samples and 4× Drive. Each measured 4,961,250 callbacks against
362.8 µs. Neither used ETW. Both services remained active.

| Run | Job and cycle trace | Engine / worker / host misses | Distinct marked frames including warmup | Mean / p99 / maximum µs |
| --- | --- | --- | ---: | --- |
| `m0-rate44` | Off | 1 / 1 / 1 | 1 | 65.79 / 94.95 / 489.2 |
| `m0-cycles44` | On | 2 / 2 / 3 | 3 | 67.97 / 96.37 / 563.6 |

**diagnostic_only** · At 1,762.317 s in the first test, frame
77,806,368 cancelled all four jobs. The start was 5.3543 ms before
the time projected from six 960-second intervals after the first
pool query of the 48 kHz recording. Timing does not identify the
caller. The repeat did not reproduce an all-cancelled frame.

* The first device callback in the repeat took 426.3 µs. The host
  began on CPU 22, also the intended third helper's CPU. The fourth
  job started on CPU 20 at 244.4 µs after another job there. This
  worker miss during warmup counts against capacity.
* At 1,430.086 s frame 63,154,976 started all four jobs by 11.5 µs.
  The jobs spanned 532.9–545.7 µs while recording 269,310–287,170
  cycles each. Frame 63,154,992 collected the work by 68.2 µs,
  then took another 458.7 µs to return. No jobs were cancelled.

**pass** · Both 44.1 kHz tests matched the earlier `flex-clean44`
rack states and all four 79,468,208-frame dry recordings. The
ordinary build passed 206 native checks with zero failures, 18
diagnostic_only and eight not_asserted. The ordinary and diagnostic
builds each matched all 5,184,000 headroom and 28,272,000 pedal sample
values against the earlier renders. The 178 packaged web files and
12 speech and voice files matched their sources. See `evidence.py`,
`proof.log`, `rate44.summary` and `cycles44.summary` in the same
private evidence directory.

**not_asserted** · The ASIO driver returned −1 for xruns. No physical
monitoring or player tone judgment was made. The dry files measure
the input tap. The offline comparisons establish sample parity only
for the rendered fixtures.

### Stage measurements

**diagnostic_only** · Each 20-second stage trace measured 60,000 callbacks
with Pad and backing tracks, without open editors. Each lane contributed
3,530 uniformly sampled finished jobs. Times below are median / p99 µs.
Intervals measure elapsed time, including preemption and instrumentation.
They overlap across lanes.

| Trace and lane | Model | Cabinet | Drive final interval only | Post effects | Complete job |
| --- | ---: | ---: | ---: | ---: | ---: |
| timed-clean · guitar | 6.5 / 14.5 | 3.2 / 25.2 | 1.0 / 1.9 | 17.4 / 33.3 | 48.1 / 93.2 |
| timed-clean · bass | 11.4 / 26.0 | 4.6 / 26.7 | 1.0 / 1.8 | 21.1 / 38.9 | 48.3 / 96.6 |
| timed-driven · bass | 6.0 / 15.4 | 0.0 / 0.1 | 0.9 / 1.8 | 16.8 / 34.9 | 29.5 / 63.7 |

**December 15 correction** · The historical `drive_ticks` column covers
only the interval ending at `nam.drive`. Earlier `drive.*` intervals
include distortion, gates and upsampling. For example, at frame 653,344
of `timed-clean`, slot 0 reports 1.0 µs here while its distortion stage
alone spans 24.5 µs. Complete job times include all of this work.
See the [reconstruction and limits](nam-bottlenecks-2026-12-15.md#what-the-dsp-measurements-mean).

The clean trace missed once at frame 323,568. All four jobs ran on
callback CPU 16, starting 4.1, 72.0, 145.6 and 215.8 µs after dispatch.
The last job spent 60.3 µs in post effects. Total callback time reached
333.7 µs. Other workers took none of those four jobs. This explains why
individual fast jobs can still miss a deadline. The trace does not tell
why the helpers arrived late. The driven and headroom traces finished
their short windows without misses. Preserve the job stealing fallback.
Blocking the callback until a particular helper becomes available could
make this failure worse.

### Isolating headroom

The offline test compares guitar and bass with Reverb disabled, Reverb
alone and Reverb with Pad. Each pair verifies identical input hashes,
model execution, readback and a single changed state field, Output.
It checks the gain change before protection to within 0.002 dB. The
4-second windows use a separate signal from the live probe and include
0.5 seconds of startup in peak counts.

| Source | Original protected frames | −3 dB | −7 dB |
| --- | ---: | ---: | ---: |
| Guitar, Reverb off | 221 | 54 | 0 |
| Guitar, Reverb on | 235 | 54 | 0 |
| Guitar, Reverb and Pad | 813 | 54 | 0 |
| Bass, each of the three settings | 0 | 0 | 0 |

**diagnostic_only** · The raw guitar peak moved from 2.045 to 1.448
and then 0.913. Pad increased the time spent above the knee in this
example. The peak also occurred with Reverb off. The underlying model,
cabinet, distortion, input level and protective curve were preserved.
These are fixture-specific level changes. No preset or default was edited.

## P1 · Signal integrity and pedal listening

**pass** · Removed redundant ceiling conversions from the integer history
checks for fractional reverb and Pad delays. A line with H valid frames
can satisfy a fractional delay d plus two guard frames exactly when
H − 2 ≥ d, or when the capacity-limited line is full. Shimmer retains
the rounded five-millisecond availability fade during startup. Once the
gain is certainly unity it returns the same interpolated sample directly.
No filters, models, feedback values, taper shapes or wet/dry laws changed.
The change removes work from the inner loops. These runs do not isolate
a percentage CPU gain.

The Debug executable `78cdda2ce427699fe91380b89edcf58342241eda4ed4fb06d7f130bd21f95da0`
matched the pre-change outputs in 43 stereo renders. All 28,272,000
pedal samples and 5,184,000 full-rack samples, including warmup, matched
the SHA-256 of each native float channel. Callback heap probes recorded
no allocation or free, model snapshot miss or emergency mute in these
fixtures. The native regression returned 206 pass, 18 diagnostic_only,
eight not_asserted and zero fail. The executor and engine returned 15 and
47 passing checks, respectively. Eligibility passed with 96 parity blocks
and 450 eight-frame automation cases.

Reproduce with `python tools/nam_rack_signal_review.py --app <Debug-exe>
--guitar <preset> --bass <preset> --output <new-folder> --mode pedals`.
For the six headroom pairs use `--mode headroom --reduction-db 7`.
Add `--compare-to <previous-folder>` to require identical configurations,
state, model and input digests and full audio. Use the same paths and
presets for both builds. The local manifests include source paths.

The listening index is `pedals-final/listening/index.html`. The 31
stereo PCM24 copies share an RMS target within each source group and a
0.8 linear peak ceiling. Originals remain under `pedals-final/pedals/native`.
The guitar and bass groups use four decreasing picks, a low open note,
a chord, then silence. The stereo group starts with a left-only 40 ms
packet. The isolated tests bypass amp and cab output and use a 128-sample
block. The full-rack comparisons use 16 samples.

**diagnostic_only** · A mono 16 kHz listening check covered the four
guitar attack examples, bass down octave and fast compressor, Pad and
digital echo. The generated plucks emphasize attack and sustain. They
do not reproduce fingers, pickup noise or instrument feedback. Use the
48 kHz stereo originals for spatial judgments. Additional observations:

* Gate at 50% changed both Precision Drive and Distortion on both
  sources. The guitar Distortion 4× and 8× outputs aligned at lag zero,
  with a five-second RMS difference of −63.75 dBFS. Bass measured
  −59.39 dBFS. The residual includes filter changes and cannot by itself
  measure aliasing. Vintage, Sustain and Gated Fuzz have separate files.
* The 30.87 Hz bass note produced a 15.43 Hz component at −42.3 dBFS
  in down-only mode and a 61.74 Hz component at −36.3 dBFS in up-only
  mode. On guitar, fast and slow compressor attack measured −37.70 and
  −28.08 dBFS over the first 20 ms before level matching.
* Digital and Tape first return peaks were at 319.40 and 321.06 ms
  for a 300 ms setting and a packet peaking near 20 ms. Both fed the
  right channel. Pad retained more energy at 1.5 seconds. Both tails
  reached the measurement floor by the final second.

**not_asserted** · Listener preference, absence of audible crackle,
physical instruments, driver-reported xruns and live latency. The ASIO
driver returns −1. Keep the 96 kHz/16-sample and release work separate.

## P2 · Workspace and integration

The source inventory scanned 285 production TSX files. It found 66
files using the shared Modal, ten declaring explicit dialog roles,
three declaring menu roles, seven calling or defining the context menu,
eleven using portals and two hosting the built-in plugin panel. These
overlapping counts describe source locations. The full lists are in
`inventory.json`.

The packaged Chromium sweep exercised 48 states at 1440×900, 1024×640
and 800×540. In 144 screenshots it found 111 dialog roots, zero outside
the viewport and no uncaught page errors. The bounding-box scan did
not identify horizontal overflow over four pixels on the checked
descendants. Eleven states at each size showed docked or conditional
surfaces without a detected dialog. This sweep used synthetic state.
The standalone browser logs startup reporting timeouts when the JUCE
bridge is absent. The packaged Windows native review is separate.
See `output/playwright/audit/report.json` in the QA directory.

The track, timeline, mixer, piano-roll and project-tab context menus
now take focus, support arrow navigation and show the active item and
parent. Right or activation enters a submenu, Left returns to its parent,
and Home/End skip disabled rows. The existing Close Dialog binding
remains authoritative. Track colors include a visible swatch alongside
the name. No track edit action changed. In the first keyboard check,
Home reached transport seek while the menu itself was focused. The
global shortcut classifier now recognizes a menu as a non-text control
with local keyboard ownership. On the final package, End and Home
reached Move to Folder and Delete Track. Track Color opened on Cyan,
End moved to Grey, Left restored Track Color, and Space selected a
color and dismissed the menu without starting transport.

**pass** · All 4,275 Vitest checks across 341 files passed. The wider
Windows Chromium run used the development server and 46 spec files.
Of 294 cases, 288 passed, three timed out on initial page navigation
and three were skipped. The AI header, audio discovery and automation
drag cases all passed on a single-worker retry. Retain both results in
`e2e.log` and `e2e-retry.log`. The cold AI case took 29.8 seconds on
retry, near the 30-second cutoff. The suite includes the built-in effects, NAM
editor surfaces, compact and large-type layouts, routing, automation,
editing, recording, export, recovery, MIDI and AI workflows.

**pass** · One skipped case was then run with a fresh, four-second
48 kHz mono tempo preview from the packaged JUCE bridge. The source
was the synthetic speech-load WAV. Chromium decoded it with zero sample
error and the click stayed in its expected time windows. The two
remaining opt-in checks need a specific source project. No personal
recordings were loaded. Both listening pages opened offline with all
55 media elements reporting valid durations. Starting a second player
paused the first.

The last native rebuild added only an argument guard for the two-editor
probe. A one-track request exited with code 2 and created no output.
The four-track, driven-bass 48 kHz/16 retry passed for 30 seconds,
including the four raw recordings. Debug executable SHA-256
`a6c49857a8935f8c5b0548a707944827209b454f868de4583b8bc774fd2993b9`.
The 30-minute runs, pedal identity comparison, full NAM suite and
speech journey preceded that argument-only guard. The web assets and
workers were checked again after rebuilding.

**not_asserted** · Conditional subdialogs requiring specific user
projects, physical OS scaling, every third-party editor, every combination
of actions, and an exhaustive line review of the entire unrelated
working tree. Vite still warns about large chunks, dynamic imports
and Tailwind source maps. The CMake Debug build, website TypeScript
checks and exact verification of 178 packaged web assets and 12 speech
and voice files passed. See [current speech verification](speech-workspace-validation.md#december-12-final-context-menu-build)
for the Windows native tests, Linux and macOS browser runs, setup and
the 12 new spoken-spelling pairs.
