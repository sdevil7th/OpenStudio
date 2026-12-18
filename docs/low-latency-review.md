# Low-latency audio and multicore review

For later hardware results, see the [NAM optimization history](nam-optimization-history.md).
It connects these first-use and worker traces to the loaded Audient tests.

## Ordinary-buffer recording acceptance plan

Use a private copy of the 31-track shared project on the Audient ASIO device at
48 kHz and 256 samples. Hash the original project and saved device configuration
before and after. Keep physical outputs silent during unattended playback.

| Run | Conditions | Acceptance |
| --- | --- | --- |
| Sustained recording | 125-second punch, real driver callbacks, timeline wheel scrolling and zooming | Compare every recorded frame to the deterministic input sequence, including the first and last. Confirm take placement and continued UI response. |
| Concurrent recording and storage | Repeat the same punch while overwriting a bounded scratch file on the recording volume | Same PCM comparison. Report actual I/O throughput, recorder warnings and preparation/finalization time. |
| Cycle takes | At least three complete passes through a short loop | Compare each punched window independently. Check for a missing, repeated or truncated take at every rollover. |

The test signal enters at the input-copy stage, before recording and after the
driver supplies its callback. This measures capture through file finalization.
Analogue input fidelity and physical cable loopback require separate evidence.
Extreme-buffer deadline qualification remains deferred.

**November 18 Release result.** The initial test retained one take after three
loop wraps. The timeline had issued a delayed display-clock seek, and its Loop
toggle had never reached the native recorder. Audio-only cycle capture now
processes either side of a wrap at its exact device sample and writes one
continuous source with individually addressable takes. The read/write start
offset survives project recall. Export range conversion also accounts for
subtraction rounding at nonzero endpoints.

The final copied 31-track, 33-clip project passed both 125-second tests. Each
stereo take contained 6,000,000 verified frames. The second test wrote and
flushed 1,324 MiB through a reusable 16 MiB file on the recording volume.
Both reported zero recorder lock misses, overflows and device xruns. The
Record requests took 300 and 859 ms and Stop took 126 and 144 ms. Under this
load a 24-second recording viewport sample had a 16.8 ms p95 frame interval.
Wheel input reached the canvas and changed horizontal position, vertical
position and zoom.

Two cycle tests included a partial start or final pass, a non-block-aligned
wrap and a fractional Punch In/Out. All ten retained windows matched the
timeline reference. The independent 15-bit device-frame sequence confirmed
the expected seam delta modulo 32,768 at each wrap. Reopened active takes
exported 28,640 and 31,839 frames with exact stereo PCM. The protected project
and saved device settings retained their original SHA-256 values. Local
evidence is in `output/review/capture-device-qualified` and the replay entry
is `tools/run-recording-continuity-review.ps1`. Physical microphone signal
quality, mixed MIDI/audio rollover and other drivers have separate scope.

The harness now keeps Work Recovery journals alongside its scratch device settings and media. On this checkout, discovery returned in 1.58 seconds across 617 sessions and 3,118 journals. It checks live ownership once per session and reads on the recovery worker. The generated test reminders were acknowledged by exact journal identity and WAV path. All eight QA files retained the same SHA-256 values.

Development review updated 14 November 2026, after app commit
e989f7af0371e445be88fe5af112bf433fc7d640. This describes working-tree code,
not a released artifact or hardware/listening acceptance.

## Host bypass history and recording journals — November 14, 2026

The next bounded implementation removes sample-wise history writes while an FX
slot is fully wet: channel-wise ring spans retain the exact samples, cursor and
wrap behavior needed by later bypass, latency changes and fault recovery. The
existing audible transition path remains unchanged. An immutable native-NAM-only
graph also avoids repeating NAM type discovery in the per-slot processing path.
A new oracle compares every ring sample, the cursor and untouched auxiliary
storage for 96 cases, including zero-length blocks and multiple wraps. Existing
serial/worker sample, routing, state and ownership checks remain required.

Three before and three intermediate after matrices both retain deadline failures.
The before 12-track serial first calls range from 177.5–197.4 us (balanced) and
200.6–241.6 us (unbalanced); the intermediate after values are 175.2–232.9 us and
207.0–281.3 us. These observations **do not establish a speed improvement** or
close the 166.7-us gate. No affinity, spin, extra buffering, silent fallback or
relaxed deadline was introduced.

The final Release matrix also fails. Its first set overlaps a running game and
records 3/4/2 warmup and 5/4/0 measured callback misses. After the user closed the
game, the repeat records balanced first calls of 217.8/214.8/187.7 us and
unbalanced calls of 213.5/259.1/253.6 us. Warmup misses are 2/4/5, measured callback
misses 3/0/1 and executor misses 4/1/1; run 2 has 129 quarantined callbacks. Those
callbacks do not count as complete audio delivery. Cancellation and rejection
are zero. Although the pre-run CPU sample was quiet, six CPU-heavy Python workers
and browser tests appear in the post-run sample. These are retained failure
observations, **not a controlled performance comparison**. On November 14 the
user explicitly requested that deadline qualification remain pending; no further
timing repeats were attempted. See `final-matrix/`, `quiet-final-matrix/`, their
analyses and `load-*.json` under the evidence root below.

Recording journal publication now has an owned background worker separate from
the PCM disk consumer. Updates coalesce by take; initial journals still commit
before input is admitted, and shutdown joins final publication before declaring
a clean session. The first accepted input origin requests a checkpoint using
only an atomic counter. A deliberately stalled journal fixture must allow PCM
writing and close to finish, then publish the latest final frame count/origin.
Failed publication is no longer counted as completion: a subsequent checkpoint
or final shutdown retries it. If final publication fails, the session gets no
clean marker, preserving discovery from the last durable checkpoint.
This removes journal waiting from the PCM path, not physical WAV-write/flush
stalls or synchronous recording preparation/finalization on the control thread.

The combined recovery/crash runner also exposed a test isolation error: pending
faults from preceding recovery checks invalidated its assumed overflow count.
The self-test now preserves those incidents and checks its added incident against
the prior count. An early self-test failure now propagates its exit code instead
of appearing as a successful process that never reached the requested crash.

Evidence: `output/review/remaining-work-20261114/`. Final build, continuity and
fault-test results are recorded in [Testing](testing.md). Hardware recording,
visible scrolling, subjective sound and the complete roadmap remain unqualified.

The qualification harness now accepts an explicit source-window start and
rejects a wholly silent window. Inspection found that the first 150 seconds of
the chosen shared-project guitar file are silent: the earlier 130-second run
therefore proves silent capture/preview growth only. The 180-second run includes
non-silent PCM. Subsequent continuity qualification must use an audible window,
retain its source offset and compare every recorded sample within PCM16 precision.

## Quiet-system qualification repeat — November 14, 2026

This is the preceding unchanged-binary evidence. The user paused the competing tests. Three-second
process CPU samples before and after capture show no sustained CPU-heavy
Python/Node test activity; normal desktop processes remain. No build or other
OpenStudio harness ran concurrently with the timing captures. This is an
observed quieter interval, not a claim that Windows had no background work.

The executable and relevant source hashes are unchanged from the preceding
review: Release SHA-256
`520F5ED5758F2505B5B6CAB8B8D39BAE215A73AA7E554D2799EEE192F8B1C782`.
Callback diagnostics and optional probes are disabled in the ordinary matrix.
No implementation change or new speed improvement is claimed in this repeat.

| Run | 96k/16/12 serial balanced first call | Unbalanced first call | Warmup misses | Measured callback / executor misses | Quarantine |
| --- | ---: | ---: | ---: | ---: | ---: |
| 1 | 193.3 us | 190.2 us | 2 | 1 / 0 | 0 |
| 2 | 175.9 us | 189.7 us | 2 | 0 / 0 | 0 |
| 3 | 176.8 us | 223.8 us | 2 | 1 / 0 | 0 |

All three complete-work gates still **fail**. Both 12-track serial first calls
miss the 166.7-us budget in every run. Run 1 also has a post-warmup 48k/16,
four-track unbalanced serial callback at 357.8 us (333.3-us budget); run 3 has
a post-warmup 96k/16, 12-track unbalanced serial callback at 176.7 us.
Of 49,152 measured full callbacks, two miss. Ordinary executor misses,
quarantine, cancellation and rejection are zero. This does not close worker
scheduling: the separate opt-in traces below still reproduce failures.

Three focused job captures produce 2/2/1 executor misses. Four captures contain
a late helper lane taking 256.7–337.2 us with 30,080–64,860 raw thread cycles.
One 12-track unbalanced capture reaches the cutoff before any job starts and
cancels all 12 unclaimed jobs; its full callback takes 171.5 us. No valid job
duration exists for that case, so it must not be classified as an executed
worker or callback-lane stall. It adds pre-dispatch/collection overhead to the
next profiling scope. The other late-worker callbacks return in 155.0–155.8 us
while the helper still owns work. Zero quarantine in these stop-on-miss traces
does not prove subsequent callbacks would avoid quarantine.

