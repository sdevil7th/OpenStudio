# ACE Music V1 Flash implementation plan

16 December 2026 · development checkout

## Product decisions

Keep ACE-Step 1.5 XL Turbo as the default, with its saved IDs and clip editing
tools intact. Offer Flash as an optional AI Track model for original songs. Use
the [official local service](https://github.com/ACE-Music/ACE-Music-V1-Flash/blob/main/docs/API.md)
so OpenStudio can use the same installation as ACE Music without repackaging
its weights or changing its precision. The service owns its library and GPU
settings. Show that boundary before submitting a song.

## Work order and acceptance

1. **Connection and consent.** Show Flash in setup with official installation,
   license, usage policy, model selection and retry instructions. Check the
   local identity, loaded model and readiness on demand. Never change another
   service's settings, accept its terms silently or fall back to XL. Distinguish
   offline, warming, wrong model, busy and ready states.
2. **Song editor.** Use the existing model selector and AI track editor. Start
   with Instrumental or Lyrics + Style, description, duration and lyrics where
   relevant. Keep seed, language, musical direction and optional generated or
   supplied ABC notation within reach. Hide inapplicable variants and diffusion
   knobs. Preserve edits, project recall, keyboard navigation and Undo.
3. **Rendering.** Recheck on submission. Restrict the adapter to loopback,
   validate requests, follow the owned session's stage and sample events, expose
   an early audition when available and allow cancellation. Publish a validated
   finished 48 kHz stereo file atomically. Use existing resource arbitration,
   history, insertion and Undo. Never insert a partial or stopped take.
4. **Verification.** Exercise the official runtime where it is available.
   Independently test the HTTP contract with a loopback fixture including wrong
   identity, invalid input, service errors, cancellation and corrupt output.
   Check the actual packaged bridge, setup, progress, compact layouts, project
   state, old models and build artifacts. Record fixture and model results
   separately. Keep any listening and cross-platform claims scoped to evidence.
5. **Handoff.** Update the app and development guide, linked attribution and
   release caveats. Keep publication with the owner. Revisit default selection
   after matched listening and speed tests. An interactive score editor, audio
   uploads for covers and replacement of XL clip operations are separate
   features that require their own source and rights handling.

## Implemented in the development checkout

Follow the [AI track walkthrough](USER_MANUAL.md#182-ai-tracks). OpenStudio
can manage a local [ACE Music](https://acemusic.ai) installation directly.
The Windows test used
the [official 0.3.0 CLI](https://github.com/ACE-Music/ACE-Music-V1-Flash/releases/tag/v0.3.0)
and [this model snapshot](https://huggingface.co/ACE-Music/ACE-Music-V1-Flash/tree/24af681c6be59f85cca8213a898de2e0b854ea04).
Review the [Community License and Acceptable Use Policy](https://huggingface.co/ACE-Music/ACE-Music-V1-Flash/blob/main/LICENSE)
before use. OpenStudio ships the installer, supervisor and connector. It
fetches the optional service and model after consent. Confirm the linked credit
and applicable terms again for each distribution channel before publishing.

### Managed setup and lifetime

1. Choose **AI** at the top right and select **ACE Music V1 Flash** in
   **AI Tools Setup**. In the development checkout after `b553971`, the
   **Open AI Tools Setup** button in the generation window takes you to the
   same Flash settings. Use **Choose folder** to point to a
   dedicated `ACE-Music` folder or its parent. Discovery also checks siblings
   of the app's existing model and runtime folders. Only a native folder picker
   can change this location. A project cannot select an executable.
2. After accepting the terms, choose **Install and start**. Use **Use existing
   installation** to verify a compatible pack. Setup checks space, the official
   CLI, uv, runtime and GPU, verifies the pinned model hashes, and resumes
   interrupted downloads. Keep this directory private. Use **Retry setup**
   after cancelling. A clean install needs about 25 GB free. On Linux with
   AMD ROCm, allow 34 GB, or 39 GB for gfx1151. Leave extra room for songs.
3. The connector uses an existing OpenStudio Python runtime when available.
   On Windows x64, the fallback is the verified [Python 3.14.11 embedded
   package](https://www.python.org/downloads/release/python-31411/) in the app
   data folder. It does not change system Python. The separate ACE Music model
   environment and large caches live on the selected drive.
4. **Generate** starts an installed service after a refused loopback connection.
   **Start Flash** preloads it. OpenStudio keeps the service warm until **Stop
   Flash**, **Release idle AI memory**, another model taking the GPU, ten minutes
   without a job, or app exit. A GPU initialization already in flight can
   delay cancellation. The app retains ownership while the worker exits.
5. An existing compatible external server can still handle requests. OpenStudio
   neither acquires it nor offers to stop it. The Windows supervisor checks the
   connected socket's owner and idle state before requesting a shutdown.
   Keep the official app closed when repairing its installation.

The Python 3.10+ connector uses only the standard library. It contacts
`127.0.0.1:23765` directly. If the service selected another port, read it with
`acemusic ps` and set `OPENSTUDIO_ACE_MUSIC_PORT` to that port (23765 through
23784) before starting OpenStudio. The connector does not scan, follow
redirects or use proxies. Use a trusted local installation. Identity and model
checks prevent accidental mismatches but cannot authenticate another local
process. The connection probe sends no lyrics. License acceptance is local
to the app profile and is excluded from projects.

Generation submits the song once. ACE Music retains its own song, prompt,
lyrics and score. Its local logs can include prompt excerpts. Projects and
recovery data also retain generation settings. Treat all of these as private.
The adapter reports progress for the current stage. On systems that compose
the song before rendering audio, the first section can finish while the model
is still writing music. The growing token count shows that work is continuing.
It cannot predict time remaining. The app offers a short preview when the
first audio is available. Only validated, complete stereo PCM24 files are published.
Cancel targets the owned song. The adapter waits up to two minutes for
confirmation because staged execution may finish loading a model before the
service can stop. Closing OpenStudio bounds the connector wait separately.
The external service remains under the user's control.

### Linux shared GPU memory

On the EVO X2, the [Flash 0.3.0 hardware report](https://github.com/ACE-Music/ACE-Music-V1-Flash/blob/v0.3.0/src/crates/acemusic/src/hardware.rs)
counts 2 GiB of dedicated VRAM. Its [planner](https://github.com/ACE-Music/ACE-Music-V1-Flash/blob/v0.3.0/src/crates/acemusic/src/plan.rs)
requires 3.5 GiB for its smallest configuration. A single Linux x86-64
AMD GPU identified as gfx1151 by the kernel can proceed to a real device
test even if that estimate is low. Other GPU configurations keep the
official planner.

**Install and start** prepares the official Flash 0.3.0 Python workers,
PyTorch 2.14 with bundled ROCm 7.2 and Triton in the selected folder.
OpenStudio uses the CLI's [external Python option](https://github.com/ACE-Music/ACE-Music-V1-Flash/blob/v0.3.0/src/crates/acemusic/src/runtime.rs)
and runs the Transformers language model and the diffusion transformer
(DiT) on the GPU in sequence. The machine needs a working AMD kernel driver and
permission to use the GPU. Setup leaves system libraries alone.

The CLI uses a single device setting for the DiT and the final audio decoder.
On the EVO X2, MIOpen kernel selection for the decoder caused an AMDGPU
timeout and reset during warm-up. The gfx1151 worker selects MIOpen's
[FAST mode](https://rocm.docs.amd.com/_/downloads/MIOpen/en/docs-7.2.1/pdf/#page=83)
and runs just the final float32 stereo decoder on the CPU. Setup verifies
the original worker hash, adapts the decoder device in a fresh private
copy, then checks the resulting hash before use. A previously cached
package or standalone ACE Music installation stays unchanged.

Before downloading the model and on cold starts, OpenStudio checks free
HIP memory and available system RAM separately against the audio weights.
Both refer to the same physical memory. It also runs a BF16 calculation
on the GPU. Close other jobs and retry if memory is temporarily low.
Activations and longer songs may need additional memory. When repairing
an installation, setup tests the replacement before switching to it.

#### EVO X2 verification on 27 December 2026

The Linux Debug build on Ubuntu 26.04 saw a Radeon 8060S with a 97.66 GiB
HIP pool. The first AI Tools Setup run downloaded all 21 model files
(10,554,656,117 bytes). The final private runtime used those verified
files with PyTorch 2.14.0+rocm7.2 and HIP 7.2.53211. The PyTorch download
also resumed successfully from a partial file. The preliminary lightweight
wheel used host libraries, so the final installer uses bundled libraries.

Two starts with CPU decoding reached Ready in 268 and 263 seconds after
setup. The AI Track editor generated a 12-second instrumental with seed
271226 in 82.3 seconds from **Generate** through insertion. The result was
576,000 stereo frames of 48 kHz PCM24 at project time 0:03. Undo, Redo,
save and service shutdown passed. The GPU processes used the private HIP
library and AMD kernel device. No further GPU resets appeared in the kernel
log in these runs.

On 27 December 2026, a fresh, isolated profile on this same EVO X2 downloaded
the runtime and weights through **AI Tools Setup** in 792.1 seconds. Startup
took another 273.1 seconds. The AI track used English lyrics, automatic score
generation, 118 BPM, seed 271226 and a 188-second target. The vocal song took
1,166.4 seconds from **Generate** through insertion and produced 8,979,840
stereo frames (187.08 seconds, 48 kHz PCM24). Undo, Redo, save, reopening and
the copied WAV checksum passed. The last line repeated and its final word was
hard to hear. These are individual observations on one host. Longer songs,
other drivers and subjective quality remain unqualified.

The later progress display change was checked by replaying the captured events.
The service omits live progress snapshots from the event log, so a separate
regression case supplied the completed first-section counter.

## Windows qualification with a separately started service on 16 December 2026

The local RTX 4080 (16 GB) ran the original BF16 language weights, staged
execution and a float32 decoder. The verified model set occupied 10.55 GB.
The separate installation including runtime and caches measured 15.54 GB
before the extended song tests. Cold startup took 234.9 seconds and one
subsequent launch took 82.14 seconds. The table starts at Generate, after
startup, and ends at insertion in the packaged Debug WebView2 app. Preview
is the first observation of the button. These are single runs, including
different worker residency states and polling overhead.

| Song | Requested | WAV | Preview available | On timeline |
| --- | ---: | ---: | ---: | ---: |
| Short Hindi verse | 12 s | 12.00 s | Unobserved | 63.26 s |
| Hindi, Devanagari | 35 s | 34.60 s | 73.06 s | 80.82 s |
| Hindi, Latin letters | 35 s | 34.32 s | 68.78 s | 75.37 s |
| Hindi, Devanagari with score composition | 35 s | 34.04 s | 69.35 s | 75.41 s |
| Hindi, Latin letters with score composition | 35 s | 34.08 s | 71.02 s | 77.61 s |
| English, composed score | 40 s | 39.20 s | 38.25 s | 44.87 s |
| English, supplied score transposed +2 | 40 s | 39.40 s | 44.77 s | 51.32 s |
| Acoustic instrumental | 16 s | 16.00 s | 66.34 s | 67.81 s |

- **pass** — Eight real JUCE bridge takes plus a separate eight-second
  direct service check decoded independently with FFprobe and FFmpeg.
  All nine WAVs contained finite, nonzero, 48 kHz stereo PCM24. All eight
  app runs inserted at three seconds, passed Undo, Redo and save, and
  matched decoded duration to the clip and reported frame count. The English
  supplied score was the prior generated ABC. ACE Music recorded the
  transposition from C to D major. Fresh offline processes reopened the
  34.32 and 34.08 second projects with one clip each, matching history and
  saved settings. No consent was inherited.
- **pass after repair** — A real stop during a 39.78 second language model
  load initially exceeded the five-second confirmation window. The service
  later reported stopped. After extending the bounded asynchronous wait, a
  second run with a 49.09 second load confirmed cancellation 45.61 seconds
  after the click. No clip appeared. A separate test covers late completion
  during Stop and retention of that file for history.
- **fail** — The short Hindi take contained humming instead of the requested
  line. In the longer Devanagari take without score composition the verse
  repeated and the chorus was missing. Composing a score brought back the
  chorus but several words still differed. The English lyrics started about
  eight seconds in despite a request to start on beat one.
- **diagnostic_only** — Listening to audition encodes of the eight app WAVs
  suggested the best lyric coverage in the Latin-letter Hindi take with
  score composition on. All four 35-second requests shared Hindi, seed 321,
  100 BPM and the same description. Each pair changed only spelling or the
  composition toggle. The editor offers guidance and preserves the user's
  choices. Timing and listening observations generalize to no other seed or
  hardware without additional checks.
- **not_asserted** — Listener approval, exact sung pitch or timing, physical
  speaker output and latency, other platforms, compatibility with future
  services, and a quality or speed advantage over XL Turbo. The isolated UI
  review had no audio device. Playing a preview in that harness does not
  certify an audible hardware path.

## Windows managed service qualification on 16 December 2026

Packaged WebView2, the production JUCE bridge and the official local model ran
on the same RTX 4080. The private test profiles used offline DAW audio. A
separate HTTP fixture tested external ownership. No fixture supplied the
three managed WAVs. Local reports are under `E:/OpenStudio-QA/flash-managed`.

| Check | Result | Evidence |
| --- | --- | --- |
| Discover and adopt existing E: installation | pass | `adopt1` reached ready after 90.22 s and stopped in 1.68 s. The first test script incorrectly expected “installed” after Stop. The manager reported “stopped”. Subsequent tests confirmed Stop in the UI. |
| Cancel installation and retry | pass | `setupCancel1` and `setupRetry1` exercised real downloads of the CLI and uv. The first isolated warmup exceeded the review harness's 300 s watchdog. Its process tree retired on exit. |
| Resume in isolated profile | pass | With the longer review timeout, `setupRetry2` downloaded and verified the Windows Python connector, recovered missing model metadata, checked the GPU and model hashes, and reached ready 110.48 s after Install. Stop took 2.24 s. An independent runtime and existing immutable weights were staged to avoid another multi-GB download. |
| Generate from stopped state | pass | `song1`, `songFinal`, `songCheck` all inserted exactly one clip at 3 s, passed Undo, Redo and save, and released the service on app quit. |
| Cancel while loading | pass after repair | `songCancel1` inserted nothing but exceeded the original 14 s graceful shutdown limit. The supervisor now allows up to 180 s for startup cancellation, retaining the GPU reservation. In `songCancel2` the owned service stopped cleanly after about 27 s, with no clip. The next render succeeded. |
| Manual and idle memory release | pass | `release1` returned released, idle and no warm worker. In `idle1` the service entered stopping 600.72 s after ready and was stopped at 603.93 s, including polling delay. |
| Preserve external service | pass | `external1` had no Stop control. A direct stop request had no effect. The test service still answered after app exit. |

**pass** — FFprobe and FFmpeg independently decoded three 16.00 s stereo
PCM24 WAVs at 48 kHz, each with 768,000 finite samples per channel. Their
SHA-256 hashes all matched the previous standalone instrumental with the
same prompt and seed 238, `e4971d4695a8a30a08a4348765bc355dfb60f21bcd60f2c8db81783b60f507d2`.
The saved projects contained the matching settings and no license acceptance.

**diagnostic_only** — Generate to insertion took 146.69, 177.62 and 171.19
seconds including service startup. These three observations describe one
machine and one song. They do not establish a speed improvement.

**fail** — The original warmup cancellation and short harness timeout are
preserved above. Earlier lyric failures remain outside this lifecycle change.

**not_asserted** — A completely uncached installation on a clean OS, the
external graphical ACE Music app, native Linux and macOS operation,
cross-model quality, subjective approval and physical playback.

The managed build passed 519 native safety checks, 182 focused frontend tests,
14 Chromium workflows, and 68 Python tests with 26 subtests and one
platform-specific skip. The copied 186 web assets and 43 Python workers
matched their sources by SHA-256. The development website guide passed
type checking and scoped lint.

## Repeatable checks

Run `python -B -m pytest -q tests/test_ace_music_flash.py tests/test_ace_music_service.py tests/test_ace_music_install.py`
for installer, supervisor, HTTP contract and fault tests. In `frontend`, use
`npm test -- src/__tests__/aceFlashSong.test.ts src/__tests__/aceFlashService.test.ts`
and `npx playwright test e2e/ai-workflow-ui.spec.ts --project=chromium --timeout=90000`.
For synthetic desktop checks run `python tests/test_ace_music_flash.py --serve 23784`,
set the port override in the test process and use invented lyrics only.
The fixture returns a test tone and does not evaluate a model.

The earlier external-service run passed 27 adapter tests and 17 subtests, 175 related frontend
tests across 15 suites, 515 native safety checks and 11 Chromium workflow
tests. The first Chromium run timed out on cold navigation with the default
30-second limit. All 11 passed on the complete 90-second-limit rerun.
The packaged Windows fixture journey passed 22 checks, including compact
layout, invalid bars, preview interaction, cancellation, retry and history.
Separate checks covered an offline service and automatic recheck after
warming. One real run required the harness to close its owned app after
its 12-second teardown window. The subsequent offline recall and fixture
journey both exited normally. Debug packaging matched 186 web files and
41 Python workers by SHA-256. No release was built or published.
