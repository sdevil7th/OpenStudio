# Video and dubbing workflow review · November 18, 2026

## Implementation sequence and acceptance

1. Repair picture/audio selection, header styling, missing-media acknowledgment, safe extraction and dialogue drafts. Check the original failure cases with two imports, split segments, a missing file and an unsaved cue.
2. Align preview and export timestamps, correct fractional tail thumbnails, and implement source-matched Copy and portable delivery reports. Use numbered-frame fixtures and independent decoding alongside the real input.
3. Remove redundant audio publication and hidden waveform work. Measure first moving picture, decoder restarts and thumbnail requests on a local packaged build while playing, scrolling, zooming and seeking. Inspect desktop and narrow layouts.
4. Run linked import, edit, Undo, save/reopen, playback, speech and delivery through the app. Compare exported picture and sound with the source and intended edits. Record individual failures and rerun the affected workflow after a fix.
5. Build on the corrected workflow with cue-driven recording, batch voice reuse, alignment, translation and model-specific controls. Each needs an end-to-end acceptance case with actual media. Track model availability, hardware, installed distribution and research decisions separately in the roadmap.

## Implementation outcome

### Follow-up work requested after the initial acceptance

1. Check why the picture rate varied between real playback runs while the native frame calls remained short. Test a moving clock with a delayed UI position, then measure one scheduling change on the same MP4.
2. Recover moved picture and prepared audio, including multiple split segments, Undo, project recall and cancellation. Qualify the display geometry and timing of common interchange formats with independent decoded fixtures. Record the acceptance criteria in the dubbing plan before enabling each format.
3. Extend local translation beyond English to Spanish with pinned weights, explicit resource and language choices, reviewable drafts and real model outputs. Keep engine support and language-quality acceptance separate.
4. Revisit sustained recording during navigation and controlled local disk activity. Preserve the selected device and the original large project. Trace native and UI automation events independently at an ordinary buffer size. Record the exact conditions and limits of each run.
5. Determine which release checks can run on this computer and which need another installation or external decision. Keep results tied to the exact candidate. Do not publish a release or resume the deferred deadline qualification.
6. Exercise the entire supported 30-minute edited SDR duration through the export dialog. Check the 24 fps picture boundaries and the sound before, during and after the linked edit with an independent decoder. Run a two-hour mixed-session cache and document-retirement test on the integrated Windows candidate.
7. Check the desktop installer and Store MSIX independently. Verify FFprobe in each archive. For the Store layout, use Windows' existing Developer Mode with a disposable per-user package identity, ordinary application activation and the bundled WebView2 runtime. Exercise the real movie and compare its deliveries. Record what remains specific to the public Store family and a per-machine desktop upgrade.
8. A saved 36-segment edit exposed a cold thumbnail bottleneck. Thirty-eight visible endpoints took 43.2 seconds to populate in the first measured view. Share a decoder across nearby requested times from the same source, with at most eight times, a four-second span and two active requests. Keep single endpoints responsive and cancel retired work. Check decoded images against source ordinals and repeat the same tour, including seeks and project retirement.
9. Exercise the advertised one-minute edited UHD limit. The current storage planner can reject a spacious export drive when the system drive cannot hold the temporary picture files. Keep the calculated space requirements and use the export drive for those files when it can hold the entire job. Verify rejection on insufficient space, cleanup after cancellation, and the delivered 1,800 frames and stereo mix on separate real drives.
10. The first full-minute encode preserved the audio and frame count, but 580 of the 1,740 active pictures repeated the preceding frame. Its 30 fps source used millisecond presentation timestamps. Restore a nominal frame instant only when rounding it to milliseconds produces the actual source timestamp. Compare a regular source and one with genuine four-millisecond delays, including nonzero media starts and edits just before a boundary. Repeat the UHD delivery and inspect every numbered frame.
11. A real stopped seek at 71 ms exposed a second timing error. The viewer selected its 66.667 ms display tick even though the source picture changed at 71 ms. Anchor stopped preview to the actual cursor sample and preserve the moving preview rate. Address timeline heads at the inclusive cut and tails immediately before the exclusive cut. Check the actual pixels on either side of the delayed frame, repeat the saved dense edit and run the real-film test with the integrated app.

#### Follow-up results

