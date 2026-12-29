# NAM Rack / Nolly X comparison and bounded improvement plan

Development review, 16 November 2026, after `e989f7af`. The user requested a
direct comparison with the installed Nolly plugin, with pedals/cab/other effects
off and engaged. This is a bounded diagnostic and plan. It does not resume the
pending 96 kHz/16-sample hardware/deadline qualification or change production DSP.

## What was already optimised

The [NAM CPU contract](nam-rack.md#cpu-and-pedal-interaction-contract) and
[low-latency review](low-latency-review.md) record earlier work: exact-boundary
Octaver retirement, unchanged-control Drive/Distortion coefficient caches,
contiguous-window sample-rate conversion, inactive Delay handling, removal of
redundant bypassed EQ work, NAM core fast paths, prepared storage, native-NAM
classification caching and span-based bypass history. These remain implemented.
The new comparison does not claim those already-completed changes as new work.

No prior direct resource comparison with Nolly was found. Older NAM-only CPU
fixtures and Nolly export tests establish different things.

## Fixed comparison and limits

- Windows Release executable on an AMD Ryzen 9 7900X (12 cores / 24 threads),
  native NAM Rack versus installed **Archetype Nolly
  X 1.0.2 VST3**, loaded through JUCE in the same headless review process.
- In-process `processBlock` service time; no editor, device, host graph or live
  monitoring. Both use realtime processing mode and the same precomputed
  two-channel dual-mono synthetic input. Setup/reporting/message pumping are
  outside the timed region. Scoped denormal suppression applies to both.
  Nolly's call includes JUCE's VST3 adapter; NAM's is a native processor call.
  The adapter cost is not isolated from the vendor DSP in these figures.
- 48 kHz/64 and 128 samples; 96 kHz/128 samples. Half-second warmup and about one
  audio-second measured per configuration, three deterministically shuffled
  repeats. **No 16-sample test**. Finite/non-silent output, requested control
  readback, model execution and native fault/bypass counters are required.
- NAM uses a private in-memory copy of **Victory Nolly 5150 - Recovered Aug 27**,
  its local Peavey-5150 NAM capture and MESA-RECTO-V30 IR. NAM native nonlinear
  pedals retain 4x oversampling. Resource paths/hashes and restored state are
  recorded. Originals are never overwritten.
- That preset has **no captured-pedal model**. All-effects therefore means all
  native pedals plus amp/cab/room/doubler/modulation/delay/reverb; an empty
  captured-model slot is not claimed as active. A first attempted matrix
  correctly failed its execution witness when it asked the empty slot to run.
  Its report remains retained and is excluded from accepted results. The corrected
  manifest removes the empty-slot case instead of weakening the witness.
- Nolly starts from a fresh factory-state snapshot per instance. Named section,
  pedal, mic/room/doubler and gain parameters are explicitly set and read back.
  Common-full enables compression, two nonlinear pre effects, amp, cab, EQ,
  delay and reverb in each. All-effects additionally enables each rack's
  available extras; their topologies are different. Nolly transpose remains zero.
- NAM routed-mono and routed-stereo are measured separately at 48 kHz/128.
  Nolly exposes stereo buses but not an internal mono/stereo parameter in the
  discovered list; its factory internal mode is retained, not asserted equivalent.
  Identical input does not imply identical model complexity, voicing, quality or
  oversampling. Nolly's internal algorithms/settings are proprietary.
- Service time includes waiting inside `processBlock`, but excludes any plugin
  background CPU that does not hold up that call. **Total process CPU, RAM,
  editor GPU/CPU, cold start, multiple-instance scheduling, physical continuity
  and sound quality are not asserted.** This is not a universal product ranking.

## Results

**Correction during the subsequent Distortion work:** the selected Peavey model
declares `gear_type: amp_cab`. NAM correctly suppresses a separate cab IR after
model publication/reset. The initial review checked requested state before reset,
then recorded state before audio, so its passing checks did not establish that
the separately requested IR remained active. The numbers below remain recorded
service-time observations, but the NAM "amp + cab" label means a cab-inclusive
capture with a requested, suppressed external IR. It cannot establish the
incremental cost of a separately engaged cab. Full-rig rows share this limitation.
The review now checks effective state again after processing and rejects that
mismatch. A Fender amp-only capture is used for the Distortion baseline/parity
work; the earlier Nolly matrix has not been rerun or promoted as a corrected
cab-matched comparison.

**Pass:** 48 configurations x three repeats = 144 measured rows; all 486 reported
checks pass. Zero audio-device starts and hardware callbacks. Results below are
the median of three per-run means, in microseconds per 128-sample block at
48 kHz. Exact mean ranges and p99 samples remain in the evidence.

| Configuration | NAM routed mono | NAM routed stereo | Nolly factory input mode |
| --- | ---: | ---: | ---: |
| Sections off, resources retained | 61.3 | 96.9 | 109.5 |
| Amp on, cab/pedals/post FX off | 62.0 | 100.3 | 156.4 |
| Amp + cab, other FX off | 63.2 | 97.2 | 191.8 |
| Common full rig | 250.5 | 283.3 | 234.0 |
| All available effects, unequal topologies | 385.5 | 408.4 | 243.2 |

At 48 kHz/64 samples, routed-mono NAM amp/cab/common/full measure
31.1 / 125.3 / 194.5 us; Nolly measures 101.1 / 115.2 / 120.3 us.
At 96 kHz/128, NAM measures 50.2 / 237.8 / 361.2 us; Nolly measures
105.0 / 123.4 / 130.3 us. Different internal-rate strategies are a possible
explanation for the changed ratios, not an established fact about Nolly's code.

NAM reports 6 samples latency at 48 kHz and 78 at 96 kHz; Nolly reports 84 and
175. Reported plugin latency is not a measurement of physical round-trip latency
and does not establish the vendor's buffering algorithm.

The selected cab-inclusive NAM capture configuration costs less caller service
time than Nolly in this fixture; the full native-effects configuration costs more.
There is no evidence here that all NAM captures are cheaper, or that the
products sound equivalent. Resource cost depends on the capture, effects,
routing, rate and implementation.

### Findings that direct the next work

1. **Loaded, switched-off amp still runs.** Readback confirms `ampEnabled=0`,
   while native diagnostics show 128 amp model frames processed. The normal
   `processBlock` crossfade branch processes the amp before mixing it with the
   bypass signal. The stereo route is also more expensive when switched off.
   This explains why the off, amp-only and cab-only NAM timings are similar.
   It is a warm-state/re-entry contract to investigate, not permission to skip
   work while reporting the same audio behaviour.
2. **Distortion is the largest measured individual native-pedal addition.** With
   other native stages off and the loaded amp retained/bypassed, Distortion
   measures 166.0 us versus 61.3 us baseline (about +104.7 us).
3. **Other additions are smaller but relevant:** Octaver 114.0 us (+52.7),
   Reverb 100.3 (+39.0), Modulation 87.4 (+26.1), Delay 86.0 (+24.7), Drive
   85.7 (+24.4), PRE EQ 78.6 (+17.3), Fuzz 77.3 (+16.0), Compressor 68.3
   (+7.0). Room/doubler on the amp/cab baseline measure 73.7/71.2 us.
   These are differences between separate whole-processor cases, not additive
   full-chain stage attribution; shared oversampling and state affect totals.
4. **Full-chain/rate behaviour matters.** Common-full is close at 48 kHz/128 in
   the routed-mono fixture; adding unmatched native extras and raising the rate
   produces a larger gap. An amp-only optimisation cannot explain that entire gap.

## Prioritised implementation plan

**November 16 follow-up:** milestone 1 is closed after two approaches. The small
settled-bias hoist remains PCM-exact; antiderivative memoisation was rejected and
removed. The measurable-gain goal is not established, so this is not a capacity
qualification. See [bounded results](nam-distortion-optimisation.md). The latest
user instruction moves development to export metadata in the expansion plan;
milestones 2–5 are not automatically started.

Select one numbered milestone at a time. No production DSP change was made in
this comparison. Each milestone has one baseline and final matrix, at most two
candidate approaches, then a result/decision. A failed or insignificant candidate
is recorded rather than followed by an automatic adjacent investigation.

| Priority | Work and reason | Acceptance / stopping condition |
| --- | --- | --- |
| 1 | **Distortion steady-control hot path.** Inspect/sample the existing 4x nonlinear island; separate oversampling, ADAA/nonlinear cells, diode stage, smoothing and filter costs. First try caching exact settled nonlinear constants and reducing redundant per-sample work; coefficient caching already exists. Keep the existing circuit, calibration and oversampling. | Preserve frozen unaffected output, continuous automation, Guitar/Bass modes, reset/recall, nonlinear response and finite/peak guards. Require repeatable service-time reduction in the fixed affected cases and no regression in Drive-only/full rig. Approximate nonlinear math, lower oversampling or a different sound requires a separately disclosed quality decision and audition. Stop after two candidates. |
| 2 | **Amp/pedal model idle policy.** Quantify empty versus loaded-off models and model-rate conversion separately. Prototype skipping settled zero-wet inference while maintaining dry-delay history; specify how re-entry obtains correct model state. Consider bounded retained-input rewarm or an explicit economical mode if continuous warm-state equivalence cannot be preserved. | Active audio remains equivalent; test power/mix reversals, automation, latency, silence, nonzero input during long bypass, stereo independence and project recall. No unbounded callback replay/allocation. If approved re-entry cannot be retained, keep the warm policy and document the tradeoff; do not silently change it. |
| 3 | **Octaver and stereo work.** Trace independent voice/lane activity and share only computations proven identical. Preserve the already-fixed exact-boundary retirement; examine prepared kernels/vectorisation and settled-voice work before altering DSP. | Retain all 3,024 retirement, 168 profile and 216 Octaver/Fuzz comparisons plus stereo isolation and partition parity. No mono folding of distinct inputs or reset pop. Stop if the gain is negligible relative to full-rig cost. |
| 4 | **Reverb, modulation and delay.** Isolate full-rack stage costs at both rates; review settled smoothing, scratch traversals and tail/bypass work. Existing inactive-Delay optimisation is not new scope. | Preserve tail/spillover, sync/modulation, reset, off-edit/re-entry, stereo and exact saved-state behaviour. User audition is required for any numerical DSP change. Do not reduce decay/quality to obtain a faster number. |
| 5 | **Fixed wrapper/telemetry overhead.** Measure copies, model/dry histories, signal scans, diagnostic timing and atomic updates with all stages off. Gate optional diagnostics or decimate display-only publication where a measured benefit exists. | Retain peak/nonfinite protection at required audio cadence, meter behaviour, source/route readback and no callback locks/allocations. Do not re-remove work already addressed by the host history-span fix. |
| 6 | **Capture/core variants and user guidance.** Compare representative model architectures, NAM Slim settings and native model rates separately from effects. Review existing NAMCore patches/build vectorisation before suggesting new kernels. Surface expensive configuration/mode choices clearly. | Never silently select a smaller/different model or lower quality. Record model hashes and user audition for selectable tradeoffs. One fixed representative set; broader model coverage becomes a separate task. |
| Conditional | **Memory and load/recall.** Only if the resource follow-up identifies a material issue, inspect shared immutable model/IR data, duplicate prepared stereo lanes, temporary restore copies and resource retirement. Keep recurrent state independent per instance/channel; prepare any new lane outside the callback. | Measure fresh-process 1/2/4-instance private memory and peak load separately from code/module residency; repeat unload/restore and preserve complete project/preset/Compare state. No claim of a memory improvement before measurement. |
| Conditional | **Editor and usability cost.** Compare closed/open rack, moving meters, scrolling/resizing and parameter gestures in one fixed scene. Reuse the existing telemetry cadence and ownership work; consider clearer model/oversampling/cab cost guidance and per-section bypass labels if confusion is observed. | Keep Undo, keyboard/focus, display accuracy and audio response intact. Only address a reproduced UI cost/problem; do not begin another general frontend optimisation cycle. |

## Further resource comparison, if selected

One follow-up can measure total process CPU and private memory in fresh isolated
processes for a fixed 1/2/4-instance set, plus cold load/state restore, UI closed
versus open, mono/stereo, rate/quality and reported latency. Include process/helper
CPU so vendor background work is counted. Separate module/code residency from
per-instance memory and leak claims. Then, if the recording acceptance setup is
available, compare both through the same track/monitor route at an agreed working
buffer. Do not add a new 16-sample qualification run without a separate decision.
This resource/host follow-up was not performed by the current service-time matrix.

## Evidence and reproduction

Ignored evidence root: `output/review/nam-nolly-20261116/`.
`accepted-summary.json` indexes the accepted result, exact means/ranges/p99s,
checks and hardware counters. `*_comparison/` is the failed initial empty-slot
attempt; `*_accepted/` is the corrected complete matrix. Retain both.
User-file hashes protect the shared project, saved device settings and NAM presets.
`provenance.json` records both executable/source hashes, zero C++ compiler
warnings, matching frontend assets and all 12 protected files unchanged.
`cleanup-and-store.json` records no owned review app or listeners on 5183/9337.
The Debug resampler/inactive-Delay/Drive contract run passes its five aggregate
checks. A deliberately wrong Nolly parameter name is rejected before processing
and the wrapper returns failure; its negative report is expected and excluded
from the accepted timing matrix. The wrapper now propagates child failures.

Release and CMake Debug builds completed. All 172 frontend files match both
packaged copies; no frontend source changed in this review. The standard
`python build.py dev --run` handoff needs no pre-running server.

The opt-in code is `Source/NAMRackComparisonReview.h`, selected only by
`OPENSTUDIO_NAM_COMPARISON_REVIEW` within the existing device-free NAM CPU review.
Normal startup/audio processing does not select this branch. The wrapper verifies
the executable supports it and restores its own environment values.

```powershell
cmake --build build --config Release
./tools/run-nam-nolly-review.ps1 -Manifest output/review/nam-nolly-20261116/inventory.json -Label inventory
python tools/prepare-nam-nolly-review.py --inventory <inventory-result.json> --preset <existing-preset.ospreset> --output <new-manifest.json>
./tools/run-nam-nolly-review.ps1 -Manifest <new-manifest.json> -Label accepted
```

Inventory manifest: `schemaVersion: 1`, `mode: "inventory"`, and an explicit
`pluginPath` to the installed Nolly X VST3. Do not redistribute the proprietary
plugin or local capture/IR assets with this diagnostic.
