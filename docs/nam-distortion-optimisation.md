# Bounded NAM Rack Distortion optimisation — November 16, 2026

This development pass is closed after exactly two approaches. Preserve the sound;
do not trade quality, oversampling or circuit behaviour for a timing result.
**96 kHz/16-sample deadline qualification remains pending.** No device or deadline
qualification was run. User audition of this exact build is still **not_asserted**.

## Retained change and rejected approach

1. **Retained: settled clipping-bias response.** Distortion subtracts `tanh(bias)`
   from its nonlinear response. When clipping symmetry is already settled at the
   beginning of a block, calculate that same value once and reuse it. During a
   smoothing ramp, including its final block, retain the original per-sample path.
   The production delta is eight added lines in `BuiltInEffects2.cpp`; there are
   no new processor fields, reset rules, state/schema versions or quality changes.
2. **Rejected: memoised large-delta ADAA antiderivative.** Cache the preceding
   complete biased input and antiderivative to avoid repeated transcendental
   evaluation when exactly equal. Although tested PCM remained exact, the timing
   comparison did not justify keeping the extra state. The candidate and its
   special test support were removed. No third approach was attempted.

## Evidence and limits

Evidence is retained under `output/review/nam-distortion-20261116/`, including
baseline source/executable identities, fixed manifests, every failed/excluded
attempt, candidate results and the final retained-only build.

The fixed baseline uses the saved **Bestest clean!** preset with a Fender Twin
**amp-only** capture and its separate Mesa IR. Model/IR/preset identities are
recorded. A preliminary Peavey capture was excluded because it declares
`amp_cab` and suppresses the external cab. See the correction in the
[Nolly comparison](nam-nolly-comparison-plan.md#results); the old comparison
cannot establish the incremental cost of that separate IR. Effective requested
state is now checked again after processing in the opt-in comparison harness.

**Pass:** each candidate's 168 measured output rows matches the old executable's
per-channel PCM hashes exactly: 108 bounded parity configurations plus 20 timing
configurations repeated three times. Coverage includes Heavy/Extreme/Crunch,
Guitar/Bass, 44.1/48/96 kHz, 2x/4x/8x and routed mono/stereo with uneven block
partitions. A final retained-only run repeats all 108 parity configurations.
The existing Fuzz/ADAA/full-chain suite also passes its 36 objective checks,
with five diagnostic reports and one unasserted listening gate.

**Diagnostic_only:** medians of the measured per-block service means, in us:

| Group | Baseline | Retained approach | Rejected approach |
| --- | ---: | ---: | ---: |
| Distortion, 48 kHz/128 | 175.980 | 175.979 | 271.522 |
| Distortion, 96 kHz/128 | 165.934 | 163.589 | 244.127 |
| Full rig, 48 kHz/128 | 450.389 | 435.625 | 718.748 |
| Full rig, 96 kHz/128 | 413.917 | 407.051 | 656.816 |
| Amp/cab control | 113.566 | 113.759 | 196.447 |
| Drive control | 87.655 | 87.391 | 132.773 |

These are grouped synthetic-input observations, not a promise for an individual
model or live setup. The rejected run also slowed unaffected controls; do not
attribute every difference to the candidate. Standalone 48 kHz improvement is
negligible. The retained exact hoist is small and avoids redundant work; **a
material CPU reduction, live capacity or reliable minimum buffer is not established**.
Do not start another performance investigation automatically.

## Next agreed work

The user's November 16 instruction starts development of the first slice in
[the expansion plan](feature-expansion-plan.md#4-export-metadata-and-durable-render-queues):
opt-in export metadata. Recording, vendor-export, installation and subjective
audio acceptance remain release gates, independently of that development work.
