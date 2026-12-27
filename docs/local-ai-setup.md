# Predictable local AI setup (development)

In the development checkout after `b553971`, the speech providers run on
Windows, macOS and Linux with [platform-specific requirements](platform-feature-availability.md#machine-requirements-for-cloning-and-optional-models).
The Windows measurements below describe the stated test configurations.

## Choose a model

Choose **AI** at the top right to open **AI Tools Setup**. A setup request
from an editor opens the same window with the model already selected.
Opening the window checks readiness. Downloads begin only after you choose
the installation action. Close setup when ready and continue in your project.

Read **This computer** on the model page to see detected memory, the graphics
backend and guidance for that task. If a check is unavailable, choose **Recheck
local AI**. A missing reading is inconclusive. Installed memory and model
download sizes cannot tell you how much memory a particular job has free.

- **Stem separation**. Choose **BS-RoFormer SW** for six stems or **DeFormer**
  for twelve instrument groups. You can also open setup from **Separate Stems**
  with the selected clip in place.
- **Music generation**. Choose ACE-Step, Stable Audio, MiniMax, YuE2 or
  [ACE Music V1 Flash](ace-music-flash.md). Flash setup, storage and repairs
  live here. You can start a service you have already installed when generating.
  For Flash on a single Linux [gfx1151 GPU](ace-music-flash.md#linux-shared-gpu-memory),
  allow 39 GB of disk space. Setup checks shared memory using its private
  ROCm 7.2 runtime before it downloads the model weights.
- **Speech & voices**. Choose Stock voices, Qwen3-TTS, IndicF5, BanglaBox or
  VoiceDesign. For gated IndicF5 files, use **Review IndicF5 model access**.
  If the pack is installed, expand **Manage IndicF5 installation** first.
- **Language**. Choose Whisper for transcription and word timing, OPUS for
  English to Spanish, or M2M100 for multilingual translation. These models
  and VoiceDesign use the Qwen3-TTS environment. Install Qwen3-TTS first
  when prompted, then return to the model you need and approve its download.
  **Verify or repair model** checks an installed language pack. Qwen4 has
  its own runner for writing, translating dialogue and drafting lyrics.

## Optional Hub models in the development checkout

Choose the model in **AI Tools Setup**. The first download includes the
selected runner and its dependencies. The sizes below cover the model files
only. Allow additional space for installation, caches and generated audio.
Use a 64-bit Python 3.11–3.13 installation with venv support.

| Tool | Hub files | Local runner |
|---|---|---|
| DeFormer | [Meta DeFormer M](https://huggingface.co/facebook/DeFormer), 610 MB | Official DeFormer inference code with PyTorch and torchaudio |
| YuE2 | [M-A-P YuE2-3B](https://huggingface.co/m-a-p/YuE2-3B) and [VAE](https://huggingface.co/m-a-p/YuE2-Vae), 7.8 GB combined | Official YuE2 inference package with PyTorch |
| Qwen4 | [Unsloth Qwen4-35B-A3B GGUF](https://huggingface.co/unsloth/Qwen4-35B-A3B-GGUF), 35.2 GB across both UD-Q4_K_M files | Local llama.cpp completion worker, separate from Qwen3-TTS |

For a fresh installation, plan for 15 GiB of free disk space for YuE2 on
CPU or Metal and 30 GiB on CUDA or ROCm. For DeFormer, allow 8 GiB and
23 GiB respectively. These estimates include space for setup. Repair reuses
verified files and needs room to replace damaged ones.

**Noncommercial use only** applies to the DeFormer and YuE2 models under
[CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/). Review
the source pages for attribution and license details. For commercial use,
obtain permission from the respective rights holders. The Qwen4 checkpoint
uses Apache 2.0. OpenStudio downloads the models directly when requested.

These models have independent runners. They do not require a Diffusers
installation or a running model server. OpenStudio stores the packs in
`HubModels` below its AI data folder, and stores new audio in
`HubModels/outputs`. Keep any referenced WAV files with your project media.
**Verify and repair** rechecks files against the pinned downloads. Installation
checks files and runtime imports. Actual use also depends on available memory.
Qwen4 uses an Apple silicon runner on macOS and an x64 runner on Windows
and Linux. If the weights plus 4 GiB exceed installed memory on a Mac or
available memory on Linux, OpenStudio uses CPU with file-backed weights
and skips repacking them. Disk paging can make drafting slow.
For YuE2, **Automatic** uses CPU on Macs with less than 24 GiB of unified
memory. On CUDA and ROCm, it looks for at least 9 GiB of free device memory
within the runner's budget, which reserves 2 GiB of the device total.
You can select **CPU** in the song editor if the GPU runs out of memory.
On x86-64 Linux with AMD gfx1151 (Radeon 8060S), YuE2 and DeFormer each
install their own ROCm 7.2 runtime. To upgrade an existing installation,
open **AI Tools Setup** and choose **Music generation → YuE2 → Verify and
repair YuE2** or **Stem separation → DeFormer → Verify and repair DeFormer**.
Setup reuses verified model files and tests the GPU in a separate process.
For YuE2, the test includes BF16 matrix multiplication and grouped-query
attention. If the test fails, **Automatic** uses CPU. A successful test does
not guarantee that a full song will fit in memory.

When YuE2 selects ROCm 7.2 on the Radeon 8060S, the GPU plans the score,
generates the music and synthesizes the arrangement. OpenStudio then releases
the GPU model and uses the CPU to decode the final stereo audio. The preview
shows **AMD ROCm · CPU decoding**. This happens automatically with the same
installed model files. Selecting **CPU** runs all stages on the CPU. See the
[stem workflow](stem-workflow.md) for DeFormer device selection.

## Planning a Windows installation

The desktop installer includes the provider scripts and UI. Each local model
and its Python runtime are installed on demand. The Windows standalone installer
is budgeted at **275–300 MB** based on the earlier 275.90 MB candidate. A signed
installer containing the new voice support has yet to be measured.

| Feature | Hardware baseline or qualification target | SSD planning allowance |
|---|---|---|
| Six-stem separation | 8 GiB detected RAM and multicore CPU. GPU optional. | 2.00 GB installed on CPU or 6.16 GB on CUDA. Add 2.34 GB of work space for five minutes of 44.1 kHz audio. |
| ACE-Step 1.5 XL Turbo | Original on Apple silicon requires macOS 14 or later and 16 GiB unified memory. CUDA and ROCm require 16 GiB RAM and 8 GiB GPU memory. INT8 requires CUDA. | 11.11 GB Original or 6.94 GB INT8 model. Allow roughly 29 GB free for Original setup and offload. |
| Stable Audio 3 Medium | 16 GiB RAM and 8 GiB GPU is an entry test target. A 195-second Windows render used 32/16 GiB. | 5.21 GB Original or 3.76 GB INT8 model. Preparing Original can retain 10.44 GB in sources. Allow roughly 27 GB free. |
| MiniMax Music 3 | Smallest Windows configuration with a recorded full run in the sizing audit was 32 GiB RAM and 16 GiB NVIDIA VRAM. | 28.52 GB Original or 20.76 GB INT8 model. Separate sources and offload can bring working space to roughly 91 GB for Original. |
| Studio A and Studio B stock voices | CPU and 64-bit Python 3.10 or later. | Allow 64 MiB free for the optional eSpeak NG pack. The download is about 10 MB. |
| Qwen own voice and optional speech tools | Windows CPU with 16 GiB RAM. Allow 24 GiB for VoiceDesign. | 3.86 GB for Qwen cloning including its runtime. All speech design, ASR and translation components totalled 9.45 GB before asset sharing. |
| IndicF5 and BanglaBox | Windows x64 with 64-bit Python 3.10/3.11. Both ran on a Ryzen 9 7900X, 32 GB RAM and RTX 4080. 16 GiB RAM on CPU remains a qualification target. | The measured CUDA packs use 7.23 GB for IndicF5 and 8.71 GB for BanglaBox, totalling 15.93 GB before rounding. Together with the 9.45 GB legacy speech suite, plan for about 25.4 GB installed with CUDA. The CPU estimate is 18.4-22.4 GB for the full suite. Allow 30-40 GB free for CPU setup or 40-50 GB for CUDA setup. |

Storage uses decimal GB. The three music engines can share some runtime files.
On a 32 GiB Windows machine, a separate Qwen CPU worker peaked at 5.95 GB
working set during an English synthetic-reference check. Sampled private memory
for the process tree peaked at 7.85 GB. A short line took 20.53 seconds cold
and 6.17 seconds with the model and speaker conditioning already loaded. These
measurements cover Qwen and the tested lines. The
[IndicF5 and BanglaBox qualification results](speech-synthesis.md#local-indicf5-qualification-on-december-10-2026)
give timings and memory usage for local Hindi and Bengali renders.

Across the app, stems, all speech packs using CUDA, and the three music engines,
allow **160 GB free** for one variant of each music model or **200 GB free**
for both Original and INT8. These estimates include setup/cache and offload
headroom. Keep additional space for project recordings, stems and exports.
See [music qualification](ai-optimization-qualification-2026-11-06.md) and
[voice pack setup and testing](speech-synthesis.md#record-your-voice-for-hindi-or-bengali-speech).

## Windows audio generation update

In the December 18 development checkout, new Stable Audio and MiniMax setups
use a shared Windows environment under `diffusers-audio-runtime/win-v2`.
An existing Original installation can use **Update audio generation runtime**
in **AI Tools Setup** without downloading the models again. Setup builds the
environment alongside the existing Python and checks dependencies, wheel
provenance, the Torch backend and pipeline imports before activating it.
Keep the base Python directory in place. The virtual environment relies on it.
If dependency setup fails, retry after checking free space and the install log.
The previous installation remains usable. Repeating a seed can produce
different samples after the update.

## Mac audio generation recovery

The December 15, 2026 development checkout addresses [issue 41](https://github.com/sdevil7th/OpenStudio/issues/41).
With the previous installer a new environment could inherit Apple's Python
3.9.6. Upgrading pip left the interpreter unchanged. Subsequent attempts kept
selecting that environment even after Python 3.12 was on the search path.

Open **AI Tools Setup** with the toolbar's **AI** button. Select MiniMax Music 3
or Stable Audio 3 Medium, Original. **Repair audio generation runtime** verifies
the existing model layout and changes only the shared runtime. **Retry setup**
for a missing model still requires consent and the usual access check. Explicit
imports retain their source. Avoid full reset for a Python compatibility error.

New installs require native Apple Silicon on macOS 14 or later. Reserve 2 GiB
for the runtime plus separate model space. The compressed standalone Python
3.11.15 archive is 20,082,612 bytes. The pinned dependencies, including the
Diffusers source archive, add 148,311,616 bytes before extraction. These are
on-demand downloads. The app includes the recipe and probe.

Under `~/Library/Application Support/OpenStudio/diffusers-audio-runtime`,
`setup-cache` holds resumable downloads and verified packages. Legacy flat
environments with CPython 3.10 through 3.12 can pass the offline probe. A
ready marker alone is insufficient. The installer holds a process lock while
building a private slot, checks packages and pipeline imports and publishes
`active.json` atomically. The standalone base stays beside its virtual
environment. Generation, preflight and setup share the verified interpreter.
Retry collects interrupted private candidates and leaves published slots alone.

See [the macOS regression procedure](../tests/issue41_macos/README.md) for the
v0.1.09 comparison, synthetic model files and the stop before weight downloads.

### Original models on Apple Metal

Runtime health and model capacity are separate checks. In the December 16
development checkout, Automatic recognizes the reviewed ACE-Step 1.5 XL Turbo
Original checkpoint on Apple Silicon with macOS 14 or later. It keeps BF16
weights, runs one component at a time and reads transformer layers from the
original files as needed. Keep the model volume connected throughout the job.
Unrecognized configurations retain the higher FP32 memory requirement.

For the converted Stable Audio 3 Medium snapshot with BF16 weights throughout,
Automatic can keep weights on Metal between takes. A tighter budget uses
component transfers. Hardware check estimates cold-start requirements. The
worker rechecks available memory and credits its own resident weights when
reusing a pipeline. Idle workers can release those weights. A long request
may still need more free unified memory than a short one.

Both models completed 195 seconds on a 16 GiB Mac mini in separate worker
tests. Other applications affected admission. See the [measurements and
limits](model-qualification-2026-12-16.md) before comparing runtimes.

MiniMax Music 3 Original on Metal currently loads the full FP32 model. The
tested snapshot requires about 43.7 GiB for the weights plus 3 GiB of
headroom. On a 16 GiB machine this remains a hardware limitation after a
successful runtime repair. Shortening lyrics or changing the seed cannot
reduce the size of those weights. The NVIDIA INT8 variant is unavailable on
Metal. See [Mac generation checks](../tests/issue41_macos/README.md#real-generation-on-apple-silicon).

## Generation setup and readiness

Item 22's initial workflow is in the November 12, 2026 working tree after
`e989f7af0371e445be88fe5af112bf433fc7d640`. Native model validation, managed
runtime slots, shared resource ownership, warm workers, memory planning and
request/journal recovery already existed and were inspected before this change.
This extends those paths; it does not introduce new models or execution policies.

Generation dialogs and AI Tools Setup show **Local AI readiness** for the selected
model and **Original / INT8** version. Device compatibility, runtime dependencies
and model files are separate checks. An installed stem tool or ACE model does not
make a different model ready. Explicit missing runtime/files prevent a ready
state even if an older aggregate flag says ready. Older ACE status formats keep
their existing fallback when no model-specific result is available. INT8 checks
its own files/runtime and requires CUDA; it does not require Original to remain
installed. Missing Original filenames can be expanded when reported by native code.

**Recheck local AI** is available in setup and generation dialogs. Setup checks
when opened. Status queries are serialized and polling is coalesced; a forced
check follows an in-flight cached read. A progress event or local operation
retires older replies. A status read times out after 15 seconds, leaves previously
known installation state intact and permits an explicit recheck. A failed read
does not prove setup stopped; its warning and last confirmed receipt time stay
visible. A successful response clears that transient warning. Checking and
cancelled/error results are not promoted to ready because another tool works.

Opening setup from a generation dialog or failed history attempt preserves the
model/version. Completion notifications and **Open progress** keep that context;
they do not switch an INT8 failure to Original or judge another model by ACE's
readiness. An open setup window stays open on success so its result can be reviewed
before **Continue**. Another active installation still takes precedence while it
owns the native installer.

The existing installer reports download bytes, reused cache, phases and elapsed
time. **Cancel Setup** disables while cancellation is pending. If confirmation
fails, setup remains active/unknown with a recheck warning rather than pretending
it stopped. **Retry selected setup** is explicit after a failed/cancelled selected
version. It revalidates cached files. A local import retry keeps its chosen folder
while that setup window remains open; closing/reopening requires selecting the
folder and accepting the model license again. A read token is cleared after a
successful start and is not saved with project generation requests. Retry may
need a token entered again. A rejected start is reported without inventing an
active install. Native resource checks remain authoritative.

Memory estimates remain advisory and separate from installed-file readiness.
Unknown memory stays unknown. Malformed reports become a recoverable unavailable
state. For a shortfall, close other GPU applications, shorten the request, or use
a supported lower-memory model/version. **Release idle AI memory** on a caution
report requests native release and rechecks the request; active work is protected
by native ownership. Setup's **Maintenance and diagnostics** contains memory
release, installer details, the existing stem repair and full reset controls.
**Open Install Log** remains available when a path is reported. Reset is the
existing full cleanup, not a routine retry. Optional execution choices retain
their existing device qualification and local-only persistence.

Generation failures show recovery guidance in both generation dialogs and
**AI Alternatives & History**. **Set up request model** opens the saved version.
Use existing same/new-seed history actions for an explicit new attempt, or resume
insertion when completed audio already exists. Previous attempts and candidates
remain retained. Cancelling before worker dispatch now prevents its launch;
after dispatch, cancellation remains bound to the returned request identity.
Sampling checkpoints, automatic retry loops and ranked batches are not provided.

Progress, readiness, memory estimates and successful builds do not establish
network/download reliability, device suitability, native WebView readiness or
subjective model output quality. Actual setup/download, model inference and
hardware/listening acceptance remain deferred. Broader speed/memory optimisation
still belongs to phase 1–8 after features 9–30. See [dated checks](testing.md#predictable-local-ai-setup-november-12-2026).
