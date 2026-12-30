# Local model qualification, 16 December 2026

These are development worker results on a dirty checkout based on
`e989f7af0371e445be88fe5af112bf433fc7d640`. They do not certify a release.
The run names below are relative to the private QA directory
`models-20261216`. It contains scripts, worker logs, memory samples, SHA-256
manifests, reports and synthetic WAVs. Keep it outside the repository.

## What the labels mean

- **pass** covers a stated check such as requested frame count, finite nonzero
  audio, successful model execution or equality of stored samples.
- **fail** identifies an actual failed check, stopped control or rejected change.
- **diagnostic_only** covers elapsed time, memory samples, levels, recognition
  and other observations with machine, prompt or measurement dependencies.
- **not_asserted** applies to perceived quality, speaker identity, expression,
  correct sung lyrics, musicality, physical playback and untested combinations.
  Listening approval belongs to the user. Exact output can preserve existing flaws.

## P0 · ACE-Step 1.5 XL Turbo Original

The Apple Silicon Mac mini had 16 GiB unified memory. The 22 files staged
for ACE-Step matched the source SHA-256 manifest. Tests used the managed
arm64 runtime with Torch 2.5.1 and Diffusers 0.39.0, Metal, eight steps,
seed 123 and the original BF16 tensors. The old FP32 path refused a ten-second
request at 23.6 GiB required and 10.0 GiB available (`oldace`). Generic
offload and unrestricted mapped reads crossed the experimental swap guard.

Automatic now checks the reviewed component configs, BF16 tensor sizes and
Metal support on macOS 14 or later. Its floor starts at 5 GiB and adds
20 MiB per requested second above 30. The worker measures available memory
again before each take, budgets any extra resident transformer layers and
uses uncached reads into one reusable buffer for original checkpoint data.
The largest read is 310,618,112 bytes. The model volume must remain connected.
Direct text embedding and VAE calls participate in placement. Cleanup restores
the CPU views and removes the hooks even on error. Unrecognized snapshots
retain the guarded FP32 route.

The managed MPS runtime rejects very long convolution axes. Oobleck uses
32 latent frames per tile with 11 context frames per side and a 1,920-sample
hop. The worker aligns the encoder input, preserves the edit boundaries and
requires enough decoded frames before trimming to the requested length.
It avoids rounding an integral hop count up by one and restores the prior
Metal RNG state after seeded source sampling.

| Run in request order | Requested seconds | Worker seconds | Minimum available GiB | Sampled swap growth |
| --- | --- | --- | ---: | ---: |
| prod3 | 10, 10, 30, 60 | 21.544, 19.317, 21.277, 32.726 | 4.779 | 0 |
| prod4 | 195, 10 | 112.894, 23.587 | 3.627 | 0 |
| edge1 | 10.025, 10.025, 10 tail, 16.44, 16.44 | 33.038, 30.480, 34.357, 31.453, 24.177 | 3.854 | 0 |
| edge2 | 10, 10 variation, 10 variation | 22.363, 43.351, 44.499 | 4.271 | 0 |

**pass** — The 195-second take has 9,360,000 stereo frames at 48 kHz.
The ten-second text render matched across cold and warm requests, four and
zero retained layers, two independent tile trials (32/11 and 34/12), and the
final source-handling changes. Decoded float32 SHA-256 was
`d965eb85cb5b98f7215a44a134eba68d6f56f8cec690abd5081db9b7c84149cc`.
The earlier `asrc1` variation, inpaint and continuation completed. Final
`edge1` includes two byte-identical 481,200-frame inpaints, a 480,000-frame
continuation from a 10.025-second source and two 789,120-frame results
(inpaint and text). The final pair of variations also matched. Launch to
first file in `edge2` was 22.390 seconds.

**not_asserted** — There is no complete FP32 control on this machine.
Different Torch and Diffusers stacks produced different PCM in development.
Tile agreement on one prompt does not establish equivalence to unrestricted
decoding. The installed ACE checkpoint lacks the audio tokenizer used for
full cover conditioning. Source-pattern fidelity on the fallback needs review.

