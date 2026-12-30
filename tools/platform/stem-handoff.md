# Separate and review stems in Studio

Select a clip, then open **More edits → Audio to notes & stems**. The local and paired workflows use the selected region, up to three minutes. Trim or split longer clips first.

For the private installation, see the [the external SSD launcher, model versions and actual inference results](../../docs/platform/local-stem-qualification.md).

## On this device

Choose [**AI stems on this device**](../../docs/platform/on-device-stems.md) to open a permitted BS-RoFormer SW or noncommercial Meta DeFormer S or M checkpoint locally. BS runs with WebAssembly SIMD. DeFormer requires hardware WebGPU in a worker. Six groups are the default. Choose twelve tracks for separate DeFormer instruments. Keep Studio open and start with a few seconds. No checkpoint is bundled, saved in a project or transferred to the helper.

Choose **Separate harmonic & percussive**. A local worker splits sustained and transient material from mono or stereo audio. It uses median filtering of audio spectra with a linked stereo mask and overlapping windows. It requires no model, network access or desktop. Sounds can overlap in the two parts.

Choose [**Separate by note range · Basic Pitch**](../../frontend/web/transcribe/README.md#separate-a-note-range-locally) to isolate detected pitches and a selectable number of harmonics. This runs on the current device using the bundled model. Review the selected notes and the remainder before adding either part.

**Cancel job** stops the local worker or an in-progress file operation. It cannot retract a file already sent to a desktop. To interrupt inference there, press Ctrl+C in the helper terminal.

## Review either result

Use the play buttons to compare each part with the same source section at reduced volume. Move **Preview from** to audition a different eight-second excerpt of a long clip. The preview reads source audio before track processing. Select any subset, check the resulting space estimate and decide whether to mute the original selection. **Discard results** leaves the project alone. **Add selected tracks** inserts full-length parts aligned to the source in one undoable edit. The source stays available. Muting the original leaves neighboring clips audible.

## Desktop handoff by file

Export the exact clip as a Studio selection WAV. Move it to a trusted desktop by a method you control. Run the helper from this checkout, then open the resulting file on the same source selection in Studio. The exchange uses local files. There is no pairing service, web server, remote inference, installer or automatic model download.

Use a local filesystem with hard-link support. Space required beside the output depends on the duration, model and temporary stereo conversions. For a three-minute selection, allow the checkpoint size plus at least 1.5 GiB for BS-RoFormer SW, 2.2 GiB for grouped DeFormer or 2.6 GiB for its individual outputs. Allow separate space for an encrypted reply. The helper checks available space before launching the worker. Model runtimes may need more. Scratch files are private and created beside the destination. They are removed after success or ordinary failure. A forced process kill may leave a hidden .studio-stems- directory. Existing results are never overwritten. The destination contains audio. Treat it as private.

## Check an installed model before sending audio

Run a local inspection on the intended desktop. Replace the example folders with the trusted installed locations. The scratch folder is the destination for processor output. Use the private working folder for a paired job. On this Mac use the external SSD. Nothing needs to be exported from the phone for this check.

    python3 -B tools/platform/separate.py --check-all --scratch-dir /path/to/private
    python3 -B tools/platform/separate.py --check --model bs-roformer-sw --scratch-dir /path/to/private
    python3 -B tools/platform/separate.py --check --model deformer-m --deformer-adapter /path/to/scripts/deformer_adapter.py --scratch-dir /path/to/private

- Use `--check-all` to inspect BS-RoFormer SW, DeFormer S and DeFormer M in one pass. Each uses its own installation and runtime unless you supply a shared override. The checks run one at a time. A missing model does not hide a working one. With `--json`, look in `models` for each report. The top-level `checksPassed` and exit 0 require all three to pass. Choose a model explicitly for an actual job. Inspection never starts pairing or switches models.
- For an isolated installation, add `--models-dir /path/to/models --runtime-root /path/to/runtimes`. The models folder contains the three checkpoints and verified `deformer/` sources. The runtime directory contains two trusted Python environments, `bs` and `deformer`. The helper selects the executable within each environment's `bin` or Windows `Scripts` directory. Choose either this root or a single `--runtime-python` override. Do not select an interpreter supplied by a project or exchange file. Include `--individual` with DeFormer or `--check-all` to budget for twelve outputs.
- The adapter override is optional. The file helper looks for `tools/deformer_adapter.py` next to the desktop tools. On macOS it also checks `OpenStudio.app/Contents/Resources/scripts/deformer_adapter.py` in the user and system Applications folders. Only the exact revision pinned by the worker is selected automatically. To select another location, use `--deformer-adapter`. An invalid explicit path fails the check.
- Use `deformer-s` for the smaller model. Both DeFormer variants are for eligible noncommercial use only. This inspection grants no rights and refuses audio, output paths and rights confirmations. It finishes before any model is loaded.
- Add `--models-dir` and `--runtime-python` to inspect an explicit installation. The check reads the checkpoint in bounded blocks, verifies the matching digest and inspects pinned DeFormer code when given its trusted adapter. It checks for the BS configuration and catalog and validates the required separator distribution version. It starts the selected Python interpreter in isolated mode to read installed distribution metadata and checks that the local FFmpeg and FFprobe tools start. Use trusted local binaries only. It does not install anything or contact a provider.
- Add `--verify-runtime` to either inspection command for an offline library check. Once the basic checks pass, it creates a temporary private directory on the chosen volume, checks hard-link creation and runs the trusted interpreter there for up to 45 seconds. It passes four synthetic integers through PyTorch, NumPy and a PCM16 WAV in memory, then imports the BS separator or torchaudio for DeFormer. It redirects caches to scratch, restricts the environment and blocks Python network operations. Only use trusted installations. No checkpoint is loaded. The default inspection reads package metadata without importing those libraries.
- Add `--seconds 30` to budget for a 30-second selection. The default is 180 seconds. The estimate includes the checkpoint size when present. A missing checkpoint means that the estimate is incomplete. Without `--scratch-dir` the check inspects the current folder. Write access and available space are checked without creating a result. Without the extra check, hard links and native library loading are untested. Memory, accelerator support, throughput and separation quality always require real runs.
- For a machine-readable result, add `--json`. Version 1 reports `checksPassed`, `inferenceRun`, `model`, `seconds`, `scratchBytes`, `tracks`, `rights`, `runtimeVerified` and a `blockers` array. `runtimeVerified` is true only after the additional check succeeds. Each blocker identifies its component and a short message. The report omits local paths and account details. Exit 0 means these checks passed. Exit 1 means the installation or storage check found an issue. Invalid options return exit 2.

## BS-RoFormer SW

The helper requires FFmpeg and FFprobe on PATH and an installed OpenStudio audio-separator 0.41.1 runtime. Use the model-rights flag only for an authorized local checkpoint. No model rights are granted by this helper.

    python3 -B tools/platform/separate.py --input take.wav --output take.osstems --model bs-roformer-sw --model-rights

The default model folder is the desktop data root's models directory. The helper follows the active stem runtime marker, then tries the current interpreter if no managed runtime is present. Use --models-dir and --runtime-python to select an existing trusted installation. The worker verifies the SHA-256 from [the desktop policy](../stem_acceleration.py) before loading a private checkpoint snapshot. It uses the repository's configuration and [desktop separation implementation](../stem_separator.py). The source is converted to 44.1 kHz before inference and each stem is resampled to 48 kHz. At most two extra samples from rate conversion are trimmed from the end. A short render fails.

## Optional DeFormer trial

DeFormer by Meta · Noncommercial use only · [CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/) · [Project](https://github.com/facebookresearch/DeFormer)

    python3 -B tools/platform/separate.py --input take.wav --output take.osstems --model deformer-s --noncommercial --models-dir /path/to/installed/pack --deformer-adapter /path/to/installed/scripts/deformer_adapter.py

Use --model deformer-m for M. Confirm the intended use is eligible before passing --noncommercial. This trial requires an existing compatible desktop adapter, its trusted runtime, verified upstream source and matching deformer_s.pt or deformer_m.pt. By default the helper looks for the desktop HubModels/deformer-v1 pack in the OpenStudio data root, preserving the older models directory when it contains the requested checkpoint and the Hub pack does not. The default interpreter is inside the pack's env folder. An installed adapter with a different digest is rejected pending review. The checkout does not include the external adapter, code pack or model weights. The default output combines twelve categories into six groups. Guitar sums acoustic and electric guitar. Other sums wind, pitched percussion, keys, sitar, effects and strings. The original vocals, drums, bass and piano remain separate.

## Contract and checks

Studio exports the exact selected clip region as 48 kHz mono or stereo PCM16 WAV. The limit is three minutes. Studio checks that the chosen float32 sources fit the workspace budget, including retained audio and the extra original track when muting a clip that has neighbors. The workspace must fit within 32 tracks and 512 clips. Reviewing a result requires temporary storage for the full reply even when adding a subset. A three-minute stereo result has about 396 MiB of audio in six groups or 791 MiB in twelve tracks. A profile that cannot persist audio blobs can have a much smaller limit. Leave room on the device for the WAV, the result, saved versions and the session. Storage quota and available RAM vary by browser.

The helper checks the original PCM16 RIFF layout, snapshots it in bounded pages and rejects changes between validation and copying. Each job launches an isolated Python child with offline flags and a Python network audit guard. This assumes trusted installed dependencies and does not provide OS sandboxing. BS and short DeFormer jobs time out after one hour. For DeFormer inputs over 30 seconds, the limit increases by two minutes per additional second of audio, up to six hours. This deadline is a safety limit. Start with a short excerpt to assess actual speed. FFmpeg converts generated stems to temporary files in the private job directory. Python combines them page by page and writes each channel at its final position.

The result starts with an eight-byte ASCII signature, a little-endian uint32 JSON byte count and a UTF-8 manifest. The manifest records the version, model ID, source checksum data, original frame count and ordered stem names with channel counts. Each stereo stem stores the full left channel then the full right channel of little-endian float32 samples. The helper verifies rate, channels, duration, finite samples and the Studio amplitude bound.

- **OSSTEMS1** preserves compatibility for jobs up to 25 seconds. The manifest is at most 4 KiB and `source` is the SHA-256 hex digest of the complete WAV.
- **OSSTEMS2** covers longer selections. Earlier apps cannot read it. The manifest is at most 64 KiB and `source` lists SHA-256 hex digests of successive 1 MiB WAV pages, starting at the first RIFF byte. Each stem has a `pages` array of SHA-256 hex digests for 1 MiB pages starting separately on the left and right plane boundaries, left channel first. Each final partial page uses the exact remaining bytes without padding. The six stereo groups are ordered vocals, drums, bass, guitar, piano and other. Both formats additionally support the complete [twelve-track layout](#choose-six-groups-or-twelve-tracks) for DeFormer only, with exact names and order checked by the [reader](../../frontend/web/stems.ts).

Studio checks source matching, layout, page integrity when available, finite values and sample bounds before committing any tracks. A failed check or canceled read retains the original session. A successful handoff opens the review screen. Only the parts you select are added to the project. Checksums do not authenticate the sender. Use only trusted results.

    python3 -B -m unittest discover -s tools/platform -p test_separate.py -v
    python3 -B -m unittest discover -s tools/platform -p test_stem_readiness.py -v
    node tools/platform/check_stems.mjs
    npm --prefix frontend run test:web -- web/stems.test.ts web/transcribe/separate.test.ts

Use `node tools/platform/check_stems.mjs --full` for both six-group and twelve-track three-minute synthetic stereo tests with Node 24. Set `TMPDIR` to a local QA directory with at least 3 GiB free for generated fixtures and scratch data. Python and Node use the same temporary volume. The check removes the temporary files after the run.

### Optional installed-model check

For a permitted private noncommercial DeFormer run, use a verified `frontend/dist-web` build, Node 24.2+, the three installed Playwright engines and your local Python and FFmpeg tools. Set `TMPDIR` to a private directory with adequate free space. Use your actual local paths.

    node tools/platform/check_local_model.mjs --model deformer-s --noncommercial --individual \
      --models-dir /path/to/models --runtime-root /path/to/runtimes \
      --deformer-adapter /path/to/deformer_adapter.py

For DeFormer M change the model to `deformer-m`. For an authorized BS-RoFormer SW test use `--model bs-roformer-sw --model-rights` in place of the DeFormer flags and omit the adapter path. These confirmations require permission for the intended use. The test creates an isolated synthetic selection, runs one real local separation and checks the encrypted reply, Undo, Redo and reopening in each engine. It deletes its temporary job at exit.

To exercise a twelve-track restore with simulated providers, run `OPENSTUDIO_CHECK_STEM_SYNC=1 node --test tools/platform/check_direct.test.mjs`. This uses synthetic output with independently weighted parts and checks the restored PCM. No model or provider login is needed. Expect several minutes with normal client request limits.

## Earlier synthetic checks

The local separator tests cover tone and impulse routing, channel polarity, reconstruction, page seams and fractional final pages. The browser checks exercise cancellation, audition controls, selective insertion, Undo, Redo and reload across Chromium, WebKit and Firefox. Chromium also ran offline after service worker installation. These synthetic checks do not establish subjective audio quality or mobile hardware performance.

On 27 December 2026, the initial nine Python cases and 4,801-frame OSSTEMS1 handoff passed. An earlier preflight with invalid dummy checkpoints rejected both DeFormer variants in the installed adapter and stopped BS-RoFormer at the missing runtime.

The extended suite passed 11 Python and four web tests. These covered real FFmpeg conversion, plane and page order, float WAV input, cancellation, finite-value corruption, wrong-source rejection, duration, routing, rights guards and cleanup. Both OSSTEMS1 and OSSTEMS2 passed the compact cross-language fixture. The full run used an 8,640,000-frame synthetic stereo source at timeline frame 17. The WAV was 34,560,044 bytes and the OSSTEMS2 return was 414,749,072 bytes. After deleting the return file, the Node harness read every one of the 103,680,000 channel samples from the six independently imported stereo tracks and checked the expected levels. Largest observed Blob array-buffer read was 1 MiB. This measures individual reads only.

Those checks used synthetic worker outputs. The [later private qualification](../../docs/platform/local-stem-qualification.md) covers the installed models and the additional twelve-track test. Listening quality, peak RAM usage and large-file transfer between physical devices remain unverified.

## Choose six groups or twelve tracks

BS-RoFormer SW produces six stereo groups. For DeFormer S or M the default is also six. To keep all twelve, append `--individual` to the DeFormer command for either a WAV job or a paired job. The helper returns vocals, drums, bass, piano, acoustic guitar, electric guitar, wind, pitched percussion, keys, sitar, sound effects and strings. The individual layout requires client `d035a5b` or later on the development branch. Choose six groups for earlier readers.

In Studio, open **Pair a desktop for one encrypted job → Desktop command for**, choose a DeFormer model, then set **DeFormer output on desktop** before creating the code. This changes the example command. The command actually run on the desktop determines the layout. If using a local launcher, make the same choice there. The reply includes all outputs in that layout. Use **Clear**, select the parts you want and press **Preview selected parts**. **Add selected tracks** commits them together. Undo restores the prior selection. Review free space on both devices before sending.

## One-time encrypted exchange

Use this when the handoff crosses devices. It works through ordinary file pickers and requires no server. Both computers must be trusted. Check the model, scratch space and runtime requirements above first. Use Node 24.2 or later on desktop with the source checkout. Create an exchange folder for encrypted files and a separate private scratch directory outside sync. On the Mac use the external SSD for both. Use only a checkpoint you have permission to run.

    node tools/platform/pair.mjs --exchange ./exchange --scratch ./private --model bs-roformer-sw --model-rights

The installed runtime options above are available. For eligible DeFormer use, select deformer-s or deformer-m and pass --noncommercial. Use --deformer-adapter only for an explicit local adapter location. DeFormer by Meta is for noncommercial use only under [CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/).

The receiver first runs a local readiness check including `--verify-runtime`. It checks the available local exchange storage before asking for approval and again before returning a file. A sync provider may impose a smaller remote quota. Existing or conflicting replies stop delivery. File processing also repeats this check before copying the source to scratch. A missing runtime, model, pinned source file or required tool stops the exchange before Studio offers a code. This initial check uses a one-second minimum space estimate. Run the duration-specific check above to budget for longer jobs. Processing rechecks the actual duration, space and installed files before staging audio.

1. The desktop terminal displays a fresh secret. Enter it on the originating device in **More edits → Audio to notes & stems → Pair a desktop for one encrypted job**. Keep it private and separate from the files. Anyone with the code can read or generate files for that job. This authenticates possession of the code. It does not verify the identity of a person or computer.
2. Review the destination and model. Confirm the noncommercial restriction where applicable. Approve the selection. Save the encrypted .osjob to the exchange directory or move it there unchanged. Do not share a whole project. Only the original source selection is included, before track processing.
3. Once the copy is complete, press Enter in the private terminal. Check duration and channel count and explicitly type PROCESS to approve. A fresh code is required for every invocation. The 15-minute approval deadline is measured on the desktop. The worker uses only the operator's local paths and takes no command or URL from a file. Ctrl+C cancels work before delivery. The helper finishes the encrypted reply in private scratch storage and creates the completed file by hard link when supported. A different drive can require a separate exclusive copy. Wait for confirmation before opening or moving it. Cancellation cannot retract a delivery that has already begun. An abrupt kill can leave a studio-job- scratch directory. After interruption, check for private audio and discard incomplete files.
4. Return the completed .osreply to the device. Choose **Open encrypted reply** on the same source, re-entering the same code if the screen closed. The importer checks model, source fingerprint, frame count, available space, groups and sample validity. Preview and select parts, then choose **Add selected tracks**. One Undo restores the prior session. Closing the panel clears the code in Studio. Delete both encrypted files when finished and clear sensitive terminal scrollback. Delivered files cannot be recalled or remotely erased. If you lose the code, start again.

The shared Web Crypto file envelope is used in both directions. Its authenticated contents include a job identifier, direction and model. There is no network listener, background polling, pairing account or public model service. A folder provider chosen by the user may keep copies and expose file length, timestamps and random names. Never log the one-time code. The encrypted file is independent of the existing plain WAV handoff.

Run `node --test tools/platform/pair.test.mjs` and the web pair.spec.ts suite. The tests use generated PCM and synthetic groups. They verify transfer, cancellation, tampering, mismatched content and insertion without asserting actual inference.

## 28 December 2026 · Earlier offline readiness checks before installation

Added local diagnostics for BS-RoFormer SW, DeFormer S and DeFormer M and support for the desktop HubModels pack layout. The processing path checks the trusted interpreter and required distribution metadata before staging audio or resampling it. The worker independently verifies the model and adapter before inference. The [readiness tests](test_stem_readiness.py) use synthetic files with distinct digest and package conditions. The [interchange tests](test_separate.py) retain the original source, rights, conversion and publication checks.

- **pass** · 19 Python tests, four Node pairing tests and the compact cross-language synthetic stem checks. Existing FFmpeg and FFprobe started successfully. The desktop adapter matched the worker's expected revision in a metadata-only check.
- **fail** · At this earlier checkpoint the default local BS-RoFormer SW installation lacked the matching checkpoint and compatible distribution set. Both DeFormer variants lacked the installed checkpoint, source pack and runtime. Checks reported these missing prerequisites, including the adapter requirement where no adapter was supplied. No installation was attempted.
- **not_asserted** · Actual inference, separation quality, mobile hardware and physical transfers. No media was read for the readiness checks. No network, provider account, model download or license acceptance was needed.
- Evidence lives on the external SSD under `Developer/Builds/OpenStudio/platform-qa/parity-053d6a4/midi` in `ready-*.json`, `sep-check.log`, `handoff.log` and `pair.log`.
