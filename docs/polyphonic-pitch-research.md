# Polyphonic pitch correction research

Reviewed November 16, 2026 against development checkout `e989f7af` plus the existing
working tree. **Decision: do not promote this prototype into the app.** The bounded
research slice is complete; polyphonic correction/solo-note audio remain unsupported.
Basic-Pitch detection and Audio to MIDI retain their separate supported scope.

One offline prototype and three fixed synthetic examples were evaluated. No app
renderer, pitch-editor UI, project schema, production dependency or model was changed.
There is no new polyphonic feature to enable with `python build.py dev --run`.
The saved files below are research audition material, not accepted product output.

## What was already tried

| Evidence reviewed | What it actually establishes | Consequence for this slice |
| --- | --- | --- |
| [April renderer research](pitch_renderer_research_notes.md), including its recorded root-cause probes | Monophonic blend/ramp, dry-attack/body replacement, continuation, heuristic/median HPSS, shoulder-only WSOLA, lightweight phase alignment, frozen engine-v2 and the first shell/core/residual engine-v3 probe were exhausted or rejected in those examples. Proxy ML restoration was rejected; a materially stronger licensed restorer was a prerequisite. Historical scores are diagnostic, with persistent onset/timbre/generalisation problems. | No repeat of these monophonic tuning families. These results are not evidence of independent note separation in chords. |
| Current `PitchResynthesizer.cpp`, [fixture instructions](../tests/fixtures/pitch-regression/README.md), [pitch workflow](pitch-editing.md) | Graphical Apply selects `pitch_only_vocal_source_filter_hq`; retired branch overrides are ignored. The April note calling the adaptive selector the current production path is historical. Preview/realtime Signalsmith and graphical monophonic correction remain distinct. | Leave the production monophonic path untouched. |
| `PolyResynthesizer.h` and reachable Git history | `process` and `soloNote` return empty vectors. The first tracked header at `609c5cb0` (March 13) already documents removal of SMS resynthesis. The removed implementation and its audition evidence were not found in reachable history. | Record the removal, without inventing a previous benchmark or claiming a working engine. |
| Old architecture descriptions of `HarmonicMaskGenerator`, `SpectralPitchShifter`, `SpectralProcessor`, `PitchShifter` and `FormantPreserver` | Those files are absent from the current Source tree. Names and diagrams are not implementations. | Correct the stale architecture descriptions; do not reconstruct an alleged completed pipeline from them. |
| [November 12 recall/restoration tests](testing.md#pitch-editing-recall-and-restoration-november-12-2026) | Monophonic accepted edits, restoration/A-B, native-confirmed source changes, Undo and recall were covered; polyphonic resynthesis was explicitly not asserted. | Reuse those product foundations only after a polyphonic engine is accepted. |
| [October Ubuntu qualification](ai-ubuntu-qualification-2026-10-01.md) versus current `PolyPitchDetector.cpp`/`BasicPitchRegression.h` | The installed October candidate failed fixed-shape Basic-Pitch inference. Current source has 43,844-sample windows, output/time validation and error propagation, with existing known-note/window regressions. | Keep the old failure dated. Detection work does not supply note waveforms or qualify correction. This slice did not rerun or change detection. |

## Primary-source candidate review

- **Basic Pitch:** its task is transcription into MIDI and pitch bends. Our pinned
  ONNX model is Apache-2.0; it does not provide separated audio for individual notes.
  [Official repository](https://github.com/spotify/basic-pitch).
- **Signalsmith Stretch:** already vendored at 1.3.2 under MIT. It shifts/time-stretches
  supplied audio; that supplied audio can contain polyphony, but the library does
  not assign shared energy to individually editable notes. It is a possible
  downstream shifter, not a note separator. [Official project](https://github.com/Signalsmith-Audio/signalsmith-stretch).
- **Score-informed decomposition:** score constraints and spectral templates are
  established separation tools. They provide a small checkpoint-free feasibility
  test, without claiming that this original implementation reproduces published
  results. [Ewert and Müller, 2012](https://drops.dagstuhl.de/entities/document/10.4230/DFU.Vol3.11041.73).
- **DisMix:** the paper/demo demonstrate query-conditioned instrument pitch/timbre
  representations and generative mixture editing. An embeddable, licensed
  checkpoint/API suitable for our note-level, source-preserving contract was not
  established in this bounded review. It was not installed or benchmarked.
  [Paper](https://arxiv.org/abs/2408.10807), [author examples](https://yjlolo.github.io/dismix-audio-samples/).
- **NoteSep:** a materially closer, newly available research direction. Its authors
  describe aligned score queries, per-note extraction and joint ownership refinement.
  Code snapshot `c8452e48901a71eeae4cd9e6e9571c57bb3a45fd` is AGPL-3.0-only,
  like this app's license family; no incompatibility is inferred merely from that
  label. Its third-party notice explicitly treats weights/data separately.
  Model snapshot `cdc390b64acb8dd52958e0ed0d04d9683d5aa5bd` has no license field
  in card metadata and no license file in the listed model files. Permission for
  checkpoint use/redistribution remains unestablished; no weights were downloaded
  or executed. The listed pair is about 231 MB; published inference is mono/16 kHz,
  1.1–12 seconds with an aligned score, not our stereo/48-kHz product contract.
  [Paper](https://arxiv.org/abs/2609.29071), [author code](https://github.com/ben2002chou/notesep),
  [checkpoint card](https://huggingface.co/ben2002chou/notesep). These are upstream
  claims, not OpenStudio results.
- **Bubblegum:** a possible separately installed reference plugin, not reusable
  source just because it is free. Its developer's EULA restricts redistribution
  and modification; no embedding permission was obtained and no plugin audition
  was performed. [Developer terms](https://ysia.world/bubblegum/licence/).

## The one prototype

`tools/poly_pitch_research.py` accepts only the mixture and a declared score for
exactly two notes, at 48 kHz, mono/stereo, at most eight seconds. It requires a
stable isolated portion of each note within the same mixture. Notes are supplied
explicitly to isolate the separation problem from transcription errors; automatic
Basic-Pitch-to-render integration is not tested.

1. Analyse a 4,096-frame Hann STFT with a 512-frame hop. Learn one fixed spectral
   template per note from isolated frames at least 100 ms inside its boundaries.
2. Fit nonnegative template activations under the declared score. Use one mask
   linked across channels, leaving unexplained/residual mixture energy in the dry
   path. Oracle stems never enter this calculation.
3. Shift the extracted target with the existing Signalsmith implementation, at
   exact relative **+4 or -4 semitones**, unity requested formant factor and
   compensated reported latency. The standalone helper has no app/device bridge.
4. Within the explicit 1.2–2.7-second edit only, render
   `source + envelope * (shifted_component - original_component)`. Its 20-ms
   shoulders are inside that interval; every outside sample is copied exactly.
   No-op explicitly copies the source and is not a DSP-transparency claim.

This is a score/template ownership experiment, not a second production shifter or
another monophonic seam pass. It does **not** guarantee that another note inside
the edit remains unchanged: extraction error can remove or shift some of it.

The fixed corpus contains four-second stereo sources:

- A staggered, stable C4/E4 sustained pair with isolated template support.
- The same pair with a deliberately changing harmonic envelope after template
  acquisition. No fitting parameter was retuned to improve this case.
- A synchronous C3/C4 octave pair. Two different allocations of the shared C4
  partial produce the same mixture and score. The prototype rejects the missing
  isolated support instead of guessing ownership.

Fixture stems are used only after rendering for diagnostics and are labelled
`qa-only`. They are not production dependencies or reference-driven replacements.

## Results and stop decision

**Pass:** 53 deterministic checks cover file/rate/channel/frame sanity, unchanged
source identity, exact outside-region copies, exact no-op copies, recorded relative
requests, nonzero edited output, entry/mid-fit cancellation, score/duration/shift
bounds, ambiguous ownership rejection and native helper input guards. Independent
FFmpeg checks validate 21 finite/non-silent stereo 48-kHz WAVs, each 192,000 frames.

**Diagnostic_only:** stable-pair extraction relative error is **0.04896**; changing-
timbre error is **0.66517** against the synthetic oracle over the edited core.
Magnitude fit error changes from **0.04211** to **0.46499**. These are evidence of
the fixed-template assumption's limitation, not calibrated listening thresholds.
Do not convert them into a naturalness, formant, artifact or untouched-note pass.

The final corpus took about **1.12 seconds**, with **94,796,320 bytes** of Python
traced peak allocations. Four-second planned-array accounting is **98,575,488
bytes** against a 256-MiB estimate budget. Native helper/FFT memory, libraries and
other processes are outside that accounting; it is not a total heap cap. The
helper reports **7,200 frames / 150 ms** of compensated DSP latency and roughly
36–38 ms service time for each four-second stereo component. All timings are
diagnostics, not controlled capacity comparisons or live deadline qualification.

**No-go for production:** the isolated-template prerequisite excludes ordinary
simultaneous chords, and fixed timbre cannot cover the changing example reliably.
Structural test success does not establish independent note-editing quality.
**Not_asserted:** user audition, real recorded piano/guitar/vocals, transient and
phase quality, source separation accuracy on real mixes, automatic transcription,
hardware and other installed platforms. **96 kHz/16-sample deadline qualification
remains pending.** No production Undo/A-B/persistence or next feature starts here.

## Artifacts and reproduction

Local evidence is under `output/review/poly-pitch-research-20261116/`:
`final-experiment/result.json`, `audio-file-checks.json`, source/checkpoint metadata,
helper/app build logs and `source-and-build-handoff.json`. Each positive fixture
folder contains `original.wav`, `shift-+4.wav`, `shift--4.wav`, no-op and isolated
estimates. The `sourceSHA256` field identifies decoded float32 PCM; `artifactsSHA256`
identifies WAV containers, raw helper buffers and scores. Together they identify
the exact corpus.
Listen to the original and both shifts; the changing-timbre and rejected-octave
examples must remain part of any assessment. No audition approval is recorded.

Build/run the isolated helper and corpus from the repository root:

```powershell
cmake -S tools/poly-pitch-research -B output/poly-pitch-helper -A x64
cmake --build output/poly-pitch-helper --config Release
python tools/poly_pitch_research.py --helper output/poly-pitch-helper/Release/poly-pitch-shift.exe --output output/poly-pitch-audition
```

Use a **fresh output directory**; existing artifacts are never overwritten. Research
requirements are separate from app runtime dependencies. The tested interpreter
was Python 3.13.11 with the versions in the helper's `requirements.txt`. No new
packages or system settings were installed/changed by this slice. Windows MSVC
helper compilation is verified; other build environments are not asserted.

## Gate for any later work

Reopen only with a materially stronger source-ownership approach and permitted,
pinned checkpoints if needed. NoteSep is a candidate for that separate gate once
weight terms are resolved; do not assume its mono/16-kHz output preserves full-band
stereo. Use aligned real-recording stems, same-note/octave overlaps, attacks, decay,
vibrato and changing timbre, then audition exact positive and negative artifacts.
Bound worker memory/cancellation before integrating. Only after engine acceptance
design native source publication, unique retained outputs, source-window identity,
Undo/Redo, recall and A/B through the existing pitch workflow. Do not repeat this
template experiment with another set of mask widths or crossfade constants.