## P1 · Stable Audio 3 Medium Original

The 15 converted files matched their source manifests. Automatic retains
the original BF16 components on Metal when there is at least 1 GiB beyond
the cold requirement. It can also transfer one component at a time. Warm
admission credits only verified resident module bytes, capped by live
allocations and the driver limit. The worker synchronizes, releases unused
buffers and briefly rechecks before refusing a request.

| Workload | Component transfer control, seconds | Resident Metal, seconds | Decoded PCM |
| --- | ---: | ---: | --- |
| 5 seconds, cold | 8.107 | 8.510 | exact |
| 5 seconds, warm | 2.074 | 1.314 | exact |
| 30 seconds, warm | 6.533 | 6.874 | exact |
| 60 seconds | 21.870 cold | 13.927 warm | exact |
| 195 seconds | 65.353 cold | 61.776 warm | exact |
| 5-second variation | 9.105 | 8.729 | exact |
| 5-second inpaint | 2.839 | 1.722 | exact |
| 5-second continuation | 4.510 | 3.505 | exact |

**pass** — All eight comparisons in `checked-pcm.json` used decoded
interleaved little-endian float32 SHA-256, independent of WAV metadata.
Controls came from `s0`, `sref60`, `sref195` and `src0`. The corresponding
`sverified` and `src1` requests preserved the eight steps and seed 123.
The 195-second take has 8,599,500 stereo frames at 44.1 kHz. The five-request
sequence reached 2.708 GiB available and zero sampled swap growth.

**diagnostic_only** — Four warm five-second requests had median elapsed
time 2.135 seconds with transfers and 1.334 seconds resident, about 38% less.
The preceding requests differed. In `sreported`, startup to worker ready took
0.105 seconds, launch to first file 8.296 seconds, and four warm requests
to file took 1.317, 1.346, 1.347 and 1.319 seconds. No uniform cold-start
or long-take speedup is established. Both 195-second files have 30,307
channel samples at full scale and the 60-second pair has 20. Audition those
peaks before making any mastering judgement. No gain change was applied.

**fail** — The old warm 60-second request was refused at 5.4 GiB available
versus 8.3 required. One candidate 195-second request was refused at 10.4
versus 10.6 GiB (`sfinal`). The checks stayed enabled. Doubling the VAE
window to 128 changed 30-second samples by up to 0.016235 and took longer.
The worker keeps 64.

## P1 · Six-stem BS-RoFormer

Direct SoundFile decoding is limited to eligible native-rate input. Other
formats keep the existing decoder. The pinned inference adapter avoids
reevaluating a repeated clamped tail while preserving the overlap-add
contributions. On Metal the time attention code groups independent frequency
bands under a 160 MiB score estimate. It keeps the full time axis, heads,
window and precision. This estimate is not a process memory cap.

| Synthetic audio | Before, seconds | After, seconds | Stored samples |
| --- | ---: | ---: | --- |
| Windows CUDA, 26 s, separate cold Numba caches | 21.031 | 7.672 | 6/6 exact |
| Windows CUDA, 26 s, shared cache | 8.906 | 7.610 | 6/6 exact |
| Windows CUDA, 26 s, streaming preview | 7.765 | 7.235 | 6/6 exact |
| Linux CPU, 26 s | 61.488 | 50.697 | 6/6 exact |
| Linux CPU, 31 s | 73.857 | 69.528 | 6/6 exact |
| Mac Metal, 5 s | 5.785 | 5.268 | 6/6 exact |
| Mac Metal, 26 s | guard stopped twice | 25.525 | baseline unavailable |

**pass** — Eight paired cases including two additional Windows automatic
and sectioned trials matched across 48/48 stems (`stems/summary.json`).
In the cold-cache Windows case decode fell from 11.789 to 0.004 seconds.
The Mac 26-second run published six stereo files of 1,146,600 frames each
with 3.986 GiB minimum available and zero observed swap growth. Four native
attention comparisons with six or eight bands and contiguous or strided
storage matched exactly.

**not_asserted** — Full 26-second Mac stem parity, Linux ROCm separation
under load and a general speed ratio. The Linux GPU was occupied.

