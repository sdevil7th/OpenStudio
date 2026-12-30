# Windows audio generation dependency review, 17 December 2026

The [Windows setup and FP8 follow-up](#windows-setup-and-fp8-follow-up)
supersedes the initial recommendation for Windows. The
[18 December loader follow-up](#18-december-loader-follow-up) covers the
MiniMax memory change. The original results below describe the earlier worker.

The initial recommendation was to retain the Stable Audio and MiniMax pins.
The proposed pair of upgrades
hit the host RAM guard while loading MiniMax. Updating Diffusers alone is
the better candidate for further testing. No installer, installed
runtime, model weights or hardware settings were changed.

## Scope

This is a development checkout with local changes based on `e989f7af`.
The persistent worker reported script version `c4d34adf8894b1ec`. The test
machine ran Windows x64 with 32 GiB RAM and a GeForce RTX 4080 with 16 GiB
VRAM, driver 610.88. The PCIe link reported Gen 1 x16 under MiniMax load.
The tests used original local weights, CUDA BF16, automatic placement and
standard optimization. No model downloads were needed.

| Environment | Diffusers | Transformers | Hugging Face Hub |
| --- | --- | --- | --- |
| Installed | 0.41.0.dev0 at `7643c482` | 5.16.1 | 1.33.0 |
| Both upgrades | 0.43.0 | 5.27.1 | 2.8.0 |
| Diffusers only | 0.43.0 | 5.16.1 | 1.33.0 |

Each candidate used its own temporary virtual environment outside the
checkout with access to the managed interpreter's packages. All three used
Python 3.11.15, PyTorch and torchaudio 2.10.0+cu128, Accelerate 1.14.0 and
safetensors 0.8.0. Both new libraries accept Python 3.11. Transformers 5.27.1
requires Hub 2.4 or newer within 2.x and an additional kernels package.
Transformers 5.16.1 requires Hub below 2. The existing
[PyTorch 2.10 CUDA 12.8 wheel index](https://download.pytorch.org/whl/cu128/torch/)
has Windows builds through CPython 3.14 for that release. A move to 3.15
would need a separate Torch and torchaudio compatibility review.

## Results

**pass** for dependency resolution and the same 80 focused unit tests on
each stack. Coverage included pipeline and worker contracts, MiniMax token
budgets, model preparation, FP8 and compiler guards, memory policy and
preflight. Mocked setup and recipe tests do not exercise actual installation
or the optional accelerated inference paths.

### Stable Audio 3 Medium

Times and GPU memory are **diagnostic_only**. Each worker received three
identical ten-second requests with seed 123 and eight steps. The first
request includes model loading. The file cache was uncontrolled. GPU numbers
are per-request PyTorch allocator peaks across the three requests, excluding
unrelated GPU users and driver overhead.

| Stack | First request (s) | Warm requests (s) | Allocated / reserved (GiB) | Float32 SHA-256 prefix |
| --- | ---: | --- | --- | --- |
| Installed | 33.172 | 1.062, 0.984 | 4.934 / 5.162 | `59ad509b8aa4` |
| Both upgrades | 13.750 | 1.047, 1.016 | 4.934 / 5.162 | `6843c23a49ce` |
| Diffusers only | 13.344 | 0.765, 0.766 | 4.934 / 5.162 | `59ad509b8aa4` |

**pass** for all nine requests and all three orderly worker shutdowns.
Each file had 441,000 finite stereo frames at 44.1 kHz and a nonzero peak.
Within each stack the three hashes matched. The paired upgrade changed the
seeded samples. Updating Diffusers alone preserved them.

The apparent speed gain did not repeat. In reverse order with fresh workers
and six requests each, the median of five warm requests was 0.734 s with
Diffusers alone and 0.719 s with the installed stack. All twelve requests
passed with the same decoded samples and peak GPU allocation as the
installed control. The cold requests took 12.766 and 10.250 s respectively.

**pass** for the separate edit smoke tests on all three stacks. Text
generation, variation and inpainting each produced 176,400 stereo frames,
and continuation produced 88,200. Inpainting preserved every sample outside
the one-to-two-second selection. The Diffusers-only outputs matched the
installed stack sample for sample in all four cases. Each stack used its
own generated source for subsequent edits, so differences with both
upgrades cannot be attributed to editing alone.

### MiniMax Music 3

**fail** for the ten-second test with both upgrades. The initial run and
repeat stopped while loading the language model. The worker harness aborts
after more than two seconds below 2 GiB available system RAM. Half-second
samples during the retry showed 16.28 GiB available initially, 0.23 GiB at
the lowest sample and 15.64 GiB peak process working set. A separate run
with `HF_DEACTIVATE_ASYNC_LOAD=1` also showed rising memory use. It was
stopped manually near 3.5 GiB available. No output was produced.

**fail** for the installed stack's 300-second test deadline. It loaded and
reached at least 50 of 250 requested frames before timeout. This is a
different failure from running out of loading memory. No warm request ran.

The shorter comparison requested one second. The worker enforces a five-second
minimum in `tools/stable_audio3_generate.py`. The harness instead derives
its sample ceiling from the input request. This causes a **fail** for the
one-second duration assertion. The independent check uses the actual
125-frame budget recorded in the worker log, the installed decoder geometry
from `minimax_output_limit` and the unchanged `inspect_render` checks.
The raw reports are retained alongside `effective-duration-audit.json`.
Use five seconds directly to repeat the effective workload.

**pass** for the independent checks on both files. Both had 220,160 finite
stereo frames at 44.1 kHz, exactly the decoder ceiling, and identical
float32 samples (SHA-256 prefix `8189e922f270`). Both used disk backing
and retained 14 language model blocks on the GPU. Timing and memory are
**diagnostic_only**. The generation phase excludes loading. The approximate
end-to-end times use the output directory creation and WAV modification
timestamps.

| Stack | Launch to WAV (s) | Generation (s) | Peak GPU allocated / reserved (GiB) |
| --- | ---: | ---: | --- |
| Installed | 431.2 | 340.531 | 10.549 / 10.645 |
| Diffusers only | 428.2 | 340.953 | 10.549 / 10.645 |

The language model occupies about 16 GiB in BF16 across four checkpoint
shards. The installed [Transformers 5.16.1 loader](https://github.com/huggingface/transformers/blob/v5.16.1/src/transformers/modeling_utils.py)
uses memory mapping here. The [5.27.1 loader](https://github.com/huggingface/transformers/blob/v5.27.1/src/transformers/modeling_utils.py)
uses `pread` on Windows to avoid the commit cost of a writable mapping.
This is a plausible explanation for the increased physical RAM use before
OpenStudio can move a loaded component to disk. Hub and other dependencies
also changed, so this comparison cannot isolate the cause.

### Upgrade decision

**fail** for the Diffusers-only candidate's FP8 eligibility check on this
RTX 4080. The installed stack passed the same check. The guard requires
the reviewed Git revision and rejects the PyPI wheel. This tested eligibility
only. Keep the guard and requalify the optional path before replacing the
shared runtime. The measured standard path offers no consistent speedup.

Revisit the combined upgrade when a candidate can load the language model
with bounded memory on this machine. Check normal and warm MiniMax requests
as well as Stable Audio source edits. Recheck the installer and downloader
together because the current setup step pins Hub 1.30.0. The Stable Audio
FP8 guard in `tools/ai_layerwise_storage.py`, the separate compiler recipe in
`tools/ai_compiler_profile.py`, and the macOS lock and integrity checks in
`tools/diffusers_audio_runtime.py` depend on the reviewed Diffusers source.
The Windows wheel tests do not qualify changes to those checks.

## Reproduction

Use the managed Python for the control. For each candidate, use that
interpreter to create a fresh `venv --system-site-packages` outside the
repository. Install the three exact versions in the corresponding row with
the candidate interpreter and run `python -m pip check`. Set
`PYTHONNOUSERSITE=1` and `HF_HUB_OFFLINE=1` for the tests. Run one worker
at a time. Use a fresh output directory for each command.

```text
python tools/qualify_generation_worker.py --model stable-audio-3-medium --model-root <stable> --durations 10 10 10 --output-dir <stable-results>
python tools/qualify_generation_worker.py --model stable-audio-3-medium --model-root <stable> --durations 10 10 10 10 10 10 --output-dir <repeat-results>
python tools/run-diffusers-audio-smoke.py --model-root <stable> --output-dir <edit-results>
python tools/qualify_generation_worker.py --model minimax-music-3 --model-root <minimax> --durations 10 10 --timeout 300 --output-dir <mini-results>
python tools/qualify_generation_worker.py --model minimax-music-3 --model-root <minimax> --durations 5 --timeout 900 --output-dir <short-results>
```

The private evidence folder is `%LOCALAPPDATA%\OpenStudio-QA\diffusers-review-20261217`.
Run names use `base`, `candidate` and `hybrid` in table order. Worker reports,
logs and WAVs stay outside the repository. The short runs only probe
functionality. **not_asserted** covers perceived audio quality, long-song
capacity, clean installation, other platforms and GPUs, and unrelated
ACE-Step and stem separation runtimes.

## 18 December loader follow-up

The Windows worker now streams the Original MiniMax Music 3 language model
when the BF16 disk placement plan calls for host loading. This covers the
case where the 16 GiB language model cannot fit on the GPU with headroom.
Other components retain their existing loading and placement rules. The
change leaves package pins and the INT8, FP32, Metal and Linux paths alone.

The worker creates the reviewed Qwen3 architecture with empty parameters
and real rotary buffers. It checks the configuration, shard membership,
parameter names, shapes and BF16 types before using the weights. The
safetensors library validates each shard and provides physical tensor order.
OpenStudio copies the data into its existing offload cache with one reusable
8 MiB buffer. This bounds the transfer buffer only. The rest of the model,
staging for GPU inference, other applications and the OS file cache still
need memory. The worker maps its own cache and retains the existing
layer-by-layer transfers during inference.

This avoids both a full CPU copy and a writable private mapping of a source
shard. A diagnostic request for just 128 rows of the 200,000-row input
embedding increased the process peak working set by about 1.54 GiB with
the safetensors 0.8.0 CPU `pread` backend. Requesting small slices through
that API would still leave a large allocation.

The first checkout worker reported version `b76662ccd8737e09`. Hardware and
package combinations match the installed and combined-upgrade rows above.
Both used Automatic, original weights, seed 123, 30 steps and a five-second
lyrics-style request. A local observer sampled memory every 250 ms and
would stop the worker below 4 GiB available system RAM. Evidence lives in
`%LOCALAPPDATA%\OpenStudio-QA\minimax-stream-1218`.

**pass** for the combined upgrade. The worker loaded, rendered and shut down
normally. A separate check read explicit checkpoint offsets and hashed each
of the 399 tensors against the live disk cache. All 17,168,951,296 bytes
matched. The resulting stereo WAV decoded to the same 220,160 frames as
the pre-change installed reference at 44.1 kHz (float32 SHA-256 prefix
`8189e922f270`). Container headers differ.

**diagnostic_only** for the upgraded run's 404.8 seconds to file and 9.10 GiB
minimum sampled available RAM. A concurrent read-only weight comparison
and focused tests shared the machine. The earlier failed load used a
ten-second request and a different amount of free memory. These observations
do not establish a speedup or a new minimum RAM requirement.

### Repeated requests

**pass** for the first installed-stack render with that worker. **fail**
for the initial reuse trial. On the second request the GPU budget check
triggered a reload with zero resident language model blocks and synchronous
transfers. The run was stopped after 20 of 125 frames. The worker's
conservative-mode message alone does not establish a physical out-of-memory
error. See `installed/early-stop.log` and `installed/report.json`.

Worker `3729dbc946af3da9` can retain the cache when less GPU memory is
available for a subsequent request. It replans at an idle boundary, moving
additional layers to the existing offload path if all stage budgets still
fit. It retains the reload path for incompatible plans and the separate
out-of-memory retry. CPU and CUDA tests force a budget that reduces the
resident prefix from two blocks to one. They check hook counts, file owner
identity, repeated forward results and rejection of unsafe transitions.

Repeat the installed-stack worker test with `--durations 5 5 --timeout 1200`.
For the upgraded environment the original loader test used `--durations 5`.
The real two-request test had room for 16 resident blocks on both requests.
The same five backing files were present during both renders. This verifies
cache reuse with stable placement. The forced reduction was exercised in
the smaller tests.

**pass** for both installed-stack requests, reference sample equality,
orderly shutdown and retirement of all five stores. See `reuse/report.json`
and `reuse.csv`. The request times of 393.7 and 310.3 seconds and the
11.50 GiB minimum sampled available RAM are **diagnostic_only**.
The final regression suites passed 155 tests on each package combination.
Two optional bitsandbytes INT8 cases were skipped in each environment.
The combined-upgrade end-to-end render predates the cache reuse adjustment.

**not_asserted** for subjective audio quality, other hardware, long songs,
setup and repair, or the optional compiler and FP8 recipes. These results
support the loader change only. The deployment decision remains separate.

## Windows setup and FP8 follow-up

18 December 2026, development checkout after `e989f7af`. Use the combined
upgrade in the Windows Stable Audio and MiniMax installer. Retain the existing
compiler, converter source, stem and ACE-Step pins. The installed control and
the other platforms were left in place.

### Setup

**pass** for clean Python 3.11.15 virtual environments without system packages
on Windows x64. CUDA setup installed Hub 2.8.0 first. The CPU setup exercised
the local import order, installing Hub with the remaining packages. Both
used 2.10.0 Torch and torchaudio wheels with matching backend suffixes.
The Diffusers wheel SHA-256 is
`8afb8ff1b09d693854de0412d8bdc94fc9e6e6e4efefb2386c616f64a4dc9ac6`.
Both passed `pip check` and `prepare_diffusers_audio.py --verify-windows-runtime`
with the correct backend. The CPU environment rejected `cu128`. CPU inference
and Python 3.12 are **not_asserted**.

**pass** for the public MiniMax access probe, the pinned 23-file Hub dry run
and a two-file configuration download with the progress callback. The
independently downloaded converter matched its pinned SHA-256. Model weights
came from existing local snapshots. The gated Stable Audio download, full
raw checkpoint conversion, interactive setup and listening are **not_asserted**.

The native slot tests cover a legacy marker, staging, malformed receipt,
activation and fallback after loss of the venv configuration. The setup UI
tests cover continued generation readiness and credential-free updates.
The previous Python is kept because the new venv may use it as its base.
Evidence is under `%LOCALAPPDATA%\OpenStudio-QA\fp8-upgrade-1218`.

### Stable Audio

**pass** on the same Windows RTX 4080. The old and new FP8 workers each
produced finite stereo output for text, variation, selection inpainting and
continuation. The inpaint check compared all samples outside the selected
second to that worker's source. Both comparisons were exact.

Repeat the persistent test using the command below with a fresh output
directory. For each run the harness requires the FP8 recipe, BF16 compute,
reduced storage and restoration of the per-dtype byte counts.

```text
python tools/qualify_generation_worker.py --model stable-audio-3-medium --model-root <stable> --optimization fp8-storage --durations 10 10 30 --output-dir <results>
python tools/run-diffusers-audio-smoke.py --model-root <stable> --optimization fp8-storage --output-dir <edits>
```

**pass** for the legacy sequence, both v2 sequences, and the new standard
sequence. The ten-second repeats matched within each stack. FP8 float32
SHA-256 prefixes changed from `eac8ecd60254` to `e401d728b16f`. The new
standard path retained the earlier combined-upgrade hash `6843c23a49ce`.
On both FP8 stacks the transformer used 2,226,864,672 bytes versus
2,906,341,920 before casting. The 679,477,248 bytes saved measure transformer
storage only. The new recipe has no listening approval.

**diagnostic_only** for elapsed time. The new FP8 ten-second warm requests
took 4.06 and 2.42 seconds versus 0.78 for the control. The subsequent
30-second requests took 0.84 and 1.01 seconds versus 0.81. This does not
establish an inference speed improvement.

### MiniMax and regression checks

**pass** for two successive requests with the clean CUDA environment and
worker `75c3f32568e9b139`. Run the MiniMax qualification command with
`--durations 5 5 --timeout 1200`. Seven language-model blocks stayed on the
GPU. The same five backing stores remained during the second render and
were absent after graceful worker retirement. Both outputs had 220,160
stereo frames at 44.1 kHz. Each matched the installed reference's decoded
float32 SHA-256, `8189e922f270f14e6991b20f8c2440f8a472c0bdf457c7c8924a3323152eb135`.

**diagnostic_only** for the 518.08 and 437.08 seconds to file and the
6.22 GiB minimum sampled available system RAM. CPU installer checks and
a Debug build overlapped part of the first request. See `mini/report.json`
and `mini.csv`. Longer songs and subjective quality remain **not_asserted**.

**pass** for 523 Debug safety checks, 47 local setup tests and the frontend
build. The initial mixed Python run failed importing the RoFormer attention
tests in the isolated generation environment. Those two tests require
`audio_separator` and passed in the installed environment. The 157 generation
checks ran separately. CPU skipped ten accelerator cases and CUDA skipped two
optional INT8 cases. With bitsandbytes 0.50.2 in an isolated package directory,
CUDA passed all 157. Full INT8 model conversion and compiled generation remain
**not_asserted**. The final v2 smoke test reproduced the four decoded source
workflow outputs exactly.

## MiniMax performance follow-up, 18 December 2026

These are working-tree measurements for one five-second lyrics-style request.
The standard qualification prompt, lyrics, seed 123 and 30 diffusion steps
were the same on both machines. The Windows worker used Torch 2.10.0+cu128
on an RTX 4080 with 16 GB of VRAM and 32 GB of system RAM. The Evo X2
used Torch 2.9.1 with ROCm and Radeon 8060S graphics. Both used Diffusers
0.43.0 and Transformers 5.27.1. This Linux run used a temporary overlay
on an existing benchmark runtime. It does not qualify a Linux installer.

**diagnostic_only** for seconds from request to file. A repeat uses the
same worker. A restart uses a fresh process with the Linux cache retained.

| Machine and model | First | Repeat | Restart | First token-generation phase |
| --- | ---: | ---: | ---: | ---: |
| Windows Original, earlier installed reference | 477.89 | — | — | 388.11 |
| Windows Original, compact vocabulary | 315.16 | — | — | 180.55 |
| Windows saved INT8 | 168.02 | 33.91 | — | 19.53 |
| Evo X2 Original, fully resident | 243.61 | 42.57 | 99.93 | 31.96 |

On Windows the previous run retained 12 of 36 language-model blocks.
The new run retained 24. Available VRAM varied between runs. At the new
run's 14,907,604,992-byte budget the earlier calculation fits 16 blocks.
The new plan saves 3,140,485,120 bytes while reserving the same 3 GiB,
two staging blocks, the RVQ decoder and the request's KV cache. Repeated
block uploads fell from 1,166,940,020,736 to 583,470,010,368 bytes across the
two measured runs. The difference in elapsed time includes loading and
other system activity.

Only the verified Windows streamed BF16 checkpoint and reviewed encoder
use this optimization. Input embeddings stay on the CPU. The output head
keeps rows 151552 through 168191, covering EOS and all semantic audio
codes. Padding restores token positions and the full sampling shape before
the encoder applies its usual mask. Preflight remains conservative until
the loader verifies the tables. Unknown encoders and conservative retries
keep the full tables.

The first offline INT8 preparation failed when Transformers tried to fetch
optional rotary kernels. Disabling Hub kernels locally allowed conversion
and reload of 253 quantized layers with bitsandbytes 0.50.2. The saved
version uses a separate snapshot and about 15 GiB of temporary disk space.
Its first generation phase took 35.30 seconds inside the loaded session.
Most of the initial wait preceded that phase. On the Evo X2 waveform
decoding took 182.93 seconds on the first request, 1.11 seconds on repeat
and 48.83 seconds after restart. The timings do not isolate a single cause.

**pass** for worker retirement and finite, non-silent 220,160-frame stereo
outputs at 44.1 kHz. Windows Original reproduced the earlier decoded
float32 hash `8189e922f270` (prefix). Both INT8 renders matched each other
(`2ed2620a424d`), as did the three Evo X2 renders (`600f66a64d1e`).
The Debug INT8 preflight reported ready for 39 input tokens. The Windows
generation suite passed all 160 tests. Longer durations, music quality and
listening equivalence between variants remain **not_asserted**.

**diagnostic_only** for PCIe. The Windows probe measured 3.38 GB/s
host-to-device and 3.35 GB/s device-to-host. NVIDIA reported Gen 1 ×16
under sustained transfers, device maximum Gen 4 and host maximum Gen 1.
[MSI specifies Gen 4 ×16 for PCI_E1](https://www.msi.com/Motherboard/PRO-X670-P-WIFI/Specification)
on this Ryzen 7900X board. The readings do not identify why it trained at
Gen 1. The [MSI AM5 setup guide](https://download-2.msi.com/archive/mnu_exe/mb/AMDAM5BIOS.pdf#page=12)
documents the per-slot generation setting. No BIOS changes were made.

Use the managed runtime's Python from the checkout with new output folders.
For saved INT8, supply the Original root to the harness. It validates the
decoder limit there and requires the worker to report the saved INT8 variant
and disk-backed inactive weights. The PCIe probe needs no model.

```powershell
python tools/qualify_generation_worker.py --model minimax-music-3 --model-root $original --variant int8 --durations 5 5 --timeout 1200 --output-dir $int8Report
python tools/qualify_generation_worker.py --model minimax-music-3 --model-root $original --durations 5 --timeout 1200 --output-dir $originalReport
python tools/run-ai-benchmark.py --probe --device cuda:0 --output-dir $linkReport
```

Local evidence is under `OpenStudio-QA/minimax-perf-1218` in Windows
LocalAppData. Reports are in `saved-int8`, `compact-original`, `evo`,
`evo-restart` and `link`. The earlier reference is in
`OpenStudio-QA/installed-upgrade-1218/mini`.

## Direct MiniMax INT8 loading, 18 December 2026

Later working-tree measurements supersede the temporary cache requirement
above for the reviewed saved checkpoint. The RTX 4080, CUDA runtime, seed,
lyrics, prompt and generation settings were the same. All timings below
are **diagnostic_only**. A fresh worker can still benefit from the Windows
file cache. No OS cache was flushed.

| Saved INT8 path | Fresh request to file | Same-worker repeat | Extra weight file |
| --- | ---: | ---: | ---: |
| Earlier disk store | 168.02 s | 33.91 s | 15,718,523,584 bytes |
| Staged prepared transformer and windowed mapping | 34.27 s | 29.63 s | 0 |
| Installed prepared model and Debug scripts | 37.97 s | 33.67 s | 0 |

The separate background preload took 5.92 seconds and the following request
took 35.30 seconds. Wall time from worker launch to file was 41.50 seconds
in this run. Preload can overlap editing. This measurement does not show
less total work. The cold installed run reported 0.17 seconds to map the
language model and 0.86 seconds for audio component setup. Page reads and
GPU uploads continue during generation. The lowest sampled available RAM
was 13.50 GiB over the two installed requests. NVIDIA still reported Gen 1
×16 during generation.

**pass** for decoded sample identity against the saved INT8 reference on
all three installed runs. The 220,160 stereo frames at 44.1 kHz have SHA-256
`2ed2620a424de9670379ed345c9c988deec334fff69acfac7f8f9886b7f4c974`.
Use the saved INT8 qualification command above with
`--expect-pcm-sha256` and that digest. For preload, add `--preload` with
`--durations 5` and a separate output folder. The harness checks decoded
float32 samples, excluding file metadata. The earlier worker required
disk-backed placement. The updated harness also accepts direct mapping.
Reports are in `installed-clean`, `installed-preloaded` and `window-ready`
under the same local evidence directory. Subjective quality, equivalence
to Original and other song lengths are **not_asserted**.

An independent comparison found zero differing decoded samples and a
maximum absolute difference of zero on each installed render. Every one
of the 441 installed audio transformer tensors matched the bits produced
by converting the corresponding Original FP32 tensor to BF16 in Torch.
See `verified-samples.json`. The installed variant was upgraded with the
installer conversion helper. The end-to-end setup dialog was not rerun.

**fail** for initial experiments that hit the 4 GiB host safety floor
or retained excessive Windows commit. Mapping the language model alone
passed on retry in 53.63 seconds but reached 33.7 GB of process private
memory. The final loader keeps immutable read-only references and uses
short-lived views for synchronous transfers. Two installed attempts were
excluded during GPU contention. One failed the device memory check and
one was stopped during token generation. No budget was relaxed.

## Direct Original loading, 18 December 2026

Windows development checkout, RTX 4080 16 GB, 32 GB system RAM. The
installed workers used BF16, standard optimization and seed 123. The
previous and updated workers used the same local models. Times measure
request submission to the worker's file completion event in
`tools/qualify_generation_worker.py`. A fresh worker starts with no
loaded pipeline. The Windows file cache was left alone. The preload
column starts after the separate background load finished.

| Model and requested length | Previous fresh | Direct fresh | Preload time | Request after preload |
| --- | ---: | ---: | ---: | ---: |
| MiniMax Music 3 Original, 5 s | 315.16 s | 193.03 s | 6.44 s | 187.38 s |
| ACE-Step v1.5 XL Turbo Original, 10 s | 19.14 s | 18.25 s | 7.74 s | 7.73 s |
| Stable Audio 3 Medium Original, 10 s | 13.08 s | 10.84 s | 9.14 s | 4.06 s |

**diagnostic_only** for timings. Preload moves work ahead of Generate.
It makes no audio. Launch through first file including preload took
194.09 seconds for MiniMax, 15.76 seconds for ACE-Step and 13.47 seconds
for Stable Audio. Rendering immediately leaves little opportunity to overlap loading with editing.

- MiniMax used Lyrics + Style with 30 steps and partial GPU residency.
  The new run mapped the language model in 0.078 seconds and prepared
  audio components in 0.985 seconds. Reading pages and moving weights
  still take time during synthesis. The temporary archive fell from
  23,483,491,008 bytes to zero. Setup spent about 10.45 seconds preparing
  4,863,811,840 bytes of reusable BF16 weights beside the Original files.
  Available VRAM allowed 25 resident blocks versus 24 of 36 previously.
  Weight uploads fell from 583.47 to 534.85 GB. Token generation alone
  took 166.36 seconds with the PCIe link at Gen 1. These are individual
  runs, so the full difference cannot be attributed to mapping alone.
- ACE-Step used Text to Music with 8 steps. The table uses medians
  of fresh GPU-resident requests. The previous worker took 19.734 and
  18.546 seconds. The direct worker took 14.922, 18.250 and 22.593
  seconds. Further trials were skipped when the GPU was busy. These
  ranges overlap and do not establish a consistent cold-start speedup.
  On the runs that stayed resident, repeat times were 0.875 seconds
  before and 1.109 seconds after. With changing GPU memory the second
  request switched to disk offload in three sessions. That took 76.750
  seconds before and 32.218 or 46.344 seconds after. A repeat that
  started and stayed on disk took 31.297 seconds. GPU contention
  limits these comparisons.
- Stable Audio used Text to Audio with 8 steps. Three fresh workers per
  loader gave 13.078, 14.594, 9.844 seconds before and 12.297, 10.843,
  10.094 seconds after. The table shows medians. The ranges overlap.
  The median same-worker repeat was 0.703 seconds on both paths.
  ACE-Step and Stable Audio already store the mapped weights in BF16.
  Neither requires a duplicate installation.

**pass** for decoded float32 sample identity against each model's own
baseline. An independent comparison checked 35 WAVs including controls.
Sample rate, frame count and channels also matched. All 441
prepared MiniMax transformer tensors matched the bits of the runtime
BF16 cast. Reference SHA-256 digests for `--expect-pcm-sha256` follow.

| Model | Decoded interleaved float32 SHA-256 |
| --- | --- |
| MiniMax | `8189e922f270f14e6991b20f8c2440f8a472c0bdf457c7c8924a3323152eb135` |
| ACE-Step | `157ab9c719222157d6f1771333a46fc5bf4b84398a681425598aec199f7d6359` |
| Stable Audio | `6843c23a49ce7ae53bd6d61c5acaf6f3de5b567c2ee8d75d3e7ea298307da923` |

**fail** for the discarded Stable Audio prototype that cast nonpersistent
decoder frequency buffers to BF16. Keeping those buffers at their native
precision restored sample identity. An earlier MiniMax preload trial was
stopped after GPU contention during token generation. The run is excluded
from successful timing and parity measurements. No other application
was stopped or modified.

**not_asserted** for listening quality, other seeds, source editing,
longer requests, other accelerators and end-to-end installer UI.
Local evidence lives under `%LOCALAPPDATA%\OpenStudio-QA\audio-direct-1218`
in the worker reports, `pcm-checks.json` and `weights-check.txt`.
The MiniMax baseline is under `minimax-perf-1218\compact-original`.

## MiniMax Original GPU transfers, 19 December 2026

The test used the Windows RTX 4080, the prepared Original checkpoint and
the same five-second lyrics request as the direct-loading comparison.
The GPU link was still Gen 1 x16 under load. The BIOS and power settings
were unchanged. The timing includes model preparation for each request.
"Repeated GB" counts language-model weight uploads in the token loop,
excluding the initial placement, activations and other stages. It is a
worker counter in decimal GB. PCIe bus traffic includes other transfers.

**diagnostic_only** for elapsed time. Available GPU memory and other
applications varied. The reference is the earlier successful mapped run.
The final worker's initial admission estimate was also 25 blocks.
The adaptive and matrix-only trial used a smaller budget with an initial
estimate of 22. The two changes were measured together.

| Worker | Request to WAV (s) | Token phase (s) | Full GPU blocks | Repeated GB |
| --- | ---: | ---: | ---: | ---: |
| Previous mapped Original | 193.031 | 166.360 | 25 | 534.85 |
| Adaptive reserve and matrix staging | 191.297 | 165.219 | 26 | 486.20 |
| Hybrid CPU projections, rejected | 73.765 | 33.110 | 27 | 0 |
| Final Debug worker, first | 41.547 | 13.485 | 36 | 0 |
| Final Debug worker, repeat | 33.078 | 12.437 | 36 | 0 |

The packaged worker at `f0ad8a45` reported version `9b98192b981bba84`.
Each request uploaded 13.89 GB of BF16 projection data once and verified
all 252 matrices. Their packed payload occupied 10.64 GB. No matrices
needed disk streaming or packed host storage during the token loop.
Time to first file fell by 78.5% on this workload. The idle CUDA cache
after the first request measured 1.12 GB. The repeat kept the same
number of layers resident. The worker shut down cleanly.

The development worker uses the following policy for eligible Windows
CUDA 12.8 installations with a prepared Original model and partial placement.

- After placing the decoder and small tensors, recheck the GPU budget.
  Reserve 2 GiB plus twice the KV estimate, capped at 3 GiB, in addition
  to the KV cache itself. Keep 3 GiB under host memory pressure.
- Use a single 96 MiB BF16 projection buffer in CUDA stream order. The
  packed path adds about 74 MiB. The previous path staged two whole
  blocks totaling 736 MiB. Missing codec support selects BF16 staging.
- Pack common BF16 patterns into 12 bits with an exception list. Verify
  the decoded bits of each matrix before use. A list overflow uses the
  original matrix. Group nine layers per allocation and return idle memory
  at the transition from token generation to synthesis.
- Keep the CPU arithmetic experiment in the benchmark harness only.
  Its activation uploads totaled 0.230 GB. **fail** for parity, with
  439,851 differing float32 values out of 440,320. The maximum absolute
  difference was 0.88671875. Separate CPU arithmetic changed the result.

**pass** for matching the reference audio on the five-second request
with 30 diffusion steps, seed 123, the qualification prompt and lyrics.
Independent decoding checked both channels, 220,160 frames at 44,100 Hz
and every bit of the 440,320 float32 sample values. The maximum absolute
sample difference was zero. The WAV PEAK timestamp can differ. The
decoded SHA-256 remains
`8189e922f270f14e6991b20f8c2440f8a472c0bdf457c7c8924a3323152eb135`.
The CUDA round-trip test also covered all 65,536 BF16 patterns.
**not_asserted** for subjective listening, other seeds, long songs,
other hardware and other runtime versions.

The initial packed trial used a shorter exception list. Two matrices
needed raw staging. That 76.891 s prototype is excluded from the final
timings. On the subsequent build with nine layers per allocation, a
42.704 s run verified 252 matrices and retained all 36 layers. A repeat
under memory pressure took 145.406 s with 28 resident blocks, 217 packed
matrices and 35 raw streamed matrices. It uploaded 348.30 GB during token
generation. Both matched the reference. That build retained 5.84 GB
of idle CUDA cache after synthesis. The final build releases that cache
at the second stage boundary too.

Excluded incomplete trials include a baseline stopped at the 4 GiB host
memory guard, a stalled render during GPU contention and a pre-cleanup
synthesis stall. The latter two QA workers were stopped. Performance can
still fall sharply when another application occupies GPU memory.

For another comparison, use `tests/benchmark_minimax_transfer.py` with
`--strategy previous`, `matrix`, `hybrid` or `packed` and the normal
`qualify_generation_worker.py` arguments. Give each run its own output
directory. Use `--durations 5 5` and the decoded hash above with
`--expect-pcm-sha256` for parity checks. Hybrid is expected to fail that
check. The app worker has no test strategy switch.

Local evidence for the earlier trials is under
`%LOCALAPPDATA%\OpenStudio-QA\minimax-original-1219`. The reference is
`audio-direct-1218\mini-mapped` alongside it. The final packaged worker
reports, WAVs and independent `pcm-verified.json` comparison are under
`D:\OpenStudio-QA\minimax-original-1219`. All 172 Python tests passed
with temporary storage on D: after low disk headroom on C: blocked 21
disk-backed tests. No disk guard was disabled.

## Weight transfers for INT8, ACE-Step and Stable Audio, 19 December 2026

Windows development checkout, RTX 4080 16 GB, 32 GB system RAM, PCIe Gen 1
x16 under load. No driver, BIOS, model, precision or runtime changes. A
separate export of `f1a1fc10` provided the controls. The updated worker
came from the CMake Debug package. The installed AI Tools runtimes and
models were shared by both. Each fresh worker used the default lyrics or
text prompt in `tools/qualify_generation_worker.py`, seed 123, standard
optimization and automatic placement unless specified. The file cache
was left intact and other applications were allowed to run.

**diagnostic_only** for speed. Numbers are seconds from request to file.
"Repeat" means a second request to the same worker. A first request
includes model preparation. The tests used short clips and did not
measure a fresh model download, first boot or a cleared OS file cache.

The table gives the mean of two workers followed by both observations.
Each worker rendered twice. The overlapping MiniMax first-request ranges
and variable Stable Audio startup times limit speed claims. MiniMax peak
live CUDA tensor allocation fell from 11.19 to 8.43 GB on the first request.
The idle allocator cache fell from 11.15 to 1.12 GB.

| Model and workload | Previous first | Updated first | Previous repeat | Updated repeat |
| --- | ---: | ---: | ---: | ---: |
| MiniMax INT8, 5 s | 49.00 (44.13, 53.88) | 44.53 (47.70, 41.36) | 41.37 (40.47, 42.28) | 33.33 (34.78, 31.88) |
| ACE-Step XL Turbo, 10 s | 22.86 (23.83, 21.89) | 18.67 (20.19, 17.16) | 0.90 (0.78, 1.01) | 0.90 (0.83, 0.97) |
| Stable Audio 3 Medium, 10 s | 12.33 (13.91, 10.75) | 12.70 (14.03, 11.38) | 0.70 (0.70, 0.70) | 0.73 (0.75, 0.72) |

| Other workflows | Previous (s) | Updated (s) |
| --- | ---: | ---: |
| ACE-Step, forced disk offload, first | 50.172 | 19.078 |
| Stable Audio, text to variation | 4.719 | 0.875 |
| Stable Audio, variation to inpainting | 4.797 | 0.813 |
| Stable Audio, inpainting to text | 4.406 | 0.906 |

These additional cases used one worker per version. The ACE-Step gain
trades temporary VRAM for fewer copies. Peak allocation rose from 3.61
to 12.00 GB. The updated worker uploaded 8.34 GB of transformer groups
in the first request. A repeat took 9.781 s with 8.08 GB retained during
denoising and 10.12 GB uploaded. Only 0.12 and 0.18 GB of unused CUDA
cache remained afterward. Stable Audio transferred 4.58 GB through the
new upload path on the first text request and zero through that path on
each subsequent workflow switch.

### How weight transfers changed

- Direct checkpoint uploads can overlap reads with CUDA transfers using
  two reusable 16 MiB pinned host buffers. Each slot waits for its own
  copy to finish before reuse. Small tensors and machines without enough
  host headroom use synchronous uploads. No new on-disk variant is needed.
- MiniMax Music 3 saved INT8 keeps the input embedding on the CPU and
  transfers only the relevant rows of the output head with their saved
  scales. The reviewed encoder masks the remaining rows. Padding restores
  the full sampling shape. This saves 2,389,442,560 weight bytes. The
  worker still validates placement against the live memory budget. The
  hardware check conservatively uses the full checkpoint estimate.
- ACE-Step XL Turbo Original can retain mapped groups between denoising
  steps in disk-offload mode. The budget covers live conditioning weights,
  the transformer root, a staging group and duration-dependent headroom.
  The worker restores CPU references when the request ends, including
  cancellation. On a GPU with less space, more groups must be uploaded
  repeatedly. Forcing disk offload here exercised the code path on a GPU
  large enough to hold the model. This is not a smaller-GPU benchmark.
- Stable Audio 3 Medium Original skips placement work when the new pipeline
  shares all the same resident modules. In the switch test, variation
  and inpainting both used the baseline ten-second WAV. The replacement
  region spanned seconds three to six. Each workflow has its own audio
  reference. A switch to a different memory plan still requires placement.
- All three paths preserve the existing inference operators. No new lossy
  conversion, CPU matrix arithmetic or per-layer BF16 decompression was
  introduced. The large repeated uploads observed in MiniMax Original
  were absent from these three standard workloads.

### Verification scope

**pass** for decoded sample identity across 18 packaged worker WAVs. The independent comparison used
SoundFile and NumPy to read every WAV, compare finite sample values as
32-bit words, check rate, channels and frame counts, and recompute SHA-256.
Every output matched the corresponding workflow and model variant at the
same seed. The maximum absolute error was zero. INT8 was compared against
INT8. The tests used 30 steps for MiniMax and eight for the other models.

**not_asserted** for listening quality, additional seeds, long songs, other
GPU families, smaller VRAM configurations and untested source operations.
Reduced elapsed time in one configuration does not predict timing on
another machine. The PCIe link and available system memory can affect
every comparison.

Local evidence is in `D:\OpenStudio-QA\gpu-reuse-1219`. The paired
`*-control` and `*-debug` reports include the worker version, prompt,
parameters, execution details, raw timings and graceful shutdown. The
second fresh processes use a suffix of `2`. The earlier `*-queue` and
`*-test` development trials are excluded from timing summaries.
`requests.json` defines the Stable Audio workflow switches. `verify.py`
recreates `pcm-verified.json` from the reports and WAVs.

[ACE Music V1 Flash](ace-music-flash.md) uses a separate managed service
and was outside these timing comparisons. On 19 December, the Windows
installation passed the manifest, CLI, uv and engine checks. The three
managed 16-second WAVs from 16 December matched their recorded file
hashes and decoded as finite, nonzero 48 kHz stereo PCM24. The adapter,
installer and service tests passed 68 cases with one POSIX-only skip.
No new Flash song was submitted.

The Debug build passed 205 worker tests and 523 native safety checks
with crash testing and ASan excluded. The packaged worker files and 186
web assets matched their sources.