The same quiet interval retains the cache-pressure result: without a sweep,
the second callback takes 72.5–73.6 us; after reading 64 MiB it takes
200.0–231.7 us. All six second callbacks report zero process page faults.
This supports cache-sensitive work as a contributor; it does not identify a
specific cache level or quantify the EQ-bank change's benefit. Job/pressure
traces and timing remain **diagnostic_only**; physical hardware, shared-project
recording/scrolling and listening acceptance remain **not_asserted**.

The requested quiet-system repeat is complete. The remaining engineering work
is cold host/Rack state access, pre-dispatch cost and scheduling mitigation on
both helper and callback threads. The earlier background tests were not the
sole cause. The low-latency target and roadmap remain open. Previous exact-output
and build checks still apply to the unchanged binaries; the CMake Debug app and
packaged frontend remain current, with no pre-running server required.

Evidence: `output/review/quiet-qualification-20261114/`, including
`load-before.json`, `load-after.json`, `source-check.json`, `ordinary-matrix/`,
`worker-traces/`, `cache-sweep-{0,64}/` and `qualification.json`.

## Cache-pressure and worker-stall follow-up — November 14, 2026

This preceding working-tree investigation retains its build identities and
measurements. See the quiet-system repeat above for the latest qualification.

### Zero-fault cost reproduced after first use

The headless cold probe now optionally reads a prepared 1/16/64 MiB region
between the first and second callback. Allocation and the read sweep occur
outside callback timing, and the audio graph is neither reset nor pre-run again.
The checksum verifies one byte per 64-byte interval was read. This creates
cache pressure; it does not assert eviction from a particular hardware cache.
Ordinary matrices strip this option from the child environment and require zero
sweep metadata. Raw callback thread-cycle and processor samples are available
in opt-in headless captures without enabling production DSP-stage probes.

Three repetitions per size on the diagnostic build give:

| Prepared read between callbacks | Second callback | Raw thread cycles | Process page faults |
| --- | ---: | ---: | ---: |
| None | 71.9–75.1 us | 340,750–355,790 | 0 |
| 1 MiB | 76.3–77.7 us | 361,430–368,480 | 0 |
| 16 MiB | 121.7–146.8 us | 575,280–683,380 | 0 |
| 64 MiB | 168.6–181.4 us | 796,650–850,230 | 0 |