## P2 · Local speech and dubbing

Windows used the installed CPU Qwen environment and CUDA Indic packs. The
reference was synthetic eSpeak. No private recording was needed for these
tests. Synthetic speech cannot establish likeness or pronunciation for a
human Bengali or Hindi reference.

### Qwen3-TTS and VoiceDesign

Cold SHA-256 verification overlaps offline imports. Both must finish before
model loading. File identities are checked again after import and reference
authorization remains per cue. The import and hash phase went from 8.116 to
5.725 seconds on 0.6B and from 7.609 to 5.834 on 1.7B in single observations.

**pass** — Three 0.6B CPU FP32 clone WAVs matched the control byte for byte
in 14.728, 7.771 and 4.822 seconds (`qwen/comparison.json`). Under concurrent
headless load the three hashes matched again in 25.068, 6.052 and 4.914
seconds. Three Debug streaming runs passed 63 checks apiece during the cold
request. These are synthetic playback-engine checks. Hardware underruns and
time to actual speaker output remain **not_asserted**.

**pass** — The 1.7B VoiceDesign worker reads the hash-verified BF16
checkpoint one tensor at a time and expands to the same CPU FP32 values.
Neutral, angry, urgent, afraid, relieved and sad matched all six December 15
stock WAVs by whole-file SHA-256 with normal end of speech. Four ran from
the copied Debug worker, followed by another neutral run there. See
`design-parity.json`. The loader uses a subclass scoped to the pinned
Transformers 4.57.3 and safetensors 0.8.0 runtime. Recheck the loader
interface, speech tokenizer and these hashes when upgrading either dependency.

**diagnostic_only** — With more memory available, the same neutral request
took 24.719 seconds to the polled result with the old loader and 25.089
with the new one. Sampled private peak fell from 14.83 GB to 11.97 GB
(19.3%). See `qwen/stockQuiet` and `qwen/quiet-neutral`. Both approaches
hit the external safety guard under heavier unrelated load. The temporary
disk-backed FP32 expansion also matched, but required 7.67 GB of scratch
and was discarded. The development worker requires no expanded weight file.

### IndicF5 and BanglaBox

**pass** — The workers reuse reference decoding only after checking permission,
audio SHA-256 and transcript. A single phrase skips concatenation. IndicF5
loads into empty weights and reuses the two text conditions and rotary
positions within the same denoising pass. All 12 Hindi and Bengali CUDA
requests completed. Seed 42 reproduced the control PCM and 1543 varied it
in both languages. The first baseline stopped after Hindi under memory
pressure. The later paired `indic/f5-stock-quiet` and `indic/f5-dev-quiet`
runs completed 12 requests each. Both main WAVs matched byte for byte.

**diagnostic_only** — IndicF5 sampled peak private bytes fell from 8.11 GB
to 6.06 GB and peak working set from 3.86 GB to 2.51 GB. Cold generation
took 16.294 seconds versus 14.122 in the control. Warm medians across three
requests per language were 2.053 seconds for Hindi and 2.028 for Bengali
(`indic/f5-compare.json`). In the quieter pair cold went from 14.822 to
10.584 seconds, warm Hindi from 1.777 to 1.774 and warm Bengali from
2.084 to 1.780. No consistent cold speedup is established.

**pass** — After earlier memory stops, the final unmodified BanglaBox loader
completed 6/6 CUDA requests (`indic/box-shipping`). Cold took 44.056 seconds
and warm median 2.404. The first WAV has 41,520 mono frames at 24 kHz.
All three postprocessing replays matched float samples and encoded bytes.
Both `indic/box-stock-quiet` and `indic/box-dev-quiet` completed 6/6 in a
quieter window. Their first renders matched byte for byte. Cold took
47.548 and 35.228 seconds, while warm medians were 2.237 and 2.243 seconds.
Compared with the earlier `box-shipping` take, 1,840 samples differed by
at most 89 counts in 24-bit PCM. The model varied on same-seed repeats.
The first-render match does not establish repeatable CUDA parity.

