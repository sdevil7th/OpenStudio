# macOS audio installer regression for issue 41

Run this opt-in integration test on Apple Silicon with macOS 14 or later. It
builds two small JUCE executables. One reproduces the v0.1.09 installer bug.
The second tests the current sources on the same isolated profiles. It invokes
the production installer, status refresh, hardware preflight and persistent
worker handshake. Finder, the WebView bridge and inference need separate tests.

Use an existing native OpenStudio CMake build with the JUCE helper objects in
`build/_deps`. The historical reproduction needs Apple Python 3.9 at
`/usr/bin/python3`. A separate native Python 3.12 is optional. Supplying it
also checks retry after PATH changes and reuse of a working v0.1.09 runtime.
These are prerequisites for the test machine.

The test needs network access to public dependency archives and at least 10 GiB
free in the chosen work directory. It builds fresh virtual environments, deliberately
interrupts one isolated installer process and checks recovery. No app data or
installed models are needed. To include anonymous metadata checks, add
`--anonymous-access`. That option expects public MiniMax metadata and a denied
Stable Audio request. A separate fixture simulates authorization to exercise
the Stable Audio setup path. No user token or personal Hugging Face cache is
used.

From the checkout root, run the following in a shell on the test Mac.

```sh
work="${TMPDIR:-/private/tmp}" # Set TMPDIR to an existing external directory if needed.
old="$(mktemp -d "$work/openstudio-issue41-baseline.XXXXXXXX")"
git archive v0.1.09 Source tools | tar -xf - -C "$old"
/usr/bin/python3 -B tests/issue41_macos/run.py \
  --work-dir "$work" --deps "$PWD/build/_deps" --baseline "$old" \
  --legacy-python /absolute/path/to/python3.12 --anonymous-access
```

The runner checks the selected volume before creating its own subdirectory.
Omit `--legacy-python` and its path to skip the 3.12 checks. The runner removes
its own temporary profiles on exit unless given `--keep`. The separately
extracted baseline remains in `$old`. For retained runs, `results.jsonl` records
status, selected interpreters, setup phases, calls to the model helper and
fixture hashes. The two native binaries and their scripts are under `baseline`
and `candidate`.

The test-only model helper stops with `QA_STOP_BEFORE_WEIGHTS` when the
installer reaches the transfer boundary. That controlled error is expected
only for download tests with verified runtime health. Runtime-only repair must
return ready without any access or transfer request. Small generated tensor
headers exercise layout and preflight checks. They cannot qualify actual model
memory needs, inference speed or audio quality.

## Real generation on Apple Silicon

The separate December 15, 2026 qualification used a native Debug app on
an Apple M6 Mac mini with 16 GiB of unified memory and macOS 27.2.1. The app
repaired its shared runtime under an isolated account directory using the
managed CPython 3.11.15 and PyTorch 2.10.0. The generation checks used
existing local snapshots offline. SHA-256 matched all 15 converted Stable
Audio files and all 23 MiniMax files against the source copies. This did
not exercise a fresh gated model download, live speakers or a signed build.

To repeat this check, use a disposable profile with complete licensed model
folders and no system Python overrides. Keep the app's production web assets
and the scripts from the same build. Select **Insert → New AI Track**, open
the AI generation parameters and use **Original** with standard optimization.

- For **Stable Audio 3 Medium**, enter `A short clean acoustic guitar arpeggio with warm resonant strings, close studio recording, gentle fingerpicking`.
  Set five seconds, eight steps and seed 41. Check the very first request after
  preflight, automatic clip insertion, Undo and Redo. Repeat with the worker
  warm. Read the files independently, compare decoded samples, and release
  idle AI memory.
- Use the generated file as a five-second source for variation, inpainting
  from 1 to 3 seconds and a five-second extension. For inpainting, repeat
  with a float32 source containing samples that cannot be represented exactly
  in BF16. Compare both untouched regions without rounding the reference.
- For **MiniMax Music 3**, use Lyrics + Style with a short original verse,
  five seconds and 30 steps. Record the hardware estimate and the worker
  result independently. A correct memory refusal is a safety check only.

### Findings

The initial Stable Audio request invalidated the verified runtime when Python
created its first top-level bytecode directory. A retry reached the FP32
loader, which required 12.6 GiB available. The revised worker keeps native
BF16 for the all-BF16 snapshot and uses whole-component Metal offload. Its
short-request estimate includes **all** 4.82 GiB of weights plus 3 GiB for
working memory. Longer requests add a duration-dependent reserve.

The MiniMax Original snapshot at
`fbdf52fbaaca799592917417eb05f1899f1255ec` reached the worker and required
50,188,207,020 available bytes including the reserve. Preflight measured
9,972,105,216 available bytes. The 16 GiB Mac cannot meet that requirement.
This is a failed product generation check even when the worker correctly
refuses to load. A separate diagnostic runner does not qualify the app.

