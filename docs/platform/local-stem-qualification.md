# Local stem separation on the external SSD

**28 December 2026 · Private development build `d035a5b` · Helper `eae6311`**

For direct browser and mobile processing in the newer private build, see [AI stems on this device](on-device-stems.md). This page covers the optional Mac helper.

The web and Android editors can open a selection, send one encrypted file to this Mac and review individual results. The model runs on the Mac. Studio on a phone can still [separate harmonic and percussive content or isolate a range of notes](../../tools/platform/stem-handoff.md#on-this-device) without a desktop.

## Use this installation

1. Mount the external SSD. In Finder open `Developer/Install/OpenStudio-QA/platform-stems/OpenStudio Stems.command`. It checks this disk's UUID and looks for at least 10 GiB of free space. Choose **1** for an offline inventory. No model is downloaded by the launcher.
2. Start a separate job with **2** for BS-RoFormer SW, **3** for DeFormer S or **4** for DeFormer M. Use a short selection initially. The launcher asks for the applicable permission confirmation each time. For DeFormer choose six groups or twelve separate tracks. For an older editor choose six.
3. In this private editor, select a clip, choose **More edits → Audio to notes & stems** and set the source range. For an eligible DeFormer job confirm noncommercial use under **Desktop helper & optional model**. Open **Pair a desktop for one encrypted job**. Use the code printed in the private terminal. Do not put the code in a project, shared folder or log.
4. Review the job, approve sending the selected audio and save the encrypted request. Copy it to the launcher's `exchange` folder, preserving the name. The files can move by a method you control. No public service or API account is needed. The one-time code identifies the model. The desktop command determines how many groups it sends.
5. Approve the request on the Mac within 15 minutes. Check the duration, channels and reply budget before typing `PROCESS`. Leave the helper open. DeFormer on this Mac uses the CPU and can take minutes even for a short clip. Ctrl+C cancels the desktop process. A browser cancellation cannot retract a file previously sent.
6. Copy the encrypted reply back to Studio. Keep the source and range unchanged. Choose **Open encrypted reply**, listen to each part and check track and disk capacity. Clear the list to pick a subset. **Add selected tracks** applies one undoable edit. The original is retained. After confirming the saved result, remove the two exchange files and clear the terminal scrollback.

The adjacent `private` folder is reserved for working files. Keep it out of sync folders. A forced exit may leave unfinished files. Inspect them before removal. The launcher and local environments are machine installations outside Git. They depend on this private worktree, its Node and FFmpeg tools and a compatible Mac Python installation. Recheck after moving or updating any of them.

## Installation evidence

| Component | Verified installation |
|---|---|
| Python environments | Python 3.12.13 in `Developer/Install/OpenStudio-QA/platform-stems/{bs,deformer}`. Both environments link to this Mac’s existing Python 3.12.13 interpreter. Separate site-packages keep the incompatible PyTorch versions apart. |
| BS-RoFormer SW | [Pinned checkpoint mirror](https://huggingface.co/lainlives/audio-separator-models/tree/3b39120409f3c2d50e9cc4c391f4169131e9d643), 699,412,152 bytes. SHA-256 matched [the desktop pin](../../tools/stem_acceleration.py). Torch and torchaudio 2.5.1, audio-separator 0.41.1, diffq 0.2.4 built locally. |
| DeFormer | [Meta checkpoints](https://huggingface.co/facebook/DeFormer/tree/5e8783ca563f997dc697bc10c0241a1e42d63ee7) of 184,163,829 and 610,106,807 bytes. [Pinned inference code](https://github.com/facebookresearch/DeFormer/tree/479901744958475bca09d0c1e52ae088752fb056) checked against the adapter, including all seven inference files. Torch and torchaudio 2.10.0. |
| Shared tools | NumPy 2.2.6, SoundFile 0.13.1, FFmpeg, FFprobe, Node 24.23.0. DeFormer adapter matched the [worker pin](../../tools/platform/worker.py). |
| Model storage | `Developer/Models/OpenStudio/web-mobile-stems-v1`. Runtime and model storage together used about 2.6 GiB. The package cache was separate. No checkpoints or external inference code in the public site, preview ZIP or APK. |

The BS test used the owner's private test confirmation. The [origin and licensing discussion](https://github.com/openmirlab/bs-roformer-infer/issues/3) leaves redistribution unresolved. [DeFormer by Meta](https://huggingface.co/facebook/DeFormer) is for [noncommercial use under CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/). The local installation retains the source license and README. No public weight distribution, hosted execution or release is authorized by this check.

## Private builds

The files are on the external SSD under `Developer/Builds/OpenStudio`. Both contain the same client. The separate helper can be updated without replacing the client.

| Build | File | SHA-256 |
|---|---|---|
| Web preview | `Web/d035a5b/OpenStudio-Web-preview-d035a5b.zip` | `478496da50a1ddad528a52ee5ae12091263be1f3d9e642d23a7218e8dda1390e` |
| Android private debug | `Android/d035a5b/OpenStudio-Android-pilot-d035a5b.apk` | `47f381940ba6b62e3c65b5da0efa4468985e2af43f772dcee3988b21315d6179` |

The private website draft is at `d7fb09f`. The APK and ZIP have not been published. The Android package includes the existing private pilot settings. No model or account access is required for local editing.

## Results

The input was synthetic test audio with no personal recordings. Each file result has a matching source digest, exact frame count, valid stereo planes and finite samples. The longer BS job crossed a 30-second processing boundary. Every page digest matched. The elapsed measurements include verification and packaging on a 16 GiB Apple silicon Mac with other work in progress.

| Model | Source at 48 kHz | Result | Elapsed · diagnostic_only |
|---|---|---|---|
| BS-RoFormer SW · MPS | 196,811 stereo frames | 6 groups · OSSTEMS1 | 17.69 s |
| BS-RoFormer SW · MPS | 1,488,011 stereo frames | 6 groups · OSSTEMS2 | 54.65 s |
| DeFormer S · CPU | 196,811 stereo frames | 6 groups · OSSTEMS1 | 139.38 s |
| DeFormer M · CPU | 109,883 mono frames | 6 groups · OSSTEMS1 | 187.73 s |

- **pass** · [Encrypted exchange](../../tools/platform/check_local_model.mjs) generated a 72,013-frame stereo sweep on a 360-pixel Chromium page and processed it once per model. Chromium, WebKit and Firefox opened the resulting files. Each engine added six BS tracks or twelve separate DeFormer tracks, undid and redid the edit and reopened the project. Both DeFormer results contained signal in all twelve tracks.
- **pass** · With the final staged delivery, all three installed models completed the same three-browser test again. Checks covered declining the prompt, interrupting the write, an existing destination and an exclusive copy for a simulated second volume.
- **pass** · At three minutes, a synthetic twelve-track OSSTEMS2 return occupied 829,495,851 bytes. The test removed the return and checked all 207,360,000 imported samples. Separately, two-profile restores with simulated Drive and Hugging Face passed on all three browser engines. Each restored session contained twelve tracks and a muted original. The exported PCM matched the synthetic source byte for byte.
- **diagnostic_only** · BS produced signal in two groups in the short tests and four in the longer test. Tones and noise do not contain all the instruments. These measurements provide no assessment of isolation, naturalness or comparative speed on real music.
- **not_asserted** · Listening quality, full-duration real-model jobs, physical transfer between devices, phone-native inference, a multi-day authenticated sync run, public capacity and launch readiness.

Evidence on the external SSD lives in `Developer/Builds/OpenStudio/platform-qa/separator-2650f36`. Key files include `launcher-final.json`, `outputs.json`, `*-freeze.txt`, `*-exchange.log`, `*-staged.log`, `full-stems.log` and `hashes`. See the [portable helper guide](../../tools/platform/stem-handoff.md) and [work log](work-log.md) for the file contract and test history.