**fail** — BanglaBox CUDA did not reproduce seed 42 byte for byte even in
the control. Four laboratory configurations completed six requests each.
Two deterministic configurations agreed with each other but differed from
the original algorithm by up to 0.0509 full scale on the main fixture.
The alternate seed changed length by one frame. Both the deterministic
convolution change and the custom loading paths were rejected. See
`indic/box-control2-box-d1.json`, `indic/box-d1-box-d2.json` and
`indic/box-control2-box-lab1.json`. No global speaking-rate adjustment was made.

### Draft transcription, alignment and translation

**pass** — A changed reference hash was rejected. Spanish and German FLEURS
alignment matched 11 and 10 words, rejected eight negative controls and
tracked a 600 ms shift. One of two public English windows passed strict
alignment. Repeated OPUS calls previously failed on the second SentencePiece
schema registration. Reusing the protobuf registry passed all six real
English-to-Spanish translations across fresh and pre-registered processes.
No cue text or model session is cached by this change.

**fail** — The English Whisper draft substituted three of 17 synthetic
reference words. Strict alignment correctly refused the mismatched text.
M2M100 translated a train departing at five into a train collapsing at five
in Spanish. OPUS produced the intended departure. Review drafts before
approving translated cues.

**diagnostic_only** — Six M2M100 Spanish, Hindi and Bengali results matched
between uncached and experimental reused ONNX sessions. Excluding the first,
median time went from 2.744 to 1.133 seconds. This experiment is outside the
app's one-request worker lifetime. See `dubbing/summary.json`.

### Native and automated checks

The Windows Debug headless dubbing run passed 121 checks, retained 150
takes and reported zero maximum fitted duration error. Microsoft David took
194 ms after voice catalog discovery to the first playable result and 87 ms
to repeat. Scene recall excluding audio hash verification took 70 ms. See
`dub-headless/benchmark.json`. These timings do not measure speaker output.

The Python suite passed 286 tests and 103 subtests. The six group-offload
tests skipped in the general environment passed in the isolated generation
runtime including real CUDA. The pinned separator comparison emitted a
PyTorch SDPA deprecation warning. The CMake Debug build passed. All 178
copied web assets and 40 Python files with corresponding tools sources
matched SHA-256, including the 17 model and support workers checked by name.
There were no frontend edits in this pass. Mac results are worker tests.
Native Mac DAW playback and UI qualification are outside these measurements.

The private `listen.html` links local WAVs directly. A muted Chromium
check started all 57 audio players individually, verified that only one
played at once, and checked layout at 390 and 1,365 pixels. This exercises
browser playback without a listening judgement.

## Reproduction and limits

Use the pinned interpreter for each installed model, an unused output folder
on a scratch volume and offline caches. Run one heavy model at a time.

```sh
python tools/qualify_generation_worker.py --model ace-step-v15-xl-turbo --model-root "$ACE" --output-dir "$QA/ace-short" --durations 10 10 30 60
python tools/qualify_generation_worker.py --model ace-step-v15-xl-turbo --model-root "$ACE" --output-dir "$QA/ace-long" --durations 195 10
python tools/qualify_generation_worker.py --model stable-audio-3-medium --model-root "$STABLE" --output-dir "$QA/stable" --durations 5 5 30 60 195
python tools/smoke_indic_speech.py --provider indicf5-local --installed-root "$PACKS" --pack-root "$QA/vault" --output "$QA/indic" --warm-samples 3 --verify-variation
```

For source tests use `--requests` with a JSON array of workflow, params
and expectedDuration entries. Point the saved request templates at the new
synthetic files. Use `banglabox-local` with its own installed root and a fresh
vault for the other Indic suite. Compare decoded PCM and geometry before
comparing timings. Request elapsed times include inspection unless explicitly
marked to file. The Mac experiment sampled headroom and swap about every
250 ms. All temporary Mac staging was removed after archive verification.
The data volume then reported 132 GiB available.

MiniMax Music 3 is a separate experimental path. See the
[existing Metal report](../tests/issue41_macos/minimax-metal.md).
These results do not change its admission policy or claim new MiniMax runs.
