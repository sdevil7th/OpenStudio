# MiniMax Music 3 on a 16 GiB Mac mini

Tested on 15 December 2026 with the Original snapshot
`fbdf52fbaaca799592917417eb05f1899f1255ec`. The machine reported Apple M6,
16 GiB unified memory and macOS 27.2.1. This experiment uses OpenStudio's
arm64 Python 3.11.15 environment with Torch 2.10.0, Transformers 5.16.1
and Diffusers revision `7643c4826609c47755e3da0e5b768e8070468f49`.

The [in-app test](README.md#measured-results) still fails at the resident
memory check. This is an offline benchmark. It neither installs a model
nor changes app settings, package manifests or worker selection.

The checkpoint contains 26.55 GiB of weights. Its BF16 language model
alone occupies 15.99 GiB. The 36 language layers account for 12.94 GiB,
before the text embedding and projection matrices. The app's current
FP32 estimate with reserve is 46.74 GiB. Bounded weight staging is
necessary even at the original checkpoint precision on this machine.

## Reproduction

Use a verified local copy of the 23 model files and the pinned worker
environment. Run from the checkout on Apple Silicon. Choose a new WAV
destination in an existing folder. Close other memory-intensive work first.
The fixture can transfer over 1.4 TiB of padded weight data in one run.
This is mostly repeated reads. The baseline needs no large scratch copy.
The [packed variant](#lossless-streaming-on-16-december-2026) requires
extra scratch space on the output volume.

```sh
"$runtime_python" -B tests/issue41_macos/test_minimax_metal.py -v
caffeinate -is "$runtime_python" -B tests/issue41_macos/minimax_metal.py \
  --root "$minimax_original" --output "$new_wav" >metal.log 2>&1
```

Each log event uses elapsed seconds from its own process. Compare the
worker's `wav` event across runs. The supervisor verifies SHA-256 first,
then measures child lifetime in `workerWallSec` including startup and
shutdown. Both use the monotonic clock, which can exclude system sleep.
Keep a separate start and end timestamp for unattended runs. The
supervisor's `exit` time also includes model verification. It samples
available memory, swap and RSS every 250 ms. RSS alone misses Metal
allocations. The worker logs driver and active allocations in GiB.
Memory limits and the deadline can terminate the experiment. Never run
this single-use hook implementation inside a persistent worker.

The fixture uses seed 123, a five-second maximum, 30 diffusion steps
and the caption “A mellow acoustic song with a clear solo vocal and gentle
guitar.” It uses the app's lyric normalization and tokenizer measurement.
The caption and lyrics together produce a 39-token prefill.

```text
[verse]
Morning light upon the sea
A quiet song comes back to me
```

## What changed

- Retain the original BF16 language and residual-code weights, FP32
  conditioning, diffusion and vocoder weights. Keep all sampling steps,
  guidance, stop conditions, sample rate and channel count. No INT8
  conversion or reduced step count.
- Run dense inference on Metal. Fetch text and feedback embedding rows
  on the CPU and retain the upstream CPU random generator. Compute the
  projection for the contiguous range containing the stop token and all
  audio codes. Fill the original vocabulary positions before the upstream
  mask and draw. No candidate surviving the mask is removed.
- Keep a bounded prefix on Metal and prefetch each remaining layer from
  disk into one reusable host buffer while its predecessor runs. Wait for
  GPU completion before reusing the device buffer. Retire the language
  stage before assigning memory to diffusion.
- Evaluate both guidance branches in one batch at each of 30 steps,
  using the pinned guider and scheduler. This fixture fits a single
  200-frame window. The probe rejects overlapping windows.

## Measurements

| Run | Time to WAV | Language calls | Diffusion calls | Minimum available | Peak swap increase |
| --- | ---: | ---: | ---: | ---: | ---: |
| Prior buffered CPU | 2,610.038 s | 126 | 60 | 4.63 GiB | 0 |
| First Metal | 687.570 s | 126 | 30 | 1.97 GiB | 0 |
| Revised Metal | 592.699 s | 126 | 30 | 1.98 GiB | 0 |

The revised Metal run was 4.40 times faster by the worker clock. Elapsed
time from log creation to WAV creation was **664.35 s** including 10.82 s
of model verification and interruptions by macOS maintenance sleep. A
temporary process-scoped AC sleep assertion stopped further sleep cycles.
The first Metal trial took 687.62 s by file times. During the revised run
the highest logged Metal driver allocation was 8.29 GiB. Swap was already
in use before each trial. The watchdog observed no growth over its baseline.

The first Metal run kept 10 of 36 language layers resident. The remaining
26 required 10,033,676,288 padded bytes per traversal. Its language stage
retired at 473.476 s including setup. The prefetch thread spent 374.13 s
reading weights. Those reads overlap compute, so the timings cannot be
added. At the transition, available RAM went from 2.33 to 7.43 GiB within
0.22 s. The initial trial had already selected zero resident flow layers
and streamed all 36 until the end. The revised probe samples for up to one
second after retirement before choosing the resident prefix.

The revised run retained 16 diffusion layers, streaming 5.37 GB per step
instead of 9.67 GB. Diffusion including placement took 88.35 s, down from
208.15 s. The runs differed in sleep interruptions and cache state. This
is an observed change across runs, not an isolated estimate for caching.
Language generation and setup still accounted for 503.19 of 592.70 s.

## Quality controls

- **fail** · Stock MPS BF16 attention produced a large first-layer
  discrepancy on the actual prompt. The query, key and value projections
  each had relative error below 0.00001, but the attention output after
  projection had relative error 0.15008. The first semantic draw was 9170
  on this path and 900 on CPU. Repeating key/value heads alone did not
  resolve it. This path was rejected.
- **diagnostic_only** · Computing scores and softmax explicitly in FP32
  on Metal, with the causal mask and original BF16 outputs, recovered all
  eight first-draw codes. One of seven residual codes differed on the
  second draw. Hidden-state cosine similarity exceeded 0.9998 in both
  branches for these two calls. The first draw is a warm-up. Later
  autoregressive draws depend on earlier ones and can diverge.
- **pass** · Both initial WAVs contained 220,160 finite, non-silent
  stereo frames at 44.1 kHz (4.99229 s). FFmpeg and SoundFile decoded
  identical PCM for each file. Neither reached full scale. The app's
  `write_audio` validator accepted the Metal WAV with zero sample change.
- **pass** · The revised Metal take passed both decoders and the app
  validator. The two Metal renders produced identical PCM with SHA-256
  `2f42f8faf2a2bbb0d5a7878adc2270ad2f376e30dec81b10958bbf51c4bad833`.
  Only two WAV header bytes differed. On four saved CPU and Metal states,
  projecting the relevant output rows on Metal matched the full 200,000-row
  projection at every retained logit, all 64 draws and final RNG states.
- **diagnostic_only** · To test the last stage independently, the CPU
  vocoder decoded the saved Metal FP32 latent. Maximum absolute sample
  difference was 0.00000295 and error RMS was 0.000000176.
- **diagnostic_only** · A second control held composition fixed. It
  restored the first Metal run's 125 BF16 frame states and the CPU
  generator state immediately before drawing diffusion noise. The stock
  CPU denoiser used 60 separate calls over 30 steps. The relative latent
  difference was 0.00000183. After CPU decoding, WAV error RMS was
  0.000000439, peak error was 0.00001331 and signal to error ratio was
  106.39 dB. This points to the composition stage as the reason the two
  independently sampled takes differ. These numbers only apply to this
  input and cannot establish listener equivalence.
- **fail** · Neither five-second preview demonstrated the requested
  intelligible sung verse. Mono listening previews featured a plucked
  rhythm on CPU and a higher ringing melody on Metal. Whisper Small with
  greedy and five-beam decoding did not recover the verse from either.
  Recognition is a diagnostic on singing. A short introduction can also
  end before the vocal starts.
- **not_asserted** · Musical equivalence, subjective quality, long-form
  lyrics, physical playback, DAW load, setup, cancellation and warm reuse
  remain open. A five-second worker timing does not predict a full song.

## Lossless streaming on 16 December 2026

The opt-in `--packed` path uses MLX 0.32.5 and mlx-metal 0.32.5 in
an isolated directory alongside the same pinned runtime. It verifies
all 23 input hashes and requires space for the uncompressed language
layers plus 1 GiB on the output volume. The measured scratch data took
9.72 GiB. The supervisor removes it on normal exit, worker failure or
timeout. Killing the supervisor itself can strand temporary files.
Leave the installed worker environment unchanged and choose a new WAV
name on every invocation.

```sh
export PYTHONPATH="$isolated_mlx_packages"
OPENSTUDIO_TEST_MLX_METAL=1 "$runtime_python" -B -m unittest discover \
  -s tests/issue41_macos -p 'test_minimax*.py' -v
caffeinate -is "$runtime_python" -B tests/issue41_macos/minimax_metal.py \
  --packed --root "$minimax_original" --output "$new_wav" >packed.log 2>&1
```

The codec keeps the low byte of each BF16 word. Four bits index a table
of 16 common high bytes. Uncommon words are restored from an exception
list. Incompressible blocks stay raw. The worker rereads every file,
reconstructs it with two native Metal kernels, and compares every byte
against the source before inference. The 36 padded language layers
shrank from 13,892,780,032 to 10,431,774,720 bytes. No FP32 flow
weights, model steps or codebooks were dropped or rounded.

MLX exposes the reader's pages to PyTorch MPS through DLPack. Two
alternating banks let the reader fetch a layer while the GPU uses the
other bank. A GPU completion barrier precedes reuse. Resident layers
are spaced through the traversal to overlap computation and reads.
The model still evaluates layers in their original order. The worker
executes a fresh interpreter after packing. It retains its process ID,
clock and deadline while releasing packing allocations. The writable
decode buffer uses the MPS allocator. Only read-only GPU inputs use
MLX shared pages. The stage limit combines available RAM, driver
headroom, space for transient buffers and layer caps. The external
memory, swap and timeout checks remain active.

### Measurements with the same input

| Trial | Resident language / flow | Worker to WAV | Including model check and shutdown | Minimum available |
| --- | ---: | ---: | ---: | ---: |
| Prepared weights, separate prototype | 14 / 18 | 378.968 s | 388.489 s | 2.80 GiB |
| Pack at startup, resident prefix | 14 / 21 | 421.689 s | 431.355 s | 2.63 GiB |
| Interleaved resident layers | 17 / 21 | 357.595 s | 366.967 s | 3.26 GiB |
| Flush GPU before awaiting both reads | 17 / 21 | 355.958 s | 365.988 s | 3.02 GiB |
| Stage-specific waits and deferred conditioning and vocoder | 17 / 21 | 334.036 s | 343.921 s | 3.00 GiB |
| Fresh interpreter after packing and MPS-owned decode target | 18 / 21 | 328.900 s | 339.013 s | 3.21 GiB |

Only the first trial excludes preparing and checking the packed weights.
The other trials start with the original checkpoint. A single reader
measured 3.40–3.42 GB/s. Two and four readers stayed in the same range.
Between the third and fourth trials, earlier synchronization saved
21.684 s through composition but diffusion including placement grew from
50.539 to 70.587 s. The fifth trial uses the early barrier only for
composition and loads the condition encoder and vocoder on demand.
This delayed 317,354,412 bytes of parameters. Diffusion including
placement took 48.589 s.
These are individual runs. External storage traffic and available RAM
varied, so elapsed deltas include system variation.

The sixth worker time fell 44.5% from the previous 592.699 s Metal
reference. It includes 28.600 s of packing and verification of the
scratch data. The supervisor checked the original 23 files in 9.753 s.
The Mac's filesystem timestamps show 338 s from log creation to WAV
creation and 339 s through exit. The peak sampled RSS was 6.40 GiB.
The supervisor measured zero growth over existing swap use in all six
trials. None of the trials ran alongside DAW playback.

The sixth worker staged 662.44 GB for 126 language traversals and
126.49 GB for 30 diffusion steps, excluding the one-time preparation.
The language phase ended at 277.376 s. Its reader spent 226.102 s
on reads and the foreground spent 159.995 s waiting on read futures.
These timings overlap. Each additional language traversal needed
5,216,092,160 bytes. At the measured 3.40 GB/s sequential read rate
that alone amounts to about 1.53 s per traversal. Diffusion including
placement took 49.740 s. A faster math kernel cannot remove those reads.

- **pass** · All six WAVs matched the previous Metal PCM SHA-256 above.
  FFmpeg and SoundFile decoded the same 220,160 stereo frames and the
  app's writer preserved every sample in all six files. The packed
  benchmark refuses to publish a different digest. It never takes a
  reference recording as an input.
- **pass** · All 13 contract tests passed on the Mac. Windows passed
  eight, with five Apple-specific skips. Coverage includes the BF16
  bit patterns, raw fallback, MLX causal cache behavior and streamed
  buffer reuse across four passes.
- **fail** · The requested sung verse was not intelligible in the
  five-second fixture. A 16 kHz mono listening preview of the last WAV
  contained a ringing melody. The unchanged PCM preserves this limitation.
- **not_asserted** · Other seeds, longer sung passages, listener approval,
  CPU-to-Metal equivalence and in-app generation on 16 GiB remain open.

### MLX math and speculative decoding

- **fail** · Replacing the Qwen decoder math with native MLX failed
  the exact-draw check. The first seven eight-code draws matched MPS.
  On draw eight, residual code five was 414 on MLX and 374 on MPS.
  The measured WAVs use the established MPS model math with MLX shared
  storage and the native Metal decompressor. The standalone MLX decoder
  remains a comparison tool.
- **pass** · A control replay of 124 positions matched all eight codes
  and the CPU generator state every time. The live two-step verifier
  replayed the actual prefix, evaluated two single-token forwards per
  loaded layer, accepted draw index 72 and verified 73. A mismatch at
  74 rolled the cache back one position. Recomputing 75 matched the
  baseline hidden states, draws and generator state.
- **diagnostic_only** · Repeating the previous code tuple matched 0/124.
  Sampling from the previous hidden state matched 56 semantic tokens,
  and using the successor of a similar historical state matched 53.
  Both matched the full tuple just once in 124 attempts. Each cost
  about 13 s for at most one saved traversal of about 2 s. Neither
  speculative policy is enabled. A separately trained draft would need
  a new end-to-end timing and draw comparison.

## Reducing SSD reads on 16 December 2026

This follow-up uses the same Mac, isolated runtime, original weights,
seed, prompt and output gate. Use the reproduction environment above
and an empty output path. Allow 23 GiB free for scratch on top of the
verified model and environment. The two compressed stages occupied
17.04 GiB combined. They are private to one invocation.

```sh
caffeinate -is "$runtime_python" -B tests/issue41_macos/minimax_metal.py \
  --packed --dense --adaptive --host-cache --pack-flow \
  --root "$minimax_original" --output "$new_wav" >ssd.log 2>&1
```

- Native Metal kernels count all high bytes and encode the weights.
  The worker rereads every temporary layer and compares the reconstructed
  integer words on the GPU. A single changed bit fails preparation.
  The denser BF16 layout uses three index bits, an escape stream and a
  cursor per 256 words. It won on 33 layers. The other three used the
  four-bit index. FP32 keeps the entire low half verbatim and packs
  the upper half. All formats can fall back to original bytes.
- Packed language storage fell from 10.432 to 9.984 GB. Diffusion
  storage fell from 9.668 to 8.310 GB. The model still sees the
  original BF16 and FP32 values. Guidance, random sampling, step count,
  channels and sample rate are unchanged.
- Keep the pending first read stable. At pass boundaries, admit one
  more layer after three headroom observations and check again before
  allocating. Delay the fixed transformer weights until conditioning.
  When the Metal budget fills, up to three extra CPU copies can supply
  whole layers or aligned prefixes. Read just the remaining suffix into
  the same buffer. Admission reserves 2.15 GiB available, caps projected
  RSS at 7.55 GiB and keeps 448 MiB below the Metal limit. Evict CPU
  copies under pressure and stop admitting them on swap growth. The
  separate supervisor and its stop thresholds remain active.
- The 24-draw controls used 128.66 GB with the four-bit dictionary
  and 104.17 GB with per-layer selection. Starting memory and residency
  varied. A single input buffer reached 101.13 GB but increased time
  from 56.53 to 59.22 s. Keep two. The 36-draw runs took 73.87 s with
  CPU caching, 72.88 s with a narrower language fence and 66.65 s
  with larger reads. The last run had insufficient spare RAM for whole
  extra CPU layers. Tests matched the saved hidden state, eight codes
  and CPU generator state at every draw. The saved first embedding
  seeded these diagnostic comparisons only. The complete renders started
  from the prompt and loaded no previous generations.
- Two sequential read sweeps reached 3.37 GB/s at 128 MiB and
  3.26 GB/s at 32 MiB. Packed files now use 128 MiB requests.
  These short sweeps and prefix checks ran while the remaining model
  files were transferring. All 23 files were verified before full renders.

### Complete five-second requests

All sizes below use decimal GB. Staged reads include initial layer
placement and repeated file reads during generation. They exclude the
one-time preparation, the supervisor's input hash scan and RAM copies.
Device reads cover the whole Mac during the child process, including
preparation, other files and unrelated activity. The earlier run had
no device counter. Each row is a separate cold worker invocation.

| Trial | Language GB | Diffusion GB | Staged GB | Device GB | Worker to WAV | With verification and shutdown |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Previous packed worker | 662.44 | 126.49 | 788.94 | Unmeasured | 328.900 s | 339.013 s |
| Whole extra layers | 486.54 | 79.65 | 566.20 | 601.76 | 239.540 s | 249.242 s |
| Partial layers allowed | 463.78 | 80.26 | 544.04 | 579.53 | 229.685 s | 239.157 s |
| Earlier diffusion placement with per-buffer fences | 488.71 | 55.93 | 544.64 | 580.14 | 228.412 s | 237.984 s |
| Same configuration repeated | 446.08 | 63.97 | 510.04 | 545.60 | 218.566 s | 228.117 s |

All four runs grew from 19 to 22 resident language layers. The last
two placed 26 compressed diffusion layers up front and grew to 28.
A Metal event after decoding each streamed diffusion layer lets the
reader reuse that input bank while the GPU computes on the output.
Diffusion including placement took 43.52 and 43.55 s, compared with
45.92 s in the second run. Placement and synchronization changed
together. Their individual contributions remain unmeasured.

The final two workers cut staged file reads by 31.0–35.4% and time to
WAV by 30.6–33.5% from the preceding 328.900 s result. Available memory
varied. The first of those workers cached 96 MiB of language prefixes.
The repeat served 53.70 GB from two CPU copies before releasing them at
passes 120 and 121 when available memory fell below 2 GiB. Minimum
available memory over all four trials was 1.95 GiB. Peak sampled RSS
was 7.55 GiB rounded. Swap was already in use and did not grow in the
samples. Device writes were 18.32–18.34 GB per invocation. Preparing
fresh scratch on every invocation remains costly.

The fastest run still spent 135.96 s in language reads and 76.96 s
waiting on the corresponding futures. These overlap. The remaining
disk requirement for one language pass with both CPU copies retained
was 3.37 GB. At 3.37 GB/s that takes about a second before contention.
Reading the layers for all 126 draws remains the limiting factor.
These results do not support a real-time generation claim.

- **pass** · All four files matched the prior packed and raw Metal
  PCM digest above. SoundFile and FFmpeg decoded the same 220,160
  stereo frames at 44,100 Hz. The app writer accepted each file and
  preserved every decoded sample. No sample reached full scale.
  Mac passed 29 tests. Windows passed 16 and skipped 13 Apple checks.
  The tests include eviction, allocation veto, truncated input,
  suffix alignment, repeated buffer reuse and changed-bit detection.
- **diagnostic_only** · The table covers an isolated five-second
  request on one machine with no concurrent DAW playback. The logs
  and a second calculation from the per-pass residency decisions
  agreed on staged bytes for each run.
- **fail** · The 16 kHz mono listening previews of runs two and three
  contained a ringing melody. I could not distinguish the requested
  sung words. The same limitation was audible in the earlier render.
- **not_asserted** · Other seeds, vocal onset in longer material,
  subjective quality, CPU equivalence and product performance remain
  unqualified. The app still declines this resident load on 16 GiB.

The private QA directory `issue41-e2e-20261215/ssd-io-16` contains
`runs.json`, `decoded-wavs.json`, `Previous-5min.wav` and the matched
`MiniMax-SSD-*.wav` files. The four logs `io1.log` through `io4.log`
follow the table after the historical baseline. The initial prefix
launcher used the wrong child entry point. The corrected launcher ran
the comparisons above. The archive `io-evidence.tgz` has SHA-256
`da83a3f3097dee35cf42b1d3262cdcda6d4b92b18658b9d6150cc513277f00a0`.
It contains the scripts, comparison states, logs, four renders and
validator readbacks. The temporary Mac model copy, runtime and scratch
were removed after the archive and output checks.

## Alternate takes and single renders on 16 December 2026

The fixed five-second request now has two independent Metal controls.
Seed 123 uses the previous `io4` WAV. Seed 124 uses the previous worker
with the new seed and the seed 123 digest check removed for that control
only. Its stereo float PCM SHA-256 is
`fa79703991d644659a058a7d2b35eb008c6dfac1205daf15d128e0106e09d620`.
The benchmark checks each optimized result against its own digest.
No recorded audio, hidden states or token histories feed the full renders.

Use the pinned environment described above. Allow 23 GiB of scratch
space in addition to the original model and environment. Each render
needs its own new output name. For two takes the second file uses a `-124.wav` suffix.

```sh
set -- --root "$minimax_original" --packed --dense --adaptive --host-cache \
  --pack-flow --tuned --entropy --sections
bench=tests/issue41_macos/minimax_metal.py
caffeinate -is "$runtime_python" -B "$bench" "$@" --arena --pair --output "$batch_wav"
caffeinate -is "$runtime_python" -B "$bench" "$@" --arena --seed 124 --output "$single_wav"
caffeinate -is "$runtime_python" -B "$bench" "$@" --arena --sequence --output "$first_wav"
OPENSTUDIO_TEST_MLX_METAL=1 "$runtime_python" -B -m unittest discover \
  -s tests/issue41_macos -p 'test_minimax*.py' -v
```

### What changed

- `--pair` shares the identical prompt prefill, then processes each
  loaded projection for both takes before reusing its storage. The two
  RNGs, attention histories, diffusion schedulers and latent states stay
  independent. Each layer needs 126 language and 30 diffusion traversals
  for the pair. Both takes still get their own conditioning and vocoder
  calls. Both must pass validation before either is published.
- `--entropy` packs the low byte and sign unchanged and prefix codes the
  six most common unsigned high bytes per group of weights. Uncommon
  values keep all seven literal bits. The encoder compares padded sizes
  with both older layouts and raw storage. The new codec won on all
  36 whole layers, or 142 of 144 sections. Packed language weights fell
  from 9.984 GB to 9.528 GB whole or 9.520 GB sectioned. Packed FP32
  diffusion weights remained 8.310 GB. The original model is unchanged.
- `--sections` separates attention and both norms from the gate, up
  and down projections in execution order. This reduces the largest
  decoded BF16 bank from about 368 MiB to 96 MiB. `--tuned` maps the
  residual embedding table and copies only the rows needed. `--arena`
  puts the fixed BF16 values and the disjoint decode bank in one allocation.
  The initial driver allocation fell from about 2.04 to 1.41 GiB.
- `--sequence` runs two independent single requests, releasing each WAV
  as it passes. Only the first verifies the model and packs the layers.
  The second starts a new process with the verified private scratch files.
  A failed first take cancels the second. The supervisor removes the files
  on exit. Nothing is cached across invocations.

### Measurements

Worker seconds run to WAV publication. Total seconds include model
verification and worker shutdown. Staged reads include initial placement
and repeat reads of packed weights. Mac reads include preparation and
other system I/O during the worker, excluding the supervisor's initial
model check. All GB in the table are decimal.

| Log | Seeds | Change | Worker s | Total s | Staged GB | Mac read GB |
|---|---|---|---:|---:|---:|---:|
| io4 | 123 | Previous best | 218.566 | 228.117 | 510.04 | 545.60 |
| solo124 | 124 | Previous worker | 226.436 | 236.046 | 518.15 | 553.75 |
| split123 | 123 | Sectioned | 220.356 | 230.055 | 449.00 | 483.59 |
| vocal | 124 | Sectioned with arena | 217.596 | 227.269 | 420.00 | 454.86 |
| duo | Both | Whole layers in one batch | 292.330 | 302.339 | 500.61 | 535.71 |
| pair | Both | Sections in one batch | 265.386 | 275.144 | 453.94 | 488.52 |
| staged | 123 | First single with arena and revised scheduling | 209.005 | 218.631 | 392.30 | 426.64 |
| staged | 124 | Next single using the same scratch | 174.336 | 174.698 | 394.58 | 395.47 |
| finalpair | Both | Batch with arena and revised scheduling | 251.165 | 260.932 | 393.33 | 427.71 |
| retry124 | 124 | Cold single with final scheduling | 193.940 | 203.616 | 394.58 | 428.83 |

The first sectioned batch saved 40.4% of worker time and 55.9% of staged
reads against two separate controls (445.002 s and 1,028.20 GB combined).
Its average cost was 132.693 s per take. Both WAVs became available at
265.386 s. Seed 124 alone saved 8.840 s and 98.16 GB. The first
sectioned seed 123 read less but took 1.790 s longer than the previous
best. Lower storage traffic alone did not guarantee lower latency.

With the revised schedule, the first single cut staged reads by 23.1%
against `io4` and worker time by 4.4%. Its language stage retired at
164.199 s after 120.900 s of reads and 57.270 s waiting on futures.
The second single spent 102.846 s reading the very same 335.23 GB of
language weights. Reuse avoided a second hash scan and pack, but faster
reads also contributed. The first request included 9.186 s for model
verification. The second request's total is incremental, measured from
its launch. Together these two requests took 393.329 s. Both retained
104 sections and kept at least 2.09 GiB available.
System writes during the two workers were 17.86 GB and 27.4 MB.

The cold seed 124 repeat took 203.616 s overall, 32.430 s less than
its original control. The subsequent-request path measured earlier
saved another 28.918 s against this cold run. Both staged exactly
394,584,145,920 bytes. Cold verification took 9.092 s and the packing
worker reached 14.738 s before restarting. The language reader took
104.715 s cold and 102.846 s on reuse. Disk timing and system activity
vary, so the entire difference cannot be assigned to preparation.

The final batch needed 393.33 GB to deliver both WAVs in 260.932 s
overall. This saved 33.7% of total time and 50.0% of staged reads
against the two consecutive singles, or 43.8% and 61.7% respectively
against the original two controls. It released promoted weights on
the last language pass when available memory fell to 1.973 GiB.
The read totals include the resulting extra reads. Neither file was
available until the end. Use a single request for the earliest first WAV.

### Checks and failures

- **pass** · Every completed optimized render matched its separate control
  sample for sample. SoundFile, FFmpeg and app writer readbacks agreed on
  220,160 stereo frames at 44,100 Hz (4.9923 s), all finite and below full
  scale. All 23 model files were verified. Each new scratch packing was
  reread and checked against the source words. The final test run passed
  42 checks on the Mac. Windows passed 24 and skipped 18 Apple checks.
  A separate small CPU fixture on macOS packed once, used two different
  worker PIDs and checked output naming and automatic scratch removal.
  This exercise replaced the model and renderer with test doubles.
- **fail** · A full-size test caught changed words in the first shared
  memory encoder despite passing small examples. Synchronizing the
  payload clear before OR writes eliminated this mismatch on retest.
  Regression coverage dirties a 192,954,368-word bank with three patterns.
  The four real layer retests timed decodes at 4.73–4.84 ms against
  5.26–5.52 ms for the prior layouts.
- **fail** · `arena123`, `guard123`, `serial`, `session` and `cold124` hit the
  low-memory stop. None published audio. The second attempt released
  promoted Metal sections, but the Mac still had under 2 GiB available
  after exit. Another GPU workload was active during the latter trials.
  The `cold124` trial also saw a peak 100.25 MiB of system swap growth.
  Two tests declined allocations under pressure, then passed on rerun.
  The revised path can return promoted sections to streaming in order
  beyond the pending read and synchronizes language work before waiting
  on its next input. The supervisor thresholds remain unchanged.
- **diagnostic_only** · These are short trials on one 16 GiB Mac. The
  complete `pair` run briefly reached 1.748 GiB available. No completed
  run in the table increased swap during its worker. The host already
  used swap between runs. Memory headroom varies with other activity.
  A second calculation from the per-pass cache decisions reproduced the
  staged byte counts. Three 24-draw comparisons matched the recorded
  hidden states, eight codes per draw and RNG state in the short probes.
- **fail** · In 16 kHz mono previews of the actual pair, seed 123 had
  ringing notes and no intelligible line. Seed 124 sang “Morning light
  upon the sea” before switching to instrumental notes. Neither preview
  delivered both lines in five seconds.
- **not_asserted** · Subjective quality, lyrical fidelity for other
  inputs, parity with a fully resident model, long songs, simultaneous
  DAW playback, installation and native application performance.

Evidence is in the private QA folder `issue41-e2e-20261215/batch16`.
See `runs.json`, `decoded-wavs.json`, `windows-contracts.log`,
`pair-123.wav`, `pair-124.wav`, `staged-123.wav`, `staged-124.wav`,
`reference-123.wav`, `solo124-124.wav` and `finalpair-*.wav`.
The SHA-256 of `batch-evidence.tgz` is
`dcf289d2f822b8599150013b7be8b4669686417cb7d01c813c79e8024e6364f6`. The archive
includes the comparison scripts, failures, logs and validated WAVs,
excluding the model, packed weights and Python runtime.

## Release decision

Keep the 16 GiB route experimental. Repeated reads of the language
layers dominate the short generation. Increasing the memory cap alone
would spend the remaining headroom. Batching two alternate seeds
reduces combined time, but a single autoregressive take must still wait
for each preceding draw. Qualify the same-prompt batch under variable
memory pressure before considering larger batches or different prompts.
Lossy compression would require a separate listening trial.

Before integrating with the app, compare several seeds against a
resident reference, including a complete sung verse with a verified vocal
onset. Test longer overlap transitions, audio playback under simultaneous
disk pressure, cancellation, reuse and fresh installation. Use one bounded
memory policy in setup, preflight and generation. Keep the existing memory
refusal until those checks pass.

## Local evidence

The 16 December experiments are in the private QA directory
`issue41-e2e-20261215/mlx`. The `fast1` through `fast6` logs follow the
table in order. See `runs.json`, `decoded-wavs.json`, `Reference-Metal.wav`
and `MiniMax-MLX-final.wav`. The archive `mlx-evidence.tgz` has SHA-256
`2ddae8bee871c17f8be79000d68f1743781fe608e2af7ee0228a81cbde94e599`.
It includes the six output and validator pairs, tests, experimental
scripts, MLX comparison, speculative replay and acceptance logs. It
contains no model pack, packed weight files or Python installation.

The private QA directory is `issue41-e2e-20261215/metal`. The unmodified
WAVs are beside `decoded-wavs.json`. In `listening/CPU-then-Metal.wav` the
second take starts at 5.742 s. Constant gain brought the originals from
−13.62 and −17.23 LUFS to −18.24 and −18.23 LUFS respectively.
No dynamic processing was used. The CPU replay of the Metal composition
is a separate control from the original CPU generation.

The local archive `test-evidence.tgz` has SHA-256
`556046615c728ff29b358b89a75203922cfed817f2b03c9224a01e95d12e8415`.
It includes the initial and revised probes, timing and placement logs,
intermediate states for replay, controlled CPU comparison and projection
test. The first replay attempts used the wrong child entry point and then
created model parameters inside inference mode. Correcting the test launch
and constructing those parameters before entering inference mode allowed
the control to complete. The archive contains no model pack or runtime.
