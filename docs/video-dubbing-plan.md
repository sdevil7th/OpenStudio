# Video dubbing and speech workflow

November 17, 2026. Development plan authorised by the user. This extends
[speech synthesis](speech-synthesis.md) and section 7 of the
[feature expansion plan](feature-expansion-plan.md). It does not qualify a release.
96 kHz/16-sample deadline qualification remains deferred.

The [November 18 review](video-workflow-review.md) records the current header
and thumbnail behaviour, selection and draft-loss fixes, frame
timing corrections, acceptance results and remaining work.

The [November 26 TTS and dubbing implementation plan](dubbing-implementation-plan.md)
covers alternative takes, timeline replacement, language-specific delivery,
quick narration and drafting timestamped cues from linked picture audio. It includes the packaged Windows test for approving and replacing a reading, reopening the project and exporting a selected-language movie, plus the desktop test for reviewing and importing overlapping microphone cues.

The [36-segment timeline test](video-workflow-review.md#dense-linked-picture-edits-on-november-18-2026)
checks which source frame appears at each visible endpoint after editing,
scrolling, zooming and reopening the project. Nearby endpoints now share a
decoder. Scrolling away cancels work whose pictures have left the viewport.

## SDR source geometry and delivery plan

1. Inspect the original stream once on import. Retain coded dimensions for source identity and record display orientation, pixel aspect and field order. Accept common right-angle rotation, anamorphic pixels and declared interlaced SDR. Reject unsupported transforms or transfers with an actionable message.
2. Use display coordinates for the timeline, monitor and picture crop. Normalize field order, orientation and pixel aspect before crop in the edited export. Keep unchanged-picture copy only where the original presentation metadata survives the mux.
3. Import asymmetric numbered pictures through the desktop app, examine first and last thumbnails, seek in the monitor, crop and export. Compare decoded output dimensions, corner colors and frame order against independent references. Exercise portrait and landscape picture.
4. Measure the existing intermediate-file and rendering limits before increasing canvas or duration bounds. Treat HDR tone mapping, UHD encoding and long exports as separate decisions with explicit storage and color requirements.

### Implemented and verified on November 18

Linked import records coded dimensions and upright display dimensions separately. The timeline head and tail, monitor and crop use an upright square-pixel picture. Edited delivery deinterlaces declared TFF/BFF sources at their frame rate, corrects pixel aspect and applies 0°, 90°, 180° or 270° orientation before crop. Existing projects are inspected by source identity when displayed. Unchanged-picture MP4 retains the original display matrix, pixel aspect and field order. Delivery checks these on the muxed file.

Full HD supports portrait and landscape at up to 60 fps. Larger encoded canvases support up to 3840×2160 in either orientation, 30 fps and 60 seconds per export. The exporter checks staging space for the intermediate segments, final output and all selected audio stems before rendering. Edited exports at Full HD and below retain the 30-minute range. Linked import and complete original-picture MP4 copy accept up to one hour. Copy checks space for the original picture, master WAV, selected stems and muxed audio.

The Windows Debug app with packaged assets passed all 12 import, preview, editing and delivery checks. Independently decoded asymmetric, numbered fixtures confirmed upright 90°, 180° and 270° pictures; the portrait head and tail measured 38×90 and the monitor 108×256. Cropping the portrait changed the expected side of the delivered frame. The top-first and bottom-first interlaced outputs preserved the moving edge on both row parities across five presentation times per source. A six-frame 3840×2160 source produced a 3840×2160 H.264 High MP4. A 1,802-second source opened and exported in 83.31 seconds with identical encoded picture packet hashes, all 1,802 frames and audible audio near its end. Its stereo WAV measured 691,968,104 bytes. The exact one-hour boundary has planner coverage. The desktop run used 1,802 seconds. [Packaged results](../output/playwright/video-display-sdr-final/result.json) [Pixel and long-file measurements](../output/playwright/video-display-sdr-final/independent-pixels.json)

HLG and unrepresentable display matrices stop before creating a linked track. HDR10 original-picture copying is described below. Long edited exports retain their staging and full-file verification cost; a one-hour 1080p30 timeline contains 108,000 frames and over 335 GB of uncompressed 4:2:0 8-bit picture before final delivery. Production-length UHD, unusual VFR sources and hardware display latency need separate qualification. [FFmpeg filter reference](https://ffmpeg.org/ffmpeg-filters.html)

## HDR10 original-picture delivery plan

Test an HEVC Main 10 source authored with PQ, BT.2020 nonconstant-luminance matrix, a mastering display and content light levels. Offer original-picture copy only for this bounded format. Label the monochrome timing reference in the editor and timeline. Before publishing an HDR10 copy, independently read both streams, compare their packet SHA-256, compare declared colorimetry and verify mastering coordinates, luminance and content light levels. Reject edited HDR delivery and incomplete or unsupported HDR metadata. Exercise the exact packaged Copy button and inspect the produced MP4.

The packaged Windows app imported a limited-range HEVC Main 10 4:2:0 MP4, labelled its monochrome timing preview, refused edited export, and delivered an original-picture copy. Missing mastering data and a container primaries mismatch were rejected before adding a track. All 24 input/output packets had identical SHA-256 values, PTS, DTS and durations. Independent inspection confirmed the MP4 `nclx` values 9/16/9, limited range, the original mastering primaries and luminance, MaxCLL 1,000 and MaxFALL 400. All nine gray chart steps remained distinguishable. The runtime performs a whole-stream packet digest and checks container and stream metadata before publishing each HDR10 delivery. The app validates the first decoded group for static mastering/light-level declarations. [Packaged checks](../output/playwright/video-hdr10-delivery-final/result.json) [HDR10 packet and metadata verification](../output/playwright/video-hdr10-delivery-final/hdr10-verification.json)

The stock runtime's original PQ-to-linear experiment clipped both 500 and 1,000 nit patches before tone mapping. That limitation led to the temporary monochrome preview described above. The November 19 implementation replaces it with the color transform below. [FFmpeg filters](https://ffmpeg.org/ffmpeg-filters.html)

## Static HDR10 color-managed editing, November 19

The synchronized viewer and timeline frame images show color from qualifying
limited-range BT.2020/PQ HEVC Main 10 MP4 footage. The bundled runtime converts
10-bit Y′CbCr to 16-bit RGB before applying the PQ transfer, a fixed
luminance shoulder, and Rec.709 gamut compression. The WebView receives sRGB
images. The same transform serves stopped frames, playback and thumbnails.
The viewer labels it **HDR10 · tone-mapped SDR preview**. Ordinary SDR footage
uses its existing preview path. [PQ and HDR source conventions](https://www.itu.int/rec/R-REC-BT.2100) · [FFmpeg lookup filter](https://ffmpeg.org/ffmpeg-filters.html#lut3d)

Choose **Encode edited picture** for splits, trims and crops. The selected range
must be covered by progressive, square-pixel, unrotated segments from one linked
HDR10 source. Crop edges snap to even source pixels for 4:2:0. Edited delivery
uses 10-bit PQ FFV1 and the stereo 48 kHz floating-point mix in Matroska. The
limit is 60 seconds at up to 30 fps and Full HD in either orientation. Select a
range without gaps or tail. **Copy unchanged full picture** still delivers the
original HEVC picture in MP4 for one complete uncropped source.

Lossless encoding preserves the resulting 10-bit PQ samples. Staging keeps the
source's mastering display and content light declarations, then export checks
the muxed color tags and static fields before publication. The inherited
MaxCLL and MaxFALL describe the source. OpenStudio does not recompute them after
crop or resize. [Matroska color elements](https://www.matroska.org/technical/elements.html)

Native HDR display output, hardware display calibration, mixed SDR/HDR
delivery, HLG, dynamic HDR and longer edited HDR timelines remain open.

## Product contract

Import picture and source audio together, prepare a linked picture edit, create
character/language dialogue cues, record or generate alternatives, review timing
against picture, mix, then export and independently inspect the delivered file.
Each imported video has **one video header and one linked-audio header**, as
clarified by the user for P0.2. They form an adjacent linked pair. Splitting
produces segments on that pair. Source audio follows picture moves/trims/splits by construction.
Deleting only source audio disables its contribution and hides its waveform while
retaining the source for Restore/Undo. Empty owned audio lanes disappear; unrelated
tracks and original files must never be deleted. Picture trim and spatial crop are
different operations. Picture overlap initially selects the uppermost enabled
picture, while audio layers mix according to their own mute/routing controls.

## Adopted speech requirements

The user explicitly adopted **all** the compared OmniVoice capabilities:

- Broad multilingual synthesis and explicit language selection, with supported
  languages declared per engine and native-speaker acceptance per advertised set.
- Reference voice cloning, described voice attributes/design, and stock/automatic
  voice selection, with stable reusable character assignments.
- Reference audio plus editable transcript; optional local automatic transcription.
- Speaking-speed and target-duration controls; expose only controls an adapter
  actually implements. Measure actual output rather than trusting requested length.
- Non-verbal expression and pronunciation controls, including per-language handling.
- Reusable protected voice prompts, long-text chunking, and resumable batch inference.

These are product requirements, not a claim of implementation or equal quality in
600+ languages. Translation, word alignment and lip synchronisation are separate
stages. Never silently cut words to fit a cue. Retain alternatives and explicit
acceptance, provenance, cancellation, project ownership and Undo.

OmniVoice's code is Apache-2.0 but its current official model card declares CC-BY-NC
weights. Resolve permitted use before selecting/distributing those weights for
commercial dubbing. Qwen's current integrated checkpoint lists Apache-2.0. Model,
codec, transcription model and package licences/revisions need independent review.
No new model download is authorised merely by saving this plan.

## Ordered slices and stopping conditions

| Priority | Work | Completion gate |
| --- | --- | --- |
| P0.1 implemented in development | Linked import, one header per video, durable source/stream metadata, source audio, explicit linked edits, audio removal/restoration, Undo and project/media recall | Automated source/app checks complete, including published bundled FFprobe; user acceptance and broader installed-platform checks remain open |
| P0.2 implemented in development | Paired video/audio headers using the existing header style; retained scaled decoder, native transport-clock scheduling, frame stepping, bounded frame storage, direct linked timeline gestures and spatial crop | Automated native/frame and packaged interaction checks; physical display/audio latency, broad codecs/high-resolution performance and installed-platform acceptance remain open |
| P0.3 implemented in development | Actual DAW master mix into edited-picture H.264/MPEG-4 MP4 or lossless Matroska; conservative unchanged-picture copy; optional stems and SRT sidecar | Native and packaged decoded-output checks pass within the contract below; user audition, physical sync and broad codec/platform acceptance remain open |
| P1.1 implemented in development | Dialogue cue sheet, speech subtitle import, character/language assignment, rehearsal/review, pre/post-roll, takes/status | Automated short-scene, accepted-take, save/reopen/collection and rehearsal ownership checks pass; physical recording/listening and display sync remain unasserted |
| P1.2 bounded controls/fit, character bindings and protected transcripts, optional English reference transcription and ten cloning output languages implemented in development; broader requirements partial | Installed-language filtering, stock rate/pitch, measured fit feedback, retained timing alternatives, reusable project character voices, reviewed reference-text conditioning and explicit cloning languages; other adopted controls/phrase alignment remain open below | Functional checks for installed English voices, bounded timing, exact voice/reference identity, encrypted transcript revisions, Undo and project recall; exact-artifact listening, native-speaker sets, broader controls and phrase alignment remain unqualified |
| P1.2/P2 preparation implemented in development | Reviewed stock-voice suggestions, spoken-spelling dictionaries, stock SSML emphasis/line pauses, editable phrase cues, reviewed translation alternatives and retained sequential cue batches | Native/packaged generation, stale-snapshot, explicit retry, restart/resume, Undo and recall checks; listening remains open |
| Original voice design implemented in development | Explicit optional 1.7B VoiceDesign setup, described samples in ten languages and reviewed protected references reusable through existing character speech | Real sample/reuse, protected description, provenance, Undo, deletion, collection and restart verified; attribute matching/voice quality still require audition |
| November 18 development implementation | Cue-driven recording with count-in and sample-clock punch, measured editable stock word starts, reviewable acoustic word starts for short English, Spanish and German takes, warm cloning within a reviewed batch, compact and multilingual offline translation drafts, Windows en-US word pronunciation and ten-language directed VoiceDesign takes | [Implementation and checks](video-workflow-review.md) |
| Two-speaker dubbing in development | Review two assigned characters against picture using isolated takes or an authored stereo microphone pair. Correct or mark word starts and apply both together. Direct up to eight selected word occurrences in a Windows en-US take with IPA and/or pauses. | [Workflow and human-reference results](speech-synthesis.md#align-two-speakers-against-picture) |
| Remaining model/inference work | Conversation coverage, mixed-track speaker separation, calibrated confidence, translation quality by language pair and additional provider-qualified expressive/phonetic coverage | One permitted model/language pair and a reviewed fixture per extension |

Close one slice after its stated checks. Do not repeat broad optimisation or start
another model/provider automatically. P0.2 does not include muxed video export, automatic translation, lip animation,
model-quality acceptance or a claim of physically calibrated display/audio sync.

## Header and clip controls

### Actual-video acceptance — November 17

The explicitly selected `<private-video>.mp4`
(201,900,404 bytes, 24.15 seconds, 1920×1080/60 H.264, stereo 48 kHz AAC) now has a
bounded real-file acceptance pass. It uses normal packaged-app startup and the
existing Audient ASIO device, with an isolated frontend profile. Import, live
moving-picture/audio playback while scrolling/zooming, source-frame stepping,
timeline mouse movement and edge resizing, linked trim/split/crop, source-audio
removal/Undo, save/reopen and three actual video deliveries pass. The original
file's SHA-256 is unchanged. This supersedes the earlier fixture-only status for
this one file; other Videos-folder files remain untested.

The pass caught a real failure: moving playback could retain its stopped frame
forever. A fixed 12-frame decoder-distance rule could repeatedly restart a decoder
which was still catching up; the default Windows 4 KiB pipe also made raw-frame
transfer slower than the required preview rate. Forward-seek detection now allows
elapsed clock progression, and only the preview worker requests a bounded 1 MiB
pipe. Existing child processes keep their default capacity. Backward/large seeks,
bounded image storage, idle retirement and cancellation remain in place.

Finished movie export is already part of the application. Users do not need a
second application to combine the DAW mix with picture. This run verifies edited
1080p60 MPEG-4/AAC MP4 and FFV1/float-PCM Matroska, and a complete original H.264
picture stream copied to MP4 with the DAW audio. That initial run used the previous
**26.76 MiB** runtime and a system FFprobe. The subsequent bounded runtime slice
below adds bundled FFprobe and edited H.264; the earlier evidence is retained.

Basic final-picture editing includes move, duration edge trim/resize, split/cut at
cursor, segment deletion, crop, source-audio removal/restoration and output canvas
selection, with linked timing and Undo. This does not imply arbitrary playback-speed
changes, free-transform/overlay compositing or a transition suite. The November 18
SDR delivery checks above extend the original 1080p bounds.

[Detailed QA](testing.md#actual-video-acceptance-november-17-2026) distinguishes live
device processing and independently decoded file alignment from heard output,
physical display/interface sync and broad codec/platform acceptance. **Deadline
qualification remains deferred/pending.**

### Bundled FFprobe and edited H.264 — November 17

The source-built, published `8.0.1-openstudio.2` runtime includes FFprobe and
Windows Media Foundation software H.264. MP4 initially selects H.264 when the
capability check succeeds. MPEG-4 Part 2 remains an explicit alternative;
unavailable/failed H.264 never silently substitutes another codec. Encoding uses
High profile, NV12, no B frames and a canvas/frame-rate-based 2–30 Mbit/s bitrate.
Windows media components are required. Matroska and conservative picture copy
retain their existing contracts.

The published EXE/DLL payload is **27.10 MiB**, an increase of **342 KiB (1.25%)**
including the 195,072-byte FFprobe executable. The initial native candidate was
27.15 MiB. No encoder DLL, GPL component or model is added.
Build tools and complete corresponding source remain outside the application.
The selected real-video workflow is repeated with system media tools excluded
from PATH. Startup recovery discovery now has its own joined worker queue so a
large recovery history cannot block video capability/frame work.

The published `.2` runtime and source assets passed the existing release workflow
and are pinned in the checkout. The old `.1` release remains unchanged. Same-version
local development files no longer take precedence over published files; unpublished
candidate Release builds remain blocked. Installed-release qualification is recorded
separately from broader codecs/platforms, listening and physical A/V sync; this is
not a universal delivery guarantee. See [runtime policy](ffmpeg-runtime.md)
and [verification](testing.md#bundled-ffprobe-and-edited-h264-november-17-2026).
**Deadline qualification remains deferred.**

### Installed Release qualification — November 17

Runtime publication/pinning is complete. A fresh-output, private Windows `0.1.10`
Release candidate uses the published files and passes the same personal-video
29 app / 15 decoded checks locally. Isolated Windows CI passes installation,
runtime validation, 100 normal-mode and 91 safe-mode window assertions, 94 native
checks including H.264 export, and uninstall.

**Installed acceptance remains partial:** additional scripted video-control checks
cannot connect to the CI WebView debugging port. Three attempts retain that failure;
browser debugging flags/listeners are absent despite the launcher's settings. An
explicit environment experiment did not resolve it and was reverted locally.
The same 28-control regression passes on the local Release build. The cause remains
unresolved; this is not a passing overall installed-automation result. AGENTS.md's
three-attempt stop applies. The user is asked to test the installed video controls
later using the candidate in `dist/video-runtime-windows/`.

The application stays private; no application tag/feed or Store package is updated.
Physical Windows 10/11/upgrade/policy, recording, listening and calibrated sync remain
open. [Detailed evidence](testing.md#runtime-publication-and-installed-release-qualification-november-17-2026)
separates these results. **Deadline qualification stays deferred.**

### November 17 interface and timeline review

The generic **Production Tools** window caption is retired. View/Command Palette
entries and actual editor headers now name the task: **Dialogue & Dubbing**,
**Speech & Voices**, **Video & Export**, **Project Versions & Review** and
**Score Exchange**. Existing action IDs remain compatible. The cue list and selected
script sit side by side on desktop and stack on smaller containers. Cue selection
persists when switching editors. Save/generate actions are prominent; timing,
recordings, imports, preparation and setup use named disclosures. Installed-voice
and reference-voice generation are explicit alternatives, with one visible at a
time. Voices load automatically; refreshing remains available. Detailed guidance
moves to a single **Help** panel instead of occupying the work area. Errors, live
status and explicit setup/permission decisions stay at their controls.

A static design pass preceded implementation and was compared with actual packaged
screens at desktop, 800 px and 480 px. Research informed the interaction hierarchy:
[ElevenLabs speaker cards/settings](https://elevenlabs.io/docs/eleven-creative/products/dubbing/dubbing-studio),
[Nuendo's cue/ADR workflow](https://www.steinberg.help/r/nuendo/15.0/en/cubase_nuendo/topics/adr/adr_c.html)
and [Premiere's head/tail thumbnail mode](https://community.adobe.com/announcements-732/now-in-beta-smoother-faster-timeline-311888).
These are interface references, not claims that OpenStudio implements their models
or full ADR features.

Linked video clips now show decoded source head and tail frames below the clip
title, updating with trims, splits and Undo. A very narrow clip shows only the head
when both cannot fit; at widths too small for an image it retains its clip body.
When both ends are off-screen, one representative frame identifies the visible
portion after scrolling settles. Crop is reflected without a new source decode.
These are source-frame previews on the current source frame grid; broad VFR and
codec qualification remains open. There is no continuous full filmstrip mode yet.

Thumbnail generation is background-only: 160×90 maximum JPEGs, two active native
requests, one decoder/filter thread per thumbnail process, a 64-entry ready queue
and up to 256 deferred visible interests. Off-screen queued work is withdrawn.
Source identity, stream and quantized frame keys deduplicate across clips and zoom
levels. The mounted timeline owns a 16 MiB / 192-entry cache accounting compressed
strings and decoded pixels; this is not a total browser heap cap. Retirement clears
the owner and rejects late publications. Mounted Konva nodes can temporarily retain
an evicted image. No playhead-driven thumbnail polling or audio-callback work is added.
See [verification](testing.md#project-editor-redesign-and-video-thumbnails-november-17-2026).
**96 kHz/16-sample deadline qualification stays pending.**

Planned header controls include name/colour/source status, source-audio lane visibility, picture enable,
edit lock, A/V-link status, source-audio mute/gain, thumbnail/frame-number display,
viewer and dialogue-cue entry points. More menu: restore source audio, relink,
proxy setup, media information and remove video. Implemented controls must be
distinguished from future controls; do not show inert buttons as completed features.
Split, trim, move and crop belong in the clip editor/toolbar. Frame stepping and
timecode belong in the viewer/transport. Record-arm belongs on dialogue tracks.

## Architecture and timing

JUCE owns audio playback/mixing and the authoritative clock. Video workers own
inspection, decoding and encoding. React owns the cue editor/review UI. Isolated
Python adapters use Transformers/PyTorch for supported speech models. Diffusers
is optional for a model that actually requires it; a diffusion architecture alone
does not imply that dependency. Keep Qwen's pinned environment isolated from
OmniVoice's different Transformers dependency.

Use rational frame rates and explicit source presentation timestamps. Video/audio
must share one source-time mapping; sample-rate conversion alone does not cause
drift. Retain stream choice, channel layout, duration and file identity. Missing
media and unsupported metadata must fail visibly. Original recordings are immutable.
Project collection/relinking must include retained picture and extracted audio,
including muted/removed-audio restoration sources.

For delivery, test numbered frames with matching flash/click events at start,
middle and end; 24/25/30, 24000/1001, 30000/1001 and 60000/1001; VFR input;
nonzero stream offsets; non-keyframe cuts; sample-rate conversion; multiple audio
layers; FX latency; AAC encoder delay; and explicit tail/end handling. Inspect
the actual muxed output, not merely separate render durations. Exact PCM timing
and frame selection are functional checks; pronunciation, naturalness and speaker
likeness require listening. Prior audio-only exports do not qualify A/V export.

## P1.2 bounded speech controls and timing fit

This continuation uses the existing adapters and bundled Signalsmith library. No
new provider, model/runtime download or optimisation cycle is started. Open speech
generation from a selected Dialogue & Dubbing cue to keep that cue selected in
Speech & Voices. **Available speech controls** explains each adapter's actual bounds.

- **Installed Windows voices:** filter the actual catalogue by language; choose a
  voice explicitly. Cue language labels must match the voice's primary language
  (regional variants are shown, not translated). Rate remains 0.75–1.5; stock pitch
  adds 0.8–1.2 of the engine's relative tone setting, not semitones. Individual voices
  may restrict it. The selected language, rate and optional pitch persist in output
  attribution. Controls are local to the open panel unless explicitly saved as a
  character binding in the continuation below. Legacy results omit pitch and retain
  their earlier meaning.
- **Experimental Qwen cloning:** the existing adapter remains at normal
  generation rate/pitch with a permitted reference. A conflicting cue language now
  rejects visibly. Upstream capabilities do not imply support in this adapter.
- **Measured timing:** inspect an original result against the saved cue. The panel
  shows actual file duration, available interval and overrun/spare time. A stock-rate
  estimate can populate the next request's controls; generation is still explicit,
  measured again and never retried in a hidden fit loop. No exact model-duration
  guarantee is made.
- **Create timing-fit alternative:** explicitly render the whole retained original
  phrase into the saved cue interval. Source files up to 30 seconds and target
  intervals of 0.5–30 seconds are allowed, with target/original duration 80–125%.
  Cloned output must remain under 20 seconds. Other ratios require a rewrite,
  explicit regeneration or cue extension. Original script/cue identity, language
  and source hash are checked. Fitted audio cannot be fitted again; select the
  original to make another alternative.

The offline native renderer requests transpose factor 1, scales pauses along with
speech, primes and flushes the stretch engine and compensates its latency. Output is
float WAV at the source sample rate/channel count; the target rounds down to a
source sample so it cannot overrun the cue. The whole input is consumed rather than
cutting words or changing playback rate/pitch together. This is **duration fitting,
not word/phrase alignment or lip sync**. Spectral processing may sound different;
quality, pronunciation and likeness require audition of the exact alternative.
There is no claim of artifact-free or transparent stretching.

An owned cancellable background task journals the derived file, parent request/hash,
original and target duration, ratio, algorithm and original voice/rate/pitch/reference
attribution. It reuses the 64-request history bound, rejects existing request IDs
and publishes only a validated complete WAV. Recovery can verify a published result;
it does not automatically retry fitting or generation. Source files are never
replaced. A fit creates no project edit: adopt it explicitly, then review/accept it
before dialogue insertion. Adoption, acceptance and insertion retain Undo/Redo;
adding an alternative preserves prior acceptance. A changed script/timing/assignment
cannot silently receive a stale result. Sub-nanosecond native JSON rounding is
allowed, not a meaningful timing edit. Adopt both original and fitted results if
both should travel in project collection; an unadopted original remains in local
speech history, not automatically in the portable project.

**Stopping condition for this continuation:** the bounded controls/fit implementation
and targeted native/frontend/packaged checks are complete; see [QA](testing.md#speech-controls-and-timing-fit-november-17-2026).
Hardware/listening and installed-platform acceptance remain unasserted.
96 kHz/16-sample deadline qualification remains pending.

**Current remaining requirements:** native-speaker/voice-attribute acceptance,
emotional/non-verbal instructions, phonetic pronunciation, automatic forced
alignment, warm-model/prompt reuse and machine translation. The later preparation
continuation below implements catalogue suggestions, spelling dictionaries, stock
SSML, editable phrase cues, reviewed pasted translations and resumable batches.
The original-voice design continuation below adds a separate checkpoint. The
adopted OmniVoice capability set remains the product target; this does not
establish feature/quality parity.

Implementation references: Microsoft's [rate](https://learn.microsoft.com/en-us/uwp/api/windows.media.speechsynthesis.speechsynthesizeroptions.speakingrate?view=winrt-26100)
and [pitch](https://learn.microsoft.com/en-us/uwp/api/windows.media.speechsynthesis.speechsynthesizeroptions.audiopitch?view=winrt-26100)
contracts, [Signalsmith fixed-length stretching](https://github.com/Signalsmith-Audio/signalsmith-stretch#ending),
and [Qwen's separate Base clone API](https://github.com/QwenLM/Qwen3-TTS/blob/main/qwen_tts/inference/qwen3_tts_model.py).
Checked November 17; the shipped adapter behavior above, not the upstream feature
list, determines available controls.

## P1.2 reusable character voice and control bindings

This bounded continuation adds one optional voice binding per project character
(within the existing 128-character limit). From a saved, assigned speech cue in
**Dialogue & Dubbing**, open speech generation. Under **Speech & Voices**:

- Choose an installed stock voice and rate/pitch, then **Save stock controls for
  character**. The binding stores its exact provider/voice ID, display name,
  installed language and controls. It is reused by every cue assigned to that
  character; it does not overwrite other characters or cue language labels.
- Alternatively, select an existing permitted protected reference and **Save
  reference for character**. This stores its ID, audio hash and a fingerprint of
  its permission/interval record, with an explicitly selected output language and normal controls.
  It does not copy private reference audio, paths or permission text into the binding.
  Generations continue to retain the existing full source/permission attribution.
- **Check character voice** verifies actual availability; **Generate with character
  voice** rechecks it immediately before an explicit request. **Load character stock
  controls** only fills the ordinary controls; it never starts generation. Both the
  character and cue language labels must match the chosen voice's primary language
  (or be unspecified). There is no automatic translation or relabelling.
- **Save/replace/clear** each use project Undo/Redo. They change defaults for future
  requests, preserving accepted takes, existing results and inserted audio. Editing
  character name/default language retains its binding; a conflicting language blocks
  future use until explicitly corrected. Clear does not delete protected references.

The binding survives project save/reopen, collection and relinking. Windows voices
must be installed on the destination; cloning references remain protected for their
original Windows user and are not included in portable projects. Missing voices,
changed reference/permission records and unavailable runtimes fail visibly. The app
does not substitute a default voice, re-register references, download a model or
start setup. Choose and save a replacement explicitly. Old projects without bindings
remain valid; older app builds can discard this optional metadata when saving.

**Stopping condition:** one saved binding per project character, native stock
generation, permission-identity rejection, Undo/accepted-take retention and packaged
restart/collection checks close this development slice. See [QA](testing.md#character-voice-bindings-november-17-2026).
No cross-project preset manager, automatic casting, per-cue binding overrides,
new provider/model, reference transcripts, cloning-language expansion or inference
optimisation entered the character-binding slice. References use the existing protected vault;
that slice did not requalify clone inference/listening. Protected editable reference
transcripts and the reviewed optional transcription adapter are separately recorded
below. Hardware/listening acceptance remains open and **96 kHz/16-sample
deadline qualification remains pending**.

## P1.2 protected editable reference transcripts

**Bounded scope:** add, review, edit and clear at most 1,000 plain-text characters
for the exact retained 3–15 second reference interval. English only, using the
already pinned Qwen3-TTS 0.6B Base runtime. No new model/package download, automatic
transcription, translation, language expansion, prompt cache or inference optimisation.

In **Local voice cloning**, select a permitted reference and **Load saved reference
transcript**. Enter the words spoken in that interval, not the new dialogue text.
Tick **I checked these words against the exact permitted reference interval**, then
**Save protected transcript**. Editing resets that review checkbox. **Discard
transcript draft** restores the loaded words; unsaved drafts never reach generation.
**Clear saved reference transcript** removes the saved words and returns future
requests to speaker-reference-only mode. It preserves the audio/permission record.
Load again to discard a stale draft after another app instance has saved an edit.

Words are stored only inside the Windows-user-encrypted reference envelope, and
loaded into memory for explicit editing or inference. Saving uses an encrypted
temporary file and checked replacement. A monotonically increasing revision and
text hash protect compare-and-save and generation; a stale editor cannot overwrite
newer text. The same per-reference lease excludes edits/deletion during synthesis.
Clearing advances the revision too; no private transcript history is retained.
These are shared local-vault edits, outside project Undo. Project/track/clip data
and accepted audio are unchanged. Character binding save/replace still uses Undo.

Catalogues, generated provenance, character binding fingerprints and project
collection retain only transcript version/revision, English tag and hash, never
the reference words. A saved character binding must be explicitly reviewed and
saved again after any transcript revision. Missing/deleted references do not prevent
playback/export of accepted results. Clear/delete removes current vault words;
it does not erase generated audio, earlier project attribution or filesystem backups.

Legacy references without transcripts keep the existing speaker-only behavior.
Editing upgrades the encrypted envelope to version 2, which older native builds
reject instead of silently ignoring the new conditioning. The worker decrypts the
current record, validates its words/hash against captured metadata, and passes the
saved transcript to Qwen's reference-text mode. It never takes reference words from
an unprotected job file. The existing seed, 250-token/end-of-speech check, 160-character
new-cue bound, under-20-second output limit and cancellation ownership remain.
The result records a distinct reference-text generation policy. Provider exceptions
are sanitized so arbitrary tokenizer/model errors cannot copy private words into
history. No fallback to speaker-only generation occurs after a transcript error.

The installed `qwen-tts==0.1.1` source and the [upstream Base API](https://github.com/QwenLM/Qwen3-TTS/blob/main/qwen_tts/inference/qwen3_tts_model.py)
were checked: reference-text conditioning uses `ref_text` with
`x_vector_only_mode=false`; speaker-only mode ignores reference text. This changes
conditioning, not a promise of pronunciation, naturalness or likeness improvements.

**Stop after** native encryption/revision/locking/legacy tests, worker protocol
checks, one synthetic-reference inference and packaged edit/restart/project checks;
see [dated QA](testing.md#protected-reference-transcripts-november-17-2026).
Automatic local transcription is implemented in the separate continuation below.
Human-reference audition, installed-platform
acceptance and **96 kHz/16-sample deadline qualification remain pending**.

## P1.2/P2 dubbing preparation and resumable batches

November 17 development follow-through after `e989f7af`. **View > Dialogue &
Rehearsal… > Dubbing preparation** now provides:

- **Project pronunciation dictionary:** up to 64 `language | written text | spoken
  spelling` entries. `und` applies globally; a regional entry overrides the primary
  language, which overrides `und` for the same written text. Matching is literal,
  case-sensitive, longest-first and single-pass; replacement text is never matched
  again. Both providers show the actual spoken preview, enforce their expanded-text
  limits, and retain exact substitutions/spoken text with generated provenance.
  The saved cue script stays intact. This is reviewed spelling, not IPA/phoneme
  control or a pronunciation-quality guarantee. Dictionary save/clear uses project
  Undo and travels with the project; private reference words remain separate.
- **Find a stock voice:** after loading actual Windows voices, request an installed
  name or reported male/female preference. Suggestions filter to the saved cue's
  primary language and rank real catalogue attributes, locale and default status.
  Selection and saving remain explicit. Unspecified or unavailable languages produce
  no suggestion. Age, accent, emotion or timbre are not inferred; this does not
  create a new voice from a description.
- **Stock speech emphasis / Stock pause between lines:** neutral/moderate/strong
  emphasis and 0–2,000 ms between newline-delimited phrases, implemented through
  escaped, app-authored SSML using Microsoft's
  [synthesis API](https://learn.microsoft.com/en-us/uwp/api/windows.media.speechsynthesis.speechsynthesizer.synthesizessmltostreamasync?view=winrt-26100).
  No arbitrary SSML, remote lexicons or audio tags are accepted. A voice may reject
  controls explicitly. These settings save/load with stock character bindings and
  apply to batches. They are not exposed as Qwen Base expression capabilities.
- **Plan speech phrases:** an unrecorded saved cue can become up to 32 editable
  phrase cues, initially at most 160 characters each. Whitespace scripts split at
  word boundaries; unspaced East Asian text may split at Unicode character boundaries.
  Initial duration is proportional to text length, not measured word alignment.
  Edit start/end/text, review every boundary against picture, then apply. Text must
  preserve every non-whitespace character in order; anchors must be finite, ordered,
  nonoverlapping and inside the original interval. Apply replaces the source cue in
  one Undo step and preserves its character/language/notes. Retained takes block
  this operation so accepted media cannot be detached or silently reassigned.
- **Reviewed translation alternative:** paste and explicitly review target text and
  language. A new cue retains the interval and source-cue note, while the original
  script/audio remain intact. The alternative starts unassigned and needs a matching
  character/voice. Creation is one Undo step. No translation model/service is called.
- **Resumable speech cue batches:** choose 1–16 saved speech cues with verified
  character bindings, then prepare a journal before running. It captures each exact
  cue, provider, voice/reference identity, language, delivery controls and dictionary.
  One native request runs at a time. Completed requests are verified and skipped on
  resume, including publication before the queue completion write. An error stops
  later cues; cancellation leaves them queued. A retry requires an explicit action
  and new request IDs for failed work, preserving prior history/audio. Inspect again
  after an interrupted run; changes to unfinished cues/bindings/dictionary require
  a new batch. Review and retry never overwrite an already published request.

Batches support app restart and retain up to 32 local journals per project, at most
2 MiB each. The November 26 implementation raises the speech-history limit to 2,048. Forgetting
a history entry retains its media, and forgetting a batch retains history/audio.
Journals are machine-local and do not travel with project collection; adopt results
explicitly to collect their WAV/provenance. **Use batch result as cue take** uses
the existing Undoable adoption path and preserves previously accepted choices.
Each cloned cue still loads the model independently: no warm worker or persistent
speaker-embedding cache was added. Existing four-thread Qwen worker and task timeout
limits remain. There is no silent per-cue fit, auto-acceptance, insertion or retry.

Old projects without these optional fields remain valid. New dictionaries, stock
delivery bindings and spoken provenance round-trip without a schema version bump;
older builds can discard these optional controls, so reopen in the current checkout.
They still play retained WAVs. QA is recorded in
[dubbing preparation](testing.md#dubbing-preparation-and-batches-november-17-2026).

### Status of the original implementation gates, November 18

| Requirement | Development result and remaining boundary |
| --- | --- |
| Designed-voice quality | Written delivery direction produces retained synthetic takes in ten supported languages. Intelligibility, likeness and adherence to the requested delivery require audition. |
| Expression and pronunciation | Installed Windows en-US voices accept IPA and/or a 1–2,000 ms pause at up to eight word occurrences. VoiceDesign accepts written direction in ten languages. Additional phonetic alphabets, timed performed sounds and equivalent controls for cloning need provider support. [Stock controls](speech-synthesis.md#direct-individual-words-in-a-stock-take) |
| Acoustic alignment | Pinned English or multilingual Whisper Tiny checks eligible 0.5–20-second English, Spanish or German takes. A single take or each side of an overlapping pair can receive a partial draft with missing words left blank. Editors can seek, correct and mark words against picture. Applying a completed map keeps the original recording identity and which starts the model proposed. Mixed-track separation, whole-line recognition and confidence calibration remain open. [Human-reference check](speech-synthesis.md#human-reference-check) |
| Warm cloning | Reviewed batches reuse one owned process and one validated protected prompt. Per-cue consent, model and transcript checks remain active. Cancellation retires the process. |
| Machine translation | Optional local OPUS-MT (English to Spanish) and M2M100 (100 language codes) produce reviewable drafts. Six multilingual directions were exercised with real weights, including Hindi/French and Chinese/English. Creating a timed alternative requires explicit review. Native-speaker meaning/style acceptance remains open. |
| ADR | An ordinary armed input track can punch a saved cue after count-in. The completed take stays in the cue until explicitly accepted and inserted. Physical picture latency and calibrated lip sync remain separate checks. |

### Model and ADR feasibility review — November 17

This is a concrete follow-up order, not a claim that these features were added by
the actual-video pass. Close each slice at its listed gate before expanding scope.

| Follow-up | Feasibility and bounded completion gate |
| --- | --- |
| Warm model/reference-prompt reuse | Implementable host work using the existing model. Own one worker for a reviewed batch, cap request count/residency, invalidate reference/transcript revisions, release it on completion/cancel and compare fresh/warm controls/output. No new weights are inherently required. OmniVoice also documents reusable saved clone prompts in its [Python API](https://github.com/k2-fsa/OmniVoice#reusing-a-cloned-voice-across-sessions); that does not provide OpenStudio's worker lifecycle automatically. |
| Cue-driven ADR record/count-in | Implementable from existing dialogue cues, native punch ranges, recording preparation/finalization, metronome and retained takes. Add an explicit armed destination and reviewed cue run; pre-roll/count-in, sample-clock punch, cancellation/device-loss handling and native-confirmed take association must work together. Gate on boundary/Undo/recovery tests, then physical recording acceptance. Existing rehearsal deliberately does not call Record; this is missing coordination, not a missing recorder. |
| Automatic word alignment | Feasible with a separate language-qualified aligner. [WhisperX](https://github.com/m-bain/whisperX) uses wav2vec2 forced alignment for word timestamps. Pin the selected weights/dependencies/licences, align actual output against reviewed text, expose uncertain words/editable anchors and validate boundaries. English reference transcription and proportional phrase planning do not already supply this. |
| Machine translation drafts | Feasible with a separate translation model; [M2M100 418M](https://huggingface.co/facebook/m2m100_418M) publishes MIT weights and a 100-language text-translation workflow. Start with declared source/target languages, retain source/model identity and require review before cue replacement. Meaning and dubbing suitability still need language acceptance. OmniVoice's TTS language selection is not translation. |
| Expression and phonetic controls | [OmniVoice](https://github.com/k2-fsa/OmniVoice#non-verbal--pronunciation-control) documents non-verbal tags and English CMU/Chinese pinyin controls; its [generation parameters](https://github.com/k2-fsa/OmniVoice/blob/master/docs/generation-parameters.md) include speed/duration. Its published model card declares [CC-BY-NC weights](https://huggingface.co/k2-fsa/OmniVoice#license), distinct from Apache-2.0 code, so unrestricted commercial dubbing cannot be assumed. Qwen's [CustomVoice API](https://github.com/QwenLM/Qwen3-TTS#custom-voice-generate) accepts instructions for supported preset speakers; the installed Base cloning adapter does not. Pin a permitted adapter and expose only controls/languages it actually supports, with exact provenance, rejection of unsupported requests and audition. No model was installed by this review. |
| Lip-sync scope | Audio phrase timing and editable aligned anchors are feasible extensions of the existing explicit fit alternatives. They do not guarantee matching every mouth shape or phoneme. Automatic mouth-animation/picture synthesis needs a separate model, permission/licence/resource review and visible-video acceptance; it is outside basic DAW video editing and is not promised as a small ADR extension. |

The redesigned speech workflow has been exercised with real stock/Qwen/VoiceDesign
output files and checked visually in the packaged app. This is functional and UX
evidence; no subjective listening verdict, human-cloning likeness or voice-attribute
quality is claimed. Native-speaker and user listening acceptance remain open.

## Optional original voice design — November 17

**Implemented in development, with listening acceptance open.** In **Speech &
Voices > Voice reference**, expand **Design an original voice (optional)**. The
ordinary cue editor stays compact; setup and sample-script controls are disclosed
only when requested. The existing 0.6B Base adapter is unchanged. A separately
pinned [Qwen3-TTS 1.7B VoiceDesign checkpoint](https://huggingface.co/Qwen/Qwen3-TTS-12Hz-1.7B-VoiceDesign/tree/5ecdb67327fd37bb2e042aab12ff7391903235d3)
creates an original English sample, then the user reviews and saves its exact audio
as a protected reference for repeatable character speech. The official
[API/capability table](https://github.com/QwenLM/Qwen3-TTS) distinguishes VoiceDesign
from Base and CustomVoice. This does not turn the Base adapter into an instruction
model or promise arbitrary per-cue emotional/non-verbal control.

- Setup is explicit: 4,520,159,099 bytes across 11 size/SHA-256-pinned data files,
  revision `5ecdb67327fd37bb2e042aab12ff7391903235d3`, Apache-2.0. It reuses the
  isolated locked environment without installing packages. Windows CPU only;
  24 GiB RAM recommended and 12 GiB free disk required for setup. Completed files
  are reused on explicit repair. Opening a project never downloads or generates.
- Enter a 1–600-character description and 1–160-character English sample script.
  Fixed seed 42, maximum 250 new tokens, actual end-of-speech required, mono
  24 kHz output under 20 seconds. Token-capped/invalid output is rejected rather
  than silently truncated. CPU generation can take minutes. Cancel uses the owned
  process tree; generation is limited to 15 minutes. No model stays warm afterward.
- Listen, choose a 3–15-second interval and record its allowed use. Explicit review
  is required before **Save designed voice as protected reference**. The native
  owner creates `designed` attribution; ordinary reference registration cannot
  forge it. Save that reference for a character to reuse the same source interval
  through the existing ten-language cloning adapter. Final output languages still
  need native-speaker acceptance.
- Description/script/sample metadata are encrypted for the Windows user. The
  generated preview WAV remains a separate local sample, with at most 16 saved
  previews. **Delete design preview sample** frees it without deleting protected
  references or accepted speech. **Load protected reference design** explicitly
  restores the private description even after preview deletion or app restart.
  Delete the protected reference separately when it is no longer wanted.
- Projects/history retain design/model/description/source fingerprints, never the
  private description, preview path or vault audio. Only adopted generated speech
  joins project collection. Existing reference signatures remain valid. Designed
  references are machine-local; older apps that do not recognise their attribution
  cannot edit/reuse them. Vault/sample operations are outside project Undo;
  character binding, adoption and timeline edits keep their existing Undo contract.

Real model generation, reuse, collection and restart checks are recorded in
[QA](testing.md#original-voice-design-november-17-2026). Voice quality, instruction
attribute matching, likeness, physical playback and installed-platform acceptance
are **not asserted**. **96 kHz/16-sample deadline qualification remains pending.**

## P1.2 expanded cloning output languages

November 17 development continuation, after `e989f7af`. The existing pinned
Qwen3-TTS 0.6B Base model exposes English, Chinese, Japanese, Korean, German,
French, Russian, Portuguese, Spanish and Italian. These names match both the
[pinned model card](https://huggingface.co/Qwen/Qwen3-TTS-12Hz-0.6B-Base/blob/5d83992436eae1d760afd27aff78a71d676296fc/README.md)
and the installed checkpoint's `codec_language_id`; the
[official API](https://github.com/QwenLM/Qwen3-TTS) accepts an explicit output
language separately from reference text/audio. No new weights, packages or provider
are needed. This is experimental routing support, not native-speaker acceptance.

Choose **Cloning output language** explicitly, then generate a saved cue or
**Save reference for character**. Bindings retain the primary language tag and the
same reference fingerprint; generation/history/adoption/collection retain the
provider's language name. English projects/results keep their existing identities.
Cue and character language labels must match; regional tags match their primary
language but do not request or guarantee an accent/dialect. `und` is unspecified.
Unsupported/Auto selections reject, and the worker checks the loaded model's actual
language list and confirms its requested language before native publication.
Saved character generation uses its binding, independent of the panel's current
dropdown. Save/replace/clear remain Undoable; accepted audio is never regenerated.

Limits stay at 160 input characters, normal generation rate/pitch, explicit EOS
and under 20 seconds. Capped output rejects without automatic retries or truncation.
Timing fit uses the retained result language, including non-English results.
The protected reference transcript editor and optional Whisper tiny.en recognition
remain English-only: an English reference can condition another output language,
but changing the dropdown does not translate either text. Use permission covering
the intended synthesis. No language detection, code-switch guarantees, voice design,
new accent/expression controls, model training or cache/performance cycle is added.

Older builds with English-only validation reject these non-English bindings/results;
use the current checkout to reopen them. No schema version bump or legacy English
rewrite is needed. Native-speaker review of pronunciation, intelligibility and
likeness remains required for every language, including English. No listening
quality claim follows from file/EOS checks. See [verification](testing.md#cloning-output-languages-november-17-2026).
**96 kHz/16-sample deadline qualification stays pending.**

## P1.2 optional local reference transcription

November 17 development continuation: **Check local transcription**, explicitly
**Set up local transcription**, then **Transcribe reference into draft** in the
protected transcript editor. Only the owned 3–15 second English reference interval
is read. Save/discard an existing unsaved draft before requesting another one.
Recognized words enter the editor with review unchecked; inspect/correct them,
check against the reference, and use the existing **Save protected transcript**.
Nothing is automatically accepted, saved to the vault or attached to a project.

The adapter uses [Whisper tiny.en](https://huggingface.co/openai/whisper-tiny.en/tree/87c7102498dcde7456f24cfd30239ca606ed9063)
at revision `87c7102498dcde7456f24cfd30239ca606ed9063`, MIT, through the already pinned
Transformers 4.57.3 / Torch CPU environment. The model card describes English
recognition and warns about inaccurate/hallucinated text. This is a small reference
draft tool, not an accuracy guarantee, diarization, translation or word alignment.
See the [inference API](https://huggingface.co/docs/transformers/v4.57.3/en/model_doc/whisper)
and [MIT terms](https://github.com/openai/whisper/blob/main/LICENSE).

Setup requires the existing local cloning environment, downloads 155,013,603 bytes
of pinned model/tokenizer/configuration files from Hugging Face, verifies SHA-256
and needs 512 MiB free space. It installs no new Python packages. Setup has a
10-minute bound; inference a two-minute bound, four CPU threads, greedy decoding
and a 256-token cap with explicit EOS validation. Audio is resampled in memory to
16 kHz; model loading is local-only, safetensors-only, without remote code. No
audio/reference/text is uploaded and recognition never triggers setup/download.

The existing owned worker supports Cancel/Recheck and reference/runtime leases
exclude concurrent edits, deletion, synthesis and setup. Reference identity and
transcript revision are captured before inference and verified before loading.
Native/shared task history contains only a Windows-user-encrypted draft envelope,
never plaintext words; a separate explicit editor read decrypts it. Workspaces
contain only public identity metadata and encrypted results and are removed at
terminal completion. Failed/crashed leftovers contain no plaintext draft audio
or words. Closing the editor discards its in-memory words; completed unloaded
drafts are not automatically recalled into another reference/project. Saving still
uses the protected compare-and-save path, outside project Undo. Accepted takes,
tracks/clips and character bindings are unchanged until existing explicit actions.

**Stop after** worker/native/frontend checks, actual synthetic-reference recognition,
packaged draft/review/save/discard/cancel checks and the video checks below.
The language continuation above exposes ten output languages; native-speaker
acceptance and model-specific controls remain open. The preparation continuation
above now supplies catalogue selection, spellings, manual phrase anchors, pasted
translation alternatives and resumable batches; warm reuse and machine translation
remain open. Human-voice recognition accuracy and physical A/V sync are
**not asserted**. Deadline qualification stays pending.

## Bounded video preview zoom and idle follow-up

That earlier follow-up retained picture clip bodies/labels only. The later
interface review above adds head/tail thumbnails; continuous filmstrips remain open. Floating and delivery viewers show the
actual picture. Timeline zoom/scroll must not restart decoders or change source
time/crop mapping. Preview remains bounded to 640×360, 30 fps during play, two
viewers and 16 retained JPEG frames per native viewer.

Stopped viewers request frames only for transport/source/visibility changes,
with short retries while decoding catches up. Hidden viewers close once instead
of sending close requests every 33 ms; unmounted viewers stop subscriptions.
Stopped requests reject older adjacent frames instead of accepting the playing
tolerance. The worker drains available pipe data without sleeping after every
small read and copies correctly ordered RGB rows into CPU image storage, avoiding
per-pixel colour construction and native-image readback. Decoding remains off the
audio thread. Labels stay within the visible part of a zoomed/scrolled clip.
See [dated checks](testing.md#local-reference-transcription-and-video-preview-zoom---november-17-2026).
These checks do not establish hardware latency or universal smoothness.

## P1.1 implementation and bounds

**View > Dialogue & Dubbing…** and the video header's **Dialogue** button open
one cue sheet in Production Tools. This development slice adds speech SRT import
with an explicit nonnegative timeline offset, character/default-language records,
search/status filtering, review notes, speech-only SRT export and one-pass rehearsal.
Existing Speech & Voices speech cues remain usable. New dialogue data is optional;
older projects keep their existing meaning. Do not save these projects in older
builds, which do not preserve the new optional dialogue metadata.

Characters have stable IDs and a default language tag. Import/new-cue assignment
copies that default; later character-default edits do not rewrite existing cues.
Language is a project label, not a claim that a TTS engine speaks it. Up to 128
characters, 2048 total timed cues, 8000 characters per cue, 4000 review-note
characters and 32 retained takes per cue are accepted, within the existing
128-entry shared vocal-source bank. The cue sheet pages 24 rows.
SRT carries speech text/timing only; character, status and take data stay in the
project. Cue times are absolute project seconds and do not follow picture edits.

Record on an ordinary audio track and stop, then **Add selected audio clip as
take**, **Add take from file** or attach an existing vocal source. Selected clips
retain their source offset/duration, not gain/fades/track FX. Bounce processed,
warped, reversed, stretched or comped material first. Takes reference the retained
vocal-source bank, so project save/reopen, collection and relinking retain their
files, including alternatives. Removing a take entry does not delete its source
or file. Recording rights records do not grant voice-cloning permission.
Generated speech adoption appends an alternative to a dialogue cue without
replacing its accepted take; generation itself still does not modify the project.

**Accept** records the take plus the exact script, timing, character and language
reviewed. Later edits preserve that take and mark approved dialogue **needs-review**.
**Place on timeline** requires current acceptance. The first placement creates a linked clip. **Replace placed take** updates its source and geometry in a single undoable edit. **Insert independent copy** creates a separate clip. An overlong take is refused: explicitly **Extend cue to accepted take**, review
its new timing and accept again. No speech insertion path silently cuts words to
fit; lyric insertion keeps its earlier bounded-file-window behavior. Every document
edit, attachment, acceptance and insertion uses the project command history.

**Rehearse saved cue** plays the arrangement once with 0–10 seconds of pre/post-roll,
a cue up to ten minutes and the existing linked-picture viewer beside the saved
script. It does not mix an uninserted take; **Audition** uses the separate media
preview player without track FX. Loop must be off. Stop, closing/changing this tab,
cue/project changes and a stalled native clock retire the rehearsal owner. Late
clock replies cannot stop a replacement project; a user-started recording takes
over transport without being paused by rehearsal cleanup. Project-tab switches
are blocked while rehearsal is starting/running. This uses ordinary transport and
33 ms native-clock polling; the end stop is UI-scheduled, **not sample-accurate ADR
punch**. No automatic recording, repeat passes, count-in beeps or physical A/V
calibration is added. Pre/post settings are panel-local controls, not saved project data.

**Stopping condition:** P1.1 implementation and the bounded automated checks are
complete; see [QA](testing.md#dialogue-cues-and-rehearsal-november-17-2026).
Hardware recording, listening and physical sync remain manual acceptance work.
The later P1.2 bounded controls/fit continuation is recorded above; the broader
adopted speech requirements remain open.
The later FFprobe/H.264 runtime slice completes publication/pinning. Installed
delivery qualification is recorded separately from this earlier cue pass.
96 kHz/16-sample deadline qualification remains pending; no broad optimisation
cycle or new speech-model download was started.

## P0.3 implementation and bounds

**View > Video & Export… > Export video delivery** now renders the actual
stereo DAW master mix through the existing offline audio renderer, including
track/source mute, solo, routing, automation and FX. Pitch render/preview and
live automation snapshot preparation precede the job. Original container audio
is never muxed in addition to that mix. This is a development implementation,
not a release or universal codec/hardware qualification.

Choose an explicit timeline start/end, output frame rate and canvas, a parent
folder and a new delivery name. The output package contains `video.mp4` or
`video.mkv`, 48 kHz stereo float `mix.wav`, `delivery.json`, optional numbered
track stems and a rebased/clipped `subtitles.srt` sidecar from saved timed cues.
The manifest records public picture geometry, timings and numbered stem files.
For a language-specific mix, `includedItems` lists roles and time windows.
`missingLineCount` reports omissions in a partial preview. Absolute source
paths, source fingerprints and skipped dialogue stay out of the manifest.
Only validated WAVs leave the audio staging folder. Private route diagnostics
for the mix and optional stems stay out of the delivery folder.
Subtitles travel as separate files.
Stem renders use existing `stem:<track>` routing, not a promised additive
reconstruction of master/shared-return processing.

- **Edited MP4:** H.264 High profile with 192 kbit/s AAC on the Windows development
  runtime, using Media Foundation software encoding. MPEG-4 Part 2/AAC remains
  selectable. Capability and encode failures are explicit; player/platform coverage
  remains bounded rather than a universal web/social delivery guarantee.
- **Edited Matroska:** FFV1 video plus float PCM. FFV1 preserves the prepared
  cropped/scaled 8-bit 4:2:0 frames; conversion from an original higher-precision
  or differently sampled source is not lossless. This is a large review/master
  format, not a universal player format.
- **Unchanged-picture copy to MP4:** one complete uncropped source, original
  frame rate, source offset/PTS zero, matching full range, no gaps or tail, and
  compatible H.264/HEVC/MPEG-4 video. Preserves original picture dimensions and
  replaces its audio with the DAW mix. Incompatible requests fail with a reason;
  edited/non-keyframe cuts always use encoding. Broad vendor/VFR-copy qualification
  remains open; fixtures cover MPEG-4 Part 2 and the real-file pass covers H.264.

Encoding samples a fixed output frame grid. It uses uppermost enabled picture
and the last overlapping segment within a track, matching preview precedence.
Audio track mute does not disable picture. Moves, trims, source offsets,
nonzero source timestamps, cuts and crop are applied to picture; the cropped
rectangle is rounded to source pixels, fitted inside the selected canvas and
padded with black. Picture gaps and the range after picture ends are black.
The entered end rounds **up** to the next output frame; both picture and audio
use that extended interval. There is no automatic FX tail or `-shortest` policy.
Extend the end explicitly to retain a tail. AAC may decode with final packet
padding; its muxed duration/edit information and independently decoded alignment
must be distinguished from raw decoder sample count.

Bounded to 1–256 enabled overlapping-range segments, stereo 48 kHz audio and
at most 16 stems. The UI offers source rate, 24/25/30/50/60 and the fractional
24000/1001, 30000/1001 and 60000/1001 rates. Local unchanged SDR sources support
the normalized presentation and duration bounds described above.
A controlled VFR source passes encoded-frame checks, not a broad VFR guarantee.
Legacy independent video references are not silently included.

One owned background job reports phases and supports Cancel/Recheck. Source
identity and free space are rechecked, intermediate picture files remain in the
owned job workspace, and only a completely encoded, inspected and decoded
package is renamed into its final destination. Existing folders are never
replaced. Failure/cancel removes owned staging; the audio renderer restores live
state. Frontend export ownership blocks project-tab switching and cancels on
observed project/mix changes. Leave plugins/project untouched during export;
third-party plugin behavior and hardware sync still require acceptance.
No clip/track mutation or new Undo entry is created by exporting files.

**Storage admission and interruption.** The destination needs room for the 48 kHz
stereo 32-bit master, every requested stem and the movie's audio stream. A
30-minute master WAV alone needs about 659 MiB. Edited Full HD and smaller
deliveries also reserve four seconds of raw picture working space on each
volume where picture files will be written, capped at the delivery duration.
The H.264 estimate includes the full target picture bitrate. UHD retains
the full-range picture allowance. Copy reserves the original file size and
writes its media directly on the destination volume. Shared volumes must
accommodate both the job workspace and the delivery. Each used volume gets
a 128 MiB admission margin.

FFV1 and variable-quality MPEG-4 size depends on picture content. Before
assembling a lossless movie, OpenStudio checks the measured FFV1 intermediates,
a 12.5 percent re-encoding allowance and the second PCM audio copy. During
mixing, stem renders and FFmpeg processing, a worker polls free space every
100 ms. A reading below 64 MiB requests cancellation and prevents publication.
These checks cannot reserve filesystem blocks against other applications or
guarantee the final encoded size. Simulated pressure tests exercise rejection
before audio writes and cancellation during a write with the target intact.

**One-minute UHD boundary.** The 0.1.10 candidate with executable hash beginning
`e1f69ec3` refused a 3840×2160/30 H.264 export to a separate disk with
151,329,124,352 bytes free. Its default workspace had 29,595,611,136 bytes
available. For 1,800 pictures and a stereo master, the planner budgets
44,789,760,000 bytes for temporary picture data, 44,814,724,096 bytes for
delivery and a 134,217,728-byte admission margin. The native preflight left
the chosen folder empty. The qualification fixture uses a 62-second numbered
source, a two-second source trim, a four-sided crop and one-second gaps at
each end of the delivery. [Preflight evidence](../output/playwright/uhd-minute-baseline/minute-storage.json)

The next candidate, `d7171fe9`, used the output disk for its picture
intermediates and published in 74.6 seconds. In this fixture, sampled picture
intermediates peaked at 343,522,495 bytes and the entire staging folder at
385,338,747 bytes. The finished package was 41,817,386 bytes. Its lossless
master matched all 2,880,000 expected stereo frames. Decoded AAC had zero
sample lag at the first audio boundary, midpoint and last audio boundary.
Independent frame identification caught 580 held pictures among 1,740 active
frames on a 30 fps source with millisecond timestamps. That candidate passed
the storage check and failed the source-picture sequence check. Separate
numbered CFR and VFR fixtures record the rational input timestamps and expected
holds for both. [Storage](../output/playwright/uhd-minute-d7171fe9/minute-storage.json) · [Independent frame and audio checks](../output/playwright/uhd-minute-d7171fe9/decoded-minute.json) · [Clock fixtures](../output/review/uhd-minute-source-clock/clock.json)

The corrected `ab98b8da` Release passed the full 60-second 3840×2160/30 H.264
case through Video & Export. With 23,629,213,696 bytes free at the default
workspace, the selected NTFS destination admitted the unchanged combined
89,738,701,824-byte estimate. During this 59.7-second export, the sampled
picture intermediates reached 343,524,380 bytes and the whole staging folder
reached 388,734,917 bytes. The published package was 45,211,671 bytes and
the temporary folder was removed. Content and compression affect actual disk use.

Independent decoding verified all 1,800 presentation timestamps, 60 black gap
frames, the cropped edges and every source picture numbered 60 through 1,799
in order. The 48 kHz master matched the expected stereo PCM across 2,880,000
sample frames. The final AAC stream had zero measured lag at the first voiced
boundary, midpoint and last voiced boundary, with 512 trailing padding samples.
The separate 192-sample source-clock comparison preserved genuine off-grid VFR
delays and regular 30 fps cadence at eight seek offsets. This qualification
covers the specified SDR workflow and local Windows encoder. [Packaged workflow](../output/playwright/uhd-minute-ab98b8da/result.json) · [Disk measurements](../output/playwright/uhd-minute-ab98b8da/minute-storage.json) · [Decoded delivery](../output/playwright/uhd-minute-ab98b8da/decoded-minute.json)

The integrated `a5e7d2d2` Release repeated the same full UHD edit after the
stopped-monitor and timeline-boundary changes. Export took 75.1 seconds. All
1,800 timestamps, all 1,740 visible source numbers, both black gaps and the
sample-exact stereo mix passed again. AAC lag stayed at zero at all three
anchors. Sampled picture scratch reached 343,524,380 bytes, combined staging
388,734,923 bytes and the final package 45,211,677 bytes. [Final storage record](../output/playwright/uhd-minute-rc-a5e7d2d2/minute-storage.json) · [Final decoded delivery](../output/playwright/uhd-minute-rc-a5e7d2d2/decoded-minute.json)

**Stopping condition:** the implementation and targeted checks are complete;
P1.1 dialogue preparation is recorded above. Remaining release/runtime checks are
broader installed-platform qualification,
larger/long-form projects, additional codecs and physical/listening acceptance.
No broad performance cycle or 96 kHz/16-sample qualification was reopened.
See [P0.3 QA](testing.md#video-export-november-17-2026).

## P0.2 implementation and bounds

The user corrected the header requirement: one picture header **plus** one
linked-audio header per import. The first bespoke header is replaced by the
standard neutral track styling/name editor and adjacent ordinary audio controls.
The picture header offers Edit video and Viewer. Audio gain/pan/mute/solo/FX and
automation use the existing audio channel; recording/type conversion are disabled.
Name and colour belong to the linked owner. These are two visible rows sharing
one canonical clip timing record and one real audio channel, not two independent
playback voices. Old P0.1 projects acquire the paired presentation automatically.

With transport stopped, drag either body horizontally to move both. Picture edge
handles trim both with deltas quantized to the source frame rate; source bounds
are preserved. The split tool and ordinary split command split one selected
linked segment. Delete on a selected picture segment removes the linked segment;
Delete on its selected audio body removes only that audio contribution. Delete
on the selected linked-audio header removes all its source-audio segments in one
Undo. The audio row/header disappears when no active source audio remains and
returns on Undo/Restore. Cross-track/unlinked moves, mixed/multi-segment linked
editing, ripple/roll/slip/stretch and free audio-only edits remain outside this
bounded slice. Ordinary non-video editing retains its existing behavior.

**Picture crop** in Video & Export uses left/top/right/bottom percentages,
retains at least 1% in each dimension, and supports Apply/Reset/Undo/Redo. It
changes the displayed source rectangle, not timing or the prepared audio. Crop
survives split, save/reopen and collection. P0.3 delivery below now consumes this crop; P0.2 itself did not include export.

Linked viewers retain a native FFmpeg decoder instead of starting one per frame.
A worker prepares at most 16 bounded JPEG frames per viewer, using a scaled image
of at most 640×360. Playback requests at most 30 fps; stopped stepping uses the
source frame grid (up to the import limit of 240 fps). At most two viewers are
admitted. Each retained JPEG is capped at 512 KiB before base64 encoding; decoder
and source codec buffers are outside that payload bound. Queue backpressure
stops further reads. Inactivity retires the child after five seconds; hide, close,
project/source changes and large seeks retire the relevant decoder/old frames.
The app-owned process lifetime prevents orphan helpers after app exit. No video
work runs in the audio callback. No on-disk proxy cache is generated; optional
higher-resolution/proxy policies remain later work.

Native bridge requests capture the audio engine transport position and map it
through the shared clip start/offset. The viewer rejects retired sources and late
replies, follows seeks/loops, selects the top enabled picture and offers Previous
frame / Next frame while stopped. Slow decode may hold a frame; Retry video
restarts a failed viewer. Controlled clock/pixel checks are separate from physical
display and interface latency. The November 18 checks cover SDR orientation,
short UHD and long original-picture copy. Broader VFR/codec qualification,
playback under heavy sessions and hardware lip sync remain open.
Legacy independent references retain their older four-still-frames/second path.

The initial P0.2 pass did not add a runtime/model download. The later FFprobe/H.264
runtime is published, pinned and verified. P0.3 is recorded
above; 96 kHz/16-sample deadline qualification stays deferred. See
[dated checks](testing.md#paired-video-editing-and-playback-november-17-2026).

## P0.1 implementation and remaining qualification

Historical first-slice description below. P0.2 supersedes its single-header
presentation, explicit-controls-only editing and linked still-frame viewer.

**View > Video & Export… > Import linked video**, File import and native
video drops create one video owner/header per file. The owner uses an ordinary
native audio channel; every segment has one start/offset/duration shared by
picture and its source audio. Silent videos retain picture without a playback
voice. Source audio is prepared at 48 kHz float PCM outside the audio callback;
stream start offsets are applied before trimming/padding to the picture interval.
Rational FPS, time base, stream indexes, original timestamps and size/mtime
identity persist. Missing per-stream duration uses presentation packets rather
than container length, which can include timestamp offsets and longer audio.

The header provides name, linked status/segment count, **Edit linked video**,
source-audio mute and **Viewer**. The editor provides rename, explicit linked
move/trim/split, seek, picture enable, delete segment and remove/restore source
audio. All clip mutations use native-confirmed project Undo/Redo. Removed audio
is silent in playback/audio export and its waveform is hidden; the picture and
original media remain. There is no separate audio track/header to leave behind.
Ordinary audio-only editing, paste into a video owner, freeze and record-arm are
blocked. Source gain/FX/mixing use the existing audio channel. Direct linked
timeline gestures, thumbnails, lane expansion, spatial crop and additional header
controls remain P0.2 work.

Current linked-import bounds: local file ≤8 GiB, picture ≤60 minutes with
nonnegative timestamps ending within 24 hours, dimensions ≤8192, 1–240 fps,
first non-cover-art video stream and first mono/stereo audio stream. Multichannel
stream selection, uncertain presentation timing and broader format qualification
remain open. Prepared audio is retained in the user's OpenStudio/VideoImports
folder for Undo and saved projects; removing an entry does not delete those files.
Project collection includes both original video and prepared audio, preserving
mtime identity. Collection/recall rebases both paths. See the November 18
relocation and replacement workflow below. Older builds must not be
used to edit these linked projects.

**Runtime prerequisite:** FFmpeg plus FFprobe beside it or on PATH. The published,
pinned Windows runtime bundles both; missing FFprobe fails before
creating a track. The initial P0.1 checks used this machine's system probe; the
later actual-file continuation excludes it. No system binary is copied into the
application. The later runtime publication/pinning gate is complete; see the
[runtime continuation](#bundled-ffprobe-and-edited-h264--november-17).

The reference viewer chooses the uppermost enabled segment, including its source
offset, at up to four decoded frames/second. Legacy single-reference projects
still work; linked owners take precedence. This is **not** smooth synchronized
playback or a video exporter. Audio export checks qualify only the source-audio
contribution, not A/V export, physical sync or perceived audio quality. See
[dated verification](testing.md#linked-video-import-november-17-2026).

The P0.2 continuation above supersedes this first-slice stop. P0.3 muxed delivery is recorded above; keep all adopted speech requirements separately open. Do not resume the broad performance review or
96 kHz/16-sample deadline qualification.

## Picture relocation and source-audio recovery — acceptance plan

1. Inventory both the original picture and its prepared audio from each linked
   import, including all split segments. Open a saved project after moving a
   private copy. The missing-media list must identify which asset needs attention.
2. Locate a copy with the same contents and a different modification time.
   Verify its identity, then update the linked segments together, retaining
   placement, source offsets, crop, removed audio, track routing and selection.
   For older projects that lack a recorded content digest, explicitly distinguish
   a verified original from a proposed replacement.
3. Offer a separate choice for different footage. Inspect the new streams and
   source bounds before committing. Reject incompatible replacements without
   changing the graph. Where supported, replace the prepared audio along with
   the picture so that published output and project metadata agree.
4. Recover missing prepared audio from a verified picture. Preserve the original
   source timestamps and existing clip edits. If the original is also missing,
   resolve it first. A failed or cancelled decode must leave the project editable.
5. Test the normal missing-media and linked editor controls with private copies.
   Exercise Undo and Redo, save, reopen, collection, picture preview and the
   audio renderer. Check silent sources, split clips and deliberately different
   or short replacements. Record which cases ran in the packaged WebView.

**November 18 result.** The packaged Windows WebView passed 19 checks on a
private copy of the 201,900,404-byte, 1080p60 recording. The missing-media list
distinguished picture from WAV. Locate refused different content, accepted an
identical file with a changed timestamp, and preserved split offsets, disabled
source audio and crop. Rebuilding produced identical rendered PCM. Explicit
replacement rejected the short fixture, accepted compatible footage, changed
the rendered PCM and displayed the replacement after collection/reopen. The
pass exercised Undo/Redo, refused a changed destination during Redo, and repaired a touched file at its saved path.
Focused coverage also exercises silent-source compatibility, legacy fingerprints,
geometry/rate mismatch and rollback after native voice publication fails.

New imports record SHA-256 for the picture and prepared WAV. Project opening
uses file size and modification time for picture-change detection; a same-size
substitution with a restored timestamp requires explicit verification to detect.
Older projects can verify a still-present original matching their saved stat.
When that evidence is missing, **Replace footage** requires explicit inspection
and confirmation. Source windows must fit and the frame rate, coded/displayed
dimensions, audio presence and known source channel count must match. Replacement
preserves edits on segments of the selected import and prepares its audio again.
Retiming edits between cuts or automatically mapping a new edit decision list
remain outside this operation.

## Additional languages for acoustic word alignment — acceptance plan

1. Keep the existing English model and saved onset maps readable. Add a separately
   installed, pinned multilingual Whisper pack in the existing local speech
   runtime and authenticate each file. Qualify Spanish and German using saved
   local speech fixtures before enabling either language in the editor.
2. Request transcription in the saved cue language and require an independent
   match against every reviewed word, including meaningful accents. Reject
   mismatched speech, unsupported scripts, unseparated boundaries and silence.
   Compute onsets from the selected model's own attention heads and retain its
   language and revision with the exact source interval.
3. Exercise explicit setup, successful word analysis, wrong-script refusal,
   editable markers, Undo and reopening in the packaged app. Keep broader
   languages, listening judgement and hardware latency qualification separate.

**November 18 result.** English uses its existing Tiny.en model. Spanish and
German use a separate, explicitly installed 155,454,211-byte download with
pinned SHA-256 per file. The model must independently favour the cue language
over the other languages combined and transcribe every reviewed word before
an estimate is offered. Diacritics, German ß, source sample windows and model
identity survive validation. The six attention heads come from the published
multilingual model configuration. [Model and licence](https://huggingface.co/openai/whisper-tiny/tree/169d4a4341b33bc18d8881c4b69c2e104e1cc0af).

The packaged app completed explicit download, cancellation, analysis of human
Spanish and German recordings, reviewed starts, seek, Undo/Redo, wrong-script
refusal, collection/reopen and changed-audio refusal. The original English
recorded and cloned take workflow passed its separate 13 checks. Both human
language fixtures also passed eight deliberately invalid requests. Adding
600 ms of leading silence shifted every proposed start by the expected amount
within 22 ms. The underlying audio stayed unchanged. The regression tool
records exact source hashes. [FLEURS audio and reference transcripts, CC BY 4.0](https://huggingface.co/datasets/google/fleurs/tree/70bb2e84b976b7e960aa89f1c648e09c59f894dd).

In an exploratory set of six short human recordings per language, the current
Tiny model accepted one complete script per language. Nine failed the exact
recognition check and one used letters outside the bounded language alphabet.
An independent three-beam decode accepted the same two. A saved synthetic
Spanish take also aligned. These checks establish a usable recovery and editing
path when the model can verify the line. The [subsequent two-speaker check](speech-synthesis.md#human-reference-check)
measures human word and phrase boundaries and covers paired isolated recordings.
Conversational recognition coverage, mixed-track separation and further languages
remain open. Deadline qualification stays deferred.

## Audit baseline and primary sources

Before this slice, OpenStudio has installed Windows TTS, experimental English-only
Qwen cloning, timed cues and SRT/LRC exchange, and an independent single silent
video reference updated at up to four still frames per second. Ordinary video
drops extract audio only. There is no project video-export workflow. Cue insertion
uses the shorter of file/cue duration and can truncate speech.

- [OmniVoice code and modes](https://github.com/k2-fsa/OmniVoice)
- [OmniVoice model and licence](https://huggingface.co/k2-fsa/OmniVoice)
- [Speed/duration and postprocessing](https://github.com/k2-fsa/OmniVoice/blob/main/docs/generation-parameters.md)
- [OmniVoice dependencies](https://github.com/k2-fsa/OmniVoice/blob/main/pyproject.toml)
- [Qwen model/languages](https://huggingface.co/Qwen/Qwen3-TTS-12Hz-0.6B-Base)
- [REAPER official video workflows](https://www.reaper.fm/videos.php)
- [Cubase video editing](https://www.steinberg.help/r/cubase-pro/15.0/en/cubase_nuendo/topics/video/video_editing_c.html)
- [Cubase replace-audio delivery](https://www.steinberg.help/r/cubase-pro/15.0/en/cubase_nuendo/topics/video/video_replace_audio_in_video_tab_r.html)
- [Nuendo ADR states](https://www.steinberg.help/r/nuendo/15.0/en/cubase_nuendo/topics/adr/adr_adr_statuses_c.html)
- [Nuendo picture cues](https://www.steinberg.help/r/nuendo/15.0/en/cubase_nuendo/topics/adr/adr_adr_setup_video_r.html)
- [FFprobe structured metadata](https://ffmpeg.org/ffprobe.html)
- [FFmpeg timing and stream handling](https://ffmpeg.org/ffmpeg.html)

The dedicated rehearsal/count-in/ADR functions above are Nuendo references, not a
claim that Cubase includes the same ADR subsystem.