### Measured results

The final Debug bundle had the same 178 web files as the Windows build
and 22 matching Mac worker and manifest files. The WebView used the app's
packaged assets with a temporary automation script in the isolated copy,
the actual JUCE backend and production workers. The harness restored the
entry page between runs. Audio hardware was disabled for this review.

| Classification | Check | Evidence |
| --- | --- | --- |
| pass | Stable Audio, native generation form | After clicking Generate, completion was observed at 18.092 s. The clip count went from 0 to 1, then 0 on Undo and 1 on Redo. The file contained 220,500 frames of 44.1 kHz stereo float PCM. |
| pass | Stable Audio, persistent worker | The final cold and warm bridge calls took 22.352 s and 5.127 s. Timings include polling and exclude preflight. Seed 41 gave identical PCM across the form, both bridge requests and the reference pipeline. The separate warm preflight reported a shortfall while reusable allocations were live. |
| pass | Stable Audio, source workflows through JUCE | Variation took 23.070 s, inpainting 20.309 s and continuation 34.289 s. Each produced a five-second file and a playback clip. Float32 inpaint context had zero maximum sample difference outside 1–3 s. |
| pass | MiniMax memory protection | The native form showed 46.741 GiB required and 9.740 GiB available. A real Generate attempt refused the load in 6.234 s. No artifact or playback clip was published. |
| fail | MiniMax in-app generation | No product-generated MiniMax WAV on this 16 GiB Mac. The shared runtime repair does not resolve the separate resident memory requirement. |
| diagnostic_only | MiniMax CPU experiment | A separate local script staged the original language and diffusion blocks through two reusable buffers. It produced 220,160 stereo frames at 44.1 kHz in 2,610.038 s. The app's output validator accepted the WAV unchanged. JUCE decoded and inserted it at 1.25 s. This script is outside the product. |
| not_asserted | Listening and release scope | Musical quality, lyric adherence, physical playback, long generations, fresh model downloads and the signed release remain unqualified. |

The CPU experiment used seed 123, 30 diffusion steps, a five-second maximum,
the prompt `A mellow acoustic song with a clear solo vocal and gentle guitar.`
and the verse “Morning light upon the sea / A quiet song comes back to me”.
The first memory-mapped attempt was stopped after 933 s because the measured
rate projected beyond the one-hour test limit. The buffered run completed
126 language passes, 60 diffusion calls and one vocoder call. The watchdog
sampled peak RSS of 3,572,154,368 bytes and no increase in swap. A small
synthetic model matched the resident calculation exactly. Full-weight
parity with a larger Mac remains unverified.

The local evidence archive is `issue41-e2e-20261215/qa-evidence.tgz` with
SHA-256 `572bf10ebe8b5cc90173cdacb5734527c334de60b27bc87be76e7a7584c29bd5`.
Use `uxmac2` and `uxmini1` for native form results, `sa7` through `sa10` for
bridge checks, `mm0` for the initial MiniMax worker failure, `mmfast` for the
diagnostic run and `impdiag` for its import. Keep the generated audio, model
files, profiles and raw logs outside Git.

### MiniMax Metal experiment

The [16 GiB Metal benchmark](minimax-metal.md) uses the same input as the CPU
experiment above. It runs in a separate process outside the app. The installer
and native generation results above still describe the shipping code path.
The [lossless streaming experiment](minimax-metal.md#lossless-streaming-on-16-december-2026)
reached 328.900 s to WAV and 339.013 s including model verification and
shutdown. Six trials preserved the previous Metal samples on this fixture.
The native MLX decoder and speculative drafts did not meet the acceptance
criteria for use in the timed renders.

The [follow-up SSD tests](minimax-metal.md#reducing-ssd-reads-on-16-december-2026)
reduced staged reads from 788.94 GB to 510.04–544.64 GB in the final
two runs. Worker time was 218.566–228.412 s, or 228.117–237.984 s with
the model check and shutdown. Four renders matched the previous Metal
PCM on the five-second test. The sung verse remained unintelligible
in this short example. The app still declines the load on 16 GiB.

The [alternate take tests](minimax-metal.md#alternate-takes-and-single-renders-on-16-december-2026)
produced both WAVs in 251.165 s (260.932 s including verification and
shutdown). Staging used 393.33 GB across both takes. The consecutive
singles took 209.005 s and 174.336 s to WAV using one temporary packing.
A cold repeat of seed 124 took 193.940 s to WAV. Each matched its own
Metal control exactly. Neither five-second example contained the complete
lyrics. See the report for memory stops.
