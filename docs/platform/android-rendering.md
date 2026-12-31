# Local Android rendering

31 December 2026 · Development branch · [Editor checklist](editor-delivery.md#99-workflow-checklist)

## ACE-Step on Android

Open **Session options → On-device & desktop renders → Instrumental · ACE-Step**. On a supported ARM64 build, choose **Install or replace local model files**. Download these three files separately from [the pinned ACE-Step 1.5 GGUF snapshot](https://huggingface.co/Serveurperso/ACE-Step-1.5-GGUF/tree/666ac70204440867d8c01ba4b119cc79c95b370a). In Android Files long-press the first file, select the other two, then confirm. The app accepts only the pinned sizes and hashes. The private copy uses 2.57 GB. Leave at least 3 GB free after downloading and keep Studio visible while importing.

- `Qwen3-Embedding-0.6B-Q8_0.gguf`
- `acestep-v15-turbo-Q4_K_M.gguf`
- `vae-BF16.gguf`

Enter an original instrumental description, duration, BPM and optional seed. Start with ten seconds. **Generate on this device** renders locally. Preview and insert before dismissing the sheet. A saved request, generated file and inserted track are different things. The scratch WAV and prompt are temporary. Normal project storage and any previously enabled sync apply after insertion. **Remove model files** removes only the private model copies after confirmation. It leaves tracks, downloads and projects in place.

The phone uses a quantized ACE-Step 1.5 Turbo diffusion model, the Qwen text encoder and the VAE. It does not use a remote service, an extra language-model pass or uploaded audio. The [desktop handoff](../../tools/platform/text-handoff.md) still targets XL Turbo. Results can differ even with matching seeds. The independent WebGPU XL trial remains disabled. On Android 10+ the local engine stops at moderate thermal pressure. Cancel or leaving the editor also stops the render. No costs, accounts or model downloads are initiated by the app.

## Optional engine build

Use Python 3.12+, the Android SDK in the Android build guide and a dedicated work directory on the build volume. Run `python3 tools/platform/android_ace.py "$work"` from the checkout, then add `-PstudioAcePack="$work/pack"` to the Android Gradle command. Use `--ace` with the APK verifier. The script downloads and verifies pinned source archives for [acestep.cpp](https://github.com/ServeurpersoCom/acestep.cpp/tree/dea01b490beb0a58dfd6d4b8d37bfb8392236176) and the corresponding GGML submodule. It builds only the CLI and dependencies, limits CPU concurrency and priority, and terminates synthesis if the parent exits. License notices ship with the engine. No weights are packaged. Builds without the pack retain desktop handoff. Android 9+ ARM64 is required for the optional runner.

## Device evidence

- **61 · DeFormer S** — The isolated V2309 reached review with all twelve outputs from one synthetic second padded to a four-second model window. Insert, Undo, Redo and a second Undo succeeded. The first optimized build sampled 07:29 elapsed to review, with light thermal pressure and a final battery temperature reading of 36.8 °C. The old harness stopped at 16% at the first light warning after 160 seconds. These different stop conditions prevent a whole-job speed ratio. Timing is diagnostic_only. No claim for a full song, sustained use, M on the phone, or listening quality. The later preflight and reply-ID changes have separate coverage.
