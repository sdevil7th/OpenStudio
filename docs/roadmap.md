# OpenStudio Roadmap

This public roadmap describes product direction, not fixed delivery dates or a
promise that every exploratory item will ship. Current capabilities and caveats
live in [Implemented features](implemented_features.md); release qualification
lives in [Testing](testing.md) and the
[Release smoke checklist](release-smoke-checklist.md).

## December 28 desktop candidate review

[PR #42](https://github.com/sdevil7th/OpenStudio/pull/42) is the candidate for
integration into develop. The [release runbook](release-runbook.md) still
requires verification on the merged source before tagging. Treat the December
21 review below as the earlier decision.

- The candidate preserved all 12 project copies through two saves, retained
  unavailable plug-in state and NAM asset information, and recovered a pending
  export after relaunch. All signed 16-bit recording values passed the repair
  regression on Mac, Linux and Windows.
- The Mac mini and EVO X2 ran the installed Qwen3-TTS model with cold and warm
  prompts. The Mac repeated the previously failing sentence through the native
  app. The [Windows run](https://github.com/sdevil7th/OpenStudio/actions/runs/52149336514)
  checked worker contracts, installation, upgrade, repair, uninstall and MSIX
  payloads. It did not download speech model weights.
- Four NAM Racks at 4× ran for 30 minutes on an Audient iD14 at 44.1 kHz
  and 512 samples without an engine or worker deadline miss. The four dry
  recordings passed sample checks. The test used synthetic inputs and silent
  outputs. Keep the 16- and 64-sample work deferred.
- Use the [installation checklist](release-smoke-checklist.md) for final
  packages, signing, device permissions, physical MIDI, hardware playback
  and platform-specific coverage. Check the distribution artifacts separately
  from the private candidate builds.

## December 21 release review

**Decision on December 21 was to hold 0.1.10.** The [second review of PR #42](pr-42-release-plan.md#11-second-review-and-release-decision)
found risks to saved projects, source recordings and queued exports after
the original CI failures cleared. Verify the new safeguards on the final
revision and reopen copies of 0.1.09 sessions with real plug-ins. Check
signed upgrades, rollback and installed recovery before distribution.

**Mac permissions.** The [signed Debug build](../WORKFLOWS.md#repeated-privacy-prompts-during-mac-development)
kept its microphone, removable-volume and three user-folder grants over
three builds and six launches. Test denial and revocation on another account
and permission retention through a signed installed upgrade.

**Optional audio generation.** The Mac installer reproduced the old Python
failure and passed isolated setup and repair for [issue #41](https://github.com/sdevil7th/OpenStudio/issues/41).
Verify a licensed download and generation through the packaged app on
supported hardware. Preserve the model and project when setup fails.

## December 20 NAM Rack monitoring on Mac and Linux

**Open — four racks still miss deadlines at 16 and 64 samples.** The
ordinary Mac app now schedules workers with CoreAudio and needs no
separate launcher. Each [30-minute trial](nam-mac-workers-2026-12-19.md)
used the default pool at 48 kHz with four alternating guitar and bass
racks, 4× Drive, Pad, Reverb, four backing tracks and four dry recordings.

| Device | Samples | Distinct failed blocks | Worker deadline misses | Skipped rack calls |
| --- | ---: | ---: | ---: | ---: |
| Mac · Audient iD14 | 16 | 15 | 11 | 14 |
| Mac · Audient iD14 | 64 | 39 | 21 | 31 |
| Linux · SN6186 via ALSA | 16 | 211 | 78 | 53 |
| Linux · SN6186 via ALSA | 64 | 16 | 8 | 6 |

The counts overlap. All completed dry recordings passed independent
sample checks. The Linux callback and worker code matched the previous
build, as did all 124 offline output hashes. No Linux processing regression
was identified. The Audient was only available on Mac. Neither physical
device accepted [eight samples](nam-mac-linux-2026-12-19.md).

**Next steps**

1. Start with the [64-sample timing trace](nam-mac-workers-2026-12-19.md#timing-evidence).
   At frame 258,496 a helper was still processing at collection. At
   395,776 all jobs finished early but the callback returned late.
   Correlate each interval with CoreAudio overloads and system scheduling
   under controlled background load before changing DSP or wake policy.
2. The Mac executor now uses the serial path for a one-lane workgroup
   and retains its device policy across resizes. Synthetic checks passed.
   Verify actual device changes, serial-to-parallel switching and shutdown
   under load on the next hardware run.
3. Repeat Linux disk recording under controlled I/O load. A 2.89-second
   write preceded four recorder overflows. Both full trials used RAM
   for recording. Verify the iD14 separately when available on Linux.
4. Repeat the [default-pool tests](testing.md) for at least 30 minutes
   per size with unchanged deadlines. Require zero misses, cancellations,
   quarantined blocks and missing rack calls, plus intact dry recordings.
   Check live input, editor activity and listening separately. The
   synthetic probes kept the physical outputs silent.

## December 17 recording workflow

Keep the [recording checks](recording-review-2026-12-17.md) in the Windows
regression set. Verify the next driver and hardware combinations with a
live instrument and an independent audio output check. A physical TD-17
reconnect passed during the earlier capture. The updated app preserved
all 141 MIDI channel messages through project recall and export. Use the
[single-session hardware checklist](recording-hands-on-checklist.md) to
check an actual cymbal choke and simultaneous live inputs after the fixes.
Wider testing still needs near-instant
USB resets, a long session with live previews and simultaneous hardware
audio and MIDI. See the [dialog sizing measurements](modal-sizing-review.md)
for the separate browser and WebView2 coverage.

## December 15 speech performance

The development workspace now supports per-line acting notes, saved line
voices and reviewed original-voice performances. See the
[listening comparisons](speech-workspace-validation.md#december-15-2026--line-performance).
Prioritize reliable first and last words in quiet, short and emotional lines.
Compare same-speaker, same-language Hindi and Bengali references against
cross-language prompts. Listen for added syllables and speaker drift on new
scripts before changing IndicF5 timing or BanglaBox sentence boundaries.
Keep the experimental VoxCPM2 results separate from supported engines.
Timed breaths, laughs, emotion curves and identity-preserving written
direction need model support and listening review.

## December 15 NAM monitoring

Keep 48 kHz, 16 samples and four 4× Drive racks as an open qualification
target. The [combined capture and device tests](nam-qualification-2026-12-15.md)
show which late blocks lost monitored tracks even with intact dry
recordings. Recheck the current graph with an independent host for the
system-wide pauses and with matched job and CPU timing for the separate
slow processing intervals. Preserve the same-block deadline and compare
rendered samples after DSP changes.

## December 14 Linux audio follow-up

Keep the [Linux monitoring results](nam-optimization-history.md#linux-monitoring)
separate from Windows ASIO. Qualify direct ALSA and PipeWire/JACK on the
same physical duplex interface with recording, live controls and editors
under sustained load. Check underruns, round-trip latency and listening
independently. Test the [experimental ASIO adapter](linux-installation-and-qualification-plan.md#experimental-linux-asio)
with a vendor Linux driver before considering wider distribution.

## December 14 visual qualification and editing

The [implementation record](visual-repairs-2026-12-14.md) follows the
[priority plan](visual-qualification-plan.md). Retain the compact layout,
contrast, focus, MIDI Undo, setup and script-window regressions. Keep
the forced-color position indicators, named track inputs and tempo field,
catalog recovery and interrupted speech setup in the regression suite.
Verify all 17 Signal chain destinations, focus return and parameter
preservation when changing NAM Rack navigation or the control layout.
Retain checks for Grid placement after resize, nested prompt focus,
compact toolbar and script editing, and single-step Undo of track batches.
Repeat Mac WebKit capture and Linux X11 and XWayland lifecycle tests
when window startup changes. See the [comparison gallery](../output/playwright/p2-dec14/index.html).
Physical mixed-DPI movement, live monitor removal, compositor and system
dialog checks, licensed plugin workflows and the remaining nested states
are still open. Keep the [scenario inventory](ui-coverage-inventory.json)
separate from automated suite totals. Track sustained monitoring deadlines,
the collection snapshot and listening decisions independently.

## December 12 monitoring and Speech & Voices follow-up

The [NAM optimization history](nam-optimization-history.md) tracks what
has already been tested and which timing questions remain open.

The [combined implementation and qualification plan](audio-and-speech-qualification.md)
separates NAM monitoring deadlines, mix headroom and listening. The synthetic
two- and four-track comparisons at 16 and 128 frames now include both rates,
two bass tones, recording and a four-track backing session. The
[Windows scheduling investigation](audio-and-speech-qualification.md#windows-scheduling-investigation)
matched all 18 measured baseline engine stalls to graphics interrupt work
on one logical processor. The revised 30-minute clean-bass run still
missed one of 5.4 million deadlines. The
[open-editor follow-up](monitoring-pedals-workspace-review.md) recorded
four and eight engine misses in two 5.4-million-callback runs with
metering, control changes, recording and four backing tracks. Peak protection and worker
misses occurred independently. The reverb and Pad changes matched all
33,456,000 samples in the offline comparisons. A [focused follow-up](monitoring-pedals-workspace-review.md#a-callback-miss-at-the-predicted-recurrence)
caught a 389.9 µs callback overlapping a 304.5 µs gap on three observer
cores, 959.9994 s after the previous miss. The [December 13 elevated
trace](monitoring-pedals-workspace-review.md#the-16-minute-stall-with-openstudio-closed)
then caught a pair of Windows pool queries associated with Diagnostic
Policy Service, with OpenStudio closed. Each interrupted all four
selected audio CPUs for longer than the 333 µs budget. Other misses
involved busy worker cores or long processing. In final 30-minute
48 kHz/16/4× runs the default placement missed nine engine deadlines
and the optional spare-core mode missed two. Both failed capacity.
Keep automatic placement as the default. The [December 13 service
comparison](monitoring-pedals-workspace-review.md#december-13-service-comparison)
still missed two engine deadlines with Diagnostic Policy Service stopped.
The service was restored. The [December 13 kernel trace](monitoring-pedals-workspace-review.md#december-13-per-block-kernel-trace)
matched four more failures to specific blocks outside the periodic
pool queries. The [revised EQ and Reverb](monitoring-pedals-workspace-review.md#december-13-eq-and-reverb-comparison)
matched 33,456,000 offline sample values and lowered mean processing
times in the repeated single-rack comparison. All four 30-minute
rate and bass combinations still missed deadlines at 16 samples.
Keep monitoring qualification open. The [dispatch investigation](monitoring-pedals-workspace-review.md#december-13-dispatch-and-first-rack-start)
now covers preparation, publication, signals and the first job start.
The revised 30-minute 48 kHz/16/4× control missed eight engine deadlines
and four worker deadlines. Two more blocks were quarantined. The
next recurring pair started all four racks within 14 µs. A later
[simultaneous trace](monitoring-pedals-workspace-review.md#december-13-simultaneous-kernel-and-rack-timing)
confirmed 436.2 µs of kernel interruption on the callback CPU in a
556.2 µs block. Even the shortest affected CPU exceeded 333.3 µs.
Moving the third helper away from a CPU with separate storage and
power-management interruptions still missed deadlines in 30 minutes.
The [December 13–14 hardware wait tests](monitoring-pedals-workspace-review.md#december-13-hardware-wait-comparison)
reduced median dispatch time on this Ryzen. The new 30-minute runs
with DPS active missed seven engine deadlines using events, 21 with
a 64 µs wait and 15 with a 32 µs wait. The approved 64 µs service-off
comparison missed 68. DPS was restored. A separate 522.4 µs callback
had no Windows signals and all jobs started by 5.5 µs. The
[December 14 combined capture](monitoring-pedals-workspace-review.md#december-14-combined-dsp-and-kernel-trace)
matched three failed callbacks to Windows pool queries. The same
NVIDIA Display Container service thread ran during four other failed
batches. Keep NVIDIA services running. Compare matched timing windows before attributing a cause.
The ordinary 30-minute control had four distinct engine or parallel
failures. The December 14 editor build passed 750,000 measured callbacks
in a short test. A separate uninstrumented 30-minute test had four
overlapping engine and worker failures and five JUCE host overruns.
See the [new comparison](nam-optimization-history.md#december-14--compact-editor-build-and-normal-services). [Default placement at 44.1 kHz](monitoring-pedals-workspace-review.md#december-14-default-placement-at-441-khz)
missed once without tracing. The cycle capture missed in warmup and
twice during measurement. Keep automatic placement and event sleep as defaults. A separate
1,094.1 µs callback cancelled every job before execution on the
earlier build. Capture a recurrence of that startup failure separately.
Short tests passed at 32, 64 and 128 samples. Next check live
guitar and bass at matched levels with editors open. Preserve 4× Drive,
capture identity and the raw recording tap.
The 96 kHz/16-sample qualification remains deferred.

For speech, [Windows verification](speech-workspace-validation.md) covers
approved replacement, project recall and target-language delivery. The highest
remaining speech priority is the listener-reported extra Bengali material.
The new [spelling comparisons](speech-workspace-validation.md#december-12-spoken-spelling-comparison)
preserve the baseline and alternative WAVs for times and mixed words.
Compare verified same-speaker prompts before changing pacing. Physical speech
capture, listening against picture, sustained playback and clean setup on
removable storage remain open. HDR, camera capture, research and release
certification have separate acceptance criteria.

## November 18 video and dubbing implementation

The [ordered implementation and acceptance record](video-workflow-review.md) covers
selection, draft recovery, media preparation, frame timing, export and dubbing.
The development build has a shared picture/audio header style, explicit segment
selection, head/tail source images and sample-aware frame stepping. Failed source
audio restoration leaves the edit intact. Picture-only operations skip audio
publication. Copy takes the dimensions, rate and codec from the source. Portable
delivery reports omit local file paths. Via-master item exports now retain the master processing rate, including a 16 kHz voice in a 48 kHz picture session.

Reopening a project now retains its missing-audio inventory while available tracks play. A render that requires the unavailable WAV fails before publishing. Restoring the file in place recovers the voice once across repeated synchronization.

Stopped preview and timeline cut boundaries now respect the actual source
instant on variable-rate material. A delayed frame at 71 ms appears when
seeking to 71 ms. Splitting at that position shows the preceding picture on
the left clip and the new picture on the right. All 134 independently decoded
picture comparisons passed. [Viewer and timeline verification](video-workflow-review.md)

### Current development status

| Workflow | Verified on this Windows checkout |
| --- | --- |
| Commands and tempo map | Item, Track and Actions menus expose registered commands and effective shortcuts. Tempo Map opens from the marker manager and saves undoable BPM changes. Menus, keyboard focus, edit/Undo/seek and plug-in browser Close behavior passed the 800-pixel, 150% text-size regression. [Commands](USER_MANUAL.md#21-menu-bar) |
| Compact workspace | Audio Settings remains reachable from the compact menu. The onboarding card yields to the Clip Launcher and Render Queue. The queue shows the captured job immediately in its own panel. The capture and render controls passed pointer checks at 480 pixels. |
| Local Assistant | The Windows Debug app discovered a separately staged local Qwen2.5 1.5B GGUF through Ollama, sent reviewed metadata from a disposable track, and showed a real rename proposal before applying it. One Undo restored the original name. Setup and recent request details are available on demand. [Assistant scope](local-assistant.md) |
| Editing and preview | Each import has a picture header and a linked source-audio header. Linked trim, split, crop, Undo and save/reopen preserve the selected segment. The first moving picture appeared in 53 ms, down from 93 ms on the supplied 1080p60 movie in the paired decoder test. With exact cut-boundary sampling, the final build populated three cold views of a saved 36-segment edit in 15.93 seconds combined, down from 85.11. All 61 distinct timeline thumbnails matched the source. The slowest cold view still took 8.34 seconds for 38 images. [Measurements](video-workflow-review.md#dense-linked-picture-edits-on-november-18-2026) |
| Missing and moved media | Relink a moved original, rebuild missing prepared audio, or explicitly replace footage. Retained splits and edits survive recall. Undo and Redo reject a changed replacement before playback. The final extracted RC passed 20 checks with private copies of the supplied movie, including saving and closing the project before moving its media. [Recovery results](../output/playwright/rc-closed-media-repair/result.json) |
| Delivery | The supplied movie retains its source picture with the dubbed master. A full minute of edited 3840×2160 H.264 at 30 fps passed all 1,800 picture and 2,880,000 stereo-frame checks on a separate export drive while the system drive was short of space. Full HD and smaller edited ranges support up to 30 minutes. Original-picture copy supports one hour. A 1,802-second copy preserved every picture packet and audio near the end. Static HDR10 HEVC copy preserves its encoded picture and static metadata. [Format, frame timing and storage results](video-dubbing-plan.md) |
| Static HDR10 editing | The viewer and timeline images use a tone-mapped SDR color transform. One qualifying static HDR10 source can be trimmed, split or cropped and exported as 10-bit PQ FFV1 Matroska with the DAW mix. A reference chart passed 48 exact edited picture frames, 96,000 exact stereo sample frames and 72 unchanged MP4 copy packets. [HDR10 verification](testing.md#static-hdr10-color-managed-editing-november-19-2026) |
| Dialogue and speech | Review an ordinary take or two overlapping characters against picture. Conversational timing keeps starts for recognized phrases and shows which words still need a mark. Separate takes and assigned stereo microphones are supported. Cue punch/count-in, translation drafts, take acceptance, Undo, up to eight selected US English word pronunciations or pauses, and Qwen batch reuse are available. [Dubbing workflow](speech-synthesis.md#align-two-speakers-against-picture) · [Conversational timing results](speech-synthesis.md#conversational-timing-results) |
| Standard audio render | **Cancel render** stops preparation or the active output before publication. Existing files and completed outputs are preserved. A file that has entered publication can finish. Remaining files and automatic import are skipped. [Cancellation and retry checks](testing.md#standard-audio-render-cancellation-november-18-2026) |
| Full Track Freeze | New floating-point prints capture the track inserts and use isolated offline reads for large sources. Output controls stay live, and older prints retain their saved behavior. The Windows Debug regression matched all 192,000 stereo frames across live, frozen and unfrozen exports and matched three 48 kHz/256-frame callback regions in each state. An unreadable source was rejected without a print. In the packaged UI, the 24-second excerpt of the streamed Songi bass matched exactly across live, frozen, unfrozen, Undo, Redo and saved-project reopen. Reducing the fader by 6 dB while frozen produced the expected gain. Device playback and listening quality remain unverified. [Freeze and unfreeze](USER_MANUAL.md#313-track-freeze) |
| Ordinary recording | A defect dropped later takes during cyclic recording. On the Audient at 48 kHz/256, a mid-loop start, three complete passes and a partial ending survived saves and exports with exact frame count and PCM. Two 125-second recordings in the supplied large project each matched all 6,000,000 test-signal frames, including during scrolling, zoom and controlled same-volume writes. Native Preview, Punch and AutoJoin completed at this device setting. |
| Large-session memory | The packaged candidate completed 120.14 minutes, 99,459 timeline positions and six project changes. All 7,170 waveform requests completed. The tracked document arrays and waveform buffers were released on every change. Private memory for the app and WebView combined rose from 800.29 to 914.58 MB between the first and last closed project. The WebView GPU process accounted for 92.19 MB of that increase. Its longer-term behavior remains open. [Measured memory by process and project](../output/review/dubbing-endurance/two-hours-a5e7d2d2/endurance-summary.json) |
| Repeatable guitar export | The first and repeated exports of the six-insert guitar stem now match all 352,800 stereo frames. With the saved AmpliTube preset and its 17 parameter overrides, the first isolated output differs from REAPER 7.19 by at most 0.000000060 on a full-scale float signal. The offline preparation applies to the measured Windows in-process AmpliTube 5.10.7 VST3. [Comparison](export-delivery-review.md) |
| Windows delivery | The private desktop installer and Store MSIX both include the pinned FFprobe. Each final payload passed 35 real-movie workflow checks and 19 independent decoding checks. Windows activated the Store test under a separate registered development identity using the packaged WebView2. Unregistration preserved the existing Store app. The 30-minute edited SDR fixture retained all 43,200 expected pictures and every stereo frame in the lossless mix. [Packaging and verification](testing.md#november-18-video-and-dubbing-verification) |

The subsequent two-speaker changes passed 65 interactive checks on the supplied movie and 38 independent decoding checks. The final recording-form fix and human-reference review passed 30 additional checks, including switching speakers with the file chooser open. Both edited timings and accepted recordings survived project recall. The original video was preserved. [Two-speaker verification](testing.md#november-18-two-speaker-dubbing-and-word-controls)

The conversational timing follow-up passed 51 app checks and eight independent export checks using the same movie. A formerly rejected 22-word line received 15 suggested starts in both editors. The dubbed MP4 retained every source picture and measured zero audio sample offset. [Film and timing verification](testing.md#november-18-conversational-word-alignment)

### Unfinished implementation, in priority order

1. **Dialogue and speech.** Conversational review proposes 121 of 218 starts across the original 20 human takes. Whisper Small proposed 142, lost a previously complete line and repeated the *cause/because* false match. It did not qualify for integration. Further automatic placement depends on an independent recognizer that resolves those mistakes. Mixed-soundtrack speaker separation, calibrated confidence and additional provider-specific phonetics or performed sounds remain open. Ten-language VoiceDesign still needs listening review. [Recognizer comparison](speech-synthesis.md#larger-recognizer-benchmark) · [VoiceDesign listening criteria](speech-synthesis.md#multilingual-directed-take-acceptance-plan)
2. **Wider picture and audio delivery.** Static HDR10 editing now has an SDR tone-mapped viewer and lossless 10-bit PQ Matroska delivery. The edited range can use one qualifying source at up to Full HD, 30 fps and 60 seconds. Native HDR monitoring, mixed SDR/HDR edits, HLG, dynamic HDR and longer edited timelines remain open. The vendor fix above covers the measured plug-in version and host mode. [HDR10 editing bounds](video-dubbing-plan.md#static-hdr10-color-managed-editing-november-19)
3. **Other DAW extensions and research.** The [feature tables](#feature-phase--missing-and-partial-workflows) identify the portions of items 9–30 delivered in development and their follow-ups. Advanced engraving, channel-based immersive delivery, production cross-machine collaboration, and research on polyphonic correction and automatic mouth animation have separate product or feasibility gates. See the [expansion plan](feature-expansion-plan.md).

For further automated alignment, measure coverage and timing error on additional
independent speakers, including genuine microphone bleed, and score incorrect
script acceptance. The current engineer-assigned microphone workflow leaves
placement under editorial control. A new phonetics or
expression control needs an adapter that accepts it and a retained take that
demonstrates the change. Native HDR monitoring needs a display output path
that preserves the HDR signal and independent checks on a calibrated display.

### Testing and release gates

The private Windows candidate is ready for internal dubbing work at the
documented format limits. Public distribution still needs qualification on
the channel being shipped. Claims about physical lip sync, voice likeness or
the deferred audio deadline require their own evidence.

1. **Windows distribution.** A clean elevated installation, upgrade, repair and uninstall of the current per-machine desktop installer remain open. The extracted desktop payload and the separately registered Store development package passed real video import, preview, linked edits and export. Public-family Store upgrade/update, certification and direct-installer signing must run in their respective channels. macOS/Linux qualification remains separate.
2. Measure microphone-to-picture latency through a physical loopback and display. Audition the exact speech, clone and voice design takes with speakers of the target languages. The Audient continuity evidence covers the real driver using a known digital input.
3. Retain the codec/size bounds, ordinary-device settings, machine and executable identity with each result. Network/removable storage remains outside this release scope. **96 kHz/16-sample deadline qualification stays deferred.**

The dated entries below record scope and evidence at the time of each review. The current priorities above incorporate later fixes and tests.

## Delivery order agreed 11 November 2026

**Selected November 17 follow-up:** [Video dubbing plan](video-dubbing-plan.md).
All compared OmniVoice speech capabilities are adopted as requirements, subject
to actual model capability, licensing and listening acceptance.

**November 17 actual-video acceptance completed for the selected file:** the
24.15-second 1920×1080/60 H.264 + stereo AAC source from the user's Videos folder
passes import, paired headers, live Audient ASIO playback while navigating the
timeline, mouse move/edge trim, split, crop, audio removal/Undo, project recall,
edited MP4/Matroska delivery and unchanged H.264 picture-copy delivery. Independent
decoding verifies all 840 edited lossless frames, exact lossless mix/placement and
all 1,449 copied source frames; AAC has zero measured correlation offset with
final packet padding counted separately. The pass fixed preview restart starvation
and Windows raw-frame pipe throughput. See [evidence and limits](testing.md#actual-video-acceptance-november-17-2026).
This clears this file's bounded software workflow, not subjective audition,
physical lip-sync/recording, other source formats or installed-release qualification.
**Deadline qualification remains deferred/pending; no deadline measurement was run.**

**November 17 bundled-video runtime continuation:** the published, checksum-pinned
`8.0.1-openstudio.2` runtime includes FFprobe and Windows Media Foundation software H.264/AAC
export. Edited H.264 is the initial MP4 choice when the runtime supports it;
MPEG-4 Part 2 and lossless Matroska remain explicit choices. The executable/DLL
payload is **27.10 MiB**, only **342 KiB larger** than the previous runtime.
The runtime and complete corresponding source passed the source-archive rebuild
and Windows capability gates before publication. Setup and CMake prefer that
published pin over the same-version native development candidate. Release builds
continue to reject unpublished candidates. Installed-candidate checks are recorded
separately below. See [runtime policy](ffmpeg-runtime.md) and
[targeted verification](testing.md#bundled-ffprobe-and-edited-h264-november-17-2026).

**Installed Release follow-up — bounded testing complete; acceptance still partial:**
the published runtime is used by a fresh-output local `0.1.10` qualification
candidate. The personal video passes 29 Release app checks and 15 independently
decoded checks with system media tools excluded. Windows CI passes installation,
runtime validation, 100 normal/91 safe window assertions, 94 native assertions
including H.264 export, and uninstall. Its additional video UI automation cannot
connect to WebView's debugging port in three attempts; the explicit environment
experiment did not resolve it and was reverted locally. **The full installed
automation result is failed/unresolved.** Further repeats stop under AGENTS.md;
the user will test the installed video controls later. Candidate installer/source
are in `dist/video-runtime-windows/`; the app remains private and the public app
release/feed stays unchanged. Physical Windows 10/11/upgrade/endpoint-policy,
listening and A/V sync acceptance remain open. See [evidence](testing.md#runtime-publication-and-installed-release-qualification-november-17-2026).
**Deadline qualification remains deferred.** No broader optimisation cycle starts.

**November 17 UX correction implemented in development:** the generic Production
Tools caption is replaced by task-named editors. Dialogue/scripts have a responsive
cue list and inspector, one speech provider is shown at a time, detailed guidance is
in Help, and setup/advanced controls are disclosed on demand. Linked timeline clips
show cached start/end source thumbnails with trim/Undo updates and bounded background
decoding. Desktop/narrow layouts, keyboard focus and existing speech/batch workflows
were checked in the packaged app. See [design, research and bounds](video-dubbing-plan.md#november-17-interface-and-timeline-review).
**P1.2 bounded controls/fit is implemented in development:** actual installed-language
filtering, stock rate/pitch controls, language-mismatch protection and measured
speech/cue duration feedback. A rate estimate prepares an explicit new generation;
**Create timing-fit alternative** renders a separate retained WAV at 80–125% of the
original duration, within short-phrase bounds. Original audio/attribution, acceptance,
Undo/Redo and collection remain intact. P1.1 cues/takes/rehearsal and P0 linked video
import/editing/delivery remain available. See the [contract](video-dubbing-plan.md#p12-bounded-speech-controls-and-timing-fit)
and [checks](testing.md#speech-controls-and-timing-fit-november-17-2026).

**P1.2 character bindings are also implemented in development:** save one exact
stock voice/language/rate/pitch or protected cloning-reference identity per project
character. Check/load/generate and clear are explicit; save/replace/clear support
Undo and preserve accepted takes. Save/reopen/collection retain bindings; unavailable
voices, changed permission records and language conflicts reject without a substitute.
See [binding scope](video-dubbing-plan.md#p12-reusable-character-voice-and-control-bindings)
and [checks](testing.md#character-voice-bindings-november-17-2026).

**December 15 speech follow-up.** Development builds can retain a saved speaker
across English and Hindi, review words during enrollment, and distinguish a
placed take from a newly approved dub. Limited English-reference Hindi timing
checks and remaining listening work are in the
[verification report](speech-workspace-validation.md). Keep speaker likeness,
very short cues, native-language listening and physical picture sync open.

**P1.2 protected editable transcripts are implemented in development:** load,
review, save, discard or clear English words for an existing permitted reference.
The encrypted vault owns the words; projects/history carry only revision/hash.
Stale writes and generation with an old revision reject; transcript edits require
explicit character rebinding and preserve accepted audio. The existing Qwen adapter
uses reviewed reference-text conditioning without new dependencies. See the
[transcript contract](video-dubbing-plan.md#p12-protected-editable-reference-transcripts)
and [QA](testing.md#protected-reference-transcripts-november-17-2026).

**P1.2 optional reference transcription is implemented in development:** explicit
setup of pinned Whisper tiny.en (155 MB, MIT) in the existing Windows speech
environment; offline recognition of the exact permitted English interval into an
editable draft. Review/save is required. Shared task history retains encrypted
results; stale references reject. See [scope](video-dubbing-plan.md#p12-optional-local-reference-transcription).
The bounded video-preview follow-up removes idle/hidden polling and unnecessary
decoder pipe waits; zoom/seek/colour verification is recorded in the same plan.

**P1.2 expanded cloning output languages are implemented in development:** explicit
selection of the pinned model's ten languages, cue/character compatibility checks,
exact language retention in bindings/history/adoption/collection and timing fit.
The worker validates the installed model's language list; unsupported selections
reject. Existing English bindings/results and reference fingerprints remain valid.
No new model/download or translation was added; protected reference transcripts and
optional recognition remain English-only. See [scope and verification](video-dubbing-plan.md#p12-expanded-cloning-output-languages).

**P1.2/P2 dubbing preparation is implemented in development:** installed stock-voice
suggestions using real language/name/gender; project pronunciation dictionaries and
retained spoken previews; escaped stock SSML emphasis/line pauses saved with character
bindings; reviewed long-script phrase cues and translation alternatives; and local,
durable 1–16-cue sequential batches. Prepare captures exact controls; resume verifies
completed requests, stale unfinished cues reject, and retries/adoption stay explicit.
Dictionary, phrase and translation edits use Undo. See
[scope, limits and remaining gates](video-dubbing-plan.md#p12p2-dubbing-preparation-and-resumable-batches).

**Optional original voice design is implemented in development:** a separately
pinned Qwen3-TTS 1.7B VoiceDesign checkpoint creates short English samples from
descriptions. Explicit setup downloads 4.52 GB of model data and reuses the existing
speech environment. Audition/review a 3–15-second interval, save a protected original
reference, then reuse it through the existing character/cloning workflow. Private
descriptions remain encrypted; model/source fingerprints travel with adopted speech.
Real model generation, character reuse, Undo, collection, restart and deletion
were checked. See [scope and limits](video-dubbing-plan.md#optional-original-voice-design--november-17)
and [verification](testing.md#original-voice-design-november-17-2026).

**Speech scope at that review.** The early November 18 checks covered English acoustic alignment, English-to-Spanish local draft translation, a warm worker per reviewed cloning batch, English VoiceDesign direction and selected Windows pronunciation controls. The current development status above includes the subsequent language and two-speaker changes.

The [original feasibility review](video-dubbing-plan.md#model-and-adr-feasibility-review--november-17) records the earlier selection criteria. Mouth animation and phoneme-level lip-sync research have separate scope and quality requirements.

**Still pending:** user audition/physical recording and A/V sync, larger/long-form
sessions and broader codec/installed-platform checks. The FFprobe/H.264 runtime
publication/pinning gate is complete; application release acceptance is separate.
The existing bounded automated checks do not replace those release gates.
**96 kHz/16-sample deadline qualification remains deferred.** This does not reopen
completed optimisation cycles.

Implement the missing and partial workflows **9–30 first**, in the order below.
Only after that feature phase is complete, undertake the broad review and
performance/optimisation phase **1–8**. These numbers retain the competitive
audit's identifiers; they are not completion percentages. Each implementation
still needs focused correctness, undo/persistence where applicable, audio safety,
accessibility and build checks before it can be called usable. Existing failures
and release gates remain open; deferring their broader investigation does not
waive them or qualify a release.

Before starting each item, trace the current UI, bridge, native implementation,
persistence and tests. Reuse working paths and correct outdated documentation
instead of rebuilding capabilities that already exist. Status below describes
the remaining gap, not an absence of all related functionality. Exploratory AI,
pitch, interchange and immersive work requires a feasibility decision and an
explicit supported scope, rather than a promise of commercial-product parity.

### Bounded follow-up plans — November 16

The user requested a finite NAM/Nolly comparison and detailed expansion plans,
with explicit stopping conditions after the repeated optimisation passes.

- [NAM/Nolly comparison and improvement plan](nam-nolly-comparison-plan.md):
  48 configurations, three repeats and 486 historical passing checks. **Correction:**
  the Peavey model includes its own cab and suppresses the separate requested IR;
  those checks did not establish effective external-cab engagement. Post-processing
  state is now checked too. The selected cab-inclusive NAM capture costs less
  processor service time than Nolly X; its full native-effects
  chain costs more. Loaded amp bypass still runs inference, while Distortion
  and Octaver are the clearest individual additions. Prioritise one bounded
  optimisation milestone at a time. RAM, UI, physical capacity and sound quality
  are not qualified by the service-time matrix; 96 kHz/16-sample deadline
  qualification stays pending. The subsequent
  [bounded Distortion pass](nam-distortion-optimisation.md) is closed: settled
  `tanh(bias)` reuse retained, antiderivative memoisation rejected and removed.
  Tested PCM remains exact; a material CPU/capacity gain is not established.
- [Feature expansion plan](feature-expansion-plan.md): ten scoped areas with
  dependencies, work, acceptance and stop/go decisions. The user's latest instruction
  authorises development before deferred manual release acceptance: export metadata
  is the first completed bounded slice. WAV/MP3 support seven fields; Ogg omits
  ISRC; FLAC/AIFF/RAW omit tags explicitly. All 475 native export checks, 14
  packaged metadata checks and 3,809 frontend tests pass; independent container
  readers verify tags and unchanged decoded audio. See [verification](testing.md#bounded-distortion-and-export-metadata-november-16-2026).
  Richer comping is now implemented in the next bounded slice: inline lanes,
  named playlists and dry single-file bounce. All 488 native export checks,
  21 packaged comping checks and 3,824 frontend tests pass; the tested before/after
  bounce graph PCM is identical. See [verification](testing.md#richer-comping-november-16-2026).
  Groove exchange is also implemented as a separate bounded slice: portable
  timing/velocity templates, visual preview, MIDI capture/application and shared
  audio-anchor timing. All 3,856 frontend tests, 494 native export checks and 31
  packaged groove checks pass; see [verification](testing.md#groove-exchange-november-16-2026).
  Native picker interaction, listening and physical timing remain unasserted.
  Library expansion is implemented as the next independent slice: local audio
  roots/search/tags/favourites, explicit rescan/cancel and current-project starter
  insertion. All 3,879 frontend tests, 510 native checks and 32 packaged checks
  across initial/restarted app processes pass. See [scope](library-expansion.md) and
  [verification](testing.md#library-expansion-november-16-2026).
  MIDI clip launching is implemented as the next bounded slice: saved beat
  snapshots, loop/one-shot instrument routing, scoped note/pedal cleanup and
  additive native-confirmed MIDI capture. Live tempo edits retain phrase position;
  scoped controller resets/unmatched releases preserve held keys. All 3,900 frontend tests, 55 native
  launcher checks, ten MIDI/CLAP cases, 510 export checks and 17 packaged checks
  pass; the stock-synth probe uses synthetic callbacks with physical I/O and
  subjective sound still unasserted. See [scope](midi-clip-launching.md) and
  [verification](testing.md#midi-clip-launching-november-16-2026).
  Independent project tabs now have a bounded development workflow: eight retained
  documents, one active native graph, separate history/path/dirty/view/recovery,
  strict stopped switching with rollback, FX identity continuity and checked session
  recall. All 3,936 frontend tests, 519 native export checks and 35 packaged assertions
  pass, with both packaged app processes exiting normally. See [scope and limitations](independent-project-tabs.md) and
  [verification](testing.md#independent-project-tabs-november-16-2026).
  Durable queues now have a bounded development workflow: captured state/media,
  checked recovery/retry/cancel, restored active document/history and shared-master
  encodings. All 3,937 frontend tests, 543 native export checks and 31 packaged
  assertions pass; the latter include an induced process termination/fresh-profile
  retry and preserve completed files. See [scope](durable-render-queues.md) and
  [verification](testing.md#durable-render-queues-november-16-2026). Vendor/resource
  portability, installed/hardware/listening acceptance and deadline qualification
  remain open. The realtime launcher stretching slice now has an explicitly
  experimental one-slot/48-kHz prototype: worker pre-roll, declared beat/downbeat
  timing, known tempo markers and baked pre-FX capture/Undo/recall. Production
  go/no-go awaits real-material audition and intended-device capacity; see
  [scope/resources](realtime-launcher-stretching.md) and
  [verification](testing.md#realtime-launcher-stretching-november-16-2026).
  Multi-slot stretching and wider rates/modes are a separate future slice.
  Polyphonic pitch correction research is now closed after one bounded offline
  prototype: 53 structural checks and 21 file checks pass, but fixed-template
  ownership excludes synchronous chords and changing timbre exposes its limits.
  **No production promotion**; correction/solo remain unsupported. See
  [prior attempts, candidate/licensing review and next gate](polyphonic-pitch-research.md).
  Real-recording audition and a materially stronger permitted separator are prerequisites
  for a later engine slice. The first speech slice now provides local Windows
  installed stock voices, owned generation/history/recovery, explicit source adoption
  and existing native-confirmed cue insertion/Undo/export/recall. All 3,960 frontend,
  17 native speech, 29 native production and 27 packaged checks pass. See
  [supported speech workflows](speech-synthesis.md). The separately authorised
  bounded cloning continuation now connects one experimental Qwen3-TTS 0.6B CPU
  runtime, explicit synthetic-voice permission, encrypted/deletable owned references
  and shared speech adoption/insertion/Undo/recall. The later bounded language continuation extends it to ten explicit output
  languages for short cues; capped output rejects rather than publishing cut-off speech. **Remaining:**
  exact-artifact user audition with a permitted human reference, physical preview
  and installed Windows/Store acceptance. No extra model, training or
  adjacent feature is added by this closure; the later language slice is recorded above. Other speculative engines/services
  remain feasibility work; **deadline qualification remains pending**.
- **Realtime collaboration — bounded local prototype closed, production held.**
  [Shared placement sessions](realtime-collaboration.md) now connect two local native
  clients through an owned TLS service, durable ordered/versioned edits, retained
  conflicts, author-aware shared Undo, role/revocation controls and explicitly
  transferred immutable WAV assets. Reviewed stopped-project application has native
  rollback and local Undo/Redo. **Remaining:** manual user acceptance; separate-user
  and cross-machine qualification; funded/operated hosting, accounts, backup/migration,
  certificate renewal, abuse controls and broader automatic co-edit commands.
  Live remote audio/jamming is excluded. No adjacent feature starts automatically;
  **deadline qualification remains pending**.
- [SignPath owner checklist](signpath-owner-setup.md): the installed OpenStudio
  `0.1.9.0` MSIX is already Store-signed. Foundation enrollment/configuration for
  the separate downloadable EXE remains unconfirmed. Complete owner setup after
  approval; a new integration is not needed.

### Scoped implementation plan for 27–30 — completed in development

Implemented in order, with focused correctness/build checks and deferred user
audition. Item 27 adds timed lyric/subtitle editing, import/export and explicit
vocal-source provenance, connected to existing generation. Item 28 adds immutable
named, media-inclusive snapshots with compare/undoable restore and portable
review-file conflict handling. Item 29 adds a bounded concert-pitch MusicXML
import/export workflow, score preview and tempo/articulation handoff through
ordinary MIDI. Item 30 completes bounded asynchronous video-reference seeking,
timeline offset/recall and offline full-file loudness/layout delivery reports.
Installed stock speech and one experimental local cloning model now have separate
bounded development extensions. Additional voice providers/conversion, realtime
co-editing, engraving and object-based/Atmos delivery require separately integrated/
qualified engines; no placeholder controls will imply those engines exist.

### Feature phase — missing and partial workflows

| Order / ID | Remaining gap and planned work | Why / completion evidence |
| --- | --- | --- |
| **First · 9** | **Media Explorer audition — initial workflow implemented in development.** Native output audition now connects play/stop, loading/error/end states, seek, volume, safe file switching and panel/device lifecycle cleanup. Browsing/import remain separate from audition. The November 16 Starter Library extension adds bounded local audio indexing/search/tags/favourites. Tempo/key-aware audition, waveform scrubbing and broader asset indexing remain follow-ups. | Users must hear a file before importing it. Native samples, resampling, seek, EOF, stale requests, master controls and export exclusion have focused coverage; UI keyboard and compact-layout checks are separate. See [November 11 evidence](testing.md#media-explorer-audition-november-11-2026). Hardware and listening acceptance remain open. |
| 10 | **Take lanes and swipe comping — initial workflow implemented in development.** Edit a clip's current/alternate takes as waveform lanes, swipe or enter ranges, audition bounded source passages and generate ordinary timeline clips with adjustable linear handoffs. Undo/redo, flatten with retained sources, restore-original, project recall, relinking and track-copy ownership are connected. Earlier loop passes are retained while the visible item and backend use the same last pass. | Focused transaction, timing/envelope, project round-trip and browser checks pass. Manual listening and live multi-pass recording remain unasserted; see [take-comp evidence](testing.md#take-lanes-and-swipe-comping-november-11-2026). The November 16 bounded extension adds timeline-inline lanes, 16 named region/crossfade playlists and native-confirmed dry float single-file bounce with retained sources, cancellation and Undo/Redo. External piece edits keep their stale-comp protection. See [scope](take-comping.md) and [verification](testing.md#richer-comping-november-16-2026). Listening, physical recording and installed-platform acceptance remain open; deadline qualification remains pending. |
| 11 | **Warp editing, audio quantise and reusable grooves — initial workflow implemented in development.** A separate editor provides source-window transient analysis, editable source/target anchors, protected musical-grid/strength/swing quantise, and project-saved timing-groove capture/apply. A cancellable native renderer writes a new audio file from the retained source; normal clip playback/export, mapped gain/fades, undo/restore, relinking and project recall are connected. | Focused map, cancellation, native sample/geometry and browser checks are recorded in [warp qualification](testing.md#audio-warp-and-timing-grooves-november-11-2026). Listening remains unasserted. The November 16 bounded Groove Exchange slice adds versioned timing/velocity import/export, visual preview, one-pass MIDI capture/application with native-confirmed Undo/Redo, and shared imported timing in audio anchors. Repeated source loops require one-pass conversion; controller times stay unchanged. See [scope](groove-exchange.md) and [verification](testing.md#groove-exchange-november-16-2026). Automatic tempo following, multitrack phase-coherent warping and realtime audition remain follow-ups. |
| 12 | **Drum editor and step sequencer — initial workflow implemented in development.** Shared mounted editor connects named/remappable lanes, 4–64 steps, velocity/chance/gate, swing, triplet grids and a project pattern library to ordinary MIDI insertion/update. Stock-Drums snapshot audition uses the same deterministic baked variation; clip snapshots reopen safely and project recall/undo are connected. | Focused command, migration, export, native render/routing and browser checks are recorded in [drum qualification](testing.md#drum-editor-and-step-sequencer-november-12-2026). Listening remains unasserted. Arbitrary MIDI-to-grid conversion, live chance rerolls, cross-project pattern exchange and non-stock instrument audition remain follow-ups. |
| 13 | **Composition and expressive MIDI — initial workflow implemented in development.** Project key/scale, editable chord regions/voicings and a tempo-aware ruler lane feed ordinary MIDI insertion and guarded updates. Project articulation maps/track assignments bake keyswitch, CC and program messages. A per-note curve editor bakes pitch/pressure/CC74 with explicit channels, optional RPN range, conflict checks, release resets, undo and project/MIDI recall. | Focused state, migration, export/native scheduling and browser evidence is recorded in [composition qualification](testing.md#composition-and-expressive-midi-november-12-2026). Automatic chord following/reharmonisation, member allocation, symbolic articulation lanes, cross-project map exchange and instrument/hardware qualification remain follow-ups. Initial curve/switch baking uses untrimmed single-pass clips; curves do not automatically follow later note moves. |
| 14 | **Audio/MIDI clip launcher — bounded workflows implemented in development.** Stable-ID destinations, native queued/playing/error status, tempo-map scene timing and saved slot editing remain. Audio retains source-speed modes/follows and range-replacement capture. The November 16 extension adds immutable MIDI beat snapshots, loop/one-shot MIDI/instrument routing, scoped key/pedal cleanup, destination automation and additive native-confirmed MIDI capture/Undo/Redo. | [Initial audio evidence](testing.md#audio-clip-launcher-november-12-2026) and [MIDI extension verification](testing.md#midi-clip-launching-november-16-2026) distinguish functional synthetic-callback/stock-instrument PCM checks from physical or deadline qualification. See [supported scope](midi-clip-launching.md). An [experimental stretch prototype](realtime-launcher-stretching.md) now supports one audio loop at 48 kHz, 0.5–2 input/output rate, declared beats/downbeat, worker pre-roll and up to 30 seconds of printed pre-FX capture. Production go/no-go awaits audition. MIDI follows/toggle, gate/legato, native note-ID expression, ARA/frozen destinations, multi-slot/other-rate stretching and probabilistic follows remain follow-ups. Uninserted capture is session-only. Hardware/listening acceptance and 96 kHz/16-sample deadline qualification remain pending. |
| 15 | **Stock FX Rack — initial workflow implemented in development.** A normal FX slot provides nested serial/parallel containers, aligned branch latency, note/velocity/channel instrument layers, ten stock devices and eight assignable host-automatable macros. Graph Apply and live macro Set are undoable; projects, A/B and portable `.osrack` presets retain complete Rack documents. | Focused routing/sample, stable-instance, automation, state and browser evidence is recorded in [Rack qualification](testing.md#fx-rack-containers-layers-and-macros-november-12-2026). Structural apply requires stopped playback. Third-party/ARA/JSFX nesting, arbitrary child editor/preset state, monitor Rack editing and frequency crossovers remain follow-ups; hardware/listening acceptance remains open. |
| 16 | **Commands, menus and undo — initial workflow implemented in development.** Fixed File/View/Insert/Options/Help and Edit commands share registry checks; menus/palette retain the originating editor, show effective bindings and respect locks, content, transport and pending-history availability. Palette searches descriptions/keywords and follows rendered row order. Custom Actions connects a bounded arrangement-sequence editor to the palette, shortcuts and custom toolbars with one compound Undo and failure compensation. Parameterized recent/template/toolbar and fixed grid/theme commands use registry checks, including template identity through confirmation. Native history advances after completion; failures retain their position. Templates capture/replay real project/native state, preserve a recovery copy, remap layout routing and roll back rejected apply. | Focused history/template and browser evidence is recorded in [command qualification](testing.md#commands-menus-and-undo-november-12-2026). Saved history metadata is display-only. Template replacement is a document-history boundary: Undo restores the prior document; earlier callbacks and later resource Redo closures are retired. Custom sequences support 13 arrangement edits in the main window with stopped transport; arbitrary commands/scripts, nested sequences and cross-window execution remain outside this initial scope. Audio-to-MIDI creation/removal/Redo now await native acceptance and reject stale detection results. Manual/native WebView, third-party recall and hardware acceptance remain open. |
| 17 | **Project/media/track/group/FX management — initial workflow implemented in development.** File / palette opens the Project Manager with track/media/group/FX search, bulk track edits, folder/group navigation and floating native/built-in editor Focus/Close. Relinking validates source windows, updates sample rates, awaits native sync and provides one Undo with rollback. Collected audio copies/archives include retained sources with relative paths, collision-safe names and comp/warp identity rebasing. Cleanup uses the shared inventory, peak/NAM/IR protection and saved/stopped/no-live-history guards. Existing master FX reordering is preserved. | [Management qualification](testing.md#project-media-track-group-and-fx-management-november-12-2026) separates file/state invariants and mocked-browser checks from deferred manual/native-window/hardware/platform acceptance. Opaque plugin resources, NAM/IR collection and plugin installations require separate transfer; the manifest reports this limit. The November 16 independent-tab extension retains up to eight documents with separate project history/path/dirty/view/recovery and one active native graph, checked stopped switching/rollback and session recall. See [scope](independent-project-tabs.md) and [verification](testing.md#independent-project-tabs-november-16-2026). Simultaneous project playback, continuous session journalling, broader asset indexing and plugin-specific asset collection remain follow-ups. The November 16 local audio catalog is recorded separately. |
| 18 | **Accessibility, layout and onboarding — initial workflow implemented in development.** View / palette opens a keyboard-visible track/audio/MIDI navigator with panel focus handoff, folder reveal/Undo and MIDI editor entry. Shared forms expose names, required/error descriptions and loading/toggle state; dialog Space activates focused controls. Track/MIDI/Mixer resize handles support keyboard and pointer cancellation. Viewport-bounded modals, retained text/motion/comfortable-shell preferences and resumable task-based recording/import/MIDI guidance are connected; the existing profile-aware feature tour remains. | [Accessibility and onboarding qualification](testing.md#accessibility-layout-and-onboarding-november-12-2026) separates browser behavior/geometry and preference/state checks from deferred manual/native WebView and assistive-technology acceptance. This does not claim full canvas/native/plugin screen-reader editing or WCAG certification. Broader per-control remediation, fixed-pixel/plugin scaling and platform/AT qualification remain named follow-ups. |
| 19 | **Stock suite, instruments and starter content — initial extension implemented in development.** File / Help / palette opens a searchable Starter Library with twelve complete-state factory sounds for the existing Synth, Piano, Guitar and Drums, three original MIDI sessions and individual sound sketches. Learning steps travel in Project Notes; normal instrument presets/Compare, save/reopen, recovery and one document Undo/Redo are connected. Original MIDI and authored parameter tables are CC0-1.0; no external assets are needed. Existing Saturator and Reverb factory voices are retained. | [Stock-content qualification](testing.md#stock-suite-instruments-and-starter-content-november-12-2026) separates native recall/output invariants, project transactions and mocked-browser behavior/geometry from deferred exact-artifact listening, hardware and platform acceptance. The November 16 bounded extension adds optional-phrase insertion on new tracks in the current project with native-confirmed Undo/Redo and a local audio catalog with worker scans, search, favourites/tags and restart persistence; see [scope](library-expansion.md) and [verification](testing.md#library-expansion-november-16-2026). Isolated starter-instrument audition, broader indexed asset types and larger/sample-based packs remain follow-ups. |
| 20 | **AI alternatives, takes and history — initial workflow implemented in development.** File / View / palette and generation dialogs open project-linked attempts and candidates with names/notes/favorites, resolved seeds and reported runtime provenance. A/B audition, reusable cursor insertion, alternate-take attachment, original placement and same/new-seed generation are connected. Native insertion/Undo/Redo await acceptance; failed imports retain candidates. Saved history, interrupted-attempt recall, bounded project-scoped journal recovery and candidate/source media collection/relinking are connected. | [AI-history qualification](testing.md#ai-alternatives-takes-and-history-november-12-2026) separates state/transaction and native journal/media invariants from mocked-browser behavior/geometry. Live model inference, native WebView, hardware and listening remain unasserted. Initial scope is one request at a time; ranked batches, cross-project indexing, checkpoint hashing and synchronized/loudness-matched audition remain follow-ups. |
| 21 | **Arrangement-aware generation — initial workflow implemented in development.** AI tracks target the cursor, edit selection or named timeline section. Optional target-time tempo/meter/key/chord and section guidance uses supported model fields and prompts. Captured scope survives history/recovery; inpaint publishes only the selected generated interval, variation stays bounded and continuation begins at the source end. Overlap creates an alternative track; original audio remains intact. Insertion and Undo/Redo await native acceptance. | [Scope and limits](arrangement-generation.md) and [dated qualification](testing.md#arrangement-aware-generation-november-12-2026) distinguish deterministic timing/persistence from model adherence. Full arrangement-mix conditioning, generated tempo-map warping and destructive replacement are outside this increment. Model inference, native WebView, hardware and listening remain unasserted. |
| 22 | **Predictable local AI setup — initial workflow implemented in development.** Shared model/version-specific readiness separates device, runtime and files. Bounded serialized rechecks retire stale replies and retain unknown installer state on failures. Setup handoff, progress and terminal notices preserve Original/INT8; explicit cached/local-folder retry, confirmed cancellation, memory guidance/release/recheck and history recovery are connected to existing workers and native ownership. | [Scope and limits](local-ai-setup.md) and [dated qualification](testing.md#predictable-local-ai-setup-november-12-2026) separate state/UI/native contracts from real network, model and hardware acceptance, which remain unasserted. Broader speed/memory tuning stays in phase 1–8. |
| 23 | **Optional local assistant — initial scoped workflow implemented in development.** A separately managed local Ollama/GGUF model proposes at most eight organization edits from explicitly reviewed metadata for 1–8 tracks/16 clips. Rename tracks/clips, color tracks/clips and add markers/sections through existing commands after review, as one Undo batch. Fixed loopback access, supported-model checks, request/response bounds, shared AI ownership, cancel/recheck and project-scoped local recovery are connected. | [Supported contract and limits](local-assistant.md) and [dated qualification](testing.md#optional-local-assistant-november-12-2026) separate deterministic tests from unasserted real-model/hardware/native-window acceptance. No audio edits, arbitrary tools/scripts, autonomous actions or general chat parity are promised. Broader optimisation remains phase 1–8. |
| 24 | **Pitch editing completion and restoration — supported workflow implemented in development; research remains scoped separately.** Accepted monophonic notes/curves and committed scale/snap settings persist with clips; reopening refreshes source contour without replacing edits. Pending/error renders have explicit reapply/retry. Restore original audio is native-confirmed and undoable, including source offsets; A/B now switches real playback sources. Relinking/collection preserve valid session identities, while stale/transformed source windows are guarded. See [scope and limits](pitch-editing.md). | Deterministic recall, route, stale-job and native rejection checks; user audition remains deferred. The [bounded polyphonic research](polyphonic-pitch-research.md) ends with no production promotion; rendering/solo remain unsupported. Formant editing and dedicated repair processors are not claimed complete. Broader optimisation remains phase 1–8. |
| 25 | **Stem workflow — initial workflow implemented in development.** Request-owned separation continues outside the dialog; retained project results, native terminal journals, recheck/confirmed cancel and explicit restart/recovery are connected. View/palette opens history. Source/stem audition uses the captured interval; native-confirmed selected-set insertion preserves trim, gain/fades and unrelated source-track clips. Source/stem groups, later subset insertion, stable-ID stem replacement, scoped Undo/Redo and portable assets are connected. See [scope and limits](stem-workflow.md). | Deterministic transaction, source identity, native recovery and media checks are separate from simulated browser replies. New live-model, hardware, listening/recombination and platform acceptance remain unasserted. Audition is isolated and not loudness-matched; restart is not a sampling checkpoint. Broader optimisation remains phase 1–8. |
| 26 | **Interchange — initial audio AAF workflow implemented in development.** Review compositions, unsupported lanes and missing local media before mapping supported audio to new/existing tracks with one native-confirmed Undo/Redo command. Export snapshots consolidate visible audio to PCM24 with baked clip gain/fades/envelopes, embedded AAF, separate WAV media and a compatibility report in a new package. Stereo/overlaps become mono lanes; recipient L/R pan is manual. Owned off-thread adapter jobs support cancel/recheck and atomic publication. See [scope and inventory](session-interchange.md). | Real AAF fixtures, native consolidation/round-trip checks and simulated browser workflows are separate from recipient-DAW, listening and platform acceptance, which remain unasserted. No FX/routing/automation/MIDI/timecode or whole-project fidelity is promised. RPP/EDL helpers remain internal and unqualified. Broader review/optimisation remains phase 1–8. |
| 27 | **Lyrics, speech and vocal identity — initial workflow implemented in development.** Timed lyric/speech cues, SRT/LRC import, SRT export, playhead stamping/following and undoable handoff to lyrics-capable AI tracks are connected. Authorised vocal records retain rights/provenance/media; native-confirmed cue insertion trims without stretching. | [Scope](production-workflows.md). The [bounded stock-speech extension](speech-synthesis.md) now uses installed Windows Microsoft voices with saved-cue generation, persistent request history/recovery, explicit synthetic-source adoption and existing insertion/Undo/recall. The separately authorised experimental local Qwen3-TTS cloning continuation adds explicit synthesis permission, encrypted owned references/deletion and shared output provenance/Undo/recall for short speech, now with ten explicit output languages in the later P1.2 continuation. Human-reference audition and installed Windows acceptance remain open; conversion/alignment remain separate work. Recorded rights/provenance are user-supplied evidence; deadline qualification stays pending. |
| 28 | **Project versions and portable review — initial workflow implemented in development.** Named immutable local versions collect known media and complete project/plugin state. Document/track/clip compare, reviewed recovery-first restore and full-snapshot Undo/Redo are connected. Portable copies and project/base-scoped review files support explicit comment conflicts and resolution. | [Scope](production-workflows.md). 64 versions and 16 MiB project JSON; opaque plugin/NAM/IR dependencies transfer separately. The separate [local placement-session prototype](realtime-collaboration.md) adds a two-member TLS planning board with explicit reviewed native application, durable conflicts/Undo, roles and media transfer. Production cross-machine co-editing/service operations remain held; no live audio/project merge is claimed. Installed/hardware acceptance remains unasserted. |
| 29 | **Scoring/orchestral exchange — initial concert-pitch workflow implemented in development.** Bounded MusicXML import/export retains durations, voices, rests, ties, pickups, base meter and tempo directions. Score preview, Articulation Maps handoff and native-confirmed MIDI insertion/map choice use ordinary Undo/Redo. | [Scope](production-workflows.md). Unsupported repeats/transposition/grace/unpitched notes/changing meters reject before mutation. Engraving, MXL, expressive notation and recipient/library qualification remain outside the subset or unasserted. |
| 30 | **Video/broadcast delivery in development.** The legacy independent reference offers up to four still frames per second. Linked imports support separate picture and source-audio rows, timeline thumbnails, transport-following preview up to 30 fps, linked edits, crop, and edited-picture or compatible whole-picture-copy delivery with the DAW mix. Loudness and true-peak inspection produces a separate report. | See the [dubbing contract](video-dubbing-plan.md) and [current review](video-workflow-review.md). Frame-selection parity at mixed rates, physical A/V sync and installed video control acceptance are open. Certified broadcast and immersive/object delivery have separate requirements. |

### Subsequent phase — thorough review and performance (1–8)

The scoped initial workflows 9–30 are implemented in the development tree.
The initial cross-feature review and item 1's targeted callback work are
implemented, with [findings and measured limits](low-latency-review.md).
The device-free stress matrix still has deadline failures; physical monitored
recording, listening and release qualification remain open. Item 2's targeted
large-session UI review is also implemented, with measured scrolling and native
WebView qualification limits retained. Item 3's [streaming review](streaming-review.md)
adds source sharing, nonblocking priming, read retries, safe retirement and
waveform-cache limits. The November 14 follow-up adds bounded streaming admission
and active-time prefetch; sustained physical-storage qualification remains open. Item 4's [MIDI/CLAP review](midi-clap-review.md) adds consistent
sample-clock scheduling, declared port handling, bounded event/state streams,
note cleanup and guarded offline processing. Physical MIDI and vendor testing
remain open; CLAP tail reporting is addressed in item 7 below. Item 5's [device review](audio-device-review.md)
adds interruption recovery, cached hot-plug/status refresh, driver latency readback,
input-only capture and guarded draft/restart behavior. Real interface and platform
qualification remains open. Item 6's [automation review](automation-review.md)
aligns scalar/block/SDK point boundaries and records a prepared AutoJoin through
native Stop even when no frontend frame observed the join. The historical native
Preview timeout and vendor/loop qualification remain open. Item 7's
[export review](export-delivery-review.md) adds document-owned batch execution,
queue settings/path retention, safe filenames, CLAP tail reporting and deferred
runtime timing updates. Named output presets are now implemented in development.
The bounded metadata and durable-queue slices are implemented in development;
third-party parity and installed/hardware acceptance remain open. Item 8's [recovery/lifecycle review](recovery-lifecycle-review.md)
adds checked recovery/update publication, native-confirmed FX history, ordered
recovery discovery, update consent guards and terminal startup-state protection.
The scoped review pass 1–8 is complete in development; installed/cross-platform,
hardware, vendor and retained performance gates below remain open.
Optimisation must follow measured bottlenecks on representative
projects; preserve the dated evidence and unresolved limitations below.

The [follow-up review of all eight items](items-1-8-follow-up-review.md) found and
corrected additional FX-recovery compensation, completed-export reporting,
literal filename, CLAP construction-lifetime and export/freeze failure-cleanup
issues. The table below retains each item's original dated evidence; current
cross-item verification is in [Testing](testing.md#items-1-8-follow-up-review-november-13-2026).
Reviewed implementation does **not** mean the remaining qualification is complete.
The [96 kHz / 16-frame follow-up](low-latency-review.md#96-khz--16-frame-follow-up--november-13-2026)
removes callback display-name allocations and prioritizes the largest eligible
NAM chain. The original unbalanced case passes three new short matrix runs,
but longer instrumented traces still reproduce it; two whole-matrix runs also
fail other cases. Deadline acceptance remains **open**. Passing callback-return
timing does not count skipped work as delivered audio.

The subsequent [cold-start and shared-project investigation](low-latency-review.md#cold-start-and-shared-project-investigation--november-13-2026)
also removes redundant type discovery on native NAM-only chains and makes full
warmup callback misses part of qualification. The completed administrator trace
identified repeated coefficient installations in bypassed NAM EQ bands; those
are removed with exact output-parity coverage. All three latest ordinary matrix
runs have zero post-warmup callback misses but still fail cold/complete-work
acceptance. Native playback and recording in the shared project also produce
host overruns at 96 kHz/16 samples. A later recording check also exposed a FIFO
overflow and silent audio splicing; the recorder now warns and preserves a
contiguous accepted prefix. Transport and consumed-take replies survive slow
native finalization. The second administrator trace aligns graphics interrupts
with two late worker jobs, while cold serial misses remain separately unresolved.
Storage-pressure continuity remains open alongside the callback deadline.
Responsive scrolling and a valid WAV do not close either gate.

The [quiet-system qualification repeat](low-latency-review.md#quiet-system-qualification-repeat--november-14-2026)
is complete after the user paused competing tests. That unchanged-binary repeat
still missed both 12-track serial first calls; focused traces also retained
helper stalls, an expired batch before any job started and zero-page-fault
cache-pressure overruns. The background tests were not the sole cause.
The subsequent [host and recording work](low-latency-review.md#host-bypass-history-and-recording-journals--november-14-2026)
replaces sample-wise fully-wet bypass-history writes with exact channel spans,
reuses the immutable native-NAM type classification and separates recording
recovery checkpoints from the PCM disk consumer. These changes do not establish
the deadline target. Cold state access, pre-dispatch cost, worker scheduling,
physical storage and the wider qualification backlog remain open.

**Latest follow-up:** recording checkpoint failures now retain recovery discovery
through shutdown, and an audible 130-second software capture passes complete PCM
comparison. Named render output presets are implemented and checked in the browser.
The final deadline repeat still fails and overlaps renewed external test activity;
on November 14 the user requested that deadline qualification remain pending.
Do not repeat timing runs until a controlled measurement window is available.

**Recording lifecycle follow-up:** take file/buffer preparation, WAV draining and
MIDI sorting/export now run off the interface thread. Start publication rejects
stale transport/device/track requests; Stop detaches capture immediately and
waits asynchronously for finalized takes. Loop replacement retains the current
take while preparation runs. Automation Stop capture remains immediate and its
completion joins file finalization. Shutdown finishes owned work before recorder
destruction. Physical storage, native scrolling/recording, hardware and listening
acceptance remain pending; no deadline run was requested for this follow-up.

**Storage-pressure follow-up:** the recording reserve now holds four seconds at
the actual sample rate, admitted under a 512 MiB PCM budget shared by prepared,
active and draining writers. Disk service batches stay bounded as reserves grow;
due checkpoints wait for the PCM backlog to fall. The production input sample
clock now stops a take before post-gap audio can be appended, and take generations
reject stale callbacks during start/loop publication. Input gaps receive their
own warning and recovery reason. See [scope and evidence](low-latency-review.md#recording-storage-pressure-and-continuity--november-14-2026).
Final Debug/Release native checks and a 130-second software capture pass; all
6,240,000 frames are retained within PCM16 precision while 2,790 live waveform
queries remain valid. [Dated verification](testing.md#recording-storage-pressure-and-continuity-november-14-2026)
separates these contracts from the physical destination, native scrolling and
pending audio deadline, which remain unqualified.

**Streaming memory/read-ahead follow-up:** 128 MiB PCM admission now covers
prepared, published and retiring readers, with active/upcoming-source prefetch,
automatic reload, bounded preparation/read-ahead lanes and a capacity warning.
All 63 streaming checks pass in three Release runs and one Debug run; export,
recovery, preview, build and warning-browser checks also pass. See
[dated verification](testing.md#streaming-memory-and-read-ahead-follow-up-november-14-2026).
Sustained physical storage, native interaction and listening remain unqualified;
the separate deadline gate stays pending.

### Remaining work after the items 1-8 follow-up review

P0 means an unresolved correctness/capacity acceptance gate; P1 means the next
bounded engineering or platform qualification increment; P2 means broader
capability expansion. Work in the following order, retaining separate evidence
for synthetic contracts, timing, physical execution and user listening.

| Priority / items | Pending work and planned approach | Why / completion evidence |
| --- | --- | --- |
| **P0 · 1** | Cold/cache-sensitive host work, pre-dispatch cost and worker/callback scheduling remain unresolved. History-span copying and repeated native type-discovery removal are implemented with exact-output checks. The [December 12 follow-up](audio-and-speech-qualification.md#december-12-follow-up) includes four-track synthetic monitoring, 4× Drive, recording, playback and meter polling on the Audient. Deadline qualification remains open. Preserve full-work accounting and qualify loaded models/IRs and four monitored recording NAM tracks at 16 samples; keep 8 samples deferred. | Final Release signal contracts pass, but all ordinary complete-work deadline gates fail. The repeat after the game closed records balanced/unbalanced 12-track first calls of 187.7–217.8 / 213.5–259.1 us against 166.7 us, with 4/1/1 executor misses and 129 quarantined callbacks in run 2. External Python/browser tests had restarted by the post-run CPU sample, so this is not a controlled speed comparison. The preceding quiet-system failures remain relevant; no speed gain or capacity acceptance is claimed. See [current evidence](low-latency-review.md#host-bypass-history-and-recording-journals--november-14-2026). |
| **P0 · 1/3 recording** | Qualify repeated sustained hardware capture in the user's destination while scrolling/zooming, including actual write/flush pressure, first/final-block delivery and loop boundaries. The [December 16 band check](band-session-2026-12-16.md) found a 6.016-second stereo write. Small batches try a 16-second reserve within 32 MiB, with a four-second fallback and an overall 512 MiB PCM budget. Disk visits remain bounded and input-clock guards remain active. Preparation/finalization run on an owned queue; separate recovery publication, completed-take barriers and joined shutdown are retained. Longer stalls, insufficient sustained throughput and remaining device/editor/control-side costs still need acceptance. | Held write and flush tests retain ten seconds of two-track input. Earlier 3.25-second tests remain documented. Overflow and a forced input gap preserve a contiguous recoverable prefix, and stale callbacks cannot enter a replacement take. The final 130-second software capture retains all 6,240,000 frames within PCM16 precision with 2,790 valid waveform queries and zero lock misses/overflow/write failures. See [storage verification](testing.md#recording-storage-pressure-and-continuity-november-14-2026) and [lifecycle follow-up](low-latency-review.md#recording-preparation-and-finalization--november-14-2026). This does not erase the earlier shared-project loss of 410,160 frames over 12.9445 seconds. Physical continuity, native interaction latency and the separate deadline gate remain open. Do not infer continuity from clip/file duration agreement. |
| **P0 · 6, 7** | Reproduce the October 6 native played-guitar Preview timeout and the authorized AmpliTube cold/repeated-export mismatch. Trace route/state/publication before changing DSP; retain exact artifacts for audition. | The new synthetic state/cleanup tests do not close either known failure. Require native completion, consistent source/route evidence and user acceptance of the exact output. |
| **P1 · 3** | Qualify the implemented 128 MiB streaming PCM admission policy, active/upcoming-source prefetch, deferred-source retry and bounded worker lanes on representative local-media sessions, including seeks, loops and simultaneous recording. **Deferred from the current release work at the user's November 16 request:** network/removable media and extreme storage/working-set qualification. Preserve these as later follow-ups; ordinary local-media playback and physical recording continuity remain in scope. | Prepared, published and retiring pages share a hard budget; independent cursor metadata survives eviction and capacity pressure is visible. Decoder-private scratch and other engines are outside this PCM limit. Physical throughput, simultaneous blocked lanes, safe OS/codec cancellation and native interaction/listening remain open. See [streaming follow-up](streaming-review.md#bounded-streaming-admission-and-read-ahead--november-14-2026). |
| **P1 · 2** | Mixed-session fixes include unchanged-launcher publication suppression, stable mounted control selections, boundary/empty-track-selection checks that avoid temporary arrays/maps, batched clip decoration, compact peaks/geometry, pointer hit queries and bounded MIDI previews. Remaining targets include waveform/MIDI projection, React/store and Konva text/interactive-node costs, active launcher/capture workloads, larger MIDI clips and changing working sets. Longer WebView/GPU process residency and full native graphs remain open. | The fixed comparison sampled about 13% / 18% fewer allocated bytes on first / second passes. All 77 assertions across six packaged runs and 3,801 frontend tests passed. The final Windows candidate passed all 21 endurance checks over 120.14 minutes, 99,459 positions and six project retirements. Derived caches emptied every time. Retired JavaScript heap was 16.05–17.16 MB and combined process private bytes rose 114.29 MB from first to last retirement. Physical audio, other platforms, universal 60 fps and deadline qualification remain open. [Fixed comparison](testing.md#selectors-launcher-synchronization-and-konva-november-15-2026) · [Two-hour measurements and data](large-session-performance.md#two-hour-windows-candidate-endurance-november-18-2026) |
| **P1 · 4, 5, 6** | Qualify physical MIDI timing/cleanup, hot-plug/exclusive-device recovery, vendor panels, loopback and long recording. Exercise automation with vendor editors, physical controls and suspended-interface loop/recording passes. | Synthetic device and event tests cannot demonstrate these integrations. Preserve recorded frames, exact note boundaries, safe restart and automation Undo/recall. Buffer choices at another sample rate remain unverified until applied. |
| **P1 · 8** | Qualify installed old-to-new direct and Store update routes, large existing profiles, Release main/detached WebView boot-ready and close/reopen; run macOS/Linux lifecycle, permissions, journals and rollback cases. | Windows Debug and headless startup contracts do not prove installed Release readiness or cross-platform teardown. Require supported-platform evidence and visible ready windows; retain upgrade consent/signature gates. |
| **P1 · 7** | Named output presets are implemented: save/recall/reapply, confirmed replacement/deletion, bounded profile persistence and invalid-library recovery. The bounded opt-in metadata slice is now implemented for WAV/MP3/Ogg; durable jobs now capture project/media/FX identities, retain interrupted state and provide Retry/Cancel. Queue primary/secondary formats share a float master. | Preset/export tests and browser save/reload/replacement/deletion, focus and 480/900/1440-pixel layouts pass. Presets preserve the current project source, paths, selections and range. Durable queues use captured stopped graphs and restore the active document/history; manual secondary output still renders again. Native/container metadata round trips and tagged/control audio parity pass. See [queue scope/limits](durable-render-queues.md); installed/vendor/hardware acceptance remains open. |
| **P2 · 4, 6, 8** | Scope native note-ID expression, MIDI 2/multi-port routing, finer fallback-FX automation and broader vendor isolation independently. | These need explicit supported protocols, migration/recall and vendor/platform qualification; current MIDI baking, block-rate fallback and in-process exception barriers do not imply full support. |

### Dated per-item review evidence

| ID | Review and planned improvement | Why / acceptance |
| --- | --- | --- |
| 1 | **Review and targeted fixes in development; capacity qualification open.** [Review](low-latency-review.md) covers feature publication/Undo fixes, bounded playback scratch, prepared pitch audition, active-span clearing and multicore ownership/routing/recording. A repeatable headless Release matrix reports callback percentiles, misses and isolated longest-track costs. | Three final runs pass playback contracts but fail the complete-work deadline gate in nine scenario/run combinations at 96 kHz. Physical monitored recording and loaded NAM/model capacity remain open; evaluate worst-case deadlines and recorded continuity, not average CPU. The existing four-NAM/16-frame target is not established by this lightweight device-free matrix. |
| 2 | **Targeted fixes and the two-hour Windows mixed-session endurance check are complete. Broader capacity qualification remains open.** Work covers pointer-demand hit queries, command availability, visible meters, compact waveform storage/geometry, bounded MIDI previews, stable control selections, launcher publication identity and batched clip decoration. [Review](large-session-performance.md) | The November 15 tests measured about 13% / 18% less sampled allocation traffic in the first / second packaged passes, with 3,801 frontend tests passing. On November 18 the final Windows candidate passed the two-hour test with native peaks and the audio device closed. Remaining areas include WebView GPU residency, waveform/MIDI projection, React/store and Konva costs, native audio while scrolling, and broader capacity and platform testing. Deadline qualification remains deferred. [November 15 comparison](large-session-performance.md#selectors-launcher-synchronization-and-konva--november-15-2026) · [November 18 measurements and data](large-session-performance.md#two-hour-windows-candidate-endurance-november-18-2026) |
| 3 | **Review and targeted fixes in development; physical capacity qualification open.** [Review](streaming-review.md) retains shared decoded sources, bounded source reads, retry/EOF scheduling and waveform LRU limits. The November 14 follow-up replaces the soft reader target with 128 MiB PCM admission, active-time prefetch, automatic reload, bounded worker lanes and an overload warning. | The original November 13 evidence remains dated below; the [new follow-up](streaming-review.md#bounded-streaming-admission-and-read-ahead--november-14-2026) records memory accounting, distant-source recovery and stalled-reader contracts. Cold/physical storage, native application behavior and listening remain unqualified. Missing or concealed source audio is not successful delivery. |
| 4 | **Review and targeted fixes in development; hardware/vendor qualification open.** [Review](midi-clap-review.md) covers sample-clock scheduling/chase, declared audio/note ports, nonduplicating MIDI/SysEx output, bounded overflow recovery, reset/render mode, state capture/restore, mute/solo cleanup and offline input isolation/failure handling. | All 63 review assertions pass in three Release runs and one Debug run; nine existing MIDI/CLAP cases, 436 export checks, 51 streaming checks and 38 preview checks pass. Synthetic sample-edge parity is tested at 44.1/48/96 kHz with unequal block partitions. Native note-ID expression, MIDI 2, multi-port MIDI routing, physical timing and listening remain open; automatic CLAP tails are addressed in item 7; see [dated evidence](testing.md#midi-and-clap-timing-routing-state-and-offline-parity-november-13-2026). |
| 5 | **Review and targeted fixes in development; hardware/platform qualification open.** [Review](audio-device-review.md) covers cached device-list/status updates, stale-draft protection, rate-preserving restart, explicit fault recovery, observed-rate capability labeling, separate driver latency, input-only capture and recording interruption finalization. | All 68 native assertions pass in three Release runs and one Debug run; 3,705 frontend tests, 16 browser checks and related MIDI/streaming/export checks pass. Simulated errors/restarts retain original-rate WAV frames and finalize once. Physical unplug/replug, exclusive access, vendor panels, measured loopback, sustained recording and listening remain unasserted. Another rate's buffer sizes remain unverified until Apply; see [dated evidence](testing.md#audio-device-latency-and-recording-interruption-november-13-2026). |
| 6 | **Review and targeted fixes in development; native/vendor qualification open.** [Review](automation-review.md) covers capture ownership, Read/Write/Trim, Preview/Punch/AutoJoin, one-sample point/hold boundaries and callback/export agreement. AutoJoin Stop now records an interval missed by frontend frames as one undoable pass; dialog Close works from automation controls. | All 90 native assertions pass in three Release runs and one Debug run; 3,710 frontend tests, ten browser checks and related MIDI/export checks pass. Simulated queued Preview changes complete during processing. Volume/Trim callback/export samples agree at 44.1/48/96 kHz with unequal blocks. The October 6 native played-guitar Preview timeout remains unresolved; vendor audio, native WebView, suspended-UI loop passes and physical controls remain unasserted. Ordinary fallback FX still use block-rate parameter delivery. |
| 7 | **Review and targeted fixes in development; delivery/vendor qualification open.** [Review](export-delivery-review.md) covers selected audio-item/format/cleanup paths, shared manual/queue ownership, copied settings, stale-project rejection, collision-safe filenames, saved-output reporting, CLAP finite/infinite tails and runtime timing notifications. | 77 native MIDI/CLAP assertions pass in three Release runs and one Debug run; 438 native export checks and 3,723 frontend tests pass. Named output presets now have a November 14 follow-up; the bounded metadata slice has a November 16 follow-up; the bounded durable queue has a November 16 follow-up, while vendor cold/repeated parity remains open. Manual secondary output is another render pass; durable queues share a master. Native WebView, hardware and listening remain unasserted; see [dated evidence](testing.md#export-delivery-queue-and-plugin-timing-november-13-2026). |
| 8 | **Review and targeted fixes in development; installed/platform qualification open.** [Review](recovery-lifecycle-review.md) covers project/work recovery, native-confirmed FX Undo/Redo, ordered recovery UI, strict JSON/fallback generations, atomic updater state, update consent and terminal startup transitions. Existing fault containment, scan isolation, signed updates and deferred browser teardown are retained. | 491 Release and 492 Debug runtime assertions pass, with 14 Release crash/recovery fixture invocations, 22 signed-updater and 17 simulated Store checks. Browser recovery checks pass at 1440/900/480 px. Installed old-to-new upgrades, visible native WebViews, macOS/Linux execution, actual vendor faults, hardware and listening remain unasserted; see [dated evidence](testing.md#recovery-plugin-faults-startup-and-update-lifecycle-november-13-2026). |

## Retained qualification backlog — phase 1–8 and release gates

- Qualify the implemented built-in suite editor and Convolution changes using the
  [editor maintenance and qualification gates](free-plugins.md#editor-maintenance-and-qualification).
  Design 03 is implemented in the working tree; review and qualification remain
  in progress. Verify Find-to-control navigation, primary controls in compact
  windows, useful wide overviews, exact adjustment and complete-state comparison.
  Retain every native parameter, contextual machine control, IR/MIDI/routing
  workflow and original automation identity. Qualify responsive geometry,
  Release callback cost and effect-specific audio laws separately; neither a
  screenshot nor a parameter inventory proves sound, CPU headroom or completion.
- Qualify the development-tree [standalone plugin changes](free-plugins.md)
  through exact-artifact listening, live audio/MIDI devices and supported
  platforms. [Retained evidence](testing.md#retained-audio-qualification-and-limits)
  includes Shimmer and Pitch Correct callback-deadline failures at demanding
  rates/buffers/instance counts and Original/Spread transition limits. Earlier
  continuing-input Infinite Hold saturation is retained as a reproduced
  baseline; the subsequent implementation passes all 16 bounded headroom
  fixtures on the final Release build. Indefinite accumulation and listening
  acceptance remain unasserted. Deterministic passes do not close the separate
  performance, device or listening limits.
- Complete release qualification for the NAM Rack and optional TONE3000
  workflow, including multi-capture selection, Guitar/Bass profiles, project and
  preset recovery, accessibility, and real-interface listening tests.
- Qualify Octaver Fuzz as part of the complete guitar rig: preserve independent
  octave tracking, raw clean blend and old-state fuzz-off recall; verify the
  shared interface calibration convention, then audition the expanded
  Octave/Fuzz/Drive/Distortion matrix through explicitly identified NAM amp and
  cabinet fixtures at conservative and stress settings. The working-tree
  531-case full-chain matrix passes structural checks; this is not listening
  acceptance. Keep exact native
  before/after float WAVs and resource/source hashes. The
  [October 23 Swollen Pickle reference review](testing.md#swollen-pickle-reference-fuzz-review-october-23-2026)
  implements moderate-gain refinement, an integrated Clean control and numerical
  corrections in downstream Distortion/Saturator; exact-artifact listening is
  still required. Use the
  [artist research and scope](nam-rack.md#full-rig-fuzz-qualification-october-18-2026)
  to guide one audible change at a time after baseline capture; no commercial
  replica or preferred tone is established by measurements. Follow the
  [NAM CPU and interaction contract](nam-rack.md#cpu-and-pedal-interaction-contract)
  for implemented sample-boundary Octaver retirement and coefficient caching,
  remaining two-Rack deadline limits, both recovered bass-preset scenarios and
  broader pedal coverage. The Audient 8-to-16 buffer transaction has passed a
  silent hardware test; that does not qualify a loaded two-track session.
  Qualify the implemented [multicore track executor](nam-rack.md#four-track-live-monitoring-acceptance-target)
  and address measured longest-track and wakeup bottlenecks. Persistent helpers
  scale with physical cores; isolated native-NAM audio tracks can run in
  parallel while hosted, MIDI/ARA and routed tracks retain serial processing.
  The conservative eligibility gate adds no device buffering. The required target is four recording,
  monitored NAM Racks at 16 samples and 4x Drive oversampling; 8 samples is a
  separate stretch target. For PR #36, the user accepted the measured 8-sample
  contention failure as non-blocking on 5 November 2026; further work on that
  stretch target is deferred. Recorded failures and recording-safety checks remain
  unchanged. Bounded Release probes show lower average callback
  costs, but four- and twelve-track cases still report missed or skipped work. The target
  remains **not met**; bounded ownership/recording tests and a low average CPU
  meter do not close the live deadline, recording-duration or listening gates.
  Keep measured results and exact test scope in
  [multicore qualification](testing.md#multicore-nam-live-qualification-october-23-2026).
- Keep Windows, macOS, and Linux installation, startup, updates, and optional AI Tools
  setup reliable on clean systems.
- Extend [ACE Music V1 Flash qualification](ace-music-flash.md) to additional
  Linux and Apple silicon hardware, a managed Windows GPU installation and
  coexistence with the separate ACE Music desktop app. The EVO X2 passed a
  fresh download in an isolated profile, a short instrumental and a full
  187-second vocal song with ROCm 7.2 and CPU decoding. Check longer songs
  and other driver versions separately.
  Windows tests used real local weights and a separate HTTP fixture for
  external ownership. Keep XL Turbo as the default pending matched listening and timing
  comparisons. Check the model terms and linked credit on each distribution
  surface before release.
- Preserve old projects and presets while strengthening audio-thread safety,
  deterministic state migration, and failure recovery.
- Implement and qualify the [AI memory, speed and hardware plan](runtime-dependency-contract.md#ai-optimization-implementation-plan-november-6-2026).
  Current results and retained failures are in the [November qualification
  report](ai-optimization-qualification-2026-11-06.md). Windows/Linux decoder
  checks, native rolling cancellation, full-song CUDA parity and the opt-in
  gfx1151 FP16/AOTriton recipe pass their recorded gates. Automatic ACE-Step disk
  placement and compiled generation pass repeated 30/60-second worker tests;
  the Linux gfx1151/MIOpen startup recipe passed three fresh-worker source
  workflow sequences and its paired audition, and is available as a local opt-in.
  Stable Audio optional compiler setup now stages a separate runtime and validates
  real compiled forwards before activation; its paired preview passed audition.
  Broader hardware coverage remains open.
    Windows and Linux offer to check installed stem runtimes before opening the
    DAW after an update. Users can also request maintenance in AI Tools Setup.
    Maintenance validates the replacement on
    the expected accelerator and keeps downloaded models and CPU-only choices.
    Qualification covers recording-session exclusion and runtime migration.
    Hardware coverage is documented in the qualification report.
  The new TorchAO INT8 Stable Audio preview failed audition and is blocked.
  Continue optional attention-package and platform qualification. MiniMax measures actual input tokens, exposes
  selected precision, and stops unqualified INT8 requests before silently
  loading unquantized weights. Automatic now separates MiniMax loading headroom
  from inference placement, stages components through disk when host memory is
  limited, and rebuilds every placement for larger duration or lyrics-token
  budgets. Original Windows CUDA 30-second generation, Linux ROCm normal
  30/60-second and structured 300-second-maximum requests passed; the latter
  ended normally at 125.56 seconds. The separate EOS-suppressed full 300-second
  capacity run passed all phases, exact output geometry and process retirement
  on the 128 GiB Linux host. Native Windows all-model warm reuse, resident/offload changes,
  exclusive generation/separation ownership and worker retirement passed nine
  requests. Linux ACE-Step 30/60/30 and Stable Audio 30/300/30 automatic sequences
  also passed. These results do not promote the old INT8 calibration or qualify
  every hardware family. The user's earlier short-sample INT8 audition remains
  recorded. See the November report for exact runtime and audio-quality scope.
  See the [December 16 model checks](model-qualification-2026-12-16.md) for
  Original ACE-Step and Stable Audio on the 16 GiB Mac, six-stem parity,
  Windows speech measurements and outstanding listening and load tests.
  On a 16 GiB Mac, [MiniMax Metal testing](../tests/issue41_macos/minimax-metal.md)
  produced two five-second takes in 251.165 s in one isolated batch.
  Both matched the separate Metal controls. Lossless encoding and shared
  reads reduced staged traffic from 1,028.20 GB across two workers to
  393.33 GB for the pair. Seed 123 alone took 209.005 s, down from
  218.566 s. A second independent take reusing the verified weight files
  took 174.336 s. Neither seed delivered both sung lines. Repeated
  language reads and stops under competing GPU load remain open.
  Both speculative draft policies matched just one complete frame in
  124 attempts. Before enabling this path in the app, qualify multiple
  seeds, a full sung verse with vocal onset, longer overlapping windows,
  playback under SSD load, cancellation and reuse. Installer validation,
  preflight and generation would all need the same bounded loading policy.
  Both generation dialogs now expose request-specific memory estimates and
  available hardware headroom. Full-song ACE-Step and Stable Audio timings,
  bounded SAME decoding, and remaining listening/precision limits are recorded
  in [September 13 qualification](ai-generation-qualification-2026-09-13.md).
  Investigate the observed PCIe Gen 1 host link; the GPU is directly installed
  in the motherboard's top slot. Other hardware qualification remains pending.

## Retained foundation and release-review notes

- Qualify the [automation contracts](automation-host-review.md) across platforms, vendor
  CLAP editors and physical vendor controls. Target routes, Safe, Touch return, range
  tools, realtime volume/send Trim, Preview/Capture/range Commit, realtime
  Punch/AutoJoin, write-to-start/end, manual/after-pass/on-exit Trim coalescing,
  Cross-Over/Touch-Latch, unavailable-FX recovery and dynamic JSFX/CLAP metadata
  handling are implemented in the development tree. Native/isolated VST3 and CLAP SDK
  offsets are retained where supplied; ordinary GUI timing remains estimated. The latest
  native Punch/AutoJoin writing run timed out after entering Preview; earlier gain
  checks do not clear that failure. The November 13 simulated queued-Preview and
  processing fixture passes, but does not reproduce the hardware/native WebView
  environment. Preserve native/UI responsiveness evidence before repeating that run.
  Wider physical-control, suspended-UI loop/recording and
  cross-platform qualification remains pending.
- Resolve the installed AmpliTube 5 cold-instance offline-export discrepancy.
  Host-exposed parameters now survive export, but the first guitar render still differs
  from subsequent renders; passing native parameter checks do not establish render
  parity.
- Qualify project-read recovery under longer sessions. Concurrent chunked reads now
  serialize their snapshot lifetime and failed reads report explicit native errors
  before project replacement. The original intermittent copied-project restore failure
  remains unconfirmed despite passing subsequent native frontend runs.
- Qualify the implemented [built-in plugin suite](free-plugins.md), including
  exact-artifact listening, reference calibration, extreme controls and real
  device/Release/multi-DPI behavior. The guide retains named extension decisions
  for EQ, dynamics, Delay, alignment, pitch and instruments. Drum auxiliary sends,
  four-output convolution, prepared EQ MIDI recall, continuous alignment and the
  approved editors are implemented; they are not outstanding feature work.
- Complete [audio-device capability work](runtime-hardening.md#audio-device-configuration):
  rate-specific queries/hot-plug generations, explicit I/O masks, format/latency
  display, project-rate override and advanced scheduling/format controls.
- Qualify [native pitch ownership and workstation workflows](runtime-hardening.md#detached-pitch-session-ownership)
  across installed Windows, macOS and Linux. Complete real monitor/DPI transitions,
  sustained microphone capture, device loss/permissions and independent-clock
  measurements using the [acceptance matrix](testing.md#desktop-and-recording-acceptance).
- Finish the remaining MIDI playback, routing, note-lifecycle, hardware-output,
  and plug-in-generated MIDI workflows across live playback and offline render.
- Bring CLAP instrument/event handling and state restoration to the same
  product standard as the reference VST3 path.
- Extend the fixed-command registry parity from item 16 to remaining
  parameterized/custom-action surfaces, preserving editor context and undo.
- Extend the [item 7 export review](export-delivery-review.md): named presets
  and the bounded metadata slice are implemented in development.
  Bounded durable snapshots and retry/cancel are now implemented in development;
  see [scope](durable-render-queues.md). Background graphs, wider resource portability
  and installed vendor acceptance remain follow-ups.
  Qualify actual vendor cold/repeated output and installed codecs;
  retain passing source/format/cleanup fixtures without treating them as proof
  of third-party audio parity.
- Item 17 now also retains independent project-tab documents:
  native graphs and histories now have the bounded single-active-graph workflow
  described above. Simultaneous project playback, continuous session journalling,
  richer content indexing and plugin-specific asset collection remain follow-ups.
  Qualify the current manager separately.

## Longer-term directions

- [Camera recording with DAW audio](camera-recording-plan.md). Plan one
  Windows camera or capture device with the existing audio recorder, isolated
  picture capture and encoding, a shared take clock, and the linked-video
  edit/export path. Qualify audio continuity, camera failure recovery and
  physical sync together.

- An optional local DAW assistant that selects a model appropriate for the
  user's hardware, keeps project context local and bounded, previews every
  mutating action, and uses OpenStudio's normal undo-aware commands.
- Wider hybrid-precision processing where it produces measurable value without
  compromising plug-in compatibility or the default float32 workflow.
- More portable tone/library workflows, including cross-device metadata and
  safe shared-asset management.
- Future pitch-rendering or restoration research when a materially stronger,
  testable approach becomes available.
- A native extension SDK if demand justifies a stable ABI and long-term
  compatibility commitment; Lua and JSFX remain the supported extension paths
  today.

## Product guardrails

- OpenStudio will not bundle third-party NAM captures or cabinet IRs without
  clear redistribution permission.
- Automated measurements will not be presented as proof of subjective tone,
  naturalness, or commercial-product parity.
- Experimental controls will not be exposed as working product features before
  their complete signal path, persistence, and tests exist.
- Retired NAM Rack controls and misleading decorative routing will not return
  without a new product decision and full QA.
