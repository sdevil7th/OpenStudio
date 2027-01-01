# Separate an audio clip on this device

**Private development build `929691c` · 28 December 2026**

OpenStudio can run three specific checkpoints in the web editor, the installed web app and the Android editor. The phone or tablet must provide the required browser features and enough free memory. There is no account, paid service or desktop requirement for this workflow. The app includes the inference code and small verification indexes. Bring your own permitted local checkpoint.

## Pick the smallest suitable job

| Original file | Runtime | Result | Limits |
|---|---|---|---|
| `BS-Roformer-SW.ckpt` · 699,412,152 bytes | WebAssembly SIMD in a worker | Vocals, drums, bass, guitar, piano and other | Private use with permission for the specific weights. No redistribution approval established. |
| `deformer_s.pt` · 184,163,829 bytes | Hardware WebGPU in a worker | Six groups or twelve tracks | [Meta DeFormer](https://huggingface.co/facebook/DeFormer) under [CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/). Noncommercial use only. |
| `deformer_m.pt` · 610,106,807 bytes | Hardware WebGPU in a worker | Same layouts as S | Same terms. Requires more GPU memory and time. Try S first. |

Twelve tracks give you vocals, drums, bass, piano, acoustic guitar, electric guitar, wind, pitched percussion, keys, sitar, sound effects and strings. The six-group DeFormer option combines the two guitars and puts the last six parts in **other**. The shared attention layers still process all twelve. The final decoder runs only for the requested parts, including each member of a selected group. These checkpoints are independent of Basic Pitch, the two-part signal processing option and the [optional desktop job](../../tools/platform/stem-handoff.md).

1. Select an editable audio clip. On a phone, open **More edits → Audio to notes & stems**. Set start and end within the clip, or use the loop or punch overlap. Choose the original or the rack print if available. The input omits track mixing, clip gain and fades.
2. Expand **AI stems on this device**. Select the model and output layout. The DeFormer check runs before you pick a file. A successful check means a worker obtained a GPU device. It cannot reserve all the memory needed for inference.
3. Select the exact file from local storage. The private Mac setup uses `/Volumes/External/Developer/Models/OpenStudio/web-mobile-stems-v1`. A browser cannot browse the Mac from a phone. Use a permitted copy already on the target device. Choosing a cloud-backed file in the system picker may trigger the provider's own download.
4. Confirm permission for BS-RoFormer or the noncommercial terms for DeFormer. To keep the file available after a successful job, enable **Reuse after separation until Studio reloads**. This keeps the selected File object only in the current Studio page. Reopening the tool requires fresh approval. **Forget file**, changing the model or reloading clears the reference. Forgetting never deletes the original file.
5. Start with a few seconds. Stay in the foreground. Studio requests a screen wake lock during processing where supported. Closing the panel or reloading interrupts the job. **Cancel job** stops the worker and leaves the project unchanged. A stopped analysis needs a fresh run.
6. Preview the original and individual parts before adding tracks. Pick only what you need, choose whether to mute the source interval, then use **Add selected tracks**. Undo and Redo act on the whole edit. Unselected parts and model bytes stay out of saved projects. If you enabled automatic sync, the resulting project audio can sync under the usual rules.

## Resource limits and recovery

On Android 10 or newer with the native thermal bridge, DeFormer checks temperature status before starting inference and after draining the GPU queue. Light thermal pressure adds cooling breaks. Moderate or higher pressure stops the current window. Let the device cool and retry. Only completed windows can be resumed. The standalone file check, older Android versions and ordinary browsers do not have this native temperature check.

- The selection limit is three minutes. Six stereo float tracks require 48 bytes per 48 kHz source frame and twelve need 96 bytes. At the limit these total about 396 and 791 MiB before the source, temporary buffers and workspace copies. The editor checks available storage when reported and checks track, clip and project capacity again for the selected parts.
- File size is a poor predictor of GPU usage. The twelve persistent DeFormer activation buffers alone can occupy about 759 MiB for S or 1,138 MiB for M, before skip connections, temporary tensors, model parameters and browser overhead. A mobile operating system may close the tab. Shortening a selection reduces output size and window count. It does not reduce DeFormer's fixed per-window memory requirement.
- A software adapter, a missing WebGPU worker or a storage buffer limit below 128 MiB prevents DeFormer. **Check again** retries detection. If unavailable, use BS-RoFormer with permission, local harmonic/percussive or note-range separation, or opt into the [paired helper](local-stem-qualification.md). Nothing switches to remote processing automatically.
- Long jobs can take hours and drain the battery. Physical iPhone, iPad, Android phone and Android tablet memory, heat, interruptions and listening checks remain open.

## Private qualification

| Test | Result |
|---|---|
| BS-RoFormer SW | Chromium, Firefox and WebKit on the Mac returned six parts. An offline Android 16 virtual phone also returned all six. In separate runs, adding all six or just vocals and piano survived Undo, Redo and restart. |
| DeFormer S and M | Both sizes produced results in Chromium and WebKit on the Mac. The Android phone emulator reported that the required hardware adapter was unavailable. |
| Full mix after sync | Two isolated profiles restored seven clips and reproduced the 96,000-frame mix through each provider fixture. No real account was used for this test. |
| Remaining checks | Test memory pressure, interruptions, screen lock, battery use, heat and repeated processing on physical Android phones and tablets, iPhone and iPad. Verify actual recordings by listening. |

**Timing diagnostic.** In the private WebKit run on the Mac, DeFormer M took about 268 seconds to return twelve parts from 16,383 project frames. Even this short excerpt requires a full four-second inference window. Checkpoint reading, compilation, GPU load and device memory all affect elapsed time. A successful WebGPU check cannot predict a useful processing speed.

## Implementation and reproduction

[Device code](../../frontend/web/deviceStems/) reads one requested page at a time. It verifies every 4 MiB page against the bundled index before inference, retains at most five pages in the weight cache, and verifies pages again on a cache miss. The client never unpickles a checkpoint, evaluates a model graph supplied by the user or passes checkpoint bytes to a code compiler. The kernel receives only approved float ranges. The cache limit excludes tensor copies, GPU allocations, audio buffers and browser file handles.

For each mono or stereo selection the worker resamples to 44.1 kHz, computes each model's centered spectrum and reconstructs stereo results. BS uses 163,840 project frames per full window. DeFormer uses 192,000. Half overlaps are blended on the 48 kHz project clock. Partial windows are padded and trimmed to the exact selection. Only complete, validated output reaches the existing review and edit path.

The normal test suite uses small synthetic tensors and needs no weights. For a private qualification, use the original verified files, the existing external cache settings and the local web build. Run only the commands for which you have permission. The two model flags below are explicit confirmations.

```sh
sh frontend/web/deviceStems/build.sh
python3 -I -B tools/platform/index_device_models.py "$models"
cd frontend
npm run build:web
npm run test:web
cd ..
node tools/platform/check_device_model.mjs --models-dir "$models" --browser chromium --model bs-roformer-sw --model-rights --frames 245761 --stepped
node tools/platform/check_device_model.mjs --models-dir "$models" --browser webkit --model deformer-s --noncommercial --individual
node tools/platform/check_device_model.mjs --models-dir "$models" --browser chromium --model deformer-m --noncommercial
```

Index regeneration uses the private PyTorch environment, pinned whole-file digests and weights-only loading. The build script uses Zig 0.14.1. Both steps are unnecessary for normal editor builds. The opt-in integration probe uses a generated stereo sweep, a verified loopback bundle, a fresh profile and no external fetches. See the [work log](work-log.md) for tested engines, reference differences, Android results and failed runs. These diagnostics do not rate musical quality.

### Numerical regression

The [kernel comparison](../../tools/platform/check_device_kernel.mjs) uses six small files kept outside Git on the private test disk. Their SHA-256 values pin the synthetic input and reference output for each model. Both use planar little-endian float32. A stereo sweep at 44.1 kHz occupies the first 14,033 frames. Silence pads BS to 16,384 frames and DeFormer to 176,400. The independent PyTorch reference was run on CPU in evaluation mode. The result uses native slot order with two planes per slot, before resampling, stereo grouping or editor gain.

Set `reference` to the private `platform-qa/device-8284e00` directory. The probe builds an isolated worker in memory, intercepts all browser requests locally and checks sample count, finiteness, relative RMS error and maximum absolute difference. The 0.001 thresholds catch implementation regressions on this input. They measure numerical agreement only. The editor does not read these fixtures.

```sh
node tools/platform/check_device_kernel.mjs --reference-dir "$reference" --models-dir "$models" --model bs-roformer-sw --model-rights
node tools/platform/check_device_kernel.mjs --reference-dir "$reference" --models-dir "$models" --model deformer-s --noncommercial
node tools/platform/check_device_kernel.mjs --reference-dir "$reference" --models-dir "$models" --model deformer-m --noncommercial
```

### Restore after separation

[Direct sync checks](../../tools/platform/check_direct.test.mjs) use two isolated profiles and intercepted storage and sign-in requests. The optional private BS pass imports 96,000 frames on a simulated Android origin, runs real inference, inserts six parts and prints a mix through the Android file message interface. The second profile restores the project and exports the same samples using a browser download. This test exercises the clients with simulated providers. Real account continuity and cross-device recovery still require independent checks.

```sh
OPENSTUDIO_PRIVATE_BS_DIR="$models" OPENSTUDIO_CONFIRM_BS_RIGHTS=1 node --test --test-name-pattern="chromium (google|huggingface)" tools/platform/check_direct.test.mjs
```