The supplied video now has a tested moved-source and prepared-audio recovery path. Multi-segment recovery, content checks, re-extraction, Undo/Redo and project collection passed 19 checks on a private copy. In a paired 8.5-second run, using the native playback clock yielded 252 distinct displayed pictures versus 247 and a longest inter-picture interval of 40.3 ms versus 74.2 ms. The 30 fps viewer cap is retained.

At 800 and 480 pixels wide, selecting a cue now collapses the list to one row. **Choose cue** reopens it in Dialogue. **Choose or edit cue** includes the script editor in Speech. Choosing from the list restores keyboard focus to the switcher. The stock Generate button sits next to the selected voice. At desktop widths the list and inspector sit side by side. Real WebView screenshots and 65 checks include reachable primary actions at both narrow widths, focus, 1–1000 px/s thumbnail behavior, waveform and editor controls. See `output/playwright/compact-cue-workflow-final/`.

The current [roadmap](roadmap.md#current-development-status) records wider video export, multilingual translation and alignment, sustained and cyclic recording, vendor triage and release checks. The numbered findings below explain the original failures and their acceptance criteria.

The selection action now carries the owner, segment and picture/audio target through the header, canvas and inspector. The picture header shares the normal track shell and button styling. The viewer and overflow menu leave room for the name. Visible endpoints use the actual source frames, and hidden source-audio lanes skip waveform work. Dialogue drafts belong to their project tab and cue. Switching to generation offers Save and continue, Discard and continue, or Stay.

Video preview and encoded export use the same timestamp rule. Stopped frame stepping selects a valid audio sample inside the target picture. Playback can reuse the prepared decoder. Picture-only edits skip native audio publication, and a failed source restore preserves the removed state. Source-matched Copy shows the source codec, rate and dimensions. Portable delivery reports exclude machine paths.

Ordinary projects can reopen with unavailable audio and keep their editable clips. Track retirement now removes old playback voices before a reused track/clip ID is recalled. Available material plays and can be exported on its own. An export requiring an offline clip fails before publishing a file. Restoring its WAV at the same path registers one voice on retry.

A real generated voice over the original movie exposed a second export issue. The selected voice and the full mix used different intermediate processing rates. Selected items via master now use the same processing rate as the complete master. Independent decoding verified one voice at its cue, both audio layers in the final MP4 and every copied picture. The relevant [Release run](../tools/run-actual-video-acceptance.ps1) accepts the explicit `-Dub` switch.

The new dubbing actions and their bounds are in the [manual](USER_MANUAL.md) and [speech guide](speech-synthesis.md). The [acceptance record](testing.md#november-18-video-and-dubbing-verification) includes the actual video, hardware recording, word-timing fixtures, warm/cold results and remaining release checks.

## Findings before the fixes

Importing a video through the timeline creates a picture row and, when the source has audio, a linked audio row. Both belong to one track. The audio row uses the regular audio track header. The picture row shares its background, colour stripe and name editor, but has its own layout, selection handling and three adjacent text buttons. At the reviewed track-panel width, the file name was truncated while most of the second line was empty. The waveform also looked dimmer than an ordinary active clip.

The timeline displays actual source frames. With enough row height and both ends visible, clips at least 40 px wide can show head and tail. Clips 18–39 px wide show the head. Smaller clips keep the clip body. When both ends are offscreen, a visible section can show one representative frame after 150 ms. At 5 px/s the imported 24.15-second video showed two distinct images. At 1 px/s it was about 24 px wide and showed one. A continuous filmstrip is an optional later display mode.

The desktop dialogue editor gives the script room next to the cue list. Task-specific titles, a single visible speech provider and secondary controls under named disclosures work well. At 480 px the cue list sits above the script and primary actions fall below the fold. The video viewer also repeats its loading message above and below the picture. Preserve the desktop layout and improve the narrow workflow around the selected cue.

## Original findings and acceptance cases

| Order | Observed problem | Change and acceptance |
| --- | --- | --- |
| 1. Select the intended row and segment | With two imports, clicking the first picture row's status left the second track selected. After splitting and selecting segment 2, its list selection disagreed with the primary clip ID. Opening **Edit video** reset the selection to segment 1. Delete has different effects for picture and audio. | Use one selection action for owner, segment, part and shortcut context. Preserve the selected segment when opening its inspector. Share the normal track-header shell, colour control, name sizing, focus/pressed treatments and compact button styles. Keep a film icon and Viewer action in the picture row, move secondary actions to an accessible menu, and reserve the audio controls for the audio row. Show the actual link state for silent and removed audio. Highlight the active row and give audible waveforms the normal waveform contrast. Verify two owners, split clips, pointer, keyboard, modifier selection, reorder, Delete and Undo. |
| 2. Protect dialogue drafts | After typing new dialogue and pressing **Generate speech**, the speech editor displayed the old saved text. Returning to Dialogue lost the edit. | Preserve drafts by project and cue. Offer **Save and continue**, **Discard** and **Stay** when an action needs a saved script. Generate only the version the user chose. Reuse the same dirty-state and Undo semantics in both editors. Verify cue change, tab change, close, unrelated cue edit and project switch. On narrow screens, selecting a cue should bring its editor and primary action into view. |
| 3. Confirm linked audio actually reached the engine | In the running Release app the bridge accepted a deliberately nonexistent WAV. The engine logs a missing file and returns early, while the bridge reports success. Linked import, edits and Undo rely on that result. | Return the actual named-clip publication outcome, distinguish accepted deferred streaming from rejected media, and preserve rollback and old-project compatibility. Test restore with a missing extracted WAV, successful restore with a valid WAV, and native/rendered voice counts. A rejected restore must leave the UI and undo history consistent with the engine. |
| 4. Make preview, thumbnails and edited export agree on the source frame | With numbered source frames and the bundled FFmpeg, preview and export selected different frames at 8 of the first 12 output positions for 50→30 fps. The 60→30 control agreed. The filters use different timestamp rounding. Separately, subtracting one full frame before flooring the tail thumbnail gives frame 5 for a 60 fps clip ending at 0.105 s. Frame 6 started at 0.100 s and belongs to that clip. | Define the frame visible at a presentation timestamp and the last frame before an exclusive end. Apply that rule to playback, stepping, thumbnail selection and export, including nonzero source starts. Test numbered 50, 59.94 and 60 fps sources, fractional trims, seek restarts, and a controlled variable-rate fixture. Check actual image identity and bounds at each zoom. |
| 5. Make delivery match the user's selection | Copy mode retains the encoder-labelled MP4 selector and requires the chosen rate to equal the source. The rate defaults to 25 fps and has no 50 fps or match-source choice. A compatible whole 50 fps source therefore cannot use Copy through this UI. An exported delivery report also contained the absolute source and destination paths and internal request ID. | Show the source codec, exact rate, size and usable range for Copy. For encoding, offer a source-matched starting preset where supported and keep the explicit alternatives. Build the recipient's report from delivery fields such as relative names, edits, stream formats and duration. Verify a 50 fps copy, a supported HEVC copy, an edited H.264 encode and a package generated from a distinctive private folder path. |

### Code and performance findings before implementation

- **TypeScript and state.** Strict compilation already passes. The discriminated `VideoEdit` union and the runtime parser for saved linked metadata are useful patterns. Extend them to picture selection, frame replies and Copy/Encode options. The general production bridge returns open-ended records. Parse them once at each operation boundary. Narrow linked-clip props at the call site so the renderer can use required video metadata without non-null assertions. Reuse one panel action-runner type. Give dense gesture handlers and lifecycle branches names while touching them.
- **React, Tailwind and Konva.** Reuse the existing header and button primitives for selection, focus, size and colour across both rows. Keep media geometry dynamic and use the existing theme palette for canvas selection/outline colours. Split waveform interaction ownership from the copy-preview opacity flag. Today the parent constructs waveform nodes even for removed audio, scans the same track for audio visibility per visible segment, and can prefetch hidden WAV peaks. Gate both construction and prefetch, then compare request and node counts with the same split-heavy session, including Undo. See [timeline](../frontend/src/components/Timeline.tsx), [picture header](../frontend/src/components/VideoTrackHeader.tsx) and [audio header](../frontend/src/components/TrackHeader.tsx).
- **Linked edits.** The publication diff repeatedly scans arrays by ID and stringifies entire clips. Changing only picture crop or visibility can therefore republish the audio and re-enter reader preparation. Index clips by ID, compare the fields that affect an audio voice, and preserve the forced restoration path for partial failures. Require zero native audio calls for picture-only edits, correct calls for trim/split/remove and exact rendered audio across Undo. See [edit transactions](../frontend/src/services/linkedVideo.ts).
- **JUCE and playback.** The bounded decoder queue and worker-owned image storage keep picture decoding outside the audio callback. One retained Release playback trace held the initial picture for roughly 0.6 seconds of transport advance. Moving from stopped 60 fps stepping to 30 fps playback changes decoder identity. Frame requests and thumbnail jobs also share a media worker, and session replacement can join a retiring decoder under the session-map lock. Instrument request queue time, decoder starts and play-to-first-new-picture before changing worker ownership. Compare one decoder-reuse or scheduling change on identical cold/warm play and seek cases. Preserve the viewer cap, cancellation, shutdown and source-generation checks. Show Retry on failure and announce status transitions without announcing every source-frame number. See [viewer](../frontend/src/components/LinkedVideoPlayback.tsx), [native decoder](../Source/VideoPlayback.inc) and [export](../Source/VideoExport.inc).
- **Speech batches.** Each cloned cue verifies roughly 2.52 GB of pinned model files and loads Qwen again. The worker's reported generation time starts after verification and framework imports. Measure request-to-output time before evaluating one batch-owned warm worker. Revalidate reference consent, transcript revision and model identity on reuse. Exercise cancel, reference deletion, project retirement and memory release. See [cloning worker](../tools/voice_clone.py).

Stop each fix after its regression and a representative packaged-app check. Use the named measurements for performance changes. A faster median alone cannot establish fewer visible stalls or a reliable audio deadline.

One older native entry point also needs a compatibility check before distribution. The exposed `openVideoFile` bridge still calls `VideoReader::openFile` synchronously with the source directory as its destination. Extraction deletes an existing sibling named `<basename>_audio.wav`. The linked import tested here uses the separate worker path. Migrate any legacy callers to owned outputs or retire the unused binding, and check that a pre-existing sibling survives. See the [native bridge](../Source/MainComponent.cpp) and [legacy reader](../Source/VideoReader.cpp).

## Remaining feature implementation

The original 9–30 feature slices and the initial 1–8 reviews reached their bounded development scope. The following priorities cover work beyond those baselines.

| Priority | Work still to implement |
| --- | --- |
| Speech workflows | Review timings on an ordinary dialogue take or on a pair of overlapping, separately recorded characters. Stock takes supply measured starts. Conversational review keeps the starts of independently recognized phrases and leaves other words for the editor. Whole-line recognition still misses much natural speech. Mixed-track separation and calibrated confidence remain open. Stock en-US accepts IPA and pauses at up to eight word occurrences. Translation packs and ten-language VoiceDesign retain their earlier scope. Language-specific listening and broader phonetic and performed-sound controls remain open. [Steps and reference results](speech-synthesis.md#align-two-speakers-against-picture) |
| DAW workflow extensions | Rate-specific device capability discovery and advanced I/O controls, MIDI 2/multi-port and native note-ID expression, finer fallback FX automation/vendor isolation, wider command and accessibility coverage, background render graphs and project/plugin asset portability. Further library audition/search, phase-coherent multitrack warp, composition/drum/launcher extensions, Rack nesting, AI history/conditioning and richer interchange have separate bounded follow-ups in the [feature inventory](roadmap.md#feature-phase--missing-and-partial-workflows). |
| Further product scope | Candidate ranking and loudness-matched audition, wider stem and assistant workflows, more indexed asset types and starter content, AI hardware/runtime tuning, and greater project/media portability have individual scope or qualification gates. Hybrid precision and a native extension SDK remain long-term product decisions. |
| Wider video delivery | Common SDR rotation, anamorphic and field-order fixtures and UHD H.264 pass. Original-picture copy goes to one hour. Edited SDR delivery goes to 30 minutes at Full HD or smaller. Static HDR10 now has a color-managed SDR viewer and lossless 10-bit PQ Matroska delivery for a continuous edit from one source. Native HDR monitoring, HLG and dynamic HDR remain open. [HDR10 format and limits](video-dubbing-plan.md#static-hdr10-color-managed-editing-november-19) |
| Later or research-gated | Advanced notation/engraving and channel-based immersive export require separate implementations. Object/Atmos delivery depends on a permitted renderer and validation. Production cross-machine collaboration extends a local two-client prototype. Multi-slot launcher stretching follows an audition decision on the one-slot prototype. Polyphonic resynthesis did not pass its research gate. Automatic mouth animation is a separate research decision. See the [expansion plan](feature-expansion-plan.md). |

## Testing and release checks

1. **Ordinary-device automation and vendor export.** The played-guitar Preview, Punch and AutoJoin sequence passed at 48 kHz/256. A historical eight-sample timeout remains outside this setting. Two exports of the six-insert guitar stem matched all 352,800 stereo frames. The isolated saved AmpliTube 5.10.7 insert matched the independent REAPER 7.19 first render within 0.000000060 full scale. See the [export review](export-delivery-review.md).
2. **Installed Windows delivery.** The final Store MSIX passed the supplied movie workflow under an isolated, registered Windows package identity. A normal Windows activation passed 100 lifecycle checks. The interactive process with verified package identity and the packaged WebView passed 35 UI and 19 independent decoding checks. The extracted desktop installer passed the same video checks. Current per-machine desktop setup/upgrade/repair/uninstall, public-family Store upgrade and certification remain to qualify.
3. **Physical audio and picture.** Two 125-second real-interface passes and full and partial loop-punch exports now pass in the large project at 48 kHz/256. Capture used verified digital input through the device callback. Measure physical A/V sync, audition voice quality/likeness and obtain native-speaker acceptance for each claimed language. Include appropriate hardware/vendor, assistive technology, display/DPI and platform checks for the release scope.
4. **Duration, project changes and memory.** The final candidate completed the 30-minute edited SDR and one-minute edited UHD exports, moved-media recovery, and a 120.14-minute mixed-session timeline test. All 21 memory checks passed across six project changes. Private memory for the app and WebView rose by 114.29 MB between the first and last closed project, including 92.19 MB in the WebView GPU process. The remaining memory question is whether those graphics allocations plateau or continue accumulating across project changes. Network/removable storage and extreme working sets remain deferred. **96 kHz/16-sample deadline qualification is deferred.** [Measured results](testing.md#november-18-video-and-dubbing-verification)

## Evidence from the initial review

The November 18 pass used the local Windows Release candidate and the 24.15-second 1080p60 H.264/AAC source previously supplied for acceptance. All 52 existing packaged editor assertions passed at desktop and smaller widths. The zoom tour made four thumbnail requests with a peak of two in flight. The zoom loop counts any visible thumbnail, so its named head/tail assertions alone cannot identify which frame is visible. The initial pair was compared by decoded pixels, and the trim check compared requested source times. Strict TypeScript compilation and 99 focused frontend tests across seven files passed.

The extra interaction check used a scratch project with two imports, two split segments and an unsaved cue. It reproduced the selection, draft loss and missing-file acknowledgment described above. The frame-rate comparison isolated the two active FFmpeg filters. The startup observation and exported report come from the preceding Release acceptance. This review did not repeat that full export, run installed Windows GUI automation, measure physical sync or audition model output.

Local evidence is in `output/playwright/video-editor-review-20261118/`, including the screenshots, `result.json`, `interaction/interaction-findings.json`, and `frame-rounding.py` with its results. Prior decoded export and playback data are in `output/playwright/video-runtime-release-verified/`. The repository's packaged editor runner is [available here](../tools/run-project-editors-ui-review.ps1).

## Dense linked-picture edits on November 18, 2026

A private copy of the supplied 24.15-second, 1920 × 1080, 60 fps MP4 was
trimmed to 24 seconds, cut into 36 segments with fractional and frame-aligned
boundaries, then saved and reopened. One picture header and one linked-audio
header still owned the segments. Both Windows Release candidates used this
same saved edit, source fingerprint and nine timeline views.

**Visible frames — pass.** The tours covered 148 endpoint observations across
all 36 clips, at 1, 25, 45, 85, 300, 600 and 1000 pixels/second. At the two
widest views, every segment was too narrow for an image. The other views
showed the appropriate head or head and tail. All 61 distinct image ordinals
matched an independent sequential FFmpeg decode of the original video, in
both decoded pixels and JPEG bytes, before and after the change.

The integrated Release `a5e7d2d2` repeated the nine views after the variable-rate
cut-boundary fix. The collector recorded each clip's true inclusive start or
exclusive end. An independent video clock and sequential decoder confirmed
all 148 observations across 72 endpoints and all 61 distinct source pictures.
At 85 px/s the three cold views settled in 8.34, 3.18 and 4.42 seconds.
Previously decoded views settled in 3–15 ms. Across 80 rapid jumps the median
frame interval was 16.7 ms, p95 was 19.0 ms, the maximum was 19.9 ms and the
browser reported no long tasks. [Integrated comparison](../output/playwright/dense-video-rc-a5e7d2d2/verified-comparison.json) · [Independent endpoint images](../output/playwright/dense-video-rc-a5e7d2d2/independent-frame-identity.json)

**Cold thumbnail population — improved.** The original reader launched a
decoder per endpoint. This recording had a keyframe every 4.17 seconds, so
nearby endpoints repeatedly decoded the same frames. The timeline now groups
up to eight requests spanning at most four seconds within one unchanged source
stream. A low-priority worker decodes the source once per group and applies the
absolute presentation-time rule separately to every endpoint. Picture-monitor
requests can proceed while thumbnails decode. Obsolete groups are cancellable.

| Timeline position at 85 pixels/second | Fully visible endpoint images | All images ready before | All images ready after |
|---|---:|---:|---:|
| Near 3 s | 38 | 43.23 s | 7.18 s |
| Near 12 s | 38 | 16.45 s | 3.84 s |
| Near 23 s | 22 | 25.44 s | 2.83 s |

The combined cold wait fell from 85.11 to 13.85 seconds. Previously decoded
views settled in 3–18 ms on the candidate. During 80 rapid jumps the median
WebView frame interval was 16.7 ms, p95 was 19.2 ms, and the browser reported
no long tasks. Three distant stopped-monitor seeks showed the requested source
frame in 218–483 ms. These measurements describe one machine and one
long-keyframe source. Waiting for every cold thumbnail is still visible to the
user.

**Cancellation and format parity — pass.** Nine successful native transactions
delivered 61 timestamps. The remaining 86 transactions were superseded by
navigation or project replacement. At most two transactions were outstanding.
A reset during a live request left zero stale images over the next 60 browser
frames. A separate native cancellation completed in 12.6 ms and returned no
partial frames. The next request succeeded. All 12 out-of-order timestamps on
four fixtures matched the single-frame JPEGs byte-for-byte, covering variable
presentation times, fractional offsets, 90° rotation, non-square pixels,
interlacing and the HDR10 monochrome preview. All 121 native production checks
passed. Hardware latency and 96 kHz/16-sample deadline qualification remain
deferred.

The raw tours, images and corrected transaction verdict are retained under
`output/playwright/dense-video-36-20261118/` and
`output/playwright/dense-video-batched-20261118/verified-comparison.json`.
The first collector counted a retired reply as a failure. Its raw report is
preserved. The final verdict accepts only successful replies or replies that
match an explicit cancellation or project retirement. Format and cancellation
evidence is in `output/playwright/dense-video-formats-20261118/format-and-cancel.json`.
The measured native candidate SHA-256 was
`e1f69ec3b0c9f26be76ecc42acc011af9c03d82e75bd3dabb40e9baa7bd7d1e7`.

**Final candidate with exact cut boundaries.** The three measured cold views
populated in 8.336, 3.176 and 4.421 seconds on the integrated build. Their
combined time fell from 85.112 to 15.933 seconds, an 81% reduction. The
navigation p95 was 19.0 ms over 80 WebView frames. Both ends of every segment
matched the original video, including the last frame strictly before each cut.
The earlier timings above identify the initial batching change. The final tour
used native build `a5e7d2d2` and frontend `82578fc4`. [Independent picture and timing comparison](../output/playwright/dense-video-rc-a5e7d2d2/verified-comparison.json)

## Stopped viewer and variable-rate cuts on November 18

Two short 30 fps Matroska movies store time to the nearest millisecond and encode
each frame's ordinal in its pixels. The variable-rate movie delays every third
picture by four milliseconds. Before the viewer fix, seeking to 71 or 171 ms held
the previous picture until the next nominal frame. Both still-image readers had
already switched at the true transition. An independent ordinal decode identified
exactly those two mismatches across 125 observations. [Before](../output/playwright/coarse-source-clock/verified-pixels.json)

On Release `a5e7d2d2`, the stopped viewer samples the actual transport position
plus source trim. An unchanged stopped cursor sleeps. Moving playback retains its
30 fps cap. The separate reader matched all 134 sampled pictures, covering 32
single or batched thumbnails, 24 stopped observations including consecutive seeks
within one nominal frame and the final partial frame, 76 moving monitor pictures,
and two timeline images where the clip was split at 71 ms. The left clip ended
on frame 1 and the right began on frame 2. The packaged app used the real 48 kHz
device. These checks measure decoded picture identity, while physical display and
speaker sync remain a separate test. [Final evidence](../output/playwright/coarse-source-clock-exact/verified-pixels.json) · [UI collector](../tools/video-clock-ui-review.mjs) · [Independent verifier](../tools/verify-video-clock-ui.py)