Each capture begins and ends on the same reported logical processor. Sampling
the endpoints does not rule out intervening migration. The 64 MiB intervention
crosses the 166.7-us deadline with already-used DSP state and no page faults.
This supports cache/data-access cost as a contributor, without attributing every
ordinary first-call miss to a specific cache level or excluding scheduling.
These results are **diagnostic_only**. Per
[Microsoft's thread-cycle documentation](https://learn.microsoft.com/en-us/windows/win32/api/realtimeapiset/nf-realtimeapiset-querythreadcycletime),
raw cycles are not converted to elapsed time.

Reproduce a selected case after a Release build:

```powershell
./tools/run-low-latency-review.ps1 -Configuration Release -Runs 3 -TraceDeadlineJobs -TraceColdStart -ColdSerialLayout unbalanced -SampleColdPageFaults -TraceSecondColdBlock -ColdCacheSweepMiB 64
```

Use `0`, `1` or `16` for the other comparisons. A nonzero sweep requires the
selected second-block probe; the wrapper rejects absent/mismatched mode or
checksum evidence. No hardware device or user project opens.

### Avoiding idle EQ-bank state reads

Pre-EQ and Graphic EQ previously visited all 17 band objects on every fully
bypassed callback, even after each band's own reset guard knew it was clear.
Two callback-owned bank summaries now skip those visits until an EQ target
changes or the bank enters processing. Preparation and reset establish clean
banks; pending transitions and off-state edits still take the complete settle
path. Edge filters retain their existing warm-history behavior, including when
the module's audible blend is zero. No sample, buffering, oversampling or preset
schema change is introduced.

The existing 615,168-frame exact comparison now forces the former per-band
traversal on the reference and covers EQ enable, mid-transition bypass,
off-state edits, edge-filter use/retirement, re-engagement and reset at
44.1/96/48 kHz with 2/4/8x Drive processing, both profiles and mono/stereo.
Release and Debug pass all exact-output, finite-output and cache-invalidation checks.

### Worker misses are retained separately

Three pre-change job captures reproduce five measured worker misses. A short
lane takes 179.4–376.8 us, compared with roughly 4–5 us for neighboring short
lanes. The stalled lanes record 31,020–44,650 raw thread cycles; ordinary short
lanes are around 19,270–23,500. One pause occurs before the job's first processing
marker; others interrupt processing. All three helpers report successful Pro
Audio registration and high-priority setup. This is consistent with scheduling
or interrupt stalls rather than proportionally larger DSP execution, but these
captures do not identify the interrupting component. The earlier administrator
trace's graphics-driver finding retains its separate evidence and scope.

No affinity change, extra busy-wait, longer deadline, skipped processing or
automatic serial fallback was introduced to hide this failure. A small synthetic
graph's spare serial capacity does not establish that loaded models can safely
fall back to one thread. Worker ownership/quarantine and full deadline accounting
remain intact. Hardware scheduling mitigation and loaded-model qualification
remain pending.

Evidence: `output/review/cold-cache-workers-20261114/`, including
`before-matrix/`, `worker-before/`, `worker-summary.json`, `cache-sweep-{0,1,16,64}/`
and `cache-sweep-summary.json`. The initial post-change `eq-bank-matrix/` overlaps
observed external CPU-heavy Python and Node tests and is retained as contended
evidence. It must not be used to claim a clean before/after speed comparison.

### Final ordinary matrix under observed background load

Release SHA-256:
`520F5ED5758F2505B5B6CAB8B8D39BAE215A73AA7E554D2799EEE192F8B1C782`.
No build or other OpenStudio harness ran during `final-matrix/`. The external
load had fallen, but a Python pytest process still consumed approximately one
CPU core immediately before capture. A quiet interval was requested but not
confirmed. These runs retain failure evidence; controlled before/after timing
qualification is **pending**, and no speed improvement is claimed.

| Run | 96k/16/12 serial balanced first call | Unbalanced first call | Warmup misses | Measured callback / executor misses | Quarantine |
| --- | ---: | ---: | ---: | ---: | ---: |
| 1 | 178.1 us | 225.1 us | 2 | 0 / 0 | 0 |
| 2 | 163.7 us | 208.2 us | 1 | 0 / 1 | 6 |
| 3 | 173.8 us | 202.2 us | 3 | 0 / 0 | 0 |

All complete-work gates **fail**. Run 3 includes an additional unbalanced serial
warmup miss at 216.2 us, beyond its first callback. Run 2's executor miss is in
the 12-track unbalanced case with three helpers. All 49,152 measured full
callbacks return within their wall-clock budget, but quarantine means those
durations cannot all establish completed-work headroom. Cancellation and rejected
jobs remain zero. The more heavily contended `eq-bank-matrix/` has 24/9/5 warmup,
64/36/13 measured callback and 29/16/2 executor misses, with 124/39/26 quarantined
callbacks. Those failures remain retained, not discarded as passing results.

The final job trace in `worker-after/` also prevents a misleading diagnosis:
all helper lanes finish by 25.0 us, while the reserved **callback-thread** lane
takes 160.1 us and 90,240 raw cycles. The full callback returns at 165.0 us;
the executor's earlier collection cutoff is still missed. Thus an executor
miss is not automatically a helper-thread miss, nor automatically a full
callback overrun. Both helper stalls in earlier traces and callback-thread
stalls need qualification; simply disabling helpers does not resolve both.

Final pressure probes retain zero page faults: 79.0–91.9 us without a sweep,
209.9–270.5 us after 64 MiB. They run under the observed background activity and
cannot quantify the bank optimization's speed. The deterministic correction is
avoiding known-unneeded idle state visits with exact output preserved.

Both builds pass 15 executor and 41 host checks plus eligibility assertions;
Release also passes five focused NAM contracts, including 48 Drive cache cases.
Nine Python analyzer tests pass. The wrapper parses under Windows PowerShell
5.1, validates sweep checksums, and removes a deliberately inherited sweep
request when the wrapper did not request it. Frontend dependency notices, TypeScript
and Vite pass; CMake Release/Debug emit zero compiler warnings and both packaged
frontends match all 172 distribution files. Callback diagnostics remain off.
New hardware, user-project recording/scrolling and listening acceptance are
**not_asserted**. Original project and device-setting hashes remain unchanged.

Next: repeat controlled timings after the external tests stop, profile the
remaining cache-sensitive host/Rack state accesses, and qualify OS/driver
scheduling mitigation separately. The 96k/16 target and full roadmap are open.

## Code residency and bypass target preparation — November 14, 2026

This earlier working-tree investigation retains its own executable identities
and measurements. See the cache-pressure follow-up above for current work.

### Address evidence, distinct from elapsed cost

The opt-in `-TraceWorkingSet` mode records Windows working-set additions around
one fresh-process 12-track serial callback. Allocation, watch initialization,
buffer draining, queries and address/module serialization run outside the timed
callback. The wrapper rejects unavailable/incomplete captures and removes the
option from ordinary qualification runs. This requires no administrator trace.
It uses [Windows working-set watching](https://learn.microsoft.com/en-us/windows/win32/api/psapi/nf-psapi-getwschangesex),
which does not distinguish hard faults or measure their elapsed cost.

Three first-callback captures on the pre-cache diagnostic executable
`1FE6BC9886B5DF8282773DF1B2E98276EDD7EE196CF0F0E9119F70C05BB434BE`
each record 75 additions, all on the callback thread, with no lost records.
All belong to OpenStudio's image: 74 executable/read-only code pages and one
read-only data page. No private scratch/heap additions appear in these captures.
The process-wide counter reports 74 faults; its observation window differs
from the working-set query window, so these counts are not interchangeable.
Both windows can include observer activity immediately around the callback;
thread attribution alone does not place every addition inside its timed span.
The three separately captured second callbacks record zero additions/faults.
First-call times span 268.2–387.8 us across these six processes, versus
72.1–74.0 us for the three second calls. These are **diagnostic_only**.

The preserved matching PDB resolves 74 of 75 instruction addresses to host,
track, NAM Rack, JUCE buffer/oversampling, metronome, meter and timecode functions;
one address remains unresolved. This demonstrates distributed first-use code
residency, not that every miss is caused by paging. In particular, it does not
explain the later zero-fault 12-track misses in the ordinary matrix. Nor does a
symbol named `AudioBuffer::allocateChannels` prove heap allocation: the traced
small external buffer view uses inline channel-pointer storage.

Reproduce with a current Release build, keeping separate new output folders:

```powershell
./tools/run-low-latency-review.ps1 -Configuration Release -Runs 3 -TraceDeadlineJobs -TraceColdStart -ColdSerialLayout unbalanced -SampleColdPageFaults -TraceWorkingSet
./tools/run-low-latency-review.ps1 -Configuration Release -Runs 3 -TraceDeadlineJobs -TraceColdStart -ColdSerialLayout unbalanced -SampleColdPageFaults -TraceWorkingSet -TraceSecondColdBlock
```

Address reports are tied to their executable/PDB pair; offsets must not be
symbolized against a later build. They are neither production probes nor a
substitute for an ordinary, uninstrumented deadline matrix.

### Targeted preparation change

Distortion's bypass synchronization repeated its voice/filter/gain calculations
on the first callback even when preparation had already seen the same controls.
A fixed-size cache now prepares those pure numeric targets in `prepareToPlay`
and `reset`. Its key includes effective sample rate, mode, drive, tone, weight
and instrument profile. An edit after preparation recomputes the targets at
the original callback boundary. Mix remains live and outside the cache.

The actual smoother publication, embedded Saturator reset and normalizer
transition stay at their former inaudible processing boundary. There is no
silent audio pre-roll, discarded first block, larger device buffer, code-page
pinning or change to oversampling. In particular, moving the entire state reset
to preparation would change immediate-enable behavior and was not done.

Evidence is retained under `output/review/cold-residency-20261114/`, including
`before-matrix/`, `working-set-first/`, `working-set-second/`, the matching
`working-set-binary/` executable/PDB, `symbols.tsv` and `working-set-summary.json`.
The earlier unsuccessful DbgHelp attempts remain separate; the symbol table was
produced with the installed DIA reader without registry changes.

### Ordinary Release results and remaining work

Final ordinary Release SHA-256:
`45DE61A41179C2D279987BBEA1679BE8837EED6C66E6301A6FBE8736731D685A`.
Callback diagnostics and all optional probes are disabled. No build or other
harness ran during the three 64-case captures in `after-cache-matrix/`.

| Run | 96k/16/12 serial balanced first call | Unbalanced first call | Warmup misses | Measured callback / executor misses | Quarantine |
| --- | ---: | ---: | ---: | ---: | ---: |
| 1 | 207.4 us | 236.1 us | 2 | 0 / 0 | 0 |
| 2 | 194.2 us | 212.2 us | 2 | 0 / 0 | 0 |
| 3 | 174.5 us | 212.9 us | 2 | 0 / 1 | 0 |

All three complete-work deadline gates still **fail**. Each has two first-call
misses against the 166.7-us budget. The third also has an executor deadline miss
in the four-track unbalanced case with three helpers at 96k/16, despite its
full callback returning within budget. All 49,152 post-warmup full callbacks
meet their wall-clock deadline; cancellation, rejected jobs and quarantine are
zero. That does not erase the executor miss or qualify complete-work headroom.

The same-session pre-change matrix retained two cold misses per run, two
post-warmup callback misses overall, one executor miss and 107 quarantined
callbacks. Its 12-track balanced first calls span 167.3–216.8 us and unbalanced
calls 210.6–236.2 us. The noisy overlapping before/after ranges do **not** establish
a timing improvement. The deterministic improvement is removal of redundant
first-bypass target design, not closure of the deadline failure.

Release and Debug each pass 15 executor and 41 host checks plus eligibility assertions.
The extended 615,168-frame sample comparison remains bit-exact against forced
redesign through 2/4/8x oversampling, both profiles, mono/stereo, 44.1/96/48 kHz,
reset and bypass/re-engagement. It verifies preparation/reset primes the cache,
the first unchanged callback does not redesign, and separate mode/drive/tone/
weight/profile edits do redesign. The fixture waits beyond Distortion's 60-ms
release before asserting bypass-only redesign; the initial shorter fixture
incorrectly expected that at 96 kHz while the stage was still fading. Its
failed assertion is retained in `realtime-cache-release.json`; audio parity
already passed there. Five focused NAM contracts in each build, including 48 Drive cache
cases, pass. These tests do not establish subjective audio quality.

The final working-set smoke captures zero additions/faults on its second
callback (74.7 us), retaining the first callback's 278.5-us miss. This validates
the diagnostic mode, not deadline acceptance. The final cold subset also records
zero process faults in both later 12-track serial cases: balanced 164.2 us and
unbalanced 208.6 us. That single diagnostic balanced pass does not supersede
the ordinary matrix's repeated failures. Remaining work is to separate
instruction/data cache refill and scheduling costs in the zero-fault serial
case, then test a bounded preparation or hot-path change against exact sample
parity and ordinary complete-work deadlines. Pinning the executable or silently
pre-running DSP is not justified by these observations. Earlier graphics-worker
stalls, loaded NAM/IR capacity and shared-project recording/storage qualification
remain open; new hardware, project UI and listening acceptance are **not_asserted**.

## Serial scratch residency and idle filters — November 14, 2026

This earlier working-tree follow-up retains its own build identities and failed
measurements; see the code-residency section above for the latest investigation.

### Proven first-write work and correction

NAM Rack reserves at least 8,192 frames per scratch channel, including when the
device supplies 16-frame blocks. Eighteen scratch buffers were allocated without
initializing their complete channel spans. First writes to later channels could
therefore fault in pages during the audio callback. Preparation now explicitly
clears all 25 scratch buffers, including those already cleared before this
change. `setNotClear()` ensures repreparation actually writes the pages even if
JUCE considers an unused buffer logically clear. Capacity, oversampling, device
buffer size and the audible processing sequence are unchanged. This moves
memory-touch cost and residency earlier; it does not pin memory or guarantee
residency under OS memory pressure.

An optional Windows process-wide page-fault sample surrounds the timed callback;
the OS queries run outside its timer and are absent from ordinary matrices.
Before the correction, three captures of the 12-track serial cases reported
57–61 faults for balanced chains and 73–83 for unbalanced chains. Afterwards all
six corresponding captures reported **zero**. These counts combine soft/hard
faults and may include other threads; they do not prove disk reads or identify
individual fault addresses. Fresh-process single-case captures report 77 faults
on the intermediate scratch-only build and 73 on the final build, in every
balanced/unbalanced repetition. That residual first-ever process cost is distinct
from the zero-fault 12-track cases later in a matrix. These counts do not isolate
which code/data pages fault or prove why the counts differ between binaries.

The 615,168-frame exact-output fixture now poisons the eighteen formerly
uninitialized buffers before repreparation and checks every reserved channel
span is zero afterwards. It also poisons the reference buffers after preparation
and compares actual samples through first use, edits, bypass/re-engagement and
reset. This tests that consumed scratch samples are overwritten. It does not
qualify loaded NAM models or cabinet IRs, which this fixture does not load.

### Bypassed filter work and deeper tracing

Settled, bypassed EQ bands now clear their four filter histories only after
processing samples. Prepare and immediate target installation already clear
both banks; processing marks them dirty again. Pending targets and transitions
retain the full-settle path. Those flags also prove requested and active targets
agree when idle, avoiding redundant reads of both coefficient arrays per band.
The 147,968-frame old-behavior comparison also
exercises repeated idle resets, in addition to bank swaps, mid-transition bypass,
re-engagement and repeated sample-rate preparation.

Opt-in cold tracing can select exactly one balanced/unbalanced 12-track serial
case as the first audio callback of a fresh process. A second-block mode records
the next callback's stages while retaining the first callback's duration and all
misses. Additional input markers separate resource snapshots, transport,
routing, sanitization, metering, gain and mono processing. Stage probes compile
out of ordinary builds; traces cannot qualify deadline capacity.

Three fresh unbalanced stage captures after scratch preparation, before the
idle-filter correction, took 301.0–380.7 us on the first callback. Separate
two-block captures took 299.0–306.1 us first and 79.6–80.4 us second. The trace
did not truncate. The first-use excess is distributed across host entry,
octave/fuzz, Drive setup/upsampling, inactive Distortion and other Rack stages;
no single input initialization step dominates. These instrumented durations
are **diagnostic_only**, not a new deadline baseline or an instruction-cache
diagnosis. Off-state Distortion synchronization still cannot simply move to
prepare: an immediate enable must retain the existing state/transition behavior.

Evidence is in `output/review/cold-serial-20261114/`: `before-matrix/`,
`before-faults/`, `after-faults/`, `fresh-balanced/`, `fresh-unbalanced/`,
`stages-first/`, `stages-second/` and `diagnostic-comparison.json` retain their
original reports and executable identities. `after-matrix/` is the intermediate
scratch-only ordinary build: 2/2/2 first-callback misses, all at 96 kHz/16 frames
with 12 serial tracks; zero measured/executor misses or quarantine. It remains a
**failed** deadline gate and must not be labeled the final build.

### Final ordinary Release gate

The final ordinary Release SHA-256 is
`59B9D3C98AE31F084013808526B535D9407106CB8B488EEE305FB9B7FD14F973`.
Callback diagnostics and optional probes are disabled. No builds or other
harnesses ran during these three 64-case captures. All playback/finite-output
contracts pass, but all three complete-work deadline gates **fail**:

| Run | 96k/16/12 serial balanced first call | Unbalanced first call | Warmup misses | Measured callback / executor misses | Quarantine |
| --- | ---: | ---: | ---: | ---: | ---: |
| 1 | 168.5 us | 221.8 us | 2 | 0 / 0 | 0 |
| 2 | 180.1 us | 227.4 us | 2 | 0 / 0 | 0 |
| 3 | 177.2 us | 231.2 us | 2 | 0 / 0 | 0 |

All six misses are first calls in 12-track serial cases, above the 166.7-us
budget. All 49,152 post-warmup callbacks meet their full callback deadlines;
no jobs/batches are cancelled or rejected. Every helper case passes these
bounded final runs. The preceding idle-filter build (`final-matrix/`) nevertheless
retains a 48k/16/12-track unbalanced helper miss and 16 quarantined callbacks in
run 1. Its other two runs have no worker failure. This intermittent failure is
not erased by the final three runs or attributed to graphics without a new
correlated trace. Earlier administrator-captured graphics stalls remain open.

The same-day baseline has 3/2/4 warmup misses, including occasional 48k/16 and
96k/32 serial misses. Run-to-run variability and the intermediate worker failure
preclude a general speedup or hardware-capacity claim. The deterministic fixes
remove scratch first writes and redundant idle filter work; they do **not** close
the remaining first-callback deadline gap. Timings remain **diagnostic_only**.

Final reports are `final-invariant-matrix/run-{1,2,3}.json`, `analysis.json` and
`qualification.json`; the similarly named `final-matrix/` belongs to the prior
iteration. `realtime-invariant-release.json` passes 15 executor and 41 host
checks plus eligibility assertions, including both exact-output fixtures and
scratch initialization. `nam-contracts-invariant-release/` retains five focused
contracts, including 48 cache-control rows. See [Testing](testing.md) for the
Debug/build handoff. No hardware, loaded-model/IR, shared-project scrolling or
listening acceptance was repeated; these remain **not_asserted** for this build.

Final fresh-process reports are `final-fresh-balanced/` and
`final-fresh-unbalanced/`, with the optional fault probe enabled and DSP-stage
probes compiled out. First calls span 240.5–248.6 us and 262.0–318.7 us
respectively; these diagnostic subsets also exceed 166.7 us. They cannot replace
the ordinary matrix or establish hardware capacity.

Next P0 work: attribute the residual **zero-page-fault** serial first-call cost
separately from the 73 first-ever-process faults, using first/second-block traces
and code/data working-set evidence. Preserve first samples and transitions when
moving any proven setup work. Do not hide warmup, add deadline grace, skip audio
work or assume pre-touch guarantees residency. Graphics scheduling, recording
storage stalls, sustained recording/loopback and loaded-model qualification
remain separate open gates. The original project/device settings remain intact.

## First-use preparation follow-up — November 14, 2026

This follow-up describes additional working-tree changes. The November 13
measurements below remain historical evidence, not results from this build.

### Changes and first-sample contracts

Precision Drive's prepared smoother targets now have a matching coefficient
cache before publication. Reset also primes that cache. An unchanged first block
therefore does not redesign those coefficients. Changes between preparation and
the first callback still update the affected targets; Drive-only changes no
longer redesign the unrelated tone network and sample-rate constants. Smoothers,
historical voice support, oversampling and signal processing remain in place.

The inactive Distortion branch no longer clears already-reset filter/ADAA
histories on every callback. Its existing dirty-state flag still retires those
histories after processing. Off-state topology synchronization remains on its
original path: moving that synchronization unconditionally into preparation
could change an immediate re-enable, and was not justified by the measurements.

The added exact-output regression covers **615,168 frames** across mono/stereo,
Guitar/Bass, 2/4/8x oversampling, 1/8/16/64-sample blocks and 44.1/96/48 kHz
repreparation. It checks first samples, an immediate Drive edit, Distortion
engagement, completed bypass, off-state topology edits, re-engagement and reset.
The reference forces full coefficient redesign and the former redundant bypass
history clears. Separate assertions require a primed cache and no redesign on
unchanged first blocks after preparation/reset. There is no silent pre-roll or
sample discard. The existing 48-row Drive cache fixture additionally covers
each isolated control dependency and the historical voice.

### Diagnostic findings

Serial cold capture now records the full callback's stages and, in diagnostic
builds, Windows thread ID and raw thread cycles. Fixed caller-owned trace
capacity is 512 points, enough for the complete 12-track serial case; overflow
is still explicit and tested. Drive markers separate host setup, upsampling,
gates, coefficients, processing and inactive Distortion. These DSP probes
compile away in ordinary builds.

The earlier coarse Drive duration combines multiple costs. In three detailed
pre-change traces, the 12-track serial balanced case spends 3.9–5.2 us in the
coefficient interval and 10.4–11.5 us in inactive Distortion in total. After the
changes those intervals span 2.3–2.6 us and 8.8–10.4 us. Whole-callback values
still overlap: 250.2–260.2 us before, 247.1–286.1 us after. These instrumented
observations are **diagnostic_only**, not proof of a general speed improvement
or deadline acceptance. First-use work remains distributed across host dispatch,
input/transition/meter work, octave/fuzz, Drive and the remaining Rack stages.
The raw cycle counts do not identify a cache/page fault or OS interruption.

All current evidence is under `output/review/cold-first-use-20261114/`:
`before-matrix/` preserves three ordinary baseline runs; `before-drive-stages/`
and `after-drive-stages/` preserve the complete diagnostic traces and binary
identities; `stage-comparison.json` sums the per-interval durations (not absolute
timestamps). `realtime-instrumented.json` and `nam-contracts/` retain the focused
contract runs. Ordinary-build qualification is recorded separately below.

### Ordinary Release results and remaining work

The final ordinary executable has callback diagnostics disabled. All three
64-case runs pass the playback/finite-output contracts. Builds and other harnesses
were stopped during these captures. The deadline gate still **fails**:

| Run | Warmup full-callback misses | Measured full-callback misses | Executor misses | Quarantined callbacks | Gate |
| --- | ---: | ---: | ---: | ---: | --- |
| 1 | 2 | 0 | 0 | 0 | fail |
| 2 | 3 | 0 | 0 | 0 | fail |
| 3 | 2 | 0 | 0 | 0 | fail |

All seven misses occur on first callbacks in 12-track **serial** cases. At
96 kHz/16 samples, balanced first calls take 235.4/202.9/215.2 us and unbalanced
first calls take 290.5/264.6/297.2 us, above the 166.7-us budget. The extra miss is
the second run's balanced 96 kHz/32-sample first call at 358.5 us. All 49,152
post-warmup callbacks meet their full deadlines. There are no cancelled/rejected
jobs or batches. The original 12-track unbalanced 96 kHz/16-sample three-helper
case takes 132.8/122.8/125.2 us on its first callback; its measured p99 values
are 43.0/36.1/49.1 us. Every helper-enabled case passes this bounded run's
complete-work gate. This does not disprove the earlier captured interrupt stalls.

The same-day pre-change runs retain 4/3/4 warmup misses and also have no measured
callback, executor or quarantine failures. Run-to-run variation and overlapping
first-call durations prevent a general speedup claim. The deterministic gain is
removing redundant preparation/reset work while retaining exact samples.
Timings remain **diagnostic_only**; physical hardware and listening are
**not_asserted**. No buffer, oversampling or acceptance threshold was changed.

Next P0 work is to attribute the residual distributed serial first-call cost,
including cold code/data residency and input/transition/meter work, before
attempting another state-preserving preparation change. A cache/page-fault cause
is not established by the current stage/cycle data. Separately qualify the
graphics-interrupt stalls from the administrator trace and the recording-storage
stalls from the shared project. Do not erase failed cold blocks, increase deadline
grace, skip DSP or infer hardware capacity from these unpaced fixtures. Loaded
models/IRs, sustained recording, loopback and user audition remain open.

Final ordinary reports are `after-matrix/run-{1,2,3}.json` and `analysis.json`;
`qualification.json` identifies Release SHA-256
`8AFACC26B393382A111D4201463F28304D98F7D9B3E044F1EE041E05E1BAFD93`.
`realtime-{release,debug}.json` each pass all 15 executor and 40 host checks plus
eligibility assertions; `nam-contracts-release/` passes five focused contracts,
including 48 Drive cache-parity rows. No native project/recording/scrolling test
was repeated in this follow-up. The November 13 evidence and its limitations
below still apply; the original project and saved device settings are unchanged.

## Cold-start and shared-project investigation — November 13, 2026

**Status: two redundant callback paths and a qualification-reporting gap are
corrected; the 96 kHz/16-frame deadline failure remains open.** No extra device
buffer, deadline grace, oversampling reduction, or skipped DSP was introduced.

The immutable track graph already classifies chains containing only native NAM
Racks. Processing now uses that classification to avoid repeatedly probing those
slots for CLAP parameter queues and built-in instruments. Mixed chains retain
the general path. The parity fixture uses a bypassed, zero-latency EQ on its
serial reference to force general discovery, and compares it with the native-only
worker path, including the first block. This removes redundant work; the traces
do **not** establish that these checks caused the remaining stalls.

The administrator scheduling capture completed successfully. Sampled stacks
identified repeated coefficient installation in bypassed NAM Pre EQ/Graphic EQ
bands: `IIR::Coefficients::operator=` through `StableStereoBiquad::setImmediate`.
Unchanged, settled bands now clear their filter history without reinstalling
the same four coefficient arrays each block. Pending changes and unfinished
transitions retain the original full-settle path. An exact comparison against
the old coefficient-install behavior covers 147,968 frames across mono/stereo,
1/8/16/64-sample blocks, repeated sample-rate preparation, bypass edits,
interrupted transitions, bypass after a bank swap, re-engagement and reset.
Release and Debug pass the expanded fixture. No DSP version was changed.

The deadline report now records first-callback duration, maximum warmup duration,
and full-callback misses in the first 32 blocks. The analyzer includes those misses
in its gate; older reports missing this evidence cannot assert a cold-start pass.
`-TraceColdStart` now captures exactly the first callback, even when it succeeds.
Optional fixed-capacity job/track/NAM stage traces are read only after workers
drain. DSP-stage probes compile out of ordinary builds; job-level tracing remains
opt-in. Instrumented reports cannot qualify uninstrumented capacity.
Job reports also retain absolute QPC anchors for subsequent OS-trace correlation.
Cold capture now includes serial cases as well as three-helper cases; serial
rows carry callback QPC anchors without pretending that worker jobs ran.

### Latest ordinary Release results

All three 64-case runs pass playback/finite-output contracts, with no measured
full-callback misses in their combined 49,152 post-warmup callbacks. **All three
complete-work gates still fail**, because cold callbacks count too:

| Run | Warmup full-callback misses | Measured full-callback misses | Executor misses | Quarantined callbacks | Gate |
| --- | ---: | ---: | ---: | ---: | --- |
| 1 | 4 | 0 | 0 | 0 | fail |
| 2 | 5 | 0 | 0 | 0 | fail |
| 3 | 6 | 0 | 1 | 71 | fail |

Most remaining first-call misses are 12-track serial cases. The original
96 kHz/16-frame/12-track unbalanced/three-helper case has first-callback times
144.0/135.1/169.3 us and measured p99 values 39.6/51.0/44.2 us; its third run
fails. The pre-fix measured medians for that case were 31.2/38.3/32.1 us, versus
26.5/26.4/27.2 us after the filter change. These unpaced local timings are
**diagnostic_only**, not hardware capacity or an isolated causal benchmark.

A final job-instrumented run still finds a cold 12-track balanced miss at
171.0 us. Extended tracing reaches all 8,224 callbacks in three cases, but the
original unbalanced case has an executor miss at callback 1,161. Its callback
returns in 155.1 us, below the full 166.7-us period, yet exceeds the executor's
earlier completion cutoff. The delayed job spans 156.0 us with 29,140 raw thread
cycles, compared with nearby short jobs at 4.4–6.2 us and 21,620–30,550 cycles.
That is consistent with time away from execution, but is not OS-level causal
attribution. Returning before the device deadline does not prove
all work was delivered. These runs have DSP-stage instrumentation compiled out,
but job timing remains enabled and cannot qualify ordinary performance.

### Findings

- Three instrumented first-callback runs still fail the first four-track balanced
  case twice (351.5/173.9/133.4 us), and the original 12-track unbalanced case
  twice (175.6/187.9/155.7 us). The full budget is 166.7 us; the executor must finish
  earlier to reserve output/reduction time. These are diagnostic values, not
  an improvement claim. First-use cost spans host dispatch and multiple Rack
  stages; it has not been reduced to a single coefficient-design fault.
- The extended instrumented run still reproduces late workers at different
  locations: 196.6 us with 46,060 raw thread cycles around Pre EQ, 288.1 us with
  42,770 cycles after Rack processing, and 165.0 us with 42,770 cycles around Drive.
  A preceding trace also records 305.1 us / 39,480 cycles after Rack processing.
  Stage timing and raw cycles alone cannot distinguish preemption, interrupts,
  page faults or a synchronization delay. These values precede the filter fix.
- The supplied project was verified before testing: 31 tracks, 33 audio clips,
  nine MIDI clips, and all 33 source paths present. Tests used copied projects
  and a separate added QA recording track. The original file remains unchanged.
  Audient ASIO actually accepted 96 kHz/16 samples; the saved 48 kHz/8-sample
  configuration was restored after each app session.
- In the initial ordinary Release run, eight scroll/zoom phases each used 32 wheel
  events (both directions): vertical, Shift-horizontal, Ctrl-time zoom, and Alt-track
  zoom during playback and recording. Observed rAF intervals stayed near 16.7 ms
  during those gestures, with no observed long tasks or browser errors. The p95
  listener-to-second-rAF delay ranged from 16.9 to 23.6 ms. This measures browser
  callbacks, not compositor presentation or physical mouse latency.
- **Native audio deadline acceptance fails.** The ordinary run accumulated 168
  host overruns during approximately 88 seconds of playback, then 67 additional
  overruns across the recording interval. The recorded WAV has 1,768,272 mono
  frames at 96 kHz (18.4195 seconds), exactly matching its saved clip duration.
  Complete file bytes do not rule out driver dropouts or clock drift.
- A separate instrumented run without a Codex build/harness in the background
  repeated all eight gestures, with 16 events per phase. Host overruns increased
  by 54 during playback and 59 across recording. Recorder lock misses, writer
  overflows, read-ahead/outer-lock concealment and device-error deltas were zero.
  Its additional take is 8.6921667 seconds. The callback trace drained without
  dropped records. Some late callbacks have high cycle counts across playback
  and track processing; another lasts 401.2 us with 274,950 raw cycles concentrated
  around playback. Neither pattern alone identifies the underlying cause.

This shared project dispatched no eligible NAM worker batches, so its physical
recording check does not qualify the separate monitored four-NAM/model/IR target.
Listening, loopback continuity, sustained recording and eight-sample capacity
remain **not_asserted**. Original mute/routing choices were retained.

### Additional recording failure found in the final project check

`output/review/deadline-project-final/` repeats all eight gesture phases on the
ordinary Release build after the filter optimization, without a compiler/test
running. Full native snapshots were read only at transport boundaries. The
gesture windows have rAF p95 near 16.8 ms, no observed long tasks or page errors,
and listener-to-second-rAF p95 at most 23.2 ms. Idle time and QA snapshot
serialization are excluded; these are browser measurements, not presentation
or subjective smoothness acceptance. Host overruns increase by four during
playback and seven during recording.

**Recording continuity fails.** The 12.9445-second recording interval produces
832,512 frames (8.672 seconds) and its journal records 410,160 dropped frames.
The writer FIFO overflow counter increases by 25,635; recorder lock misses,
stream/outer-lock concealment and device-error deltas remain zero. File payload
and saved clip duration match each other, but that does not make the take complete.
The original shared project remains untouched; this is a separate QA track/copy.

The review found a correctness bug independent of the remaining stall: FIFO
overflow incremented `droppedSamples` without generating the storage-failure
notification. Capture could resume later and splice audio across the gap. The
recorder now quarantines that take's input after its first rejected block,
drains every already accepted frame, reports one storage-failure notification,
and preserves the loss in recovery metadata. Other takes continue. Clean exit
also retains older journals with a nonzero dropped count and `writeFault=0`.
An input-overflow-only failure retains its successfully finalized WAV length;
actual storage/header faults still use recovery's conservative scan.

Two deterministic Release regression cases stop the disk consumer, overflow its
queue, verify exact retained PCM plus another healthy take, check notification
before/after Stop without duplicates, and verify recovery after clean exit.
All 493 Release and 494 Debug runtime assertions pass. Background-only write/flush/journal
duration maxima now accompany recording diagnostics to separate storage costs
from an unscheduled consumer. **This correction prevents silent splicing; it
does not yet establish why the physical disk consumer stalled or uninterrupted
recording under pressure.** No additional monitoring/device buffer was added.

The following physical retest (`deadline-recording-guard-native/`) reports
maximum write/flush/journal durations of 2,066.891 / 1,008.116 / 5,231.015 ms.
Its warning is visible, but 136,208 input frames are lost. Recording preparation
takes about 19 seconds, so only 2.748333 seconds of the attempted interaction
sequence actually occur after native recording begins. This is failed capture
evidence, not a 24-second recording pass. Stop then exposes another correctness
bug: the browser abandons the native transaction after 15 seconds while native
file finalization continues, preventing insertion of the available partial take.

Transport mutations now await native completion instead of a browser deadline
that cannot cancel them. The audio/MIDI completed-take calls also retain their
replies: despite their `get` names, they consume native queues. Existing native
tokens still reject superseded requests; ordinary reads retain their timeout.
Focused tests exercise delayed and out-of-order success/cancellation, retained
take payloads, and listener cleanup. This does not move durable file operations
off the native message thread; preparation/finalization responsiveness remains
follow-up work.

The subsequent ordinary Release check (`deadline-transport-completion-native/`)
waits for native recording before all four gesture modes and saves a complete
1,147,440-frame mono take at 96 kHz (11.9525 seconds), with no dropped frames or
writer overflow. Stop returns one take, and the saved project includes it.
Background maximum write/flush/journal times are 0.120 / 10.315 / 20.954 ms in
this run. No page errors occur. A second playback gesture sequence explicitly
waits for native playback; the initial burst starts before that confirmation.
Recording and confirmed-playback gesture windows have rAF p95 16.8–16.9 ms,
no observed long tasks, and second-rAF p95 at most 23.1 ms. The corresponding
host-overrun deltas are six and sixteen; the initial playback interval has 67.
These are bounded diagnostic observations, not audio continuity or subjective
smoothness acceptance. The post-fix physical run does not reproduce a Stop
longer than 15 seconds; that delay is covered deterministically. Earlier lost
input and slow-storage evidence remain failures.

Evidence: `output/review/deadline-first-callback-trace/`,
`deadline-stages-extended/`, `deadline-classified-{cold,steady}/`,
`deadline-project-native/`, and `deadline-project-diagnostic-quiet/`.
`deadline-project-diagnostic/` is exploratory evidence captured while a compiler
was active and without thread-cycle capture; it is not a quiet-host comparison.
Final ordinary matrix evidence is in `deadline-filter-settle-final/`, with
`deadline-filter-settle-{cold,steady}/` retaining the final diagnostic misses.
Contract evidence is `deadline-filter-settle-realtime-{release,debug}.json`.
The expanded Release parity fixture is in `deadline-project-final-release-contracts.json`;
the later serial/parallel cold-capture check is in `deadline-final-cold-serial-parallel/`.
Recording-loss protection is covered by `deadline-recording-guard-{release,debug}-runtime/`.

### Scheduling trace and remaining work

The user ran `tools/capture-low-latency-scheduling.ps1` successfully. Evidence is
in `output/review/deadline-scheduling-20261113-222620/`: a 25.6-second Windows
General/Audio capture with zero reported lost events, matching saved executable
and PDB, and resolved local stacks. Its diagnostic binary preceded the filter
fix. A compiler was active during capture, so it is not a quiet-host capacity
test. The sampled coefficient-install stacks support the targeted change above.
The initial report lacked absolute job QPC anchors; these are now emitted.
Thread IDs can be reused after process exit, so analysis must key
thread ownership by process lifetime rather than a final thread-ID-only map.

The capture script now refuses an active compiler/app at startup, preserves the
executable/PDB before recording and rejects mixed executable identities across
its cold/steady phases. The user successfully ran the enhanced script again:
`deadline-scheduling-20261113-233939/`, 25.2 seconds, zero lost events, no recorded
compiler processes, matching saved executable/PDB and phase identities.
`analysis/job-scheduling-correlation.json` preserves the QPC-to-ETW calculation
and process-scoped scheduler intervals; `correlate.py` reproduces it.

Two measured worker misses align with graphics interrupt work on logical CPU 1:

| Case | Late job | Job wall time | Overlapping graphics ISR + DPC time |
| --- | --- | ---: | ---: |
| Four tracks, unbalanced | review-1 | 267.5 us | 257.2 us |
| Twelve tracks, unbalanced | review-7 | 347.9 us | 340.2 us |

The ISR routine maps to `dxgkrnl.sys`; the following DPC routines map to
`nvlddmkm.sys`. For each job there is one worker scheduled continuously across
its full QPC interval (TID 7384 / 25496 respectively, PID 19472). OS TID is not
in the job report, so this job/thread association is an inference from the
unique matching scheduling interval. The interrupt intervals account for most
of both wall-time delays while the worker remains scheduled; these are not
ordinary ready-queue waits or evidence that Drive DSP itself consumed 348 us.
They also exceed the entire 166.7-us device period. This identifies these two
captured stalls, not every earlier failure or a universal NVIDIA-driver defect.
No driver, processor-affinity, system or audio-buffer settings were changed.

Cold serial callbacks still miss at 201.4 / 287.8 / 312.3 us. Their main thread
remains scheduled without matching interrupts during those intervals; they are
a separate first-use cost, not explained by the two graphics interruptions.
The capture has no sampled instruction inside those sub-millisecond callbacks,
so it does not isolate the remaining cold preparation work.

Next: isolate first-use coefficient/state/page costs and move only proven,
state-preserving preparation off the callback. Separately qualify a machine-
specific graphics-interrupt mitigation and scheduling policy; do not hard-code
avoidance of CPU 1 or claim that more worker spinning prevents interrupts.
Preserve cold-call failures and complete-work accounting. Then qualify loaded NAM/IR
chains and four monitored recording tracks, loopback continuity and listening
on the ordinary binary. Do not close this P0 on a warm percentile, complete WAV
payload, or responsive UI alone.

## 96 kHz / 16-frame follow-up — November 13, 2026

**Status: targeted fixes implemented; deadline acceptance remains open.**
This follows the items 1–8 review. The original unbalanced 12-track/three-helper
case passes all three new uninstrumented matrix runs, but longer instrumented
traces still reproduce startup and steady-state misses in that case. Do not
interpret the short-run passes as resolution of the low-latency failure.

### Findings and changes

- A four-Rack chain placed last could begin only after helpers had consumed
  shorter jobs. One baseline trace starts that chain at 105.2 us and finishes
  at 182.2 us, beyond the 166.7 us full-callback budget. The host now uses a
  control-published chain-length hint to reserve the largest eligible chain for
  the callback thread before publishing other work. This is a count of native
  Rack instances, not a measured cost model. Eligibility and original-order
  mixing are retained, as are the original deadlines, zero grace, oversampling
  and event-sleep policy. No audio buffer is added.
- Instrument detection called `getName()` on each effect during processing,
  creating temporary JUCE strings on callback/worker threads. Native type checks
  replace these calls. A name-getter spy covers both serial and parallel NAM
  entry points; the Windows Debug fixture also checks heap activity in those
  calls. This removes an allocation site, not proof of the remaining stall's
  cause or a guarantee about arbitrary hosted plugins.
- Optional headless tracing records job start/end, thread role, Windows thread
  cycles, Drive-stage duration, and unfinished jobs/readers at a miss. It is
  off during normal audio. The analyzer rejects instrumented traces as deadline
  qualification and also rejects empty/failed-contract reports and rejected
  batches. Warmup misses and quarantine are retained.

### Final uninstrumented Release matrix

Each run still contains all 64 original cases, 32 warmups and 256 measured
callbacks per case. The three runs total 49,152 measured callbacks. Playback
and finite-output contracts pass in all cases; cancelled/rejected jobs are zero.

| Run | Full callback misses | Executor misses | Quarantined callbacks | Whole-matrix gate | Original 96k/16/12-track unbalanced case |
| --- | ---: | ---: | ---: | --- | --- |
| 1 | 1 | 1 | 4 | fail | pass |
| 2 | 0 | 0 | 0 | pass | pass |
| 3 | 0 | 1 | 19 | fail | pass |

Remaining uninstrumented failures are 96 kHz/16 frames/four serial tracks with
an unbalanced chain (200.8 us full callback), 96 kHz/16 frames/12 balanced tracks
with helpers, and 96 kHz/32 frames/four balanced tracks with helpers. Callback
percentiles exclude warmup; executor/quarantine counters include it. The original
case's measured p99 spans 38.5–78.3 us and maximum 50.7–86.1 us. These values are
**diagnostic_only**, not a demonstrated hardware speedup or worst-case bound.

The separately instrumented extended run reproduces a late short worker in the
original case at callback 617: 252 us wall time and 40,420 thread cycles, with
3.1 us in the Drive stage. Another case records 338.9 us / 39,950 cycles, this
time inside Drive. Compared with ordinary jobs around 25,000–30,000 cycles,
these observations suggest time off CPU rather than proportional DSP work;
they do not identify the responsible scheduler, lock, driver or interrupt.
The cold trace still misses in the original case: its reserved four-Rack chain
starts at 20.3 us and finishes at 101.0 us, while shorter helpers finish too late.
Tracing changes the workload and is not directly comparable to the matrix.
Windows cycles remain raw counts: [Microsoft explicitly advises against converting
them to elapsed time](https://learn.microsoft.com/en-us/windows/win32/api/realtimeapiset/nf-realtimeapiset-querythreadcycletime).

### Evidence and remaining work

- Initial three-run reproduction: `output/review/deadline-baseline/` (four
  executor misses and 124 quarantined callbacks in the original case alone).
- Ordering-only comparison: `output/review/deadline-priority-matrix/`; ordering
  alone still fails the original case in all three runs.
- Final matrix and binary identity: `output/review/deadline-no-names-matrix/`,
  including `analysis.json` and `qualification.json`.
- Final cold/extended instrumented evidence:
  `output/review/deadline-final-{cold,steady}-trace/`.
- Correctness/build evidence is recorded in [Testing](testing.md#low-latency-deadline-follow-up-november-13-2026).

Next P0 work is to isolate cold first-block processing by stage and correlate
late worker intervals with scheduling/CPU traces. Preserve failed runs and
require a complete-work gate, including warmup counters, before closing it.
Then qualify paced callbacks, loaded models/IRs and four monitored recording
tracks at 16 samples on the actual interface. Hardware and listening remain
**not_asserted**; eight samples remains deferred.

Reproduce normal qualification with the commands below in the original review.
For separate, instrumented investigation:

```powershell
./tools/run-low-latency-review.ps1 -Configuration Release -TraceDeadlineJobs -TraceColdStart -OutputDirectory output/review/new-cold-trace
./tools/run-low-latency-review.ps1 -Configuration Release -TraceDeadlineJobs -OutputDirectory output/review/new-steady-trace
```

The current first command captures exactly the first callback (the historical
evidence above used its older stop-on-any-miss behavior). The second stops on
the first measured miss after 32 warmups or 8,192 measured callbacks. Neither
excludes warmup failures from its executor totals. Use new output directories
for new evidence. DSP-stage detail requires an explicit callback-diagnostics
build; inspect `processingStageTimingAvailable` in the report.

## Original item 1 review

### Review before item 1

The review traced the new features' task ownership, project epochs, native
publication, Undo, persistence/media collection and callback entry points.
It includes the production/interchange worker, launcher capture, score import,
versions/recovery, stems, take comping, rack processing and audition paths.
Passing tests are evidence for their covered cases, not a claim that every
feature/platform has exhaustive coverage.

| Finding | Change and reason |
| --- | --- |
| AAF and production tools shared one replaceable terminal reply. A dialog with a lost reply could wait forever after another tool started. | Status requests include the owner ID. Native retains the last 16 completed results until exit, returns an explicit error for unknown/expired requests and treats an accepted ID retry as idempotent. Recheck waits for an outstanding start response. |
| Fractional MusicXML meter/channel values were truncated; extreme octave values reached an unsafe floating-to-integer conversion. | Validate integer ranges before conversion and reject malformed pitches/meters. Frontend validation also rejects fractional/coerced meter data. |
| A project lock acquired during native score preparation did not stop publication. | Revalidate lock/recovery state and roll back the native additions. |
| Launcher capture was discarded before asynchronous arrangement audio synchronization finished. | Wait for native synchronization before accepting the history command or discarding capture. Failure restores the preceding clip data, retains capture, and reports failed rollback explicitly. Replay checks project identity and destination contents. |

## Item 1 implementation

- Source-rate conversion splits large read windows to the prepared scratch
  capacity, preserving the whole output interval, clip fades and gain envelopes.
  The callback no longer resizes source/pitch buffers. Invalid destination sizes
  and nonfinite rate/time requests return before touching the destination.
- Clip pitch-preview FFT plans are prepared during control-side publication.
  Seeking resets the existing plan instead of configuring and allocating it.
  Source-format mismatches wait for a matching prepared preview.
- Scrub audition reserves stereo scratch during publication and prepares for the
  actual output rate. Device re-preparation updates that rate. Callbacks cannot
  resize buffers, configure a transform, or grow channel-pointer arrays.
- Launcher and media audition clear only the active sample interval. Launcher
  continuity identities are computed when sources are prepared.
- The existing same-block multicore executor was reviewed for exclusive job
  ownership, release/acquire completion, bounded collection, late-worker
  quarantine, control-side drain, routing reduction and raw-recording taps.
  Eligibility remains isolated audio tracks containing only native NAM graphs;
  connected, hosted, MIDI and ARA paths retain serial dependency order. No new
  device buffering, affinity policy or longer deadline grace was introduced.

The pitch reset still clears a prepared transform's state synchronously; it is
bounded but not a constant-time operation. These changes remove the identified
allocation/configuration sites, not every possible allocation in arbitrary
hosted plugins or all DSP. Sustained storage pressure and streaming capacity
remain item 3; MIDI/CLAP lifecycle remains item 4.

## Repeatable evidence

Build the desired configuration, then run:

```powershell
./tools/run-low-latency-review.ps1 -Configuration Release -Runs 3
```

This opens no application window or audio device. The report contains:

- Playback invariants: high-rate large/small-block sample parity, unchanged
  scratch addresses, prepared preview/scrub state, seek/rate transitions and
  malformed callback rejection.
- 64 timing cases: 48/96 kHz; 16/32/64/128 frames; 4/12 tracks; 0/3 helpers;
  balanced native Drive chains and one four-Rack chain deliberately placed last.
  Every case uses 32 warmup and 256 measured, unpaced callbacks, with the real
  callback deadline and zero extra grace. No NAM model or cabinet IR is loaded.
- Callback p50/p95/p99/maximum, deadline-miss counts, executor misses/cancelled
  jobs/quarantine, and per-track isolated timings to expose the longest chain.
  Isolated timings are measured after workers drain. They are not worker wake
  latency or a prediction of physical recording capacity.
- Executable SHA-256 and Debug/Release identity in the wrapper's qualification
  record. Timing is **diagnostic_only**; hardware and listening are
  **not_asserted**.

The before-change Release report is `output/item1-baseline-latency.json`.
It reproduces four playback preparation/capacity failures. Its 64 lightweight
timing cases had no callback deadline misses. At 48 kHz/16 frames/four tracks,
balanced serial/parallel p99 was 24.8/17.0 microseconds; with the longest chain
last it was 42.0/41.6 microseconds. These are bounded observations on this host,
not commercial DAW comparisons or representative NAM model capacity.

Final validation and exact report counts are recorded in [Testing](testing.md).
The separate `--realtime-track-self-test <absolute-report-path>` covers serial/
parallel signal parity, mixed sends/sidechains, late-worker lifetime, device
restart and raw-recording continuity. Neither harness closes the existing
four monitored, recording NAM Racks at 16 samples acceptance target. That target
remains open; the previously accepted 8-sample contention failure remains a
separate deferred stretch target.

### Final Release results

Three runs of the final executable each pass all ten playback invariants and
all 64 finite-output scenarios: 49,152 measured callbacks in total. The four
baseline preparation/capacity failures no longer reproduce. Signal/ownership
contracts and deadline acceptance are separate: the report's `overallPass`
checks the former and must not be used as a deadline gate.

| Run | Full callback deadline misses | Executor deadline misses | Quarantined callbacks | Complete-work deadline gate |
| --- | ---: | ---: | ---: | --- |
| 1 | 1 | 1 | 146 | fail |
| 2 | 1 | 3 | 287 | fail |
| 3 | 1 | 3 | 140 | fail |

Full-callback timing excludes the 32 warmups; executor/quarantine counters
include them. There were no cancelled or rejected jobs. Nine scenario/run
combinations fail the complete-work gate: eight at 96 kHz/16 frames/12 tracks,
and one at 96 kHz/32 frames/four tracks with helpers. A late worker quarantines
subsequent unpaced callbacks until it finishes, so short callback timings in
those intervals cannot establish headroom. These observations do not isolate
OS scheduling, contention or a DSP bottleneck as the cause, and the noisy
before/after timing data does not establish a speed improvement.

At 48 kHz/16 frames/four tracks, final balanced serial p99 spans 31.3–35.6
microseconds and parallel p99 spans 17.8–48.0; with the longest chain last,
serial spans 42.9–43.0 and parallel spans 81.3–101.0. Helpers can reduce median
work while worsening tail latency. Keep the conservative eligibility/default
policy; qualify paced, loaded-model recording on the target interface before
changing scheduling or claiming the four-NAM target is met.

Evidence is in `output/item1-final-release/run-{1,2,3}.json`, with executable
identity in `qualification.json`. Reproduce the separate deadline analysis:

```powershell
python tools/analyze-low-latency-review.py output/item1-final-release/run-1.json output/item1-final-release/run-2.json output/item1-final-release/run-3.json --output output/item1-final-release/analysis.json
```

The analyzer fails the complete-work gate for a callback/executor miss,
quarantine, cancellation or rejection. Timing remains **diagnostic_only** and
physical hardware/listening **not_asserted**, including cases with a passing
device-free deadline gate.


## Recording preparation and finalization — November 14, 2026

This follow-up keeps deadline qualification **pending**, as requested. No new
96 kHz/16-frame timing matrix or physical device recording was run.

Code inspection found that the asynchronous Record bridge only covered the
microphone permission request. Directory checks, recovery entry/header creation,
WAV opening, FIFO/preview allocation, audio drain/close and MIDI sorting/export
still ran on the interface thread. Loop-record replacement used the same path.

The development implementation now separates disk work from control publication:

- An engine-owned serial worker prepares complete audio batches. The recorder
  retains unpublished writers by ID, so a queued interface callback cannot
  outlive their disk thread. Fresh Record starts playback only after publication;
  rolling punch-in retains the current cursor. All armed audio preparations must
  succeed before the batch is published.
- Publication checks request and device generations, transport state/cursor and
  armed track type/input identity. Stop, a newer seek/start, changed inputs and
  track removal invalidate stale work. Cancelled prepared writers retire on the
  worker, outside publication locks.
- Stop clears capture and detaches the active audio/MIDI containers immediately.
  The worker drains WAVs, derives duration from acknowledged frames, sorts and
  exports MIDI, and starts peak-cache generation. Completed-take getters and Stop
  replies wait asynchronously until results are published. A subsequent Record
  does not clear an older unconsumed result. Audio/MIDI filenames use unique take
  identities, including multiple fast finalizations.
- Loop wraps prepare replacements while the old take continues. A cancelled wrap
  cannot seek after Stop; successful wraps retain both prior and replacement
  results. This does **not** introduce sample-exact loop boundaries: preparation
  latency can extend the current pass, as the previous synchronous path did.
- Automation editor changes are captured at Stop while file finalization runs
  separately. The Stop response waits for both; a delayed disk completion cannot
  start a late editor flush against a newer transport session. Script transport
  uses the same asynchronous recording entry points.
- Shutdown invalidates interface callbacks, stops audio execution and joins owned
  disk jobs before recorder dependencies are destroyed. Queued MIDI exports are
  finished, not cancelled. Shutdown can still wait for a slow physical drive.

Deterministic held-worker fixtures exercise interface event dispatch, stopped
cursor/first-block preservation, Stop cancellation, changed device/input/track
rejection, exact WAV frames, sorted MIDI export, loop continuity/cancellation,
rapid restart with unconsumed results, and destruction with a pending file drain.
The broader recovery suite caught a first-input-origin regression in the direct
recorder compatibility API; explicit fallback times are now distinguished from
an unset origin. That path retains first-input timestamp capture.

Evidence and final counts are recorded in
[Testing](testing.md#recording-preparation-and-finalization-november-14-2026), under
`output/review/recording-lifecycle-20261114/`. Held-worker responsiveness is a
control-flow contract, **not** measured native scrolling or audio capacity.
Physical storage stalls, driver/vendor input opening, playback source preparation,
large MIDI reply serialization, native interaction latency and user listening
remain separate acceptance work. Earlier deadline and storage-pressure failures
remain relevant; these changes establish no speed or continuity guarantee.


## Recording storage pressure and continuity — November 14, 2026

Deadline qualification remains **pending** at the user's request. This follow-up
uses deterministic storage stalls and software capture, not a new timing matrix.

The retained native failure log in
`output/review/deadline-transport-completion-native/startup.log` reports a maximum
write of 2,066.891 ms and flush of 1,008.116 ms. It also reports a 5,231.015 ms
journal operation; journal IO has since moved off the PCM consumer. The fixed
65,535 usable-frame queue held only 0.683 seconds at 96 kHz. Those observations
establish inadequate headroom for that workload, not a diagnosis of its disk,
filesystem, cloud provider or driver.

The November recording-only reserve provided four usable seconds at the actual
sample rate and channel count. The [December 16 session check](band-session-2026-12-16.md)
found a 6.016-second stereo write. Small batches now try 16 seconds first,
subject to a 32 MiB limit for the extended batch and the same overall budget.
If this fails, all extended leases are released before retrying the entire batch
at four seconds. All requests in a batch reserve their PCM memory before any
output files are created. The default limit is **512 MiB per recorder**, counting
prepared, active and draining writers together. Leases survive detachment and
release only after the writer's PCM storage is destroyed. Rejected batches do not
reduce another take's reserve; cancelled preparations return their reservation.
This is a PCM-buffer budget, not a whole-application memory bound. It adds no
monitoring/device buffer latency.

A disk visit handles at most **16,384 frames / 256 KiB of float PCM**, whichever
is smaller (also respecting the smaller legacy test queues). Enlarging the
reserve therefore does not enlarge an individual disk visit into seconds of
conversion work. Five-second header/durability checkpoints become due as before,
but wait while more than a quarter of that writer's FIFO is queued. Stop still
drains and flushes. Checkpoints can consequently be older during persistent
pressure; recovery's interrupted/stale-header paths remain necessary. A shared
writer can still be delayed by a slow physical operation, and finite reserves
cannot guarantee continuous capture when sustained storage throughput is too low.

Review also found that a recorder try-lock miss could omit a block and later
append new audio into the same take. The production hardware-input path now
passes its uncompensated integer sample clock. A forward gap, duplicate interval
or unsegmented rewind stops further capture for that take before appending the
new interval; queued PCM still drains as one contiguous prefix. The warning is
**Recording interrupted: input gap**, distinct from storage failure. Journals
retain reason 5 and the inferred missing interval separately from rejected PCM;
healthy finalized prefix headers remain authoritative. Older journals and actual
write/flush/seek faults retain their existing handling.

Each asynchronous start/loop publication also gives the writer a capture
generation. Callbacks retain the generation observed at entry; callbacks from an
old take or the in-progress handoff cannot enter the replacement. This prevents
stale callbacks from looking like valid first input or falsely tripping the new
clock guard. It does not establish sample-exact loop handoffs. Legacy direct
recorder callers may omit the clock; production capture and the software capture
qualification supply it. Missing first/final input, a device delivering bad data
with a continuous supplied clock, and actual driver overruns remain separate
hardware/continuity acceptance work.

Tests cover held write/flush consumers with two tracks, 3.25 seconds of delayed
service at 44.1/48/96/192/384 kHz in mono/stereo, exact resumed PCM, bounded service
size, deferred checkpoints, admission and reservation lifetime, and pressure
beyond the new reserve. Native WAV tests verify actual PCM and start time, a
forced try-lock miss, clamped latency display time, rewind, stale callback
rejection and recovery discovery. Final counts and evidence are in
[Testing](testing.md#recording-storage-pressure-and-continuity-november-14-2026).
Physical destination, native scrolling, hardware listening and deadline gates
remain open; no such result is inferred from these contracts.
