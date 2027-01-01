# Audio and Runtime QA

## Static HDR10 color-managed editing, November 19, 2026

The final packaged Windows Release passed 11 workflow checks on a synthetic
72-frame HEVC Main 10 chart with stereo audio. It refused fixtures with missing
mastering data or conflicting container color tags. The stopped viewer, frame
step, and first and last timeline images displayed the expected source pictures.
In a separate ordinary playback run, the configured transport advanced and
one persistent decoder displayed three distinct chart frames in color.
[Packaged workflow](../output/review/hdr10-edited-verified/packaged-ui.json) · [Playback and image results](../output/review/hdr10-edited-verified/motion.json)

An independent decoder matched every 10-bit YUV sample in the 48-frame
trimmed, split and cropped Matroska export, including limited-range bars at
Y=64 and Cb=Cr=512. All 96,000 stereo sample frames matched both the rendered
master and the independently trimmed source audio. The delivered FFV1 keeps the
limited-range BT.2020/PQ tags, mastering coordinates and luminance, MaxCLL and
MaxFALL. The separate MP4 copy retained all 72 original picture packets,
timestamps and hashes. [Independent picture, color and audio verification](../output/review/hdr10-edited-verified/picture-and-audio.json)

On 18 chart patches, the packaged preview differed from the independent SDR
conversion by at most six of 255 RGB codes. The 500- and 1,000-nit patches
appeared at separate gray levels, 236 and 245. A 33³ lookup had an 18-code
saturated-color error. The final 49³ lookup reduced the standalone JPEG and
thumbnail maximum error to five codes. In the standalone conversion test it
added about 50 ms to cold startup and 0.16 ms per moving frame compared with the
33³ lookup. Hardware HDR calibration and physical display latency were
unmeasured. The 96 kHz/16-sample deadline qualification remains deferred.
[Lookup accuracy and cost](../output/review/hdr10-edited-verified/lookup-comparison.json)

The separate SDR geometry regression passed 12 packaged checks and the
independent output inspection, including portrait crop, both field orders,
short UHD H.264 and a packet-identical 1,802-second original-picture copy.
The older 24-frame HDR10 source passed the original-copy check again. Both
Debug and Release passed 140 native production-tool checks. The full frontend
suite passed all 4,192 tests. [SDR app checks](../output/review/hdr10-edited-verified/sdr-ui.json) · [SDR output samples](../output/review/hdr10-edited-verified/sdr-pixels.json) · [Legacy HDR10 copy](../output/review/hdr10-edited-verified/legacy-copy.json) · [Native Debug](../output/review/hdr10-edited-verified/native-debug.json) · [Native Release](../output/review/hdr10-edited-verified/native-release.json)

## Standard audio render cancellation, November 18, 2026

The packaged Windows Debug app passed all 12 checks. **Cancel render** stopped
a 600-second dithered WAV after native rendering had begun. The existing WAV
and route report survived byte for byte. The staging file was removed.
A second render from the same dialog wrote exactly 24,000 non-silent
stereo frames at 48 kHz with dithering disabled. The app exited normally and
released its automation port. [Packaged app results](../output/review/audio-render-cancellation/packaged-debug.json)

Debug and Release each passed all 549 native export checks, including
cancellation during normalization, early dither cancellation, refusal at the
publication boundary, and a successful publication that beat a late cancel
request. Eight Chromium editor checks and three focused bridge tests covered
preparation, request identity, secondary output, completed-file counting and
skipping automatic import. All 4,190 frontend tests passed. The packaged Debug
and Release apps contain the current frontend build. The end-to-end harness
and the updated website guide passed their TypeScript checks. Deadline
qualification stays deferred.
[Native Debug](../output/review/audio-render-cancellation/debug.json) · [Native Release](../output/review/audio-render-cancellation/release.json) · [Editor checks](../output/review/audio-render-cancellation/playwright.log)

## November 18 conversational word alignment

The Windows development checkout was tested with the original three UCSB recordings and two IFCASL recordings. On the same 20 source windows, both the old and new strict modes accepted three complete lines. The conversational editor proposed starts on ten additional takes. Sources, sample windows and the scored onsets on the original three accepted lines matched the baseline. The matcher was also checked on six separate English passages, swapped speakers, altered scripts, and ambiguous repeated words. The results include the shared *cause/because* recognition error. [Word counts, timing errors and remaining limits](speech-synthesis.md#conversational-timing-results) · [Complete-line regression](../output/review/conversation-alignment/verified-strict.json)

Both CMake configurations passed 140 native production-tool checks. The full frontend suite passed 4,187 tests in 329 files, and the end-to-end harness and website guide passed their TypeScript checks. The Windows Release bundle validator confirmed the new helper was present. All 177 frontend assets and both speech worker files matched their build inputs. The independent FLEURS check kept the Spanish and German positive examples, eight refusals and two 600 ms silence-prefix timing checks. [Debug native report](../output/review/conversation-alignment/production-debug-final.json) · [Release native report](../output/review/conversation-alignment/production-release-final.json) · [FLEURS results](../output/review/conversation-alignment/fleurs-compatibility.json)

The local Release app passed 51 workflow checks with the original `2026-08-30 10-59-08.mp4`. A previously refused 22-word conversational take received the same 15 suggestions in the ordinary and two-speaker editors. Seven words were left for spotting. Its partner retained all ten starts. The reviewed timings survived Undo, Redo and reopening. The test placed a generated stock line at a reviewed word position, 3.960 s on the movie timeline. Licensed corpus takes were used only for reviewing the markers. [App results](../output/playwright/conversational-dialogue-verified/result.json)

All eight independent media checks passed. The dubbed MP4 retained all 1,449 pictures. The original soundtrack and separately rendered stock voice reconstructed the lossless master within 0.000000030 full scale. The decoded AAC showed zero sample lag against that master. The original video hash was unchanged. Physical display-to-speaker latency and subjective voice quality were unmeasured. The 96 kHz/16-sample deadline qualification remains deferred. [Decode results](../output/playwright/conversational-dialogue-verified/decoded-checks.json)

## November 18 two-speaker dubbing and word controls

These changes were exercised in local Windows development builds using the original `2026-08-30 10-59-08.mp4` (24.15 seconds, H.264, stereo AAC). The earlier installer and Store results below apply to their recorded build.

- The Windows Release development build passed all 65 interactive checks with the supplied movie. These included linked picture/audio import, head and tail previews, playback during zoom and scroll, trim/split/crop, restoring deleted audio, save/reopen and export. Two overlapping test voices were accepted and inserted before export. A second delivery used a stereo recording with the first character on the right microphone. During live cue rehearsal, **Mark at playhead** captured 3.428333 s between independent Audient playback readings of 3.388333 and 3.454333 s and advanced to the next word. The first live test clicked during pre-roll and the editor correctly declined the mark. [Movie and edit checks](../output/playwright/overlap-rehearsal-verified/result.json)
- All 38 independent decode checks passed. Both dubbed MP4s kept all 1,449 source pictures. The original soundtrack plus the two separately rendered voices reconstructed the lossless master within 0.000000055 full scale across 1,159,200 stereo frames. Both AAC exports had zero measured sample offset in the whole program and its overlapping dialogue. The separate-microphone WAVs exactly matched all 100,080 right-channel samples and all 57,600 left-channel samples. [Decode and mix report](../output/playwright/overlap-rehearsal-verified/decoded-checks.json)
- Native Debug and Release each passed 140 production-tool checks, including 11 for microphone extraction, range validation, identity, cancellation, publication and recovery from a changed output file. [Native Release report](../output/review/dialogue-microphone-production-release-verified.json)
- The independently annotated corpus covers 18 English and two German takes. Three received automatic whole-line proposals. Altered or swapped scripts were refused on all 20 negative controls. The earlier Spanish/German fixtures still passed both known positive recordings, eight refusals and two silence-prefix checks. [Corpus and timing results](speech-synthesis.md#human-reference-check) · [Spanish/German compatibility results](../output/review/dialogue-overlap-corpus/fleurs-verified.json)
- On the supplied picture, the final Debug frontend passed 30 human-reference and recording-form checks. Screen inspection of the full Release run had revealed that a recording label and permission statement could follow the editor into the next character’s form. The follow-up checked a real WAV attachment, Undo, switching characters and a file chooser returning after the switch. Both German speakers’ 20 annotated starts survived manual entry, one Undo/Redo, save and reopen. The editor displayed the picture at 3.662000 and 4.938158 seconds for the two selected words. Changing the WAV or script invalidated the relevant operation. Two English takes chosen after the corpus check also yielded 20 automatic starts. Their six annotated phrase beginnings appeared on the common timeline in the correct speaker order. The corpus recordings were kept out of the exported movie. [Final recording-form and human-reference test](../output/playwright/recording-form-overlap-561cc4cd-verified/result.json)
- Twenty Windows stock voice checks covered five generated WAVs, two pronunciations of *lead*, 0/600/1,000 ms pause settings, take adoption, a 3.5-second timing-fit alternative and source identity. Inspecting the PCM showed progressively longer silence at the chosen occurrence. [App test](../output/playwright/stock-word-controls-final/result.json) · [Voice settings and measurements](speech-synthesis.md#direct-individual-words-in-a-stock-take)
- The final frontend passed 4,183 tests in 329 files, the production frontend build, and TypeScript checking for the end-to-end harness. All 177 frontend files matched in the Debug and Release apps. The website’s updated recording and editing guide passed its TypeScript check.

Physical display-to-speaker latency, perceived pronunciation and acting quality require separate listening or hardware measurements. The 96 kHz/16-sample deadline qualification stays deferred.

## November 18 video and dubbing verification

These checks used local Windows builds. The real input was the supplied 24.15-second, 1920×1080/60 H.264 and stereo AAC recording. Raw screenshots, WAVs, projects and model outputs remain local.

The Windows candidate came from `build-release-windows/OpenStudio_artefacts/Release`. The developer launch used `build/OpenStudio_artefacts/Debug`. Each build contained all 177 current frontend files, with every SHA-256 matching `frontend/dist`.

**Two-hour mixed-session run.** The same packaged candidate completed 99,459 navigation positions in 120.14 minutes. All 21 checks passed, including release of the prior document and waveform backing buffer on all six project changes. All 7,170 native waveform requests completed and the renderer reported zero errors. With the project closed, total private memory increased from 800.29 to 914.58 MB, including 92.19 MB in the WebView GPU process. Native OpenStudio private memory increased from 130.74 to 132.26 MB. These are decimal MB. This run exercised the timeline and native peak reader with the audio device closed. The real-device recording results below cover a separate workload. [Memory and process breakdown](../output/review/dubbing-endurance/two-hours-a5e7d2d2/endurance-summary.json)

The integrated frontend passed 4,167 tests in 327 files, strict TypeScript compilation and end-to-end test type checking. The final Release passed 129 native production-tool checks and 547 offline render/export checks, with independent checks on six exported outputs. The irregular-timestamp picture fixture passed 134 independently decoded observations in the actual WebView. [Native checks](../output/review/dubbing-final-vfr-native.json) · [Picture oracle](../output/playwright/coarse-source-clock-exact/verified-pixels.json)

The separate Windows Support app passed its package round trip and Start menu activation on the same machine. Installing its disposable test package and starting the test DAW left Support idle. Explicit Support activation received the expected package identity and completed its self-test. Windows then removed the test package. This check uses the production Support executable and a small substitute DAW. The real DAW activation is covered by the video package test below. [Support results](../output/review/dubbing-support-msix-final/d046d64f32a843baa3fa0d8597f59e00/qualification.json)

The final extracted RC passed 20 moved-media checks with a private copy of the supplied movie. The fixture saves and closes its project before moving the picture and extracted WAV. This reproduces moving the files between sessions and allows Windows to release decoder handles. Reopening, identifying the changed or missing assets, rebuilding the PCM, preserving both edited segments, replacement, Undo/Redo and collection all passed. [Moved-media checks](../output/playwright/rc-closed-media-repair/result.json)

**Ordinary developer launch.** An initial 32-check live run passed, then a repeat exposed an intermittent fallback to packaged assets. The launcher now verifies its own Vite index and transformed application entry before launching Debug. The final run of `python build.py dev --run` started on a free port, built the frontend and CMake Debug target, and reached boot-ready at `http://127.0.0.1:5183`. The WebView confirmed Vite was active and its store and native bridge loaded from source. The app closed its owned processes and released ports 5183 and 9377. [Earlier fallback](../output/playwright/dev-vfr-final-dub/failure.json) · [Verified launch](../output/playwright/dev-vite-verified-final-dub/native-origin.log)

All **35 workflow checks and 19 independent delivery checks** passed on the supplied movie. Separate picture/audio headers and distinct source frames 0 and 1,448 were visible. Hardware playback presented 250 pictures while scrolling and zooming. Linked drag, edge trim, split, crop, Undo/Redo, project recall and the 840-frame edited H.264 export passed. The final dubbed MP4 retained every source picture and mixed exactly one accepted speech take starting at 3 seconds. Its decoded AAC had zero measured sample lag against the two-layer mix. The original video's SHA-256 stayed unchanged. Reproduce with `tools/run-actual-video-acceptance.ps1 -Source <file> -DevRun -H264 -Dub -Output <fresh-folder>` and the decoder command below. [Live workflow](../output/playwright/dev-vite-verified-final-dub/result.json) · [Decoded delivery](../output/playwright/dev-vite-verified-final-dub/decoded-checks.json)

**Follow-up verification.** The final narrow-layout review passed 65 checks, including cue selection, keyboard focus and accessible primary actions at 800 and 480 px. The paired playback comparison on the supplied movie reduced the longest interval between presented pictures from 74.2 to 40.3 ms. Nineteen moved-media checks include identical re-extracted PCM, project recall and Undo/Redo after relinking. See the [workflow review](video-workflow-review.md).

A full **30-minute edited H.264 export** at 640×360/24 fps used a 1,802-second source with a three-second trim, a cropped picture and one-second gaps at both ends. The extracted final RC exported it in 63.8 seconds. Independent decoding checked all 43,200 pictures, the crop and the 24 black pictures at either end. All 86,400,000 stereo frames of the lossless mix matched the expected edit exactly. Correlations between muxed AAC and the master exceeded 0.999999 in three windows near the start, midpoint and end. The separate full-minute UHD case checked every picture, the stereo master and the alignment of the muxed AAC. [30-minute app result](../output/playwright/rc-full-duration-edited/result.json) · [30-minute decoded result](../output/playwright/rc-full-duration-edited/decoded-long-edit.json) · [Full-minute UHD result](../output/playwright/uhd-minute-rc-a5e7d2d2/decoded-minute.json)

**Extracted Windows installer.** The final unpublished 0.1.10 RC completed 35 checks on the original video with the hardware audio device, and 19 independent decoding checks passed. Every one of the 1,449 original pictures survived the dubbed MP4. AAC matched the two-layer mix at zero sample lag (correlation 0.999499). The payload also passed 65 editor/layout checks and 13 translation checks. [Actual video](../output/playwright/rc-video-extracted-dub/result.json) · [Independent decoding](../output/playwright/rc-video-extracted-dub/decoded-checks.json) · [UI and zoom](../output/playwright/rc-video-editors/result.json) · [Translation](../output/playwright/rc-video-multilingual/translation-checks.json)

**Registered Store package.** The production Store file list previously omitted FFprobe. The final 0.1.10.0 MSIX passed Windows SDK pack/unpack and independent verification of 2,014 payload files and 17,165 archive blocks. Windows registered a separate QA family from the archive using the machine's existing Developer Mode. The test removed project associations from that family. Normal Start activation passed 100 offline lifecycle checks. The real-video run verified the activated DAW's Windows identity and the packaged WebView2 152.0.4191.62 executable. All 35 interactive and 19 independent picture/audio checks passed. Unregistration preserved the installed public Store 0.1.9.0. Public Store certification, public-family updater behavior and elevated desktop setup remain separate release gates. [Registered run](../output/review/registered-video-package-rc/result.json) · [Decoded outputs](../output/review/registered-video-package-rc/video-workflow/decoded-checks.json) · [Reproduction](../tools/test-video-msix.ps1)

**Final private Windows package inputs.** The Release executable SHA-256 is `a5e7d2d2887cd055b0562358232288ecbd36c163abf8ad9e0e02287f1d8359d6` and its frontend index is `82578fc4afa77711b26f78757f394218c4a358b17b3d2c5f5b0560afef2c9b16`. Independent extraction matched all 1,374 desktop files, and standard-user offline startup passed 100 normal and 91 safe-mode checks. The Store archive matched 2,014 staged files and 17,165 SHA-256 blocks. Both distributions carry the pinned media tools and optional worker scripts. The reviewed archives exclude optional speech weights and Python caches. [Desktop manifest](../output/review/dubbing-release-rc/final-payload.json) · [Normal startup](../output/review/dubbing-release-rc/final-normal.qualification.json) · [Safe startup](../output/review/dubbing-release-rc/final-safe.qualification.json) · [Store block verification](../output/review/dubbing-release-rc/store-independent.json)

| Workflow | Evidence |
| --- | --- |
| Headers, timeline and navigation | 53 actual-movie UI assertions at 1–1000 px/s, desktop, 800 px and 480 px. Verified decoded head/tail identity rather than counting nodes. The 120-animation-frame navigation sample measured 16.7 ms median, 16.8 ms p95 and 18.1 ms maximum. Five thumbnail requests spanned the zoom tour, with two in flight at peak. |
| Linked edit/recovery | 36 packaged delayed-picture checks cover two owners, split segments, active picture/audio selection, waveform visibility, trim/crop, Undo/Redo, project collection, preserving an existing sibling WAV, failed missing-source restoration and subsequent repair. Frame stepping on a 30000/1001 grid was tested with a 44.1 kHz sample clock. |
| Timing and delivery | Independently decoded 208 selections in 32 cases at 50, 59.94, 60 and variable frame rates, including a 10-second source timestamp and different seeks. Sixteen packaged export checks and 22 decoded-output assertions include a 50 fps HEVC picture copy. |
| Recording to picture | The actual movie and Audient ASIO interface at 48 kHz produced 48,000 frames for a one-second punch with count-in. Fourteen checks cover take attachment, acceptance/insertion, history and project recall. Two decoded exports had zero difference outside the cue. Inside it, differential audio correlated with the captured take above 0.9999999. |
| Speech and word timing | 22 packaged stock controls checks include measured starts, editing, seeking, Undo and collection. Thirteen directed-speech checks cover distinct en-US IPA WAVs and a retained English VoiceDesign take. Thirteen acoustic-alignment checks cover independent and cloned audio, cancellation, incorrect script, low confidence, edit/Undo, collection and changed-file refusal. A controlled 450 ms silence moved the final word estimate by 440 ms. A human English fixture yielded 22 ordered starts with four marked uncertain. Stock-reference errors reached 179 ms. |
| Linked picture relocation and source audio | 19 packaged checks on a private copy of the supplied movie. Identical content with another mtime was accepted. Different content was refused on Locate and on Redo. Missing PCM was rebuilt byte-identically in the rendered mix. Explicit conform changed picture and PCM together, preserved split/cropped edits and survived collection/reopen. Results are in `output/playwright/linked-video-media-repair-r3`. |
| Optional Spanish/German acoustic alignment | The packaged editor downloaded the pinned model, aligned two human FLEURS recordings, exposed uncertain-word edits, sought to reviewed starts and preserved corrections through collection and reopen. Negative tests covered changed recordings and wrong words. A 600 ms silent prefix shifted all estimates within 22 ms of the expected shift. The exploratory 12-clip diagnostic accepted one complete script per language. See `output/playwright/alignment-multilingual-r1` for first-time download, `output/playwright/alignment-multilingual-final` for the licensed recordings and desktop sidebar, `output/playwright/alignment-english-compat-r1` and `tools/qualify-dialogue-alignment-languages.py`. |
| Warm cloning | Each of two cue WAVs matched its isolated cold render byte for byte. A separate second-cue comparison measured 18.03 s cold and 7.99 s warm. Cancelling during another second cue retired the worker in 104 ms and kept the first WAV. Changing reference permission prevented reuse. |
| Translation | Eight packaged assertions cover optional checksum-verified setup, real offline English-to-Spanish inference, draft retention on cue change, review, editing, Undo, project persistence and narrow layout. The optional local pack is about 114 MiB. |

**Missing media in an ordinary project.** A separate final Debug run passed 40 app checks. Reopening a two-track project with one missing WAV kept both editable clips and one audible voice. Dismissing the dialog kept the missing-file inventory. The available stem exported, and an incomplete master wrote no WAV. Replacing the missing file at the original path restored one voice. After repeated synchronization, every sample in the 48,000-frame stereo mix equaled the expected two-track sum. See `output/playwright/batch-recall-retirement-verified/`.

**Import to finished dub.** In a normal local Release app with the Audient device and only bundled media tools available, 33 assertions passed on the supplied movie. Initial playback produced 242 distinct pictures during scrolling and zooming, with the first moving picture 94.2 ms after Play in the recorded run. The editor moved, trimmed, split and cropped the video, removed/restored its audio, reopened the saved edits and exported edited H.264 MP4, lossless Matroska and a source-picture copy. Then it generated a local stock-voice cue, accepted and inserted it at exactly 3.000 seconds and produced an MP4 containing the linked source plus that voice.

Nineteen independent decoded-file assertions passed. All 840 lossless edited frames matched the expected picture and all 1,449 original decoded pictures survived both copy deliveries. Subtracting the source-only float mix from the dubbed mix reproduced the 2.085-second voice stem to within 2.98e-8 per sample. The AAC decode had zero measured sample offset, with encoder padding counted separately. Input SHA-256 remained `078c50195568a24e9ce294abb80dd0a01f0d359c97e1fefff114812cef46e5b2`. The application checks and decoded evidence are in `output/playwright/video-dubbing-qualified-20261118/`.

The test exposed a processing-rate difference. Previously, selecting only the voice via master changed the internal render clock from 48 kHz to 16 kHz and then converted the output to 48 kHz. The separate voice differed from the voice in the mix by up to 0.09785 per sample. Via-master selection now derives the same processing rate as the complete session mix. A portable mixed-rate native regression also checks an exact null.

Representative local reports are in `output/playwright/headers-20261118-project-editors-r2`, `headers-20261118-linked-r3`, `headers-20261118-word-timing-r2`, `headers-20261118-forced-alignment-r2`, `adr-recording-export`, `directed-speech-final`, `warm-native-integration-20261118`, `translation-workflow-20261118` and `video-hevc50-integration-20261118`. The human fixture and controlled timing results are under `output/dialogue-alignment-*`.

Physical lip sync, subjective voice quality and native-speaker acceptance remain open. Windows distribution still requires the public Store identity and servicing checks and desktop installer upgrade qualification. The registered package above used a private test identity. **96 kHz/16-sample deadline qualification remains deferred.**

## Runtime publication and installed Release qualification (November 17, 2026)

The media runtime is published; the application remains an unpublished local
qualification candidate. Runtime source is commit `55075bf9`; application source
is the working tree based on `e989f7af`, recorded by private input fingerprints.
Reviewed runtime notes and local application-candidate notes passed validation
before their respective publication/build steps. No application tag/feed changed.

- **Pass:** [runtime publication workflow](https://github.com/sdevil7th/OpenStudio/actions/runs/44131686188)
  builds `8.0.1-openstudio.2`, rebuilds its companion source archive, runs the
  Windows conversion/FFprobe/1080p60 H.264 checks and publishes the new assets.
  The preceding runtime-only branch run also passed. Old `.1` assets remain intact.
- **Pass:** downloaded runtime/source/checksum assets and GitHub asset digests
  agree. All 19 manifest files, the exact reviewed source lock and every packaged
  upstream media/NASM source archive were verified before updating the published
  pin. Setup with `-Development` selects the published equal-version runtime,
  rather than the retained native candidate. CMake has the same promotion rule.
- **Pass:** published EXE/DLL payload **28,411,392 bytes (27.10 MiB)**, **342 KiB**
  above `.1`; FFprobe is 195,072 bytes. Runtime/source ZIP sizes are
  **12,024,052 / 15,625,203 bytes**. The earlier native candidate's different sizes
  and hashes below remain historical evidence, not the published asset identity.
- **Pass:** fresh-output Windows Release candidate **0.1.10**, production callback
  diagnostics disabled, exact published runtime provenance, support-helper build
  and lean runtime validation. Debug was rebuilt with the same published files;
  no C++ warnings/errors were observed. A CMake custom-build environment warning
  is separate from those compiler checks.
- **Pass:** **29 real-file Release app checks + 15 independent decoded assertions**
  on the same 24.15-second personal video, with system media tools excluded.
  Import, live device playback/navigation, linked edits/Undo, recall, edited H.264
  and lossless delivery, full-picture copy, source preservation and decoded
  audio/picture alignment pass. This repeats the earlier Debug workflow against
  production binaries; it does not establish a latency deadline or heard quality.
- **Pass, installed Windows CI:** the exact private Release input packages and
  installs; runtime-file/provenance validation and startup preflight pass.
  **100 normal-mode + 91 safe-mode window assertions** and **94 native production/
  video assertions** pass, including explicit H.264 encoding. Uninstall succeeds.
  The repository-only MusicXML frontend roundtrip is outside the isolated input;
  it is the one-check difference from the earlier 95-case repository run.
- **Fail/unresolved, installed CI UI automation:** three runs fail to connect to
  the WebView debugging port before the scripted video controls can execute.
  The launcher has `--remote-debugging-port=9351`, but the observed browser
  processes have no debugging flags and no IPv4/IPv6 listener. Proxy detection
  is negative. The app reaches frontend `boot-ready`; the cause is not established.
  An explicit Unicode environment handoff passes direct probes and the local
  28-case UI regression, but does not resolve CI. That speculative launcher change
  was reverted from the working tree; the experiment remains on the QA branch.
  No timeout was relaxed and no failing check was removed. **Overall installed
  automation remains failed**, despite the passing checks above. The third failure
  stops this path under AGENTS.md; the physical installed video-controls check is
  handed to the user for later testing.
- **Not asserted:** physical Windows 10/11 installation/upgrade and endpoint-policy
  acceptance, signed distribution/Store certification, hardware recording or lip
  sync, subjective output quality, broad codecs/platforms or long-form capacity.
  **96 kHz/16-sample deadline qualification remains deferred.**

Local evidence: ignored `output/review/runtime-publication-20261117/` and
`output/playwright/video-runtime-release-verified/`. The installer input contains
synthetic colour/tone fixtures and no personal video, device settings or private
voice references. `tools/stage-video-qualification.py` records input file hashes;
`tools/verify-video-qualification-input.py` rejects changed/unsafe files before
execution. The application installer/input remain in a private draft, separate
from the public runtime release.

CI evidence: [first installed attempt](https://github.com/sdevil7th/OpenStudio/actions/runs/44135729076),
[connection diagnostics](https://github.com/sdevil7th/OpenStudio/actions/runs/44138101231),
[bounded environment experiment](https://github.com/sdevil7th/OpenStudio/actions/runs/44139950774).
The application payload is identical across those runs; later automation tools
are recorded by the QA branch commit. Ignored local `installed-ci-first/`,
`installed-ci-diagnostic/` and `installed-ci-final/` folders retain reports/logs.
Local `dist/video-runtime-windows/OpenStudio-Setup-x64.exe` is the first CI-produced
installer, SHA-256 `85193813949d3081d09b0461370f8f4228c39f01936ba0c30ba6c9db62b69ed7`.
Its matching runtime source archive is beside it. This is an unsigned, private
qualification candidate, not a published application release.

## Bundled FFprobe and edited H.264 (November 17, 2026)

Unreleased working tree after `e989f7af`. This continuation supersedes the
FFprobe/H.264 runtime limitations recorded in the initial actual-video pass below;
its older evidence is retained. No application or runtime release was published.

- **Pass:** source-built `8.0.1-openstudio.2` Windows development runtime, pinned
  independently from the immutable published `.1` runtime. Setup verifies runtime,
  source and file hashes. Windows runtime checks exercise bundled FFprobe, existing
  audio conversions/Unicode/corrupt inputs, and 1080p60 Media Foundation software
  H.264 High-profile/AAC encoding plus decoding. No system encoder DLL is copied.
- **Pass:** executable/DLL payload **28,463,616 bytes (27.15 MiB)**, an increase of
  **393 KiB / 1.43%**; FFprobe is 195,584 bytes. The runtime ZIP is 12,018,312 bytes;
  complete corresponding source ZIP is 15,627,046 bytes, distributed separately.
  The native packager enforces a 36 MiB executable/DLL budget.
- **Pass:** **29 packaged-app assertions** on the same
  `<private-video>.mp4`, with PATH restricted to Windows
  and Node directories. The app confirms FFmpeg/FFprobe beside its executable,
  and available H.264 is the initial MP4 choice. Import/paired headers, live
  Audient ASIO playback during scrolling/zooming, timeline drag/edge trim, linked
  split/crop/audio removal/Undo, project recall, edited 1080p60 H.264 and Matroska,
  and unchanged-picture copy pass. Live playback publishes **207 distinct frames**.
  Device settings are unchanged; this is functional playback, not deadline testing.
- **Pass:** **15 independent decoded-output checks**, using the bundled executables
  explicitly. Edited MP4 is H.264 High profile with 840 frames, not MPEG-4 fallback.
  Every lossy output frame follows the verified edited sequence (diagnostic maximum
  mean gray-pixel error 0.658 at 96×54). All 840 lossless Matroska frames match the
  source crop/trim/move/black-gap sequence. Saved mixes and Matroska PCM remain
  sample-exact against independent native rendering; edited/copy AAC correlation
  offsets are zero with 768/992 final padding samples counted separately. Picture
  copy preserves all 1,449 decoded original frames. Source SHA-256 is unchanged.
- **Fixed after real-app failure:** startup recovery discovery shared the single
  media worker; this user's 607 recovery-session folders could delay video runtime
  checks beyond the bridge timeout. Recovery now has an owned, cancelled/joined
  queue, preserving journal contents and shutdown ownership. The original failure
  is retained; the final run passes without increasing timeouts.
- **Pass:** 4,123 frontend tests in 325 files, frontend production build, CMake
  Debug build with current copied assets and no C++ warnings/errors observed;
  95 production/video, 81 speech and 43 protected-reference native assertions;
  existing paired-video/export UI regressions, 28 and 12 checks; website typecheck.
- **Pass:** tampered runtime archive rejects before installation. Build eligibility
  checks allow the Debug candidate, reject a Release candidate and a published
  runtime missing video capabilities, and allow the approved-capability branch.
  That last branch test is not a successful application Release/package build.
- **Pending at that initial pass (superseded by the follow-up above):** publish the reviewed runtime and corresponding source through the
  existing immutable runtime workflow, pin the resulting assets, then qualify the
  installed Release/Store build. The old published runtime pin was not rewritten.
- **Not asserted:** subjective audio/picture quality, physical display/interface
  sync, microphone continuity, other source codecs/Windows editions/platforms,
  long-form/heavy-session capacity. **96 kHz/16-sample deadline qualification is
  deferred; no deadline measurement was run.**

Evidence: ignored `output/playwright/actual-video-h264-verified/` (29 + 15),
`output/playwright/actual-video-h264-20261117/` (initial queue failure),
`output/playwright/h264-linked-regression/`,
`output/playwright/h264-export-regression/`, `output/review/h264-native-final/`,
`output/review/ffmpeg-mf-build/`, `output/review/ffmpeg-mf-capabilities-numeric.log`
and `dist/ffmpeg-runtime-native/`. Reproduce with
`tools/run-actual-video-acceptance.ps1 -Source <file> -H264 -BundledOnly -Output <fresh-folder>`
then `python tools/verify-actual-video.py <folder> --source <file> --expect-h264
--ffmpeg <bundled-ffmpeg> --ffprobe <bundled-ffprobe>`.

## Actual-video acceptance (November 17, 2026)

Unreleased working tree after `e989f7af`. Explicit source:
`<private-video>.mp4`, 201,900,404 bytes,
24.15 seconds, 1920×1080 at 60/1 fps, H.264/yuv420p, stereo AAC at 48 kHz.
SHA-256: `078c50195568a24e9ce294abb80dd0a01f0d359c97e1fefff114812cef46e5b2`.
This is a check of this particular file, not all files in the Videos folder.

- **Pass:** 52 packaged editor/thumbnail checks using the actual source: import,
  paired headers, distinct real endpoint pictures, zoom levels 1–1,000 px/s,
  linked trim/Undo updates, bounded thumbnail decoding, editor selection/focus and
  responsive layouts. The imported source path is retained in the evidence.
- **Pass:** 27 further packaged checks under normal application startup with the
  existing **Audient USB Audio ASIO Driver**, rather than the offline UI profile.
  Native callbacks/clock advance and live master metering confirm actual device
  processing. Playback while scrolling/zooming publishes 196 distinct preview frames
  during about 8.5 seconds. The saved device was 48 kHz/8 samples; no settings were
  changed and no deadline/capacity qualification was attempted. Viewer remains capped
  at 30 fps. Warm sampled frame age had a 20.8 ms median / 53.5 ms p95; these are
  diagnostics against software clocks, not measured physical A/V latency or guarantees.
- **Pass:** actual timeline mouse movement and edge resizing, native Undo, frame
  stepping, linked move/trim/split, split Undo/Redo, source offsets and an introduced
  gap, crop, audio-only removal/Undo, project save/reopen and correct recalled picture.
  A 14-second edited range exports to **1920×1080/60 MP4 and Matroska**. A separate
  complete original-picture copy exports **24.15 seconds of H.264 MP4** with DAW audio.
- **Pass:** 14 independent decoded-output assertions. Imported PCM equals decoded
  original AAC exactly, with 1,056 final zero samples extending audio to picture end.
  Edited source offsets, gaps and unity gain match independently assembled PCM with
  zero residual. Both saved mixes equal a separate native render. Matroska audio is
  sample-exact; all **840 edited lossless video frames** match independently prepared
  source crop/trim/move/black gaps. Lossy MP4 follows every frame (maximum mean gray
  pixel error 0.221 at the diagnostic 96×54 comparison size). Copied H.264 retains all
  **1,449 original decoded frames**. Edited/copy AAC have zero measured correlation
  offset, with 768 / 992 trailing decoder-padding samples recorded separately.
  Original source hash remains unchanged.
- **Fixed after real-file failure:** preview could remain on a stopped picture
  indefinitely while audio ran. A constant 12-frame restart rule could starve cold
  catch-up; forward-seek detection now allows elapsed clock progress. Windows raw
  frame transfer also used a default 4 KiB pipe. The diagnostic 15-frame comparison
  measured 566 ms at default capacity versus 196 ms at 1 MiB. Only preview workers
  request that bounded capacity; other child processes retain their defaults.
  Initial failure, intermediate seek-only failure and final passing runs are retained.
  A test-script volume-unit mistake was corrected separately; it was not a product fix.
- **Pass:** 93 production/video, 43 protected-reference and 81 speech native checks
  after the child-process change. Debug build completed with current copied frontend/
  workers and no C++ warnings/errors observed. Existing source/frame/retirement
  regressions remain in place; new checks distinguish delayed clock progress from
  explicit forward seeking.
  The existing paired-video and export UI regressions also pass all 28 and 12
  checks with their controls updated for the task-named editors/disclosures.
- **Not asserted:** heard audio quality, physical display/interface lip-sync latency,
  microphone recording continuity, all Videos-folder files, installed Release/Store,
  other platforms or broad codec/HDR/rotation/VFR/long-form coverage. Video export
  already combines picture and the DAW mix; the later bundled-runtime continuation
  above supersedes this pass's FFprobe/H.264 limitations. **96 kHz/16-sample deadline
  qualification remains deferred/pending.**

Evidence: ignored `output/playwright/actual-video-editors-20261117/`,
`output/playwright/actual-video-acceptance-20261117/` (initial failure),
`output/playwright/actual-video-acceptance-fixed/` (intermediate failure),
`output/playwright/actual-video-acceptance-verified/` (final 27 + 14 checks),
`output/review/actual-video-native-final/` and `output/review/actual-video-pipe.json`.
Reproduce with `tools/run-actual-video-acceptance.ps1 -Source <file> -Output <fresh-folder>`
and `python tools/verify-actual-video.py <folder> --source <file>`. This harness uses
the existing real output device; it does not record input or change device settings.
Its script/decoded expectations target the named 24.15-second 1080p60 file. Playback
temporarily reduces the test project's master gain and restores unity before export.

## Original voice design (November 17, 2026)

Unreleased working tree after `e989f7af`; see [bounded contract](video-dubbing-plan.md#optional-original-voice-design--november-17).

- **Pass:** 4,122 frontend tests / 325 files; 3 VoiceDesign Python protocol tests
  plus the existing 10 cloning and 4 transcription tests. Native headless checks:
  43 protected-reference, 81 speech and 91 production/video assertions. New checks
  cover forged designed references, private-description exclusion/recall, changed
  description/origin rejection and legacy reference compatibility.
- **Pass:** explicit real setup downloaded and verified all 11 pinned files
  (4,520,159,099 bytes), reusing the existing locked CPU environment. Real offline
  inference produced a complete 6.56-second 24 kHz original sample. Its reviewed
  protected reference generated 4.8 seconds of character speech with complete EOS
  and retained design/model/source attribution. Explicit adoption/acceptance,
  native insertion, Undo/Redo and project save were exercised.
- **Pass:** 16 subsequent packaged assertions across resumed verification and a
  fresh app: encrypted description recall, 800 px layout without horizontal overflow,
  sample deletion preserving the reference, private description recall from the
  reference after deletion/restart, project exclusion of private words/sample/vault
  paths, collection of exactly the adopted speech file, character/source recall,
  explicit reference deletion and continued verification of accepted output.
  No uncaught frontend errors were recorded.
- **Pass:** frontend production build, CMake Debug build/copy and sibling website
  typecheck. Existing Vite import/chunk/sourcemap diagnostics remain; no C++ build
  warnings/errors observed.
- **Diagnostic only:** first setup run reached the UI harness's five-minute watchdog
  after the model download completed. The harness now requests a longer owned review
  timeout. Async input/selection waits were corrected, and persisted output was
  reused for recall rather than rerunning model inference. This was not an audio
  engine crash. Evidence: ignored `output/playwright/voice-design-20261117/`,
  `output/playwright/voice-design-verified/`, `output/review/voice-design-native/`
  and `output/review/voice-design-all-tests.log`. Preview/reference QA assets were
  explicitly deleted; accepted QA output remains. The verified optional model stays
  installed for this Windows user.
- **Not asserted:** requested voice attribute match, naturalness, pronunciation,
  likeness, physical audition, native-speaker language quality, installed Release,
  other platforms or a general memory/performance guarantee. **96 kHz/16-sample
  deadline qualification remains pending.**

## Project editor redesign and video thumbnails (November 17, 2026)

Unreleased working tree after `e989f7af`. A static theme-matched design was rendered
and visually inspected before implementation, then compared with packaged screenshots.
See [design references and behavior](video-dubbing-plan.md#november-17-interface-and-timeline-review).

- **Pass:** full frontend suite: 4,115 tests / 324 files. After the final queue-admission
  case, 37 focused thumbnail/linked-video/preparation tests pass. Coverage includes
  deduplication, bounded concurrency/payload, off-screen withdrawal, deferred admission,
  source-clock keys, retirement, stale replies and old cleanup versus new subscriptions.
- **Pass:** 52 final packaged app checks: task-specific titles, 1,160 px desktop editor,
  side-by-side cue/script layout, on-demand Help, provider separation, no clipped cue
  rows, persistent selected cue, keyboard focus containment, and no horizontal overflow
  for all three primary editors at 800 px and 480 px. Final default dialogue view has
  131 visible words, including controls/cue text. The first visual review caught
  clipping caused by fixed-height cue buttons; final sizing and geometry checks pass.
  Speech explanations have no empty disclosure, and optional voice design stays
  collapsed by default after the subsequent feature was added.
- **Pass:** at 5 px/s the initial source head and tail have distinct pixels and
  both fit within 160×90. At 1/5/25/100/250/500/1,000 px/s the existing test
  counts visible thumbnails and verifies endpoint zoom changes reuse the same
  two cached source images. At 1 px/s the clip shows only the head. Per-end
  identity and geometry at every zoom still need their own assertions.
  See the [November 18 review](video-workflow-review.md). Native linked trim updates both source boundaries;
  Undo restores cached originals. A scrolling/zoom tour adds only bounded representative
  work; maximum active thumbnail requests stays two. No uncaught frontend errors.
- **Pass:** 28 additional packaged speech/preparation checks through the redesigned
  controls, including actual stock SSML and synthetic-reference Qwen generation,
  dictionary/phrase Undo, reviewed translation, saved controls, app restart, stale
  batch rejection, resume/adoption and retained media after journal deletion.
- **Pass:** 91 native Production Tools/video checks, frontend production build,
  CMake Debug build and copied assets/workers. Existing frontend chunk/import/
  sourcemap warnings remain; no C++ warnings/errors were observed.
- **Diagnostic only:** design and app screenshots under ignored
  `output/playwright/dubbing-redesign/`, `output/playwright/project-editors-verified/`
  and final `output/playwright/project-editors-final/`;
  workflow evidence in `output/playwright/dubbing-redesign-workflows/`. The tour is
  not a universal frame-rate or whole-session memory qualification.
- **Not asserted:** hardware recording/display sync, subjective audio/voice quality,
  broad VFR/high-resolution codec support, continuous filmstrip rendering, installed
  Release or other-platform acceptance. **96 kHz/16-sample deadline qualification
  remains pending.**

## Dubbing preparation and batches (November 17, 2026)

Implemented in the unshipped working tree after `e989f7af`.
Scope: [preparation and remaining model gates](video-dubbing-plan.md#p12p2-dubbing-preparation-and-resumable-batches).

- **Pass:** all 4,110 frontend tests in 323 files, plus a final focused run of
  95 speech/preparation/character/transcript tests after review fixes. Coverage
  includes old-document round trips, dictionary Undo/Redo and language precedence,
  longest-first nonrecursive substitutions, provider/expanded-text bounds,
  SSML-preview integrity, catalogue suggestions, delivery binding reuse, East Asian
  phrase planning, lost-text/overlap rejection, phrase/translation Undo, stale batch
  snapshots, duplicate identities, readiness and project retirement.
- **Pass:** 81 headless native speech checks, 37 protected-reference checks and
  91 Production Tools/video checks. New coverage exercises escaped SSML and actual
  installed-voice generation, durable queue creation/bounds, sequential completion,
  pre-start cancellation, stopping on failure with later cues retained, explicit
  retry with new identities, completed-result reuse, stale review rejection,
  recovery after audio publication before the batch commit, and journal deletion
  preserving audio. The first native run found missing batch-directory creation
  and an order-sensitive test comparison; both were corrected before final checks.
- **Pass:** ten Python cloning protocol tests and four reference-ASR tests.
  The cloning worker independently verifies substitutions/preview and rejects
  unsupported expression controls or expanded text over its bound.
- **Pass:** 28 packaged Debug WebView checks across two app processes. Real
  installed gender/language catalogue suggestions, dictionary Undo/Redo and spoken
  preview, saved stock emphasis/line-pause controls, actual Windows SSML output,
  long-script phrase Undo/Redo, reviewed translation creation, retained queue recall,
  edited-dictionary resume rejection, restored-dictionary resume, two exactly-once
  requests, explicit adoption and forget-with-audio-retention all pass. The same
  run registered a permitted artificial reference, generated one actual Qwen result
  with original `OpenStudio` and retained spoken `Open Stoodio`, confirmed EOS and
  normal clone controls, and deleted the owned test reference. Panel geometry fits
  an 800 px viewport; no uncaught frontend errors were observed.
- **Pass:** frontend production build, CMake Debug build, current copied assets/
  workers and updated website-guide typecheck. No C++ warnings/errors. Existing
  frontend chunk/import/sourcemap warnings remain; no release build was claimed.
- **Diagnostic only:** audio/files/screenshots under ignored
  `output/playwright/dubbing-preparation-final-20261117/`; native reports under
  `output/review/dubbing-preparation-native-final/`. Reproduce with
  `tools/run-dubbing-preparation-ui-review.ps1`, installed Windows English voices,
  the existing artificial-reference fixture and explicitly installed pinned Qwen
  runtime. It generates one stock request, one clone and two stock batch requests.
- **Not asserted:** subjective emphasis/pronunciation, human likeness, native-speaker
  language acceptance, automatic word timing, translated meaning/accuracy,
  physical recording/display sync, installed distribution or other platforms.
  Phrase intervals are manually reviewed and translations are supplied reviewed text.
  Journals are machine-local; warm-model/prompt reuse and new model integrations
  remain open. **96 kHz/16-sample deadline qualification remains pending.**

## Cloning output languages (November 17, 2026)

Bounded P1.2 continuation in the unshipped working tree after `e989f7af`.
No new model/runtime, performance investigation or deadline qualification.

- **Pass:** all 4,096 frontend tests across 322 files. Focused coverage includes
  ten-language generation/retention, legacy English compatibility, unsupported and
  mismatched labels, provider-language substitution, character binding Undo/Redo,
  project recall and non-English timing-fit eligibility. The focused run has 81 tests.
- **Pass:** nine cloning worker protocol tests and four reference-ASR tests.
  The worker verifies explicit names against the loaded model's supported list;
  Auto, unsupported tags and absent model support reject. Protected reference
  transcripts remain English-only with unchanged privacy/revision checks.
- **Pass:** 62 native speech checks and 37 protected-reference checks. Speech
  coverage includes ten output languages, primary-tag matching, mismatched and
  unsupported publication, existing fit/recovery/EOS policies and legacy English.
- **Pass:** 30 packaged Debug WebView checks across generation and fresh-process
  recall. A permitted artificial formant-speech reference with a reviewed English
  transcript produced Spanish (2.56 s), German (2.40 s) and Japanese (3.52 s), each
  mono 24 kHz with explicit EOS and matching language/reference-text policy. All
  three were adopted, accepted, collected and reopened with their exact language
  and character binding. Japanese timing fit produced 3.344 s (95%) while retaining
  language and original identity. Deleting the test reference preserved verifiable
  generated audio. No uncaught frontend errors. An initial test-fixture duplicate
  cue/character ID correctly rejected; the corrected fixture passes. Both owned
  test references were removed.
- **Pass:** frontend production assets, CMake Debug build (no C++ warnings/errors),
  and updated website-guide typecheck. Existing frontend chunk/sourcemap warnings
  remain. No release/package/signing claim is made.
- **Diagnostic only:** generated audio and screenshots under the ignored
  `output/playwright/cloning-languages-20261117/`; native reports under
  `output/review/cloning-languages-native/`. The existing synthetic fixture cannot
  establish human speaker likeness or native pronunciation.
- **Not asserted:** subjective quality, intelligibility, pronunciation, dialects,
  code-switching, human likeness or native-speaker acceptance in any language.
  Chinese/Korean/French/Russian/Portuguese/Italian were checked through model metadata
  and protocol/state tests, not actual generation in this slice. English actual
  generation evidence belongs to the preceding transcript slice. No new physical
  audio, video sync, installer or other-platform qualification was performed.

Reproduce the packaged checks with `tools/run-cloning-languages-ui-review.ps1`
using a fresh output directory, the prepared artificial-reference fixture and the
already explicitly installed pinned model. The harness runs three short requests,
one timing fit and one app restart; it does not download or auto-retry synthesis.
Native-speaker audition remains the acceptance gate. **96 kHz/16-sample deadline
qualification remains pending.**

## Protected reference transcripts (November 17, 2026)

P1.2's bounded editable-transcript continuation is implemented in the unshipped
working tree after `e989f7af0371e445be88fe5af112bf433fc7d640`. See the
[contract](video-dubbing-plan.md#p12-protected-editable-reference-transcripts).
No automatic transcription, additional model/package download or deadline run.

- **Pass:** 4,072 frontend tests / 321 files. Eleven new cases cover text bounds,
  canonical hashes, metadata-only provenance, explicit review, revision dispatch,
  stale/missing references, clear, unchanged project Undo, character fingerprint
  retirement, exact output-mode validation and portable accepted attribution.
- **Pass:** eight Python protocol tests. Transcript words come only from the
  decrypted record, whose metadata must match the captured request. Legacy/cleared
  records retain speaker-only mode; nonempty words select reference-text mode.
  Changed/malformed records reject, capped output still requires a final EOS, and
  arbitrary provider exceptions cannot expose private words in worker reports.
- **Pass:** 32 native protected-vault checks, including 13 transcript cases:
  legacy empty recall, review requirement, canonical save/hash/revision, unchanged
  audio/permission, stale-generation/save rejection, encrypted words, metadata-only
  catalogues, overlong rejection preserving the file, clear/no-op behavior,
  wrong-audio identity and exclusion while another thread owns the reference lease.
  Original tamper/delete/cancellation/worker-retirement checks also pass.
- **Pass:** 37 native speech checks, including four output-mode checks for legacy
  cloning, transcript cloning, a mismatched mode and missing end-of-speech. Existing
  stock voices, cancellation, history/recovery, source hashes and timing-fit
  length/PCM invariants remain passing.
- **Pass:** 25 real packaged Debug/WebView checks (19 initial + 6 restarted).
  The native vault receives a newly generated 5.923-second artificial eSpeak formant
  reference with exact known words and explicit QA-only permission. No human voice
  is used. The editor enforces review, saves/loads/discards/clears, and rejects a
  stale writer. Character binding reuse rejects after a transcript revision until
  explicitly saved again. One successfully published Qwen reference-text request
  uses the already-installed pinned runtime: 2.88-second mono 24 kHz PCM24 WAV,
  final EOS confirmed, recorded inference time about 16 seconds on this run.
  This duration is diagnostic, not a performance promise. A separate WAV read checks
  rate/channel/format, nonzero audio, exact recorded duration and file SHA-256.
  It does not assess speech correctness, intelligibility or likeness.
- **Pass:** adopted/accepted output retains transcript revision 1 while later
  save/clear operations reach revision 3. Native project save/collection contains
  the generated WAV and metadata, without private reference words/audio. A fresh
  app/profile reloads both project and protected words. Deleting the owned QA
  reference removes its transcript while original fixture and accepted output
  remain; speech history can still verify the result. No uncaught frontend errors;
  normal and 800×800 screenshots inspected without editor horizontal overflow.
- **Pass:** frontend production build, CMake Debug and current copied assets,
  website guide typecheck and whitespace checks. Deprecated WAV-writer calls in
  touched native paths were migrated to the current JUCE options API; existing
  timing-fit PCM checks cover unchanged float output. Task-owned processes exit
  normally and ports 5183/9351 are free at handoff.
- **Not_asserted:** human-reference likeness, subjective speech quality, exact-word
  correctness, physical recording/playback/display sync, installed Release/Store,
  other Windows users/platforms and forced disk/power-loss coverage.
  **96 kHz/16-sample deadline qualification: pending.**

The first packaged inference reached EOS but the shared WAV validator rejected the
new mode because it still required the old policy string. That validator now checks
the mode against captured transcript metadata, with native coverage for both modes;
the subsequent packaged run passes. An earlier native corruption fixture appended
to a reused JUCE MemoryBlock; clearing it before reloading restores the intended
single-envelope tamper test. These failed attempts are not passing evidence.

Evidence: `output/review/reference-transcript-{tests,python-final,build,debug-handoff,website-types}.log`,
`output/review/reference-transcript-native-final/checks.json`,
`output/review/reference-transcript-speech-handoff/checks.json`, and
`output/playwright/reference-transcript-20261117-final/{initial-checks,recall-checks,audio-checks,fixture}.json`.
Packaged reproduction uses `tools/run-reference-transcript-ui-review.ps1 -Output
<fresh-directory>` and the explicit artificial fixture at
`output/review/reference-transcript-fixture/fixture.json`; the QA launcher disables
hardware audio. Native vault and speech regression entry points remain documented
below. `python build.py dev --run` needs no pre-running server; Debug/frontend are current.

## Character voice bindings (November 17, 2026)

Bounded P1.2 character bindings are implemented in the unshipped working tree after
`e989f7af0371e445be88fe5af112bf433fc7d640`. See the
[contract](video-dubbing-plan.md#p12-reusable-character-voice-and-control-bindings).
This slice uses existing providers and changes no native speech/DSP implementation.

- **Pass:** 4,061 frontend tests / 320 files, including 17 new binding cases.
  Coverage includes legacy documents, supported controls, exact-ID dispatch,
  missing-voice rejection, fresh availability checks, language conflicts, stale
  project replies, locking, Undo/Redo, accepted-take retention, project validation/
  relinking, incorrect result attribution, clone reference/permission fingerprints
  and explicit unavailable-runtime behavior without automatic setup.
- **Pass:** 21 packaged Debug/WebView checks (16 initial + 5 restarted), using two
  separate app processes/profiles. An actual installed Microsoft Heera/en-IN voice
  generates a second character cue with the saved 1.25 rate / 0.95 pitch. Saving,
  replacing, clearing and Undo preserve accepted audio; character rename keeps the
  binding. Native save/collection includes the adopted WAV and binding metadata;
  the restarted app restores the accepted take and resolves the installed voice
  without generating automatically. No uncaught frontend errors; normal and
  800×800 screenshots inspected, with no character-panel horizontal overflow.
- **Pass, controlled fixtures:** missing stock catalogue and synthetic clone
  reference/runtime responses exercise the actual packaged binding controls.
  Missing voice, unavailable runtime and changed permission fail explicitly.
  Clone bindings retain a fingerprint, not private reference paths/audio/permission
  text. These fixtures do not register real references, perform inference, download
  models or qualify protected-vault behavior again; service tests cover dispatch.
- **Pass:** frontend production build, CMake Debug with current copied webui,
  website guide typecheck and changed-file whitespace/asset checks. The owned
  apps exit normally; no task listener remains on 5183/9351. No broad performance
  or deadline run was made.
- **Not_asserted:** subjective speech quality/pronunciation/likeness, cloning
  inference, physical playback/recording/A/V sync, installed Release/Store and
  other platforms. **96 kHz/16-sample deadline qualification: pending.**

The character editor now preserves the optional binding when changing name/default
language. Existing accepted takes remain independent of future generation defaults.
Earlier harness attempts used the wrong native cue-attribution field and an invalid
mock catalogue availability flag; the passing run below corrects those test fixtures.

Evidence: `output/review/character-voice-{focused,tests,build,debug,ui,website-types}.log`,
`output/playwright/character-voice-20261117-final/{initial-checks,recall-checks,initial-result}.json`
and the normal/narrow screenshots. Reproduce with
`tools/run-character-voice-ui-review.ps1 -Output <fresh-output-directory>`.
The existing QA launch profile disables hardware audio. Manual launch later is
`python build.py dev --run`; CMake Debug and bundled frontend are current and no
pre-running server is required.

## Speech controls and timing fit (November 17, 2026)

Bounded P1.2 controls/fit is implemented in the unshipped working tree after
`e989f7af0371e445be88fe5af112bf433fc7d640`. The [contract](video-dubbing-plan.md#p12-bounded-speech-controls-and-timing-fit)
keeps broader adopted speech controls/phrase alignment and exact-file listening
open. This is not a release, language-quality or physical-sync qualification.

- **Pass:** 4,044 frontend tests / 319 files. Eleven added cases cover actual-language
  filtering/tag matching, pitch/rate/language dispatch and rejection, measured
  duration/rate estimates, explicit fit ownership without project mutation,
  bounds/chained-fit rejection, derived provenance validation, stale-project/source
  replies, assignment changes, native time serialization, acceptance retention,
  Undo/Redo and portable attribution. Existing speech/cloning/dialogue tests pass.
- **Pass:** 33 native speech checks on the final Debug binary. Real Microsoft David
  synthesis exercises pitch/rate controls; its 5.160-second original produces a
  4.644-second fit with retained parent/hash. Reopen/recovery, cancellation before
  and during offline work, changed scripts/sources, wrong voice language, ratio/
  pitch bounds, duplicate ownership and original-file preservation pass. A unity
  fit has exact decoded PCM parity; 80%/125% stereo fixtures retain both channel
  edges with the expected length. These are deterministic renderer checks, not
  evidence that speech sounds transparent or artifact-free.
- **Pass:** 18 packaged Debug/WebView checks. The selected dialogue cue opens in
  generation, actual installed languages filter voices, and Microsoft Heera/en-IN
  produces a real result at requested 1.25 rate / 0.95 relative pitch. Its original
  4.571250 seconds becomes a separately owned 4.114125-second fitted result.
  Creation changes no takes/acceptance; explicit adoption retains the previously
  accepted take and supports Undo/Redo. Explicit re-acceptance inserts the measured
  fitted source. Native save/collection/reopen retains both files and parent
  attribution. No uncaught frontend errors; normal and 800×800 screenshots inspected.
- **Pass:** five independent float-WAV checks: exact fitted frames (65,826 mono
  samples at 16 kHz), finite samples, silent preroll/tail in the real stereo 48 kHz
  arrangement render, and zero error at aligned source-sample positions after
  insertion at one second. This demonstrates placement and source/render agreement,
  not speech intelligibility, naturalness or lip sync.
- **Pass:** frontend production build, CMake Debug build with current copied webui,
  website guide TypeScript checks and whitespace review. Owned app/browser helpers
  exited; no task listener remains on 5183/9351. No new voice model/provider was
  downloaded or enabled. No deadline or broad performance run was made.
- **Not asserted:** listening, pronunciation, speaker likeness, non-English
  native-speaker acceptance, physical playback/recording/display sync, installed
  Release/Store or other platforms. Qwen inference itself was not requalified in
  this controls/fit slice. **96 kHz/16-sample deadline qualification: pending.**

The packaged test found a real adoption issue: native JSON shortened a floating-point
cue boundary by less than one nanosecond, so strict equality falsely treated the cue
as changed. Comparison now tolerates at most one nanosecond and a regression still
rejects a 1 ms edit. No broad timing tolerance or automatic cue rewrite was introduced.

Evidence: `output/review/speech-p12-tests-final.log`,
`output/review/speech-p12-native-final/checks.json`,
`output/review/speech-p12-frontend-build-verified.log`,
`output/review/speech-p12-debug-verified.log`,
`output/review/speech-p12-website-typecheck.log`, and
`output/playwright/speech-p12-20261117-verified/{result,decoded-checks}.json`.
Reproduce the packaged case with `tools/run-speech-controls-ui-review.ps1 -Output
<fresh-output-directory>`, then `python tools/verify-speech-fit-audio.py <directory>`.
The QA profile disables hardware output. Native checks use
`OpenStudio.exe --speech-regression-headless --report <fresh-directory>/checks.json`.

Manual launch later is `python build.py dev --run`; CMake Debug and bundled frontend
are current and no pre-running server is required.

## Dialogue cues and rehearsal (November 17, 2026)

P1.1 is implemented in the development working tree after
`e989f7af0371e445be88fe5af112bf433fc7d640`. This closes the bounded implementation
in [the dubbing plan](video-dubbing-plan.md#p11-implementation-and-bounds), not
release qualification, hardware recording or listening acceptance.

- **Pass:** all 4,033 frontend tests / 319 files. Nineteen dialogue cases cover
  optional old-project migration, speech SRT offset/character import and Undo,
  retained alternatives/acceptance, review after edits, project validation/relinking,
  native-confirmed take-window insertion/Undo/Redo, longer-take rejection and
  explicit extension/reacceptance, validation and retired-project replies.
  Rehearsal coverage includes pre/cue/post phases, empty/end auto-stop exclusion,
  cancel during pending seek, recording takeover during preparation and playback,
  stale clock replies, cue changes, stalled audio clock and unchanged Loop settings.
  The older vocal insertion entry point also enforces acceptance and the accepted
  source window. Speech tests preserve an accepted take when a generated alternative
  is adopted and require complete speech to fit instead of silently truncating it.
- **Pass:** 22 packaged Debug/WebView checks through the new visible controls.
  A two-cue scene imports with offset, character and language; a selected recording
  retains its explicit source window; alternatives preserve acceptance; script edits
  require review and Undo restores it. Native insertion/Undo/Redo, long-speech
  rejection, explicit extension, speech SRT export, native save/reopen and collected
  project reopening retain both take files and their source windows.
- **Pass:** the actual native renderer exports a four-second stereo float WAV.
  Independent PCM inspection confirms its sample count and that a source tone at
  0.7–0.9 seconds appears at 1.45–1.65 seconds after inserting a take with source
  offset 0.25 at timeline 1.0. Earlier/later output is silent. This is a deterministic
  placement check, not speech-quality or subjective audio acceptance.
- **Pass:** controlled positions sent through the actual native transport bridge
  exercise rehearsal pre-roll, cue, post-roll, completion and explicit Stop, with
  linked picture visible. The QA profile disables physical audio. Take audition
  correctly reports that no output is available; it does not simulate playback.
  This does not establish real-time playback/recording or lip-sync accuracy.
- **Pass:** normal and 800×800 screenshots inspected; the compact rehearsal view
  keeps controls, saved text and picture readable without horizontal overflow.
  No uncaught frontend errors. Frontend production build, CMake Debug build and
  website guide TypeScript checks complete. Debug contains the current webui.
  Owned review processes exited; no review/dev listener remains on 9351/5183.
- **Not asserted:** physical recording continuity, listening, pronunciation,
  speaker likeness, device/display latency, automatic ADR punch or installed
  platform/release acceptance. **96 kHz/16-sample deadline qualification: pending.**

Evidence: `output/review/dialogue-p11-tests-final.log`,
`output/review/dialogue-p11-frontend-build-final.log`,
`output/review/dialogue-p11-debug-build-final.log`,
`output/review/dialogue-p11-website-typecheck.log`, and
`output/playwright/dialogue-p11-20261117-verified/result.json` plus screenshots and
`accepted.wav`. Reproduce the packaged bounded scene with
`tools/run-dialogue-ui-review.ps1 -Source <linked-video-fixture>` into a fresh
output directory. This uses an isolated QA profile and controlled native clock.
The initial harness incorrectly expected audition success with hardware disabled;
its assertion was corrected to require the actual unavailable-output error.

P1.2 expanded speech controls/timing fit is next, not implemented by this slice.
Manual launch later: `python build.py dev --run`; no pre-running server is needed.

## Video export (November 17, 2026)

P0.3 is implemented in the development working tree after
`e989f7af0371e445be88fe5af112bf433fc7d640`. This closes the bounded implementation
pass in [the dubbing plan](video-dubbing-plan.md#p03-implementation-and-bounds),
not release qualification or user listening/physical sync acceptance.

- **Pass:** 4,013 frontend tests / 318 files. Seven new planning cases cover
  picture precedence independent from audio mute, disabled/range-filtered picture,
  retained offsets/crop, SRT clipping/rebasing, end-frame rounding, conservative
  full-picture-copy eligibility and invalid/stale stem/bound inputs.
- **Pass:** 88 native production checks, including 35 delivery checks. Controlled
  numbered frames at 24/25/30, 24000/1001, 30000/1001 and 60000/1001 plus one VFR
  input exercise decoded picture selection, nonzero source PTS, non-keyframe
  trim, gaps, end and crop; decoded float PCM retains exact stereo pulse positions
  and sample length. No-overwrite and cancellation during audio rendering preserve
  publication boundaries and remove owned staging. Existing 53 production checks
  remain passing. Evidence: `output/review/video-p03-native.json`.
- **Pass:** 12 packaged Debug/WebView checks: actual export buttons produce edited
  MKV and MP4, reject an existing folder, cancel without publishing partial output,
  copy unchanged picture, render with a real built-in limiter at 10 ms lookahead,
  and fit the export panel at an 800×800 viewport. No uncaught frontend errors.
  The QA profile disables hardware audio. Screenshots were inspected.
- **Pass:** 21 independent decoded-output checks in
  `output/playwright/video-p03-20261117-fx/decoded-output-checks.json`. All 103
  decoded frames of each 4.12-second encoded delivery match crop, top-picture
  overlap, muted-track picture independence and black gaps/tail. Cropped aspect
  fits with black bars. The master includes linked 500 Hz audio and a 44.1 kHz
  1 kHz layer, excludes muted 300 Hz source audio, and equals a separate native
  master render exactly. Matroska PCM equals that mix sample-for-sample.
  AAC decoding has zero measured correlation offset; its raw decoder output has
  896 final padding samples, recorded separately from the muxed duration.
  Stems share bounds, SRT times match, and the copy fixture preserves every decoded
  picture byte. Lookahead-FX mux audio equals its independent native render and
  prepared mix exactly; this does not qualify every vendor/plugin latency path.
- The initial decoded checks caught empty picture segments from absolute-seek
  handling and early audio termination when a global video frame limit stopped
  muxing. Relative input seek with retained timestamps and a video-filter frame
  limit corrected those paths. A crop QA expectation was corrected to use a
  rectangle whose aspect actually requires letterboxing; equal-aspect crops do not.
- **Pass:** frontend production build, CMake Debug build with updated packaged UI,
  website guide TypeScript and changed-file whitespace checks. No release build,
  upload or signing action was performed.
- **Not asserted:** perceived audio quality, physical display/interface sync,
  installed Release/Store/macOS/Linux, broad codecs/HDR/rotation/interlace,
  long-form/high-resolution capacity or every FX/vendor state. H.264 encoding is
  unavailable in the bundled runtime; current MP4 encoding is MPEG-4 Part 2.
  FFprobe's audited pinned runtime archive remains a separate release gate.
  96 kHz/16-sample deadline qualification remains **pending**.

Repeat the focused checks with `npx vitest run src/__tests__/videoExport.test.ts`
from `frontend`, `OpenStudio.exe --production-regression-headless --report <absolute-json>`,
and `tools/run-video-export-ui-review.ps1 -Source <offset-fixture.mkv> -Output <new-folder>`.
The UI fixture folder also contains `blue.mp4` and `layer44100.wav`; the fixture
sources are recorded in the local QA evidence. Decode its output with
`python tools/verify-video-export.py --output <folder> --source-folder <fixture-folder>`
(requires NumPy). The user's normal handoff remains `python build.py dev --run`,
with no pre-running server.


## Paired video editing and playback (November 17, 2026)

The bounded [P0.2 slice](video-dubbing-plan.md#p02-implementation-and-bounds)
supersedes P0.1's single header and linked still-frame viewer. Each imported video
now shows a picture header and linked-audio header using the existing track style.
This closes the implementation pass; hardware/installed-platform acceptance stays
open and P0.3 video export is not implemented.

- **Pass:** all **4,006 frontend tests / 317 files**, including 18 linked-video
  cases. Added coverage includes paired row heights/hits, source-frame gesture
  quantization and bounds, crop validation/Undo/recall, normal split commands,
  picture-vs-audio Delete and all-segment audio-header Delete/Undo. A new import
  cycle exposed by the full suite was removed through deferred action dispatch.
- **Pass:** all **53 native production checks**. A real grayscale frame sequence
  with nonzero PTS tests decoded picture pixels against requested source times;
  forward requests reuse one decoder, large seeks/loop-backs retire old frames,
  and explicit close retires the process. This is a deterministic fixture check,
  not physical A/V sync or a broad-codec qualification.
- **Pass:** **28 packaged Debug/WebView checks**. Real mouse gestures move picture
  and audio rows and trim the picture edge; a real audio-header click + Delete key
  preserves picture and hides only the source-audio row. Undo restores it. Crop
  survives save, media collection and reopen; stopped Next frame changes the
  actual native transport and displayed frame. Prior P0.1 native audio-export
  bounds/removal/restoration checks still pass. The first packaged gesture attempt
  caught and corrected selection stopping the canvas drag event.
- **Pass, controlled scope:** 22 native seek updates at about 25 updates/second
  delivered 21 distinct displayed frames. Maximum reported frame/native-capture
  difference was **0.016100000000000003 seconds**, below one 30000/1001 source
  frame. The frame-number pixel fixture independently exercises actual decode.
  This is explicitly `controlled_native_seeks_no_hardware_clock`; no real audio
  device, speaker/display latency, sustained playback capacity or heavy-session
  deadline claim follows from it.
- **Pass:** actual browser screenshot pixels from a four-quadrant source confirm
  the retained crop rectangle. Header/picture screenshots were inspected. Long
  clip names use one-line ellipsis rather than wrapping over the second label.
- **Pass:** frontend production build, CMake Debug build, website guide TypeScript
  check and documentation/patch whitespace checks. The standard handoff remains
  `python build.py dev --run`, without a pre-running Vite server.
- **Not asserted / pending:** human playback/listening/physical sync, installed
  Release/Store, macOS/Linux, high-resolution/long-form/VFR/rotation/broad codecs,
  heavy sessions, optional disk proxies, and the audited/pinned FFprobe runtime
  archive. Mixed/multi-segment linked editing, cross-track unlinking and
  ripple/roll/slip/stretch remain outside this slice. Video export remains P0.3.
  **96 kHz/16-sample deadline qualification remains pending.**

Evidence: `output/review/video-p02-*` (build/type/full-suite logs, native JSON and
quadrant fixture); `output/playwright/video-p02-20261117-crop/` (28-check result,
`picture-clock.json`, `crop-pixels.json`, actual native projects/audio exports and
screenshots). `tools/run-linked-video-ui-review.ps1` accepts the same two-second
30000/1001 picture with PTS 10 s / source audio PTS 10.5 s; the quadrant variant
adds independent crop inspection. Test-owned application/WebView/decoder trees
are retired by the process owner, including on failure.

## Linked video import (November 17, 2026)

The [dubbing plan](video-dubbing-plan.md) adopts all compared OmniVoice capability
groups. P0.1 is implemented in the development checkout: one video owner/header,
shared picture/audio interval, explicit linked edits and retained source audio.
This closes the bounded implementation pass, not user/release acceptance.

- **Pass:** 4,000 frontend tests / 317 files, including 12 new linked-video cases:
  repeated imports, shared split/trim, audio-only remove/restore, silent video,
  tab reactivation/Undo, retired replies, failed publication/rollback, metadata
  validation, project roundtrip/relinking and unsupported destination guards.
- **Pass:** 38 native production checks. Actual generated movies cover a silent
  source, 30000/1001 FPS, picture PTS 10 s / audio PTS 10.5 s, leading PCM silence,
  exact prepared frame length, absolute picture seek, replaced-source rejection
  and original-file immutability. A regression checks that container offset/audio
  tails cannot inflate picture duration. All 37 existing project-media checks pass after
  preserving copied media modification times.
- **Pass:** 19 packaged Debug/WebView checks through the real bridge, including
  two imports/two visible video headers, visible edit/Undo/Redo controls, split,
  audio removal/restoration, native save/reopen, original-video + two-prepared-WAV
  collection, collected-project reopen and actual decoded picture. Screenshots
  were inspected. Native audio exports independently check 192,000 float frames
  at 48 kHz stereo: exact silence outside 1–2 s, audible test-signal magnitude
  inside that interval, complete silence after source-audio removal, and signal
  restoration. These are digital timing/contribution checks, not listening or
  video export qualification.
- **Pass:** frontend production build and CMake Debug build; the packaged UI does
  not require a running Vite server. The user can run `python build.py dev --run`.
- **Pending:** audited/pinned Windows runtime archive with FFprobe. This test used
  the installed system FFprobe; the existing pinned FFmpeg archive lacks it.
  The source runtime recipe includes FFprobe for the next audited publication.
  Missing FFprobe is an explicit error before a track is created.
- **Not asserted:** hardware/listening, installed Release/Store, macOS/Linux,
  broad codec/VFR/long-form compatibility or physical lip sync. Direct timeline
  gestures, crop, continuous frame-locked video and actual video export are later
  slices. 96 kHz/16-sample deadline qualification remains **pending**.

Evidence: `output/review/video-import-20261117/` (build logs, full frontend run,
native production/media reports) and
`output/playwright/linked-video-20261117-final/` (19-check result, screenshots,
native project/collection and actual audio exports). Reproduce UI checks with
`tools/run-linked-video-ui-review.ps1 -Source <delayed-picture-fixture.mkv>`;
the harness expects the documented two-second fixture with PTS 10/10.5 s. Its
process owner stops the entire test app/WebView tree even on failure.

## Local collaboration prototype (November 17, 2026)

The [bounded shared-placement prototype](realtime-collaboration.md) is a self-hosted
Windows/local-machine planning board. Go for local user testing; **no-go for production
cross-machine realtime co-editing**. No audio deadline work was attempted.

- **Pass:** all **3,988 frontend tests / 316 files**, including 16 collaboration
  cases for bounded/immutable source and object identities, missing/duplicate data,
  selected-base capture without paths/plugin state, unsupported sources, retired
  projects, explicit reviewed versions, draft-version preservation, viewer/revoked
  roles, missing/changed media/trims, native-confirmed application/Undo/Redo, rollback
  and failed-rollback blocking. These unit bridge boundaries are mocked; native/TLS
  and packaged checks below use actual service processes and native publication.
- **Pass:** **21 Python server/TLS/queue checks** cover concurrent same-object edits
  (one acceptance plus retained conflict), independent objects, duplicate/reordered
  operations, altered IDs/authors, author-aware inverse edits, SQLite recall, role/
  revocation checks before dedup acknowledgement, membership/edit/media quotas,
  orphaned published-media accounting, hash/format/missing/corrupt media and deletion.
  Real local TLS checks use app-local certificates, reject a hostname mismatch and
  invalid trust input, preserve sealed credentials, replay a lost acknowledgement
  once, and retain/reconnect an offline queue. The real TLS corruption test first
  downloads valid media, changes the owned server fixture and rejects the next download.
- **Pass:** **24 native headless checks** use the real owned Python TLS service,
  actual certificate creation, independent client stores/helper processes and native
  filesystem operations. Host start occurs on a separate control thread; stop/resume
  and process-owned leases work across threads. Coverage includes public-state token
  exclusion, second editor/viewer clients, ordered/deduplicated replies, retained
  conflicts, author Undo protection, client/host restart, explicit upload/download,
  confirmed corruption injection/rejection, revocation, deletion and original/
  retained-media preservation. This mode constructs no audio device or app window.
- **Pass:** **31 packaged checks across two independent Windows Debug app processes**
  use the actual store/bridge/UI, native graphs and localhost service. Hosting needs
  explicit metadata consent, invitation defaults to Viewer, and actual native private
  invitation import connects the second editor. Polling preserves unsent drafts;
  peer changes require explicit draft reset. Both apps apply shared markers/clip
  positions only after review, with native confirmation; local Undo/Redo leaves shared
  data independent. Explicit upload/download, host stop/resume with offline replay,
  480/900/1440 CSS-pixel layouts/control focus/height, project save/recall, source
  playback-graph export, revocation and room/credential cleanup pass. No uncaught
  frontend errors occur. OS file pickers are not automated: private invitation
  export/import uses the real native API, without substituting a network/provider.
- **Pass:** independent RIFF/FFmpeg checks verify the original 16 kHz mono PCM WAV
  (16,000 frames) and final 48 kHz stereo export (288,000 frames). The exported source
  is silent before the five-second placement and has finite nonzero signal in the
  intended clip window. These are deterministic file/routing checks, not listening
  quality, synchronization latency or hardware performance evidence.
- **Pass:** frontend notices/TypeScript/Vite, CMake Debug/copy with no C++ warnings
  in the final build, website guide TypeScript and relevant documentation paths.
  The final distribution/helpers match Debug assets, and protected user project,
  audio settings and NAM presets retain their hashes. Owned apps, service/helper
  processes and review/dev listeners are stopped at handoff.
- **Fail, superseded harness runs:** the original native-suite 60-second wrapper
  expired before its many one-shot process requests completed; the bounded suite
  now has an outer 180-second limit with progress records. A later corruption
  injection could not replace a long-named owned fixture (248/255-character target
  before JUCE's longer temporary filename), so it had not actually damaged the
  source. The corrected short fixture uses an in-place write and verifies its
  changed hash before asserting rejection. Earlier failing artifacts are retained;
  they are not counted as qualified passes. SQLite handles were also closed before
  Windows directory deletion; certificate setup now avoids inherited PowerShell
  module-path assumptions and asserts a genuinely ephemeral CNG key. The initial
  QA key was removed only after its public key matched the owned test certificate.
- **Not_asserted:** real-user acceptance, listening/physical I/O, installed Release/
  Store/macOS/Linux, separate Windows users/machines, internet/LAN behavior,
  adversarial service operations, sustained capacity or physical disk/power faults.
  Same-account instances verify token roles, not isolation from another process
  using that Windows account. Production accounts, backup/migration, certificate
  renewal, abuse controls, broader commands and live remote audio remain separate.
  **96 kHz/16-sample deadline qualification remains pending.**

Final evidence:
`output/review/realtime-collaboration-20261117/` contains
`frontend-all.log`, `frontend-focused.log`, `frontend-final-build.log`,
`python-final.log`, `debug-handoff.log`, `website-typecheck.log`,
`packaged-qualified.log`, `audio-qualified.log`, `source-and-build-handoff.json`
and `process-handoff.json`. The shorter native fixture/report is
`output/review/collab-native-20261117/result.json` (with native progress records).
`output/playwright/realtime-collaboration-20261117-qualified/` contains the two-app
31-check result, screenshots, separate saved project copies, route report and
independent `audio-analysis.json`. The earlier two-app run passed 28 functional
checks before the final quota/retirement review and expanded layout assertions;
its artifacts remain separate. No service was published or production promoted.


## Local voice cloning (November 16, 2026)

The separately authorised [bounded cloning continuation](speech-synthesis.md) adds
one experimental local Qwen3-TTS 0.6B CPU runtime. This is development behavior,
not an installed-release or human-speaker likeness qualification.

- **Pass:** all **3,972 frontend tests / 315 files**, including 12 cloning cases
  for explicit synthesis permission, exact model/English/output bounds, catalogue
  validation, captured selected-reference hashes, unsupported/missing cues, changed/
  deleted reference errors, retired projects, explicit adoption/Undo/Redo, recall,
  reference deletion and exclusion of private reference paths from project media.
  Provider boundaries in these unit tests are mocked; real inference is separate.
- **Pass:** **19 native cloning checks**, **17 existing real stock-speech checks**
  and **29 existing production checks**. Native cloning covers exact selected
  intervals, scope/permission requirements, encrypted audio/permission storage,
  same-user decryption, changed/copied/deleted reference identities, deletable corrupt
  entries, source preservation, silence/short/long/bad intervals and owned worker
  cancellation/timeout retirement. Analytic native signals are protocol fixtures,
  not spoken-reference or quality evidence.
- **Pass:** **four Python protocol tests** require an actual final EOS token,
  reject cap exhaustion, validate missing/changed model identities before inference
  and check atomic JSON results. The complete model/configuration/tokenizer and
  Windows/Python 3.13 CPU dependency pins were installed and checked in an isolated
  environment. Model payload is 2,516,104,532 bytes; installed runtime was about
  3.86 GB on this machine. No shared/system package environment was changed.
- **Pass:** **27 packaged Windows Debug checks / two fresh app profiles/processes**
  use actual native vault registration, local inference, journals and insertion.
  One fixed original artificial formant-speech reference (no human identity) and
  short script cover permission/short-reference denial, visible interval/scope,
  cancellation without implicit project edits, complete generation, explicit
  adoption/insertion with Undo/Redo, save/restart, private-reference recall/deletion,
  retained result verification/export after deletion and missing-reference errors.
  UI fits 480/900/1440 CSS-pixel viewports. Preview activation is enabled; physical
  preview playback and the OS file picker were not automated. Registration uses
  the real native API without substituting a provider or reference decoder.
- **Fail, superseded baseline:** the first greedy generation produced 19.92 seconds
  by exhausting the token cap. Duration checks alone had accepted it. That artifact
  is retained only as diagnostic evidence; it is not accepted speech. The corrected
  worker uses the pinned upstream sampling defaults/seed 42 and checks the actual
  talker's final EOS before publication. The same reference/script then produced
  a **3.44-second, mono 24 kHz PCM24** source with confirmed EOS. That is structural
  completion, not an intelligibility or word-coverage assertion.
- **Diagnostic_only:** the corrected packaged generation took approximately 33.75
  seconds in the first corrected run and 46.08 seconds in the final qualified run
  with concurrent export checks. These are not controlled comparisons. A sampled
  earlier CPU process used about 7.16 GB
  private/4.91 GB working memory; this was not a peak/capacity or controlled latency
  benchmark. Export/recall PCM and spectra are diagnostics, not speaker likeness.
- **Not_asserted:** exact-artifact listening, human-reference likeness, pronunciation/
  naturalness, bad/noisy real speech, physical interface/preview, installed Release/
  Store and other platforms, forced physical disk-full/power-loss endurance, voice
  conversion, singing, training and broader languages. User audition with a permitted
  human reference remains the final gate. **Deadline qualification stays pending.**

Evidence: `output/review/voice-cloning-20261116/` and
`output/playwright/voice-cloning-20261116-eos/`. The latter contains the corrected
18 initial and nine restart assertions, project/provenance, screenshots and audio.
`voice-cloning-20261116-status` contains the superseded greedy baseline; its 28 UI
checks do not validate that truncated audio. Earlier timeout/staging harness logs
are retained separately and are not counted as qualified runs. The final `voice-cloning-20261116-qualified` run repeats all 27 workflow checks on
the current Debug binary after correcting an existing sample-boundary conversion:
4.44 seconds at 24 kHz no longer loses a sample through binary decimal truncation.
Genuine fractional-sample truncation remains unchanged. All **543 native render/export
checks** and six independent export metadata/PCM checks pass. The four independently
decoded speech files pass: native stock speech and packaged clone each contain
82,560 mono frames at 16/24 kHz respectively; final export and recalled export each
contain **213,120 stereo frames at 48 kHz** including one second of timeline offset.
Export/recall PCM matches exactly in this fixture (diagnostic only). Earlier two-frame
short exports under `voice-cloning-20261116-eos` remain superseded evidence.

Final logs/reports: `frontend-qualified-tests.log`, `frontend-focused-final.log`,
`python-protocol.log`, `setup-final.json`, `debug-export-boundary.log`,
`native-handoff/*/result.json`, `render-final/*/render_export_regression_result.json`,
`render-regression.log`, `packaged-qualified.log`, `audio-qualified.log`,
`website-typecheck.log` and `source-and-build-handoff.json`. Debug frontend/assets
and packaged worker/lock/notices are current. Protected project/settings/preset
hashes and task-owned process/port cleanup are checked at handoff.

## Local stock speech (November 16, 2026)

The [first stock-speech slice](speech-synthesis.md) uses the installed Windows
Microsoft SpeechSynthesizer. That first slice did not add cloning; the separately
authorised continuation is documented above. This is development
behavior, with pronunciation/listening acceptance deferred.

- **Pass:** all **3,960 frontend tests / 314 files**, including 14 new speech cases
  for old/new project/provenance validation, actual-voice protocol bounds, captured
  cue/rate requests, real-error propagation, replacement documents, explicit adoption
  and one Undo/Redo, duplicate adoption, stale original cues, changed sources,
  locks acquired during preparation, existing native-confirmed cue insertion,
  clip attribution, collection inventory/relinking and journal-only forgetting.
  These frontend native boundaries are mocked; the packaged/native checks below
  establish real generation and playback-source publication.
- **Pass:** **17 native speech checks** generate real plain-text output with an
  installed Microsoft voice. They cover readable finite/non-silent audio, source
  identity, journal lookup, recovered published output, interrupted unpublished
  requests, duplicate IDs, text/rate/numeric bounds, missing voices, retained errors,
  cancellation before/during provider work, foreign projects, changed files and
  forgetting a journal while keeping its audio. Recovery cases deliberately edit
  the owned fixture journal; they are not physical power-loss tests. The existing
  **29 native production checks** pass with the new worker dispatch too.
- **Pass:** **27 packaged Windows Debug checks** across two fresh app/profile
  processes use real installed voices, real provider files and native source
  insertion. They exercise saved speech-cue editing, voice loading, generation
  without silent project edits, explicit source adoption/Undo/Redo, ordinary cue
  insertion/Undo/Redo, save/reopen, retained request/file identity, duplicate
  adoption, journal-only forgetting and export before/after restart. The 480/900/
  1440-pixel controls fit horizontally, retain keyboard focus and at least 24-pixel
  action heights. Preview activation is enabled; physical preview playback was not
  requested. Both owned app processes exit normally, with no uncaught frontend errors.
- **Pass:** four files pass independent RIFF/FFmpeg/frame/finite/signal checks.
  The native fixture is 82,560 mono frames at 16 kHz (5.16 seconds); the packaged
  provider file is 91,040 mono frames at 16 kHz (5.69 seconds). Both retain their
  provider file hashes. Export and recalled export each contain 321,120 stereo
  frames at 48 kHz, including the one-second timeline offset.
- **Pass:** frontend notices/TypeScript/Vite, final CMake Debug build/copy with zero
  C++ compiler warnings, website guide TypeScript and relevant documentation paths.
  Windows WinRT source units share the existing standard coroutine ABI option.
  Provider stream bytes are staged/flushed and checked before publication; request
  and project-admission locks protect ownership. These implementation checks do not
  assert physical disk-full, unresponsive OS service or power-loss endurance.
- **Diagnostic_only:** tested exported/recalled PCM maximum difference is zero
  over 642,240 float samples. This is deterministic route/recall evidence, not a
  pronunciation, speaker likeness, naturalness or neural-quality result. No audio
  deadline or controlled performance measurement was attempted.
- **Not_asserted:** exact-artifact user audition, all installed voices/languages,
  physical interface/preview routing, installed Release/Store/macOS/Linux acceptance,
  commercial voice-output rights, forced storage/power faults, cloning/conversion
  and automatic word alignment. **96 kHz/16-sample deadline qualification stays pending.**

Final evidence: `output/review/speech-synthesis-20261116/` contains
`frontend-qualified-tests.log`, `frontend-focused-final.log`,
`frontend-current-build.log`, `debug-final.log`, `debug-assets-current.log`,
`native-handoff-speech/result.json`, `native-handoff-production/result.json`,
`website-typecheck.log` and `source-and-build-handoff.json`.
`output/playwright/speech-synthesis-20261116-ready/` contains 19 initial and eight
restart checks, screenshots, project/source/clip metadata, exports and independent
`audio-analysis.json`. The earlier packaged check caught a disabled initial preview
button; the corrected path passes. The headless fixture now runs on an owned MTA
worker, matching production; its initial wrong-apartment attempt is retained as
diagnostic evidence. Old failing deadline/pitch qualification is not closed here.

The latest frontend distribution matches Debug `webui`; the shared user project,
saved audio settings and ten NAM presets retain their hashes. Task-owned apps and
servers stop at handoff, with ports 5183/9337 free. Later manual testing uses
`python build.py dev --run`; no pre-running server is required.

## Polyphonic pitch correction research (November 16, 2026)

The [bounded research report](polyphonic-pitch-research.md) records earlier attempts,
current stubs/renderer truth, primary-source candidates, licensing and the stop
decision. **No production promotion.** Production app source and frontend behavior
are unchanged; there is no new polyphonic correction UI or checkpoint integration.

- **Pass:** 53 offline structural checks in one fixed prototype/corpus: two
  four-second stereo sustained pairs at exact requested relative 0/+4/-4 shifts,
  source immutability, copied outside-region samples, explicit no-op equality,
  finite output/frame/rate/channel checks, recorded shifts, nonzero edits,
  cancellation before work/during fitting, score/duration/shift limits and five
  standalone native-helper input guards. A synchronous octave control has two
  distinct source allocations with the same mixture/score and is explicitly rejected
  for missing isolated template support. Rejection is expected behavior, not proof
  of a separator that can resolve that ambiguity.
- **Pass:** independent FFmpeg decoding checks 21 finite/non-silent 48-kHz stereo
  WAVs, each 192,000 frames. Exact original/edited/no-op and QA-only isolated stems
  are retained. The prototype receives only mixture and declared score; oracle
  stems are consulted after rendering for diagnostics and never drive the masks.
- **Pass:** standalone MSVC Release research helper compiles with `/W4 /WX` and
  no warnings. The CMake Debug **app** build/copy completes; no app DSP/frontend
  code was changed. Website pitch-guide TypeScript and relevant documentation paths
  are checked. Existing frontend test totals are not presented as a new run.
- **Diagnostic_only:** edited-core separation relative error is 0.04896 for the
  stable pair and 0.66517 for changing timbre; magnitude fit error is
  0.04211/0.46499. No calibrated perceptual threshold is applied. Final corpus
  service time is 1.12 seconds; Python traced peak allocations are 94,796,320 bytes.
  Four-second planned-array accounting is 98,575,488 bytes against a 256-MiB
  estimate budget. Native helper/FFT/library memory is additional. Reported
  compensated shifter latency is 7,200 frames / 150 ms; four-second native service
  times are approximately 36–38 ms. These are not live-capacity/deadline results.
- **No-go:** the algorithm requires isolated stable templates, excluding ordinary
  synchronous chords; changing timbre exposes that model limitation. Deterministic
  test success does not qualify independent note editing. No second prototype,
  crossfade/mask tuning cycle, training run, weight download or production Undo/A-B
  work follows this research slice. NoteSep is a closer future candidate, with
  separate checkpoint terms still unestablished and mono/16-kHz scope unqualified
  for this app. Its upstream benchmark was not rerun.
- **Not_asserted:** user audition, real recorded source quality, leakage/artifacts/
  transient/phase/formant quality, automatic transcription feeding this prototype,
  physical I/O and installed-platform acceptance. **96 kHz/16-sample deadline
  qualification remains pending by user request.**

Evidence: `output/review/poly-pitch-research-20261116/final-experiment/result.json`,
`audio-file-checks.json`, `upstream-model-metadata.json`, helper build logs,
`app-debug-build.log`, `website-typecheck.log` and `source-and-build-handoff.json`.
The earlier `experiment/` retains the same DSP corpus before extra boundary checks;
no DSP tuning was performed between it and the final run. Shared user files,
production source and packaged assets are checked against their existing identities.
The Debug app is current; `python build.py dev --run` needs no pre-running server.

## Realtime launcher stretching (November 16, 2026)

This is the [experimental one-slot/48-kHz prototype](realtime-launcher-stretching.md),
not production sound-quality, hardware or deadline acceptance. The expansion plan's
production go/no-go remains pending user audition.

- **Pass:** all **3,946 frontend tests / 313 files**, including nine prototype
  cases for legacy migration, opt-in/timing Undo/Redo, rejected grids/modes,
  preparation/latency status identity, baked capture/provenance/recall, retained
  source lifetime, cleanup failure/duplicate insertion, insertion/discard ordering
  and media inventory/relinking. Notices, TypeScript/Vite and website guide
  TypeScript checks pass. Final CMake **Debug** builds have zero C++ compiler warnings.
- **Pass:** **100 native launcher checks**, comprising the existing 55 audio/MIDI
  contracts and 45 stretch checks. They cover the fixed synthetic transient,
  vowel-like harmonic and sustained fixtures at 0.5/1/2 input/output rates; source
  trims/gain and finite output; loop tail/head blend; 64/127/1024 host-block parity;
  known tempo markers; quantized start/stop; queued/retired preparation; downbeat
  rotation; out-of-range/device/live-clock errors; capture capacity and exact
  pre-track-FX PCM/provenance. Repeated captures use fresh files/frame lengths;
  accepted prints survive discard/project retirement, while uninserted discard
  removes its owned print.
- **Pass:** Windows Debug CRT heap instrumentation observes **zero callback
  allocations and zero frees** across **18,076 synthetic blocks** in the launcher
  lease/replacement scope. This is a measured scope, not proof about the complete
  audio graph, plugins or all future inputs.
- **Pass:** **17 packaged WebView/native checks** exercise actual timing controls,
  Undo/Redo, 480/900/1440-pixel layouts, worker preparation/queued status, synthetic
  real audio callbacks, printed capture insertion, native-confirmed Undo/Redo,
  export, save/reopen and re-export. The physical audio device remains disabled;
  no bridge playback/audio mocks establish these results. The owned app exits normally.
- **Pass:** independent FFmpeg decoding and RIFF checks find **13 finite, non-silent
  stereo/48-kHz files** of the expected lengths: nine three-second fixed outputs,
  a 132,000-frame tempo-map print and three 131,072-frame packaged live/export/recall
  outputs. Fixed cases retain the explicit 12,000-frame preparation lead.
- **Diagnostic_only:** callback service mean **0.035576 ms**, maximum **0.3814 ms**
  in the mixed-block Debug fixture. There is no controlled throughput comparison
  or deadline claim. Reported DSP lookahead is **7,200 samples / 150 ms**, pre-rolled
  before launch; launch preparation is separately at least 250 ms plus quantization.
  The packaged source/capture PCM counter is **11,904,000 bytes**, excluding FFT,
  temporary/retiring data and the rest of the app. Frequency-band measurements on
  synthetic 440-Hz input and the tested live/export/recall PCM comparisons are
  diagnostic only; both latter maximum differences happen to be zero.
- **Not_asserted:** real vocal/transient quality, listening approval, physical
  interface timing/continuity/capacity, installed Release/macOS/Linux behavior,
  multi-slot stretching, other rates and live tempo editing. A vowel-like synthetic
  tone is not a real vocal test. Audition drums/vocals/sustained inputs and transition
  behavior before any production expansion. **96 kHz/16-sample deadline qualification
  remains pending by user request.**

Evidence: `output/review/launcher-stretch-20261116/native-complete/` and
`output/playwright/launcher-stretch-20261116-complete/` (checks, screenshots,
audio, saved project and `audio-analysis.json`), plus
`output/launcher-stretch-tests-final.log`,
`output/launcher-stretch-frontend-build-final.log`,
`output/launcher-stretch-debug-complete.log`,
`output/launcher-stretch-website-typecheck.log` and the source/build handoff identity.
Earlier diagnostic failures remain retained: a fixture's existing tempo marker
overrode its requested out-of-range base tempo, and an exact endpoint assertion
overstated independent decoder-block precision (measured difference
`6.59e-10`, now compared with a `1e-6` tolerance). The final checks above pass.
The source review also corrected the loop blend, provenance relinking, repeated
capture print reuse and insertion/cleanup file-lifetime races.

The latest frontend distribution is copied into the completed Debug app. The shared
project, saved device settings and ten NAM presets retain their original hashes.
Task-owned apps/servers stop at handoff; ports 5183/9337 are free. Later manual
testing uses `python build.py dev --run`, with no pre-running server required.

## Host history and recording checkpoint review (November 14, 2026)

Current development work is described in the [host and recording review](low-latency-review.md#host-bypass-history-and-recording-journals--november-14-2026).
Evidence is under `output/review/remaining-work-20261114/`; this is not a released
artifact or hardware/listening acceptance.

- **Pass:** the final Release runtime suite passes 498 native checks, including
  first-input origin publication, PCM progress/close with a deliberately stalled
  journal, final coalescing, retry after failure and discovery after failed final
  publication. All 14 Release crash/recovery fixture invocations pass in
  `output/review/runtime-Release-20261114-130006-a00122/`.
- **Pass:** final Debug runtime suite passes 499 native checks in
  `output/review/runtime-Debug-20261114-130321-6d2da4/`. Final Release and Debug
  realtime executor/host/eligibility contracts pass, including
  96 exact bypass-history block comparisons. Existing audible bypass transitions,
  serial/worker sample comparisons and ownership checks remain required.
- **Pass:** frontend notices/TypeScript/Vite, final CMake Release/Debug builds
  with zero C++ compiler warnings, and the edited website guide's TypeScript
  checks. All 172 frontend distribution files match both packaged configurations.
  The shared project and saved audio-device settings retain their original
  SHA-256 values; `source-and-build-check.json` records these checks and source
  fingerprints. Release executable SHA-256 is
  `A90550CBF3DEE11823BE56217EAC05EE4DC91303189858E3380A30B7E0B49C4F`.
- **Pass:** the qualification harness rejects a wholly silent input window before
  creating a take. It accepts a bounded explicit source start; the report names
  the source offset, signal peak and actual build configuration.
- **Pass:** final Release `recording-audible-130s.json` passes all 12 checks using
  source seconds 150–280 of the shared project's `Dist-Gtr_05.wav`. All 6,240,000
  mono 48-kHz frames match within PCM16 precision (maximum error
  0.000030487775803), with 3,195 live peak queries across the 120-second growth
  boundary and zero lock misses, FIFO overflow or reported write failures.
  Initial capture placement is 17.25 seconds. The source-window peak is 0.10597.
  Runtime fixtures and part of the Debug build overlap this paced software test;
  its wall-clock measurements are **diagnostic_only**, not an isolated performance
  comparison or proof of 8-sample hardware recording.
- **Retained diagnostic_only:** the original 180-second recording includes
  non-silent guitar PCM and retains all 8,640,000 frames within PCM16 precision,
  with 4,422 peak queries and no reported overflow/write fault. The subsequent
  `recording-final-130s.json` covers only the file's leading silence and therefore
  establishes silent capture/preview growth, not non-silent continuity. Earlier
  reports' hard-coded Debug timing label was incorrect for these Release runs.
- **Fail retained:** all three before and three intermediate after matrices fail
  complete-work deadline acceptance. The before balanced/unbalanced 12-track
  serial first calls span 177.5–197.4 / 200.6–241.6 us; intermediate after spans
  175.2–232.9 / 207.0–281.3 us against 166.7 us. They do not establish a speed gain.
- **Fail / qualification pending by user request:** all three final matrices and
  the three repeats after the game closed also fail. The latter records 2/4/5
  warmup, 3/0/1 measured callback and 4/1/1 executor misses; run 2 has 129
  quarantined callbacks. Cancellation/rejection are zero. Balanced first calls
  are 187.7–217.8 us and unbalanced 213.5–259.1 us. The pre-run CPU sample is quiet,
  but six CPU-heavy Python workers/browser tests appear afterwards; this cannot
  establish a controlled speed comparison. Per the user's explicit decision,
  further deadline qualification stays pending. All runs/counters are retained.
- **Not_asserted:** physical interface capture/loopback, current native-window
  scrolling, vendor cold-export parity, supported-platform installation and
  exact-artifact listening. Slow physical WAV writes/flushes and synchronous
  preparation/finalization remain separate from journal publication.

The first combined crash run exposed a test isolation error and remains retained
at `output/review/runtime-Release-20261114-123412-b0edc8/`. Preceding native tests
had already recorded overflow faults; the crash self-test now checks its added
fault relative to that count and propagates an early failure exit code. Earlier
faults are preserved rather than cleared to make the fixture pass.

## Named render output presets (November 14, 2026)

- **Pass:** 33 focused preset, delivery and queue tests cover setting round trips,
  explicit replacement/deletion, retained current-project paths/ranges, injected
  project-field stripping, corrupt/future libraries, storage failure and bounds.
- **Pass:** browser save, reload, reapply after edits, replacement/deletion and
  their cancellation, unreadable-library protection and explicit reset. The
  added Apply button makes recall available when the dropdown already selects
  the modified preset. Focus remains visible and controls stay inside their
  container at 1440/900/480 px, with at least 24-pixel control heights. Screenshots
  and diagnostic scripts live in `output/playwright/render-presets-*`.
- **Pass:** final notices/TypeScript/Vite, CMake Debug/Release copy steps and
  website guide TypeScript. The browser and owned Vite server were stopped.
  `python build.py dev --run` requires no pre-running server.
- **Scope:** presets live in this app/browser profile and contain output settings
  only. They do not add metadata embedding, immutable project-snapshot queues,
  native codecs or vendor parity. Native WebView and hardware/listening acceptance
  remain **not_asserted**; browser checks use the development bridge. Its existing
  native startup-report timeout messages are not native boot-ready evidence.

Evidence: `output/review/remaining-work-20261114/render-presets-tests-final.log`,
`presets-browser-geometry.txt`, `presets-browser-workflow-final.txt`,
`frontend-presets-build.log`, `build-presets-debug.log`,
`build-presets-release.log`, and `source-and-build-check.json`.

## Quiet-system deadline repeat (November 14, 2026)

Preceding unchanged-binary evidence: [quiet-system qualification](low-latency-review.md#quiet-system-qualification-repeat--november-14-2026),
after the user paused competing tests. CPU samples before/after capture show no
sustained CPU-heavy test workers. The reviewed source hashes and executable
match the preceding build; this repeat changes documentation only.

- **Pass:** playback/finite-output contracts in all three ordinary 64-case
  runs. Previous exact-output, Release/Debug build and regression checks remain
  applicable to the unchanged reviewed code and binaries.
- **Fail:** all ordinary complete-work gates. Each run has two 96k/16/12-track
  serial first-call misses: balanced 175.9–193.3 us, unbalanced 189.7–223.8 us
  against 166.7 us. Two of 49,152 measured callbacks also miss. Ordinary
  executor, quarantine, cancellation and rejection counters are zero.
- **Diagnostic_only:** focused traces still produce five executor misses:
  four late helper lanes and one expired batch before any job starts, with
  all 12 unclaimed jobs cancelled. Quiet second callbacks take 72.5–73.6 us
  without pressure and 200.0–231.7 us after a 64 MiB read sweep; all report zero
  process page faults. No code speed gain or specific interrupt cause is asserted.
- **Not_asserted:** physical audio, loaded-model capacity, user-project
  recording/scrolling, cross-platform or listening acceptance.

Evidence: `output/review/quiet-qualification-20261114/`, including its
`ordinary-matrix/analysis.json`, `worker-traces/`, `cache-sweep-{0,64}/`,
`load-{before,after}.json`, `source-check.json` and `qualification.json`.
Release remains
`520F5ED5758F2505B5B6CAB8B8D39BAE215A73AA7E554D2799EEE192F8B1C782`.
The requested quiet repeat is complete; the deadline target remains open.

## Cache-pressure and scheduling review (November 14, 2026)

This preceding working-tree evidence retains its original load conditions; see the
[cache-pressure investigation](low-latency-review.md#cache-pressure-and-worker-stall-follow-up--november-14-2026)
for the implementation, observed background load and complete tables.

- **Pass:** Release and Debug each pass 15 executor and 41 host checks plus
  eligibility assertions. The 615,168-frame comparison now includes EQ engage,
  mid-transition bypass, off-state edits, edge-filter warmth and re-engagement
  against forced per-band traversal. Exact output, prepared bank summaries,
  existing cache invalidation and the 147,968-frame filter comparison pass.
- **Pass:** five focused Release NAM contracts, including 48 Drive cache cases;
  nine Python analyzer tests; Windows PowerShell 5.1 parsing. Actual diagnostic
  runs verify the sweep mode/checksum and removal of an inherited sweep request.
- **Pass:** frontend notices, TypeScript/Vite and CMake Release/Debug builds;
  zero C++ compiler warnings. All 172 packaged frontend files match in both
  configurations. Callback diagnostics remain disabled. Existing Vite chunk,
  sourcemap and plugin-timing notices remain; no TypeScript error was waived.
- **Fail retained:** the final ordinary matrices have 2/1/3 warmup misses,
  0/0/0 measured full-callback misses, 0/1/0 executor misses and 0/6/0 quarantined
  callbacks. Balanced 12-track first calls span 163.7–178.1 us; unbalanced calls
  span 202.2–225.1 us against 166.7 us. Run 3 also misses a later warmup callback.
  All complete-work gates fail; measured durations during quarantine do not
  prove completed-work headroom. Cancellation and rejection are zero.
- **Diagnostic_only / controlled comparison pending:** the final matrix ran
  with an external pytest process consuming approximately one CPU core. Earlier
  post-change captures overlap heavier Python/Node activity and retain every
  failure. Read-only cache pressure reproduces zero-fault overruns after first
  use. Job captures distinguish helper stalls from a stalled callback-thread
  lane; raw thread cycles are not elapsed time. No speed gain is established.
- **Not_asserted:** physical audio, loaded models/IRs, shared-project recording
  and scrolling, sustained capture, cross-platform or listening acceptance.
  Project and saved device-setting hashes remain unchanged.

Evidence: `output/review/cold-cache-workers-20261114/`, particularly
`final-matrix/`, `worker-{before,after}/`, `cache-sweep-summary.json`,
`realtime-eq-release.json`, `realtime-final-debug.json`, `nam-contracts-release/`,
`build-verification.json` and `qualification.json`. Release SHA-256 is
`520F5ED5758F2505B5B6CAB8B8D39BAE215A73AA7E554D2799EEE192F8B1C782`;
Debug is `F83D2437313E6BA857BE58F6A090A2F56D1DD1776A9A2C0D56EB666A79A370FA`.
The Debug app and its frontend are current for `python build.py dev --run`;
no pre-running server is required.

## Cold code residency and bypass target preparation (November 14, 2026)

This earlier evidence retains its own build identities. See the
[investigation and full timing table](low-latency-review.md#code-residency-and-bypass-target-preparation--november-14-2026).

- **Pass:** Release and Debug each pass 15 executor and 41 host checks plus
  eligibility assertions. The 615,168-frame first-use/bypass comparison is
  bit-exact, with prepared-target reuse and separate cache-key edits checked;
  the 147,968-frame filter comparison also passes. The initial test incorrectly
  asserted bypass redesign before a 60-ms release had finished at 96 kHz;
  that failed assertion and its passing audio parity remain recorded separately.
- **Pass:** five focused NAM contracts in both configurations, including 48
  Drive cache cases; nine Python deadline-analyzer tests; capture wrapper parses
  under Windows PowerShell 5.1 and verifies requested diagnostic modes.
- **Pass:** frontend dependency notices and TypeScript/Vite build; CMake Release
  and Debug with zero compiler warnings. All 172 packaged frontend files match
  `frontend/dist` in each configuration. Callback diagnostics remain disabled.
  Existing Vite chunk-size, sourcemap and plugin-timing notices remain; no
  TypeScript error was waived.
- **Fail retained:** all three ordinary 64-case deadline gates fail. Each has
  two first-callback misses at 96k/16 with 12 serial tracks: balanced
  174.5–207.4 us, unbalanced 212.2–236.1 us against 166.7 us. All 49,152
  post-warmup full callbacks meet their deadline, but the third run also records
  one executor miss in the four-track unbalanced case with three helpers.
  Quarantine, cancellation and rejection are zero; no speed gain is established.
- **Diagnostic_only:** the pre-cache address capture records 74 executable code
  pages and one read-only data page entering the working set on the callback
  thread, with zero additions on second callbacks. These observations include
  the surrounding query window and do not measure hard-fault cost. The final
  cold subset still reports zero process faults for both later 12-track serial
  cases: balanced 164.2 us, unbalanced 208.6 us. The single diagnostic balanced
  pass does not supersede the ordinary matrix's repeated failures.
- **Not_asserted:** new hardware, loaded-model/IR capacity, shared-project
  playback/recording/scrolling, sustained capture, cross-platform or listening
  acceptance. The original project and saved audio settings retain their hashes.

Evidence: `output/review/cold-residency-20261114/`, including
`after-cache-matrix/`, `realtime-final-{release,debug}.json`,
`nam-contracts-{release,debug}/`, `working-set-summary.json`, `final-cold-faults/`,
`source-qualification.json`, `build-verification.json` and
`handoff-verification.json`. Release SHA-256 is
`45DE61A41179C2D279987BBEA1679BE8837EED6C66E6301A6FBE8736731D685A`;
Debug is `D1DA99F167EB431550EF3F8F189663BE4CFE912EB7146808BDE5966368805023`.
All started headless processes have exited; ports 5183 and 9246 are free.
`python build.py dev --run` needs no pre-running server.

## Serial cold-start memory and filter review (November 14, 2026)

This earlier evidence retains its own builds. See the
[scratch/idle-filter investigation](low-latency-review.md#serial-scratch-residency-and-idle-filters--november-14-2026)
for implementation, diagnostic scope and the complete timing table.

- **Pass:** ordinary Release and Debug each pass 15 executor and 41 host checks
  plus graph-eligibility assertions. Exact first-use/bypass comparison covers
  615,168 frames; old-behavior filter comparison covers 147,968 frames. Eighteen
  formerly uninitialized scratch buffers are checked across their full capacity
  after fresh preparation and poisoned repreparation. Debug's bounded native NAM
  callback probe reports zero allocations/frees; this is not a claim about every
  plugin/host path.
- **Pass:** five focused Release NAM contracts, including all 48 Drive cache
  cases; nine Python deadline-analyzer tests. The extended capture wrapper also
  parses under Windows PowerShell 5.1 and runs the requested fresh/second-block
  subsets with explicit diagnostic metadata and inherited-option removal.
- **Pass:** frontend dependency notices and TypeScript/Vite build; CMake Release
  and Debug with zero compiler warnings. All 172 packaged frontend files match
  `frontend/dist` in both configurations. Callback diagnostics are disabled.
  Vite's existing sourcemap/chunk diagnostics remain; no TypeScript error was waived.
- **Fail retained:** each final ordinary 64-case matrix has two first-callback
  misses at 96k/16 with 12 serial tracks. Balanced calls take 168.5–180.1 us;
  unbalanced calls 221.8–231.2 us against 166.7 us. All 49,152 post-warmup
  callbacks meet their full deadlines; executor misses, quarantine, cancellation
  and rejection are zero in these final runs. The intermediate idle-filter build
  still has one worker miss and 16 quarantined callbacks in its first run.
- **Diagnostic_only:** optional process-wide fault counts fall from 57–83 to
  zero for the corresponding later 12-track serial cases after scratch
  preparation. Final fresh-process single-case probes still report 73 faults on
  the first audio callback. Counts combine soft/hard faults and may include other
  threads; they do not identify page addresses or prove disk activity. Stage
  probes show distributed first-use cost and are excluded from qualification.
- **Not_asserted:** new physical audio, shared-project playback/recording/scrolling,
  loaded-model/IR capacity, sustained recording, loopback, platform or listening
  acceptance. Original project and saved device settings retain their prior hashes.

Evidence: `output/review/cold-serial-20261114/`, especially
`final-invariant-matrix/`, `realtime-invariant-release.json`,
`realtime-final-debug.json`, `nam-contracts-invariant-release/`,
`build-verification.json`, `handoff-verification.json` and `qualification.json`.
The earlier `after-matrix/` and `final-matrix/` folders are intermediate builds,
not the final executable. All started headless processes have exited; ports
5183 and 9246 are free. The completed CMake Debug build and current packaged UI
are ready for `python build.py dev --run`, with no pre-running server required.
The cold-start deadline and remaining roadmap work are not marked complete.

## First-use preparation review (November 14, 2026)

See the [first-use investigation](low-latency-review.md#first-use-preparation-follow-up--november-14-2026)
for the changes and complete timing table. This is working-tree evidence, not a
released or hardware-qualified result.

- **Pass:** ordinary Release and Debug each pass all 15 executor and 40 host
  checks plus graph-eligibility assertions. The new first-use/bypass fixture
  compares 615,168 frames exactly, including preparation, reset, control edits,
  completed bypass/re-engagement, 2/4/8x oversampling, both profiles, mono/stereo
  and 44.1/96/48 kHz. Unchanged first blocks do no Precision coefficient redesign.
  Debug's bounded native NAM callback probe reports zero allocations and frees;
  this does not assert allocation freedom for every host/plugin path.
- **Pass:** five focused ordinary Release NAM contracts, including the existing
  48-row cache-control parity matrix, resampler reference parity, inactive Delay,
  no-device-open and native catalog fixture. Nine Python deadline-analyzer tests.
- **Pass:** frontend dependency notices, TypeScript/Vite build, CMake Release and
  Debug with zero compiler warnings. All 172 packaged frontend files match in
  both configurations. Vite retains its sourcemap/chunk diagnostics; no TypeScript
  error was waived. Callback diagnostics are disabled in both final binaries.
- **Fail retained:** all three ordinary 64-case complete-work deadline gates.
  Warmup misses are 2/3/2, all first callbacks in 12-track serial cases. Six are
  at 96 kHz/16 samples; one is at 96 kHz/32 samples. The 49,152 measured callbacks
  have zero deadline misses; executor misses, quarantine, cancellation and
  rejection are also zero. All helper-enabled cases pass these bounded runs.
- **Diagnostic_only:** stage timings and raw cycles narrow individual costs but
  do not establish a general speed improvement, a cache/page-fault cause, or the
  absence of the previously captured graphics-interrupt stalls.
- **Not_asserted:** new hardware, shared-project playback/recording/scrolling,
  loaded-model capacity, loopback, installed-platform or listening qualification.
  The November 13 physical results remain applicable with their recorded limits.
  The original project and saved audio-device settings retain their prior hashes.

Evidence: `output/review/cold-first-use-20261114/`, including ordinary
`after-matrix/`, `realtime-{release,debug}.json`, `nam-contracts-release/`,
`build-verification.json` and `qualification.json`. All Codex-started headless
processes have exited; ports 5183 and 9246 are free. The CMake Debug build and
packaged UI are current for `python build.py dev --run`; no pre-running server
is required. This handoff does not mark the full roadmap complete.

## Cold-start, scheduling and shared-project review (November 13, 2026)

This is later development evidence than the follow-up sections below. See the
[investigation](low-latency-review.md#cold-start-and-shared-project-investigation--november-13-2026)
for actual code changes, timing tables and remaining P0 work.

- **Pass:** the administrator Windows trace completed with zero reported lost
  events and matching preserved executable/PDB. Resolved sampled stacks exposed
  repeated coefficient installation in bypassed NAM EQ bands. The capture had
  compiler activity and is diagnostic, not quiet-host capacity acceptance.
- **Pass:** native-only graph discovery matches the general serial path over
  96 NAM blocks. The bypassed-filter optimization has an exact old-behavior
  comparison through rate/block/channel changes, reset, bypass and transitions;
  the final fixture covers 147,968 frames, including bypass after a completed
  bank swap and re-engagement. Debug passes all 15 executor/39 host checks and
  eligibility assertions. Existing routing, automation, late-worker ownership
  and raw-recording regressions remain part of that run. Its bounded Windows
  Debug NAM processing probe observes zero allocations and zero frees, including
  the first call; this does not qualify arbitrary plugins or the entire callback.
- **Pass:** nine Python report-analyzer tests. Warmup full-callback misses now
  count against complete-work acceptance; missing cold evidence cannot claim
  a pass. Callback-instrumented builds and job-instrumented reports are rejected.
- **Pass:** 63 focused frontend checks across four files, including delayed
  transport completion and consumed audio/MIDI take replies, cancellation,
  ordering and listener cleanup. Frontend dependency notices, TypeScript/Vite
  build, CMake Release and Debug with
  zero compiler warnings, and all 172 copied `webui` files matching `frontend/dist`.
  Vite emitted sourcemap/chunk diagnostics; no TypeScript error was waived.
- **Fail retained:** three ordinary 64-case Release matrix gates, despite zero
  full-callback misses after warmup. They retain 4/5/6 cold callback misses; the
  third also has an executor miss and 71 quarantined callbacks. Longer job
  tracing still reproduces a late worker in the original unbalanced target.
- **Pass, bounded physical workflow checks:** the supplied project and all 33
  source paths were verified; native copied-project playback, recording and
  both-direction vertical/horizontal/time-zoom/track-zoom gestures were exercised
  on Audient ASIO at an accepted 96 kHz/16 samples. Original project bytes and
  the saved 48 kHz/8-sample device configuration are preserved. The initial two
  saved test takes have complete WAV payloads matching their clip durations;
  the later failed take below demonstrates why this alone is insufficient.
- **Fail retained:** those native playback/recording sessions report host
  overruns. The quiet diagnostic recording has zero observed writer-overflow,
  recording-lock, read-ahead/outer-lock concealment and device-error deltas;
  these counters do not establish electrical/audio continuity.
- **Additional fail retained:** the later ordinary Release project check in
  `deadline-project-final/` reports four playback and seven recording host
  overruns, plus 25,635 FIFO overflows / 410,160 dropped frames. Its WAV is only
  8.672 seconds for a 12.9445-second recording interval. Gesture-window rAF p95
  remains near 16.8 ms with no observed long tasks; audio continuity still fails.
- **Pass (subsequent correction):** all 493 Release / 494 Debug runtime checks, including two
  deterministic recording-overflow cases. Overflow now reports once, stops
  accepting that take's input, drains exact accepted PCM and retains recovery
  evidence after clean exit, including legacy journals with dropped input but
  no write fault. Another take continues. Background write/flush/journal maxima
  are diagnostic evidence for the remaining disk-consumer stall, not its fix.
- **Fail retained:** `deadline-recording-guard-native/` reproduces 136,208 lost
  frames and multi-second write/flush/journal stalls. The warning is visible.
  Native recording preparation takes about 19 seconds; only 2.748333 seconds
  actually record. Browser Stop times out before native finalization finishes,
  leaving that take outside the project. The subsequent timeout correction
  retains transport and consumed-take replies, but does not eliminate slow I/O.
- **Pass, bounded post-fix native workflow:** `deadline-transport-completion-native/`
  waits for native recording, exercises vertical/horizontal/time/track zoom in
  both directions, stops, inserts and saves 1,147,440 mono frames / 11.9525 seconds
  at 96 kHz. No dropped frames, writer overflow or page errors in that run.
  The later playback burst also explicitly waits for native playback. Those
  gesture windows have rAF p95 16.8–16.9 ms and no observed long tasks. Six
  recording/Stop and sixteen later playback host overruns still fail audio
  deadline acceptance. A >15-second post-fix physical Stop was not reproduced;
  delayed-completion coverage is deterministic, not a physical timing claim.
- **Pass:** website documentation build (39 routes) and 16 production-route
  browser checks at mobile/tablet/desktop widths for the recording guidance.
- **Diagnostic_only:** the second administrator trace has zero lost events and
  no recorded compiler processes. Exact QPC correlation aligns graphics-driver
  ISR/DPC time with 257.2 of 267.5 us and 340.2 of 347.9 us in two late jobs.
  Cold serial misses remain without matching interrupts. See the scoped
  inference and reproducible correlation in the investigation; this does not
  qualify a driver change, a scheduling remedy or the full deadline gate.
- **Diagnostic_only:** callback/job timing, raw cycles, ETW stack/scheduling
  observations and browser rAF/wheel measurements. **Not_asserted:** listening,
  physical loopback continuity, sustained four-NAM/model/IR recording capacity,
  cross-platform scheduling and the eight-sample stretch target.

Evidence: `output/review/deadline-filter-settle-final/`,
`deadline-filter-settle-{cold,steady}/`,
`deadline-filter-settle-realtime-{release,debug}.json`,
`deadline-scheduling-20261113-{222620,233939}/`, `deadline-project-native/`,
`deadline-project-diagnostic-quiet/`, `deadline-recording-guard-{release,debug}-runtime/`,
`deadline-recording-guard-native/` and `deadline-transport-completion-native/`.
Failed runs remain preserved. Final source/build identities and handoff checks
are in `output/review/deadline-cold-project-qualification.json`.

## Low-latency deadline follow-up (November 13, 2026)

The [targeted investigation](low-latency-review.md#96-khz--16-frame-follow-up--november-13-2026)
reviews the development working tree after `e989f7af0371e445be88fe5af112bf433fc7d640`.

- **Pass:** Release and Debug realtime-track contracts: 14 executor checks,
  38 host checks, and all eligibility/parity assertions. New checks cover the
  reserved callback job, expired reserved work and zero display-name reads
  during native NAM processing. Existing coverage includes 96 exact NAM parity
  blocks, 450 automation-order cases and 1,920 tiny-graph parity blocks, plus
  late-worker ownership, routing, raw recording and device restart.
- **Pass (bounded Windows Debug probe):** zero allocations and zero frees in
  the fixture's serial/parallel NAM processing calls, including the first call.
  The Release build does not enable the CRT heap hook. This is not a claim
  about every plugin, NAM configuration, OS allocation or complete callback.
- **Pass:** six Python analyzer tests; instrumented traces, empty reports,
  failed contracts and rejected batches cannot falsely qualify deadlines.
- **Pass:** frontend dependency-notice/TypeScript/Vite build; Release and Debug
  CMake builds with zero compiler warnings. All 172 frontend distribution
  files match Debug's copied `webui`. The normal launch remains
  `python build.py dev --run`; no pre-running server is required.
- **Pass:** website build (39 prerendered routes) and 16 production-route
  browser checks at mobile, tablet and desktop widths. The audio setup guide
  retains the development label and unresolved deadline limitation.
- **Fail retained:** two of three final complete-work matrix gates. The
  original 96 kHz/16-frame/12-track unbalanced case passes all three short
  uninstrumented runs, but separate extended instrumented investigation
  reproduces a miss in it. Cold traces also retain a first-block miss.
  The deadline failure is **not resolved** by the short-run passes.
- **Diagnostic_only:** wall-time, raw Windows thread cycles and Drive-stage
  measurements. No causal attribution to a specific OS scheduler, driver,
  interrupt or lock is established. No extra buffering, deadline grace,
  reduced oversampling or changed worker spin policy was used.
- **Not_asserted:** physical ASIO/interface behavior, loaded NAM/IR capacity,
  sustained four-track/16-sample recording, cross-platform scheduling and
  listening. The eight-sample stretch target remains deferred.

Evidence: `output/review/deadline-final-{release,debug}-contracts.json`,
`output/review/deadline-no-names-matrix/`, and
`output/review/deadline-final-{cold,steady}-trace/`.
The executable/source hashes and handoff checks are in
`output/review/deadline-follow-up-qualification.json`. Earlier failed timing
runs remain in their own folders; no favorable run replaces failed evidence.

## Items 1-8 follow-up review (November 13, 2026)

The [cross-item review](items-1-8-follow-up-review.md) checks the development
working tree after `e989f7af0371e445be88fe5af112bf433fc7d640`. The per-item
sections below are historical snapshots, not claims about a released binary.

- **Pass:** 3,743 frontend tests across 296 files; 43 focused recovery/export
  cases rerun after the final Redo simplification. New cases cover rejected
  automation routes, rejected asynchronous removal, failed post-removal
  restoration/compensation, literal wildcard values and completed-file retention
  across project replacement. The initial focused baseline had six failing
  assertions before fixes.
- **Pass:** 83 MIDI/CLAP assertions on the final Release and Debug executables,
  plus nine related Release cases. Six added assertions cover failed CLAP
  construction and export/freeze state capture, pass restore and final restore.
  Existing destination content and live processing modes survive rejected exports.
- **Pass:** the complete realtime-track fixture: executor, eligibility and host
  routing/recording groups. Its existing tiny empty-graph fixture initially
  failed exact audio parity at block 64 after muted MIDI processing. The corrected
  path passes all 1,920 blocks, including 960 fast-path blocks, without relaxing
  exact audio/MIDI/meter/pre-fader comparison.
- **Pass:** 438 export and 38 preview checks on the final Release executable;
  51 streaming, 68 device and 90 automation checks earlier in this follow-up.
  Those latter reports precede the final tiny-path parity correction; their
  recorded binary identities are retained rather than relabeled.
- **Pass:** 491 Release and 492 Debug runtime assertions, with 14 Release
  crash/recovery fixture invocations; 22 signed-updater and 17 simulated Store
  checks. No installed upgrade or release was performed.
- **Pass:** mounted Chromium checks with a simulated bridge: 17 large-session,
  16 audio-device, ten automation, ten export and 13 recovery/update checks.
  Responsive controls were checked at 1440/900/480 px. Export screenshots were
  inspected at desktop and narrow widths. The recovery harness now imports the
  mounted updater module's exact URL; two earlier timeouts used a separate
  store after hot reload and are excluded. An automation run interrupted by hot
  reload was also rerun from a fresh setup.
- **Pass:** eight streaming-patch/deadline-analyzer Python tests; frontend
  dependency notices, TypeScript and Vite build; CMake Release and Debug with
  no C++ warnings; website production build and 16 responsive route checks.
  Vite reports a Tailwind sourcemap-generation warning; no diagnostic was waived.
- **Fail retained:** the final, separately run low-latency matrix passes signal
  contracts but fails the complete-work deadline gate in one scenario. Earlier
  in this pass it failed five scenarios; the original item-1 three-run results
  remain recorded below. These short diagnostics do not establish a capacity
  improvement or close the four-NAM/16-sample target. The older native
  played-guitar Preview timeout and AmpliTube cold/repeated-export discrepancy
  were not requalified.
- **Diagnostic_only:** callback timing, one large-session browser trace and
  heap observations. That browser trace overlapped other verification and is
  excluded from performance comparisons; use the original isolated measurements
  until representative native traces are available.
- **Not_asserted:** user listening, physical audio/MIDI, native WebView readiness,
  installed updates/Store flights, arbitrary vendor crashes/hangs, macOS/Linux
  execution, sanitizer qualification and long-duration capacity.

Local evidence is under `output/items1-8-*` and `output/review/items1-8-*`.
Final Release runtime fixtures are in
`output/review/runtime-Release-20261113-204839-85c857/`; Debug contracts are in
`output/review/runtime-Debug-20261113-204910-63f130/`. The final manifest
`output/review/items1-8-qualification.json` records source/binary hashes and
packaged web-asset equality. The pre-review file/hash snapshot is retained in
`output/items1-8-review-baseline/`. Invalid native no-report fixture attempts and
the subsequent reproducible render-pass failure are explained in the review;
neither is counted as a pass. Test browsers and the task-owned server are stopped
before handoff. `python build.py dev --run` requires no pre-running server.

## Recovery, plugin faults, startup and update lifecycle (November 13, 2026)

The unshipped working tree after `e989f7af0371e445be88fe5af112bf433fc7d640`
contains the [item 8 review](recovery-lifecycle-review.md). Existing atomic saves,
session journals, processor fault barriers, scan isolation, signed updates,
startup/watchdog and browser teardown paths were inspected before corrections.

- **Pass:** 491 Release and 492 Debug runtime assertions. The Debug-only
  assertion verifies that development builds never offer/launch an installer.
  Six new assertions cover guarded initial startup reports, preservation of
  terminal/closing states, strict project/recovery JSON and fallback from a
  malformed newest generation. Existing storage-fault, recording recovery,
  processor exception/nonfinite quarantine, explicit reset, ownership and worker
  retirement coverage remains passing. Counts include related fixture groups.
- **Pass:** 14 Release fixture invocations in the full runtime runner, including
  the contract invocation above, crashed/clean untitled discovery, saved/recovery
  preservation, hang and committed-quit diagnostics, external/fallback crash
  reports and failed-dump preservation. Expected fixture crash/termination codes
  are checked explicitly; they are not unexplained app crashes.
- **Pass:** 22 native signed-updater and 17 simulated Store-update checks with
  the final Release executable. These use ephemeral test keys/fake transport,
  reverify staged downloads and never perform an installed upgrade.
- **Pass:** 3,737 frontend tests across 296 files. Fourteen new cases cover FX
  history completion/rejection, stopped replay, recovery/loading guards,
  prepared-update consent and pending native history. The final focused
  recovery/update/save suite contains 128 tests. The initial ten regression
  cases failed before corrections; three assertions were subsequently adapted
  to `whenIdle()` because `undo()`/`redo()` return admission, not completion.
- **Pass:** 13 mounted Chromium checks using simulated bridge replies: ordered
  discovery, failed dismissal, retired discovery after dismissal, busy Restore,
  retained errors/retry, troubleshooting choice, successful close and guarded
  update/retry. Focused controls fit 1440/900/480 px; screenshots were inspected.
  The first update-click fixture hit the existing loading overlay. The final
  fixture uses incomplete restoration to exercise the update guard through an
  accessible button; loading-overlay protection was preserved.
- **Pass:** packaging/build/updater/release-note Python selection: 21 tests ran
  successfully and 15 platform/environment cases were skipped (36 total).
  Skipped cases are not platform acceptance.
- **Pass:** frontend dependency notices, TypeScript and Vite; CMake Debug and
  Release builds with no C++ warnings; all 172 packaged Debug web assets match
  `frontend/dist`. The website production build and 16 responsive route checks
  also pass. The test browser and development server were stopped before handoff.
- **Not asserted:** installed old-to-new upgrades, native visible WebViews,
  physical audio, actual third-party crashes/hangs, Store-flight delivery,
  macOS/Linux execution, POSIX journal failure and symbolic-link fixtures,
  Gatekeeper/FUSE behavior, ASan and listening. Startup state tests do not
  establish a visible ready interface. Historical vendor waveform comparisons
  remain **diagnostic_only**; earlier native restore/Preview/vendor issues remain
  unresolved and were not remeasured here.

The full final Release run is
`output/review/runtime-Release-20261113-200016-30e853/`; final Debug contracts are
in `output/review/runtime-Debug-20261113-200525-8e7480/`. Updater results are in
`output/review/item8-updater-release-final/`. Frontend/build/browser logs use the
`output/item8-` prefix, and screenshots are
`output/playwright/item8-recovery-*.png`. Final source, binary and packaged-asset
identity is recorded in `output/review/item8-qualification.json`.

Reproduce native contracts/crash fixtures with
`tools/run-runtime-safety-regression.ps1 -Configuration Release -SkipBuild`
after a successful build. Updater fixtures use `--updater-self-test <directory>`
and `--store-update-self-test <report.json>`; verify switches against `Main.cpp`
before invoking them. An earlier incorrect `--store-updater-self-test` invocation
entered normal startup; only that owned process was stopped and no evidence
from it was counted. It is not a successful headless or installed-startup test.

## Export delivery, queue and plugin timing (November 13, 2026)

The unshipped working tree after `e989f7af0371e445be88fe5af112bf433fc7d640`
contains the [item 7 review](export-delivery-review.md). Selected audio-item
filtering, formats, queue planning, staged publication and cleanup were traced
before adding focused ownership, filename and timing-notification corrections.

- **Pass:** 77 MIDI/CLAP assertions in each of three Release runs and one Debug
  run, plus nine existing related Release cases. Six baseline CLAP tail/host
  notification assertions failed before the correction. New coverage includes
  prepared sample rates, audio-thread flagging/control-thread refresh, missing
  and infinite tails, activation latency, export tail aggregation, track delay
  compensation, master bypass storage and retained offline-deferred notices.
- **Pass:** 438 native Release export assertions, including selected-item routes,
  formats, effective precision/dither, output-rate conversion, tails and failure
  cleanup. Added checks reject eight nonfinite requests while preserving an
  existing destination and bound an infinite declared tail to the explicit
  requested duration. The related 90-assertion automation review also passes.
- **Pass:** 3,723 frontend tests across 296 files, including 13 new export
  ownership, queue snapshot/removal, filename and partial-failure tests. The
  focused export suite contains 28 tests across three files.
- **Pass:** nine mounted Chromium checks with simulated native replies: filename
  expansion, saved settings, busy dialog ownership, manual/queue exclusion,
  project-replacement rejection, retained output reporting and saved-label
  geometry at 1440/900/480 px. Screenshots are inspected. The first browser run
  needed a fixture correction to reopen the dialog after Add to Queue, which
  intentionally closes it; this was not a production failure.
- **Not asserted:** physical audio, native WebView, vendor editors, installed
  codecs/platforms and listening. The retained AmpliTube cold/repeated-render
  discrepancy is unresolved and was not rerun here. Historical waveform
  comparisons are **diagnostic_only**, not proof of third-party parity.
- **Pass:** frontend dependency notices/TypeScript/Vite, CMake Debug/Release
  with zero C++ warnings, website build and 16 route checks. All 172 packaged
  Debug frontend files match `frontend/dist`; the harness browser/server is
  stopped and port 5183 is free. Bundler advisories remain. The supported manual
  launch is `python build.py dev --run`, with no pre-running server needed.

Evidence is under `output/review/item7-clap-{release,debug}/`,
`output/review/item7-export/`, `output/review/item7-related-automation/`,
`output/item7-frontend-*.log`, `output/item7-browser-review.log` and
`output/playwright/item7-export-queue-*.png`. The Release executable SHA-256 is
`CC2ADFA90192A1EC45F8201D5BBA43DD0352966AE92B3FB822605A989C5C05C9`.
Use `tools/run-midi-clap-review.ps1` for notification/tail coverage and
`tools/run-render-export-headless-regression.ps1` for file delivery. Build the
chosen configuration before either runner. These tests never
open an audio device. The queue is not a durable project snapshot, secondary
output is another render pass, and metadata/named presets remain follow-ups.
The final source/build identity is recorded in
`output/review/item7-qualification.json`; output artifacts are local evidence,
not checked-in release assets.

## Automation capture, playback and export (November 13, 2026)

The unshipped working tree after `e989f7af0371e445be88fe5af112bf433fc7d640`
contains the [item 6 review](automation-review.md). Existing capture, Preview,
Punch, AutoJoin, Trim, SDK delivery and export paths were traced before changing
code and correcting documentation.

- **Pass:** 90 native assertions in each of three Release runs and one Debug
  run. Six of the initial 82 assertions failed before the shared sample-boundary
  correction. Added coverage includes ten-hour positions, fractional samples,
  an infinite boundary, queued Preview during simulated processing and actual
  callback/export samples at 44.1/48/96 kHz. Expected volume/Trim gain is checked
  at every sample as well as agreement between unequal block partitions.
  Existing Preview/Trim/FX-stage fixtures are included; counts overlap.
- **Pass:** 3,710 frontend tests across 295 files. New coverage includes a
  prepared AutoJoin missed by all frontend frames before native Stop, one-pass
  Undo/Redo, already-implemented stale range-Commit rejection after native waits,
  and dialog Close from an automation editor context. AutoJoin and two Close
  regressions failed before their respective corrections.
- **Pass:** mounted Envelope Manager in Chromium with a simulated bridge:
  keyboard Preview, non-mutating Capture, range Commit/Undo/Redo, Punch without
  ordinary Write arm, native Stop display, missed-frame AutoJoin, dialog cleanup
  and control geometry at 1440/900/480 px. Ten checks and inspected screenshots;
  this does not qualify native WebView or hardware. Initial browser fixture
  corrections used the actual button label, prevented empty-session auto-stop
  and measured the checkbox's clickable label. The later Escape failure was
  a production keyboard-ownership defect and was corrected.
- **Pass:** related Release MIDI/CLAP review (63 assertions plus nine existing
  cases) and export (436), using the same production implementation before the
  final test-only expected-gain assertion was added.
- **Pass:** frontend dependency notices/TypeScript/Vite, CMake Debug/Release
  with zero C++ warnings, website TypeScript/build and 16 route checks,
  whitespace checks and current Debug `webui` assets. Bundler advisories remain.
- **Fail retained:** the October 6 native played-guitar Preview job timed out
  three times after `change_preview`. Simulated queue success does not clear it;
  the visible/hardware harness was not repeated. The initial item 6 launch
  accidentally selected the older executable during its rebuild, opened the
  ordinary app and blocked linking; that process was stopped and the attempt
  excluded. The runner now rejects executables without the headless entry flag.
- **Diagnostic_only:** earlier performance and waveform diagnostics.
  **Not_asserted:** listening, vendor audio/editor parity, physical controls,
  native WebView, suspended-UI loop/recording reconstruction and other platforms.
  Ordinary fallback FX still use block-rate parameter delivery. Item 7 is next.

Evidence: `output/item6-source-baseline`, `output/item6-join-baseline.log`,
`output/item6-close-baseline.log`, `output/review/item6-native-baseline-valid`,
`output/review/item6-release-final`, `output/review/item6-debug-final`,
`output/review/item6-related-midi`, `output/review/item6-export`,
`output/item6-browser-review.log`, `output/playwright/item6-automation-*.png`
and `output/item6-validation-summary.json`. Use `tools/run-automation-review.ps1`
after a completed build and `tools/automation-browser-review.js` with
playwright-cli. No release was prepared or published.

## Audio device, latency and recording interruption (November 13, 2026)

The unshipped working tree after `e989f7af0371e445be88fe5af112bf433fc7d640`
contains the [item 5 review](audio-device-review.md). Existing transactions,
snapshots, callback lifecycle, recording recovery and settings UI were traced
before updating the roadmap, inventory, manual and website audio guide.

- **Pass:** 68 native assertions in each of three Release runs and one Debug run.
  The pre-fix source/executable failed 11 of the initial 62 assertions. Six added
  cases cover coupled-name rejection, input-only capture, unknown latency,
  invalid preparation, unchanged-device recovery and avoiding streaming probes.
  Actual WAV output retains exactly the pre-interruption frames, original rate
  and duration; errors/restarts without stop finalize once. Only simulated types
  are installed, and offline engines cannot save user device preferences.
- **Pass:** 3,705 tests across 295 frontend files, including six new session and
  latency cases. Real Chromium with a simulated bridge passes 16 behavior/layout
  checks at 1440/900/480 px, with inspected screenshots. Device disconnection,
  repeated polling and late query completion preserve the pending recovery state.
- **Pass:** related Release MIDI/CLAP review (63 assertions plus nine existing
  cases), streaming (51) and export (436). Counts overlap; they are not distinct
  new tests. These tests are headless and do not access a real interface.
- **Pass:** frontend dependency notices/TypeScript/Vite, CMake Debug/Release with
  zero C++ warnings, website TypeScript/build and 16 route checks, whitespace checks and current frontend
  assets copied into Debug `webui`. Frontend bundler advisories remain; no release
  was prepared or published.
- **Diagnostic_only:** driver latency readback and existing synthetic timing
  reports; no measured round-trip or CPU-headroom claim.
- **Not_asserted:** physical hot-plug/exclusive-access/clock changes, vendor
  panels, sustained recording, hardware loopback, native WebView and cross-platform
  behavior, and listening. **Fail retained:** earlier deadline and automation
  failures remain open; item 6 is next.

Evidence: `output/item5-source-baseline`, `output/item5-baseline.json`,
`output/review/item5-release-final`, `output/review/item5-debug-final`,
`output/review/item5-related-midi-final`, `output/review/item5-related-streaming-final`,
`output/review/item5-export-final`, `output/item5-browser-review.log`,
`output/playwright/item5-*.png` and `output/item5-validation-summary.json`.
Use `tools/run-audio-device-review.ps1` for the native fixture and
`tools/audio-device-browser-review.js` with playwright-cli for the browser checks.

## MIDI and CLAP timing, routing, state and offline parity (November 13, 2026)

The unshipped working tree after e989f7af0371e445be88fe5af112bf433fc7d640
contains the [item 4 review and targeted fixes](midi-clap-review.md). Current
native scheduling, routing, plugin and render paths were inspected before
updating the roadmap, inventory, manual, agent guidance and website guides.

- **Pass:** all 63 review assertions in each of three Release runs and one
  Debug run. The fixtures cover declared audio/note ports, input/output event
  offsets and lengths, SysEx, filtering/echo, bounded overflow recovery, reset,
  transport availability, render-mode rejection/restoration, bounded state
  save/read, pending parameter capture and stale automation retirement.
  Sample-edge parity uses unequal block partitions at 44.1/48/96 kHz and a
  fractional-sample seek boundary. Actual engine callback tests cover filtered
  input, mute/solo/solo-safe, seek/stop cleanup, arrangement chase and offline
  live-input exclusion. Export and freeze deliberately reject preparation and
  processing failures and restore live mode; a subsequent export succeeds.
- **Pass:** all nine existing MIDI/CLAP regression cases on both configurations:
  `clap-automation`, `midi-overlap-order`, `midi-history`, `midi-seek-state`,
  `midi-multiplicity`, `midi-output-queue`, `midi-output-policy`, `relative-rpn`
  and `midi-channel-mix`. Existing automation coverage caught an intermediate
  full-block audio-buffer clear-state regression; final full/partial-block
  processing and automation delivery pass together.
- **Pass:** all 436 objective export checks, 51 streaming assertions and 38
  media-preview checks on the final Release executable. No native test opened
  an app window or a physical device. These suites overlap; their counts are
  not a count of distinct new tests.
- **Pass:** dependency notices and frontend TypeScript/Vite build, website
  TypeScript, CMake Debug and Release builds with zero C++ warnings, whitespace
  checks, and byte equality of all 172 frontend files copied to Debug `webui`.
  Existing frontend build advisories remain; full frontend unit/browser suites
  were not repeated for this native-only change. No release was prepared.
- **Diagnostic_only:** synthetic PCM is a deterministic timing oracle, not a
  sound-quality reference. Streaming timing observations do not qualify MIDI
  jitter, real devices, processor deadlines or cold-drive performance.
- **Fail (retained):** item 1's deadline failures and earlier documented
  qualification failures remain open. This review has no failing final contract
  assertion and does not close those separate gates.
- **Not_asserted:** physical MIDI timestamp/output accuracy, hot-plug, monitored
  recording, vendor-specific panic/state behavior, exact-artifact listening,
  native WebView readiness, installed Release or other platforms. One MIDI 1/MPE
  port per direction is supported; native note-ID expression, MIDI 2 and
  independent multiple MIDI ports remain unsupported. CLAP automatic tails and
  runtime latency/tail notifications remain item 7 work; explicit export tail
  settings are still needed. Complete tempo-map transport parity is not claimed.

Final evidence: `output/item4-complete-release/`, `output/item4-complete-debug/`,
`output/item4-complete-export/`, `output/item4-complete-streaming/`,
`output/item4-complete-media-preview.json`, `output/item4-final-release-build.log`,
`output/item4-final-debug-build.log`, `output/item4-frontend-build.log`,
`output/item4-website-types-final.log` and `output/item4-validation-summary.json`.
The original fixture reproduced 20 failures in 21 assertions; baseline source
copies and reports are retained as described in the [review](midi-clap-review.md).

Manual testing remains deferred. CMake Debug and packaged frontend are current
for `python build.py dev --run`; no pre-running server is required. No task-owned
app, browser or server remains, and port 5183 is free at handoff.

## Streaming, read-ahead, seeks and storage pressure (November 13, 2026)

The unshipped working tree after e989f7af0371e445be88fe5af112bf433fc7d640
contains the [item 3 review and targeted fixes](streaming-review.md). Code was
checked before updating the roadmap, inventory, manual, agent guidance and
website guide. Earlier dated results below remain historical.

- **Pass:** all 51 streaming assertions in each of three final Release runs and
  one Debug run. Coverage includes shared PCM with independent clip offsets,
  capacity reservation before decoding, promotion/eviction/reclamation, actual
  WAVs above the decoded-size threshold, independent distant cursors,
  forward/backward/loop/EOF seeks, invalid hints, injected storage stalls and
  retryable failures, nonblocking published readers, bounded source windows,
  offline failure propagation and waveform LRU/publication. The suite includes
  ten existing playback-preparation assertions and eleven peak-cache assertions;
  these are not all new or disjoint from the export suite.
- **Pass:** 38 media-preview checks and all 436 objective export checks on the
  final Release executable. Four patch tests cover pristine/repeated application,
  missing source and changed source/header contexts without partial writes.
  These headless checks open no app window or physical audio device.
- **Pass:** dependency notices, TypeScript/Vite build, website TypeScript,
  CMake Debug and Release builds with zero C++ warnings, and byte equality for
  all 172 frontend distribution files copied to Debug `webui`. Whitespace checks
  pass. Existing chunk-size, ineffective dynamic-import and Tailwind sourcemap
  advisories remain. The full frontend unit/browser suites were not repeated
  for this native-only change. No release was prepared or published.
- **Pass:** the four reproduced baseline defects no longer reproduce. The
  repeated-file fixture retains 384,000 decoded bytes instead of 12,288,000 for
  32 clips of the same one-second stereo source. This counts PCM payload only.
- **Diagnostic_only:** longest stopped/control-side prime waits were
  101.15/101.84/105.98 ms before the scheduler wake-up, 4.00/4.99/6.00 ms in its
  initial probe and 3.01/4.54/6.00 ms in the final Release runs. The final injected
  blocked-source probe's longest callback was 0.0027–0.0058 ms per run. These are
  local synthetic/warm-file observations, not cold-drive throughput, a hard seek
  bound, audio deadline qualification or proof of sound quality.
- **Remaining limits:** the 256-reader streaming target is soft; referenced
  clips can exceed it. A hard active working-set cap, shared-worker isolation,
  cold playing seeks, multi-hour/extreme waveform sources, long-running growth,
  compressed/network/removable drives and broader disk-full/write-pressure
  qualification remain open. Peak/decoded budgets do not bound total app memory.
- **Fail (retained):** item 1's complete-work deadline failures and other
  previously documented qualification failures remain open. This suite has no
  failing contract assertion, but does not rerun or close those separate gates.
- **Not_asserted:** physical storage/interfaces and monitored recording duration,
  exact-artifact listening, native main/detached WebView readiness, installed
  Release and other platforms. Item 2's measured scrolling limits are unchanged.

Final evidence: `output/item3-complete-release/`,
`output/item3-complete-debug/`, `output/item3-complete-media-preview.json`,
`output/item3-complete-export.json`, `output/item3-patch-tests.log`,
`output/item3-complete-release-build.log`, `output/item3-final-debug-build.log`
plus `output/item3-complete-debug-build.log`, `output/item3-frontend-build.log`,
`output/item3-website-types.log` and `output/item3-validation-summary.json`.
Baseline/intermediate comparisons and reproduction commands are in the
[review](streaming-review.md#reproduction).

Manual testing remains deferred. CMake Debug and packaged frontend are current
for `python build.py dev --run`; no pre-running server is required. No task-owned
browser/server process remains and port 5183 is free at handoff.

## Large-session timeline, waveform, meters and state (November 13, 2026)

The unshipped working tree after e989f7af0371e445be88fe5af112bf433fc7d640
contains the [item 2 review and targeted fixes](large-session-performance.md).
Current code was traced before revising the roadmap, inventory, manual, agent
guidance and website guide. Existing dated results below remain historical.

- **Pass:** 3,699 frontend tests across 294 files, including ten new cases for
  indexed overlap/hit parity, immutable edits/Undo, cached auto-stop bounds,
  waveform window reuse/eviction, stable automation maps, command availability
  invalidation and visibility observer lifecycle/fallback.
- **Pass:** 17 headless Chromium behavior checks with a simulated bridge: hidden
  and revealed meters, MIDI/audio precedence, clip reset identity, fader Undo,
  meter geometry and keyboard reachability at 1440/900/480 pixels, synchronous
  workspace availability, retired-project waveform replies, four-request bound,
  current reply publication and meter/drawing cleanup.
- **Pass:** dependency notices, TypeScript/Vite build, CMake Debug build with
  zero C++ warnings and byte equality for all 172 frontend distribution files
  copied to Debug `webui`. Existing chunk-size, ineffective dynamic-import and
  Tailwind sourcemap advisories remain. No release was prepared or published.
- **Diagnostic_only:** one baseline and three final development-browser runs
  with 256 tracks/32,768 clips. Meter state publication p50 falls from 79.0 ms
  to 3.7–4.1 ms; meter-phase canvas paints fall from 6,192 to 160. Clock state
  publication p50 falls from 71.2 ms to 4.5–6.0 ms. No steady meter/clock waveform
  requests occur. A document-retirement/forced-GC heap observation is diagnostic,
  not proof of leak freedom or a total memory cap.
- **Remaining limit:** horizontal scroll update-to-next-frame p50 is
  35.5–41.8 ms and p95 is 55.8–57.6 ms in the final stress runs. Universal
  60 fps is not established. Track-control DOM, visible React/Konva work, large
  immutable edits and native/long-duration capacity remain review candidates.
- **Not_asserted:** native main/detached WebView readiness, installed Release,
  physical audio/MIDI, sound quality, recording continuity and other platforms.
  Frontend-only browser startup-acknowledgement errors are expected without
  native integration; no uncaught page errors occurred in measured runs.
  Item 1's audio deadline failures and all prior qualification limits remain open.

Evidence: `output/item2-frontend-tests.json`,
`output/item2-browser-baseline.json`, `output/item2-browser-final-{1,2,3}.json`,
`output/item2-browser-behavior-final.json`, `output/item2-frontend-build.log`,
`output/item2-debug-build.log`, `output/item2-website-types.log`,
`output/item2-validation-summary.json`, and the scripts/visual evidence listed in
the [review](large-session-performance.md#reproduction-and-evidence).

Manual testing remains deferred. CMake Debug and packaged frontend are current
for `python build.py dev --run`; no pre-running server is required. Task-owned
browser/server processes are stopped and port 5183 is free at handoff.

## Feature review and low-latency audio (November 13, 2026)

The unshipped working tree after e989f7af0371e445be88fe5af112bf433fc7d640
contains the [cross-feature review fixes and item 1 work](low-latency-review.md).
Code paths were checked before updating the manual, inventory, roadmap and
website guides. The previous dated sections remain historical evidence.

- **Pass:** 3,689 frontend tests across 292 files. New cases cover retained,
  request-specific task status and in-flight starts, malformed score meter
  values, project locking during score insertion, and launcher synchronization
  rejection/rollback/capture retention. Existing project, Undo, generation,
  stem, pitch, exchange and production suites also pass.
- **Pass:** 354 distinct native checks on the final Release executable: media
  preview 38, audio warp 15, drum patterns 20, composition MIDI 10, launcher 31,
  FX Rack 41, production 29, project media 37, AAF exchange 21, executor/engine
  50, runtime safety 52 and playback preparation/capacity 10. The production
  and AAF suites include the new malformed-XML and retained-reply regressions.
  Runtime safety used the device-free fixture mode. Composition MIDI used the
  frontend-generated fixture. The executor suite covers serial/parallel signal
  agreement, routing/sidechains, late-worker ownership, device restart and raw
  recording continuity; it does not qualify physical monitored recording.
- **Pass:** all ten new playback invariants and 64 finite-output scenarios in
  each of three final Release timing runs, totaling 49,152 measured callbacks.
  All four baseline playback preparation/capacity failures no longer reproduce.
  Four analyzer tests ensure skipped/late work cannot pass the deadline gate.
- **Pass:** dependency notices, frontend TypeScript/Vite build, CMake Debug and
  Release builds with zero C++ warnings, all 171 frontend distribution files
  matching Debug `webui`, website TypeScript and whitespace checks. Existing
  chunk-size, ineffective dynamic-import and Tailwind sourcemap advisories
  remain. No release was prepared or published.
- **Fail:** the complete-work deadline gate fails in nine scenario/run
  combinations at 96 kHz: eight at 16 frames/12 tracks and one at 32 frames/four
  tracks. Across the three runs there are three full callback deadline misses,
  seven executor misses and 573 quarantined callbacks. Executor counters include
  warmup; callback timing excludes warmup. No cancelled/rejected jobs occurred.
  `overallPass` in native timing reports asserts signal/contracts only; the
  analyzer records the separate deadline failure. Retained qualification
  failures elsewhere in this document are not closed by these passes.
- **Diagnostic_only:** unpaced Drive-only timing without a NAM model or IR,
  isolated track timings and before/after percentiles. A quarantined callback
  skips unfinished work and cannot demonstrate headroom. Timing variability
  prevents a causal speedup claim or attributing misses to a specific cause.
- **Not_asserted:** subjective sound, exact-artifact listening, physical audio
  interfaces and monitored recording duration, loaded NAM/model capacity,
  native main/detached WebView readiness, installed Release and macOS/Linux.
  The four recording/monitored NAM Racks at 16 samples target remains open;
  the previously accepted 8-sample contention failure remains deferred.

Evidence: `output/item1-final-frontend.json`,
`output/item1-{media-preview,audio-warp,drum-pattern,composition-midi,clip-launcher,fx-rack,production,project-media,interchange,executor,runtime-safety}.json`,
`output/item1-baseline-latency.json`, `output/item1-final-release/`,
`output/item1-frontend-build.log`, `output/item1-final-release-build.log`,
`output/item1-debug-build.log`, `output/item1-debug-build-verification.log`,
`output/item1-website-types.log` and `output/item1-validation-summary.json`.

Manual testing remains deferred. CMake Debug and packaged frontend are current
for `python build.py dev --run`; no pre-running server is required. This task
started no browser/dev server, and port 5183 is unoccupied at handoff.

## Production workflows 27–30 (November 13, 2026)

The unshipped working tree after e989f7af0371e445be88fe5af112bf433fc7d640
implements the scoped [production workflows](production-workflows.md): timed
lyrics/vocal sources, named versions/portable review, concert-pitch MusicXML and
video reference/full-file delivery inspection. Existing lyric generation,
project capture/restore/media, articulation/MIDI, video and LUFS paths were traced
first. These results do not qualify the unsupported advanced features.

- **Pass:** 3,682 frontend tests across 292 files, including 53 production cases.
  They cover absent/old/new optional project data, cue bounds, SRT millisecond/
  multiline/overlap round trips, LRC inferred ends and rejected ambiguity,
  permission/provenance fields, portable voice/video references, normal Compare,
  one-step production Undo, supported-model lyrics handoff, native-confirmed
  vocal insertion/rejection/stale acceptance, scoped review merge/conflicts,
  concrete version differences, snapshot ownership, recovery-first complete
  version restore/Undo/Redo, missing-media rejection, score timing through source
  tempo, visible MIDI export, real XML output, native MIDI/map acceptance and
  rollback, project/request ownership, lost replies, cancellation and advisory
  peak/loudness limits.
- **Pass:** 24 native headless production checks. Actual MusicXML covers voices,
  rests, contiguous ties, chords, pickups, tempo directions, the frontend's
  exported fixture, blocked repeats/meter changes/entities and bounded parsing.
  Real PCM/video fixtures cover complete-file loudnorm statistics, source hash,
  unchanged audio, silent-video metadata, bounded JPEG decoding, invalid-frame
  failure and pre-cancel. Media-inclusive version creation, idempotence,
  committed-only/project-scoped listing, legacy UUID casing, retained audio after
  original removal, traversal rejection and text file round trip also pass.
- **Pass:** 37 native project-media checks, including an added old-project
  collection check proving absent optional production data is not invented as
  null. Voice collection/moved-path evidence is also in the production run.
- **Pass:** the 18 native AAF checks still pass after the shared worker additions.
- **Pass:** 43 browser checks with simulated native replies. They cover saved
  cues/provenance, vocal insertion/Undo, subtitle exchange, immutable version
  capture, comment base/conflict review, guarded restore/Undo, actual frontend XML
  export, score review/insertion/map/Undo, video source-time offsets and decoded
  image display, source-identified delivery reports, impossible linear-gain
  targets, dialog-independent owned jobs, lost progress/recheck/cancel, and
  focus/wrapping/panel/score geometry at 1440, 900 and 480 px. The score preview
  adapts its visible measure count for readable narrow layouts. These browser
  fixtures do not establish native WebView readiness.
- **Pass:** dependency notices and production TypeScript/Vite build; CMake Debug
  build with zero C++ warnings; all 171 distribution files match Debug webui;
  website application/node TypeScript and whitespace checks. Existing frontend
  advisories for large chunks, ineffective dynamic imports and Tailwind
  sourcemaps remain. No dependency/runtime package was installed for a new voice
  provider or score renderer.
- **Fail:** no outstanding failure in the checks above. Historical unrelated
  qualification/release failures elsewhere in this document remain open.
- **Diagnostic_only:** measured loudness/gain advice is not a broadcast compliance
  certificate; no metric establishes subjective audio quality or voice alignment.
- **Not_asserted:** listening/model lyric adherence; TTS/cloning/conversion;
  realtime collaboration/whole-project merge; notation-recipient/instrument
  interoperability; engraving/MXL/expressive notation; frame-locked video,
  physical MIDI/MTC/LTC synchronization, video rendering and immersive/object/
  Atmos delivery; installed Release, native WebView, macOS/Linux and real
  hardware/large-media interruption acceptance. Unsupported engines are not
  presented as implemented.

Evidence: output/items27-30-frontend-tests.json,
output/items27-30-native.json, output/items27-30-media.json,
output/items27-30-interchange.json,
output/playwright/production2730-checks.log,
output/playwright/production2730-extra.log,
output/items27-30-frontend-build.log, output/items27-30-debug-build.log,
output/items27-30-website-types.log and
output/items27-30-validation-summary.json.

Manual testing remains deferred. The current Debug app and packaged frontend are
ready for the normal python build.py dev --run command; no pre-running server is
required. Task-owned browser/dev-server processes are stopped before handoff.
The next planned phase is the broad 1–8 review before measured optimisation.

## Interchange (November 13, 2026)

Item 26's audio AAF workflow is implemented in the unshipped working tree after
e989f7af0371e445be88fe5af112bf433fc7d640. Existing MIDI/audio exports, ProjectMedia
and the legacy RPP/EDL/AAF helpers were traced before choosing this bounded subset.
See [scope, workflow and remaining limits](session-interchange.md).

- **Pass:** 3,629 frontend tests across 291 files, including 40 new interchange
  cases. Coverage includes bounded preview validation and duplicate identities,
  timeline/source bounds, unsupported tracks, muted/MIDI/musical-map omissions,
  transformed-source guards, actual media interval checks and mapping. Worker
  cases cover client identity, lost start/status replies, foreign results,
  pending launch/cancel, malformed terminal replies, late publication and project
  replacement. Import cases cover one-step stable-ID native Undo/Redo, multiple
  lanes mapped to one existing destination, relink, frozen/missing/MIDI targets,
  missing/short media, preparation races, later-step rollback, rejected Undo and
  failed rollback recovery.
- **Pass:** 12 Python adapter tests using actual AAF containers: embedded PCM
  round trip without sidecars, independently authored 25 fps/48 kHz offset units,
  linked/missing local audio, unsupported OperationGroup/nonzero origins,
  non-audio slot reporting, cyclic chains, modified/extra vendor source rejection,
  no overwrite, overlap rejection and HTTP/file-network/UNC locator exclusion.
  These fixtures use the pinned library; they are not sessions exported from
  installed recipient DAWs.
- **Pass:** 18 native headless checks using real consolidated audio and AAF files.
  They cover mono/stereo/overlap lanes, 44.1/48/96 kHz output and mixed-rate source
  duration, visible trim/timing, deterministic gain/fade PCM samples, BWF origin,
  actual embedded AAF reading without report/media sidecars, unchanged sources,
  no overwrite, PCM overload rejection, 24-hour bounds, missing-source cleanup,
  cancellation, exact request ownership and actual packaged-adapter probe/retirement.
  The initial harness-only progress initialization crash was corrected before
  the passing run.
- **Pass:** 30 browser checks with simulated native replies. They cover review
  gating, adapter response, unsupported lanes/reporting, missing media relink,
  existing-track mapping/offset, scoped Undo/Redo, export snapshot/settings review,
  published result reporting, dialog-independent ownership, lost status/cancel,
  focus, action sizes and panel bounds at 1440/900/480 px. Additional long
  track/path fixtures check wrapping, mapping controls and checkbox-label targets.
  A premature assertion was changed to await React's review reset; a subsequent
  HMR fixture-module duplication was cleared by restarting the owned Vite server
  before the final passing runs. Neither establishes native WebView readiness.
- **Pass:** dependency notices and production TypeScript/Vite build; CMake Debug
  build with zero C++ warnings; all 166 frontend distribution files match the
  copied Debug webui; website guide TypeScript and whitespace checks.
  Frontend advisories remain for chunk size, ineffective dynamic imports and
  Tailwind sourcemaps.
- **Fail:** no outstanding failures in the checks listed above. Historical
  unrelated release/automation failures elsewhere in this document remain open.
- **Diagnostic_only:** no subjective audio-quality diagnostic was promoted to an
  acceptance gate. PCM assertions establish bounded deterministic behavior.
- **Not_asserted:** Pro Tools/Cubase/REAPER/Live/FL Studio or other producer and
  recipient app compatibility; real imported-session mix/stereo parity; listening,
  native WebView interaction, installed Release, crash injection/ASan,
  macOS/Linux packaging/runtime and hardware acceptance. L/R pan must be assigned
  manually after mono-lane stereo transfer. FX, routing, automation, MIDI,
  musical maps, timecode, handles and nested operations are outside this scope.

Local evidence: output/item26-frontend-tests.json,
output/item26-python-tests.log, output/item26-native-interchange.json,
output/playwright/interchange26-checks.log,
output/playwright/interchange26-import-geometry.log,
output/item26-frontend-build.log, output/item26-debug-build.log and
output/item26-validation-summary.json. User manual testing remains deferred.
The later handoff uses the normal python build.py dev --run command without a
pre-running server. Broad review/performance remains after feature items 9–30.

## Stem workflow (November 12, 2026)

Item 25's retained-results workflow is implemented in the unshipped working tree
after e989f7af0371e445be88fe5af112bf433fc7d640. The existing separator worker,
dialog polling/import, clip graph queue, project media and recovery journal were
traced first. No new separation model or inference engine was introduced. See
[the supported workflow and limits](stem-workflow.md).

- **Pass:** 3,589 frontend tests across 290 files, including 36 new stem cases.
  Coverage includes optional old/new project round trips and interrupted recall,
  captured source identity/transforms, bounded record/options/output validation,
  full visible-interval coverage, uninserted portable assets, valid/stale identity
  rebasing, journaling before launch, exact request ownership, lost start replies,
  repeated poll failures/recheck, pending start/cancel races, rejected cancellation,
  source/project replacement, failed output probing and recovery without automatic
  insertion or restart. Transaction cases cover aligned offsets/duration/rate,
  gain/fades, muting only the source clip, later selected subsets, one-step native
  Undo/Redo, group extension/restoration, partial-publication rollback, stable
  replacement IDs/mixer/clip state, edited destinations, rejected Undo, retained
  audio after removing metadata and the source-independent View entry.
- **Pass:** 486 native runtime contracts, including eight new stem journal cases
  for owned terminal publication, live-session exclusion, source-interval recall,
  separate/scoped history, rejected closed-owner writes, late frontend status
  protection and snapshot/explicit-save acknowledgement. The existing worker
  retirement, workspace ownership, output parsing and resource tests remain in
  the suite. Crash injection and ASan were not run.
- **Pass:** 36 native project-media checks, with two new cases for collected/moved
  stem sources/results and retained interval/placement metadata.
- **Pass:** 29 real-browser checks using simulated native replies. They cover
  captured-range source/stem preview, selected subset insertion, source-only
  muting, group extension, scoped Undo/Redo, replacement identities and prior
  audio, dialog-independent completion, retained failed publication, uncertainty
  and cancellation, View history without a selected clip, keyboard focus and
  responsive targets/card/content bounds at 1440, 900 and 480 px widths.
- **Pass:** frontend dependency notices and production TypeScript/Vite build,
  CMake Debug build with zero C++ warnings, current production assets copied to
  Debug webui, website guide TypeScript and whitespace checks. Frontend advisories
  for chunk size, ineffective dynamic imports and Tailwind sourcemaps remain.
- **Fail:** none in these final checks. Earlier separately recorded model/device
  or performance failures are not closed by this work.
- **diagnostic_only:** no new audio-quality metrics were collected for this item.
- **not_asserted:** new live model inference, listening/bleed/artifact quality,
  multi-stem recombination/null quality, synchronized/loudness-matched audition,
  hardware/Release/native WebView lifecycle and other-platform acceptance.

Evidence is local under output/item25-frontend-tests.json,
output/item25-browser-checks.json, output/item25-project-media.json,
output/item25-validation-summary.json and
output/review/runtime-Debug-20261112-232932-3ed2b2/contracts/result.json.
Browser screenshots and scripts are under output/playwright/stems25-*. Manual
testing is deferred. python build.py dev --run requires no pre-running server.

## Pitch editing recall and restoration (November 12, 2026)

Item 24's supported monophonic workflow is implemented in the unshipped working
tree after e989f7af0371e445be88fe5af112bf433fc7d640. The editor, project validation,
media relinking/collection, native source replacement and PolyResynthesizer were
traced before changing the implementation. See [scope and limits](pitch-editing.md).

- **Pass:** 3,553 frontend tests across 289 files, including 28 new pitch cases:
  committed-only note recall, old/new project format round trips, saved curves
  and coverage, source-contour refresh preserving edits/deletions, analysis retry,
  pending/error recall, moved clips, stale trims/transforms, bounded validation,
  relinking and portable rebasing, exact source-offset restore/Undo/Redo,
  rejected native switches, missing prior renders, locks/frozen targets,
  replacement documents, concurrent clip changes, actual A/B requests,
  synchronization failure, cancelled/pending auditions and source-free detached
  commands. Existing pitch lock, ownership and single-note tests also pass.
- **Pass:** 478 native runtime contracts, with five new source transaction cases
  covering corrected/original offsets and geometry, stale offsets, retained
  files, missing replacements and queued jobs against an old document serial.
  Crash injection and ASan were not run. Separately, all 34 native project-media
  checks pass.
- **Pass:** two headless synthetic C4 requests at exact relative +4 and -4
  semitones, using the standard headless harness. Both report native render
  success, sane output files, recorded renderer branches, disabled pitch-only
  formant curves and clean corrected-source routes. These are deterministic
  fixtures, not vocal or musical quality references.
- **Pass:** 20 real-browser checks for recalled state, actual source-switch
  requests, restore/Undo/Redo, rejection, analysis retry, stale-session guards,
  button geometry and keyboard focus at 1440, 900 and 600 px widths. Native
  source acceptance was mocked at that browser boundary; this does not qualify
  a Windows WebView lifecycle or real audio device.
- **Pass:** frontend dependency notices, TypeScript/Vite build and CMake Debug
  build with zero C++ warnings. Frontend production assets are copied into Debug
  webui. Website guide TypeScript checks pass. Frontend build advisories about
  chunk size, ineffective dynamic imports and Tailwind sourcemaps remain visible.
- **Fail:** none in these final deterministic checks. Prior audio/performance
  qualification failures elsewhere in this document remain open.
- **diagnostic_only:** spectral similarity in the headless results.
- **not_asserted:** subjective pitch/formant/artifact quality, vocal naturalness,
  loudness matching, hardware/platform qualification, Release behavior,
  polyphonic resynthesis, and dedicated denoise/de-click/de-clip repair.

Local evidence: output/item24-frontend-tests.json,
output/item24-browser-checks.json, output/item24-project-media.json,
output/item24-pitch/*/pitch_regression_result.json,
output/review/runtime-Debug-20261112-222345-57069b/contracts/result.json and
output/item24-validation-summary.json. Tests did not request user audition.
Manual testing remains deferred; python build.py dev --run requires no
pre-running frontend server.

## Optional local assistant (November 12, 2026)

Item 23's initial scoped project organizer is implemented in the unshipped
working tree after e989f7af0371e445be88fe5af112bf433fc7d640. No assistant existed;
native resource ownership, metadata actions, command batches, project lifetime,
undo and request/recovery patterns were inspected first. The supported contract
is deliberately limited to organization, as described in [the guide](local-assistant.md).

- **Pass:** 3,525 frontend tests across 288 files, including 36 new assistant
  cases. They cover private-field exclusion, bounded aliases/scope, unknown or
  executable operations, invented/prototype targets, extra fields, invalid
  names/colors/times, duplicate/excessive actions, no-op answers, frozen/locked
  and stale targets, field-order-stable JSON recall, one-batch Undo/Redo with
  stable marker identities, rollback after a later command failure, receipt
  validation/count bounds, interrupted recall, non-automatic application,
  rejected model output, project replacement and late replies, early cancel,
  uncertain ownership/no-job attestation, disable cancellation and persistent
  in-memory recovery warnings when device storage is unavailable.
- **Pass:** 473 native runtime contracts (nine new assistant cases), ASan disabled
  and crash fixtures skipped. Fixtures cover local GGUF receipts, remote-model
  rejection, bounded CPU/context/output/unload request policy, invalid start,
  owned worker result, cancellation identity, late-content suppression and shared
  AI-resource exclusion. The worker's HTTP transport is replaced by deterministic
  fixtures; this does not qualify actual Ollama network/model behavior.
  Existing native project/media contracts passed 34 checks.
- **Pass:** 28 Chromium checks with mocked native model replies verify View-menu
  entry, explicit opt-in, model filtering, reviewed metadata context, request
  field exclusion, no automatic mutation, explicit changes, stable captured
  targets after selection changes, one-step apply/Undo/Redo, stale receipt
  rejection/review restoration, invalid actions, planning across panel close,
  uncertain-state blocking and recheck, request-bound cancellation and retained
  receipts. Context geometry, keyboard focus and reachable footers were checked
  at 1280×900, 640×480 and 640×480 with 150% text. Screenshots were inspected.
  Native WebView boot reporting is not established by these browser fixtures.
- **Pass:** frontend notices, TypeScript and production build; CMake Debug build
  and current copied assets, with zero C++ compiler warnings; website TypeScript;
  eight input-document contracts and nine validator fixtures. Successful frontend
  build logs retain chunk-size/source-map and occasional plugin-timing warnings;
  they are not evidence for the later performance phase or release qualification.
- **Pass:** task-owned browser/Vite stopped and ports 5183/54283 free at handoff.
  The eventual manual entry point is python build.py dev --run, without a
  pre-running server. Manual testing remains deferred.
- **Not asserted:** real Ollama/model inference, model quality, external-server
  memory/unload/cancellation behavior, hardware, native WebView or cross-platform
  qualification. No automatic service/model installation, cloud fallback,
  arbitrary tool execution, audio edits, autonomous application, sampling
  checkpoint or portable assistant history is provided. Broader performance
  review remains phase 1–8 after features 9–30.

Local evidence: output/item23-frontend-tests.json,
output/local-assistant-browser.json, output/playwright/assistant23-*,
output/item23-frontend-build.log, output/item23-debug-native-tests.log,
output/item23-debug-build.log, output/item23-native-runtime-checks.log,
output/review/runtime-Debug-20261112-202854-0cc421/contracts/result.json,
output/item23-project-media-native.json and
output/local-assistant-validation-summary.json.

## Predictable local AI setup (November 12, 2026)

Item 22's initial workflow is in the unreleased working tree after
`e989f7af0371e445be88fe5af112bf433fc7d640`. Existing installer, model/variant
validation, managed runtime slots, native resource ownership, memory preflight,
warm-worker reuse, job cancellation and journal/history recovery were audited
first. See [supported behavior and limits](local-ai-setup.md).

- **Pass:** 3,489 frontend tests across 287 files, including 31 new setup/report,
  status and early-cancellation cases. They cover model-specific readiness,
  legacy ACE fallback versus explicit rejection, contradictory component flags,
  independent INT8 files/runtime/CUDA, missing Original, installation-in-progress,
  recovery guidance, unknown/malformed memory reports, coalesced/forced reads,
  stale-reply retirement, bounded timeout and retry, selected version handoff,
  preserved installer state/timestamp after a failed read, transient-warning
  clearing, checking/cancelled terminal states, rejected setup and unconfirmed
  cancellation. Early generation cancellation now prevents worker dispatch;
  existing delayed-reply cancellation fixtures explicitly wait for dispatch
  before testing request-bound cancellation. Existing arrangement/history,
  generation, execution-policy and installer tests remain passing.
- **Pass:** 29 Chromium checks with mocked native setup/status/memory APIs verify
  missing INT8 cannot borrow stem readiness, visible runtime/file distinctions,
  model/version-preserving setup, opening recheck, license gating, local import,
  bytes/cache progress, confirmed cancellation, version/folder-preserving retry,
  INT8 ready without Original, generation availability after verification,
  memory guidance/release/recheck, access-failure guidance, install-log reveal,
  failed-read recovery and warning clearing. Geometry, keyboard focus and usable
  footers were checked at 1280×900, 640×480 and 640×480 with 150% text. Compact
  progress/Cancel geometry and screenshots were inspected. These checks caught
  and corrected the app notification path resetting the requested version and
  judging other models by ACE readiness. Setup/generation dialog names now use
  their visible titles; maintenance controls moved into scrollable content.
- **Pass:** CMake Debug build, zero C++ compiler warnings across the source
  rebuild and final asset-copy build. Existing headless native runtime contracts
  passed 464 checks (ASan disabled; crash fixtures skipped), and native project
  media contracts passed 34. Native status adds ACE model/runtime components,
  INT8 runtime readiness and resource snapshots to forced refresh responses.
  This does not qualify installation over a real network or model inference.
- **Pass:** frontend dependency notices, TypeScript and production build;
  website TypeScript; eight input-document contracts and nine validator fixtures.
  All 163 `frontend/dist` files match Debug `webui`, without extra packaged files;
  latest source predates those assets. The existing Tailwind source-map transform
  warning remains in the successful frontend build log.
- **Pass:** task-owned browser/Vite processes stopped; ports 5183 and 54283 free.
  The eventual manual command remains `python build.py dev --run`; no pre-running
  server is required. Manual testing remains deferred.
- **Not asserted:** real download/authentication/cache repair, live device memory
  behavior, model inference, native WebView readiness, subjective audio quality or
  cross-platform qualification. This introduces no new model or execution policy,
  sampling checkpoint, automatic generation retry loop or performance benchmark.
  Broader optimisation remains phase 1–8 after the feature phase.

Local evidence: `output/item22-frontend-tests.json`,
`output/local-ai-setup-browser.json`, `output/playwright/localai22-*`,
`output/item22-frontend-build.log`, `output/item22-debug-build-initial.log`,
`output/item22-debug-build.log`, `output/item22-native-runtime-checks.log`,
`output/review/runtime-Debug-20261112-195201-a809bd/contracts/result.json`,
`output/item22-project-media-native.json`, and
`output/local-ai-setup-validation-summary.json`.

## Arrangement-aware generation (November 12, 2026)

Item 21's initial workflow is implemented in the unreleased working tree after
`e989f7af0371e445be88fe5af112bf433fc7d640`. Existing source workers, model
parameter capabilities, source-window extraction, continuation-tail cropping,
native-confirmed insertion and item 20 history/recovery were audited first.
See [supported scope](arrangement-generation.md); this does not qualify model
adherence or new audio processing.

- **Pass:** 3,458 frontend tests across 286 files, including 27 new arrangement
  and request-builder cases. They verify target-time tempo and beat counts across
  changes, key/chord/section guidance, reversed/missing/empty selections, explicit
  sections, model duration floors/caps and supported parameter boundaries,
  context opt-out, safe preference normalization, model/workflow changes and Undo,
  project/history JSON round trips, canonical musical-map identity after parsing,
  stale source/section/context rejection, cursor/selection independence, cancellation,
  exact inpaint offsets and continuation boundaries, collision alternatives,
  retained originals, early files, native acceptance/rollback, stable Undo/Redo,
  completed journal import, captured selection precedence and ACE target timing.
  Existing AI lifecycle/history/recovery cases remain passing. An old literal
  source-expression assertion was removed; required source-direction behavior
  is checked in the real browser instead.
- **Pass:** 31 Chromium checks with a mocked native boundary cover dialog controls,
  boolean context preference, musical preview, model-change retention, hidden
  context-owned fields, missing-selection and missing-direction gating, captured
  target during cursor movement, cancel without insertion, scoped native request
  arguments, section insertion/Undo/Redo and bounded source-preserving inpaint.
  Geometry, hit envelopes, keyboard focus and reachable footers were checked at
  1280×900, 640×480 and 640×480 with 150% text size. Screenshots were inspected.
- **Pass:** CMake Debug build completed with zero compiler warnings; existing
  headless runtime contracts passed 464 checks (ASan disabled; crash fixtures
  skipped), and native project/media collection/archive contracts passed 34.
  These check existing native contracts, not real model output or WebView boot.
- **Pass:** dependency notices, TypeScript and production frontend build;
  website TypeScript; eight input-document contracts and nine validator fixtures.
  All 163 `frontend/dist` files match Debug `webui`, with no extra packaged files.
  Latest source predates the built assets. The existing Tailwind source-map
  transformation warning remains in the successful frontend build log.
- **Pass:** task-owned Chromium/Vite processes stopped; ports 5183 and 54283 free.
  The eventual manual entry point remains `python build.py dev --run`, without a
  pre-running server. Manual testing was not requested for this handoff.
- **Not asserted:** actual ACE/Stable/MiniMax inference, hardware memory/speed,
  native WebView readiness, audible seams or subjective musical quality. Prompt
  guidance does not establish exact key/chord/tempo-map adherence. No surrounding
  arrangement mix is rendered as model conditioning, and output is not stretched.

Local evidence: `output/item21-frontend-tests.json`,
`output/arrangement-generation-browser.json`,
`output/playwright/arrangement21-*`, `output/item21-frontend-build.log`,
`output/item21-debug-build.log`, `output/item21-native-runtime-checks.log`,
`output/review/runtime-Debug-20261112-191946-d7b342/contracts/result.json`,
`output/item21-project-media-native.json`, and
`output/arrangement-generation-validation-summary.json`.

## AI alternatives, takes and history (November 12, 2026)

Item 20's initial project-linked workflow is implemented in the unreleased working
tree after `e989f7af0371e445be88fe5af112bf433fc7d640`. Existing native journals,
resolved seeds, worker ownership and source-aware placement were audited first.
This extends those paths with retained candidates and comparison; it does not
qualify a new model, checkpoint, device or released installer.

- **Pass:** 3,431 frontend tests across 285 files, including 26 new history,
  provenance, reuse/take and persistence cases. They cover legacy documents,
  interrupted-job recall, bounded/unsafe/duplicate records, known versus absent
  seeds, same/new-seed attempts, cancellation, retained output on import failure,
  metadata Undo without clobbering later job evidence, journal merge/stale replies,
  missing media, lock/freeze/comp guards, native acceptance/rollback, failed Undo,
  stable Redo identities, selection cleanup, candidate media/source-window retention,
  portable/relinked valid identities and unchanged stale identities. Existing AI
  track/clip, work-recovery, project-management and template tests remain covered.
- **Pass:** 464 native runtime-contract checks, including eight new project-scoped
  AI history checks. They exercise own/inactive versus another live session,
  preserved provenance, cancelled requests, explicit-save acknowledgement of a
  candidate with no timeline clip, history after acknowledgement and observational
  listing, plus recovery retention during unpublished collection staging.
  Crash/ASan/platform matrices were not rerun for this extension.
- **Pass:** 34 native project-media checks, including three new candidate/request
  source cases. Collected/moved/archive media retain candidate-only files and
  request-source paths, preserve original output-path provenance and unrelated
  parameter strings, and leave pending records free of invented null artifacts.
- **Pass:** 60 Chromium checks using a mocked native boundary cover actual
  File/View/palette entry points, search/favorites, request/provenance inspection,
  A/B paths, shared level/seek/Stop, keyboard activation, visible missing-file
  errors, metadata/form Undo, alternate takes, cursor insertion/Undo/Redo,
  same-seed generation and request-bound cancellation, recovered records and
  removal/Undo. Closing, recording and removing the auditioned record retire
  preview. The dialog retains the application's guard against project Undo behind
  a modal; its explicit Undo/Redo buttons own supported AI edits. Geometry covers
  1440×900, 800×600 and 640×480, 125% text at 800×600, and 150% text at 640×480
  and 1280×720, including footer visibility, horizontal bounds and scrolling the
  provenance control clear of the footer.
- **Pass:** dependency notices, frontend TypeScript/production build, CMake Debug
  build and copied frontend parity, website TypeScript, input-documentation
  contracts across eight documents and all nine validator fixtures. A shadowed
  local in the added native fixture was corrected; the final C++ build has no
  compiler warnings. Existing frontend bundle-size, ineffective-import and
  Tailwind sourcemap warnings remain visible. No release was prepared/published.
- **Scope:** one application-owned generation at a time; completed audio retained
  before automatic placement; monotonic activity evidence independent of clip
  Undo, with undoable candidate details/removal/insertion/takes. Native cursor and
  recovery insertion now publish data only after acceptance, await replay and
  report rollback failures. History is project-saved and capped at 1,000 records;
  the native scan caps results/bytes/directories and reports truncation. Saved
  unfinished jobs reopen interrupted and restart explicitly. Candidate-only media
  and captured request sources participate in inventory, relinking and collection.
- **Not asserted:** live model inference, generation quality, bit-identical seeded
  reproduction, checkpoint hashing, native main/plugin WebView integration, live
  audio/MIDI hardware, listening or other platforms. Browser previews use fixture
  replies; the existing native preview engine is reused. This is not synchronized
  or loudness-matched A/B, ranked/batched generation, cross-project indexing or a
  sampling checkpoint. Arrangement context remains item 21; setup completion is
  item 22. Broad performance/review items 1–8 still follow feature phase 9–30.

Reproduce the native contract fixture after building Debug:

```powershell
powershell -NoProfile -File tools/run-runtime-safety-regression.ps1 -SkipBuild -SkipCrashTests
```

Windows runs the AI cancellation fixtures through the worker's loopback TCP
transport by default. On a host that denies local TCP connections, pass
`-AllowRestrictedLoopback` to exercise frame writes under backpressure and the
missing-acknowledgement read with local Windows pipes. This option applies only
when a separate connection attempt returns Winsock access denied (10013).
`result.json` records which transport ran and whether TCP was qualified. Keep
the default command for release TCP qualification.

The separate media fixture is `OpenStudio.exe --project-media-regression-headless
--report <absolute-report-path>`. Local reports and the final build/cleanup
summary live under ignored `output/item20-*`, `output/ai-history-*` and
`output/playwright/ai-history-*`. See [workflow and recovery details](ai-history.md).

## Stock suite, instruments and starter content (November 12, 2026)

Item 19 extends the existing stock devices in the unreleased working tree after
`e989f7af0371e445be88fe5af112bf433fc7d640`. The audit found working synthesized
instruments, complete-state preset/Compare/history paths, Reverb factory voices
and Saturator. The new work fills the starting-content/discovery gap; it is not a
DSP replacement or a shipped-release claim. Manual acceptance remains deferred.

- **Pass:** 3,405 frontend tests across 284 files, including 28 new content and
  project-transaction cases. Coverage includes all fifteen session/sound entries,
  paired bounded MIDI, unique ownership, complete preset availability, project
  save/reopen, unsaved-work cancellation/discard, recovery-before-teardown,
  awaited document Undo/Redo, failed native creation and rollback, retained error
  on rollback failure, stale reads, concurrent requests and transport guards.
  Existing track-only template behavior remains covered after sharing its
  document transaction with starter creation.
- **Pass:** the headless `stock-content` group has **111 native checks** covering
  all twelve generated voices, complete-state round trips, editor-library
  discovery, copy/save/delete protection, actual track-FX preset recall,
  same-name user priority versus explicit factory-only retrieval, and finite,
  non-silent output at 48 kHz. No app window or audio device is opened. The
  existing `reverb-factory` group also passes after the shared factory-library
  extension, including its historical compatibility/default-state checks.
- **Pass:** **41 Chromium checks**, with a mocked native boundary, cover actual
  File/Help/palette entry points, category/search/empty state, keyboard selection
  and focus visibility, dialog Space ownership, session and single-sound project
  commands, unsaved-work Cancel, Undo/Redo, saved tutorial notes and no automatic
  play/record/arm/monitor. Geometry at 1440×900, 800×600 and 640×480, plus 125% text
  at 800×600, checks horizontal overflow, viewport bounds, persistent action
  visibility/hit height and scrolling the details clear of the footer. These are
  browser integration checks, not a native WebView or audio-device test.
- **Pass:** frontend dependency notices, TypeScript and production build; CMake
  Debug build and copied frontend parity; website TypeScript; input-doc contracts
  across eight documents and all nine validator fixtures. The content dedication
  is bundled in `webui/content/starter-content-license.txt`. Existing bundle-size,
  ineffective-import and Tailwind sourcemap warnings remain visible; this does
  not qualify performance work. No release was prepared or published.
- **Scope:** twelve factory sounds on the existing Synth/Piano/Clean Guitar/Drums,
  three original MIDI sessions and twelve four-bar sound sketches. Creation uses
  complete native factory snapshots, recovery and a document boundary; ordinary
  same-name user presets retain priority outside starter creation. Saved projects
  embed state/MIDI and Project Notes retain learning steps. Original MIDI and
  authored parameter choices are CC0-1.0; software licenses are unchanged.
- **Not asserted:** exact-artifact listening quality, loudness matching, musical
  preference, live MIDI/audio devices, native main/plugin WebView integration,
  standalone plugin packages, other platforms or release qualification. No mel,
  formant or perceptual diagnostic is used as completion evidence. Isolated
  audition, inserting into the current session, user content indexing/favourites,
  larger genre packs and sample-based instruments remain follow-ups. Broad
  performance/review items 1–8 still wait until the agreed feature phase 9–30.

Reproduce the focused native groups after building Debug:

```powershell
powershell -NoProfile -File tools/run-free-plugin-headless-regression.ps1 -CaseName stock-content -ReportPath output/stock-content-native.json
powershell -NoProfile -File tools/run-free-plugin-headless-regression.ps1 -CaseName reverb-factory -ReportPath output/item19-reverb-factory-native.json
```

Local evidence is retained under ignored `output/stock-content-*.json`,
`output/item19-*.json` and `output/playwright/stock-content-*`. See the
[content inventory and licensing scope](starter-content.md).

## Accessibility, layout and onboarding (November 12, 2026)

Item 18's initial main-window workflow is implemented in the unreleased working
tree after `e989f7af0371e445be88fe5af112bf433fc7d640`. Manual acceptance remains
deferred by the user. This is focused feature qualification; broader review and
performance items 1–8 still follow feature work 9–30.

- **Pass:** 3,377 frontend tests across 283 files, including 25 new accessibility /
  onboarding cases. They cover finite/clamped and durable display preferences,
  corrupt/unavailable storage, project/Undo isolation, per-goal checklist recall,
  explicit completion and reset, actual registry links and editing locks, native
  field names/required/error/help associations, preserved loading/toggle semantics,
  arrangement identities/filtering and dialog-control Space ownership. Focused
  platform/context/keyboard regressions pass after the dialog Space correction.
- **Pass:** 55 distinct Chromium checks with mocked native boundaries cover the
  View-menu navigator, search through notes and clip names, keyboard reveal through
  collapsed folders with Undo, real Piano Roll entry, region/context focus handoff,
  selection status text, short-workspace scroll-to-focus, pointer Escape and
  keyboard separator sizing, non-mutated MIDI events, task launch and track Undo,
  explicit progress/resume/lock checks and the retained feature tour. Shared forms
  expose names/descriptions/invalid/required states, retain native typed select
  values and blur, and preserve loading/toggle semantics. Tab/Shift+Tab remain in
  dialogs; Space activates a focused task button without starting playback.
- **Pass:** Browser preference and checklist recall after reload; explicit/system
  reduced motion and explicit full-motion override; comfortable shell targets;
  viewport containment and no outer horizontal overflow at 390/800/1440 px widths
  and 100/150% text scale. A 400 px-high workspace scrolls the focused Mixer into
  view. The task reminder occupies its own row and does not cover the transport.
  The compact Preferences tab strip was corrected and its text bounds checked
  inside the tab hit area. Final desktop/compact screenshots were inspected.
- **Pass:** Frontend notices, TypeScript and production assets; CMake Debug build
  and copied frontend parity; website TypeScript; input-documentation validation
  across eight documents and all nine validator fixtures. Exact file counts,
  hashes, warning and task-owned process cleanup records are in
  `output/accessibility-validation-summary.json`. Existing frontend bundle-size,
  ineffective-import and Tailwind sourcemap warnings remain visible; this is not
  optimization acceptance. No release was prepared/published.
- **Scope:** Main-window navigation to visible regions and active arrangement
  audio/MIDI clips, with 100-entry result increments. The focus commands are
  unbound by default and preserve vendor F6 mappings. Data-changing task commands
  use existing Undo-aware paths; learning progress and presentation preferences
  are local settings. A checked task is user-reported learning progress, never
  automatic hardware/project/export verification. The feature tour keeps current
  profile-aware shortcut labels. Font scaling affects relative-size text;
  comfortable targets apply to the shell and new guide/navigation controls. Motion
  policy covers shared dialog/panel transitions and the recording indicator.
- **Not asserted:** Full application/canvas/native/plugin screen-reader editing,
  WCAG conformance, contrast of every custom theme, every fixed-pixel control,
  physical assistive technology, native WebView focus/lifecycle, other platforms
  or subjective sound quality. No native DAW window or audio device was opened
  for this item. Browser-only native startup-report timeouts are diagnostic, not
  a readiness pass. Broader per-control and platform/AT qualification remain open.

Evidence: `output/accessibility-browser.json`,
`output/accessibility-all-tests.log`, `output/accessibility-focused-tests.log`,
`output/accessibility-frontend-build.log`, `output/accessibility-debug-build.log`,
`output/accessibility-website-types.log`, `output/accessibility-input-docs.log`,
`output/accessibility-input-doc-fixtures.log` and
`output/playwright/accessibility-*.png`. The eventual manual entry point is
`python build.py dev --run`; the CMake Debug app and copied assets are current and
need no pre-running server. Manual acceptance stays deferred.

## Project, media, track, group and FX management (November 12, 2026)

Item 17's initial workflow is implemented in the unreleased working tree after
`e989f7af0371e445be88fe5af112bf433fc7d640`. Manual acceptance remains deferred at
the user's request. Feature work 9–30 still precedes broad review/performance 1–8.

- **Pass:** 3,352 frontend tests across 282 files, including 39 new project
  management cases. Coverage includes retained-source inventory, Windows/POSIX
  identities, parallel source swaps, retained pitch-source offsets, source-window
  and decoder checks, sample-rate
  metadata, awaited relink publication, one Undo/Redo, rejected publication/replay,
  failed rollback blocking Save, sampler unload through its native clear API,
  stale-document rejection, unaffected editor retention, folder geometry,
  atomic group membership transfer and strict collection snapshots. Portable
  comp/warp tests rebase current fingerprints while preserving already stale
  status, including alternate spellings of a Windows path. The existing launcher
  relink regression now awaits completion and uses stopped transport.
- **Pass:** 39 Chromium checks against mocked native boundaries exercise the
  mounted File-menu manager, search through notes/clip names, bulk rename and
  group Undo, shared references, explicit ambiguous-candidate selection, relink
  Undo/sample rates, collection without changing the active path, native/built-in
  window IDs, existing FX-chain navigation, locks/transport guards, keyboard tab
  navigation and cleanup confirmation/stale-project guards. Geometry and
  accessible button names pass at 390, 768 and 1440 px widths; focus visibility
  and final desktop/compact screenshots were checked. No user files were deleted.
- **Pass:** 31 headless native temporary-file checks cover retained-source copy,
  duplicate Unicode basenames, moved relative projects, original identity through
  re-collection/archive, opaque state retention and excluded-asset reporting,
  archive/extraction round trips and refusal to replace existing destinations,
  traversal/unsafe ZIP rejection, bounded JSON parsing, recursive candidate
  ambiguity, source preservation and cleanup protection for known audio/peaks,
  IRs and non-media file types. These are file/path/state invariants, not audio
  decoder, playback, export or plugin recall qualification.
- **Pass:** Dependency notices, TypeScript and frontend production build; CMake
  Debug build with zero compiler warnings; all 155 packaged frontend files match
  `frontend/dist` with no extra files. Relevant website guides pass TypeScript.
  Existing bundle-size, ineffective-import and Tailwind sourcemap warnings remain
  visible and are not performance acceptance. No release was prepared/published.
- **Scope:** Collection copies up to 10,000 exact path identities into a new
  unique audio folder and writes a dependency report. Same-name sources receive
  different filenames; exact repeated references share a copy, while differently
  spelled aliases can require extra copies for edit identity. Recursive candidate
  search stops at 100,000 files / 128 candidates per filename. It never chooses
  a candidate automatically. Cleanup requires saved/stopped state and no live
  Undo/Redo callbacks, starts with no selection and rechecks before an explicitly
  confirmed permanent deletion. Other projects/backups/opaque plugin state may
  still need files; the scanner cannot certify that offered files are expendable.
- **Not asserted:** Subjective audio quality, physical devices, native WebView /
  vendor-window focus and teardown, Release/installed or other-platform behavior.
  Browser startup-report timeouts are expected without JUCE and do not qualify
  native boot readiness. Third-party binaries, opaque plugin resources and NAM/IR
  asset collection remain outside the portable audio copy. Project tabs still
  hold labels only; independent documents/native graphs/history and richer asset
  indexing are named functional follow-ups. Existing master FX reordering remains
  implemented and is reused, rather than reimplemented here.

Evidence: `output/management-validation-summary.json`,
`output/management-all-tests.log`, `output/management-browser.json`,
`output/management-native.json`, `output/management-frontend-build.log`,
`output/management-debug-build.log`, `output/management-website-types.log` and
`output/playwright/management-{desktop,compact}.png`. The native fixture runs with
`OpenStudio.exe --project-media-regression-headless --report <absolute-json-path>`
and creates/cleans only its own temporary fixtures. It opens no DAW window.
The eventual manual command remains `python build.py dev --run`; the CMake Debug
build and copied frontend are current and require no pre-running server.

## Custom actions and parameterized commands (November 12, 2026)

Continuation of item 16 after app commit
`e989f7af0371e445be88fe5af112bf433fc7d640`, in the unreleased working tree.
The earlier command qualification below remains its dated baseline. Manual
acceptance is deferred at the user's request; items 1–8 remain deferred.

- **Pass:** All 3,313 frontend tests across 281 files. Seventeen new sequence /
  parameter tests cover asynchronous batch ownership, one-entry replay, initial
  failure rollback, compensation after partial Undo, incomplete-rollback history,
  retired project ownership, preference round trips, stable action IDs/bindings,
  actual arrangement edits, unsupported/recursive/oversized sequences, stopped
  execution, precise recent paths and stable template/toolbar identity. Template
  tests also preserve identity across the unsaved-changes dialog. Five added
  audio-to-MIDI failure cases cover scheduling rejection, rejected native Undo /
  Redo, failed cleanup blocking Save and stale detection results.
- **Pass:** 22 new Chromium checks cover the mounted **Options > Custom Actions**
  editor, step ordering, draft isolation, preference save/edit/delete, one Undo,
  key/palette/custom-toolbar invocation, effective binding display and lock
  enablement. Focus and containment pass at 360×740, 800×600 and 1440×900; desktop
  and compact screenshots were inspected. The earlier 23 command-surface browser
  checks also pass against this code, for 45 checks in total. A recent-project
  menu uses its exact guarded path and displays the basename for both slash
  styles. These are browser UI checks with mocked native boundaries.
- **Pass:** Frontend dependency notices, TypeScript and production asset build;
  CMake Debug build and packaged-asset parity; website documentation TypeScript
  checks. The final asset count, hashes, compiler warnings and task-owned process
  cleanup are recorded in `output/commands-extension-validation-summary.json`.
  Existing frontend bundler warnings remain visible and are not optimization
  acceptance. No release was prepared or published.
- **Scope:** 13 arrangement commands, 1–32 steps and up to 128 saved sequences,
  in the main window with stopped transport. Each step rechecks availability;
  earlier invalid legacy steps remain visible for repair. Scripts, arbitrary
  dialogs, transport/project replacement, nested sequences and detached execution
  are excluded. Failed compound replay compensates completed children; failed
  initial rollback retains an **Incomplete** history entry and reports the error.
  Preferences are separate from project Undo. Normal arrangement synchronization
  is reused; this does not qualify arbitrary asynchronous third-party actions.
- **Not asserted:** Native WebView focus/lifecycle, hardware/platform acceptance,
  detection accuracy or subjective sound quality. No native application window
  or audio device was opened. Browser-only native startup-report timeouts remain
  diagnostic and do not qualify native startup readiness.

Local evidence: `output/commands-extension-validation-summary.json`,
`output/commands-extension-all-tests.log`,
`output/commands-extension-frontend-build.log`,
`output/commands-extension-debug-build.log`,
`output/commands-extension-website-types.log`,
`output/playwright/commands-extension-ui.cjs`,
`output/playwright/commands-extension-checks.log` and
`output/playwright/commands-extension-core-checks.log`.
The eventual manual entry point remains `python build.py dev --run`; the Debug
app and copied frontend are current and require no pre-running server.

## Commands, menus and undo (November 12, 2026)

Development changes after `e989f7af0371e445be88fe5af112bf433fc7d640` implement
the initial workflow in roadmap item 16. Item 17 is next; broad review and
performance/optimisation items 1–8 remain deferred. Manual acceptance is deferred
at the user's request. This is not release qualification.

- **Pass:** All 3,291 frontend tests across 280 files cover command/scoped-shortcut behavior,
  project safety, parameter transactions and the earlier feature work. The final
  run is recorded in `output/commands-validation-summary.json` and
  `output/commands-all-tests.log`. New command tests cover pending-operation
  serialization, retained failed history positions, multiple subscribers,
  metadata-only reload, document boundaries, asynchronous compound replay,
  editor-instance ownership, locks/modes, search order and a real rejected FX
  bypass replay. Existing async native-control tests now await completion before
  checking subsequent history operations.
- **Pass:** Template regressions exercise the actual project capture/restoration
  code through mocked native calls: a retained backup precedes replacement;
  one history entry restores audio/MIDI, harmony/pattern/launcher documents,
  project path/tempo, native FX state/bypass/precision and remapped sends.
  Redo retains its IDs. Backup failure leaves the document untouched. Rejected
  apply and partially configured native tracks are rolled back. A separate Rack
  regression now verifies the built-in factory, rather than accepting an external
  plugin-loader call that happened to return a mocked success.
- **Pass:** 23 Chromium checks cover menu availability, disabled palette actions,
  description/keyword search, recent/category keyboard order, shared
  menu/keyboard/palette history, originating pitch history, archived descriptions,
  correct multi-step Redo counts, pending-operation feedback and search focus /
  containment at 320×720, 640×480 and 1440×900. Desktop and compact screenshots were inspected.
  These are browser UI checks with mocked native boundaries.
- **Pass:** `npm run build` includes the dependency-notice and TypeScript checks;
  CMake Debug updates the executable and packaged frontend. Website documentation
  passes its TypeScript checks. Existing frontend bundle-size, ineffective dynamic
  import and Tailwind sourcemap warnings remain visible; this item does not claim
  to resolve them. Debug compiler warnings are checked separately in the summary.
- **Contract:** Persisted history is metadata only and never enables fake Undo.
  Template replacement retires earlier callbacks at a document boundary. Undo
  restores the previous document, and retires subsequent resource-edit Redo
  callbacks; the complete template Redo remains. Legacy templates cannot recover
  native state that they did not save. Parameterized menu entries retain their
  explicit values. These limits are also stated in the manual and website guide.
- **Not asserted:** Native WebView2 focus/lifecycle, physical devices, third-party
  plugin recall/sound, hardware/platform acceptance and subjective audio quality.
  Browser-only native startup-report timeouts are recorded in its console log;
  they provide no evidence for native startup readiness. No app window or audio
  device was opened for this qualification. No release was prepared or published.

Local evidence: `output/commands-validation-summary.json`,
`output/commands-all-tests.log`, `output/commands-frontend-build.log`,
`output/commands-debug-build.log`, `output/commands-website-types.log`,
`output/playwright/commands-ui.cjs`, `output/playwright/commands-checks.log` and
`output/playwright/commands-desktop.png`. The eventual manual entry point is
`python build.py dev --run`; no pre-running server is required. Task-owned
browser/server cleanup and packaged asset parity are recorded in the summary.

## FX Rack containers, layers and macros (November 12, 2026)

Development changes after `e989f7af0371e445be88fe5af112bf433fc7d640` implement
the initial stock-device workflow in roadmap item 15. Item 16 is next. Broad
review and performance/optimisation items 1–8 remain deferred.

- **Pass:** 244 frontend tests across 14 files. Seventeen Rack tests cover Unicode
  state, nested routing/ranges, duplicate IDs/cycles/depth/device limits, mapping
  ownership/inversion/curves, configuration-only targets, subtree removal,
  serialized apply/Undo/Redo, live macro writes without graph rebuild, stable
  instances, rejected/deleted targets, stale projects, locks, stopped structural
  edits, stopped routing-history replay and automation metadata. Project save/load retains the Rack's normal
  FX path/state without changing project version `1.2.0`. Related FX automation,
  stage history, launcher, transport/recording, composition, comp, warp, drum
  and preview tests pass in the same run.
- **Pass:** 44 Windows Debug headless native checks use the actual generated
  frontend Rack document and catalog fixture. They verify serial gain products,
  parallel sums, sample-offset instrument starts, note/velocity/channel ranges,
  releases, unchanged downstream MIDI, compiled macro targets, live parameter
  preservation on reprepare, state/invalid-state behavior and aligned latent
  branch impulses. Real host checks cover factory discovery, eight stable host
  parameters, frontend/native ranges/defaults, instance-following writes after
  reorder, removal/replacement rejection, A/B macro recall, normal plugin state,
  master state, rejected master instruments, stopped structural apply/live macros
  and offline rendered Rack audio. No application window or physical interface
  is opened.
- **Pass:** 23 Chromium behavior/geometry checks cover nested container creation,
  layer range/device edits, draft isolation, reversed target assignment, Apply,
  live Set without graph rebuild, Undo/Redo, automation identity, portable preset
  export/import, draft refresh, invalid-range rejection, reorder/removal and
  live-versus-stopped enablement. The mounted FX-chain editor was checked at
  1440×960, 900×620 and 560×740 with keyboard focus, usable hit targets, input containment and
  reachable scroll content. Screenshots were inspected. Browser native calls
  are mocked; native audio/state checks above are independent.
- **Pass:** frontend dependency notices/TypeScript/production build, CMake Debug
  with zero compiler warnings, matching packaged frontend assets, website guide
  typecheck and whitespace checks. Existing Vite mixed-import/chunk-size and
  Tailwind sourcemap warnings remain; no diagnostics were waived.
- **Not asserted:** subjective sound/transition quality, physical interfaces,
  native WebView interaction, installed Release and macOS/Linux qualification.
  Manual testing/listening remains deferred at the user's request. These are
  correctness checks, not measured callback performance or preferred-tone proof.

Scope: ten stock devices with explicit control subsets. Racks are tree-shaped,
with 32 nodes, 16 devices, five levels, eight children per container, eight macros,
64 mappings and up to 65,536 samples of reported latency. Effect Racks support
track/input/master chains; instrument children require a MIDI/Instrument track's
Track FX chain. Structural Apply requires stopped transport and resets voices/
tails; macro values remain live. Reverb uses its embedded core. Third-party,
ARA/JSFX nesting, monitor Rack editing, frequency crossovers, arbitrary child
editors and full child preset/state import remain follow-ups. Macro delivery is
block-based. Range routing bounds short MIDI events to 4096 per block and note
membership to 16 starts per channel/key; overflow resets affected voices. Child
MIDI is not merged into the outgoing host MIDI stream.

Reproduce the full native contract after generating its frontend fixture:

```powershell
# From frontend/: npx vitest run src/__tests__/fxRack.test.ts
# From the repository root, after the Debug build:
$fixture = (Resolve-Path output/fx-rack-frontend-fixture.json).Path
& .\build\OpenStudio_artefacts\Debug\OpenStudio.exe --fx-rack-regression-headless --fixture $fixture --report "$env:TEMP/OpenStudio_FXRackRegression.json"
```

Local ignored evidence: `output/fx-rack-frontend-fixture.json`,
`output/rack-final-rack.json`, `output/rack-browser.json`,
`output/playwright/rack-*.cjs`, `output/playwright/rack-*.png` and
`output-rack-*.log`.

## Audio clip launcher (November 12, 2026)

Development changes after `e989f7af0371e445be88fe5af112bf433fc7d640` implement
the initial audio workflow in roadmap item 14. Subsequent work is tracked in the roadmap. Broad review and
performance/optimisation items 1–8 remain deferred until the feature phase ends.

- **Pass:** 196 frontend tests across 11 files, including 17 launcher document,
  history, native-feedback and capture tests, four synchronization tests and
  project save/load, transport/recording, comp, warp, composition, drum and
  preview regressions. Coverage includes legacy slot migration, stable routes
  on track reorder, bounds/invalid data, edit locks, relinking, stale async
  results, source/scene/mode Undo, quantize changes without source rebuild,
  native revisions, retry/status failure, repeated-insert coalescing, ordinary arrangement replacement,
  silent intervals, source offsets/fades and single-command capture insertion.
  Project version stays `1.2.0`; saved launcher documents omit runtime playback
  and uncommitted capture. Older projects reset safely.
- **Pass:** 31 Windows Debug native headless checks use generated WAV sources
  and a software device, with no application window or physical interface.
  Checks cover actual callback output through track gain/mute, absence of
  arrangement doubling, offline-render exclusion, return to arrangement,
  stable destination validation, missing-source errors, sample-offset scene
  alignment/resampling, a 3/4 bar across a tempo marker, queued cancellation,
  one-shot/toggle modes, total-beat follow timing, seek/transport stop, mid-loop
  capture offsets, finish without another callback, owned silent intervals,
  explicit 4096-row overflow, consume-once capture and cancelled preparation.
  The final binary also passes 38 media-preview, 20 drum-pattern and 10
  composition native regressions after the callback source integration.
- **Pass:** 30 Chromium behavior/geometry checks cover the mounted View menu
  workflow, destination eligibility, source loading/copy, mode/follow edits,
  quantize hookup, native queued/playing/stop feedback, keyboard activation and
  roving focus, scene naming/launch, reorder identity, capture/Undo/Redo,
  inspectable missing-source errors, locks and a 12-lane/32-scene scrolling grid.
  Layout/focus/reachable controls were checked at 1440×960, 900×620 and 560×740
  in the docked host. Closing the panel preserves active playback beyond the
  arrangement end. Browser native calls are mocked; audio output is checked
  independently by the native tests above. Screenshots were inspected.
- **Pass:** frontend notices/TypeScript/production build, CMake Debug build with
  zero C++ warnings, matching packaged frontend assets, website guide typecheck
  and whitespace checks. Existing Vite mixed-import/chunk-size and Tailwind
  sourcemap warnings remain; no TypeScript diagnostics were waived.
- **Not asserted:** subjective audio/transition quality, physical-interface
  playback/recording, native WebView interactions, installed Release or
  macOS/Linux behavior. Manual audition remains deferred at the user's request.
  These checks are correctness evidence, not a callback performance benchmark.

Scope: mono/stereo native-decoder audio at source speed (8–384 kHz), 10 ms–4 hour
source windows, 32 lanes/scenes and 256 populated slots. MIDI/instrument/ARA/frozen
or mixed-MIDI destinations, live stretching, gate/legato and follow probabilities
remain follow-ups. Native playback starts no automatic capture. Capture is
session-only until inserted, and replaces ordinary arrangement audio only in
performed ranges; locked, warped, comped, take-stacked and linked-fade ranges
are rejected. Offline export renders arrangement clips. Explicit seek, loop
wrap, transport/device stop and source/destination edits stop active launches.

Reproduce the focused native contract after the Debug build:

```powershell
& .\build\OpenStudio_artefacts\Debug\OpenStudio.exe --clip-launcher-regression-headless --report "$env:TEMP/OpenStudio_LauncherRegression.json"
```

Local ignored evidence: `output/launcher-final-launcher.json`,
`output/launcher-browser.json`, `output/playwright/launcher-*.cjs`,
`output/playwright/launcher-*.png` and `output-launcher-*.log`.

## Composition and expressive MIDI (November 12, 2026)

Development changes after `e989f7af0371e445be88fe5af112bf433fc7d640` implement
the initial workflow in roadmap item 13. Subsequent work is tracked in the roadmap. Broader performance
review/optimisation items 1–8 remain deferred until the feature phase is complete.

- **Pass:** 122 frontend tests across seven files, including 19 focused
  composition tests and 63 project save/load safety tests, plus relevant MIDI
  identity/expression/timeline and drum-pattern/audition regressions. Coverage
  includes chord qualities/inversions, diatonic degree revoicing, bounds and
  overlap rejection, tempo-map timing, paired MIDI, guarded harmony updates,
  map validation/assign/delete/undo, keyswitch lead/releases, CC/program order,
  per-note channel isolation, colliding legacy identities, RPN/NRPN/range
  readback, bounded interpolation, resets/member reuse and the 1 ms source tail.
  The prior static expression action now produces standard MIDI events.
  Full project save/load retains chord definitions/snapshots, map assignments
  and baked events; old projects load defaults without changing version `1.2.0`.
  Layout templates omit project-scoped map bindings and leave the source intact.
- **Pass:** 10 Windows Debug headless native checks consume the actual serialized
  frontend integration fixture. They verify bridge-schedule wire bytes/timestamps
  and stable order, callback delivery within one 48 kHz sample, note releases,
  member pitch/pressure/slide and keyswitch delivery, and standard MIDI file
  write/read parity within 0.1 ms for every event. The fixture includes generated
  chord notes, led keyswitches, CC/program switches, RPN range setup and baked
  curves/reset messages. The check opens no device or application window.
- **Pass:** 32 Chromium checks cover progression/key/inversion editing, keyboard
  undo, ordinary MIDI insertion, chord-lane placement/tempo/zoom/scroll and
  visibility, region navigation, stock/custom map editing/assignment,
  keyswitch/CC/program baking, retained musical-note selection, curve/range
  readback and undo, channel-ownership rejection and Edit-menu entry. Chord,
  articulation and expression layouts were checked at 1440×960, 900×620 and
  560×740; focus/hit targets and screenshots were inspected. Browser MIDI calls
  are mocked; native scheduling/file behavior is checked independently above.
- **Pass:** frontend notices/TypeScript/production build, CMake Debug build with
  zero C++ warnings, matching packaged frontend assets, website guide TypeScript
  and whitespace checks. Vite reports its existing mixed-import/chunk and
  Tailwind sourcemap warnings; there are no TypeScript diagnostics.
- **Not asserted:** subjective listening, library-specific articulation response,
  external hardware compliance, native WebView interaction, installed Release
  or macOS/Linux behavior. No subjective audio metrics were used as completion
  evidence. Manual audition remains deferred at the user's request.

Expression baking uses standard MIDI 1 channel messages on an explicitly chosen
channel. It does not configure MPE zones or allocate members automatically.
Initial switch/curve edits require untrimmed single-pass sources; channel conflicts
and timing/arp MIDI effects are rejected. Keyswitches have a minimum 10 ms gate
matching the existing MIDI projector. Curves support at most 64 draft points per
dimension and 120-second notes, with 50 Hz samples plus anchors and a 20,000-event
bound. Baked controllers do not move automatically with later note edits.
Chord following/reharmonisation, symbolic articulation lanes, fractional recorded
bend ranges, cross-project map exchange and plugin/device qualification remain
follow-ups.

**Existing functional backlog (item 16):** template loading starts asynchronous
new-project work while pushing its outer history command synchronously, then
creates nested setting commands. Its intended one-step document undo is not
qualified. Composition maps remain project-scoped and layout-template bindings
are omitted/cleared; the new project workflow is covered above. The template
transaction, full document snapshots and ordered native replay need their own
functional fix before being described as reliable.

Reproduce the native contract check after generating its fixture:

```powershell
# From frontend/: npx vitest run src/__tests__/composition.test.ts
# Then from the repository root:
$fixture = (Resolve-Path output/composition-midi-fixture.json).Path
& .\build\OpenStudio_artefacts\Debug\OpenStudio.exe --composition-midi-regression-headless --fixture $fixture --report "$env:TEMP/OpenStudio_CompositionRegression.json"
```

Ignored local evidence: `output/composition-midi-fixture.json`,
`output/composition-native-final.json`, `output/composition-browser.json`,
`output/playwright/composition-*.png` and `output-composition-*.log`.

## Drum editor and step sequencer (November 12, 2026)

Development changes after `e989f7af0371e445be88fe5af112bf433fc7d640` implement
the initial pattern workflow in roadmap item 12. Item 13 is next; broad
performance/review items 1–8 remain deferred until the feature phase is complete.

- **Pass:** 140 frontend tests across nine files, including 18 focused pattern
  tests, seven audition-controller tests, 61 project save/load safety tests and
  related MIDI identity/expression/timeline, warp, comp and media-preview checks.
  Pattern coverage includes legacy descending pitches/zero velocity, invalid
  grids/matrices/maps, swing/gate/triplets, tempo changes, baked seeded chance,
  lane mute, repeat note pairs, every new pattern/library command's undo,
  insertion/update and later-edit protection, selected MIDI export, and actual
  project save/load with old-project defaults and unchanged version `1.2.0`.
  Async drum-track creation covers full stock-FX loading, ordered undo/redo,
  overlapping requests, native failure and project replacement.
- **Pass:** 20 Windows Debug headless native checks: actual stock drum rendering,
  stereo float 48 kHz/frame geometry, finite bounded peaks, nonempty scheduled
  hits, silence before the first event, final fade, capped-tail disclosure,
  PlaybackEngine file/sample parity, cancellation, input bounds and safe cleanup.
  An offline AudioEngine exercises the bridge's actual stock-instrument snapshot
  entry point, immutable source configuration, identity after FX reorder, and
  missing/stale/deleted routes. No audio device or application window is opened.
- **Pass:** 25 Chromium checks at 1440×960, 900×620 and 560×740: full drum-track
  creation, named steps, arrow/Enter editing, keyboard undo/redo, library snapshots,
  repeat duration/instance identity, matching preview/insertion event lists,
  insertion undo, guarded clip update, 64-column scrolling, internal overflow,
  visible keyboard focus/hit targets, cancelled-result retirement, close cleanup
  and Edit-menu reopening. Browser native/audio calls are mocked; native output
  and route behavior are checked separately above. Screenshots were inspected.
- **Pass:** frontend dependency notices, TypeScript/production build, CMake Debug
  build with zero C++ warnings, copied packaged frontend assets, website guide
  TypeScript and whitespace checks. Vite reports its existing Tailwind sourcemap
  generation warning; there are no TypeScript diagnostics. Task-owned browser
  and Vite processes are stopped after the checks.
- **Not asserted:** listening quality, physical MIDI/audio interfaces, native
  WebView end-to-end interaction, installed Release and macOS/Linux behavior.
  Manual audition remains deferred at the user's request. Non-stock instrument
  audition, arbitrary MIDI-to-grid conversion, live probability rerolls,
  cross-project pattern exchange and automatic regeneration after tempo changes
  are outside this initial workflow.

The audition worker uses an isolated unprepared stock-Drums configuration clone,
never the live track processor or project MIDI queues. It limits phrases to
60 seconds/32,768 events, maps piece outputs into stereo, attenuates peaks above
0.25, renders at most four seconds of tail and fades the last 50 ms. The existing
media-preview player performs output playback and master/device handling.
Cancellation/close/stale-result cleanup stops that player before retiring owned
`drum-preview-*.wav` files; deletion retries run off the message/audio threads.
The original kit, its routing, timeline clips, recording and offline export are
not modified by audition. Normal inserted MIDI still passes through its track's
MIDI/audio processing; the isolated audition bypasses those effects.

Reproduce the native contract check from the repository root:

```powershell
& .\build\OpenStudio_artefacts\Debug\OpenStudio.exe --drum-pattern-regression-headless --report "$env:TEMP/OpenStudio_DrumPatternRegression.json"
```

Local ignored evidence: `output/drum-pattern-native-final.json`,
`output/drum-pattern-browser.json`, `output/playwright/drum-pattern-*.png` and
`output-drum-*.log`. These are development results, not release qualification.

## Audio warp and timing grooves (November 11, 2026)

Development changes after `e989f7af0371e445be88fe5af112bf433fc7d640` implement
the initial marker-based audio-warp workflow in roadmap item 11. The broad
performance/review phase remains deferred until the feature phase is complete.

- **Pass:** 129 focused frontend tests across warp maps, existing take comping,
  uniform stretching, project save/load and validation. Warp-specific coverage
  includes piecewise timing, tempo-map integration/inversion, strength, ordered
  dense-marker quantise, groove capture/apply, mapped gain/fades, one project Undo
  per applied map, original restoration, invalid output geometry, cancellation
  after close/edit/project/record changes, stale-file retirement, relinking and
  old/new project round trips without a schema bump. New projects clear the
  project groove library and close/cancel the warp context.
- **Pass:** 15 Windows Debug headless native checks using actual stereo WAV
  fixtures. They cover source-window analysis including anti-phase stereo,
  fractional trims at file end, exact identity-window sample copying,
  nonuniform output frame count/channels/finite samples/nonempty output, ordinary
  PlaybackEngine file parity, crossed/extreme markers, out-of-file windows,
  cancellation and generated-file cleanup that refuses the original fixture.
  This tests file/sample/state contracts; it does not calibrate musical onsets.
- **Pass:** 18 Chromium checks at 1280×900 and 900×620 for source-window analysis,
  draft keyboard undo/redo without prior project history, bounded audition,
  strength, groove capture/undo/redo, apply/retained source/restore, marker drag,
  crossed-map rejection, retained groove grid/control state, layout,
  cancel/late-file cleanup and close cleanup.
  Browser rendering/audio is mocked; native sample output is checked separately.
- **Diagnostic only:** energy-onset usefulness and spectral/transient behaviour.
  The native fixture proves the detector uses the requested window and stereo
  energy rather than cancelling opposite-polarity channels; it is not a general
  onset-accuracy benchmark.
- **Not asserted:** listening quality, transient naturalness, precise audible
  event placement, physical interfaces, installed Release/WebView or macOS/Linux.
  Manual audition is deferred at the user's request. Automatic tempo following,
  multitrack phase coherence, realtime draft audio and velocity/MIDI groove
  templates are outside this initial workflow.

The offline renderer follows the existing Signalsmith library's documented
[input/output latency contract](https://github.com/Signalsmith-Audio/signalsmith-stretch#latency),
feeds the monotonic source map continuously and trims preroll to the requested
output frame geometry. Identity maps use a direct sample-copy path. Rendering
and bounded analysis run on a separate latest-request queue, with cancellation
and shutdown ownership; no file decoding or warping runs on the audio callback.

Reproduce the native check with the Debug build:

```powershell
& .\build\OpenStudio_artefacts\Debug\OpenStudio.exe --audio-warp-regression-headless --report C:\path\to\audio-warp-report.json
```

This command opens neither a visible app window nor an audio interface. Local
evidence is retained under ignored `output/audio-warp-native.json`,
`output-audio-warp-tests.log`, `output-audio-warp-*-build.log` and
`output/playwright/audio-warp-*`. The manual and website guide describe the
development checkout, not a released installer.

## Take lanes and swipe comping (November 11, 2026)

Development changes after `e989f7af0371e445be88fe5af112bf433fc7d640` add a
clip-stack take editor. This remains part of the feature phase; the broad
review/performance phase in [the roadmap](roadmap.md) has not begun.

- **Pass:** 134 focused frontend tests across take comping, existing take
  explode/implode, project save/load/validation, recording handoff and audition
  controller suites. Coverage includes bounded/reversed swipes, short/empty
  alternate slots, source offsets, complementary linear handoffs, retained source
  fades within the shared numerical envelope tolerance, one-step undo/redo,
  flatten/restore, external-edit protection, relinking, independent track copies,
  legacy whole-track lane switching and the last-pass UI/backend recording match.
  Actual project serialization/load preserves comp banks with the unchanged
  project version; old projects without the optional field still load.
- **Pass:** 38 Windows Debug native audition/engine checks, extending the
  earlier Media Explorer suite with bounded source ranges, a silent suffix after
  the requested end, out-of-file range errors and conservative level reset for a
  new owner. The streaming check uses the new owner's −12 dB level. These are
  sample/state invariants, not a hardware or deadline benchmark.
- **Pass:** 15 Chromium checks at 1280×800 and 900×620: named lanes, numeric and
  swipe selection, button/keyboard undo and redo, crossfade changes, exact source
  audition ranges, flatten/restore, usable layout, focus and close cleanup.
  Browser audio/status is mocked; native range output is checked separately.
- **Not asserted:** physical multi-pass recording, subjective comp transition
  quality, source audition through real interfaces, installed Release/WebView,
  macOS/Linux and codec-specific listening. Flatten retains ordinary pieces and
  source banks; it is not a single-file bounce. Expanded inline timeline lanes
  and named comp playlists are not implemented by this change.

Local evidence is retained under ignored `output/take-comp-native.json`,
`output-take-comp-tests.log`, `output-take-comp-*-build.log` and
`output/playwright/take-comp-*`. The native entry point remains
`--media-preview-regression-headless --report <absolute-json-path>` and opens
neither a visible app window nor an audio interface. Manual audition is deferred
at the user's request; its absence does not become listening acceptance.

## Media Explorer audition (November 11, 2026)

Development changes after `e989f7af0371e445be88fe5af112bf433fc7d640` replace the
acknowledgement-only preview bridge. This is focused feature validation, not the
broad performance phase deferred in the [roadmap](roadmap.md).

- **Pass:** 34 Windows Debug native checks with actual mono/stereo WAV fixtures,
  sample-rate conversion, default level/mute, seeking, EOF, loading cancellation,
  latest-file ownership, missing-file recovery and device/heartbeat retirement.
  A 192 kHz, 100-second stereo source verifies the bounded streaming path and a
  late seek. Real `AudioEngine` callbacks use simulated mono/stereo devices to
  verify output, unchanged stopped transport/project clips, parallel transport,
  master mute/level and silent exports from a project with no source audio.
- **Pass:** seven focused frontend controller tests for asynchronous replies,
  stop/switch/dispose, error/retry, seek/volume and independent panel owners.
- **Pass:** Chromium interaction and visual checks at 1280×800 and 900×620 for
  the desktop-required error, loading/stop, keyboard seek/level and focus, EOF,
  replay, close cleanup and usable controls. Separate browser checks pass for
  folder-navigation stop, a single fetch for an empty directory, and stop on
  project replacement. Native status is mocked in these
  browser cases; native audio samples are tested separately above. Small timeline
  panes scroll the panel so the file list and preview controls remain reachable.
- **Not asserted:** physical interface output/recording, subjective transition
  quality, installed Release/WebView behaviour, non-WAV codecs and macOS/Linux.
  These checks are not listening acceptance or a performance benchmark.

Reproduce the focused checks after building:

```powershell
npm --prefix frontend test -- src/services/mediaPreview.test.ts
& .\build\OpenStudio_artefacts\Debug\OpenStudio.exe --media-preview-regression-headless --report C:\path\to\media-preview-report.json
```

The native command is headless and never opens an audio interface. Local evidence
for this run is under ignored `output/media-preview-native.json` and
`output/playwright/media-preview-*`. Preview is mixed only into the live output
after FX; recording exclusion additionally follows from its placement outside
the track capture path. Live hardware recording has not been qualified here.

Code verification also corrected earlier inventory/manual claims: selected
audio-item filtering and master FX reordering are implemented; routing storage
is dynamically sized (128-track ordering regression, no claimed universal
capacity); the current render dialog exposes neither the old metadata placeholder
nor realtime/online export.

## 0.1.06 candidate review (October 23, 2026)

The release candidate remains **not approved for publication**. Its reviewed
changes are described in [0.1.06 notes](releases/0.1.06.md); those notes distinguish
the proposed application candidate from the Store-only review baseline and the
published installer.
The following closes code-review findings, not the remaining hardware and
platform acceptance gates:

- NAM metadata/portable and Pitch presets use a bounded, strict JSON document
  writer with checked temporary writes and atomic replacement. Project-only
  validation and recovery remain separate. POSIX publication uses same-directory
  rename with no copy fallback; the permission-failure fixture must run as an
  unprivileged user. Windows execution does not qualify that POSIX branch.
- Pitch custom presets and A/B capture the processing mode and every exposed
  control. Legacy imports retain root-relative masks; factory tonal templates
  preserve the current mode. Recall uses one guarded native transaction and
  verifies target identity. File failures and stale dialog completions are
  covered separately.
- NAM's output-protection message distinguishes recent reductions from history,
  wraps at compact/4K sizes and retains emergency-fault priority. A reported
  final-output zero is authoritative; older model-stage counters receive
  Input/Level guidance instead. Untouched instrument number fields retain full
  precision and do not create Undo entries.
- Windows CI exports editor schemas from its current Release executable and
  runs the free-suite browser qualification. Explicitly requested missing
  schemas fail instead of skipping. Windows and macOS run the native file/runtime
  contracts on their Release executables; Linux's feature qualification already
  runs those contracts. These workflow definitions still require an actual CI run.

The macOS conversion fixtures require system FFmpeg on `PATH`; CI installs it
when absent and prints its version before building. This is a test prerequisite,
not bundled-runtime qualification. Native reports include an explicit FFmpeg
availability check and conversion failure diagnostics. The Windows free-suite
launcher uses the first npm application on `PATH` and propagates its native exit
code; `tests.test_free_suite_ui_regression` covers multiple installations,
failure propagation and environment restoration. Input fixtures choose the
primary modifier from the browser's platform identity (Command on macOS), while
asserting shortcut ownership separately for top-row and numpad keys.
Linux native CI prefers the hosted image's official Ubuntu HTTPS archive
fallbacks after observed Azure-mirror download stalls. Its dependency step has
a 15-minute backstop and still fails on installation errors; the developer
prerequisite script does not change the machine's mirror configuration.
Conversion deadline qualification keeps a real FFmpeg child, checks that a
timed-out operation preserves the destination and removes its staging file,
and resets each negative fixture independently. The deadline is checked after
process exit and immediately before publication as well as during polling.

Before the SSH Linux qualification below, the local candidate passed 2,989
frontend unit tests, 70 selected Chromium
browser cases, 185 free-plugin regression groups, 264 render/export checks,
and 369 Release / 370 Debug runtime checks. A deliberately missing native
schema failed the browser qualification, as required. The free-plugin run preceded
the final file-writer-only rebuild; its DSP sources were unchanged. Objective
signal/state results are **pass**, timing measurements are **diagnostic_only**,
and subjective audio quality is **not_asserted**. Full frontend units, focused
browser qualification, types and build evidence live under
`output/review/release-0106*`; this ignored evidence is not a published release.
Production and browser-test TypeScript checks pass. Both 0.1.06 native builds
compiled without C++ warnings; all 146 packaged frontend files match the final
production bundle. Vite still reports its large-chunk and ineffective-dynamic-
import advisories. That checkpoint's evidence index is
`output/review/release-0106/qualification-summary.json`.

Fresh silent Audient probes used the exact 0.1.06 Release executable SHA-256
`9f5ae9ca1a2488a3d4a0644c47797eb8b6433918719aed4f0c9dd228133faaf0`,
four recording/monitored tracks alternating Bestest clean with Distortion and
the recovered Bass Clean preset, 4x oversampling, automatic workers, three
seconds warmup and ten seconds measurement. No polling or recovery grace was
enabled. Both cases **fail capacity**:

| Rate / buffer | Mean / p99 / max callback (us) | Callback misses | Worker misses / quarantines |
| --- | --- | --- | --- |
| 48 kHz / 16 | 107.8 / 234.4 / 429.2 | 18 / 30,000 measured | 64 / 29 |
| 44.1 kHz / 16 | 114.0 / 248.0 / 553.8 | 35 / 27,563 measured | 83 / 50 |

Worker counters include warmup and are not additive with callback misses.
All eight recorded WAVs pass exact frame counts and PCM parity within two
16-bit LSBs, with zero write failures. Driver/settings restoration passes;
driver xrun readback is unsupported (`-1`). Physical input, audible continuity
and 30-minute stability are **not_asserted**. See
`output/review/release-0106/cpu-short-summary.json` and the earlier multicore
qualification below; a lower average with skipped work is not acceptance.

The next performance step is an opt-in, preallocated per-job trace of dispatch,
start and completion, read only after device removal and executor drain. It
must distinguish callback/helper jobs and cancelled or unfinished work, preserve
default scheduling and report overflow without dropping DSP. Compare timing-off
and timing-on runs: timestamps perturb the measurement, and processing wall time
still includes preemption. Investigate wake/queue delay versus rack execution
before choosing a scheduler or DSP change. Only a clean short run warrants the
required sustained four-track qualification; do not hide the failures with a
larger implicit buffer or lower oversampling.

The local Windows RC command passed the version, runtime-bundle and prerequisite
self-test gates but stopped at installer construction because Inno Setup is
unavailable. Installed normal/safe startup, upgrade/Repair on the affected
Windows 10 installation, current macOS packaging, exact-artifact audition,
signing and final source/tag CI remain release gates. The sibling website has
a new development article, `blogs/2026-10-23-tuning-openstudio-free-effects.md`;
its build/lint and all 239 website tests passed. It was uncommitted at that checkpoint,
and public update feeds still describe the released version.

The final build-tree Release passes all four automated window lifecycle cases
under the current standard-user Windows account: normal and safe mode, each
with clean and invalid inherited runtime paths. Each normal case passes 99
checks and each safe case 90, with packaged frontend readiness and zero hardware
device starts/callbacks. Exact binary/frontend hashes and owned-process cleanup
are retained in the adjacent `windows-*.qualification.json` reports. These are
build-tree checks: the installed artifact, protected Program Files location,
Windows 10 Repair, visual inspection and physical audio remain unasserted.

### SSH Linux qualification of the working tree

The October 23 run transferred a file-hashed source snapshot to an isolated
directory on the connected Ubuntu 26.04 machine. It did not push an unfinished
branch or change the existing remote checkout. Ubuntu 22.04 baseline builds and
installation tests use a disposable VM overlay; the physical host's installed
OpenStudio is not upgraded. Source manifests, amendments, executable hashes and
logs live under `output/review/release-0106/linux-20261023` and the remote
`/home/sayak/dev_work/openstudio-qa-evidence/0.1.06-20261023` directory.

Fresh Linux dependency installation exposed missing optional WASM lockfile
entries; the repair preserves existing dependency versions and integrity hashes.
The production frontend build, both TypeScript checks, all 2,989 unit tests and
70 Chromium interaction/geometry cases pass on Linux. A document-owned module
bootstrap fixes a garbage-collected test-fixture promise without changing app
behavior. System WebKitGTK 2.52.6 passes 44 real-input control checks against the
production frontend and mock bridge. Separately bundled Playwright WebKit cannot
launch because its `libavif.so.16` dependency is absent; none of that runner's app
assertions executed. System WebKit coverage is independent, not a relabelled
Playwright pass.

Both native Release builds compile with zero warnings: GCC 11 on Ubuntu 22.04
and GCC 15 on Ubuntu 26.04. Portability fixes retain the DSP calculations and
executor storage layout. Narrow suppressions cover reviewed false positives in
pinned YSFX vendor files only. Linux compilation also exposed an actual ARA
host-handle conversion reading eight bytes from a four-byte value. Handles now
use a pointer-width integer, unsupported content is rejected, and event reads
validate their bounds. All seven new ARA contracts pass on both Linux builds and
Windows Debug/Release; commercial ARA plugin integration is not asserted by
these contracts.

The full free-suite run exposed a Windows-specific golden-file assumption:
procedurally generated default convolution IRs use `expf`, whose final float
rounding differs across math libraries. All 1,030 properties in the compared
preset match except that IR; 89 of 115,200 samples differ, by at most
4.66e-10. The portable regression preserves exact historical serialization of
all other properties, validates the complete historical IR recipe within two
float ULPs, and checks malformed/corrupt negative controls. Original Windows
full-state hashes and same-platform byte-exact round trips remain enforced.
This is a test portability correction, not a DSP or preset-format change.

Package staging now writes desktop entries with LF line endings, including
source snapshots taken from Windows. Updater checks also exposed newly created
directories inheriting group-write permission under `umask 0002`, then failing
the installer's existing trust checks. New staging directories use private
creation modes; existing insecure ancestors and symlinks remain rejected and
are not silently chmodded. Native DEB updates continue to use the package
manager, rather than the automatic AppImage replacement path.

Each Linux native build passes resource lookup in three launch conditions,
85 main/detached window and objective pitch checks, 264 render/export checks,
360 runtime-safety checks and all 40 engine-feature suites. These use actual
WebKitGTK in Xvfb and unprivileged test accounts. POSIX atomic-publication denial
is asserted, and the qualification tool now fails closed on missing, malformed,
failed or unasserted permission evidence. No JUCE assertion/leak diagnostics were
reported. Xvfb does not qualify the physical desktop, native Wayland, audio
hardware, long sessions or subjective sound.

The final Ubuntu 22.04 DEB upgrades the disposable VM from 0.1.04-14 to
0.1.06-1. Installed normal startup passes the full native checks above; safe
startup passes 76 lifecycle checks. Actual frontend boot succeeds through the
`/usr/bin/OpenStudio` symlink from an unrelated directory with stale `APPDIR`
and `APPIMAGE`. Removal and reinstall pass, preserving the test project, media
and preset byte-for-byte at every stage. This VM already has runtime dependencies;
it is not a fresh-OS installation test. The same extracted DEB payload passes
the full native checks on Ubuntu 26.04, without replacing the host installation.
Both Ubuntu environments pass all 185 free-plugin groups. The final baseline
ABI gate passes glibc 2.35, and both native builds pass 31 updater and 27 installer
contracts, including the permissive-umask regression without an external workaround.

The unpublished DEB is `OpenStudio-0.1.06-1-ubuntu-22.04-amd64.deb`, SHA-256
`39d20e5ecfb37d03a53a2426bb8a828afc62ceff7b652f5f63b0fbc889a563b8`;
its executable is `549ed9e61762a6b6140d72eaa9158a19f664b0c8043d943ff50b111874fdd3c3`.
The separately compiled Ubuntu 26.04 executable is
`f7ccec013fa7add1e99b559a0a7d74f770338f76345678994265d855f42b2423`.
Final schema export is byte-identical to the schema used by the editor tests.
The retained source manifest records all amendments to the initial snapshot.
Qualification preceded the candidate commit; subsequent documentation cleanup
and PR preparation leave the qualified non-documentation source unchanged.

After these changes, Windows Debug and Release rebuilds have zero warnings,
377 and 376 runtime checks pass respectively, and all 146 packaged frontend
files match the production bundle. Release parallel processing passes 12
executor checks, 36 engine checks and 96 parity blocks; CLAP automation passes
all 13 component gates. This offline verification does not supersede the
retained failing 16-sample hardware measurements above.

### Open GitHub issue scenarios

All four open issue bodies and their comments were re-read on October 23.
Scenario evidence is indexed in
`output/review/release-0106/linux-20261023/github-issue-scenarios.json`.
No issue was closed or represented as universally resolved by these checks.

- [#25](https://github.com/sdevil7th/OpenStudio/issues/25): the actual Windows
  Release stays maximized with identical native bounds when one click opens
  Options > Preferences and when one click opens Insert > Media File's native
  chooser; cancelling also preserves maximization. The physical display is
  3840x2160 at 150%. A separate 1920x1200 CSS-pixel browser regression passes,
  but uses a mock bridge and does not substitute for that exact physical monitor.
- [#24](https://github.com/sdevil7th/OpenStudio/issues/24): the attached log
  already used LocalAppData. Its failure was an in-process CUDA import followed
  by a CPU/DirectML fallback modifying a loaded ONNX DLL in the same runtime.
  An actual Windows loaded-DLL fixture reproduces WinError 5 and verifies the
  candidate-clone and atomic activation helpers can update a separate runtime
  while the old DLL stays loaded. Nine mechanism checks, 21 focused Windows
  installer tests, 17 Linux tests and five Linux filesystem checks pass. Pip,
  CUDA/DirectML installation and real GPU separation are not exercised by that
  mechanism fixture. The report's WAV-to-stems flow and Edge download-warning
  follow-up remain separate acceptance work.
- [#7](https://github.com/sdevil7th/OpenStudio/issues/7): the final Windows 11
  Release passes normal/safe startup with an injected invalid WebView2 runtime
  override (100/90 checks, all ten frontend documents ready once, no audio
  device starts). Installed Windows 10 22H2 startup after Repair Dependencies
  remains untested. Linux WebKit success cannot close a WebView2 failure.
- [#23](https://github.com/sdevil7th/OpenStudio/issues/23): installed DEB tests
  exercise the original resource-location mechanism. A finished AppImage also
  reaches main/detached frontend readiness on Ubuntu 22.04 under Xvfb/Openbox;
  this uses extract-and-run, not a FUSE mount. Its SHA-256 is
  `be9bcd3ac67e1f2ca1a23b8e51a468d7d639432df76f20cf92a95b4e735ac030`.
  Packaging uses the same baseline build and pinned linuxdeploy, with only
  CRLF-to-LF normalization of the copied shell script/desktop entry recorded
  in the input manifest. The literal Arch/fish environment and unidentified
  newer build mentioned on October 21 remain unverified.

The Linux scheduler needs separate measurement: the current helper's JUCE
`Priority::highest` request maps to ordinary `SCHED_OTHER` on Linux, unlike the
explicit Windows MMCSS path. Record the effective callback and worker policies
for the active backend before changing them. A platform-supported real-time
startup path needs permission-aware fallback and diagnostics; assigning maximum
FIFO priority indiscriminately is not an accepted solution. Combine that audit
with the dispatch/start/finish trace above to separate scheduler delay from DSP
cost. Linux VM timing is **diagnostic_only**, not evidence of 16-sample capacity.

## Octaver Fuzz checks

Run the headless interaction suite after building Debug:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File tools/run-nam-fuzz-review.ps1 -SkipBuild
```

Without `-SkipBuild`, the wrapper builds Debug first. `-GuitarInput` and
`-BassInput` accept explicit local recordings; otherwise it uses verified local
guitar fixtures or labelled synthetic fallbacks. `-OutputRoot` changes the
default ignored `output/nam-fuzz-review` directory. The runner restores its
process environment. In the October 18 development implementation, the focused
Fuzz and two-Rack CPU branches construct an explicitly offline AudioEngine and
assert no opened device, device starts or registered audio callbacks. This
does not describe the older unfocused NAM headless branch, which can restore a
saved audio device. A hidden window alone never proves device-free execution.

`OPENSTUDIO_NAM_FUZZ_ONLY=1` selects focused contracts; heavy interaction sweeps
and WAV exports additionally require `OPENSTUDIO_NAM_FUZZ_AUDIT_DIR`. Ordinary
regressions do not export listening files. Native checks cover exact bypass,
full-clean parity, silence/recovery, stereo independence, reset/partition parity,
Bass gate transitions, route execution, and native/portable/Compare/bridge recall
at 44.1/48/96 kHz. Octave metadata is compared with an independent float32 ramp
timeline; requesting metadata must leave audio unchanged. Formula rounding
residuals are diagnostic, not permission to change that coefficient law.

The retained October 15, 2026 refinement evidence is
`output/nam-fuzz-refinement/final/20261015_142950_fuzz-interaction/nam_rack_regression_result.json`
and `final/fuzz-5f3ff60f/manifest.json` under the same refinement root.
Structural/recall contracts and the 144-case boundary sweep passed. The complete
NAM regression subsequently reported 196 `pass`, 18 `diagnostic_only`,
8 `not_asserted` and no `fail` checks. These are dated runs, not certification
of later edits.

October 15 diagnostic limits included pre-Amp peaks above unity in 52/144 extreme
corners (maximum about 3.89), bright 10 kHz partial-blend cancellation up to
12.5 dB relative to incoherent fundamental power, and source-dependent voice
levels. They do not establish a full-rack output failure or an audible defect.
Pedal-only DI lacks amp/cab processing; bass is synthetic unless its source
manifest identifies a supplied recording. Chord clarity, tone, alias audibility
and tail preference remain `not_asserted` until exact-artifact audition.

`tools/prepare_nam_fuzz_refinement.py --after <manifest.json> --output <new-directory>`
pairs current exports with the archived baseline without output normalization.
Dry/octave-only files must remain byte-identical. Clean50 legacy files are
labelled reconstructions from native wet/octave endpoints under the original
linear law, rather than independent old-build renders. Override `--baseline`
when using another retained archive. Production DSP never reads these inputs.

For the full-rig matrix, pass both explicit existing local resources:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File tools/run-nam-fuzz-review.ps1 -SkipBuild -OutputRoot output/nam-fuzz-stack/baseline -AmpModel '<amp-only.nam>' -CabIR '<cabinet.wav>'
```

The `fullChainListening` manifest array contains all eight Fuzz/Drive/Distortion
on/off combinations, two control sets and every enabled Fuzz voice: 32 WAVs per
material at 48 kHz / 512 samples. Octave is active throughout, with
Direct/Down/Up `1/0.32/0.18` for conservative controls and `1.25/1/1` for stress.
The complete native Rack processes the explicit NAM amp and cabinet IR;
compressor, captured pedal, PRE/post EQ, room/doubler and time effects are
bypassed. The rig-only mask therefore retains Octave, amp and cabinet. Full
native state, resource hashes/capture metadata and input provenance accompany
each row. Existing arranged CC0 guitar notes are not a continuous performed
riff; synthetic Bass remains labelled, including when it passes through a
guitar amp fixture. Successfully loaded files do not certify their authorship,
recording chain, calibration or suitability for every instrument.

Absent resource arguments produce `not_asserted` coverage; supplying one or an
invalid resource fails. Amp+cab captures are rejected for this separate-IR
matrix. Exported IEEE float32 audio retains native levels and the production
Rack's own safety processing, with no added normalization, limiter or gain
matching. Repeat with the same source/resources under an `after` output root,
then pass both manifests to `prepare_nam_fuzz_refinement.py --baseline ...
--after ... --output output/nam-fuzz-stack/comparison`. It requires matching
coverage, complete Rack controls and resource/input identity, and byte-identical
fuzz-off chains. Exact baseline Clean50 exports are copied; the older endpoint
reconstruction is used only when that baseline file is absent. A default
+12 dBu capture after a calibration-only change retains the old operating gain,
but is not an independently rendered old-build full-chain archive.
For the bounded Guitar/Vintage interstage-coupling candidate, add
`--expect-vintage-only`: Bass and every Sustain/Gated export must also remain
byte-identical. Capture this candidate's baseline after calibration qualification
and before the voicing change; do not substitute the older pedal-only archive.

Calibration checks cover equivalent physical inputs at +6/+12/+18/+24 dBu
interface references, Guitar/Bass, all three voices and Clean 0/0.5/1, at
44.1/48/96 kHz. Common physical-domain output has an explicit `1e-5` absolute
sample tolerance; callback partitioning and full-clean digital passthrough are
exact. Live calibration changes and malformed-value fallback must stay finite
and partition invariant. These are functional contracts, not tone approval.
The unchanged-controls cache also has a reprepare contract: after warming at
44.1 kHz, prepare the same processor at 44.1/48/96/44.1 kHz without changing any
control, including +18 dBu calibration, and require exact fresh-processor output
for all three voices in Guitar/Bass. Its 24 cases include differing callback
partitions, protecting rate-dependent coefficient invalidation and reset state.

The final October 18 **Debug** focused report is
`output/nam-fuzz-stack/final/20261018_032034_fuzz-interaction/nam_rack_regression_result.json`:
16 `pass`, 5 `diagnostic_only`, 1 `not_asserted`, no failures. Calibration,
unchanged-control reprepare, recall and all 96 full-chain integrity cases passed,
with no opened device, device starts or audio callbacks. Exports and exact
input/resource provenance are in `final/fuzz-dfa8ee23/manifest.json` under the
stack root: 33 pedal-stage and 96 full-chain native float WAVs. All 129 are
byte-identical to the corresponding exports listed in the earlier candidate's
`after/fuzz-2bc8505e/manifest.json`,
despite the additional resampler-indexing and inactive-Delay optimizations.
That candidate report remains at
`after/20261018_024158_fuzz-interaction/nam_rack_regression_result.json` under
the same root. Guitar/Vintage's coupling contribution ramps over 25 ms on
instrument-profile changes. These signal passes do not approve tone, establish
a live-device crackle fix or qualify two-Rack CPU timing.

The exact comparison in `output/nam-fuzz-stack/final-comparison/comparison.json`
passed all 129 pairs with `--expect-vintage-only`: 107 WAVs are byte-identical
and 22 Guitar/Vintage WAVs differ. All Bass, Sustain/Gated, dry/octave-only and
fuzz-off full-chain exports retain byte parity, with matching controls, input
samples and amp/IR hashes. The files retain native float32 levels; there is no
output loudness matching or normalization. This is a scoped change/compatibility
pass against `offline-baseline/fuzz-20ee0b76/manifest.json`; preferred tone and
physical-device playback remain `not_asserted`. The prior candidate comparison
is retained at `output/nam-fuzz-stack/comparison/comparison.json`.

The strengthened full-chain contract additionally requires exact loaded/enabled
amp/IR readback, positive NAM DSP frames on the first or final callback, an
active external-cab snapshot witness, expected processed block count/capacity,
finite nonzero output and no model failure, resize/oversize bypass, snapshot
fallback, realtime safety bypass, filter recovery or emergency mute. The Cab
witness establishes active resource availability with the prepared buffers;
it is not a separate convolution-call counter. Each row records these integrity
checks. Ordinary output-guard hits remain `diagnostic_only` and preserve native
levels. The final run recorded zero such hits and a maximum sample peak of
`0.297531843185425`; these are diagnostic observations for the exact fixtures,
not a universal headroom or audible-quality guarantee.

Two-instance timing is a separate opt-in headless diagnostic. After a coordinated
native build, set `OPENSTUDIO_NAM_TWO_RACK_CPU_ONLY=1` and optionally
`OPENSTUDIO_NAM_TWO_RACK_CPU_BLOCKS` (128-16384, default 1024), then invoke
`OpenStudio.exe --nam-rack-regression-headless <absolute-report-path>`.
It covers two independent serial complete Racks at 44.1/48 kHz, 8/16/32/64/128
samples, mono/stereo, and amp/cab, complete, and complete-with-fuzz configurations
(60 cases). Record build configuration, exact model hashes, callback percentiles
and deadline misses. Optional `OPENSTUDIO_NAM_BENCHMARK_AMP_MODEL` and
`OPENSTUDIO_NAM_BENCHMARK_PEDAL_MODEL` select explicit local captures; `_2`
variants select the second Rack's captures. The default bundled A1/A2 examples
are diagnostic fixtures. These timings exclude physical ASIO/device scheduling,
GUI and host contention: `diagnostic_only`, with subjective sound quality and
real two-track monitoring `not_asserted` until tested. These commands describe
coverage; they are not a claim that the current checkout has passed it.

Before the CPU matrix, the current implementation gates two output-preservation
contracts: `nam_resampler_contiguous_history_reference_parity` compares the
optimized contiguous-ring lookup with the frozen prior per-tap reference,
including ordered double accumulation, integer/fractional rates, startup/wrap,
partitions, resets, nonfinite input and capacity failures;
`nam_inactive_delay_macro_bypass_contract` checks exact disabled dry output,
off-edited engagement against a fresh processor and normal tail draining.
Failure stops the timing matrix. The earlier timing reports below predate
these additional gates.

For only these cheap contracts, set both `OPENSTUDIO_NAM_TWO_RACK_CPU_ONLY=1`
and `OPENSTUDIO_NAM_TWO_RACK_CPU_CONTRACTS_ONLY=1`, then use the same headless
command or `tools/run-nam-rack-headless-regression.ps1 -SkipBuild -OutputRoot
<absolute-ignored-output-root>`. The contracts-only flag by itself does not
select focused offline startup; it requires CPU_ONLY. No model, timing matrix,
physical device or app window is required by this focused route. Clear the
contracts-only flag to run the full matrix with both gates first.

The October 18 **Debug optimization-contracts** report is
`output/nam-two-rack/final/20261018_032018_optimization-contracts/nam_rack_regression_result.json`.
The frozen-reference resampler comparison passed bit-exact output, canary,
history/cursor and phase parity: 8 rate pairs, 4 callback partitions and 2 reset
passes, totalling 75,264 calls and 418,696 compared samples, including malformed
input and capacity-failure cases. All 6 inactive-Delay lifecycle cases passed.
The report records no opened device, starts or audio callbacks. These are
deterministic `pass` contracts, not timing, hardware or tone qualification.
The same development validation's 344-check native Debug runtime suite passed
under `output/review/runtime-Debug-20261018-032025-491e3c`; CrashTests were
intentionally skipped. This does not establish Release behavior or actual ASIO
recovery on the user's device.
Settings validation also passed 18 browser cases, strict E2E types, 9 focused
unit tests and the frontend build. Restart recovery and explicitly disabled
endpoints were verified with mock drivers; physical ASIO behavior remains
`not_asserted`.

The final October 18 **Debug CPU** report is
`output/nam-two-rack/final/20261018_032356_two-rack-1024-final/nam_rack_regression_result.json`,
with executable identity in sibling `executable-evidence.json`. All 60 integrity
cases and both optimization contracts passed; `audioDeviceOpened=false`,
`audioDeviceStartCount=0` and `audioCallbackCount=0` establish no hardware opens.
The 73.624-second run retained these `diagnostic_only` callback measurements;
each cell gives mean / p99 microseconds / misses among 1024 callbacks:

| Rate / buffer | Two-Rack fixture | Mono | Stereo |
| --- | --- | --- | --- |
| 44.1 kHz / 8 | Amp/cab | 107.8 / 183.3 / 13 | 132.1 / 208.1 / 35 |
| 44.1 kHz / 8 | Complete | 251.7 / 480.5 / 1024 | 332.3 / 411.1 / 1024 |
| 44.1 kHz / 8 | Complete + Fuzz | 243.6 / 343.9 / 1024 | 332.1 / 425.6 / 1024 |
| 48 kHz / 8 | Amp/cab | 106.4 / 175.2 / 49 | 125.4 / 199.3 / 35 |

Complete stereo, with and without Fuzz, missed every deadline at every tested
buffer from 8 through 128 samples. Amp/cab stereo was miss-free from 32 samples
upward in this run. Individual output peak `0.998689` and coherent two-Rack sum
`1.997379` are diagnostic level observations; no emergency mute occurred. The
matrix excludes the host/master graph, actual ASIO scheduling, the user's exact
models/settings and Release performance. Substantial nonstationary variation
across the matched captures supports no broad speedup or regression claim.
These deadline failures remain despite passing signal-integrity gates; live
crackle, physical-device stability and tone remain `not_asserted`.

Earlier matched evidence is retained at
`output/nam-two-rack/baseline/20261018_023137_two-rack-1024-baseline/nam_rack_regression_result.json`
and `output/nam-two-rack/after/20261018_024429_two-rack-1024-after/nam_rack_regression_result.json`,
with their executable evidence. Their case identities/model hashes match the
final run; the baseline's 43/62 amp/cab misses at 44.1 kHz / 8 and the earlier
after-run's 11/35 demonstrate why noisy single runs cannot establish an overall
performance improvement.

### Plugin parameter gesture history

Run `npm run test -- src/__tests__/builtInPluginPanel.test.tsx
src/__tests__/builtInPluginParamHistory.test.ts` from `frontend`, then run
`npx playwright test e2e/nam-fuzz-workflow.spec.ts --project=chromium --project=webkit` on
Windows and macOS. The browser fixture starts its own Vite server and uses
the platform's primary Undo modifier.

For Fuzz Clean, enter 38.4%, cancel a 75% draft, adjust finely to 38.6%,
then reset to 0%. Three Undo operations must restore 38.6%, 38.4%, and 0%;
Redo must replay the three committed edits. Cancel must add no history step.
Exercise transitions before deferred blur/key-up commits run, with native
writes still pending; a delay added between actions can hide the race.
Also verify pointer-to-focus handoff, held-key and wheel continuation,
separate gestures of the same parameter, dependent parameter changes and
failed writes. History boundaries must not duplicate native automation
begins or allow an older gesture end to close a newer gesture. Keyboard Undo/Redo
must finish native Touch even when it cancels the pending edit-commit timer;
the browser regression checks balanced native begin/end calls as well as values.
The core workflow retains its 30-second case budget. WebKit's image-heavy
geometry and preset-copy cases allow 90 seconds, with assertion deadlines
unchanged; this separates screenshot cost from a missing functional transition.

### Swollen Pickle reference fuzz review, October 23, 2026

This is working-tree evidence against base app commit
`e1cf8024bcc293f6b3ac2ad49caadf84c20193f8`, not a shipped release or a
commercial-pedal match. Lasting control/routing guidance belongs in
[NAM Rack](nam-rack.md#full-rig-fuzz-qualification-october-18-2026) and the
[manual](USER_MANUAL.md); generated reports, screenshots and WAVs stay under
ignored `output/review/fuzz-20261023/` and
`output/review/nam-fuzz-clean-20261023/`.

The reference is the manufacturer's Swollen Pickle MkIIS/MkIII control
manuals, not an inferred circuit clone. Sustain/Filter/Scoop/Crunch and the
internal Voice/Clip controls describe a broad family of sounds; a noise figure
measured in A-weighted analog dBV cannot be compared directly with our
unweighted digital dBFS fixture. The official instructional video was located,
but playback was unavailable and no listening comparison to it is asserted.

**Gain change:** Vintage and Sustain now use `1.5 + 73.5 * drive^4`
excitation rather than `5 + 70 * drive^2`. This reduces small-signal gain at
moderate settings while preserving the 75x maximum. Gated keeps its original
law. No automatic gain matching, extra output trim, new gate, filter,
oversampling island, added latency or state-version change was introduced.
Lower gain also changes sustain and harmonic balance; it is not free noise
reduction. Clean remains the raw input blended before pedal Level and the
later Drive/Distortion stages, now exposed as an on-pedal knob with exact
entry, reset, keyboard adjustment and Undo. Its percentage and Voice both
use black readouts.

The optional `OPENSTUDIO_NAM_FUZZ_SIGNAL_AUDIT=1` branch adds 270
standalone noise/note cases, 90 low-level sine cases and 64 pedal-cascade
cases. Set `OPENSTUDIO_NAM_FUZZ_ONLY=1` and run
`tools/run-nam-rack-headless-regression.ps1 -SkipBuild -AppPath <exact-binary>`
with an isolated output root. The newer gate/partition checks separately
exercise all eight Fuzz/Drive/Distortion masks; they must not turn a failing
whole-chain comparison into a passing Gate claim. All branches remain offline.

| Observation | Interpretation |
| --- | --- |
| Guitar, Drive/Tone 0.5, seeded input noise -72 dBFS RMS: Vintage output -42.90 to -54.24 dBFS; Sustain -45.13 to -56.48 | `diagnostic_only`: about 11.35 dB less amplified noise for this fixture, not a guaranteed hardware noise floor. |
| Synthetic early-note RMS changed by -0.26 to -0.46 dB; late decay by about -7.3 to -7.7 dB | `diagnostic_only`: the gain curve affects compression and quiet decay. No claim of unchanged sustain. |
| Fresh digital silence is exactly zero; post-note silence decays below -198 dBFS | `pass` for the bounded finite/silence contract. Does not exclude pickup/interface noise. |
| Guitar, all three gain pedals, gates disabled: Vintage noise -6.85 to -11.21 dBFS; Sustain -7.65 to -13.06 | `diagnostic_only`: cascaded gain can still produce substantial hiss. The input Gate must be set above the actual idle signal and auditioned for release behavior. |
| 129 paired recorded-guitar/synthetic-bass WAVs for the gain-curve-only iteration | `pass`: 87 files byte-identical, including bypass, Gated and maximum-Drive cases; 42 moderate Vintage/Sustain files changed. This does not certify later Distortion changes or preferred tone. |

**Stacking exposed two independent numerical defects in Distortion.** Its
float antiderivative quotients could turn a one-ULP input change into roughly
0.0018/0.0012 output jumps. Stable interval evaluation now agrees with an
independent integration oracle within 8.88e-8 in 3,578 cases, including bias
changes, constant/zero input, branch boundaries, knees and adjacent floats.

A second defect was the Saturator/Distortion 20 Hz high-pass at the oversampled
rate. At 48 kHz x 8, the actual float coefficients gave `1 + a1 + a2 = 0`;
tiny upsampler partition differences of about 1.96e-8 became 0.028 through
that isolated filter. Double coefficient/state processing kept the difference
near 1.95e-8. The correction preserves the cutoff, order and intended response;
there is no extra filter or latency. It also changes standalone Saturator
low-cut numerics, including the archived signal path, so old output is not
promised byte-identical even though stored controls and recall are unchanged.

The complete production chain then passed the unchanged 1e-5 partition
requirement: maximum difference 1.30e-6 across 32 gain-mask/profile/voice routes,
and 7.16e-7 in the seven localization controls covering standalone Fuzz plus
both internal-Fuzz and identical pre-rendered-Fuzz routes at 2x/4x/8x. Native
oversampling readback was checked. The initial failing captures are retained;
tolerances were not widened. All 64 explicit global-Gate cases also passed.
These are numerical/functional `pass` results; preferred tone and audibility
remain `not_asserted`. The temporary filter trace is replaced by lasting
production-path regression coverage.

The recorded guitar source is the retained CC0 FreePats fixture; bass is
explicitly synthetic. Full-chain captures use the explicitly supplied local
NAM amp and cabinet IR, whose identities/hashes are in each manifest. Their
third-party licensing was not independently certified; these resources and
the rendered pack are not added to the website or app distribution. No WAV
normalization was used. The final 129-WAV pack has 51 files byte-identical to
the original baseline. Comparing the intermediate gain-curve build with the
final precision correction, all 33 direct Fuzz files remain identical and
exactly 48 full-rig files change: all and only the Distortion-enabled masks.
No final file contains a sample above unity. `audition.html` at the evidence
root presents eight before/current pairs with exact settings; all 16 media
resources loaded in Chromium. This verifies the preview, not an audition.
Pedal-only and full-rig captures are separate, and
metrics do not substitute for audition of those exact artifacts.

The broader uncommitted-tree review additionally repaired a Reverb response
capture race (flush pending parameter writes before rendering), wide Reverb
footer overlap, stale ASIO acceptance feedback, the default native-suite
preview-result aggregate, and desktop qualification process cleanup. The UI
coverage inventory now includes Find, and its generator sorts portable source
names consistently across Windows/Linux instead of producing reorder-only
diffs. The Debug realtime optimization list now includes PitchDetector/PitchMapper.
Windows/macOS/Linux CI definitions now invoke the realtime executor contract;
local execution on Windows does not establish the other platforms.

Final frontend qualification passed 2,948 tests across 249 files, focused
NAM unit checks and 58 Chromium cases across seven interaction/editor suites.
The NAM pedal was checked at 640/900/1280/1920/3840 CSS-pixel widths, including
focus, exact entry, reset/Undo and overflow; these are browser fixtures, not
physical mixed-DPI/native-window tests. Python tooling ran 357 tests: 333 passed and 24 platform-specific tests were
skipped. Product naming and UI-inventory checks passed. The default Release
free-suite run passed all 185 checks and offline render/export passed all 264 checks, then
passed again after the Distortion/Saturator precision correction, including
Saturator parallel/dry/partition/reset/recall and transition coverage. Subjective sound remains `not_asserted`.

Final CMake Debug and Release builds completed without compiler warnings.
Each final focused NAM run passed 33 check groups (three diagnostic-only and
two explicitly unasserted groups are separate), including the new nine-case
production low-cut oracle and 2x/4x/8x stack smoke. The low-cut independent
reference error stayed below 7.88e-12; one-ULP input sensitivity stayed below
6.64e-9. All 146 packaged frontend files match `frontend/dist` in both builds.

The final isolated Release CPU comparison covers 28 one-rack cases, three
shuffled repeats each: Guitar/Bass, three Distortion modes, 16/64 frames and
4x/8x, plus four Fuzz/Drive/Distortion stacks. Median-of-three average callback
costs were 4.1-15.2% lower than the frozen curve-only build (median 7.7%).
All 84 final rows had zero observed deadline misses in this short capture;
12 earlier rows contained misses. These are `diagnostic_only` machine-specific
measurements with loaded but bypassed amp/cab models, not four-track host or
physical-driver qualification. Eight Debug processing-thread heap probes,
including warmup, recorded zero allocations and frees. Exact manifests,
resource hashes, frame counts and comparisons are retained in
`cpu-final-comparison.json`, `cpu-final/` and `heap-final/` under the evidence
root. Do not extrapolate a device-safe buffer setting from these stage tests.

The sibling website adds the dated article *Tuning OpenStudio's free effects:
gain, space and the audio deadline*, with reference links and measured limits.
Its build, strict TypeScript and lint passed; focused article/image/SEO tests
passed 11/11 and header/navigation geometry passed 8/8. The full website run
initially passed 233/235, with allocation/browser-launch failures in two OG
image tests; the focused retry passed 5/5 without a code workaround. Actual
article views at 320/1440 px and DPR1/2 passed overflow/image/link checks.
A confirmed narrow-header overlap and inline-Markdown image-discovery gap were
also corrected. No publication was performed.

Release qualification is still open: exact-artifact user listening, sustained
physical-interface recording, the required four-track/16-sample capacity
target, other OS/driver combinations, and the affected Windows 10 Repair
scenario are not cleared by these tests. No candidate version was chosen and
no release-notes, packaging or publication gate was bypassed. The website
article describes development work explicitly; it does not advertise these
changes as released.

### NAM audit, October 22, 2026

This is the **pre-change baseline**, not current-source qualification. The
[maintenance contract](nam-rack.md#cpu-and-pedal-interaction-contract) owns
implementation semantics; the following section records the subsequent repairs.
Retained evidence root: `output/review/nam-rack-audit-20261022/`.

| Baseline | Finding and retained evidence |
| --- | --- |
| Two-Rack CPU | Three Release and one Debug run, 1,024 callbacks per case on Ryzen 9 7900 X. All 60 integrity cases and optimization contracts passed per run, with no hardware opened. Capacity failed in 43/44/41 Release cases and 51 Debug cases. See `cpu-release-summary.json`, `cpu-release-provenance.json`, `cpu-debug-provenance.json` and their four timestamped reports. |
| Complete chains | At 44.1 kHz/8 samples, complete mono means were 210.0–214.4 us without Fuzz and 209.6–214.9 us with it, against 181.4 us; both missed all 1,024 deadlines. Complete stereo also missed every 8–64-sample deadline at both rates, and nearly/all deadlines at 128. Bundled heavy fixtures, fixed ordering and signal-dependent work prevent attributing a Fuzz speedup or the user's constant crackle. Coherent summed peak 1.997379 is a separate headroom diagnostic. |
| Fuzz structural/audio exports | `fuzz-release-summary.json` and `fuzz-release/fuzz-44690b14/manifest.json`:16 passes,5 diagnostics,1 unasserted;33 pedal exports,96 full-chain renders and 144 boundary cases. Full-chain peak 0.297531843 with zero guard hits. The Fender Twin/Mesa V 30 fixture fixes Octave on/Clean 0, omits Crunch and surrounding effects, and uses arranged guitar/synthetic bass. Boundary pre-Amp peaks exceed unity in 52/144 cases (max 3.891745); voice RMS spread 14.283710 dB is diagnostic, not tone approval. |
| Octaver retirement | The isolated actual-source probe's `octaver-probe/results.json`, source/executable hashes and execution record retain 41 failed exact partition comparisons out of 73. Both wet voices 12/24 (max 0.168061169), Down 14/24 (0.012105137), Up 14/24 (0.008062690), overlapping profile 1/1 (0.001221936). Pre-reentry audio and metadata stayed exact. At 48 kHz, fade at 4096 plus 959 ramp samples and 19 fully-off samples first differs at 5074: callback-dependent retirement state, not a ramp-law failure. This does not explain crackle with Octave disabled. |
| Actual saved presets | `preset-audit.json` retains Bestest and both bass alternatives plus five model/IR hashes. All saved states have Octave/Fuzz off; Bestest already enables Drive. Models are 48 kHz, while saved device state was 44.1 kHz/8/2 x and the user reported 4 x. Neither saved settings nor labels establish historical live state. One version 2 Bass-labelled payload canonically restores Guitar; never infer a migration override from its name. No preset was modified during the audit. |

Measured executable SHA-256:
Release `cd32fe8ed3ef9329fbd8c8ad21b5da7935ca235efbdfa486da3116c0df0bc52e`;
Debug `503d2c81c0a27d218b0d9a2d9031f158c34fcdf1b8059b797c4690f6c57b5a71`.
Exact runs are `20261022_190141_cpu-release-1`,
`20261022_190248_cpu-release-2`, `20261022_190355_cpu-release-3` and
`20261022_191331_cpu-debug`, each containing
`nam_rack_regression_result.json`. Full Fuzz results are in
`fuzz-release/20261022_190854_fuzz-interaction/nam_rack_regression_result.json`.
These wall-time measurements exclude the live host/device/UI; timing is
`diagnostic_only`, measured capacity is `fail`, and audible severity is
`not_asserted`.

### NAM implementation qualification, October 22, 2026

The follow-up work uses `output/review/nam-implementation-20261022/` for
native evidence and `output/review/nam-rack-implementation-20261022/ui/` for
browser screenshots/results. These are local ignored artifacts, not shipped
fixtures or proof of release qualification. The audit above records the
pre-change baseline; its failures are not silently replaced by newer passes.

The initial candidate passes the resampler, inactive-delay and new
Drive/Distortion coefficient-cache reference contracts. The cache comparison
uses 48 combinations of instrument profile, channel routing, oversampling and
sequential reprepare rates; control automation, retired internal OD808,
bypass/edit/reactivation and reset are included. Cached and forcibly recomputed
processing must produce exactly equal samples, while coefficient-design counts
decrease. This proves transparent output for those cases, not a CPU percentage.
All **129 default Fuzz WAVs** (33 pedal and 96 amp/cab renders) match the frozen
pre-change executable byte for byte: `default-fuzz-parity.json`.

Final Release and Debug builds completed with zero compiler warnings. Identities
are in `final-native-provenance.json`. The strengthened cache reference has
actual mono/stereo buses and 12 combined lifecycle events plus 19 isolated edits
per row. All 48 rows pass in both configurations. Permanent Octaver tests pass
3,024 retirement, 168 profile and 216 Octaver-to-Fuzz comparisons, all exactly;
72 frozen unaffected old-code comparisons remain exact. Native profile-copy
regressions pass all 14 filesystem/migration checks without changing user presets.

The extended interaction manifest is
`fuzz-extended-release/fuzz-482c538b/manifest.json`: **531/531** full-chain
integrity cases pass, with zero ordinary output-guard hits and maximum native
sample peak `0.459602177`. There are 384 topology, 36 Clean, 27 calibration,
63 octave-presence and 21 gate cases, distributed equally over arranged guitar
low notes, arranged guitar chords and synthetic B0 bass decay. The original
144 boundary cases and 33 pedal exports also pass. Actual native float WAVs,
input/resource hashes and recall state are retained. The source is not the
user's original performance; all sound preference claims remain `not_asserted`.

That combined run intentionally remains recorded as failed because the first
alias measurement engaged the final output guard in 48/144 primary cases.
There was no nonfinite output, emergency mute or processing fallback. A corrected
measurement uses fixed **-18 dB post-chain trim**, leaving input/interstage drive
unchanged and still requiring zero guard hits. The separate final Release and
Debug alias reports pass all measurement contracts: 144 primary cases,
36 factor cases, 18 reference comparisons and 36 exact PDC-aligned inactive
factor comparisons per build. Linear commutation, deliberate nonlinear failure,
known fractional delay and gain-error controls pass. Residual magnitudes and
consecutive-period differences remain `diagnostic_only`; no sound-quality
threshold was invented to turn this into a tone pass.

All **600** repeated CPU/stress runs below pass processing integrity. Every
aggregate capacity result is **fail** because at least one included run misses
an offline deadline. Counts exclude warmup and use full measured callbacks.
The detailed aggregates are `cpu-evidence-summary.json` and the associated
exact-preset, isolated-stage and long/stress analysis files.

| Matrix | Runs | Measured callbacks | Deadline misses |
| --- | ---: | ---: | ---: |
| Exact presets, Debug | 156 | 187,794 | 271 |
| Exact presets, Release | 156 | 187,794 | 150 |
| Isolated stage settings, Release | 192 | 281,280 | 71 |
| Sustained exact presets, Release | 24 | 111,642 | 132 |
| Sustained exact presets, Debug | 24 | 111,642 | 119 |
| Bounded one/two/four-Rack stress, Release | 48 | 45,128 | 30,588 |

Short exact/stage cases use 0.25 s warmup and 0.5 s measurement; sustained cases
use 10 s excitation then 2 s measurement; stress uses 0.25 s each. Exact-preset
and stage cases have three shuffled repeats; stress has two. Debug/Release
outputs match across all **528 channel hashes** for matched short and sustained
exact-preset runs. All preset/model/IR identities are consistent. Fuzz is off in
these exact saved-preset cases, so they do not demonstrate Fuzz-caused crackle.

For the sustained two-track fixtures at 44.1 kHz / 4x, Debug plus Release have
zero misses in 16,548 callbacks at 64 samples and 8,280 at 128. Eight samples
misses 164/132,300 callbacks and sixteen misses 87/66,156. Start a full-app
audition at **128 samples**: the worst measured 64-sample load reached 98.2%
in Release, leaving little margin for excluded host/device/UI work; 128's
worst loads were 44.4% Release and 53.1% Debug. This is a test starting point,
not a universal hardware guarantee. Stress at 192 kHz and four stereo Racks
overloads even 512 samples in the retained eight-times-Drive cases.

These offline misses do not identify the cause of the reported constant
crackling. The timing loop runs on the headless control thread, without the
live ASIO callback's MMCSS registration, and measures wall time including
preemption. The sustained Release eight-sample pairs average approximately
60.2 and 38.1 microseconds against a 181.4-microsecond block budget; isolated
maxima exceed the budget despite substantially lower typical costs. Scheduling
interference and host work must be measured in the actual callback before
attributing those spikes to NAM or changing its sound. The earlier silent
8-to-16 buffer transaction tests establish setting acceptance only, not loaded
two-track stability.

The opt-in `--nam-live-callback-probe` tests those missing host/device layers:

```powershell
build/OpenStudio_artefacts/Debug/OpenStudio.exe --nam-live-callback-probe Audient --guitar-preset "<Bestest preset path>" --bass-preset "<bass preset path>" --output-dir "<new evidence directory>"
```

Run with other audio clients closed and supply each recovered bass preset in a
separate invocation. On Windows it opens the selected ASIO interface at 44.1 kHz/4x with
8/16/128-sample buffers, each with 10 seconds warmup and 10 seconds measurement.
Physical input pointers are ignored; precomputed independent mono sources feed
the complete AudioEngine callback, and physical outputs remain silent. The
probe verifies enabled stages, both input routes and NAM execution, faults and
MMCSS, then restores the observed inactive-driver rate/buffer and verifies the
saved settings are unchanged. It never saves the supplied presets.

On macOS the same probe opens a **CoreAudio output only**. It reads the
original rate and period from the named HAL device, requires JUCE to
advertise every requested size, and checks the device again after restoration.
An unsupported size rejects the whole request before opening the stream.
Request 8 separately from the supported sizes. The report records a setup
failure with no measured cases if 8 is unavailable. No microphone, five-input
band mode, Windows cycle counters or MMCSS are involved. Use a new directory
for every report.

JUCE uses a private aggregate. Its callback size and the output device's HAL
buffer property can disagree. The probe checks both during the run. To also
request the period directly on the output, pass
`--probe-coreaudio-device-buffer` with other audio clients stopped. This
temporarily sets the named device's buffer, requests the original value on
exit and allows up to two seconds for the final readback. Always check
`coreaudio_output_restored`. Even matching values do not measure latency.

```sh
app=build/OpenStudio_artefacts/Debug/OpenStudio.app/Contents/MacOS/OpenStudio
"$app" --nam-live-callback-probe Audient --guitar-preset "$guitar" --bass-preset "$bass" \
    --output-dir "$evidence" --probe-rate 48000 --probe-buffers 16,64 \
    --probe-warmup-seconds 2 --probe-seconds 15 --probe-recording --probe-mix-headroom \
    --probe-coreaudio-device-buffer
```

Normal Mac startup uses the default pool. On device start the engine reads
the CoreAudio workgroup, reserves a lane for the callback and limits helper
dispatch to the remaining recommended parallelism when available.
The control thread creates one Mach semaphore per helper. Helpers request
the time constraint for the device period on their own threads and join
the workgroup there. Device stop drains jobs and joins the threads before
releasing their workgroup handles. The offline executor test also exercises
forced helper participation across idle periods, bursts and restarts.

For a sustained default-pool check, run the command above **twice in separate
processes**, each with a fresh output directory. Use `--probe-buffers 16`
and then `--probe-buffers 64`, `--probe-seconds 1800`, and add
`--probe-tracks 4 --probe-session-load --probe-load-pad --probe-guitar-headroom`.
Keep the two-second warmup, recording, mix headroom and default 4× Drive.
Leave worker count, polling, grace and tracing at their defaults.

* Verify `wakeStrategy=mach-semaphore`, `coreAudioHelperLimit`,
  `realtimeHelpers` and `workgroupJoinRequests`. The last counter records
  calls to JUCE's join API. It cannot prove OS acceptance. The configured
  thread count alone cannot establish that helpers performed work.
* At 48 kHz require 5,400,000 or 1,350,000 measured callbacks, respectively.
  Include warmup when checking each rack's 5,406,000 or 1,351,500 calls,
  four dry files of 86,496,000 frames apiece, and completed batches.
  Check positive helper and callback job counts totalling four per batch.
  Reject skipped, cancelled, late or quarantined work even if recording passed.
* For diagnosis only, `--probe-job-timing` records claim and completion times
  including the first block. CPU IDs and thread cycles are unavailable on Mac.
  `--probe-workers 0` is a separate serial control. The Mac Debug variable
  `OPENSTUDIO_MAC_SERIAL_TRACKS=1` forces that control for an entire app
  session. Leave it unset for ordinary use and default-pool measurements.

Per-buffer CSV files preserve sampled callback timing order; all callbacks
contribute to counts, extrema and histogram percentiles. `engineCapacityStatus`
covers the complete engine invocation, including its telemetry tail and worker
completion, but excludes the probe and surrounding JUCE/ASIO wrapper. `deviceCapacityStatus`
reports driver xruns separately; unsupported readback remains `not_asserted`.
Arrival intervals are `diagnostic_only` because driver batching can affect
them. The process has no WebView, and silent synthetic signals cannot certify
live instrument tone or absence of audible crackling. Report success covers
processing integrity and restoration, not a universal capacity guarantee.

Retained pre-multicore live Debug results are in
`output/review/nam-live-callback-20261022/`, under `bass-clean-debug2` and
`bass-driven-debug`. Each invocation passes all 17 configuration, processing
and restoration checks. Unlike the earlier offline matrix, these measurements
run on the real Audient callback with MMCSS active and include both armed
TrackProcessors and the complete AudioEngine invocation.

| Buffer | Bestest + Bass Clean deadline misses | Bestest + Bass Driven deadline misses |
| --- | ---: | ---: |
| 8 | 2,795 / 55,125 | 322 / 55,125 |
| 16 | 429 / 27,562 | 125 / 27,562 |
| 128 | 0 / 3,445 | 0 / 3,445 |

The worst 128-sample engine durations use 53.7% and 62.7% of the block budget.
Both racks execute with their requested mono routes, loaded amps and 4x drive
oversampling; fault/bypass/lock/resize counters remain zero. Eight- and
sixteen-sample engine capacity is **fail** for these runs; 128 is **pass within
this bounded scope**. Audient returns -1 for driver xruns, so device capacity
is **not_asserted**. JUCE's separate manager count includes host overruns and
must not be described as an Audient dropout counter.

Synthetic master peaks reach +3.23 dBFS with Bass Clean and +1.63 dBFS with
Bass Driven, even though physical outputs are muted. This is separate summed
headroom evidence: use post-FX track/master gain to keep actual output below
full scale; a larger buffer cannot correct excess output level. Live instrument
clipping and subjective audio remain **not_asserted**. The initial probe built
CSV text before collecting rolling stage telemetry, allowing its eight-sample
window to expire; raw timing traces and cumulative counters remain valid. The
probe now captures snapshots before report generation. Available 16/128
samples identify the broad track/FX/routing stage as dominant, without
isolating an individual effect or proving a scheduling cause.

The Release repeats (`bass-clean-release`, `bass-driven-release`) also pass
all 17 integrity/restoration checks each. For the same measured callback
counts, Bass Clean records 1,415/160/0 deadline misses at 8/16/128 samples;
Bass Driven records 47/79/0. Their maximum 128-sample engine loads are 47.4%
and 30.6%. Across both builds and presets, 128 samples has zero misses in
13,780 measured callbacks; this remains bounded evidence with no visible UI
or physical instrument signal. Release improves typical processing cost but
does not qualify 8/16 samples. Corrected Release snapshots retain the
eight-sample stage window and again identify track/FX/routing as dominant.

The preview correction passes `instrument-preview`, `ir-audition` and
`preview-callback-bounds` in Debug and Release. These cover lease publication,
preparation, release/stop and reopening; exact compact-buffer scrub parity;
poisoned scratch/output suffixes; zero/over-capacity bounds; and actual offline
AudioEngine callbacks at 5/8/16/127/512 samples against a fake 512-sample device.
CPU savings from this small correction and audible improvement are not asserted.
Both native builds complete without compiler warnings. `hardware-tested-native.json`
records tested executable hashes; the final Debug refresh additionally includes
the reporting-order correction, which does not change production DSP.

At 44.1 kHz / 8 samples / 4x, independent median stage differences suggest
Fuzz adds approximately 0.95-1.41 microseconds, Octaver 3.4-3.9, Drive 1.5-2.1,
Distortion 9.6-10.6 and the bass Reverb/PAD texture about 8.75. These are
`diagnostic_only` differences between separately repeated runs, not sampled
CPU profiles. The stage baseline still processes the loaded Amp while its
power is off: the Rack keeps neural history warm before the power blend.
Consequently Amp-on minus that baseline does **not** measure model cost.
Room/Doubler fixtures include Cab and must be compared against Cab alone.
Suspending neural/Fuzz voices, sharing stereo histories or decimating safety
checks is deferred until a defined re-entry contract and measured benefit exist.

Long synthetic renders reach unattenuated two-track sums of 1.291 (+2.22 dBFS)
with Bass Clean and 1.190 (+1.51 dBFS) with Bass Driven. Bestest and Bass Driven
also engage the per-Rack ordinary output guard in some cases; no emergency mute
occurs. These pre-mixer sums are a separate headroom diagnostic, not proof of
master/device clipping or the reported crackle. Check actual track/master
levels during audition; no preset gain was silently normalized.

The four initial and 24 extended Debug CRT heap scenarios observe zero
allocations/frees inside processing, including warmup, irregular callbacks,
Fuzz voices/Clean, one/two/four Racks and mono/stereo stress. Eight malformed
CPU manifests are rejected before any scenario processing. These bounded tests
do not prove absence of every allocator, blocking operation or possible runtime
transition.

Use the existing focused runner for opt-in complete preset scenarios:

```powershell
tools/run-nam-rack-headless-regression.ps1 -SkipBuild -AppPath <exe> `
  -CpuScenarios <manifest.json> -OutputRoot <new-review-root>
```

The manifest has `schemaVersion: 1`, `warmupSeconds`, `measurementSeconds`,
`repeats`, and `cases`. Each case names an `id`, `sampleRate`, `bufferPattern`,
`oversamplingFactor`, `routedInputChannels` and one to four `racks`; each Rack
specifies an absolute `presetPath`, synthetic `input` (`guitar`, `bass` or
`silence`) and optional numeric parameter `overrides`. Optional
`probeCallbackHeap: true` instruments Debug CRT allocation/free activity on
the processing thread; it does not cover every allocator or other threads.
`exportDirectory` writes unnormalized float WAVs to a new directory. Presets
are migrated in memory; original files and active app state are not changed.
Resource hashes, canonical state, readback and actual NAM execution are retained.

Cases use fixed audio duration, full measured callbacks and deterministic
shuffled repeats. `success`/`objectiveGateStatus` describe processing integrity;
`capacityStatus` separately fails if any measured callback misses its offline
deadline. Add `-RequireCapacity` when that is the intended gate. Means,
p99/p99.9/max, deadline fractions and misses are diagnostic timings excluding
device scheduling, the host graph, editors and the master chain.

The focused Fuzz runner accepts `OPENSTUDIO_NAM_FUZZ_EXTENDED=1` to extend
full-chain topology/context coverage, and `OPENSTUDIO_NAM_FUZZ_ALIAS=1` for
aligned Fuzz/Drive/Distortion complex-residual measurements. The latter's
linear, deliberately nonlinear and fractional-delay controls qualify the
measurement; residual magnitudes remain `diagnostic_only`, including filter,
ADAA and envelope differences. Neither flag establishes an audible tone pass.

With other audio clients closed, the explicit hardware diagnostic is:

```powershell
OpenStudio.exe --audio-buffer-probe Audient --output-dir <new-directory>
```

It now requests 8, 16, 64, then 8 samples through the app's device transaction, checks
actual callback sizes, restores the initially observed rate/preferred buffer,
and verifies saved settings bytes are unchanged. Physical input pointers are
never read or recorded; output samples are cleared. This tests device-setting
acceptance, not two-track NAM capacity, guitar quality or audible crackling.

The earlier October 22 Release hardware run used the original 8/16/8 sequence
and passed all ten checks on **Audient USB Audio ASIO
Driver at 44.1 kHz**: 4,145 callbacks at 8 samples, 2,067 at 16 and 4,195 at 8;
each step's minimum and maximum callback size matched its request. The original
44.1 kHz / 8-sample configuration was restored and saved settings remained
byte-identical (`asio-buffer-transaction/result.json`). Driver xrun reporting
returned `-1` (unavailable), so this is not an underrun-count assertion. A
concurrent offline render was running; no other audio client or project was
opened. The browser Settings tests independently cover preserved draft choices,
late/stale responses, rejection, coercion feedback and keeping OK open when the
accepted buffer/rate differs. Those earlier tests did not exercise the returned
native discovery JSON and did not establish the cause of the reset to 8.
The October 22 Debug executable independently passed the same ten hardware checks
with restored driver/settings state (`asio-buffer-transaction-debug/result.json`).
Neither run processes NAM on the physical callback or records input audio.

The October 23 follow-up identified a same-device discovery publication bug:
the linked JUCE 9 `NamedValueSet::set` ignores an object replacement when its
contents compare equal. The query assigned an equal clone before changing its
rate/buffer, so the returned object's `current` could remain at 8 while the local
draft and log said 64. The correction publishes the fully resolved draft at the
end, including failure paths. Regression coverage calls the real engine query
and inspects its returned JSON for 16/32/64/128-sample edits, sample-rate changes,
and discovery failure, while verifying that the active snapshot remains intact.
The frontend mocks had constructed the desired draft directly, so their passing
dropdown tests could not catch this native serialization boundary.

The same follow-up adds explicit **Active audio** and **Pending** values to
Settings. The 32 focused frontend tests, 10 existing Chromium Settings scenarios,
and frontend build pass; Vite still reports its existing large-chunk/dynamic-import
warnings. A separate Edge browser fixture verifies visible 64 pending while
Active audio remains 8, Apply changing Active audio to 64, and Cancel discarding
128 so reopening still shows 64 (`output/playwright/audio-buffer-active64.png`).
This is a browser fixture, not a complete desktop WebView/driver integration run.
Debug and Release builds pass `--realtime-track-self-test`: 12 executor checks,
graph eligibility, and 36 full-engine checks, including ten new query-publication
and probe checks: eight query/publication checks and two probe-oversampling
guards. A reproducer linked to the exact JUCE core confirms returned 8/local 64
before final publication and returned 64 afterward.

The extended silent Audient transaction passes all 11 checks at 44.1 kHz: 4,132
callbacks at 8 samples, 2,064 at 16, 516 at 64 and 4,140 at 8, with exact minimum
and maximum callback sizes at each step. It restores 44.1 kHz/8 and leaves saved
settings byte-identical. Driver xrun reporting remains unavailable (`-1`), and
NAM capacity/audio quality are `not_asserted`. Evidence is retained under
`output/review/audio-buffer-20261023/`, including `contracts-debug.json`,
`contracts-release.json` and `silent-buffer-change/result.json`.

The subsequent loaded two-track follow-up is summarized in
`output/review/audio-buffer-20261023/hardware-summary.json`, with individual
reports under `debug-2-clean-8x`, `debug-2-driven-8x`, `release-2-clean-8x` and
`release-2-driven-8x`. Both builds completed without compiler warnings. Debug
SHA-256 is `7dfc79de58477cc9b5641d905ac85e8d77f53f82087689c9701390bd112e1392`;
Release is `978d41f9f9a97d59b08abaef0e293145b0c374b901636b27377a7cb1529e3f19`.
Each case runs Bestest clean with guitar Distortion engaged plus one of the two
recovered bass presets, at 44.1 kHz with requested and active **8x** Drive
oversampling verified. Both tracks are armed, monitored and recorded. Automatic
helpers are enabled, with polling and recovery grace both zero. Warmup is three
seconds, followed by ten measured seconds per case. Fuzz and Octave remain off
as saved in these presets; this is not an all-pedals-engaged qualification.

| Build / bass preset | Buffer | Mean / p99 / max engine time, us | Outer misses | Worker misses / quarantined blocks / cancelled jobs | Engine capacity |
| --- | ---: | ---: | ---: | ---: | --- |
| Debug / clean | 8 | 112.4 / 219.0 / 454.3 | 1,610 | 5,769 / 6,178 / 6 | `fail` |
| Debug / clean | 16 | 180.3 / 352.9 / 633.6 | 172 | 546 / 214 / 0 | `fail` |
| Debug / clean | 64 | 430.5 / 697.3 / 943.9 | 0 | 0 / 0 / 0 | `pass` |
| Debug / driven | 8 | 90.1 / 155.2 / 444.2 | 228 | 462 / 73 / 20 | `fail` |
| Debug / driven | 16 | 134.5 / 211.2 / 521.7 | 12 | 17 / 0 / 0 | `fail` |
| Debug / driven | 64 | 399.5 / 640.6 / 880.2 | 0 | 0 / 0 / 0 | `pass` |
| Release / clean | 16 | 110.1 / 218.3 / 407.6 | 2 | 10 / 9 / 0 | `fail` |
| Release / clean | 64 | 320.0 / 583.9 / 861.7 | 0 | 0 / 0 / 0 | `pass` |
| Release / driven | 16 | 104.3 / 184.2 / 467.4 | 38 | 43 / 0 / 0 | `fail` |
| Release / driven | 64 | 292.4 / 453.5 / 643.1 | 0 | 0 / 0 / 0 | `pass` |

The nominal budgets are 181.4, 362.8 and 1,451.2 us for 8, 16 and 64 samples.
Outer timing covers 55,125, 27,563 and 6,890 measured callbacks respectively;
worker counters use per-case deltas across warmup and measurement. Rejected jobs
and batches are zero throughout. All four 64-sample cases pass both outer and
worker capacity, including zero quarantine/cancellation. All six smaller-buffer
cases fail. Quarantined callbacks can skip DSP, so their low mean is not a
throughput improvement. These bounded two-track results do not replace the
historical four-/twelve-track 4x failures below or qualify eight-sample use.

All ten cases pass processing integrity. All four runs restore the observed
driver configuration and saved settings. All **20 raw mono WAVs** pass exact
frame count/rate and every-sample parity within two 16-bit PCM LSBs; there are no
recording write failures. The real Audient ASIO callback processes independent
synthetic inputs; physical inputs are ignored and physical outputs are cleared.
Timing includes the full engine callback but excludes the probe, surrounding
JUCE/ASIO wrapper and WebView. Driver xruns remain unavailable, so device-path
capacity is `not_asserted`. The unchanged preset gains sum above full scale in
every case (64-sample peaks approximately 1.182 for clean bass and 1.350 for
driven bass); this is `diagnostic_only` headroom evidence, separate from timing.
A larger buffer cannot correct excess output gain. Thirty-minute endurance,
visible-app/control interaction, physical guitar/bass routing, round-trip
latency and audible crackle/tone acceptance remain `not_asserted`.

Frontend evidence records 82 focused unit passes, 20 Settings scenarios across
Chromium/WebKit and seven NAM workflow/geometry browser scenarios, with compact
through 4K/DPR2 screenshots. A subsequent exact-entry clamp/rounding correction
passes all seven tests in its focused unit file; that small follow-up did not
rerun the browser matrix. Production/E2E TypeScript and `npm run build` pass.
Vite retains large-chunk and ineffective-dynamic-import warnings; these are not
reported as a warning-free frontend build. Debug's copied `webui` assets are
current and no Codex-owned server is required or left listening on 5183.

### Multicore NAM live qualification, October 23, 2026

For follow-up work, consult the [NAM optimization history](nam-optimization-history.md)
and [run index](nam-monitoring-runs.csv). The proposals and results in this
section describe October builds. December trials subsequently tested
Windows core placement, worker polling and kernel events.

The development executor now runs eligible independent NAM tracks concurrently
within the current device block. Automatic mode uses physical cores minus one
helpers, with the callback participating; neither the engine nor the scheduler
has a four-track cap. The current per-track eligibility rule, serial fallback,
raw recording and late-work ownership contract are defined in the
[NAM guide](nam-rack.md#four-track-live-monitoring-acceptance-target).
This implementation is **not yet a pass** for four recording/monitored Racks
at 16 samples, and it does not close the user's eight-sample crackling report.

Run the deterministic device-free gate against each build before hardware
timing. This combines executor ownership/cancellation, actual NAM graph
eligibility, and full-engine serial/parallel routing, recording, scratch-bound
and lifecycle checks. It opens no physical audio device or app window:

```powershell
build/OpenStudio_artefacts/Debug/OpenStudio.exe --realtime-track-self-test "<new evidence directory>/debug-contracts.json"
build/OpenStudio_artefacts/Release/OpenStudio.exe --realtime-track-self-test "<new evidence directory>/release-contracts.json"
```

The pending-worker fixtures hold an actual batch across callbacks. All queued
NAM owners, including completed lanes, must remain untouched until retirement;
unowned tracks must continue serially without dispatching another batch. The
six-track case adds an unrelated source/send/destination pair and checks its
monitoring sum and recorded pre-FX send mixture while the four NAM lanes retain
their raw recordings. This protects unrelated routing; a newly connected route
from a quarantined source cannot recover that source's unavailable signal.
Conversely, a newly published incoming send into a quarantined destination is
preserved in that destination's raw recording through the callback-owned
current send accumulator, without accessing its pending DSP buffers.

The qualified Release and final Debug builds completed with zero compiler warnings. Both
`output/review/multicore-20261022/contracts-release-qualified.json` and
`contracts-debug-final.json` report **pass** for all 12 executor checks, the
graph-eligibility suite and all 26 full-engine checks. Coverage includes stopped/playing send, sidechain and
output-route arithmetic in Float32/Hybrid64, retained-owner-only quarantine,
unrelated and newly added incoming-send recording, raw input continuity and
stop/lifecycle ownership. The corrected recording oracle explicitly accounts
for the real six-sample PDC delay rather than weakening sample tolerances.
This also verifies the functional fix for stopped live hardware input
overwriting an incoming-send mixture. Actual-device capacity remains separate.
The current Release and Debug render/export regressions each pass all **264**
checks with zero failures, including the explicit zero-device offline launch
contract. Their reports are
`20261023_005343_final-release-routing/render_export_regression_result.json`
and `20261023_010303_final-debug-routing/render_export_regression_result.json`
under the same evidence directory. Export correctness does not qualify the live deadline.
The final Debug runtime-safety run also passes all **344** checks with zero
failures (`runtime-safety-final/result.json` under that evidence directory).

These deterministic contracts do not certify real-device deadlines. For a
short, controlled live comparison, close other audio clients and stop builds,
browser capture and CPU-heavy tests. Keep each run in a new output directory:

```powershell
# Serial baseline: four independent inputs, two copies of each supplied preset.
build/OpenStudio_artefacts/Debug/OpenStudio.exe --nam-live-callback-probe Audient --guitar-preset "<Bestest preset path>" --bass-preset "<bass preset path>" --output-dir "<new serial evidence directory>" --probe-tracks 4 --probe-rate 44100 --probe-buffers 16 --probe-workers 0 --probe-warmup-seconds 3 --probe-seconds 10

# Same workload with automatic helpers and event-based wakeups.
build/OpenStudio_artefacts/Debug/OpenStudio.exe --nam-live-callback-probe Audient --guitar-preset "<Bestest preset path>" --bass-preset "<bass preset path>" --output-dir "<new parallel evidence directory>" --probe-tracks 4 --probe-rate 44100 --probe-buffers 16 --probe-workers -1 --probe-warmup-seconds 3 --probe-seconds 10

# Explicit recording check; writes synthetic raw inputs into this evidence directory.
build/OpenStudio_artefacts/Debug/OpenStudio.exe --nam-live-callback-probe Audient --guitar-preset "<Bestest preset path>" --bass-preset "<bass preset path>" --output-dir "<new recording evidence directory>" --probe-tracks 4 --probe-rate 48000 --probe-buffers 16 --probe-workers -1 --probe-recording --probe-warmup-seconds 3 --probe-seconds 10
```

Repeat with the other recovered bass preset and the Release executable. The
probe alternates independent guitar/bass processor states on separate
synthetic mono channels, even when the physical interface has only two inputs.
Physical input pointers are never read and physical outputs remain silent.
Guitar Distortion is enabled; all other requested stage enables, model/IR
identities, the requested oversampling, input peaks and executed NAM frames are checked.
It restores the inactive driver's observed rate/preferred buffer and verifies
saved settings are byte-identical. It never saves source presets.

`--probe-tracks` accepts 1-64 for the harness; this is a probe bound, not a DAW
track limit. `--probe-rate` accepts 44100, 48000, 88200, 96000, 176400 or 192000;
the driver must actually accept the request. `--probe-buffers` accepts a comma
list, `--probe-workers 0` selects serial and `-1` selects automatic helpers.
`--probe-oversampling` accepts 2, 4 or 8 and defaults to 4. This applies to the
native Precision Drive and Distortion stages; it does not change NAM model or
Fuzz quality. Record the selected factor with every workload comparison. The
historical final matrices below used 4x throughout.
`--probe-worker-spin-us 500` is an opt-in comparison of bounded active polling;
zero is the default event-based policy. The allowed polling range is 0-2000
microseconds, and its CPU/power cost must be assessed separately.
`--probe-worker-grace-us` separately permits 0-2000 microseconds of diagnostic
recovery waiting after the nominal worker collection deadline. Its default,
including in the normal app, is zero. This can help distinguish immediate
cancellation/quarantine from slightly late completion; a nominal deadline miss
still increments the failure counter and fails capacity even if the worker
finishes within the grace. It adds no audio buffering and cannot turn a late
16-sample callback into a pass. Record the requested grace with every result.
Measurement duration is 1-1800 seconds, with 0-60 seconds warmup. Use 1/2/4/8/12 tracks as
targeted scaling points, not a full Cartesian sweep before the failing
four-track case is understood.

For recording, every resulting mono WAV must have the exact processed frame
count and rate, nonzero input, and sample parity with its independent synthetic
source within two PCM least-significant bits (2e-6 for floating-point files).
Warmup and measurement are both recorded. A valid raw file does not prove that
software monitoring avoided dropped work. For longer runs, timing memory is
bounded: all callbacks contribute to counts/histograms, while CSV holds at most
65,536 uniform samples plus the first 4,096 deadline misses. Histogram
percentiles are upper-bin bounds, not sorted exact percentiles.

Interpret the report fields separately:

- `processingIntegrity` gates requested state, nonzero finite execution,
  callback safety and requested recording checks. Top-level `success` and a
  zero exit code describe integrity/restoration, **not capacity**.
- `callbackDurationCapacityStatus` checks the measured outer engine duration.
  `workerCapacityStatus` checks per-case deltas across warmup and measurement
  for missed deadlines, cancelled/rejected jobs, rejected batches and quarantine.
  `engineCapacityStatus` fails for either kind of overload; returning early by
  dropping work cannot pass. Worker snapshots are captured before device stop,
  preserving actual helper/MMCSS and executed-job witnesses.
- `deviceCapacityStatus` is separate driver xrun readback. Audient's unsupported
  `-1` remains `not_asserted`; JUCE's manager count also includes host overruns.
  Arrival intervals and synthetic summed clipping remain `diagnostic_only`.
- The proxy times the full engine callback, including its telemetry tail, but
  excludes proxy preparation/inspection, JUCE/ASIO wrapper work and a WebView.
  Actual instrument routing, audible quality and full-app stability remain
  `not_asserted` until tested directly.

**Qualified Release measurements:**
`output/review/multicore-20261022/release-final-matrix-summary.json` summarizes
nine invocations and ten buffer cases on the inspected Ryzen 9 7900X/Audient
system. Every result identifies the same executable SHA-256,
`b100fdc94bd9868752750083dfe909dfafd2b2ce64ff2d41b318ac420de1ec1d`.
All configuration, processing-integrity, requested recording and
driver/settings-restoration checks **pass**. All ten strict engine-capacity
cases **fail**. Driver xrun readback is unsupported (`-1`) in every case and
remains **not_asserted**.

Each case uses 4x Drive oversampling and three seconds warmup. Non-recording
cases measure ten seconds; recording cases measure fifteen seconds. Bestest
with Distortion enabled alternates with Bass Clean unless Driven is named.
Automatic mode starts 11 MMCSS helpers; four-track batches use at most three,
while twelve-track batches can use all eleven. The default event-based policy
and zero recovery grace apply except in the two explicit diagnostic comparisons
below. Sixteen samples provide 333.3 us at 48 kHz or 362.8 us at 44.1 kHz;
eight samples at 44.1 kHz provide 181.4 us.

| Workload | Mean / p99 / max engine time (us) | Outer misses / measured callbacks | Worker misses / quarantined blocks |
| --- | --- | --- | --- |
| 4 tracks, 48 kHz / 16, serial | 338.2 / 550.8 / 1,006.3 | 6,106 / 30,000 | 0 / 0 |
| 4 tracks, 48 kHz / 16, automatic | 169.6 / 291.7 / 377.2 | 12 / 30,000 | 171 / 106 |
| 12 tracks, 48 kHz / 16, automatic | 186.6 / 313.8 / 483.9 | 28 / 30,000 | 387 / 355 |
| 12 tracks, 48 kHz / 16, 5 helpers | 227.1 / 424.5 / 659.3 | 2,656 / 30,000 | 11,264 / 11,736 |
| 4 recording tracks, Clean, 44.1 kHz / 16 | 189.1 / 311.8 / 418.3 | 11 / 41,344 | 93 / 52 |
| 4 recording tracks, Clean, 48 kHz / 16 | 168.8 / 289.1 / 456.3 | 25 / 45,000 | 206 / 125 |
| 4 recording tracks, Clean, 44.1 kHz / 8 | 123.6 / 171.5 / 413.8 | 503 / 82,687 | 5,807 / 6,010 |
| 4 recording tracks, Driven, 48 kHz / 16 | 129.1 / 204.4 / 386.5 | 4 / 45,000 | 12 / 4 |

Outer counts cover measurement only; worker/quarantine counts are per-case
deltas across warmup and measurement. These overlapping counters are not
additive. Callback averages include overload containment, so lower timings
cannot be interpreted as equivalent complete-work throughput when lanes were
skipped. The five-helper twelve-track case additionally cancelled 87 jobs;
the eight-sample recording case cancelled two. Scaling beyond four tracks is
demonstrated, but neither a lower helper count nor a low p99 met capacity.

The optional four-track/48 kHz/16-sample polling comparison
(`release-4-48000-spin500`) averages 160.0 us, with 13 outer misses, 92 worker
misses and 59 quarantined blocks. The 1,000 us recovery-grace comparison
(`release-4-48000-grace1000`) completes all 173 late batches without quarantine,
but records 99 outer misses and still fails its nominal worker deadline gate.
Neither experiment qualifies 16 samples or changes the app defaults: polling
and recovery grace remain off.

All four recording cases produce four valid files each: **16 mono PCM files
pass** exact frame-count/rate checks and full raw-input parity within two
16-bit LSBs. The 44.1 kHz/16 and /8 cases contain 793,808 and 793,800 frames per
file respectively; both 48 kHz cases contain 864,000. These include warmup.
No write failures are reported, despite monitoring capacity failures. Synthetic
master peaks exceed full scale in every case; summed headroom still needs
separate gain adjustment and is not evidence of physical output clipping,
because the probe keeps the device output silent.

**Final Debug measurements:**
`output/review/multicore-20261022/debug-final-matrix-summary.json` covers five
invocations and six buffer cases using executable SHA-256
`c69bf47111c1517ed140c6be47519da300a56d8dbf566e549fcdf6426bf4209b`.
Every case records all its armed tracks, uses 4x Drive oversampling, and passes
configuration, processing-integrity, recording and restoration checks. All six
strict engine-capacity cases **fail**; driver xrun readback remains
**not_asserted**. These are the Debug path used by `python build.py dev --run`,
without the visible UI or physical instrument signals.

| Recording workload | Mean / p99 / max engine time (us) | Outer misses / measured callbacks | Worker misses / quarantined blocks |
| --- | --- | --- | --- |
| 4 tracks, Clean, 48 kHz / 16, serial | 481.1 / 756.5 / 1,161.7 | 30,000 / 30,000 | 0 / 0 |
| 4 tracks, Clean, 48 kHz / 16, automatic | 205.9 / 324.2 / 554.5 | 147 / 45,000 | 1,081 / 728 |
| 4 tracks, Clean, 44.1 kHz / 16, automatic | 215.2 / 352.9 / 572.9 | 83 / 41,344 | 600 / 492 |
| 4 tracks, Clean, 48 kHz / 8, automatic | 84.5 / 209.0 / 386.5 | 11,288 / 90,000 | 45,338 / 54,767 |
| 12 tracks, Clean, 48 kHz / 16, automatic | 250.7 / 368.5 / 702.9 | 714 / 30,000 | 3,097 / 1,976 |
| 4 tracks, Driven, 48 kHz / 16, automatic | 192.5 / 286.5 / 435.9 | 10 / 45,000 | 120 / 84 |

All Debug runs use three seconds warmup and the default event-based policy
with zero recovery grace. The serial and twelve-track cases measure ten
seconds; the other cases measure fifteen. Worker columns again use **per-case
deltas**, including warmup, rather than lifetime totals carried over from a
previous buffer. In particular, the Debug eight-sample row is 45,338 worker
misses and 54,767 quarantined blocks; the corresponding Release 44.1 kHz row
above is 5,807 and 6,010. The Debug eight-sample mean of 84.5 us reflects
extensive skipped DSP during quarantine, not a successful speedup or usable
monitoring result; its 48 kHz device period is only 166.7 us.

All **32 Debug recording files pass**, with zero reported write failures and
full 16-bit PCM parity within two LSBs. Serial and twelve-track files contain
624,000 frames each; 44.1 kHz files contain 793,808; the other 48 kHz files
contain 864,000. Together with the Release cases, **48 files** pass recording
checks while monitoring capacity still fails. These bounded 13/18-second
recordings, including warmup, do not replace the required sustained test.

Earlier Debug experiments remain historical evidence: initial four-track
44.1 kHz means were 441.7 us serial and approximately 207 us parallel; the
earlier 48 kHz polling run averaged 191.6 us but still missed deadlines.
Those binaries predate the qualified mixed-graph/send-recording fixes and must
not be relabelled as current Release or mixed-graph capacity results.

The required follow-up is zero callback and worker failures, intact recording,
and controlled latency for at least 30 minutes per required four-track/16-sample
configuration in Debug and Release, followed by visible-app, physical-input
and exact-artifact listening checks. Treat eight samples separately. A low
average or p99 cannot waive a missed deadline; clipping needs gain correction
independently of scheduling. The NAM/Settings warnings now surface recent
executor failures even if the outer callback meter is low. Focused frontend
coverage is `audioPerformanceAdvisory.test.ts` plus `audioDeadlineStatus.test.ts`;
all 22 focused cases pass, keeping device xruns, callback overruns and worker
failures distinct. These UI-state tests do not assert real audio capacity.

A future, unimplemented diagnostic could choose one logical processor per
physical core using Microsoft's
[topology query](https://learn.microsoft.com/en-us/windows/desktop/api/sysinfoapi/nf-sysinfoapi-getlogicalprocessorinformationex)
and apply optional worker-only
[ideal-processor hints](https://learn.microsoft.com/en-us/windows/win32/api/processthreadsapi/nf-processthreadsapi-setthreadidealprocessorex),
with unchanged affinity and callback placement. These are advisory preferences,
not reserved cores or proof of SMT separation; first repeat the current
four-track benchmark before introducing another scheduling variable.

## Input and NAM frontend checks

Focused unit suites include `singleKeyTransportShortcuts`, `pianoRollNoteDrag`,
`timelineRulerDrag`, `timelineGroupCopy`, `trackCopyPlanning`,
`atomicShortcutMutations` and `namOctaverFuzz`, alongside shortcut/profile,
preset/Compare and gesture tests. Cover held/repeated Record, text-entry
protection, absolute-zero seek, effective scopes/overrides, exact MIDI axis
constraints, selected-group offsets, atomic Undo/Redo and old-state fuzz-off
defaults. Browser coverage must exercise the real App's
`.workspace-sticky-ruler`; the optional internal Timeline ruler is a different
surface and cannot establish the visible ruler's behavior.

Browser checks use trusted pointer/keyboard events with production components
and store, checking ruler directions/axis locking/cancellation, audio/MIDI copy
previews, track-copy placement, pedal geometry, focus and accessible controls.
Native bridge I/O in browser fixtures is mocked; those results are not audio or
embedded-WebView boot evidence. From `frontend`, run:

```powershell
npm run test:e2e:types
npm run test:e2e -- timeline-controls.spec.ts editor-gesture-regressions.spec.ts
```

The Playwright configuration starts its own Vite server. These migrated suites
use typed helpers in `frontend/e2e/support/`; no standalone browser script or
pre-running server is needed. Public behavior and profile-dependent ruler actions are described in
[input profiles](input-profiles.md#mouse-and-wheel-safety).

The PR #35 Ubuntu trace at `be48dfc1` failed in the ruler fixture's asynchronous
module bootstrap with `Resulting promise was garbage collected`, before any
ruler interaction. It showed one successful document load, no Vite reconnect or
reload, and the fixture's seeded track already rendered. The fixture now uses
App's exact store URL in a document-owned module script, followed by synchronous
setup, as the recording fixture already does. This corrects test lifetime
ownership; all ruler assertions and timeouts remain unchanged. It does not
establish the cause of the separate packaged AppImage lifecycle exit 2.

Recording zoom coverage is in `recordingWaveformPreview.test.ts` and
`e2e/recording-zoom.spec.ts`. The browser fixture seeds two takes at 556 seconds,
holds the serial preview response, and exercises the visible ruler in both
vertical directions, horizontal range selection, scrolling, automatic-follow
preferences and Stop. Stationary held drags must retain their anchor from
the initial press, including the pending interval before axis selection, until
mouseup, pointer cancellation or loss of window focus. Capture the baseline
at the actual press and end observation with release; automatic follow
outside the held gesture is permitted and must resume after termination.
Separate synthetic
same-task wheel checks verify zoom-then-pan ordering on the ruler and timeline.
It checks one outstanding peak request, bounded visible
windows, sample-aligned cached waveforms at the current zoom, atomic cursor
anchoring and rejection of stale completions after Stop. Run from `frontend`:

```powershell
npm run test:e2e -- recording-zoom.spec.ts timeline-controls.spec.ts input-profile-wheel.spec.ts
```

The headless runtime safety suite also checks simultaneous preview/status
polling and two-track PCM recording at 8-, 16- and 64-sample blocks. These cases
verify exact file lengths/content, zero polling-induced writer-lock misses,
completed peak boundaries, bounded requests, delayed preview growth and safe
Stop/rollover ownership. Preview maintenance must continue when the timeline is
hidden or polling is suspended. Run with
`tools/run-runtime-safety-regression.ps1 -Configuration Debug -SkipCrashTests`.
These are deterministic `pass`/`fail` contracts, not callback deadline or ASIO
capacity measurements. The original live Audient recording/zoom freeze and
audible continuity remain `not_asserted` until a hardware retest; fixture timing
is `diagnostic_only`. Start/stop writer publication still uses the existing
audio-thread try-lock and is outside the zero-polling-contention guarantee.

## Click-only metronome shortcut

`frontend/src/__tests__/metronomeShortcut.test.ts` checks the dedicated
**Ctrl+Shift+Space** binding in all 19 keyboard profiles on Windows, Linux and
fallback platforms, and **Cmd+Shift+Space** on macOS. It covers exact modifiers,
repeat suppression, project-loading/pending gates, custom overrides/unbinding,
composition ownership and detached-window routing. Executing the action must
leave transport, recording, tracks and metronome Enable unchanged.

With a disposable app Vite browser session, run `playwright-cli run-code
--filename tools/check-metronome-hotkey.js`. The actual App dispatcher and
controls receive trusted keyboard input. Native acceptance is mocked: check
button/hotkey parity, settings open/closed, all profiles, focus, repeat,
remapping, unbinding, pending requests, failure feedback and Command Palette
discovery. These are `pass` UI contracts, not hardware/platform qualification.
Native metronome contracts remain covered by the separate headless suite below;
timing measurements are `diagnostic_only`, and listening quality is `not_asserted`.

## Metronome sounds

The metronome-only native suite uses `OPENSTUDIO_METRONOME_FIXTURES_ONLY=1`
with `OpenStudio.exe --automated-regression-headless --report <path>`. It opens
no audio device or app window. Alongside clock and practice checks, it covers
custom attack alignment at 8/44.1/48/96/192 kHz, anti-phase stereo, DC, silence,
clipping, invalid samples, slow attacks, multiple hits, distinct built-in sounds,
stable prepared-copy recall, source deletion and device-rate changes. Generated
prepared fixtures use the local app-data MetronomeSounds cache.

The real browser modal check is `playwright-cli run-code --filename
tools/check-metronome-sounds.js` after opening the Vite dev page. Native file I/O
is mocked; the actual store, modal and controls verify collapsed defaults,
keyboard expansion, selections, upload cancellation/rejection, cached-copy paths,
and geometry at 390/760/1440 px. Screenshots are saved under `output/playwright`.
Audio timbre, subjective timing and device latency still require audition.

For the cowbell comparison, run `tools/run-metronome-regression.ps1 -SkipBuild
-AuditionDirectory <absolute-output-folder>`. This exports `cowbell-before.wav`,
`cowbell-revised.wav`, and `cowbell-before-then-revised.wav` at 24-bit/48 kHz.
Each version plays two 4/4 bars at 120 BPM; the combined file separates them by
one second. The revised WAV uses actual native callback output. The previous
approximation exists only in the audition fixture. The suite checks bounded
audio, 1 ms attack alignment, same-pitch accent gain and small-buffer parity;
`cowbellTimbre` remains `not_asserted` until the user auditions that artifact.

OpenStudio separates deterministic engineering evidence from listening
judgment. Every result must be reported as:

- `pass` — a deterministic requirement succeeded.
- `fail` — a deterministic requirement failed.
- `diagnostic_only` — useful measurement that is not a release guarantee.
- `not_asserted` — requires a person to audition or inspect the exact build.

## Fast release checks

For metronome small-buffer and click-only clock regressions, run
`tools/run-metronome-regression.ps1 -Configuration Debug -SkipBuild` (and repeat
with `Release` after its build). This dedicated fixture runs before audio-device
creation, produces JSON under `output/review/metronome-*`, and never opens an app
window. Timing measurements are `diagnostic_only`; the user's live two-plugin
ASIO crackling remains `not_asserted`. Behavior and remaining live qualification
are documented in [runtime-hardening.md#metronome-practice-contract](runtime-hardening.md#metronome-practice-contract).

From `frontend/`:

```bash
npm test
npx tsc --noEmit
npm run build
npm run test:e2e
```

For the clip click/drag regression, start `npm run dev` in `frontend/`, then
run these commands from the repository root (requires Node/npm and Chromium):

```powershell
npx --yes --package @playwright/cli playwright-cli -s=clip-pointer open http://127.0.0.1:5183
npx --yes --package @playwright/cli playwright-cli -s=clip-pointer run-code --filename tools/check-timeline-clip-pointer.js
npx --yes --package @playwright/cli playwright-cli -s=clip-pointer close
```

The real Timeline/store fixture checks off-grid audio and MIDI clicks, pointer
jitter, edge clicks, modifier selection, double-clicks, snap modes, moves,
copies, trims, multi-selection, undo/redo, ruler coordinates, outside release,
and cancellation. Backend calls are mocked; audio-device recording and native
WebView behavior require separate app qualification. Stop the dev server after
the check.

For playhead zoom regressions, use the same CLI workflow with
`tools/check-playhead-zoom.js` as the `--filename`. Its real Playhead/React/Konva
fixture checks stopped pointer-anchored zoom up to 1000 pixels per second,
zoom-only visibility changes, viewport edges, resizing, seeks, and transport
updates with follow scrolling. It asserts both Konva geometry/visibility and
the painted canvas pixels, and saves a screenshot under `output/playwright/`.

From the repository root:

```powershell
cmake --build build --config Debug
powershell -ExecutionPolicy Bypass -File tools/run-clean-guitar-headless-regression.ps1 -SkipBuild
powershell -ExecutionPolicy Bypass -File tools/run-nam-rack-di-headless-regression.ps1 -SkipBuild
powershell -ExecutionPolicy Bypass -File tools/run-nam-rack-headless-regression.ps1 -SkipBuild
```

The full NAM Rack matrix defaults to a 360-second timeout. It currently takes
about three minutes in a Debug build; use `-TimeoutSeconds` only when a slower
CI runner needs additional margin, not to conceal a hung regression.

Before a release:

```powershell
cmake --build build --config Release
python build.py prod --version 0.1.02
```

The three PowerShell regressions are intentionally headless. They must not open
an OpenStudio window. `tools/nam-rack-visual-harness.mjs` is retained for
targeted browser/layout capture; generated screenshots and reports are ignored.

## Runtime safety and recovery

Detached pitch checks are documented in
[desktop and recording acceptance](#desktop-and-recording-acceptance).
`frontend/e2e/detached-pitch.spec.ts` runs the main owner and detached proxy in
separate pages, including history, docking, canvas/UUID fallbacks and isolation
of a secondary UI failure. Native lifecycle checks additionally require actual
analysis, relative pitch editing, rendered-file publication and Undo with the
main window minimized. Browser mocks do not qualify a native platform backend.

For focused synthetic recording interruption/file-finalization checks, set
`OPENSTUDIO_RECORDING_FIXTURES_ONLY=1` when launching the current executable with
`--automated-regression-headless --report <absolute-json-path>`. Remove that
variable before requesting the broad regression suite. Physical microphone
capture uses `tools/evaluate-recording-qualification.py` with before/after
telemetry and the original PCM WAV; synthetic tests cannot establish microphone
routing, clock drift or listening quality.

`tools/run-runtime-safety-regression.ps1` runs isolated contract, interrupted
recovery, owned-worker, recording-write fault, crash and hang fixtures. Use
`-Configuration Debug`, `Release` or `ASan`; `-SkipBuild` requires a current
binary. It checks child exit codes as well as reports, and never intentionally
crashes an existing app or fills/disconnects the user's disk. ASan is a dedicated
test configuration, not a production performance setting.

Run `tools/run-runtime-capacity-diagnostic.ps1 -Configuration Release` after
other build/test workloads stop. Its isolated 100-track EQ/compressor timings are
`diagnostic_only`, not full recording/mixing certification. Native WebView
readiness and close/reopen behavior use `tools/run-window-lifecycle-smoke.ps1`
  with the desired `-AppPath`; unlike the contract fixtures, it opens test windows.
  It also verifies that successful input/track/master/monitor FX removals close
  their detached built-in editors, failed removals keep them open, shifted slots
  cannot retain stale editors, unrelated editors remain open, and track deletion
  cancels a queued editor reopen.

Frontend recovery/AI behavior lives in `frontend/e2e/runtime-recovery-ui.spec.ts`,
`work-recovery-ui.spec.ts`, `plugin-isolation-ui.spec.ts` and
`ai-workflow-ui.spec.ts`, using explicit mocked bridge boundaries. Native
isolation transport, state, crash/hang, track-host bypass/PDC and retry tests use
`tools/run-isolated-plugin-regression.ps1 -Configuration Debug` (also Release/ASan).
The default is headless. `-ExerciseEditors` explicitly opts into visible native
windows and requires an idle desktop: concurrent clicks/typing invalidate its
foreground-switch assumptions. That focus check was deferred by the user.
`tools/run-render-export-headless-regression.ps1` also checks cancellation and
isolated pass-through render alignment. Neither fake plugins nor mock AI workers
qualify arbitrary third-party plugins or real model generation quality.
Pass `-ExternalPlugin '<catalog identifier or plugin path>'` to explicitly include
an installed vendor's Monitor/Master insertion, chain rebuild and track/input-FX
identity/state round trips. This stays headless and does not open vendor editors
or establish subjective sound quality; the default suite loads no real vendor.
Current evidence and remaining manual/lab gates are in
[Runtime safety and recovery](runtime-hardening.md).

## Frontend visual and interaction QA

Every resizable frontend surface must be checked at its supported compact,
normal, and large widths; at compact and normal heights; and at representative
HiDPI/Windows display scaling. The release gate is behavioral and geometric:

- no horizontal page overflow, accidental host gutter, clipped control, or
  overlapping visual/hit target;
- labels wrap or truncate deliberately, focus remains visible, and accessible
  names and pointer/keyboard targets remain intact;
- browser geometry and screenshot checks cover the rendered result, while
  interaction tests cover scrolling, focus, keyboard use, and control travel;
- `npx tsc --noEmit`, the frontend tests, the Vite production build, and the
  packaged Debug WebView assets all use the same current source.

Exact CSS text is not a visual oracle. Tests may enforce global architecture
rules such as the absence of runtime styles and `!important`, but layout
acceptance must inspect the real rendered surface.

## Audio signal-chain triage

Pitch, playback, and render artifacts must be localized before DSP tuning.

- Live: route resolution -> `PlaybackEngine` read/mix -> `TrackProcessor` ->
  sends/sidechain -> master/monitor FX -> gain/pan/mono -> meters -> device.
- Render: render `PlaybackEngine` snapshot -> `TrackProcessor` -> master FX and
  gain -> writer.

Set `OPENSTUDIO_AUDIO_CHAIN_DEBUG=1` to write a debug packet beside a render,
or set `OPENSTUDIO_AUDIO_CHAIN_DEBUG_DIR` to choose the directory. The packet
contains `render_chain_report.json`, `playback_output.wav`,
`track_post_processing.wav`, `master_pre_fx.wav`, `master_post_fx.wav`, and
`writer_input.wav`. `OPENSTUDIO_AUDIO_CHAIN_DEBUG_MAX_SEC` bounds capture time
and defaults to 12 seconds.

Find the first dirty stage: source/routing/read conversion when playback is
already dirty; processor state, bypass, default EQ/gain, and denormals when the
track/master stage first changes; alignment, format conversion, dither, block,
and tail handling when only writer input/output is dirty; callback deadlines,
resizes, lock misses, IPC/timer pressure, and preview cleanup when only live
playback is dirty. A clean render rules out WebView IPC and live-device
underruns as the render artifact's cause. Do not close a noise issue until the
first dirty stage is identified, deterministic checks pass, and the exact
artifact is auditioned.

## Reference-comparison capture protocol

Use the same 10-15 second dry DI for both systems, including sustained chords,
single notes, palm-muted transients, decay, and silence. Record the exact preset
and controls, sample rate, buffer, input peak, output loudness, and mono/stereo
route. Capture wet-only output where possible and loudness-match with LUFS/RMS
before judging tone. Test a real `L = guitar, R = silence` route separately
from duplicated stereo input so lane faults cannot hide.

Reference files are QA oracles only and production must never read or depend on
them. Change one audible issue per iteration. Spectral and level measurements
remain `diagnostic_only`; perceived similarity and transition quality remain
`not_asserted` until a person approves the exact artifacts.

## What automation may prove

- A1/A2 fixture loading and invalid-model rejection.
- Finite, bounded processing and expected relative pitch requests.
- Prepared model/IR swaps and stale-request rejection.
- Sample-rate conversion and callback-partition invariance.
- Fixed reported latency and dry-path alignment.
- Project, preset, A/B, order, calibration, and automation identity round trips.
- Preview Use/Cancel rollback.
- Multi-capture pack collapse/hydration, exact child identity (including
  URL-only/model-ID-zero cases), selection without publication, preview
  supersession, Use, replace, bypass, and unload state transitions.
- Missing-asset recovery and durable download identity.
- TONE3000 session-state transitions with deterministic mocks.
- Output-file creation and explicit render-route state.

CPU percentages, spectra, formant estimates, and fixture-specific deadline
measurements are `diagnostic_only`.

## Guitar/Bass instrument-profile release matrix

The automated gate must cover all of the following before merging:

1. Missing, legacy, out-of-range, NaN, and infinite profile state canonicalizes
   to Guitar; a valid Bass value survives project, user-preset, import/export,
   and Compare A/B round trips. The instrument selector is intentionally not a
   user-automatable parameter; separate DSP stress tests exercise live profile
   switches across callback boundaries.
2. Switching Guitar -> Bass -> Guitar does not change any stored visible value,
   model/capture path, cabinet IR path, calibration value, or explicit cutoff.
3. EQ Boost centres/labels, Octaver tracking, both nonlinear pedals, Amp wrapper
   and tone stack, Graphic EQ low band, modulation direct path, Delay repeat
   filtering, and non-legacy Reverb low decay exercise their intended profile
   mapping with finite bounded output.
4. The live switch is deterministic across fixed and uneven callback partitions,
   remains bounded at the exact transition samples, and latches one coherent
   profile for a complete audio callback during concurrent UI publication.
   Octaver coverage spans 44.1, 48, and 96 kHz.
5. Catalog and installed-library views filter only explicitly incompatible
   metadata, keep untagged/shared captures, and pin an already-active opposite-
   tagged capture without unloading or replacing it.
6. Changing away from an instrument-specific factory template clears only the
   stale template identity/baseline. Shared templates and user presets retain
   their normal dirty-state behavior.

The final musician audition uses clean Guitar and five-string Bass DI fixtures.
For each instrument, enable one stage at a time, then the complete chain; toggle
the profile during sustained notes, palm mutes, silence, modulation, Delay and
Reverb tails; load/change/remove, bypass/re-enable, and replace captures and IRs;
save and recall multiple presets; restart the app; and repeat at small and normal
device buffers. Record
the rack output while switching and inspect/listen for clicks, dropouts, stale
audio, DC steps, unexpected repeat/tail resurrection, and noise-floor changes.
Those listening outcomes remain `not_asserted` until a person approves the exact
release artifact.

## What automation may not prove

The following remain `not_asserted` until the user auditions the exact artifact:

- naturalness, realism, commercial-product sonic parity, or "better tone";
- pick response, palm-muted tightness, chord separation, sustain, or noise feel;
- click-free perception during power/model/cabinet changes;
- tuner feel on a real decaying guitar;
- chorus width, mono compatibility, delay feel, reverb density, or shimmer
  musicality;
- absence of real-device crackle across interfaces and drivers.

## TONE3000 first-user acceptance

`tools/tone-library-layout-browser-regression.js`, also run by
`frontend/e2e/ui-audit-regressions.spec.ts`, checks compact capture feedback after
keyboard collapse and after collapse/request completion in the same browser
task. Native `<details>` owns its open state; asynchronous capture feedback must
reveal the panel without a deferred toggle event hiding it again. The same
fixture retains responsive geometry, keyboard access and same-pack reopening
checks. Its catalog and account responses are mocked.

Run this with a clean OS user or after removing only OpenStudio's saved
TONE3000 session:

1. Install the release candidate and open the NAM Rack.
2. Select **Connect TONE3000**, read the introduction and choose **Continue**.
3. Check the browser opens the official picker and instructions remain visible in
   NAM Rack. Before signing in, click **×** in the provider toolbar. Expect a
   cancelled request. Retry and close the browser tab itself. Check that **Cancel
   request** followed by **Browse** opens a fresh request.
4. Sign in, then click **×** in TONE3000’s toolbar. Wait for **Connected to
   OpenStudio** and switch back manually. Verify the account connects, no tone
   was selected and no rack audio changed.
5. Choose **Browse**, select a tone and wait for the same confirmation. Switch
   back and check the selected pack opens without loading a capture. Repeat for
   amp, pedal and cabinet IR, including compact windows.
6. Search separately for A1 and A2; confirm combined results are bounded,
   paginated, attributed, and responsive to rate limits.
7. Open a tone pack that declares multiple captures. Confirm the pack appears
   once, its count is correct, and **View Captures** exposes every hydrated
   child with its architecture and RAW/CAB-embedded topology.
8. Select child A and confirm selection alone leaves the current audible model
   unchanged. Audition A, switch directly to audition child B, then Stop and
   confirm the complete pre-preview baseline returns.
9. Audition child A again and choose **Use**. Confirm the nameplate, exact child
   identity, source attribution, amp/cab topology, and saved metadata all refer
   to A rather than the pack sentinel or first child by accident.
10. Reopen the picker and Use child B to replace A. If B embeds a cabinet,
    confirm the external Cab is bypassed without deleting its prior IR; return
    to an amp-only child and confirm the normal Cab workflow resumes.
11. Bypass and re-enable the Amp slot without losing B, then Unload and confirm
    the slot is empty. Reload B, save the project/tone, restart OpenStudio, and
    confirm the exact child and enabled state restore.
12. Start another preview and Cancel it; confirm the restored state includes
    capture, Cab, power, and mix values. Repeat while a prior request is still
    preparing and confirm a stale completion cannot overwrite the newer choice.
13. Install one permitted cabinet IR and confirm it becomes audible only where
    the selected capture needs an external cabinet.
14. Force or wait for token refresh and repeat a search/download.
15. Delete one downloaded child asset, reopen the project, and verify Locate,
    Replace, Bypass, and supported Re-download recovery without disabling the
    rest of the rack.

The deterministic frontend/unit suite separately covers pack-sentinel/model-ID-zero
and URL-only child identities when the live catalog does not expose such a
record during the acceptance run.

Record the app version, OS, account state, model/IR IDs, result for each step,
and screenshots of any failure. Do not include tokens or the publishable key in
the report.

## Manual audio matrix

Use clean Guitar and five-string Bass DIs, the user's normal interface, and at
least one A1 and one A2 capture:

- 44.1, 48, and 96 kHz where the device supports them;
- 32, 64, 128, 256, and 512-sample buffers where stable;
- mono and stereo track paths;
- amp-only capture plus IR and full-rig capture with external Cab bypassed;
- each native pedal alone and representative combinations;
- selection-only, audition/stop, audition-to-audition, Use, model replacement,
  cabinet, preset, A/B, bypass/re-enable, unload, and missing-asset transitions;
- live playback and offline render of the same phrase.

Report objective invariants separately from the user's listening verdict.

## Optional AI-generation acceptance

When ACE-Step or Stable Audio generation changes, manually exercise ACE prompt
and lyrics generation plus variation, inpaint, and continuation; then exercise
Stable Audio setup/license acknowledgement, prompt generation, variation,
inpaint, and continuation with a valid local snapshot. Generated WAVs must
import at the intended positions, play, persist through save/reopen, and undo
as one user action. A missing optional model/runtime must not block base-app
startup.

## Menus, FX feedback and input integration

The repeatable real-component browser checks are
`tools/fx-menu-browser-regression.js`, `tools/field-test-browser-regression.js`
and `tools/input-profile-browser-regression.js`. Use disposable browser sessions.
Check nested template menus, multi-clip Copy/Delete/Undo, keyboard submenu access,
small-window bounds, loading feedback and stale asynchronous completions. A
source inventory of menu handlers does not prove every native command works.

Media Pool, LUFS, Phase Correlation and Free Item Positioning menu entries remain
unavailable until their implementations exist. Monitor FX picker dismissal must
work outside the picker, on blur, with Close Dialog, with the close button and
with a second + click; late insertion must not steal focus after dismissal.

For metronome practice, use `tools/run-metronome-regression.ps1`. Check fractional
BPM, meter changes, 8..512 and irregular blocks, gain ramps, rapid restart and
transport takeover. Practice alone must leave the playhead and recording state
unchanged. Timing is diagnostic only: passing generator tests does not prove that
an arbitrary low-buffer ASIO session or third-party plugin chain is crackle-free.
See [the runtime contract](runtime-hardening.md#metronome-practice-contract).


## Free-plugin processing and editor checks

The [plugin maintenance guide](free-plugins.md) records supported behavior, compatibility rules, reference sources and open calibration work. Build the current frontend and Debug binary before running:

```powershell
powershell -NoProfile -File tools/run-free-plugin-headless-regression.ps1
# A focused group does not count as a full-suite run:
powershell -NoProfile -File tools/run-free-plugin-headless-regression.ps1 -CaseName original-colour
powershell -NoProfile -File tools/run-free-plugin-headless-regression.ps1 -CaseName guitar-performance
powershell -NoProfile -File tools/run-free-plugin-headless-regression.ps1 -CaseName automation-registry
powershell -NoProfile -File tools/run-free-plugin-headless-regression.ps1 -CaseName mute-point-timing
powershell -NoProfile -File tools/run-free-plugin-headless-regression.ps1 -CaseName send-automation
powershell -NoProfile -File tools/run-free-plugin-headless-regression.ps1 -CaseName fallback-automation
powershell -NoProfile -File tools/run-free-plugin-headless-regression.ps1 -CaseName jsfx-automation
powershell -NoProfile -File tools/run-free-plugin-headless-regression.ps1 -CaseName clap-automation
powershell -NoProfile -File tools/run-free-plugin-headless-regression.ps1 -CaseName stage-automation
```

For installed-vendor coverage, set `OPENSTUDIO_FX_REGRESSION_PLUGIN` to an absolute
VST3 path, run the focused `vendor-automation` case, then remove the variable.
The current AmpliTube 5 check covers its exposed slots, not assignments for every
internal amp/pedal control.

`tools/fx-chain-drag-browser-regression.js` and
`tools/free-plugin-automation-browser-regression.js` run through playwright-cli
`run-code --filename` on a disposable Vite browser session. The latter requires
the `editor-schemas` export saved as
`output/review/fx-automation/native-editor-schemas-current.json`, temporarily served
on port 5191. The editor runner also checks all dedicated editor hosts at 640, 820, 1040 and
1440 pixels for horizontal overflow and visible keyboard focus.
Both use fixture bridge data with production components/store;
they are not DSP evidence. `tools/native-plugin-automation-browser-regression.js`
instead runs on an open built-in editor in the task-owned native WebView2 CDP
session, with the main page's `nativeAutomationQA` binding to its actual
`useDAWStore` and `nativeBridge`. Use a project copy, disarm recording and mute live
output. It asserts held/released Touch and normalized points, not sound quality.
See [automation and plugin state](automation-host-review.md#qualification-limits)
for current contracts and unresolved native qualification. Frontend tests must
delay bridge responses across project replacement, newer transport requests and
concurrent send gestures. Include rejected routing, lane restoration and Undo/Redo
in `sendAutomation`, `pluginOutputRouting`, `stageFXAutomation` and
`transportUpdateOrdering`; a passing UI fixture does not clear a native audio
failure.

The runner opens neither an app window nor an audio device. `Source/FreePluginRegression.cpp` registers the current cases; do not keep an obsolete group count as an execution contract. Missing legacy fixtures fail closed. The source-owned `.state` files under `tests/fixtures/free-plugins/legacy/` are compatibility inputs, not disposable generated artifacts.

### Standalone Reverb qualification

The [maintenance guide](free-plugins.md#standalone-reverb-state-and-processing)
owns implementation and compatibility decisions; the manual owns controls.
The native runner is headless. Use Debug for callback heap instrumentation and
optimized Release for long captures/timing. A selected group is not a full-suite
run, and finite output is not a sound-quality verdict.

| Cases | Contract or diagnostic scope |
| --- | --- |
| `reverb-output`, `reverb-retirement`, `reverb-factory` | Final gain, bounded tank suspension, complete factory state/response and historical preset identity. Host/export tests additionally cover portable state, disk-preset priority, recall, Mix Lock and mutation guards. |
| `reverb-corrected-controls`, `reverb-return-level`, `reverb-return-ir-crossfade` | All 41 dedicated Wet/Dry ramps, interrupted edits, auxiliary IR outputs, Spatial extremes, append-only compatibility, all fixed wet gains and independent 50 ms kernel-fade reference. Debug measures callback allocations/frees. |
| `reverb-compatibility-sleep`, `reverb-settled-taps`, `reverb-sparse-diffusion`, `reverb-refinement-state` | Masked-engine suspension, Original/Refined reads, feedforward diffusion, four rates, irregular blocks, live changes and old-state migration. |
| `reverb-voice-options`, `reverb-shimmer-scheduling`, `reverb-shimmer-performance` | Old/invalid scheduling/body defaults, Vowel linearity, prior-adapter/reset parity, warmup/cancellation, stale-return exclusion and combined route/pitch/engine/Hold automation. |
| `reverb-extended`, `reverb-extended-heap` | Opt-in maximum finite tails and long Hold/release streams; separate bounded Debug heap probe. The long Release matrix can take about an hour. |
| `reverb-extended-nonlinear-tail`, `reverb-extended-hold-headroom` | Opt-in eight-envelope finite-tail bounds and explicit Infinite/Freeze/Return/Output headroom diagnostics; internal saturation is not instrumented. |
| `reverb-shimmer-instances`, `reverb-instances` | Release-only callback timing diagnostics. Finite output and deadline misses are reported separately; neither proves device dropout behavior. |

For Shimmer timing, task-local `OPENSTUDIO_SHIMMER_BENCH_RATE` and
`OPENSTUDIO_SHIMMER_BENCH_BLOCK` select rate/buffer;
`OPENSTUDIO_SHIMMER_BENCH_SPREAD_ONLY=1` selects 18 steady Spread cases without
transition/preparation profiling. Each Release case records 2,048 observations
after warmup. Set variables only in the child test process and stop other builds,
renders, browser tests and benchmarks before capture. Aggregate a retained
four-rate/two-buffer matrix with `python tools/analyze_shimmer_performance.py`.

#### Reproducible response and listening exports

Generated reports/audio belong under ignored `output/`; reference audio is
never a production dependency. Local recorded fixtures, the user's saved guitar
project and historical before-renders are optional QA prerequisites, not assets
available in a clean checkout. Do not silently substitute another source.

```powershell
# Original-return impulse responses; use reverb-audit-calibrated for new trims.
powershell -NoProfile -File tools/run-free-plugin-headless-regression.ps1 -AppPath build/OpenStudio_artefacts/Release/OpenStudio.exe -CaseName reverb-audit -ReportPath output/reverb-audit/all-modes-release.json
python tools/analyze_reverb_audit.py --report output/reverb-audit/all-modes-release.json --output-dir output/reverb-audit/analysis
python tools/analyze_reverb_audit.py --self-test

# Long band-decay and control/route response diagnostics.
powershell -NoProfile -File tools/run-free-plugin-headless-regression.ps1 -AppPath build/OpenStudio_artefacts/Release/OpenStudio.exe -CaseName reverb-correction-responses -ReportPath output/reverb-correction/long-responses.json
python tools/analyze_reverb_corrections.py --report output/reverb-correction/long-responses.json

# Native mixed levels on three generated materials.
powershell -NoProfile -File tools/run-free-plugin-headless-regression.ps1 -AppPath build/OpenStudio_artefacts/Release/OpenStudio.exe -CaseName reverb-balance -ReportPath output/reverb-balance/native-release.json
python tools/prepare_reverb_balance.py --result output/reverb-balance/native-release.json --output output/reverb-balance

# All authored voices on three generated and four local recorded materials.
python tools/prepare_reverb_recorded_fixtures.py
powershell -NoProfile -File tools/run-free-plugin-headless-regression.ps1 -AppPath build/OpenStudio_artefacts/Release/OpenStudio.exe -CaseName reverb-voiced-balance -ReportPath output/reverb-voiced-balance/native-release.json
python tools/prepare_reverb_voiced_balance.py --result output/reverb-voiced-balance/native-release.json --output output/reverb-voiced-balance

# Existing local single-track project through its saved NAM chain and Reverb.
powershell -NoProfile -File tools/run-free-plugin-headless-regression.ps1 -AppPath build/OpenStudio_artefacts/Release/OpenStudio.exe -CaseName reverb-shared-guitar-project -ReportPath output/reverb-shared-guitar-project/native-release.json
python tools/prepare_reverb_shared_guitar_project.py --report output/reverb-shared-guitar-project/native-release.json --output output/reverb-shared-guitar-project

# Explicitly RMS-matched wet-only character comparison, separate from mix levels.
powershell -NoProfile -File tools/run-free-plugin-headless-regression.ps1 -AppPath build/OpenStudio_artefacts/Release/OpenStudio.exe -CaseName reverb-listening -ReportPath output/reverb-listening/export.json
python tools/prepare_reverb_listening.py --report output/reverb-listening/export.json
```

Open each generated `index.html` for comparison. Balance players preserve native
WAV bytes/levels and exclusive playback. The voiced pack has **287 combinations
and 1,722 mixed WAVs**: 41 voices × seven materials × six variants (Wet0,
Original-return100 and Calibrated25/50/75/100), plus source files. Recorded guitar
phrases are arrangements of CC0 DI notes; the short bundled JUCE singing sample
has unverified performer/capture-chain and binary-recording credits and remains
local QA only. Neither establishes broad vocal or live-performance suitability.
The common 0.5 input gain and fixture-preparation gains are explicit provenance,
not output matching. Ten-second captures can truncate long tails.

The shared-project case requires `test projects/test guitar 1.osproj` and its
referenced recording/NAM model, with the audited single-track routing. Actual
PlaybackEngine/TrackProcessor process saved mono input routing and complete NAM
state; Reverb consumes the same cached native signal before final upstream
latency compensation. NAM's own reverb must be disabled. Source gain is one,
the two-bar quiet lead-in stays, and the fixed ten-second listening tail may
truncate long decays. This does not test the complete AudioEngine/device graph.
The player derives project/source hashes and timing from the native report and
source-timeline capture, without requiring a pre-existing provenance sidecar. It applies one labelled
monitor trim across current/optional `--before-pack` comparisons; WAVs are unchanged.
Wet residuals subtract each voice's own Wet-zero capture because Plate colour
and Positioned room's direct path can remain active there.

`OPENSTUDIO_REVERB_QA_OUTPUT` overrides the shared-project/voiced capture root;
`OPENSTUDIO_REVERB_QA_PROFILE_OUTPUT=1` retains authored Output trims instead
of diagnostic Output0. Shared-project `OPENSTUDIO_REVERB_QA_TYPE` selects a
single-type pilot (the full comparison requires all 41). Set these only in the
child process. `OPENSTUDIO_REVERB_QA_TRANSITIONS_ONLY=1` limits the long-response
matrix to five Hold/release/route/Spillover cases. Leave it unset for all 95.

Analysis requires NumPy/SoundFile, with SciPy for bandwise decay and guitar
spectra. `analyze_reverb_audit.py` provides independently checked energy,
arrival, band and pairwise descriptors. `analyze_reverb_corrections.py` fits
Schroeder -5..-25 dB energy decay after causal octave-band filtering;
`analyze_reverb_shared_guitar.py` and `analyze_reverb_voiced_balance.py` add
source-specific descriptors. Short capture quantiles are not RT60. Nonduplicate
hashes, RMS ratios, spectral distances and waveform correlations are
`diagnostic_only`, never perceived-distinctness or audibility gates.
The wet-only character player deliberately uses shared peak-safe whole-file
RMS targets per material; it cannot establish native mix balance or equal
perceived loudness.

### Other free-plugin signal qualification

The [Signal path contract](free-plugins.md#corrected-signal-paths) covers the
15 standalone non-Reverb processors. Use `audit-other-baseline`,
`dynamics-audit`, `audit-eq-phase-pitch`, `instrument-audit` and
`audit-modulation` for matrix/behavioral coverage; `audit-other-heap` requires
Windows Debug and instruments first-use and alternate-filter morph callbacks.
The `signal-repairs` group aggregates the six deterministic repair gates and is
included in the ordinary native suite. Windows Release CI also explicitly runs
`signal-repairs`, `reverb-shimmer-scheduling` and `reverb-voice-options`.
Individual repair gates are `signal-compatibility`, `signal-poles-midi`,
`signal-pitch-range`, `signal-transitions`, `signal-drum-release` and
`signal-pitch-fft-parity`. Inspect behavioral rows rather than treating capture
success as a sound-quality pass. `signal-pitch-performance` is a Release timing
diagnostic with explicit overrun counts.

The native host/export suite additionally checks old numeric snapshots,
full-state/factory recall for all nine Signal path processors and terminal drum
CC123 with automated maximum decay. Preserve frozen Legacy compatibility
fixtures; old failures under `output/free-plugin-repairs/audit-before` are
historical evidence, not the current expected verdict.

Opt-in `audit-shared-guitar` reuses the previously audited NAM-only source;
it does not capture a fresh AudioEngine/device route. Set child-process
`OPENSTUDIO_SIGNAL_AUDIT_OUTPUT` for another capture root and
`OPENSTUDIO_SIGNAL_AUDIT_LEGACY=1` for Legacy comparisons.
`analyze_free_plugin_audit.py --root <checkout> --directory <capture-root>
--baseline-report <shared-guitar-native-report.json>` checks provenance
and reports active-window guitar/modulation diagnostics. Its baseline defaults
to `<checkout>/output/reverb-shared-guitar-project/native-release.json`.
`analyze_free_plugin_repairs.py --root <repair-pack>` qualifies complete archived Legacy parity,
intended Piano/Guitar partial frequencies, velocity ordering, partitioning and
state/audio recall. Its optional `--baseline`, `--legacy`, `--corrected` and
`--output` arguments override individual paths; the default repair-pack root is
`output/free-plugin-repairs`. These analyzers require the declared source/archive packs;
missing coverage must fail rather than silently disappear.

### Design 03 production integration, 22 October 2026

The dedicated editors for all sixteen non-NAM processors, including Reverb's
Convolution view, now use the implemented Design 03 layouts. Shared Find opens
the owning control or workflow without changing processing modes; inactive
results explain applicability. Exact entry, fine adjustment, reset, Escape,
paired native gestures, complete-state A/B and Undo remain on the production
bridge/history path. Compact pages and wide overviews share parameter identity.
The manual and maintenance guide retain the feature map and operating contract.

The local, offline screenshot gallery is
`output/review/fx-design03-production/index.html`. Its 172 captures comprise
seventeen views at nine viewport/DPR profiles plus Chorus at 940x520 and Delay
at 1040x620, plus seventeen extra captures at 624x440 to conservatively allow
for native window chrome. Profiles cover 640x480, 1040x680, 1366x768, 1920x1080,
2560x1440 and 3840x2160, plus 4K equivalents at 125%, 150% and 200% scaling.
These are browser client dimensions; native window bounds include title bars
and frames. Contact sheets and representative full captures were visually
reviewed. All 153 matrix rows have zero measured horizontal-control or
knob-envelope violations. The extra 624x440 set also has no horizontal-control
overflow; dense sections remain scrollable. Detailed pages may scroll; this is not a claim that
every state fits vertically, nor evidence of OS-level or mixed-monitor DPI.

| Final integration check | Result and scope |
| --- | --- |
| Frontend production build and types | `pass`: `npm run build` and `npm run test:e2e:types`. Dependency notices cover 38 production packages. Vite still reports large chunks and ineffective dynamic imports of already statically imported modules; these are retained packaging/performance follow-ups, not TypeScript errors. |
| Frontend regression suite | `pass`: 2,929 tests in 248 files. The dependency refresh is limited to Vite 8.1.6 and Vitest 4.1.12, with Node types for the browser harness; `npm audit` reports zero vulnerabilities. |
| Production editor browser tests | `pass`: all 23 tests in the three `free-suite-*` specs. They exercise responsive geometry, parameter/history gestures, A/B copy, inactive-value retention, Find including portalled controls, precision tools and instrument navigation. Final edge cases cover disabling captured drags/focused drafts and preserving untouched numeric precision or external updates. The bridge records calls and does not process audio. |
| Reverb page navigation | `pass`: 292 page visits across all 41 machines at 640x480, with no page errors, horizontal-control overflow or parameter writes caused by navigation. This is page/layout coverage, not a full parameter-interaction or audio sweep. |
| Qualification tooling | `pass`: 37 Python tests and 57 subtests; one platform-specific test skipped. The run covers desktop/Linux qualification, Reverb QA tooling and NAM fuzz refinement tooling. |
| Final Debug and Release builds | `pass`: both CMake builds completed with zero compiler warnings. All 146 files in `frontend/dist` match both copied `webui` trees byte for byte; all 437 inspected native source files predate both binaries. |
| Final Release Reverb headroom | `pass`: all 16 bounded continuing-input fixtures, zero final guard hits and exact callback-partition parity. Indefinite accumulation and audible behavior remain `not_asserted`. |
| Final packaged Release lifecycle | `pass`: 99 checks, with all ten frontend documents reaching boot-ready and the Pitch-inclusive geometry contract passing. This normal-mode Windows 11 run proves explicit offline startup, no opened device, zero starts/callbacks and owned-process cleanup. It does not repeat the affected Windows 10 Repair scenario. |

Final Release SHA-256:
`cd32fe8ed3ef9329fbd8c8ad21b5da7935ca235efbdfa486da3116c0df0bc52e`.
The shared packaged frontend index hash is
`253f2fe44251f42316cdb5e7bd6b1ae5b5b2759ba7cff50f46848aee11b188a3`.
Final native provenance, headroom and lifecycle reports are under
`output/review/fx-design03-final-native-20261022/`. The fresh native editor
schemas match those used by the browser captures exactly. Earlier CPU,
184-check native-suite and 264-check export results retain the distinct measured
binary hashes in the implementation subsections below; do not relabel them as
measurements of this final build.

**Remaining acceptance:** multi-instance Shimmer and the most demanding Pitch
profiles still fail their strict zero-overrun targets, as quantified below.
Their timing improvements are `diagnostic_only`; hardware dropout behavior,
ASIO 8/16-frame use, commercial equivalence and subjective sound quality remain
`not_asserted`. Real MIDI/analysis/IR jobs are not established by mocked editor
tests. Windows 10 repair, native Linux/macOS and actual mixed-DPI behavior retain
their separate acceptance gates. Build warnings, these measured failures and
the unrun gates remain visible rather than being counted as completed work.

### Design 03 browser proposal, 22 October 2026

The superseded interactive proposal and its exact feature/geometry results remain
under ignored `output/fx-design-review/studio-v3/` (`index.html`,
`gallery.html` and adjacent scripts/results). It covered 136 default captures,
2,505 native descriptors,49 IR fields,174 workflows and 2,378 pure Reverb layout
scenarios. Its simulated controls, zero measured default overflow and fixture
interactions are **not production, native-audio or visual-approval evidence**.
Use the production integration results above and the
[maintenance gates](free-plugins.md#editor-maintenance-and-qualification)
for current editor changes; do not maintain a second prototype parameter state.

### Design 03 pre-implementation free-suite audit, 22 October 2026

This **historical baseline** is retained under
`output/review/fx-design03-dsp-20261022/`: `provenance.json`,
`qualification-summary.json`, `focused-runs.json`, `benchmark-runs.json`
and 143 rows in `timings.csv`. Release SHA-256:
`001ac638e789a2193526604e03b556449f43edf770b660d1655c6a7c2b6fa8fd`;
Debug: `bd45b6cad0503cf3941900a6870c3d92ad7a7096034151cf6fc67a2452133022`.
Subsequent [Reverb](#design-03-reverb-implementation-qualification-22-october-2026)
and [Pitch/Synth](#design-03-pitchsynth-implementation-qualification-22-october-2026)
results supersede only their named contracts, not every device or listening gate.

The baseline passed 181 ordinary native groups, focused dynamics/EQ/phase/Pitch,
24 Chorus tails, eight instrument variants and state/audio partition checks.
Debug measured zero callback CRT allocations/frees in 30 non-Reverb and 208
prepared Reverb cases; other allocators, setters and untested transitions were
excluded. Shimmer passed 103 scheduling,40 parity and 73 voice-option cases.
Exact assertion counts and captured WAVs remain in the indexed reports.

| Baseline capacity/headroom finding | Recorded result; later results are separate |
| --- | --- |
| Continuing-input calibrated Nonlinear Infinite,48 kHz stereo | **Headroom fail:** reaches the +/-4 final guard at 3.677229 s with 1,239,250 guarded sample positions. Freeze and Output-30 dB avoid that final guard; internal saturation/indefinite stability were not asserted. Later 16 bounded headroom fixtures pass. |
| Factory profiles and heavy-mode session | All 32 active/idle factory and 21 heavy profiles had zero observed misses. The eight-processor 48 kHz/128 session p 95/max were 587.4/904.6 us versus 2,666.7 us. This does not qualify all machines or maximum polyphony. |
| Corrected Pitch, four instances,192 kHz | **59/2/1 misses** at 32/64/128 frames; max 248.2/378.5/1,054.3 us against 166.7/333.3/666.7 us. Other tested Corrected profiles had zero; Legacy separately recorded 2,909 misses. |
| Shimmer 48 kHz/128,1/4/8 copies | Spread **0/0/39 misses**, Original **0/753/1,092**. Spread-eight worst p 95/max 2,143.3/3,770.8 us exceeds the 2,666.7 us budget. |
| Spread 192 kHz/64,1/4/8 copies | **0/5,089/10,970 misses**; worst p 95/max 170.5/262.4,853.3/1,249.5 and 1,544.6/2,380.2 us against 333.3 us. |
| Original↔Spread,192 kHz/128,one copy | **7/8 misses**, maxima 7,380.7/7,358.1 us against 666.7 us. Lower steady Spread cost does not qualify switching. |

Timing used quiet warmed in-process runs on Ryzen 9 7900 X, not hardware callbacks.
`overallPass` covered finite/state contracts; any deadline miss still fails the
workload's strict capacity target. Two old stress labels overstated coverage:
“Room to Shimmer” actually chose Spring (4), and 32 single-channel note-ons used
only 16 Synth slots. The corrected tests select Shimmer (5) and assert 32 rendering
voices across two channels; old rows cannot serve as those benchmarks.
Articulated Drums also intentionally ignores Legacy Kit/Tightness controls;
the editor now explains that while preserving their saved values.

The baseline render entry opened hardware before its test branch, so host/export
was deliberately not run. The corrected explicit-offline entry subsequently
passed 264 checks with zero device/start/callback witnesses. No baseline claim
covers ASIO 8/16, other CPUs/platforms, exhaustive controls or subjective sound.

**Effect-law coverage beyond finite extrema remains a maintenance gate:**

| Family | Meaningful checks retained | Still not established |
| --- | --- | --- |
| EQ/GEQ | Response/slopes, stereo/M-S, phase latency, dynamics/spectral/bank routes, amplitude homogeneity | Wider frequency/Q/gain/automation grids and audible ringing/usefulness |
| Gain Phase | Known delay/allpass/FIR offsets, confidence and declared tails | Real multitrack coherence and audible improvement |
| Compressor/Gate | Clean RMS curves, ratios 1/2/5 at four rates, knee/range/timing, detector listen and partition behavior | Full timing interactions, transient/chatter audition, commercial equivalence |
| Limiter | Independent reconstructed peaks, four rates/styles/oversampling, linking/release and synthetic loudness gates | Broadband/transient breadth, standards vectors and distortion/pumping audition |
| Preamp/Saturator | Unity/bypass, stepped response, headroom/DC/stereo, antiphase/topology transitions | Drive/bias maps, broadband alias/IMD and level-matched listening |
| Reverb/Convolution | IR matrix/state, timing/control/Hold/spillover and retained long responses | Every voice/control interaction, calibrated decay, indefinite accumulation and universal headroom |
| Delay/Chorus | Multi/Dual tap timing, tempo/voices/modes, phaser/ensemble and tails | Continuous feedback/motion/filter maps and audible parameter influence |
| Pitch Correct | Scale/Custom mapping, synthetic detection/response, sustained timing and latency | Voiced/unvoiced transitions, sibilance, attacks and naturalness on approved sources |
| Instruments | Oscillator/MIDI/articulation/pedal/choke, partials, velocity, state/partition and actual Synth 32-voice tests | Wider register/velocity/control grids, all maximum-polyphony envelopes and realism audition |

Reference behavior stays in [the maintenance guide](free-plugins.md#research-sources-and-decisions).
The manufacturer-linked [Pro-G tutorial](https://www.youtube.com/watch?v=ZtV3s6i-p4Y),
[Pro-L 2 tutorial](https://www.youtube.com/watch?v=oMJeWXtJODc) and
[BigSky Infinite/Freeze demonstration](https://www.youtube.com/watch?v=Qv9QWoHCFhQ)
provide audition context; only available descriptions and manufacturer documents
were inspected, not video audio/transcripts. Infinite must admit new excitation,
unlike Freeze: muting new input to avoid overload changes the function.

Reproduce with `tools/run-free-plugin-headless-regression.ps1`, selecting the
indexed case/report pair; omit `-CaseName` for the default suite. Timing groups
are `performance`, `performance-stress`, `signal-pitch-performance` and
`reverb-shimmer-instances`, using the documented child-only rate/block/Spread
variables and no competing builds/browser work. `OPENSTUDIO_SIGNAL_AUDIT_OUTPUT`
controls focused WAV exports. Scalar extrema tests never certify the entire
continuous parameter space or an audible commercial reference match.

### Design 03 Reverb implementation qualification, 22 October 2026

The subsequent implementation adds linked smooth write/readout budgets only to
continuing-input Infinite in Nonlinear, dispersive Spring and Rising. Freeze
and finite modes bypass those budgets. Shimmer retains the same spectral
window/hop and return delay: Spread divides each 64-sample group into eight-sample
work quanta while preserving its original ratio and silence decision; inactive
bank clearing is incremental before priming, warmup and crossfade. Clear skips
coefficient rebuilds when its sanitized settings and active state are unchanged.
No parameter IDs, serialized fields or declared latency changed.

Focused Windows Debug evidence is retained under
`output/review/fx-design03-reverb-implementation-20261022/`.
The second Debug executable SHA-256 is
`8a38059e527846023c0a863332c6bd3ce95d4f591fa66c43a0d0e5dd5da97611`.
Release SHA-256 is
`71b4cb485b4afbed4e891f7994abcd54e6b5ce2041fe7b12c1d4fd5213099a56`.

| Deterministic contract | Result |
| --- | --- |
| Shimmer signal/lifecycle | `pass`: 44 cases at 44.1/48/96/192 kHz, including exact previous-adapter parity after long silence, exact Original/Spread populated-history reset parity and interrupted route wakeup. Measured callback CRT allocations/frees: zero. |
| Shimmer scheduling | `pass`: 107 state, four-rate mono/stereo, partition, reset, interrupted-transition and dry-unity cases; zero measured callback CRT allocations/frees. |
| Hold input policy | `pass`: 25 cases including Nonlinear at four rates; Infinite accepts new input, Freeze rejects it, and finite release and stored identity remain intact. |
| Bounded Reverb heap/partition | `pass`: 208 prepared family/core/rate/channel Hold/release cases; exact zero partition error and zero callback CRT allocations/frees. Long hold stability is not asserted by this short probe. |
| Clear configuration cache | `pass`: response/partition tests plus unchanged-setting, change, retirement, reactivation and reset invalidation checks in the first Debug build. |
| Continuing-input Infinite headroom | `pass` in Release: all 16 x 73-second regular/irregular Spring/Nonlinear/Rising fixtures, including live Return changes. Zero final safety-clamp hits, measured reservoir writes below their guards, exact partition/state parity, and finite release. Previously failing calibrated Nonlinear Infinite now peaks at 0.75552; worst fixture peak is 0.97177 during a live Nonlinear Return change. Other internal states and indefinite accumulation remain `not_asserted`. |

The initial eight-sample adapter failed the long-silence parity oracle; its
retained `shimmer-parity-debug.json` is a rejected intermediate result. The
corrected grouped adapter passes with exact zero error in
`shimmer-parity-debug-v2.json`. No tolerance was relaxed. Later timing-harness
changes extend live-switch observations through the actual reset, prime, warmup
and fade plus a settled margin and assert the final target bank is settled;
they do not change production DSP. Subsequent source edits format the new budget
helper without changing arithmetic or processing order, remove unread telemetry,
and update Pitch editor window geometry. The hashes above identify the actual
measured binaries, not the final working-tree executable after those edits.
Hardware dropouts and audible quality remain `not_asserted`.

Fresh Release timings ran serially on the same Ryzen 9 7900X with browser
capture/test processes and dev servers stopped. Each steady row has 2,048
observations; there are six routing/input rows per mode and instance count.
The CPU values are `diagnostic_only`; zero-overrun verdicts apply only to these
measured workloads, not hardware-device safety.

| Workload | Current measured result |
| --- | --- |
| Spread, 48 kHz / 128 frames, 1 / 4 / 8 synchronized copies | Deadline misses **0 / 0 / 11**. Worst p95: 219 / 926 / 1,866 us; worst max: 547 / 1,418 / 3,110 us; budget 2,667 us. Eight-copy zero-overrun target remains `fail`; prior run had 39 misses, p95/max 2,143/3,771 us. |
| Original, 48 kHz / 128 frames, 1 / 4 / 8 copies | Misses **0 / 728 / 1,092**. The compatibility path retains its monolithic FFT work; four/eight-copy zero-overrun targets remain `fail`. |
| Spread, 192 kHz / 64 frames, 1 / 4 / 8 copies | Misses **0 / 5,497 / 11,824**. Worst p95: 149 / 703 / 1,446 us; max: 305 / 1,082 / 2,154 us; budget 333 us. Four/eight-copy targets remain `fail`: worst average cost is 436/916 us, already above budget. Reduced burst concentration does not reduce total work enough and increases the number of over-budget callbacks versus the previous run. |
| Complete live switches, one copy, 48 kHz / 128 frames | `pass` for the observed zero-overrun target in both directions; maxima 1,221/1,570 us versus 2,667 us. All eight rate/instance/direction transition rows reach the asserted settled target bank. |
| Complete live switches, one copy, 192 kHz / 128 frames | **`fail`**: eight misses in each direction; Original-to-Spread max 5,323 us and reverse max 6,853 us against 667 us. Both directions necessarily process the preserved Original bank during some phases. Eight-copy transitions also exceed budget. These longer observation windows supersede the incomplete earlier 230 ms window. |

The bounded clear removes whole-history clearing from one callback; exact
signal parity and finite warmup/fade are established. This does **not** establish
high-rate live-switch deadline safety or make an over-capacity serial session
fit its deadline. Further reductions require profiling the preserved spectral
work and an explicit compatibility/latency decision before changing Original;
do not silently reduce its window, hop, quality or saved-state identity.
Full rows, preparation diagnostics and executable provenance remain in
`shimmer-48000-128-release.json`, `shimmer-192000-64-release.json`,
`benchmark-runs.json`, and `release-provenance.json` in the same ignored folder.

Reproduce focused correctness with
`tools/run-free-plugin-headless-regression.ps1 -CaseName <case> -ReportPath <json>`:
`clear-reverb`, `reverb-shimmer-performance`, `reverb-shimmer-scheduling`,
`reverb-hold`, `reverb-extended-heap`, and `reverb-extended-hold-headroom`.
The last profile observes 16 x 73-second regular/irregular headroom fixtures,
including continuing excitation and live Original-to-Calibrated Return changes;
run it in Release for practical turnaround. Timing remains `diagnostic_only`;
use the existing `reverb-shimmer-instances` profile and child-only rate/block/
Spread variables, with builds and other native/browser workloads paused.

### Design 03 Pitch/Synth implementation qualification, 22 October 2026

The measured local Release evidence uses executable SHA-256
`71b4cb485b4afbed4e891f7994abcd54e6b5ce2041fe7b12c1d4fd5213099a56`
on an AMD Ryzen 9 7900X. Reports and binary provenance are retained under
`output/review/fx-implementation-20261022/pitch/`. Builds, browser sessions and
other test processes were stopped during the two timing profiles. This is the
measured binary identified above, not a hash of subsequent final-build changes.
Native correctness/export work ran separately afterward; neither is physical-device
qualification.

Pitch now mirrors its FIR history to avoid inner-loop wrap work, shares input
loads across adjacent YIN lags without changing either accumulation order,
caches unchanged mapper/formant calculations, and splits oversized direct
callbacks into prepared-capacity views. MIDI offsets, latency and bypass
ramps remain intact. Bypass deliberately keeps analysis and Stretch active so
reactivation retains the existing wet history; bypass CPU suspension is not
implemented. Synth caches note frequencies and unchanged bend, pan and envelope
coefficients while retaining per-sample MIDI/MPE smoothing and automation.

| Evidence | Result and scope |
| --- | --- |
| Detector and mapper arithmetic | `pass`: 12 rate/range detector cases compare against the retained scalar FIR/YIN oracle, with exact zero error at original publication positions and varied callback partitions. Mapper cache transitions also have exact zero error. |
| Pitch direct callback contracts | `pass`: eight Legacy/Corrected, 48/192 kHz, mono/stereo cases. Oversized/prepared output and MIDI offsets agree exactly; bypass emits exact delayed dry after its ramp, resumed wet agrees with the continuously active reference, latency is stable, extra channels clear and unprepared calls return silence. Debug callback probes measured zero allocations/frees. |
| Shared Signalsmith consumer | `pass`: current Release `signal-pitch-fft-parity` after the grouped-silence Reverb repair, plus pitch range, bounded-lag and sustained-Humanize cases. |
| Synth automation and MPE | `pass`: 16 Legacy/Corrected, 48/96 kHz, MIDI/MPE partition cases, with 32 actual rendering voices across two channels. Bend, pan, controller reset, note release and modulated envelope edits agree exactly at matching event positions. Existing destination regressions also pass. |
| Pre-cache Synth audio | `pass`: all 12 persisted default/sine WAVs, including four rates and low/high notes, have identical sample bytes to the earlier audit captures. `synth-wave-parity.json` records both hashes for every file. This is an arithmetic regression check, not a listening judgment. |
| Explicit offline render/export | `pass`: 264 native checks. `hardwareBefore` and `hardwareAfter` both record offline startup, no device, zero starts, callbacks and callback registrations. The headless runner rejects missing/nonzero evidence; ordinary hardware startup is unchanged. |
| Default native free-plugin suite | `pass`: all 184 checks on the same Release binary, including the new Pitch/Synth groups, legacy/state compatibility and the existing effect/instrument/host contracts. This suite does not establish listening quality or a device-safe CPU envelope. |

Quiet warmed callback timing remains `diagnostic_only`; a missed deadline is
`fail` for the tested workload, regardless of the harness's separate finite
output gate. Each Pitch row has 2,048 observations, while each Synth row has
1,024:

| Workload | Median / p99 / maximum, microseconds | Deadline, microseconds | Misses |
| --- | ---: | ---: | ---: |
| Corrected Pitch, four instances, 192 kHz / 32 | 18.3 / 169.2 / 226.3 | 166.7 | **25** |
| Corrected Pitch, four instances, 192 kHz / 64 | 49.1 / 233.8 / 289.6 | 333.3 | 0 |
| Corrected Pitch, four instances, 192 kHz / 128 | 110.4 / 301.1 / 374.1 | 666.7 | 0 |
| Synth, 32 voices on two channels, 48 kHz / 128 | 311.2 / 331.8 / 444.1 | 2,666.7 | 0 |
| Synth, 32 voices on two channels, 96 kHz / 64 | 151.8 / 163.4 / 185.5 | 666.7 | 0 |

All tested Corrected Pitch one-instance rows and four-instance 48/96 kHz rows
had zero misses in this run. The previous four-instance 192 kHz audit recorded
59/2/1 misses; the new 25/0/0 result does not establish a device-safe envelope.
Legacy remains selectable and separately misses deadlines. The stress fixture
now verifies actual voice counts; its earlier single-channel 32-note label
only exercised 16 Synth slots and is not a comparable 32-voice benchmark.
The corrected Room-to-Shimmer fixture selects Shimmer (5), rather than Spring
(4), and reports eight misses at 96 kHz/64. Do not retain the old mislabeled
case as evidence that this switch is safe.

Reproduce with `tools/run-free-plugin-headless-regression.ps1`, supplying the
explicit Release `-AppPath`, `-CaseName` and a separate `-ReportPath`. Focused
groups are `pitch-detector-parity`, `pitch-realtime-contracts`,
`synth-cached-work`, `pitch-cost-parity`, `signal-pitch-range`,
`signal-pitch-fft-parity`, `humanize-sustained` and `synth-destinations`.
Use `signal-pitch-performance` and `performance-stress` only with competing
workloads stopped. `instrument-audit` writes captures below the child process's
`OPENSTUDIO_SIGNAL_AUDIT_OUTPUT` root. Run
`tools/run-render-export-headless-regression.ps1 -Configuration Release -SkipBuild`
against the same verified binary for offline host integration. Audio quality,
ASIO crackling/dropouts and the user's exact interface settings remain
`not_asserted` until those paths and artifacts are auditioned.

### Retained audio qualification and limits

The following is **dated local evidence**, retained from October 11–12, 2026,
not a claim that the current working tree was benchmarked again. Timing is
`diagnostic_only`; measured deadline violations are `fail` for their tested
workload. Listening, physical-device/dropout behavior, other platforms and
exhaustive malformed-state/automation combinations remain `not_asserted`.

| Evidence | Result and scope |
| --- | --- |
| Corrected Reverb, October 12 | `pass`: 95 long/control responses, exact 48 kHz Legacy/Corrected static parity for eight types, 252 host/render checks and 287 six-variant material combinations. Reference guitar mixes retained about 3 dB sample-peak headroom with authored trims. Quieter material breadth does not qualify arbitrary-input headroom. |
| Shimmer scheduling, October 12 | `pass`: 40 focused voice/lifecycle cases, 103 Release / 107 Debug scheduling cases, zero measured Debug callback allocations/frees and all 41 archived Legacy impulse hashes. `fail`: strict byte equality of four Spread wet guitar files; Wet100 maximum sample difference 0.0000119805, relative RMS difference -110.87 dB (`diagnostic_only`, audibility `not_asserted`). |
| Infinite Hold, October 11 | Finite output, partition/state and release passed. **12 continuing-input Infinite rows reached the ±4 final clamp** (eight Nonlinear, one Spring, three Rising-space); none of 41 finite-tail rows did. The focused 48 kHz stereo Calibrated/Infinite maximum-Nonlinear case first clamped at 3.6772 s with Wet100/Dry0/Output0. Output -30 dB avoided that final clamp in this fixture; internal saturation was uninstrumented. This is not indefinitely unclipped Hold qualification. |
| Pitch Correct, October 12 | 2,048 warmed callbacks/profile. Tested 48 kHz one/four-instance profiles at 32/64/128 frames had zero misses. **96 kHz/32, four instances: 5 misses. 192 kHz/32 or64, one instance: one each; four instances: 57/10.** Both instance counts at 192 kHz/128 had zero in that run. The strict zero-overrun criterion fails for the listed workloads. |

The Hold source repeated every second at about 0.12 peak. Maximum Nonlinear
used 2 s Duration, 0.95 ordinary Feedback, 20 s Late decay and full Late level;
Infinite circulates at unity while admitting new excitation. Calibrated
Nonlinear adds 30 dB at wet readout, outside feedback. Reducing Output can
avoid the final clamp without proving that internal history stayed unsaturated.
The 41-voice corrected guitar comparison likewise does not establish universal
wet dominance: at Wet100/Dry70, 29 voices had wet RMS at least dry RMS and 12
did not. Those source-specific ratios are diagnostic, not perceived loudness.

The archived October 12 Shimmer performance capture used optimized Release on an AMD Ryzen 9
7900X with 2,048 observations per steady case and no concurrent builds/renders/
browsers. Its **144 Spread cases** cover Tank/Input/Both, 1/4/8 instances,
identical/different inputs, four rates and 64/128 frames; **49 cases contain
deadline misses**. The table aggregates three routes and both inputs
(**12,288 observations per cell**):

| Rate / frames | One instance misses | Four instances misses | Eight instances misses |
| --- | ---: | ---: | ---: |
| 44.1 kHz / 64 | 0 | 0 | 0 |
| 44.1 kHz / 128 | 0 | 0 | 6 |
| 48 kHz / 64 | 0 | 0 | 27 |
| 48 kHz / 128 | 0 | 0 | 8 |
| 96 kHz / 64 | 0 | 54 | 4,207 |
| 96 kHz / 128 | 0 | 2 | 4,149 |
| 192 kHz / 64 | 10 | 5,043 | 11,081 |
| 192 kHz / 128 | 2 | 4,497 | 12,271 |

All single-instance Tank/Input rows had zero observed misses; the single-instance
192 kHz misses were Both. At 48 kHz/128 with eight identical-input instances,
Input had zero misses while Both had four (budget 2.667 ms). At **192 kHz/128,
one instance**, live Original↔Spread switches still recorded **7/8 misses**,
with maxima **5.077/6.984 ms** against a **0.667 ms** budget. These final results
supersede the earlier correction benchmark's Input-eight-instance 31 misses;
do not present the old row as current. Hardware scheduling and isolated DSP
outliers were not separated, and no device-safe envelope is asserted.

Retained evidence roots are `output/reverb-correction`,
`output/reverb-shimmer-performance` (`timing-summary.json`,
`instances-release-v1.json` and `guitar-comparison.json`),
`output/reverb-completion` (`reverb-extended-release.json` and
`reverb-hold-headroom-release-final.json`) and `output/free-plugin-repairs`
(`final-signal-pitch-performance.json`, `waveform-qualification.json` and
`host-export`). These ignored artifacts may be unavailable to another checkout.
An audible issue needs exact-artifact audition; metrics alone do not close it.

Cover factory/legacy/non-default state, block/rate/channel variation, finite extremes, phase/latency/dry-wet and bypass, independent final-output reconstruction, IR portability/failure, hold/tail retirement, MIDI ordering/repeated notes/pedals/chase, voice allocation, instrument release bounds and realtime cost/allocation diagnostics. Scalar tests alone do not establish project, native-host or offline behavior.

For actual host/export integration, run `powershell -NoProfile -ExecutionPolicy Bypass -File tools/run-render-export-headless-regression.ps1`. This includes complete send publication, auxiliary outputs, processor preparation/PDC, full-state/factory/preset recall and actual exported release tails. Use the native lifecycle harness for real WebView boot/geometry/teardown. Browser fixtures separately establish layout, focus, gestures and callback pairing; mocked data is not audio evidence. Run the NAM headless suite after shared processor changes.

The opt-in native `-CaseName ten-hour-listening` retains its historical command name and produces deterministic source/settings/WAV artifacts. `python tools/create-free-suite-listening-preview.py --help` documents the local preview builder. Preview gain changes are recorded; original files remain unchanged. Listen to those exact artifacts before making a subjective claim. Fixtures and finite alias/peak tests do not prove commercial emulation, complete BS.1770/EBU conformance or arbitrary-input behavior.

Keep generated JSON, WAV, screenshots, hashes and failed/intermediate runs under ignored `output/`. Store lasting contracts in the maintenance guide and executable tests. The 3 October development baseline passed 2,480 frontend tests, 168 native groups and 233 host checks; current source still requires appropriately scoped checks after changes.

## October 24 0.1.06 release attempt

[Release run 40067513185](https://github.com/sdevil7th/OpenStudio/actions/runs/40067513185)
tested tag `v0.1.06` at `e0d9d41e7a2bfac7795a36f7f43c35e93d2561d5`.
This was a failed publication attempt, not a distributed application release.

- Windows: the actual installer passed installation, 99 normal-mode installed
  lifecycle checks and uninstall. The tested executable SHA-256 was
  `490ae61640acf6b3dc8586e1c1158110d00f2149228e3fca876facf0f2b4d08d`.
  The host was build 26100 with an elevated account and explicit offline
  operation. This does not qualify Windows 10 Repair, safe mode, a standard-user
  installation, previous-version upgrade or physical audio. The direct-download
  installer was unsigned; no code-signing certificate was configured.
- Linux: the installed Ubuntu 22.04 package passed 85 normal and 76 safe lifecycle
  checks, 264 render/export checks, 361 runtime-safety checks and 40 engine
  groups. The glibc 2.35 ABI audit passed. The finished AppImage passed launcher,
  85 lifecycle and 264 render checks under extract-and-run/Xvfb. These results
  do not establish physical audio, native Wayland or the original Arch/fish
  reporter's installation behavior.
- macOS: universal compilation, runtime validation and unsigned DMG construction
  passed. The mounted application exited successfully and its required native
  lifecycle report assertions passed, but the wrapper then rejected executable
  identity. Its lexical `GetFullPath` comparison did not account for parent
  aliases such as `/var` and `/private/var`. The complete packaged qualification
  therefore failed; do not count it as a macOS release pass.
- Store: read-only preflight confirmed the previous 0.1.05 submission is
  Published and the new package's effective publishing mode is Immediate.
  Failed macOS qualification skipped GitHub publication, Store submission and
  website dispatch. No 0.1.06 Store mutation occurred.

The wrapper correction compares POSIX filesystem identity with
`os.path.samefile`, using the Python 3 dependency already required by its owned
process supervisor. Different existing files, missing paths and case-distinct
files on a case-sensitive volume still fail. The report destination cannot
alias and replace the executable. Windows retains its existing normalization
and 8.3-path coverage without a new Python dependency. Parent-symlink and actual
macOS `/var` fixtures run before native compilation; packaged failure JSON and
adjacent logs are retained even when the qualification step fails.

Local Windows qualification of that correction ran 26 tests: 16 passed and 10
POSIX-only cases were skipped. An explicit Windows PowerShell 5.1 wrapper run
passed 13 cases with four POSIX-only skips. Native POSIX/macOS fixtures
subsequently passed in PR #33 on both macOS architectures; a new successful
packaged release run remains required. Evidence is retained
under ignored `output/review/release-0106/`; it does not change the separate
audio, installation and listening limits above.

The recovery branch's initial [PR #35 run](https://github.com/sdevil7th/OpenStudio/actions/runs/40074265576)
passed the installed Linux package's normal/safe, render, runtime and engine
checks, plus AppImage contents and ABI checks. Its separate Openbox AppImage
lifecycle process exited with code 2. The report was outside the uploaded
artifact directories, so that run cannot identify the failed native check;
do not classify it as a missing-assets failure or a passing lifecycle test.
`smoke-linux-appimage.py` now defaults to
`output/linux-appimage/window-manager-lifecycle.json`, inside the retained
artifact tree, and prints bounded, allowlisted failed-check/startup diagnostics.
Its adjacent application and startup logs are retained too. Fixtures cover the
actual default invocation, malformed reports, failure details and owned-process
cleanup. The [diagnostic run](https://github.com/sdevil7th/OpenStudio/actions/runs/40075858881)
then passed all 85 Openbox lifecycle checks and all ten frontend roles reached
ready, using the extracted AppImage executable. This does not identify the
earlier exit-2 cause. Its subsequent launcher suite stopped before launching
because the retained report made that suite's output directory nonempty.
Keep the window-manager report in the parent and run the launcher suite in
fresh `output/linux-appimage/launcher`; both remain inside the uploaded artifact
tree. The freshness guard must continue rejecting existing evidence, and
neither a passing Openbox check nor a composition fixture qualifies the final
launcher suite on its own.

## Desktop and recording acceptance

Build packaged assets before native UI qualification. `tools/run-window-lifecycle-smoke.ps1` forces the packaged frontend; a running Vite must not influence the result. Use `-AppPath` for the exact Debug, Release or installed executable being tested. On an idle interactive Windows desktop, explicitly opt into physical mouse input and repeated pitch windows:

```powershell
$env:OPENSTUDIO_WINDOW_INPUT = '1'
$env:OPENSTUDIO_WINDOW_CYCLES = '50'
./tools/run-window-lifecycle-smoke.ps1 -AppPath build/OpenStudio_artefacts/Debug/OpenStudio.exe -ReportPath "$PWD/output/review/windows.json" -TimeoutSeconds 600
Remove-Item Env:OPENSTUDIO_WINDOW_INPUT
Remove-Item Env:OPENSTUDIO_WINDOW_CYCLES
```

Record physical rectangles and DPI; verify title-bar movement, resize, minimize/restore, native close/reopen, main-window inactivity, target/project replacement and owner-loss checkpoint recovery. Repeat actual 100/125/150/200% scaling and monitor moves. A CSS viewport or direct native bounds setter does not prove OS gestures or mixed-DPI behavior. The 29 September build-tree Windows Release run passed 50 pitch reopen cycles; it did not qualify an installed artifact or other platforms. Later source changes require new relevant evidence.

Release gates install/test the Windows EXE, exercise the mounted macOS DMG and launch the Linux AppImage under Xvfb/Openbox. On Linux, runtime assets resolve beside the running ELF through `/proc/self/exe`, including AppImage launches; inherited `APPDIR` cannot redirect resource lookup. Xvfb/Openbox qualifies X11/XWayland, not native Wayland. Pipeline definitions alone are not executed platform results.

For Windows issue [#7](https://github.com/sdevil7th/OpenStudio/issues/7), detected WebView2/VC++ versions and a successful prerequisite self-test are insufficient: the original Windows 10 report already detected both runtimes. Qualify the current installed **Release** executable from a non-elevated process, with no dev server, in normal and safe modes, and repeat with an unusable inherited fixed-runtime folder. Run this only after building/installing an executable that supports the offline lifecycle flag:

```powershell
$exe = 'C:\Program Files\OpenStudio\OpenStudio.exe'
foreach ($mode in @('normal', 'safe')) {
    foreach ($stale in @($false, $true)) {
        $variant = if ($stale) { 'stale-runtime' } else { 'clean' }
        ./tools/run-window-lifecycle-smoke.ps1 -AppPath $exe -StartupMode $mode `
            -StaleRuntimeOverride:$stale -RequireStandardUser `
            -ReportPath "$PWD/output/review/windows-$mode-$variant.json"
    }
}
```

The wrapper refuses older binaries before launch and requires `--window-lifecycle-offline`: saved audio-device settings and hardware callback registration are skipped only for this explicit harness mode. The native report must prove no current audio device, zero device starts and zero callbacks; ordinary app startup is unchanged. Safe mode requires the recovery frontend in every detached browser role, including pitch, without claiming normal pitch editing. Normal mode retains the pitch edit/undo gates. Both require one ready document per main/detached browser through close/reopen cycles, packaged assets, and a configured/per-process WebView2 data path outside the install directory, including rejection of the install directory itself. Windows launches are suspended until assigned to an owned Job Object; cleanup terminates remaining owned descendants and requires the job to empty within five seconds, even after the app has exited. Cleanup failure makes qualification fail. Fixtures exercise both a surviving child after parent exit and a running parent, while preserving an unrelated process.

Stale-runtime injection changes only the child process environment and tests a **nonexistent inherited fixed-runtime folder**; parent values are restored after launch. It does not cover a corrupt or wrong-architecture runtime, asynchronous environment initialization failure, or the exact Windows 10 Repair report. No installer or runtime repair is run.

Keep each native report, adjacent startup log and `.qualification.json` together. The latter records executable path/hash/version, host OS, standard-user status and the injected path; it does not claim visual inspection, real audio qualification or Windows 10 coverage. Validate an existing artifact without launching an app with `-ValidateOnly -ReportPath <report> -StartupMode normal|safe`. Windows CI runs the four cases from its already staged non-writable bundle and runs cleanup/validation fixtures; an elevated CI identity with denied bundle writes does not substitute for a Windows 10/11 standard-user installed run. Missing, malformed, nonzero hardware or incomplete detached-window evidence must fail closed. The reported Windows 10 22H2/build 19045 environment and endpoint-policy/Controlled Folder Access behavior remain separate real-machine checks; a build-26300 Debug pass cannot close them.

To close the original report, test the installed candidate in Program Files on Windows 10 22H2/build 19045 using the same affected user and WebView profile: reproduce recovery, choose **Repair Dependencies**, restart, and repeat the normal/safe main-and-detached readiness matrix. Retain the exact installed executable hash plus startup and repair logs from before and after repair. A fresh-profile success is diagnostic and does not close a failure that persists in the original profile.

On 22 October, local build-26300 qualification passed all four Debug readiness cases, then repeated Debug normal/clean with the corrected Job Object launcher. A fresh local Release build passed all four cases with that final launcher from a staged, non-writable bundle under a non-elevated token: 99 checks in each normal case and 90 in each safe case, with 10 ready frontend documents per case and zero hardware device starts/callbacks. The write-denial probe passed and the original bundle ACL was restored afterward. The Release executable SHA-256 was `001ac638e789a2193526604e03b556449f43edf770b660d1655c6a7c2b6fa8fd`; this was a local qualification build, without replacing or launching the installed Program Files artifact. Debug and Release builds produced no compiler warnings. Both used the frontend built at `2026-10-22T05:42:38Z`, whose packaged index matched `frontend/dist` (`f1ca2a24e6a094b394fa5e9c373e75bd583e9aa5846a584a72bf95f8204b97fd`). All 15 qualification fixtures and the focused Release `dynamics-audit` passed, including its 64 active-unity headroom cases; audio quality remains `not_asserted`. Exact reports, binary/frontend hashes and cleanup evidence are indexed by `output/review/windows-startup-20261022/qualification-summary.json`; the incomplete earlier attempt is excluded. These results qualify the tested mechanisms on this host, not the exact Windows 10 Repair scenario.

For each physical recording configuration, start with 60 seconds then a 30-minute sustained capture. Exercise the actual interface (including supported ASIO small buffers), WASAPI USB/webcam input/output pairs, Core Audio permission/aggregate configurations and Linux's shipped audio backend. Save `getAudioDebugSnapshot()` immediately before and after the take plus the original PCM WAV:

```text
python tools/evaluate-recording-qualification.py --before before.json --after after.json --audio take.wav --seconds 60 --report qualification.json
```

The evaluator rejects missing/reset/unsupported counters as proof of a clean take. Record requested/accepted rate/channels/buffer, frames, drops, lock misses, disk errors, xruns when supported, and device events. Test privacy denial/regrant, unplug/reconnect, sleep/wake, endpoint changes and competing exclusive clients. Device loss must finalize the take once without silent input substitution.

Use a known loopback/acoustic source and periodic markers to measure drift; establish tolerances from the measurement setup first. Equal nominal input/output rates and a wall-clock timer are insufficient. Prefer OS-supported synchronization; a Windows adaptive FIFO/resampler would be separate implementation work. Physical microphone identity, clock drift and listening remain separate from synthetic recorder tests. Investigate route/render state first if live playback and exported audio disagree.


## Recording preparation and finalization (November 14, 2026)

Scope: the user requested recording preparation/finalization stall work while
keeping deadline qualification pending. No new timing matrix or hardware-device
capture was run. Implementation and remaining costs are described in
[the lifecycle follow-up](low-latency-review.md#recording-preparation-and-finalization--november-14-2026).

Final evidence: `output/review/recording-lifecycle-20261114/`.

- **pass:** Release and Debug CMake builds, with zero C++ warnings in the final
  `build-*-handoff.log` files. Frontend dependency notices, TypeScript and Vite
  build pass; Vite reports bundle-size, mixed-import and source-map advisories.
  All **172** packaged frontend files match `frontend/dist` in both builds.
- **pass:** **449** native render/export contract checks in each configuration,
  including **24** recording-start/lifecycle checks. See
  `20261114_152920_handoff-{release,debug}/`. Held preparation/finalization workers
  exercise UI message dispatch, cancellation, changed device/input/track identity,
  exact WAV data, MIDI sorting/export, loop replacement/cancellation, unconsumed
  result retention, Stop after a cleared transport flag, and owned shutdown.
  Those are deterministic contracts, not a native UI frame-rate measurement.
- **pass:** **498** Release and **499** Debug runtime checks. The final Release
  run also completes all **14** process/recovery/crash fixtures. Evidence:
  `output/review/runtime-Release-20261114-152920-c5febc/` and
  `output/review/runtime-Debug-20261114-152920-215b98/`.
- **pass:** **68** simulated device-interruption checks on the final Release
  binary (`device-release-final/`), including completed-take retrieval after
  asynchronous interrupted-recording finalization. This opens no physical audio
  device. An earlier Debug device run also passes all 68 checks.
- **pass:** **56** frontend transport/auto-stop/delayed-native-reply tests;
  website TypeScript check. The recording guide documents development behavior
  after the referenced app commit, not a shipped release.

- **pass:** final **130-second** device-free capture of source seconds 150–280
  from the previously shared `Dist-Gtr_05.wav`: all **6,240,000** frames match
  within PCM16 quantization, **3,178** waveform queries are valid, the preview
  grows past 120 seconds, and lock misses/FIFO overflows/write failures are zero.
  `source-capture/result.json` records the exact source/capture paths and frame
  comparison. **diagnostic_only:** this harness's wall-clock timings; they are
  not device-deadline or native scrolling evidence.

The first recovery run exposed an explicit-start-time regression: direct recorder
starts treated zero as a caller-supplied fallback and rejected an input origin of
17.25 seconds. Publication now preserves the distinction between an unset origin
and an explicit fallback; the final recovery runs pass the original assertion.
One intermediate Debug rerun still contained the pre-fix object because source
changed during that build. Object-symbol inspection confirmed this; dependencies
were forced to recompile before final acceptance. Earlier failed/intermediate
runs remain retained, not relabelled as passes.

Final executable SHA-256:

- Release: `BCE015236E53A04AE8A888A9A05F5D3DBAA3329D7B6A7448524928B886AA5BE4`
- Debug: `F4249446940CDD3325F31F984683E982B64A6915769234253F46B0720D1D4AB4`

`handoff-integrity.json` confirms that the shared project and saved audio-device
settings retain their pre-work hashes. **not_asserted:** physical storage/driver
continuity, native WebView scrolling/zooming during capture, electrical latency,
listening, vendor devices, and macOS/Linux behavior. **pending:** the existing
96 kHz/16-frame deadline qualification; earlier recorded failures are unchanged.

## Recording storage pressure and continuity (November 14, 2026)

Scope: the recording-only memory reserve, fair disk service, deferred checkpoints
and input-clock/take ownership guards described in the
[storage follow-up](low-latency-review.md#recording-storage-pressure-and-continuity--november-14-2026).
Deadline qualification remains **pending** at the user's request. No new deadline
matrix, physical audio device or native app window was opened for this follow-up.

Final evidence: `output/review/recording-storage-20261114/qualification.json`.

- **pass:** final Release and Debug CMake builds, with zero C++ warnings in
  `build-*-final.log`. Frontend dependency notices, TypeScript and Vite build
  pass; Vite retains bundle-size, mixed-import and source-map advisories. All
  **172** packaged frontend files match `frontend/dist` in both configurations.
- **pass:** **456** native render/export checks in each configuration, including
  the retained **24** recording-start/lifecycle contracts. Reports are under
  `20261114_165018_final-{release,debug}/`. New checks hold a write or flush while
  two tracks accumulate 3.25 seconds of PCM, verify resumed samples at
  44.1/48/96/192/384 kHz in mono/stereo, bound each service visit, defer due
  checkpoints under backlog, and verify admission/reservation lifetime.
- **pass:** **505** Release and **506** Debug runtime checks. The Release run
  also passes all **14** process/recovery/crash fixtures; Debug omits that
  separate fixture set. Reports: `output/review/runtime-Release-20261114-165018-3eb5aa/`
  and `output/review/runtime-Debug-20261114-165018-2049df/`. Native WAV fixtures
  verify budget rejection before file creation, draining/cancelled ownership,
  complete stereo PCM after stalled service, and overflow beyond the new reserve.
  A forced recorder lock miss preserves the accepted prefix, emits one input-gap
  warning and retains recovery discovery. Clamped latency display time remains
  continuous; a raw-clock rewind quarantines the take. Old and mid-publication
  callbacks cannot enter a replacement take.
- **pass:** **68** simulated device-interruption contracts on the final Release
  executable (`device-release/`), **56** frontend transport tests, and the website
  TypeScript check. These device fixtures open no physical interface.
- **pass:** **8** real-browser checks mounting the actual recording-warning
  component with simulated native events. Input-gap text/advice, keyboard focus
  and dismissal, 360 px layout, retained storage-warning text/destination advice
  and pointer dismissal pass. Evidence: `browser-{gap,storage}.log` and
  `output/playwright/recording-storage-20261114/input-gap.png`. This is component
  browser coverage, not the native WebView or assistive-technology qualification.
- **pass:** final **130-second** device-free capture of source seconds 150–280
  from the previously shared `Dist-Gtr_05.wav`, with the raw input-clock guard
  enabled. All **6,240,000** frames match within PCM16 quantization; **2,790**
  waveform queries are valid, preview growth past 120 seconds passes, and lock
  misses/FIFO overflows/write failures are zero. See `source-capture/result.json`.
  The destination is isolated test output, not the user's recording destination.
  **diagnostic_only:** all harness wall-clock timings; they do not qualify device
  deadlines or native scrolling performance.

Final executable SHA-256:

- Release: `0346FAB901CF19A40214AA0DBA5EF3730FB4EB6DDEED01DDA5CC03F69DF03B0C`
- Debug: `D6FA3CD2F769D599729FDC8512BE82519F46085277123C65BA4EB7627234BDDA`

`handoff-integrity.json` records frontend parity and unchanged shared-project and
saved audio-device hashes. The temporary browser fixture, browser and owned dev
server are removed/stopped; port 5183 is clear. Debug and packaged fallback assets
are current for `python build.py dev --run`; no pre-running server is required.

**not_asserted:** sustained physical destination/driver continuity, storage stalls
beyond available headroom, first/final-block and sample-exact loop capture,
native WebView scrolling/zooming, electrical latency, listening and macOS/Linux
behavior. The four-second reserve is finite; sustained inadequate disk throughput
can still exhaust it. **pending:** the existing 96 kHz/16-frame deadline gate.
Earlier shared-project losses and deadline failures remain part of the evidence.

## Streaming memory and read-ahead follow-up (November 14, 2026)

Scope: [bounded streaming admission and read-ahead](streaming-review.md#bounded-streaming-admission-and-read-ahead--november-14-2026).
The user kept deadline qualification pending. This follow-up opens no physical
audio device or native app window and runs no deadline matrix.

Final evidence is indexed by `output/review/streaming-capacity-20261114/qualification.json`.

- **pass:** Release and Debug CMake builds (`build-*-complete.log`), with zero
  C++ warnings. Frontend dependency notices, TypeScript and Vite build pass;
  bundle-size, mixed-import and source-map advisories remain. All **172** packaged
  frontend files match `frontend/dist` in both configurations. Website TypeScript
  and changed-document whitespace checks pass.
- **pass:** **63** streaming checks in each of three Release runs and one Debug
  run (`complete-release/`, `complete-debug/`). The real WAV and injected-reader
  fixtures cover the 128 MiB reservation ceiling, 257 referenced logical sources,
  distant automatic reload with exact PCM, upcoming-clip prefetch, independent
  cursors, overload warning/recovery, and reactivation by explicit control-side
  source preparation. Reservations include blocked retirement and pending opens.
  One held decoder leaves the other read-ahead lane usable. A held deferred open
  leaves document clear responsive and cannot republish its old source afterward.
  Existing decode sharing, resampling/EOF/seek, read failure, scratch, waveform LRU
  and offline-failure checks remain included.
- **pass:** **456** render/export checks in each configuration, including the
  retained recording lifecycle contracts, under
  `20261114_181923_complete-{release,debug}/`.
- **pass:** **505** Release runtime checks and all **14** process/recovery/crash
  fixture invocations. Evidence: `output/review/runtime-Release-20261114-181923-3cb89b/`.
  **38** device-free media-preview checks pass (`media-preview.json`).
- **pass:** all **5** pinned-JUCE patch tests, including pristine application,
  idempotence and refusal of unknown scheduler/header/source contexts before any
  partial write. JUCE remains pinned to 9.0.1.
- **pass:** **8** real-browser checks of the actual capacity-warning component
  with simulated native events: source count, retry advice, 360 px geometry,
  keyboard focus/dismissal, recurrence, automatic clearing and pointer dismissal.
  The wide 1440 px and narrow screenshots were inspected. Evidence:
  `browser-check.log` and `output/playwright/streaming-capacity-20261114/`.
  The temporary fixture's initial module-import error was corrected before these
  checks; it was not a production component failure.

One intermediate Release repeat failed a test that expected capacity pressure to
clear synchronously on clip removal. Retirement intentionally retains leases
until the decoder returns. The fixture now waits for bounded reclamation instead
of treating publication removal as memory release. That failed report remains in
`final-release/run-2.json`; the accepted repeats are in `complete-release/`.
Review also found that explicit preparation of a previously evicted descriptor
needed to reactivate it immediately, rather than waiting for the background
timer. The final source and fixture cover that case. Initial stopped-cursor
prefetch starts before the first Play callback.

Final executable SHA-256:

- Release: `09D3A27FAA5986367A964356F37C5A3447096AE316A680C75EC5FD50D15D7441`
- Debug: `E3D6B3D8DD60955ED76622E9029E56D500A6BCB840D5E07067950403EBC15152`

`handoff-integrity.json` confirms asset parity and unchanged shared-project and
saved audio-device hashes. The task-owned browser/server and temporary fixture
are closed/removed, and port 5183 is clear. The Debug app and packaged fallback
are current for `python build.py dev --run`; no pre-running server is required.

**diagnostic_only:** watchdog/callback/prime wall-clock observations in these
fixtures. **not_asserted:** physical-drive throughput, compressed/network/removable
storage under sustained recording, whole-application memory limits, multi-hour
native sessions, native scrolling, listening and macOS/Linux behavior. Both
read-ahead lanes or deferred-open slots can still be blocked by storage; safe
cancellation of arbitrary OS/codec calls remains separate work. **pending:** the
96 kHz/16-sample deadline qualification and earlier recorded failure evidence.

## Large-session scrolling follow-up (November 14, 2026)

Scope: current development checkout after `e989f7af0371e445be88fe5af112bf433fc7d640`,
with existing unrelated working-tree changes retained. Reviewed the existing
viewport/index/cache implementation before updating it. See the
[implementation and measured limits](large-session-performance.md#scrolling-follow-up--november-14-2026).
No audio callback/deadline qualification was attempted; the user's pending gate
is unchanged. Local evidence: `output/review/timeline-scrolling-20261114/`.

- **pass:** all **3,757** frontend tests across **297** files in
  `frontend-tests-final.json`. The first full run had one source-location
  assertion for the moved waveform renderer; the assertion now follows the new
  component boundary. The final complete run has zero failures.
- **pass:** **34** browser checks: 11 scrolling/interaction checks, six renderer
  geometry/pixel checks and the existing 17 meter/accessibility/retirement checks.
  Coverage includes stereo source offsets/sample rate, fades/gain, waveform reuse,
  selection and drag Undo, wheel axes, programmatic/native alignment, scroll-range
  clamping, document shrink, viewport-bounded one-hour spectral drawing, spectral
  scale controls, solid/dashed grid pixel parity, 1440/900/480 px meter geometry,
  keyboard access and rejection of retired waveform replies. Native calls and
  peak payloads are simulated. The browser fixture now clamps empty peak requests
  and covers two-hour sources; its initial ten-minute source was insufficient for
  the new one-hour clip probe.
- **pass:** dependency notices, TypeScript/Vite build, CMake Debug build with
  **zero C++ warnings**, and byte-for-byte parity for all **172** packaged UI
  files. Frontend chunk-size, dynamic-import and Tailwind sourcemap advisories
  remain recorded; they are not waived type errors. The corresponding website
  guide is marked development, retains the reviewed app commit, and its
  TypeScript check passes.
- **diagnostic_only:** the 256-track/32,768-clip fixture's spectral view drops
  from 12,162 to 223 shapes, with median/p95 next-frame time 112.6/216.8 ms before
  and 36.9/41.7 ms in the final run. Ordinary waveform horizontal scrolling is
  34.1/78.2 ms in the final run versus 35.5/48.5 ms initially: **general scrolling
  speed is not accepted as improved**. Vertical scrolling now moves both native
  controls and canvas, unlike the earlier canvas-only fixture, and measures
  37.1/46.5 ms. CPU samples and heap reduction after explicit collection remain
  diagnostic. `final-3.log` overlaps test execution and is excluded.
- **not_asserted:** packaged/native WebView performance, native playback/recording
  while scrolling, physical audio continuity, many unique media files, MIDI-heavy
  sessions, sustained memory growth, subjective audio and other platforms.
  The roadmap retains these gaps and further ordinary-scroll profiling.

`handoff-integrity.json` confirms unchanged shared-project and audio-device file
hashes, matching Debug UI assets and no listener on port 5183. The task's browser
and Vite server are stopped. `python build.py dev --run` needs no pre-running
server. **pending:** the separate 96 kHz/16-sample deadline qualification.

## Packaged waveform scrolling (November 14, 2026)

This follow-up uses the Windows Release executable and its packaged WebView2,
production React and real native stereo peaks. The arrangement is a frontend
fixture with 256 tracks, 32,768 trimmed clips and eight WAV paths at 1440×1000;
it does not instantiate a 256-track native playback graph. The explicit
`--ui-performance-review` mode opens no audio device. Native telemetry confirms
zero device starts and zero callbacks; those zeros are **not** an audio pass.

- **pass:** all **3,762 frontend tests in 298 files**, including shared selector
  identity/invalidation, command lookup reuse, bounded cropped source tiles and
  contiguous multi-tile assembly. Existing request-queue and document guards
  remain covered.
- **pass:** **14 packaged behavior checks** cover exact native stereo trim
  parity, keyboard fader/rename edits and Undo, retained focus, scrollbar resize
  and drag at 480/900/1440 px, clip selection, delayed native responses across
  actual project reset, four-request concurrency, fresh-document waveform
  publication and document shrink. Separate real horizontal/vertical wheel
  probes require movement and native/canvas offset agreement. No uncaught
  frontend errors occur in the accepted runs.
- **pass:** dependency notices, TypeScript/Vite build, Release and Debug CMake
  builds with **zero C++ warnings**, and byte-for-byte parity for **172** frontend
  files in both packaged copies. Existing frontend chunk-size/dynamic-import
  and Tailwind sourcemap advisories are retained in the build log. The website
  guide remains marked development and its TypeScript check passes.
- **diagnostic_only:** the clean baseline and accepted production profiles
  below include 48 direct updates per axis per pass. They do not include audio
  processing or qualify physical recording while scrolling.

| Packaged probe | Baseline (three passes) | Final (three passes) |
| --- | --- | --- |
| Horizontal median / p95 | 24.4–25.4 / 30.7 ms | 18.3–21.4 / 22.7–25.6 ms |
| Vertical median / p95 | 25.5–27.5 / 31.4–34.3 ms | 24.4–26.1 / 29.0–30.2 ms |
| Synchronous scroll dispatch median | 4.3–4.8 ms | 2.0 ms |
| Horizontal peak requests per pass | 231, 191, 192 | 96, 0, 0 |

Final direct-update horizontal warm passes are 18.4 and 18.3 ms; vertical
updates still exceed a 16.7 ms frame. Wheel RAF p95 is 16.8–16.9 ms in both
baseline and final runs, with actual scrolling verified. That sampling cadence
does not establish input-to-presentation latency or universal 60 fps. Remaining
CPU samples include React/Konva reconciliation, event updates and visible
geometry, with substantial browser work outside sampled JavaScript.

**not_asserted:** unique-media/MIDI-heavy capacity, long-duration memory,
physical playback/recording, installed/signed delivery, other platforms and
subjective audio. **pending:** the 96 kHz/16-sample deadline gate; it was not run.

Reproduce with `./tools/run-packaged-scrolling-review.ps1` after frontend and
Release builds. Evidence is in `output/review/packaged-scrolling-20261114/`:
`baseline-input/result.json` and `scroll.cpuprofile` are the unobscured baseline;
`final-accepted/` holds final timing, CPU samples, screenshot, native diagnostics
and behavior checks. `final-reuse/` is a second successful updated build run.
Earlier `baseline/` has a startup `pitchEditorSession` timeout and is excluded;
`baseline-clean/` and `baseline-wheel/` still had a recovery overlay, and the
latter's stationary wheel samples are invalid. The harness now waits for startup,
closes the reminder with **Later**, and fails if wheel input does not move the
timeline. No recovery items are restored or dismissed.

`frontend-tests.json`, `frontend-build-final.log`, `release-build-final.log`,
`debug-build.log`, `website-types.log` and `handoff-integrity.json` record the
remaining checks. The shared project and audio-device file hashes are unchanged.
The owned diagnostic app/browser tree is stopped, ports **5183/9337** are clear,
and `python build.py dev --run` needs no pre-running server. See the
[implementation and pending work](large-session-performance.md#packaged-waveform-scrolling--november-14-2026)
and [roadmap](roadmap.md#remaining-work-after-the-items-1-8-follow-up-review).

## Packaged vertical rendering (November 14, 2026)

Follow-up evidence lives in `output/review/vertical-scrolling-20261114/`.
The Windows Release executable is unchanged from the preceding UI diagnostic
(SHA-256 `9f8f8c1dde5e9fd4dab3308d2545d1ece850b50f3b9752e6ec13d1ebc872abb0`).
Before/after frontend entry assets are `index-DRWO3Svz.js` and
`index-CTa40L4Y.js`. The fixture still uses 256 tracks, 32,768 clips and eight real
stereo sources, with production React and native peaks. The viewport is
1440×1000 CSS pixels; Konva's captured canvas ratio is 1.5. No user project was
opened and no audio device or callback ran.

- **pass:** all **3,762 frontend tests in 298 files**; dependency notices,
  TypeScript/Vite build and CMake Release/Debug builds with **zero C++ warnings**.
  All **172** packaged UI files match `frontend/dist` in both configurations.
  Website documentation TypeScript validation and changed-file whitespace checks
  pass. Frontend bundle-size/dynamic-import/sourcemap advisories remain recorded.
- **pass:** **25 packaged interaction checks**, including the existing 14
  waveform/control/Undo/resize/retirement checks plus silent-meter sleep,
  offscreen focus retention, visible context menus, cross-pane drag preview,
  cancellation and sorting Undo, meter reveal/clipping, MIDI-input wake, audio
  precedence and renewed hidden subscriptions. Both wheel axes move and retain
  matching native track-control/canvas offsets. No uncaught frontend errors.
- **diagnostic_only:** `pointer-baseline/` and `final-accepted/` use the same
  pointer location over the timeline, three ordinary passes, and a separate
  instrumented sweep of 72 small steps followed by 72 row-sized steps. The
  baseline temporarily pairs the unchanged Release executable with the retained
  pre-change frontend, then restores current assets in `finally`. Its behavior
  checks are explicitly `not_run_timing_only`; final checks are required.

| Matched-pointer probe | Baseline | Final |
| --- | --- | --- |
| Vertical median, three passes | 20.6 / 18.8 / 18.8 ms | 16.7 / 16.5 / 16.5 ms |
| Vertical p95, three passes | 23.8 / 21.8 / 21.4 ms | 19.0 / 18.2 / 17.8 ms |
| Traced browser hit-test time | 432.5 ms | 8.2 ms |
| Traced total browser task time | 1.762 s | 1.392 s |
| Visibility intersection computation | 128.2 ms | 113.4 ms |
| Browser paint time | 291.7 ms | 292.3 ms |

The hit-test reduction is also reproduced within one process in
`isolation-experiment/` (426.6 → 7.4 ms). Paint cost itself is not accepted as
improved. Silent-meter sleep is established by zero meter paint calls during a
settled interval and successful wake/reveal checks; active meters retain their
drawing/decay cadence. Meter levels/MIDI/clipping in behavior checks are explicitly
injected display state, not hardware input. The native offline timer clears
synthetic clipping flags, so the fixture republishes its test values only during
those checks and stops afterward. `first-fix/` and `final-candidate/` failed that
initial one-shot clipping assertion and are excluded from behavior acceptance.

Earlier ordinary timing runs left the pointer at the recovery-dialog close
location and are not mixed with the final matched-pointer comparison. Browser
traces and layer instrumentation run separately from ordinary timings. Next-RAF
measurements, sampling profiles and wheel RAF cadence do not establish
input-to-presentation latency, universal 60 fps or audio headroom. Final slower
frames remain, and unique-source/MIDI-heavy and long-session capacity still need
qualification. **not_asserted:** physical playback/recording while scrolling,
installed/signed delivery, other platforms, sustained memory and listening.
**pending:** the separate 96 kHz/16-sample deadline qualification, which was not
run.

Reproduce the current checks with
`./tools/run-packaged-scrolling-review.ps1 -VerticalProfile` after frontend and
Release builds. `final-accepted/` contains timing, trace, CPU profile, native
diagnostics, screenshot and behavior results; `baseline-webui/` retains the old
UI assets. `frontend-tests.json`, `frontend-build-final.log`,
`release-build-final.log`, `debug-build.log`, `website-types.log` and
`handoff-integrity.json` record build and cleanup evidence. The shared project
and audio-device settings hashes are unchanged, owned app/browser processes are
stopped, and ports **5183/9337** are clear. The CMake Debug build is current;
`python build.py dev --run` needs no pre-running server. See the
[implementation and next work](large-session-performance.md#packaged-vertical-rendering--november-14-2026).


## Packaged unique-media and MIDI sessions (November 14, 2026)

Evidence: `output/review/unique-midi-20261114/`. Both baselines use packaged
`index-CTa40L4Y.js`; the final frontend is `index-U0vovHdl.js`. Executable SHA-256
is unchanged (`9f8f8c1dde5e9fd4dab3308d2545d1ece850b50f3b9752e6ec13d1ebc872abb0`).
Each report retains exact asset hashes, startup diagnostics, CPU profiles and
actual wheel movement/alignment. No development server or audio device is used.

The unique fixture is 256 tracks / 32,768 clips backed by 1,024 distinct generated
2.75-second PCM WAVs, with mixed mono/stereo and 44.1/48 kHz source rates. It does
not use hardlinked aliases. Each run removes only this fixture's exact peak
sidecars before launch; Windows filesystem caches remain uncontrolled. Compare
`unique-baseline-cold/` with `unique-final/`, not the earlier partly cached tours.
Both runs request 742 sources and record 735 nonempty tile replies during the bounded
tour, with at most four concurrent native requests and no outstanding request at
the final tour snapshot. Three source/trim/concurrency checks pass.

The MIDI fixture is 256 tracks / 4,096 clips / 1,048,576 events, with distinct event
arrays. Compare `midi-baseline-tour/` with `midi-accepted/`. Nine checks pass:
bounded requests, bounded thumbnail nodes, raster parity against individual
Konva rectangles, trimmed/repeated note placement, selection, editing and Undo,
and source-window edit/Undo refresh. The original `midi-final/` run stopped in a
harness check because the test had not selected the piano-roll track required by
the transpose action; its timing is retained, but accepted evidence uses the
corrected editor context and the complete rerun.

| Diagnostic (same fixture and pointer placement) | Baseline | Accepted |
| --- | --- | --- |
| Unique tour JavaScript / total browser task time | 2.696 / 4.636 s | 1.332 / 3.309 s |
| Unique tour two-RAF p50 / p95 | 30.2 / 39.0 ms | 28.2 / 30.3 ms |
| Unique first ordinary vertical median / p95 | 24.7 / 28.3 ms | 24.8 / 31.3 ms |
| Unique warmed vertical medians | 17.5, 17.0 ms | 17.4, 17.1 ms |
| MIDI warmed vertical medians / p95 | 18.5–18.7 / 21.0–22.4 ms | 16.6 / 19.1–19.3 ms |
| MIDI tour JavaScript / total browser task time | 0.430 / 1.736 s | 0.245 / 1.479 s |
| MIDI tour two-RAF p50 / p95 | 33.5 / 39.1 ms | 27.0 / 31.5 ms |
| MIDI end-tour canvas shape count | 778 | 220 |

The tour has 32 positions spanning all track rows, with a short settling pause
at each position. Its two-RAF latency and CPU metrics are instrumented diagnostics,
separate from the three uninstrumented ordinary scrolling passes. The first cold
unique-source vertical pass is **not improved**. Heap readings include GC timing
and are not accepted as a memory improvement or sustained-retention qualification.
Screenshots were inspected for waveform/note rendering and track alignment.

**diagnostic_only:** every timing above. **not_asserted:** an equivalent native
256-track playback graph, physical audio/recording, subjective audio quality,
sustained memory/cache pressure, installed releases and other platforms. The
96 kHz/16-sample deadline qualification remains **pending** at the user's request.


A second cold unique-source run, `unique-accepted/`, passes an additional settled
viewport check and saves `settled-workspace.png`: loading placeholders resolve
to real native waveforms after scrolling stops. Its tour requests 735 sources,
uses 1.405 s JavaScript / 3.349 s total task time and records 29.4 / 37.2 ms two-RAF
p50/p95. Variation in source-ready scheduling changes which offscreen requests
complete. Use this repeat alongside the first comparison, not as evidence of
uniform frame latency. The initial `workspace.png` is deliberately captured
immediately after wheel input and can show pending waveforms.

`shared-accepted/` passes the existing 25 packaged controls/retirement checks,
including 480/900/1440-pixel scrollbar geometry, focus, menus, drag/cancel/Undo,
meter sleep/wake/reveal, and held stale native peak responses across document
replacement. Combined with four unique-source and nine MIDI checks, this is
**38 packaged assertions passed**, with no uncaught page errors. The preceding
`shared-regression/` run hit a test race: the clipping predicate succeeded, then
a redundant second read landed after an offline native zero event. The harness
now requires accessible level and clipped pixels together in the same wait
predicate; the full rerun passes. Product meter behavior was not changed here.


**pass — final verification:** 3,764 frontend tests in 299 files, including two
new source-index regression checks; `npm run build`; CMake Release and Debug
builds with no C++ warnings; website TypeScript check; harness syntax checks.
All 172 frontend distribution files match both copied Debug and Release webui
trees byte-for-byte. `handoff-integrity.json` confirms the shared user project and
audio-device settings hashes are unchanged. `process-cleanup.json` records no
owned diagnostic app/browser process and no listener on ports 5183 or 9337.
`python build.py dev --run` needs no pre-running server for later manual testing.
The frontend build retains its bundle-size and Tailwind sourcemap notices; no
TypeScript or dependency-notice diagnostics were waived.


## Sustained mixed-session cache retention (November 14, 2026)

Local evidence: `output/review/mixed-memory-20261114/`. `baseline-complete/`
uses packaged `index-U0vovHdl.js`; the accepted implementation uses
`index-aR2Wxw5L.js`. Reports retain executable and entry hashes. This is the
explicit offline-device review mode, not an installed-package or native playback
capacity qualification. No deadline measurement was run.

Fixture: 256 alternating audio/MIDI tracks, 16,384 audio clips, 2,048 MIDI clips,
1,048,576 original MIDI events and 1,024 independent mixed-rate mono/stereo WAVs.
A 172-position eviction pass repeatedly returns to the first source. Three
688-position sweeps then visit the complete arrangement at 1,000 pixels/second.
Each pass takes approximately 47–51 seconds; total navigation spans several
minutes. Requests use the real native peak service. Checkpoints collect JavaScript
garbage before `Runtime.getHeapUsage`; DOM/node/listener counts and read-only
React cache inspection accompany each sample. Sampling records live allocation
sites separately. No builds or task-owned test suites overlap these runs.

The baseline retains all 2,048 expanded MIDI previews (1,093,632 events) after the
first sweep. Allocation sampling attributes roughly 75 MB to MIDI projection
and 67 MB to decoded waveform objects. These are sampled allocation estimates,
not exact subsystem heap accounting. Retained JavaScript heap stabilizes near
256–258 MB after GC; the earlier report of ongoing document-sized preview caching
must not be described as an endless leak in a fixed document. The waveform
estimate stays below 32 MiB, but its old formula omits much of the object overhead.
The hot source is queried once more despite frequent use because eviction was
based on arrival order.

The new history cache stays at 122 entries / 65,148 events in this fixture, under
its 128-entry / 65,536-event limits. Waveform recency uses actual tile reads and
the per-peak estimate doubles to include object/array/reference overhead. The
original document and mounted visible MIDI work are outside the history limit;
a deliberately oversized 80,000-event preview is prepared once across 24 pans
and does not enter history. Project retirement empties the derived cache and
queue counts. Recording-display fixtures cycle four generations, verify visible
note artwork and remove obsolete indices on completion; this is not physical
recording or note-input qualification.

`baseline/` completed its sweeps but stopped at a harness retirement guard because
its synthetic tracks were still present. `baseline-complete/` corrects that reset
and is the comparison baseline. The first fixed run (`final/`) completed memory
sweeps but stopped in a recording-display assertion: the offline native transport
clock reset a frontend-only recording time to zero, removing the zero-width
preview. Short probes retained in `checks-probe/` and `checks-accepted/` diagnosed
that fixture mismatch. The corrected fixture positions the offline native clock
without starting audio. `checks-clock-corrected/` passes all 14 short-path checks;
this is separate from the sustained acceptance run and its hot-source check.

**diagnostic_only:** retained heap, allocation samples, sweep and frame timings.
**not_asserted:** total application/native/plugin memory, multi-hour operation,
physical playback/recording, high-channel-count visible working sets, compressed
or network media, other platforms and listening. These PCM files do not saturate
the separate native 256 MiB peak cache or qualify native playback PCM admission.
The **96 kHz/16-sample deadline qualification remains pending**.


The sustained `accepted/` run passes **15 assertions**: historical MIDI event/entry
bounds, waveform/queue bounds, hot-source retention, document retirement,
oversized active preview reuse and exclusion from history, four recording
preview generations with retained artwork, and final recording-index cleanup.
All native telemetry records zero device starts and zero audio callbacks. The
recording-generation probe supplies display events and positions the offline
clock; it does not start recording. Screenshots of the settled mixed arrangement
were inspected for audio/MIDI artwork and row alignment.

| Retained-memory/turnover diagnostic | Baseline | Accepted |
| --- | --- | --- |
| Post-GC JS heap, end of first full sweep | 256.1 MB | 150.5 MB |
| Post-GC JS heap, end of final full sweep | 257.5 MB | 150.9 MB |
| Historical projected MIDI events | 1,093,632 | 65,148 |
| Retained waveform entries at final sweep | 357 | 178 |
| Conservative waveform estimate at final sweep | 33.5 MB (older formula) | 33.4 MB (new formula) |
| Native re-queries for the repeatedly visited first source | 1 | 0 |
| Post-retirement JS heap after GC | 83.8 MB | 50.0 MB |
| Post-retirement derived entries / active / queued requests | 0 / 0 / 0 | 0 / 0 / 0 |

MB here is decimal; the configured waveform estimate is 32 MiB. Waveform estimate
values use different formulas and must not be compared as equal actual heap
occupancy. The actual JS heap readings demonstrate the retained-memory change.
The three navigation sweeps take 47.2/46.7/46.6 s before and 47.8/50.9/49.7 s after;
reconstructing evicted MIDI previews adds work. No scrolling-speed improvement or
universal frame bound is claimed for this memory pass. Temporary uncollected
allocations and renderer/native memory remain outside the retained-history limits.
The mixed fixture's `fixture` field is authoritative for clip counts; older raw
reports inherited the bootstrap's shared-fixture `setup.clips` label. The runner
now labels mixed setup counts explicitly; `comparison.json` uses the actual fixture.

Final verification passes **3,772 frontend tests in 301 files** and **49 packaged
assertions** (15 sustained mixed-cache checks, 9 MIDI regression checks and 25
shared-session/control checks). `npm run build`, CMake Release and Debug builds,
the website TypeScript check and harness syntax checks pass. No C++ compiler
warnings were emitted; the frontend build retains its bundle-size, mixed-import
and stylesheet source-map warnings. All 172 files in `frontend/dist` match both
copied Debug and Release `webui` trees. The user's shared project and audio-device
settings retain their pre-run hashes. Task-owned diagnostic apps/browsers are
stopped and ports 5183/9337 have no listeners; see `handoff-integrity.json` and
`process-cleanup.json` in the evidence directory. The Debug handoff is ready for
`python build.py dev --run` without a pre-running server. Physical-device and
96 kHz/16-sample deadline qualification remain pending.

## Multi-hour mixed-session lifecycle (November 14, 2026)

Evidence: `output/review/mixed-soak-20261114/`. The Release packaged UI uses the
same 256-track mixed fixture (16,384 audio clips, 2,048 MIDI clips, 1,048,576 source
events and 1,024 independent PCM sources). The app runs with the offline device;
user projects and saved audio settings are not loaded or changed.

The first `probe/` attempt stopped in process-memory instrumentation: Windows
PowerShell could not sum dictionary properties. Samples now use proper objects.
The subsequent `probe-fixed/` failed the closed-document weak-reference check,
while its derived-cache checks passed. `retired-0.heapsnapshot` and `retainers.txt`
trace a strong path from the timeline React hook's `baseQueue.action` through a
waveform-request closure to the old store's tracks. Post-reset retained JS heap
was 104,882,040 bytes. This is a product retention failure, not an audio failure.

The fixed `retirement-fix/` run passes nine assertions, including three closed
document arrays becoming collectible, empty derived caches/queues, elapsed-time
completion and a closed audio device. The module-owned render reducer avoids
captured request data; requests retain only viewport scalars, and delayed retries
reject retired epochs. Post-GC retired heap is 15,341,080 / 16,207,336 / 49,738,816
bytes. Its final packaged entry is `index-KFPYPni9.js`; errors are empty.
All 3,772 frontend tests in 301 files, `npm run build`, and CMake Release/Debug
builds pass before the long run. This short probe does not qualify endurance.

The first long attempt in `two-hour/` stopped at the pre-existing five-minute
UI diagnostic watchdog (normal app check-out, not a crash). The dedicated mode
now accepts a bounded timeout; ordinary runs retain five minutes, and the soak
wrapper adds five minutes of setup/cleanup allowance to its requested duration.
The completed `accepted-2h/` run's append-only `soak-samples.jsonl` captures
minute-scale unforced heap samples; `soak-progress.json` records five-minute
forced-GC checkpoints, private committed bytes of the owned app/WebView process
tree, DOM/listener counts, cache/queue budgets and project-retirement checks.
Fresh source objects reuse the same IDs and media paths every 20 minutes. The
test's request history is capped at 256 records and it does not retain the old
project through its weak reference. Native waveform caches are cold initially;
Windows filesystem caches are not flushed. No task-owned build/test runs overlap
the long measurement. Timings, heap and process memory are **diagnostic_only**.
Native playback/plugin capacity, physical continuity, audio quality and the
**96 kHz/16-sample deadline qualification remain pending / not_asserted**.

The restarted `endurance/` run was deliberately stopped after its opening-minute
allocation profile identified duplicate inferred-loop note pairing. The source
map attribution in `allocation-hotspots.json` identifies `midiNotes.ts` as the
largest sampled allocation site; packed peaks, waveform geometry and state
selection also allocate heavily. Note pairing is now shared within a visible
event projection, with no new persistent cache. A regression verifies one parse
and exact inferred-loop note placement. These exploratory runs are not two-hour
acceptance evidence; only a completed real-time run can establish that scope.

**Accepted endurance run (completed November 15 local time):** 120.12 minutes,
2,416 column tours / 103,888 timeline positions, five mid-run document resets
and final retirement. All **15 assertions pass**: six pairs of empty-cache/queue
and collectible-old-document checks, closed audio device, elapsed duration and
cache/probe retention budgets throughout. There are zero frontend errors, zero
device starts and zero callbacks. All 1,024 sources are visited, with 294,837
completed native peak requests, at most four active requests and no requests
left at completion. The request log retains only 256 records.

| Memory/resource diagnostic | Accepted two-hour observation |
| --- | --- |
| Active post-GC JS heap | 149.04–150.03 MB |
| First five / last five active-checkpoint medians | 149.60 / 149.97 MB |
| Final initial-viewport JS heap | 151.56 MB |
| Retired JS heap, cycles 0–4 / final | 16.04–16.75 / 50.55 MB |
| Unforced minute-sampled JS heap | 182.76–1,466.62 MB |
| Native host private bytes at active checkpoints | 130.64–134.97 MB |
| App + WebView private bytes at active checkpoints | 977.96–1,238.29 MB |
| Active DOM nodes / JS event listeners | 81,768 / 8,313–8,314 |
| Retired DOM nodes / JS event listeners | 2,196 / 504 |
| Process-tree handles at active checkpoints | 4,606–4,656 |
| Final waveform estimate / historical MIDI events | 33,405,952 bytes / 65,148 |

These are decimal MB; the waveform budget remains 32 MiB. Process-private
measurements include JS and native/browser allocations; do not add the JS column
to them or interpret summed working sets as unique physical RAM. The native
host result covers the offline engine and real peak bridge, not an equivalent
256-track playback graph with plugins. Unforced samples do not establish the
maximum allocation between samples. Memory values are **diagnostic_only**;
the bounded lifecycle/cache contracts are **pass**. Substantial temporary peak,
geometry, note-projection and selector allocations remain optimization work.

The accepted app SHA-256 is
`f13feadc4b35b8b706a2a453f703c3ca0998e2a2f22ea6a03edb05e658e246cb`;
the frontend entry is `index-8PhwTxtm.js` with SHA-256
`4825dc4f34093fc626a0a902bfb3911baf9c57c1cf569449ae07560e9f967fc0`.
`summary.json` records the measurements; `opening-allocations.heapprofile` and
`allocation-hotspots.json` retain allocation evidence. Sampled note-pairing
allocation drops from about 1,289 to 743 MB in the opening minute; this is
diagnostic sampling, not an exact total or a frame-deadline qualification.
The settled screenshot was inspected for aligned waveform and MIDI artwork.

Final verification passes **3,773 frontend tests in 301 files** and **63 packaged
assertions** on the final frontend: 15 endurance, 14 mixed-cache/recording-preview,
9 MIDI editing/Undo and 25 shared-session/control/stale-response checks. Reports
have no frontend errors. The frontend dependency-notice/TypeScript/Vite build,
CMake Release and Debug builds, website TypeScript check, harness syntax and
scoped whitespace checks pass. C++ builds emit no compiler warnings; Vite retains
its reported bundle/mixed-import/style-source-map and plugin-timing warnings.
All 172 frontend assets match both packaged `webui` trees, and the Release binary
still matches the accepted run. `handoff-integrity.json` verifies unchanged user
project and audio-device settings hashes. `process-cleanup.json` confirms no
task-owned diagnostic apps/browsers and no listeners on 5183/9337. The Debug app
is ready for `python build.py dev --run` without a pre-running server.

**Still pending:** reducing large temporary allocations, larger visible/individual
MIDI and changing-media working sets, full native playback/plugin graphs,
compressed/network/removable media, physical simultaneous playback/recording,
other platforms and unrestricted-duration capacity. The separate **96 kHz/16-sample
deadline qualification stays pending**; neither memory stability nor these UI
checks qualifies audio deadlines or listening quality.

### Mixed-session temporary allocations (November 15, 2026)

This increment keeps timeline peaks in validated Float32 buffers, shares backing
tiles between joined windows, preallocates polygon points, reduces MIDI pairing
scratch and reuses unchanged layout selections. Other consumers retain the
default object-array bridge API. The cache accounts for complete buffers plus
metadata, with conservative estimates for legacy objects.

Heap captures found two retirement faults: an old canvas event handler retained
an immutable waveform-cache snapshot, and a retained action list's extent memo
kept a closed tracks array alive. Stable clearable cache/index ownership fixes
the former; weak single-entry action memos fix the latter. Historical Undo arrays
do not accumulate additional memo entries. The release regression now retains
an actual command list across reset, after populating selection, primary-audio,
extent and boundary availability checks. It also probes a native waveform buffer
with a weak reference, rather than relying on an empty cache counter alone.

Run the fixed workload and repeated-retirement checks with:

```powershell
./tools/run-packaged-scrolling-review.ps1 -SessionFixture mixed -AllocationProfile -Output output/review/mixed-allocations-20261115/accepted-final
./tools/run-packaged-scrolling-review.ps1 -SessionFixture mixed -MemorySoakMinutes 6 -Output output/review/mixed-allocations-20261115/accepted-soak-6m
node tools/summarize-allocation-profile.mjs output/review/mixed-allocations-20261115/accepted-final/pass-2.heapprofile
```

The final entry is `index-DmL_zPRe.js`, SHA-256
`48e8dca84344e882480312e5b2682847b178a4b0e3972fbb07bbf7792712c071`.
Release executable SHA-256 remains
`f13feadc4b35b8b706a2a453f703c3ca0998e2a2f22ea6a03edb05e658e246cb`.
Evidence resides under `output/review/mixed-allocations-20261115/`:

- `baseline/allocation-progress.json`: two original 688-position passes; its
  post-profile source-array retirement assertion failed without a heap graph.
- `buffer-retirement/retired.heapsnapshot`: confirmed old-handler cache retention
  despite an empty visible cache; backing storage remained about 22.44 MB.
- `accepted/retired.heapsnapshot`: waveform ownership was corrected, but the
  source array remained reachable through the action registry's extent memo.
- `accepted-final/result.json`, `retirement.json`, two allocation profiles and
  `comparison.json`: final fixed workload, explicit action-cache probes and five
  passing source/buffer retirement, cache/queue and offline-device assertions.
- `soak-10m`: the earlier 10.11-minute, 8,729-position run passed its nine older
  assertions, but exposed elevated final backing storage. It does not qualify
  the final ownership fixes or the stronger buffer-release checks.

**Diagnostic only:** at the same 131,072-byte sampling interval, including freed
objects, allocation traffic falls from 4,817,990,304 / 4,202,887,040 bytes to
4,205,949,992 / 3,148,195,960 bytes (about 13% / 25%). Post-GC JS heap changes from
149.89 / 151.08 MB to 118.35 / 117.87 MB; final backing storage is separately
22.74 MB. All 1,024 compact tiles fit in 18,780,160 bytes of cache accounting,
versus 178 object entries near 32 MiB. Second-pass native requests fall from
1,955 to zero. Final project closure leaves 15.64 MB JS heap and 3.86 MB backing
storage; the source array and probed waveform buffer both become collectible.
These are sampled allocation/retention diagnostics, not exact allocation totals,
frame-rate comparisons or total-RAM limits. The earlier accepted two-hour run
remains dated evidence for the preceding frontend.

**Pass:** 3,780 frontend tests in 303 files. Coverage includes exact Float32
values, legacy fallback, complete-buffer accounting, joined-tile invalidation,
old cache/index view retirement, source rates/zoom/trim/fades/gain, spectral cells,
scrollbar overview parity, independent MIDI pairing oracles, single-entry weak
memo behavior, action availability and Undo. The dependency-notice/TypeScript/Vite
and CMake Release/Debug builds pass. C++ builds emit no compiler warnings; Vite
retains its reported bundle/mixed-import/style-source-map/plugin-timing warnings.

**Pass:** the final `final-mixed-checks`, `final-shared-checks`, `final-midi-checks`
and `final-unique-checks` reports contain 14 / 26 / 9 / 4 passing assertions,
respectively, with no frontend errors. Shared-session coverage compares native
compact/default peak values and trim bounds exactly. Existing checks cover
control updates, focus, Undo, resizing, dragging, source invalidation, stale
responses and recording-preview generations. Each report matches the final
entry/executable hashes and records zero audio-device starts/callbacks. Website
app/node TypeScript, harness syntax and scoped whitespace checks also pass.

**Pass:** `accepted-soak-6m/result.json` and `summary.json` cover the final
6.13-minute run: 5,203 positions, two mid-run replacements and final retirement.
All 12 stronger endurance assertions pass, bringing final packaged coverage to
**70 assertions** including the fixed workload and four behavior fixtures.
Each close retains a populated command list while verifying collection of the
old tracks array and representative waveform backing buffer. Cache/queue and
diagnostic-record budgets hold at every sample; there are no frontend errors or
audio-device starts/callbacks.

Final loaded JS heap is 117.67 MB, with 22.75 MB backing storage and all 1,024
tiles in 18.78 MB cache accounting. The three retired heaps are 15.06 / 15.80 /
15.82 MB; backing storage returns to about 3.86 MB each time. Unforced samples
range from 167.99 to 497.18 MB, so substantial temporary allocation still exists.
Active checkpoint private bytes range from 134.50–135.77 MB for the native host
and 925.45–1,007.48 MB for the owned app/WebView tree. These counters include
allocator/browser caches, overlap other measurements and are diagnostic only.
This six-minute follow-up validates the specific fixes and repeated retirements;
it is not a new multi-hour or unrestricted-capacity qualification.

`handoff-integrity.json` verifies that all 172 frontend assets match both copied
Debug/Release `webui` trees. `verification-final.json` records the final 70 checks
and confirms the shared user project and audio-device settings hashes remain
unchanged after shutdown. `process-cleanup.json` records no task-owned review
apps/browsers and no listeners on 5183/9337. The CMake Debug build is complete;
`python build.py dev --run` requires no pre-running server. No installer or
published release was produced.

**Not asserted:** physical playback/recording continuity, subjective audio
quality, full native plugin-graph capacity, cross-platform or unrestricted-duration
stability. Larger individual MIDI clips and changing media working sets, remaining
MIDI projection/drawing/store allocations, compressed/network/removable sources
and hardware qualification remain open. **96 kHz/16-sample deadline qualification
stays pending.**

### MIDI projection and store selections (November 15, 2026)

This development follow-up shares note matching as compact source indices and
routes full events and minimal preview events through one timing/trim/chance
visitor. Thumbnail queues avoid per-note arrays for ordinary notes, compact
consumed overlap prefixes and update visibility blocks once per batch. Stable
store selections cover track meters, names, MIDI routing and the timeline. Meter
selection ownership survives equal-valued visibility/track changes, closing a
repeated shallow-comparison path found in the first packaged candidate.

**Pass:** 3,789 frontend tests in 305 files. New coverage compares full event
output and sampled previews with the frozen preceding projection, including 90
randomized fixtures, identities, legacy channels, equal-time order, muting,
chance, velocity variance, loops, trims and controller-only event budgets.
It also checks 10,000 overlapping notes, continuous queue storage bounds,
visibility re-entry, selection identity and track replacement/removal/Undo.
Dependency notices, TypeScript/Vite and CMake Release/Debug builds pass; C++
compiler logs contain no warnings. Vite still reports bundle/mixed-import and
style-source-map warnings.

The final frontend entry is `index-NQ1_O4Gf.js`, SHA-256
`e0cdca4e8c25f5ca6f758ca7665204aeb0b476c4e6969136e0f9b42241147d72`.
Release executable SHA-256 is
`f13feadc4b35b8b706a2a453f703c3ca0998e2a2f22ea6a03edb05e658e246cb`.
The fixed packaged workload uses 256 tracks, 1,024 PCM files, 16,384 audio clips,
2,048 MIDI clips and 1,048,576 source events, two 688-position passes, and a
131,072-byte sampling interval including freed objects. Evidence is under
`output/review/midi-selection-20261115/`:

- `baseline` and `baseline-census`: preceding packaged frontend, with sampled
  allocation traffic of 4.172/3.197 GB and 4.145/3.149 GB respectively.
- `accepted`: first candidate, 3.121/2.301 GB, passing retirement and control
  checks, but still repeating idle-meter comparisons after reveal.
- `accepted-final`: final fixed passes, five passing assertions, profiles,
  allocation summaries, selection census and explicit retirement probes.
- `comparison.json`: exact first-baseline/final byte counts and retirement.

**Diagnostic only:** final sampled traffic is 2,638,368,620 / 1,802,368,036 bytes,
about 37% / 44% below this follow-up's first baseline. Post-GC heap is
115.54 / 115.57 MB and backing storage 22.74 / 22.81 MB. Native peak requests are
2,039 / 4 versus 2,039 / 3; this increment does not claim additional peak-cache
traffic savings. The separate census no longer records object-entry comparisons
for unchanged meters, rename actions or MIDI routing selections. Other
subscription/browser allocation remains. Pass duration includes waits/profiling;
these are not exact allocation totals, total-RAM savings or speed claims.

**Pass:** fixed retirement keeps a real command list alive with all four
availability memos populated. Its old tracks array and waveform buffer are
collectible; caches and request queue empty, leaving 14.94 MB JS heap and 3.86 MB
backing storage. The audio device reports zero starts and callbacks.

Reproduce the fixed and sustained cases with:

```powershell
./tools/run-packaged-scrolling-review.ps1 -SessionFixture mixed -AllocationProfile -Output output/review/midi-selection-20261115/accepted-final
./tools/run-packaged-scrolling-review.ps1 -SessionFixture mixed -MemorySoakMinutes 6 -Output output/review/midi-selection-20261115/soak-6m
node tools/summarize-allocation-profile.mjs output/review/midi-selection-20261115/accepted-final/pass-2.heapprofile
```

**Pass:** `soak-6m/result.json`, `soak-samples.jsonl` and `summary.json` record
6.13 minutes, 5,117 positions and 12 assertions across three retirements. Every
old tracks array and probed waveform buffer is collectible while populated
command lists remain alive. Retired JS heap is 15.74/16.02/16.10 MB; backing
storage is about 3.86 MB each time. Final loaded JS heap/backing storage is
115.15/22.73 MB, with 18,780,160 bytes of waveform cache accounting. Unforced
heap samples span 157.46-265.78 MB. These are bounded-run diagnostics, not total
RAM or unrestricted memory limits. No frontend errors or device callbacks occur.

**Pass:** final `final-mixed-checks`, `final-shared-checks`, `final-midi-checks`
and `final-unique-checks` reports contain 14/26/11/4 assertions. They cover
native peak parity, stale response/source replacement, focus, rename/fader Undo,
resize/drag, silent and revealed audio/MIDI meters, MIDI routing replacement and
restoration, trimmed-loop drawing, MIDI edits and source-window Undo. Together
with fixed and sustained checks, all 72 final packaged assertions pass, with no
frontend errors and zero audio-device starts/callbacks on the same frontend hash.

**Handoff:** all 172 `frontend/dist` files match both Release and Debug `webui`
copies. CMake Debug completed; `python build.py dev --run` requires no
pre-running server. Task-owned apps/harness processes are stopped and ports
5183/9337 are free. The shared project and saved audio-device settings retain
their preceding SHA-256 hashes. See `verification-final.json`,
`handoff-integrity.json` and `process-cleanup.json` in the evidence directory.

**Not asserted:** unrestricted memory stability, a multi-hour run of this final
frontend, full native graph capacity, physical recording/playback continuity,
listening quality, other platforms or universal 60 fps. The earlier two-hour run
belongs to an older frontend. **96 kHz/16-sample deadline qualification remains
pending; no deadline test or hardware-device test was run for this increment.**


## Waveform geometry, hit queries and browser allocations (November 15, 2026)

**Pass:** 3,793 frontend tests in 305 files. A frozen pre-change waveform renderer
checks exact ordinary polygon coordinates across stereo source rates, trimming,
joined tiles/missing channels, fractional spans, all fade shapes, crossfade gain
layers and display gains. Pointer queries match the old painted rectangle-map
reference at inclusive edges and overlaps, including row/viewport replacement,
edits and Undo. Split availability tests cover scroll reuse, selection priority,
playhead boundaries, global/item/clip locking, freezing, deletion and Undo.
An existing source-wiring test was updated for the new hit-query entry point;
its other profile/edit integration assertions remain intact.

Dependency notices, TypeScript/Vite and CMake Release/Debug builds pass. C++
compiler logs contain no warnings; Vite still reports bundle/mixed-import and
style-source-map warnings. The website guide's `npm run typecheck` also passes.
The current frontend is `index-CAyC2lxW.js`, SHA-256
`8e01398fa54799a245b64ff7d63b4c77cdb66ac6c0553bc4e4573cbefe1c0b23`.
Release executable SHA-256 remains
`f13feadc4b35b8b706a2a453f703c3ca0998e2a2f22ea6a03edb05e658e246cb`.
No C++ DSP or device policy changed in this increment.

Evidence is under `output/review/waveform-hit-allocations-20261115/`:

- `baseline`: preceding packaged frontend, a fresh fixed-work measurement.
- `accepted-final`: final fixed passes, heap samples, mapped allocation stacks,
  selection census and explicit retirement probes.
- `comparison.json`: exact sampled byte counts and per-pass request totals.
- `reviewed-source-hashes.json`: implementation identity for this increment.

**Diagnostic only:** both fixed runs visit 688 positions twice in the same
256-track mixed fixture, using real native peaks with the device disabled.
Sampling includes freed objects at 131,072-byte intervals. Baseline traffic is
2,602,216,320 / 1,870,922,656 bytes; final traffic is 2,241,254,888 /
1,449,178,960 bytes, about 14% / 23% lower. Post-GC heap is 115.81 / 116.21 MB
and backing storage 22.56 / 22.82 MB. Both runs make 2,040 native requests total;
the final run completes 14 of them during pass two. The 46.7 / 46.6-second pass
durations include waits and profiling, so they do not establish faster frames,
exact allocation totals or total-application RAM savings.

**Pass:** all five fixed-work assertions. Five source-dependent command memos
are populated with the registry kept alive during reset. The closed tracks
array and probed waveform buffer are collectible, the derived caches/request
queue empty, and heap/backing storage return to 15.54 / 3.87 MB. Native telemetry
reports zero device starts and callbacks.

**Pass:** `final-shared-checks` contains 28 assertions, including two new browser
raster comparisons. Ordinary waveform shapes match the preceding Konva Line
path exactly at fractional translation; whole timeline layers match when the
simple-shape drawing flags are restored. Control focus, rename/fader/sort Undo,
context menus, audio/MIDI meter reveal, resize/scrollbar drag at 480/900/1440 px,
cropped-waveform selection, delayed-response retirement and replacement-source
publication also pass. The settled mixed-session screenshot was inspected.

Reproduce the fixed and sustained cases with:

```powershell
./tools/run-packaged-scrolling-review.ps1 -SessionFixture mixed -AllocationProfile -Output output/review/waveform-hit-allocations-20261115/accepted-final
./tools/run-packaged-scrolling-review.ps1 -SessionFixture mixed -MemorySoakMinutes 6 -Output output/review/waveform-hit-allocations-20261115/soak-6m
node tools/summarize-allocation-profile.mjs output/review/waveform-hit-allocations-20261115/accepted-final/pass-2.heapprofile
```

**Pass:** `soak-6m` completes 6.10 minutes of mixed navigation, 5,203 positions
and all 12 checks across three retirements (6.33 minutes including teardown).
Retired JS heap is 15.83 / 16.11 / 16.22 MB and backing storage about 3.86 MB;
all probed source arrays and waveform buffers are collectible with the command
registries retained. Final loaded heap/backing storage is 114.92 / 22.74 MB,
with 18,780,160 bytes of waveform cache accounting. Unforced heap samples span
155.61–254.60 MB. Combined app/WebView process private bytes at retirement are
801 / 800 / 865 MB; browser/native residency is separate from the small retained
JS heap and is not qualified as leak-free by this bounded run. See
`soak-samples.jsonl`, `result.json` and `summary.json` for exact observations.

**Pass:** final mixed, MIDI-heavy and unique-media reports contain 14 / 11 / 4
assertions. Together with the fixed, sustained and shared checks, all **74**
packaged assertions pass on the same frontend hash, with no frontend errors and
zero device starts/callbacks. MIDI routing, note/loop placement, selection and
Undo remain correct; the unique-source tour receives real native peaks from
hundreds of independent files. These are synthetic arrangements, not playback
or recording tests of the user's original project.

**Handoff:** all 172 `frontend/dist` files match both Release and Debug `webui`
copies. CMake Debug completed; `python build.py dev --run` requires no
pre-running server. Task-owned apps/harnesses are stopped and ports 5183/9337
are free. The shared project and saved audio-device settings retain their prior
SHA-256 hashes. See `verification-final.json`, `handoff-integrity.json` and
`process-cleanup.json` in the evidence directory.

**Not asserted:** unrestricted or multi-hour final-build stability, full native
graph capacity, physical recording/playback continuity, listening quality,
other platforms or universal 60 fps. Residual waveform construction, MIDI
projection/queues, selector wrappers, launcher synchronization and Konva work
remain measured targets. The earlier two-hour run belongs to an older frontend.
**96 kHz/16-sample deadline qualification remains pending; this increment runs
no deadline test or hardware-device test.**


## Selectors, launcher synchronization and Konva (November 15, 2026)

**Pass:** 3,801 frontend tests in 306 files; focused final tests pass after
correcting test-only TypeScript annotations/target-library compatibility.
New coverage checks launcher publication identity and all slot/capture/runtime
fields, status recovery/disposal, mounted field-selector identity and nested
updates, and unsorted/invalid boundary parity. Existing launcher revision,
project replacement, command availability and track-reorder/Undo tests remain.
Dependency notices, TypeScript/Vite, CMake Release/Debug and the website guide's
`npm run typecheck` pass. C++ logs contain no compiler warnings. Vite retains
bundle/mixed-import/source-map warnings and reported plugin timing information.

Final frontend entry: `index-6I6Ihi_a.js`, SHA-256
`85c7330000719cefce3e5e64cf6a6048ae3c0860d2be0dd04a706449a861c23c`.
Release executable SHA-256 remains
`f13feadc4b35b8b706a2a453f703c3ca0998e2a2f22ea6a03edb05e658e246cb`.
No C++ DSP, native launch timing or audio-device policy changed.

Evidence root: `output/review/selector-launcher-konva-20261115/`.

- `baseline` completed both measured passes but failed its later scoped-command
  retirement assertion. Startup focus was not guaranteed to belong to the
  timeline; the harness now focuses its real region before querying scoped
  commands. This happens after sampling, and the assertion stays required.
- `baseline-focused` is the fresh fully passing baseline used for comparison.
- `accepted-final` contains two allocation profiles, mapped summaries, the
  selection census, `launcher-idle.json` and explicit retirement probes.
- `comparison.json` records exact byte counts; `reviewed-source-hashes.json`
  records the implementation identity.

The fixed workload uses 256 tracks, 1,024 PCM sources, 16,384 audio clips,
2,048 MIDI clips and 1,048,576 source events, two 688-position passes and a
131,072-byte sampling interval that includes freed objects.

**Diagnostic only:** baseline sampled traffic is 2,234,813,484 / 1,445,219,032
bytes; final traffic is 1,952,037,760 / 1,187,501,152 bytes, about 13% / 18%
lower. Final post-GC heap is 115.80 / 115.93 MB and backing storage 22.75 MB
in each pass. Native requests total 2,043 baseline versus 2,041 final; no
peak-cache-policy gain is inferred from this variation. The 46.3 / 46.6-second
passes include deliberate waits and profiling overhead. This is not a total-RAM,
frame-rate, exact-allocation or audio-deadline result.

**Pass:** six fixed-work assertions. Six native polls in 650 ms publish zero
launcher store updates when status is unchanged. The separate census records no
object-entry comparisons for the unchanged toolbar, mixer, transport,
metronome-settings and launcher-sync selections, previously 146 each. Real
value changes remain covered; this does not claim that active controls allocate
nothing. Five populated command memos remain alive while a closed tracks array
and waveform backing buffer become collectible. Caches/queue empty, leaving
15.53 MB JS heap and 3.87 MB backing storage.

**Pass:** `final-shared-checks` has 29 assertions and `final-midi-checks` has 12.
The added raster comparisons exactly match batched artwork with the preceding
independent Rect paths across widths 12/18/90.5 px, heights 10/90 px, fractional
translation, selected/muted state and parent opacity 0.5/1. Existing waveform
and note pixel comparisons, focus, context menu, sorting/fader/name Undo,
resize/scrollbar drag at 480/900/1440 px, audio/MIDI meter reveal, routing,
clip selection and MIDI source-window Undo pass. The settled mixed screenshot
was inspected. These changes retain the original interactive hit/edit nodes.

**Pass:** `final-mixed-checks` adds 14 assertions for cache budgets, oversized
MIDI previews, four recording-preview generations and retirement;
`final-unique-checks` adds four for concurrency, independent native media,
settled waveforms and exact mono/stereo 44.1/48 kHz trim boundaries.
`verification-final.json` records **77 passing assertions across six final
packaged runs**, with no reported browser errors, the same entry/executable
hashes and zero native device starts/callbacks in every run.

```powershell
./tools/run-packaged-scrolling-review.ps1 -SessionFixture mixed -AllocationProfile -Output output/review/selector-launcher-konva-20261115/accepted-final
./tools/run-packaged-scrolling-review.ps1 -SessionFixture mixed -MemorySoakMinutes 6 -Output output/review/selector-launcher-konva-20261115/soak-6m
node tools/summarize-allocation-profile.mjs output/review/selector-launcher-konva-20261115/accepted-final/pass-2.heapprofile
```

**Pass:** `soak-6m` completes 6.10 minutes of mixed navigation and 5,203 positions,
with all 12 assertions passing across three project retirements (6.33 minutes
including teardown). Each old tracks array and representative waveform buffer
is collectible while populated command lists remain alive. Retired JS heap is
15.90 / 16.28 / 16.28 MB, backing storage about 3.87 MB. Final loaded heap/backing
storage is 115.11 / 22.74 MB with 18,780,160 bytes of waveform cache accounting;
unforced heap samples span 143.34–202.76 MB. Combined app/WebView private bytes
at retirement are 772 / 793 / 846 MB. These include browser/native residency;
the small retired JS heap does not prove a leak-free total application footprint.
Exact samples and bounded-run results are in `soak-samples.jsonl`, `result.json`
and `summary.json`.

**Handoff:** all 172 frontend output files match both Release and Debug `webui`
copies; the reviewed source hashes, shared project and saved audio settings
remain unchanged. `handoff-integrity.json` and `process-cleanup.json` record
these checks and no remaining owned review processes or listeners on ports
5183/9337. The CMake Debug build is complete; `python build.py dev --run`
requires no pre-running server.

**Not asserted:** multi-hour final-build memory, unrestricted session capacity,
active native launcher/capture timing, loaded playback/plugin graphs, physical
recording continuity, listening quality, other platforms or universal 60 fps.
Remaining sampled costs include waveform/MIDI construction, React/store updates
and Konva text/interactive-node lifetimes. The earlier two-hour run belongs to
an older frontend. **96 kHz/16-sample deadline qualification stays pending; no
deadline test or hardware-device test was run in this increment.**

## NAM Rack / Nolly comparison and bounded plans (November 16, 2026)

The [comparison and improvement plan](nam-nolly-comparison-plan.md) records the
fixed setup, results, limitations and finite next milestones. The
[feature expansion plan](feature-expansion-plan.md) and
[SignPath owner steps](signpath-owner-setup.md) are planning/setup documents;
their proposed features and external account activation were not implemented.

**Correction from the subsequent Distortion review:** the Peavey capture declares
`gear_type: amp_cab`; it suppresses the separate requested cabinet IR after reset.
The original state check ran too early. Its recorded timings remain observations,
but the “amp/cab” rows do not establish an engaged external IR or a matched cabinet
comparison. Effective state is now rechecked after processing. The matrix below
is historical and has not been rerun as a corrected cab-matched comparison.
The subsequent Distortion baseline uses a Fender amp-only capture and active IR.

**Historical pass:** native NAM versus installed Archetype Nolly X 1.0.2, 48 configurations
times three shuffled repeats, 144 rows and 486 checks on Windows Release.
The fixture uses identical synthetic dual-mono input, realtime process mode,
48 kHz/64 and 128 samples and 96 kHz/128. It covers section bypass, amp-only,
amp/cab, common/full rigs, individual native pedals and separate NAM stereo routing.
Control readback, finite/non-silent output and NAM execution/fault witnesses are
required. The chosen saved preset has no captured-pedal model; the first matrix
correctly fails when that empty slot is requested. It remains excluded. The final
manifest tests all native pedals without falsely claiming an active capture slot.

**Diagnostic_only:** per-call service time, not total process CPU/RAM, host/UI
cost or hardware capacity. At 48 kHz/128, median-of-three means are 63.2 us for
NAM mono cab-inclusive capture versus 191.8 for Nolly; common-full is 250.5 versus 234.0 and
unequal all-effects chains 385.5 versus 243.2. NAM stereo is separately reported.
The loaded switched-off NAM amp still executes model frames. Distortion's
single-effect case is about 104.7 us above that retained-model bypass baseline;
Octaver is about 52.7 us above it. Do not add isolated deltas as full-chain cost.
Internal modes/algorithms/quality are not asserted equal and no tone ranking follows.

**Pass:** Release and Debug CMake builds with zero C++ warnings; five aggregate
Debug native resampler/Delay/Drive contracts; expected rejection of a deliberately
wrong Nolly parameter name before processing. The new wrapper propagates the
child failure instead of losing it. All runs report zero native device starts
and hardware callbacks. All 172 frontend files match Release/Debug `webui`.
All 12 protected shared-project/settings/preset files remain unchanged. No review
app remains and ports 5183/9337 have no listeners; no pre-running server is needed
for `python build.py dev --run`.

Evidence: `output/review/nam-nolly-20261116/accepted-summary.json`,
`provenance.json`, `cleanup-and-store.json` and the timestamped raw reports.
The current installed package reports `SouravDas.OpenStudio` version `0.1.9.0`,
Store signature and OK status. This confirms the existing Store channel, not a
new candidate's Store acceptance or SignPath activation.

**Not_asserted:** listening, RAM/editor resource comparison, live monitoring,
multiple-instance scheduling and physical recording. No production DSP was changed.
**96 kHz/16-sample deadline qualification stays pending and was not run.**

## Bounded Distortion and export metadata (November 16, 2026)

The user's instruction bounded Distortion to two approaches and then authorised
the first slice in [the feature plan](feature-expansion-plan.md). No new deadline
or physical device qualification was selected.

**Distortion — pass:** settled `tanh(bias)` reuse remains; large-delta ADAA
antiderivative memoisation was tested and removed. Each candidate matches the
old executable's per-channel PCM hashes in 168 rows (108 parity configurations
and 60 timing rows); the final retained-only run repeats the 108 parity cases.
The production delta versus this task's baseline is eight added lines, with
`BuiltInEffects2.h` and `NAMRackCpuRegression.h` unchanged. The existing Fuzz suite
passes 36 objective checks, retains five diagnostic reports and one unasserted
listening gate; its numeric ADAA contract covers 3,578 cases and the full-chain
matrix covers 96 contexts. See [bounded results](nam-distortion-optimisation.md).

**Distortion — diagnostic_only:** standalone 48 kHz/128 service means are
effectively unchanged; grouped 96 kHz and full-rig observations show small gains.
The rejected run also slowed unaffected controls. A material CPU reduction or
live capacity improvement is not established. The earlier Nolly matrix used a
cab-inclusive capture that suppresses the requested external IR. A new single
negative fixture is correctly rejected after effective-state readback, with zero
devices/callbacks; its timings are excluded. That does not rerun or qualify the
old comparison as a cab-matched test. No third approach or adjacent optimisation
was started.

**Metadata — pass:** all 3,809 frontend tests across 307 files, TypeScript/Vite
build and website typechecking. Focused coverage includes format filtering,
disabled/legacy migration, Unicode/limits/year/ISRC, copied queue metadata,
secondary validation before output, project save/load and dirty state.
The Windows Release device-free export suite passes all **475 checks**, including
19 metadata assertions. An independent RIFF INFO/AXML, Vorbis-comment and ID3
parser verifies exact tags, no user tags in controls and FFmpeg-decoded PCM
hash equality for six tagged/control pairs: direct WAV24, converted/dithered
WAV16, converted float WAV, direct/converted Ogg and MP3. The headless wrapper
requires this independent verification to succeed. Eight invalid/unsupported
native requests preserve an existing destination.

The packaged Windows WebView review passes all **14 checks**: actual native
WAV/Ogg/MP3 exports, field keyboard order, visibly unavailable Ogg ISRC, no
uncaught frontend errors, 480/900/1440-pixel layout and zero device starts/audio
callbacks. All three UI tagged/control pairs independently round-trip and decode
identically. Reviewed screenshots confirm field fit and scrolling. The Render
dialog now has an accessible name, responsive source/options rows, shrinking
path inputs and wrapping output preview; narrow views no longer overflow.

Initial failures are retained: lowercase FFmpeg WAV ISRC was discarded and is
now sent with its supported uppercase key. JUCE's Vorbis readback mishandles
Unicode, its fixed WAV INFO allowlist cannot traverse FFmpeg's IGNR chunk, and
native MP3 readback did not provide consistent tagged/control PCM parity. The final tests
use explicit independent container parsing and deterministic FFmpeg MP3 decoding;
they do not treat missing native readback as successful metadata verification.

**Scope:** opt-in, project-saved seven fields for WAV/MP3; Ogg omits ISRC.
FLAC/AIFF/RAW omit tags with explicit UI guidance. Queues remain session-only
and render the live graph; metadata snapshots do not make them durable jobs.
Artwork, track numbers, BWF fields and other format tags are later slices.

Evidence: `output/review/nam-distortion-20261116/final-summary.json`, baseline
identities/manifests and `final-fuzz/`; metadata evidence is under
`output/review/render-metadata-20261116/20261116_040133_metadata-verified/`
and `ui/`, including independent verification and packaged executable hashes.
Build logs are `output/render-metadata-{frontend-build,release-final,debug}.log`.

**Handoff:** Release and CMake Debug builds completed with zero C++ warnings.
All 172 frontend files match both packaged `webui` copies; all 12 protected
project/device-settings/NAM-preset files remain unchanged. `handoff-integrity.json`
and `process-cleanup.json` record executable/source identities, no remaining
review processes and no listeners on ports 5183/9337. The standard
`python build.py dev --run` requires no pre-running server.

**Not_asserted:** subjective sound/quality, real-interface recording continuity,
live monitoring, installed macOS/Linux codecs, vendor cold/repeated export and
installation acceptance. **96 kHz/16-sample deadline qualification remains
pending and no new deadline qualification was run.**


## Richer comping (November 16, 2026)

This is the single comping slice selected from the
[feature plan](feature-expansion-plan.md#3-richer-comping-grooves-and-libraries).
[The supported contract](take-comping.md) covers inline lanes, up to 16 named
playlists sharing a source bank, and dry single-file bounce. Groove/library
expansion and deadline qualification were not started.

**Pass — frontend:** the final full suite passes 3,824 tests across 308 files.
The focused expansion suite includes concurrent-output-owner protection with
Windows case/separator aliases. Tests cover adjacent/overlapping and short
source ranges, source-relative trims, handoff envelopes, shared-bank playlist
recall/update/rename/delete and limits, malformed project rejection, relinking,
independent copies, row/automation geometry, save/load and old projects.
Bounce tests cover captured composed envelopes, native-confirmed Undo/Redo,
original restoration, cancel/edit/lock/project retirement, rate/duration limits,
invalid result retirement and rejected publication/Redo. Bridge rejection and
project races are injected fixtures, not hardware/vendor-fault qualification.
The frontend TypeScript/Vite build and website typechecking pass.

**Pass — native:** the Windows Release device-free export suite passes all
488 checks, including 13 comp assertions. An offset-sensitive stereo source
compares the ordinary offline mixer against independently calculated gain and
handoff samples at 44.1/48/88.2/96 kHz. Float output preserves the expected frame
count and channels. A deterministic cancel after a written block leaves no output
or partial file. Invalid ranges and unsafe/non-owned discard are rejected.
The existing metadata/container-independent decode gates also remain passing.
All native device-start, hardware-callback and registration counters stay zero.

**Correctness issue found and corrected:** packaged project recall plus queued
frontend synchronisation published each named clip twice. The recorded initial
route observation has six playback entries for three comp pieces and exactly
doubled PCM amplitude. Its original audio/route files were overwritten by later
review runs; the failure screenshot/report and observed metrics remain indexed
in `initial-recall-failure-observation.json`. Native publication now replaces the existing track/clip ID; it
retains distinct anonymous items and distinct-track ownership. A regression
checks one logical source and unity gain after repeated publication. The final
packaged route reports contain three pre-bounce pieces and one bounced source.
No broad engine/performance follow-up was added.

**Pass — packaged Windows UI:** all 21 checks pass using real native bridge calls
and isolated WebView storage. These include keyboard/numeric comp entry, named
version recall, inline pointer swipe with one Undo, expanded-lane project
save/reopen, real dry bounce, native-confirmed Undo/Redo and bounced-project
save/reopen with its banks/playlists intact. Editor layouts at 480/900/1440 pixels
and inline screenshots are reviewed. The before/after graph renders have equal
36,000-frame stereo float length and **maximum PCM difference 0** in the fixture.
No uncaught frontend errors or audio-device starts/callbacks occur. This does not
assert subjective join quality or physical recording continuity.

Evidence: `output/review/comping-20261116/20261116_090156_comping-final/`
contains the native report and container-verification manifest. `ui/result.json`,
`before-bounce_render_route_report.json`, `after-bounce_render_route_report.json`,
`session.osproj` and screenshots retain the packaged cases. The initial failed
PCM observation is indexed separately from the final accepted raw files; it is
not presented as a retained original route report. Source/executable/assets and
protected-file identities live
in `handoff-integrity.json`; process/port checks live in `process-cleanup.json`.
Build logs are `output/comp-{frontend-build,release-final,debug}.log`.

**Handoff:** Release and CMake Debug builds complete with zero C++ warnings.
All 173 frontend files match both packaged `webui` copies; all 12 protected
shared-project/device-settings/NAM-preset files are unchanged. No review process
or listener remains on ports 5183/9337. `python build.py dev --run` requires no
pre-running server.

**Not_asserted:** user audition, physical multi-pass recording, actual disk-full
and blocked-decoder cancellation behavior, live buffer capacity and installed
macOS/Linux acceptance. Bounces use the displayed full comp Length, including
unchosen gaps. External piece trims/moves pause replacement until flatten/restore;
automatic conversion of arbitrary external edits to new comp regions is outside
this slice. **96 kHz/16-sample deadline qualification remains pending.**

## Groove exchange (November 16, 2026)

**Scope:** the bounded groove slice in `feature-expansion-plan.md`, independently
of richer comping and library expansion. Main-window Edit / Groove Exchange and
the docked MIDI Transform menu connect a version-1 `.osgroove` timing/optional
velocity document, visual pattern/before-after preview, capture, strengths/swing,
project-bank removal and native-confirmed MIDI application with Undo/Redo.
Imported timing also feeds the existing audio-anchor draft/render/restore path.
No new stretching DSP, realtime audition, foreign groove format, repeated-loop
occurrence editor or library indexing enters this slice.

**Pass — frontend:** all 3,856 tests across 309 files pass; the focused groove
suite has 32 cases. Coverage includes legacy timing-only projects, strict schema
and UTF-8 size bounds, fresh IDs/names, 64-entry capacity, triplets, tempo maps,
zero/half/full strength, swing/order bounds, trimmed source windows, unchanged
boundary notes/controllers, short note durations, release/channel metadata and
stable pair identities. MIDI publication, Undo/Redo, rejection compensation,
later metadata preservation and project retirement are exercised. The final
TypeScript/Vite build and website typechecking pass.

**Pass — native:** all 494 device-free export checks pass, including six new
groove-file assertions: Unicode atomic-write/read round-trip, malformed JSON
write preserving the existing file, exact 64 KiB acceptance, oversized rejection,
invalid UTF-8/null-byte rejection and missing/empty rejection. Reader work is
bounded on a worker. The existing independent metadata/container checks remain
passing. Native device-start, hardware-callback and registration counters stay
zero; this is file/state verification, not physical timing qualification.

**Pass — packaged Windows UI:** 31 checks pass with isolated WebView storage and
real native file I/O, MIDI scheduling and audio-warp rendering. Cases cover actual
Edit-menu entry, Unicode import, portable atomic export, remove/Undo, capture/Undo,
fresh identity in another project, visual-only zero-strength preview, 480/900/1440
layouts, native-confirmed timing/velocity application and Undo/Redo, malformed and
oversized file errors, write rejection, project save/reopen, imported audio-anchor
timing with source offsets/endpoints, restore/Undo and late-import retirement.
No uncaught frontend error or audio-device start/callback occurs. OS file chooser
interaction is bypassed with known fixture paths; the native reader/writer is not
mocked. Overwrite-confirmation arguments are checked, but the OS prompt itself
is not qualified. Layout screenshots at 480 and 900 pixels were visually reviewed.

Evidence: `output/review/groove-exchange-20261116/20261116_093946_groove/`
contains the 494-check report, fixtures and independent metadata manifest.
`ui/result.json`, project/groove fixtures and screenshots contain the final
packaged evidence. Initial menu-locator failures are harness failures and remain
separate from the final report. Test/build logs are
`output/groove-{tests-final,frontend-build,release-final,debug,ui-final,website-types}.log`.
`handoff-integrity.json` records current source/executable/asset hashes and the
12 unchanged protected shared-project/device-settings/NAM-preset files.
`process-cleanup.json` records no OpenStudio/review process or listener on
ports 5183/9337; unrelated work in other repositories was left running.

**Handoff:** CMake Debug and Release builds complete with zero C++ warnings. All
175 frontend files match both packaged `webui` copies. `python build.py dev --run`
needs no pre-running server.

**Not_asserted:** user audition/subjective warp quality, physical MIDI/audio
timing, native picker/prompt interaction and installed macOS/Linux acceptance.
MIDI edits cover one visible source pass (up to 8,192 events / 4,096 paired notes),
preserve note lengths and leave controllers at their original times. Repeated
source loops need one-pass conversion. Library expansion and the other planned
slices remain open. **96 kHz/16-sample deadline qualification remains pending.**

## Library expansion (November 16, 2026)

**Scope:** the separately selected library slice in `feature-expansion-plan.md`.
Starter Library adds an application-local user-audio catalog (chosen roots,
search/tags/favourites, missing/changed-path feedback, rescan/cancel and restart
persistence) and starter insertion into the current project. Insert adds new
instrument tracks at the stopped playhead with captured complete factory states
and optional original phrases mapped through the current tempo map. Preparation,
Undo and Redo await native acceptance. Existing project settings, tracks and FX
are retained. Audio preview remains the existing player; indexed audio opens its
folder in Media Explorer for ordinary import. No new sample pack, DSP, isolated
starter-instrument audition or adjacent expansion enters this slice.

**Pass — frontend:** all 3,879 tests across 310 files pass. The new 23-case library
suite checks tags/limits/Unicode, nonzero-cursor tempo-map insertion, sound-only
insertion, independent track/clip/note ownership, complete factory snapshots,
unchanged existing tracks/settings, no live-input opens and one Undo/Redo.
Injected native preparation/state/schedule failures compensate without publishing
UI tracks/history. Failed Undo compensates removed tracks; failed Redo remains
retryable. Injected project retirement during factory lookup/instrument load
cleans up owned resources without publishing into the replacement. Transport,
locks, loading and recovery states reject insertion. The existing starter tests
remain passing. TypeScript/Vite build and website typechecking pass.

**Pass — native:** all 510 device-free export checks pass, including 16 catalog
assertions. Discovery deduplicates repeated/overlapping roots and ignores unrelated
extensions without decoding them. Search/annotations, changed/missing status,
new-owner restart recall and covering-root removal pass. A deterministic latch
checks cancellation before publication; a generation check retires scans cancelled
before worker execution. A second stale owner cannot overwrite a later disk
catalog. Future, malformed, excessive-depth, trailing-data and invalid-UTF8 files
are rejected and retained. A 103-entry fixture confirms the 100-row page cap.
The existing independent container/tag/decoded-audio gates pass for six outputs.
Native device-start, hardware-callback and registration counters remain zero.
Catalog fixtures establish metadata/state behavior, not decoder or storage-speed
qualification. Cancellation during an already started atomic save may complete it.

**Pass — packaged Windows UI:** 32 checks pass (23 initial, nine in a new process)
with isolated WebView storage and a dedicated catalog path. Actual File-menu entry,
chosen/duplicate/overlapping/unavailable roots, preserving media when removing an
unavailable root, Unicode tags/favourites, all-word search, changed-file rescan,
retained missing paths and 480/900/1440 layouts pass. Starter insertion loads a
real native instrument, keeps the original Saturator state and project notes/tempo,
maps a four-bar phrase across a tempo change from 10 seconds, remains disarmed,
and supports native-confirmed Undo/Redo. Ordinary project save and fresh-process
load retain note identities and the complete instrument state. A fresh process
also recalls catalog roots/annotations/missing paths; sound-only insertion creates
no MIDI clip. Opening indexed audio in Media Explorer adds no clips. No uncaught
frontend error, audio-device start/callback or live MIDI input open occurs.

Only the OS folder chooser is bypassed with known fixture paths; catalog reads,
scans/writes, instrument preparation, MIDI scheduling, Undo/Redo and project
save/reopen use the real packaged native backend. The screenshots at 480 and
900 pixels were visually reviewed. Initial harness failures came from an
un-sought native playhead and an incorrectly named diagnostics method; those were
corrected in the harness, independently of the passing final reports. These
packaged checks do not audition audio or exercise a physical interface.

Evidence: `output/review/library-expansion-20261116/20261116_113256_library-complete/`
contains the final 510-check report, catalog fixtures and metadata manifest.
`output/playwright/library-expansion-20261116/result-{initial,restart}.json`,
catalog/project files and screenshots contain the final packaged evidence.
Logs are `output/library-{tests-final,focused-tests,frontend-build,release-final,debug,native-final,ui,website-types}.log`.
`output/review/library-expansion-20261116/handoff-integrity.json` records current
source/executable/assets, both matching reviewed processes and all 12 unchanged
protected shared-project/device-settings/NAM-preset files. `process-cleanup.json`
records no review/OpenStudio process or listener on 5183/9337; unrelated work was
left running.

**Handoff:** CMake Debug and Release builds complete with zero C++ warnings. All
175 frontend files match both packaged `webui` copies. `python build.py dev --run`
requires no pre-running server.

**Not_asserted:** subjective sound/listening acceptance, physical audio/MIDI I/O,
OS folder-picker interaction, maximum-size/storage-pressure soak behavior and
installed macOS/Linux acceptance. Bounds are 16 roots, 10,000 retained paths,
50,000 visited entries, 16 directory levels, 100 query rows and a 16 MiB catalog;
they are not a total heap cap. Automatic watching, hash-based media deduplication,
MIDI/preset-file indexing, network indexes, larger/sample-based packs and isolated
starter-instrument audition remain outside this slice. The other feature slices
remain planned. **96 kHz/16-sample deadline qualification remains pending.**

## MIDI clip launching (November 16, 2026)

**Scope:** the separately selected bounded MIDI-launching slice in
`feature-expansion-plan.md`. Saved source-window/loop snapshots with canonical
beat events feed existing MIDI/instrument destinations in loop/one-shot modes.
The native launcher clock handles scenes, tempo maps, wraps and cleanup; UI polls
observe state. Capture adds ordinary MIDI alongside existing arrangement MIDI,
with exact same-sample releases and one native-confirmed mixed audio/MIDI Undo.
Audio slots retain their existing modes, media handling and range replacement.
MIDI follow/toggle, gate/legato, native note-ID expression and realtime audio
stretching are separate work. Deadline qualification was not attempted.

**Pass — frontend:** all 3,900 tests across 311 files pass. The focused launcher
selection passes 48 tests across the new MIDI, existing audio and synchronization
suites. Cases cover immutable trim history, beat conversion across tempo changes,
bounded source-loop expansion, baked chance/mute/modifiers, source/release/channel
messages, old/new project round-trips, MIDI/instrument/frozen routing, separate
audio media/relinking, malformed/unsupported/oversized slots, one slot Undo/Redo,
additive capture and same-sample pedal-held releases through ordinary serialization.
Injected MIDI publication rejection compensates UI/native state while retaining
the take. Mixed capture Undo/Redo, rejected Redo retry, destination/tempo errors,
late project retirement and unchanged/changed capture-error identity pass. The
final frontend TypeScript/Vite build and website typechecking pass.

**Pass — native launcher:** all 55 native audio/MIDI launcher assertions pass.
MIDI fixtures check exact absolute onset/loop/release samples, pressure/channel
data, arbitrary block partitions, quantised scenes across a tempo map, live
base-tempo edits preserving current phrase position,
one-shot/transport/seek/republication cleanup, a failed nonblocking lease,
ordinary-key/pedal protection and complete deferred duplicate Note Off drainage.
Reset Controllers preserves held keys while releasing the owner's pedals;
an unmatched ordinary Note Off cannot cut a launcher-held key.
Suppression, outstanding-note overflow, destination velocity automation, mid-pedal
capture/chase, live tempo-edit invalidation and invalid sources/modes pass.
Legacy audio fixtures retain sample/routing/capture/export behavior and explicitly
allow live tempo edits in audio-only capture. Capture materialisation/chase runs
on a worker, never in the callback or ordinary status poll.

An initial new native fixture flattened a single-row `juce::Array` and then
accessed absent status entries. Its row construction and preparation-failure
guard were corrected before the final passing report. The production MIDI
document comes through the JSON matrix parser. This early fixture failure is
not counted as a passing run.

**Pass — shared native reviews:** all ten MIDI/CLAP review cases pass together,
including the primary protocol/route suite, existing CLAP automation, overlap
order, history, seek/state, multiplicity, output queue/policy, RPN and channel mix.
All 510 device-free export checks and the independent container/tag/decoded-PCM
gates for six outputs pass. The export suite retains zero device-start,
hardware-callback and callback-registration counters. The launcher review uses
explicit simulated lifecycle/callback calls, so its counters are distinct from
that export fixture and must not be described as zero-callback qualification.

**Pass — packaged Windows workflow:** 17 assertions use the actual main-window
View menu, MIDI snapshot/destination preparation, supported modes and disabled
MIDI follows, layouts at 480/900/1440 pixels, native launch requests, stock Synth
processing, real capture/insertion, Undo/Redo, ordinary offline export and project
save/reopen. Native diagnostics retain no open live MIDI inputs, and no uncaught
frontend error occurs. Screenshots at 480 and 900 pixels were visually reviewed.
The opt-in `--ui-performance-review` helper advances 128 actual engine callbacks
with a synthetic 48 kHz/1,024-sample device and writes 131,072 stereo float frames;
it verifies that no physical audio interface is open. It is guarded out of normal
app requests and does not open/register a hardware callback. Source playback and
capture callbacks use the configured stock Synth/FX graph, not mocked note/audio
results. Diagnostic lifecycle/callback counters increase for these synthetic calls.

The live and captured-arrangement WAVs pass finite/nonzero signal checks; the
native capture contains four channel-1 A4 Note On messages with retained release
data and tempo-mapped loop intervals. **Diagnostic_only:** target-frequency band
energy and PCM comparison. Maximum decoded PCM difference is 0 over the common
131,040-frame portion; the 2.73-second offline range is shorter than the synthetic
callback file. This observation is not a subjective sound-quality or universal
render-parity gate. User audition remains unasserted.

Evidence: `output/review/midi-launcher-20261116/native.json` and `identity.json`
retain the final launcher report/build identity. `midi-clap-phase-final/qualification.json`
and its case reports retain the shared review. The final export report and metadata
manifest are in `20261116_133847_phase-final-export/`. Packaged reports, WAVs, project,
`audio-analysis.json` and screenshots are under
`output/playwright/midi-launcher-20261116/`. Build/test logs are
`output/midi-launcher-{tests-final,focused,frontend-build,release-final,debug,native,midi-clap-final,export,ui,audio,website-types}.log`.
`handoff-integrity.json` records current source/executable/assets, matching reviewed
binaries and all 12 unchanged protected shared-project/device-settings/NAM-preset
files. `process-cleanup.json` records no owned review/OpenStudio process or listener
on ports 5183/9337; unrelated work remains untouched.

**Handoff:** CMake Debug and Release builds complete with zero C++ warnings.
All 174 frontend files match both packaged `webui` copies. `python build.py dev --run`
requires no pre-running server.

**Not_asserted:** subjective audition, third-party instruments, physical audio/MIDI
and device-loss acceptance, maximum-density/sustained capacity, and installed
macOS/Linux qualification. MIDI 1 shared keys/pedals/controllers cannot provide
independent per-note voice isolation. MIDI-enabled grids require an unchanged
tempo map during capture; existing tempo maps with changes work. Snapshot bounds
are 8,192 projected events per slot and 65,536 per grid; per-lane/block, combined
track/block, 2,048-note-lease and 65,536 capture-event limits report explicit errors.
These limits do not establish CPU headroom or a total heap cap. Other expansion
slices remain planned. **96 kHz/16-sample deadline qualification remains pending.**

## Independent project tabs (November 16, 2026)

**Scope:** the separately selected bounded document-tab slice in
`feature-expansion-plan.md`: at most eight retained documents, one active native
graph and 64 MiB of aggregate serialized snapshots. Project files keep their
existing schema. See [the workflow and limits](independent-project-tabs.md).
No deadline qualification, physical recording or subjective audition was run.

**Pass — frontend:** all 3,936 tests across 312 files pass on the final source.
The final focused tab/rack/bypass selection passes 59 tests. It covers independent
clips/history/path/dirty/view/loop/clipboards/queues with reused track IDs;
snapshot/recall migration, per-tab unsaved/Cancel and Quit; busy/capacity guards;
missing-media/plugin/native-publication rollback and failed-rollback save blocking;
retained-snapshot save/close when inactive media disappears; path collision;
late-reply retirement even after returning to the same command lifetime; native
mutation drain; history-facade subscriptions; exact FX identity rebinding, removed
instance rejection and bounded aliases across 1,000 synthetic switches; and failed
resource replay retaining its history position. Graph restoration notifications
do not become user bypass edits. The frontend TypeScript/Vite build and website
guide typechecking pass.

**Pass — native:** all 519 device-free export checks and independent tag/control/
decoded-PCM checks for six container outputs pass. Nine new checks cover checked
tab-session round-trip, rejected/duplicate/oversized-owner input retaining the
previous file, corrupt/absent input, native transition play/record-preparation
guards and resume. The export fixture retains zero device starts, hardware
callbacks and callback registrations. All 55 audio/MIDI launcher checks and ten
MIDI/CLAP review cases also pass on the final native executable.

**Pass — packaged Windows:** 28 initial-process and seven fresh-process/profile
assertions pass. Real stock Synth presets, audio files and MIDI use reused track/
clip IDs with different tempo, media and send routing. Project B disables the
synth's master send and routes it through its audio track; Project A has no send.
Switching restores the appropriate media, native sends, FX state, view, path and
dirty state. Clip Undo/Redo and host-bypass Undo remain executable after native FX
reconstruction. Missing destination media rolls back. A detached stock-editor
WebView and mixer both reach frontend ready, then retire before switching.
Viewport checks at 480/900/1440 pixels pass; screenshots were reviewed.

Session recall uses a second app process and a distinct WebView profile, loading
the native session file rather than browser storage. Both documents and their
FX/routing/view state return; recalled snapshots are dirty and executable history
is not advertised across restart. The native transition-silence probe advances
two synthetic 48 kHz/1,024-sample callbacks and opens no physical interface.
Both app processes exit normally. Only reminders from review-owned recovery
sessions were dismissed; their files remain retained. Unrelated recovery entries
and user files were left alone.

**Pass — file/signal invariants:** four ordinary stereo exports each contain
48,000 finite, nonzero frames; the paused probe contains 2,048 silent frames.
The two documents produce different PCM. **Diagnostic_only:** maximum decoded
PCM difference is 0 over all 96,000 samples for returning Project A and recalled
Project B. This is controlled stock/media state evidence, not universal vendor
render parity, sound quality or a latency guarantee.

Earlier harness attempts incorrectly asked the stock instrument for a JUCE native
editor (it uses a detached WebView), and encountered unrelated startup recovery
UI. One duplicate work-recovery discovery hit its bridge timeout while the full
frontend suite was running. These attempts are not passing qualification. The
final harness checks tab-owned recovery, retains other reminders with Later,
uses the actual stock WebView and performs normal app exits. Broad/concurrent
work-recovery scan capacity is not established by this slice.

Evidence: `output/playwright/project-tabs-20261116/{initial,recall}.json`,
`lifecycle-{initial,recall}.json`, `audio-analysis.json`, WAVs, native session and
screenshots. Native reports are under `output/review/project-tabs-20261116/`:
`20261116_150545_final-export/`, `launcher-final/` and `midi-clap-final/`.
`handoff-integrity.json` records matching reviewed executable/assets and all
12 unchanged protected shared-project/device-settings/NAM-preset files;
`process-cleanup.json` records no owned app/review process or listener on 5183/9337.
Logs use `output/project-tabs-{tests-final,resource-history,frontend-build,release,
debug,release-assets,debug-assets,export,midi-clap,ui,audio,website-types}.log`.

**Handoff:** CMake Debug and Release builds complete with zero C++ warnings;
frontend assets match both packaged copies. `python build.py dev --run` needs no
pre-running server.

**Not_asserted:** third-party plugin/state/editor acceptance, subjective listening,
physical audio/MIDI/recording/device-loss behavior, large-session/multi-hour capacity,
and installed macOS/Linux qualification. Continuous session journalling, simultaneous
project playback and durable render snapshots remain separate work. Snapshot and
history bounds are not a total heap cap. **96 kHz/16-sample deadline qualification
remains pending.**


## Durable render queues (November 16, 2026)

Development working tree after `e989f7af`; this is not a shipped installer claim.
See [execution contract](feature-expansion-plan.md#4-export-metadata-and-durable-render-queues)
and [supported workflow/bounds](durable-render-queues.md).

**Pass:** full frontend suite 3,937 tests / 312 files, TypeScript/Vite frontend build,
CMake Debug and current packaged webui assets, and website guide typecheck. Native
export regression: **543 checks**, including 24 queue/storage/encoding checks; its
independent metadata script also passes all six WAV/MP3/Ogg tag/control/decoded-PCM
cases. Explicit offline startup reports zero device starts, hardware callbacks and
callback registrations. Evidence: `output/durable-render-tests-final.log`,
`output/durable-render-frontend-build.log`, `output/durable-render-debug-final.log`,
`output/durable-render-debug-assets.log`, `output/durable-render-website-types.log`,
`output/durable-render-native-final.log`, and
`output/review/durable-queue-20261116/20261116_201526_qualification/`.

Native cases exercise copied-media identity/original deletion, changed captured
media, missing/changed plugin binaries and external-resource warnings, path traversal,
existing destinations, finish-before-complete rejection, cancellation, stale cancel
retirement before another job's validation, interrupted discovery, hash-based adoption
of a published output, retry/changed completed-file rejection, export retention on
job removal and checked checkpoint failure. The write-failure fixture uses an
unwritable directory target, **not a physically full disk**. Six encoders consume
the same fixed float fixture. The native fake-plugin case fingerprints an owned
text fixture; it does not instantiate or qualify a third-party binary.

**Pass:** 31 actual packaged Debug/WebView checks (24 initial + 7 recall) with two
separate app processes and WebView profiles. A is queued through the Render dialog,
then its clip/preset changes, A closes and its original source is removed. B uses
same track/clip IDs with different media/preset/tempo/view/send route. Queued A exports
both WAV/FLAC, B returns with its path/dirty/FX/routing and executable clip Undo/Redo.
A long native render accepts cooperative cancellation without publishing its partial
destination. Missing copied media rejects before graph replacement, explicit Retry
revalidates restored bytes, and a newly conflicting destination remains unchanged.
The queue fits at 480/900/1440 pixels (480/900 screenshots visually inspected).
A second job's prepared/running checkpoint survives **induced owned-process
termination**. The fresh app does not auto-run it: Retry then Render uses copied B
media after its original was removed, creates WAV/Ogg and restores the empty active
document. The recall process exits normally. This is a controlled interrupted-prepared
job plus a separate live-cancel case, **not arbitrary crash-point/power-loss coverage**.
Evidence: `output/playwright/dq-20261116-pass3/{initial,recall,lifecycle-initial,lifecycle-recall}.json`,
`queue-{480,900,1440}.png`, and `output/durable-render-ui-final.log`.

**Pass:** independent FFmpeg decode of seven reference/delivery files: finite,
non-silent, exactly 48,000 stereo frames each. Independent RIFF/Vorbis parsers verify
Unicode title, artist/year and WAV ISRC, with Ogg's unsupported ISRC omitted.
`tools/verify-durable-render-audio.py` writes `audio-analysis.json` beside the UI
reports; summary is in `output/durable-render-audio.log`.
**diagnostic_only:** maximum decoded differences over 96,000 samples are zero for
captured A/reference A, restored B/reference B and restarted B/reference B. Shared
master float-WAV versus integer-FLAC differs by at most `5.960464477539063e-08`, as
expected from final quantization. These checks establish deterministic file/state
invariants, not subjective fidelity or third-party parity.

Corrections during this slice: FLAC/AIFF writers inherit a `flush()` that returns
false when unsupported; queue encoding now finalizes the writer and checks its
underlying file stream plus decoded frame/channel counts. Cancellation is retired
before a later job's dependency validation. The older Ogg metadata fixture held a
UTF-8 pointer into a destroyed temporary String; its expected-byte assertion now
keeps the String alive (the independent parser already confirmed valid output).
The native queue fixture moved to a short UUID temporary directory after exceeding
Windows' path-length limit. Earlier failed attempts are retained as diagnostics;
only the final reports above are passing evidence.

**not_asserted:** listening, real external-plugin cold/repeated fidelity or hangs,
physical recording/devices, physically full disks/controller power loss, network or
removable storage, installed macOS/Linux acceptance and independent ASAN/TSAN runs.
**96 kHz/16-sample deadline qualification remains pending.** No timing qualification
or broader optimization cycle was started. The latest Debug build includes the
frontend; `python build.py dev --run` needs no pre-running server. Task-owned app/
browser/server processes and ports 5183/9337 are checked at handoff; unrelated work
is left alone.


## Local reference transcription and video preview zoom - November 17, 2026

Development checkout, not release/hardware qualification. Bounded continuation of
P1.2 plus the requested video zoom/preview review; deadline qualification remains
pending. No broad allocation/low-latency optimisation cycle was reopened.

**Pass:** 4,081 frontend tests in 322 files; after the final preview lifetime/rate
checks, all 40 targeted reference/preview/linked-edit tests pass. Four Python ASR
protocol checks pass. Debug native reference/vault regression passes 37 checks;
production/video regression passes 91, including source timestamp/pixel mapping,
forward decoder reuse, large seeks/loops, RGB byte order at 640x360 and retirement.
Frontend production build, CMake Debug and website guide type checking pass.

**Packaged transcription pass:** 14 real WebView/native checks cover the optional
model's readiness, a synthetic permitted reference, actual offline recognition,
editable unsaved draft, required review, unchanged vault/project until explicit
save, discard, refusal to overwrite an unfinished draft, cancellation, protected
revisioned save and reference cleanup. Corrupting a pinned model metadata file makes setup available
again; restoring its verified bytes restores readiness. The test uses an artificial eSpeak formant
fixture, never a human voice. The worker initially rejected ordinary Whisper tensor
output because that API strips EOS; the adapter now requests structured short-form
output retaining EOS and still rejects token-limited fragments. The final run used
that corrected packaged worker. Shared task results contain ciphertext only.

**Recognition diagnostic_only:** the artificial fixture's wording was not exact
(e.g. "an artificial" became "our official", and "stay on" became "take on").
This is evidence for mandatory human review, not an accuracy or naturalness pass.
The measured approximately ten-second UI sequence includes inference, discard,
cancellation and save; it is not an inference-speed benchmark. Native-speaker
accuracy, human likeness and subjective audio quality are **not_asserted**.

**Packaged video pass:** 21 checks across 1, 5, 25, 100, 250, 500 and 1,000 pixels
per second preserve source picture position and viewport-bounded clip labels.
A 180-position zoom/scroll tour makes zero additional decode requests. The viewer
resumes frame stepping after a seven-second pause, produces 24 distinct frames
in 24 steady native seeks after initial seek preparation, and stops requests on
hide/close. Stopped 33 ms timer wakeups fall from 212 to zero over seven seconds;
hidden repeated close requests fall from 37 to zero over 1.2 seconds.

**Video diagnostic_only:** the fixed tour median is 16.7 ms, p95 17.4 ms, max
18.5-18.7 ms across the two final runs with no recorded browser long tasks; initial large-seek picture preparation
is 215 ms in that run. A preceding cold seek/burst comparison yielded one distinct
picture before the fix and 15 after it, but included decoder startup. The steady
check therefore waits for the requested initial frame separately rather than
claiming instantaneous seeks. An earlier baseline attempt also timed out before
its first picture. These are local synthetic-source observations, not hardware
playback/recording, universal 60 fps, physical A/V latency or codec qualification.
Timeline picture clips remain labels, not thumbnail filmstrips.

Evidence (ignored): `output/review/reference-asr-all-tests.log`,
`reference-asr-final-targeted4.log`, `reference-asr-native/checks.json`,
`reference-asr-production/checks.json`, and
`output/playwright/reference-asr-verified/{checks,diagnostic}.json`,
`output/playwright/video-zoom-{baseline-complete,final,qualified,ready}/result.json`
with screenshots. Failed intermediate harness selections/encoding and the initial
EOS rejection are retained separately; they are not reported as passing app checks.

Final handoff: all 173 frontend files match the Debug `webui`; packaged ASR worker,
manifest and license match source. All five task-owned synthetic references were
removed, and no task-owned review/dev listener remains on ports 9351/5183. The
CMake Debug build is complete; `python build.py dev --run` needs no pre-running
server. The optional verified model remains installed for local use.

### November 18 follow-up on preview cadence and multilingual dubbing

A paired local Release run used the same 1080p60 MP4, audio device, executable and
8.5-second playback/scroll sequence. The viewer now checks the current native frame
during playback when the displayed transport has yet to advance. It skips repainting
a repeated picture. Before/after, the first new picture appeared after 93.2/53.2 ms.
Distinct pictures were 247/252, median frame intervals 33.8/33.8 ms, p95 36.36/35.64 ms
and longest intervals 74.2/40.3 ms. Each run passed ten checks. These are two
measurements on one machine with a 30 fps viewer cap. Raw frame and call samples are
in `output/playwright/preview-clock-{before,after}/playback.json`.

The optional Windows M2M100 worker loaded the pinned int8 encoder, decoder and
original SentencePiece tokenizer. Six offline requests exercised English to Hindi,
Japanese and Bengali, Spanish and Chinese to English, and Hindi to French.
Chinese-to-English and Hindi-to-French matched the published model card examples.
Cold load and generation took 2.25–2.82 seconds for these short phrases on this PC.
Source and output text are in `output/review/m2m-provider-qa/real-model-results.json`.
The model supplies 100 language tags. These samples do not qualify the meaning,
delivery or dialect of every possible pair.

The packaged translation workflow passed 13 checks. The app downloaded or verified the
chosen model, generated drafts in Spanish and Hindi, translated the reviewed Spanish
cue back into English, preserved unfinished drafts while navigating, and retained both
model revisions through Undo, Redo and reopening the project. The final 800-pixel
layout fit without horizontal overflow. See `output/playwright/multilingual-dubbing-r3/translation-checks.json`.

The final compact cue editor run exercised the supplied real MP4 at 1440, 800
and 480 pixels. All 65 packaged checks passed. Desktop showed the cue list beside
the inspector. On both narrow sizes the selected cue collapsed, keyboard focus
returned to the switcher, and the rehearsal and stock generation buttons were
inside the visible panel. The head/tail screenshot was captured with an
unobstructed timeline. Source-frame identities were checked at 1, 5, 25, 100,
250, 500 and 1,000 px/s. The playback-independent scroll/zoom tour issued five
thumbnail requests, at most two simultaneously. Evidence is in
`output/playwright/compact-cue-workflow-final/`.
