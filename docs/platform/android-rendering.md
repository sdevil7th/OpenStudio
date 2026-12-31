# Local Android rendering

31 December 2026 · Development branch · [Editor checklist](editor-delivery.md#99-workflow-checklist)

## ACE-Step on Android

Open **Session options → On-device & desktop renders → Instrumental · ACE-Step**. On a supported ARM64 build, choose **Install or replace local model files**. Download these three files separately from [the pinned ACE-Step 1.5 GGUF snapshot](https://huggingface.co/Serveurperso/ACE-Step-1.5-GGUF/tree/666ac70204440867d8c01ba4b119cc79c95b370a). In Android Files long-press the first file, select the other two, then confirm. The app accepts only the pinned sizes and hashes. The private copy uses 2.57 GB. Leave at least 3 GB free after downloading and keep Studio visible while importing.

- `Qwen3-Embedding-0.6B-Q8_0.gguf`
- `acestep-v15-turbo-Q4_K_M.gguf`
- `vae-BF16.gguf`

Enter an original instrumental description, duration, BPM and optional seed. Start with ten seconds. **Generate on this device** renders locally. Preview and insert before dismissing the sheet. A saved request, generated file and inserted track are different things. The scratch WAV and prompt are temporary. Normal project storage and any previously enabled sync apply after insertion. **Remove model files** removes only the private model copies after confirmation. It leaves tracks, downloads and projects in place.

The phone uses a quantized ACE-Step 1.5 Turbo diffusion model, the Qwen text encoder and the VAE. It does not use a remote service, an extra language-model pass or uploaded audio. The [desktop handoff](../../tools/platform/text-handoff.md) still targets XL Turbo. Results can differ even with matching seeds. The independent WebGPU XL trial remains disabled. On Android 10+ the local engine stops at moderate thermal pressure. Cancel or leaving the editor also stops the render. No costs, accounts or model downloads are initiated by the app.

## Speech on Android

Open **Session options → On-device & desktop renders → Speech · Android or Mac**. Type up to 600 characters of plain text or use the cue at the playhead. For a line with a speaker, match the script language. Choose a language or leave all voices available. Select **Load Android voices**. Loading the list sends no text. Select the voice and speed, check the displayed default engine, then choose **Render speech on device**. Use an engine you trust. Android's separate text-to-speech service receives the text you ask it to render. Studio filters out voices that the engine marks as uninstalled or network-dependent. Studio cannot audit a third-party engine's network behavior.

Use **Preview returned audio** to check the result. Review the language and timing, choose whether to trim to the cue if applicable and select **Insert on new track**. Undo removes the narration. Changing the voice or speed resets approval. With no matching voice, try a different language or install offline speech data in Android settings and reload the list. No microphone, account, ACE-Step weights or paired Mac is needed. The optional encrypted Mac handoff keeps its own voice settings. Translation remains separate.

## Optional engine build

Use Python 3.12+, the Android SDK in the Android build guide and a dedicated work directory on the build volume. Run `python3 tools/platform/android_ace.py "$work"` from the checkout, then add `-PstudioAcePack="$work/pack"` to the Android Gradle command. Use `--ace` with the APK verifier. The script downloads and verifies pinned source archives for [acestep.cpp](https://github.com/ServeurpersoCom/acestep.cpp/tree/dea01b490beb0a58dfd6d4b8d37bfb8392236176) and the corresponding GGML submodule. It builds only the CLI and dependencies, limits CPU concurrency to two lower-priority threads, and terminates synthesis if the parent exits. License notices ship with the engine. The ARM64 entry point checks for dot-product and half-precision support before trying the optimized executable. Both prefer the allowed efficiency cluster when Android exposes the full CPU topology. They leave scheduling to Android if that information is incomplete. No weights are packaged. Builds without the pack retain desktop handoff. Android 9+ ARM64 is required for the optional runner.

## Device evidence

- **61 · DeFormer S** — The isolated V2309 reached review with all twelve outputs from one synthetic second padded to a four-second model window. Insert, Undo, Redo and a second Undo succeeded. The first optimized build sampled 07:29 elapsed to review, with light thermal pressure and a final battery temperature reading of 36.8 °C. The old harness stopped at 16% at the first light warning after 160 seconds. These different stop conditions prevent a whole-job speed ratio. Timing is diagnostic_only. No claim for a full song, sustained use, M on the phone, or listening quality. The later preflight and reply-ID changes have separate coverage.

- **65 · Instrumental** — The first two full attempts stopped at moderate pressure on the V2309. With CPU selection and the optimized executable verified at runtime, an original percussion description at 120 BPM and seed 0 returned 10.00 seconds in roughly 4 minutes 45 seconds. Both stored 48 kHz channels had 480,000 finite frames with nonzero levels. Insert, Undo, Redo and Undo passed. A later build adds fallback for partially readable CPU topology. Elapsed time and sample levels are diagnostic_only. Model checks were provisioned over USB in the isolated test app. The Android Files multi-select flow and longer durations need separate tests.
- **73 · Speech** — The V2309 offered 28 English entries. A synthetic sentence at 1.1× using an en-AU voice produced 128,384 mono frames at 48 kHz. The approval gate, insertion, stored audio, Undo, Redo and Undo passed. There was no horizontal overflow in the 420 × 892 CSS pixel review. This test used Android’s installed engine without granting the test editor Internet access. It did not independently inspect the engine's network traffic.
- The test app used a separate Android application ID. No customer material, account sessions or microphone were needed. Listening quality, intelligibility, exact musical tempo and equivalence to desktop XL are not_asserted.
