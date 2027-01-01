# Time signatures, clip layers and instrument controls

28 December 2026 · Private editor and Android build `c439e05` on `codex/web-mobile-platform`. The [previous checkpoint](instruments-and-routing.md) covers effects, routing and MIDI. The public site and the restricted sign-in pilot have separate release cycles.

## Open the example

On the development machine, the private packages live under `/Volumes/External/Developer/Builds/OpenStudio/`. The [work log](work-log.md) records fixes, evidence and earlier builds.

| File | Purpose |
|---|---|
| `Android/c439e05/OpenStudio-Android-pilot-c439e05.apk` | Debug Android package, including the existing private account configuration |
| `Web/c439e05/OpenStudio-Web-preview-c439e05.zip` | Static application for an isolated local preview with the Studio headers and service worker |
| `Web/c439e05/OpenStudio-editor-review-c439e05.html` | Standalone offline gallery with eight phone and wide-screen comparisons from development |
| `Web/c439e05/OpenStudio-Controls-c439e05.zip` | Editable 3.5-second test project, one sustained test pitch and a crossfaded copy |

Use **Session options → Open Studio ZIP** on the *Controls* file, keeping the ZIP intact. The first bar is 4/4 at 120 BPM. The copy starts at 1.5 seconds. The half-second crossfade ends as the 7/8 section starts. Select the yellow change at 2 seconds and inspect the 2+2+3 accent pattern. Select a clip and open **More edits → Edit pattern → Basic Synth → Matrix**. Macro 1 controls oscillator blend. Its value is 0.42 and its route amount is 0.5. The monitor click stays out of a stereo export.

## Workflow changes

- **[Time signatures](../../frontend/web/metronome/README.md#time-signatures)**. Choose the starting meter and up to 256 changes. Each change starts a fresh bar, even when the previous bar is incomplete. The grid, Warp snapping and swing, ruler, transport, click scheduler and print share section boundaries. Tempo alone keeps the existing phase. Audio stays in absolute time. Regenerate earlier print tracks to update them.
- **[Clip layers](track-layers.md)**. Use **Clip properties → Audio edit → Track layers** or enable **Allow clip overlaps** on a channel. Move or copy into a shared channel. Pair facing fades as part of placement, or mix up to four simultaneous clips without fades. One Undo covers the placement and fades. A fifth simultaneous clip is refused. Existing tracks retain collision checks until explicitly layered. The editor keeps the clips independently selectable, sums before inserts and uses the same path for rendering.
- **[Instruments](patch-matrix.md)**. Audition the previous patch or current draft from keys and pads. Use preview velocity, octave and a local library of 64 saved sounds per family. Basic Synth has four macros and eight modulation slots, with 11 sources and 27 destinations. Applied edits use pattern history and saving the track uses the project history. Unapplied drafts and the device library stay out of sync.
- **[MIDI Learn](midi-learn.md#relative-encoders)**. Learn four common relative CC formats, direction, sensitivity and optional hardware acceleration. Absolute pickup and momentary button controls are still available. The Android USB adapter and qualified web inputs use the same mixer mappings.
- **Playback output**. Under **Input monitoring & latency**, use **Find outputs** and choose an output where supported. Some browsers also offer **Choose output…**. The editor checks the requested device before connecting playback and previews. Denial leaves the prior choice. Changing output resets monitoring and latency calibration. After a disconnect, pause and reconnect or explicitly choose **System default**. Unsupported browsers use system routing. The window owns device labels and IDs. They are excluded from saved sessions. See the [output adapter](../../frontend/web/live/output.ts) and the browser references for [routing](https://developer.mozilla.org/en-US/docs/Web/API/AudioContext/setSinkId), [permission](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/selectAudioOutput) and [route changes](https://developer.mozilla.org/en-US/docs/Web/API/AudioContext/sinkchange_event).
- **[Local note-range separation](../../frontend/web/transcribe/README.md#separate-a-note-range-locally)**. Select a passage of up to three minutes. The bundled Basic Pitch model supplies note boundaries. A stereo-linked mask separates the chosen note range and harmonics from the remainder. Review both parts and insert selected tracks in one reversible edit. This method can retain other instruments with coincident frequencies.
- **[Private review](../../frontend/web/collaboration/README.md)**. Navigate comments by project time, loop the selected passage and switch between the current and proposed mix while playback continues. Review remains opt-in. No additional server or public room was enabled.

## Transfer and backwards compatibility

Keep a new **Editable project · ZIP** alongside the old project. Older readers can reject layer, meter and matrix settings. The example is tested by [section transfer](../../frontend/web/e2e/section-transfer.spec.ts).

| Transfer | What survives |
|---|---|
| Studio ZIP and the synchronized project | Meter changes, per-section accents, clip layers, fades, applied patch controls and source audio |
| MIDI file | Tempo and meter events and editable notes. Simultaneous pitched layers get distinct parts. MIDI omits custom click accents, synth recipes and mixer processing. The export limit is 15 pitched parts and 63 total. |
| Desktop arrangement | Initial signature, tempo map and audio clips with their timing. Instruments and clip processing travel as audio. Portable channel inserts, sends, complete master and later signatures stay in Studio. Use a rendered mix for listening. |

**Import song** adopts the file's clock in an empty project. Populated projects keep their conductor. A pair of conflicting signatures on the same MIDI tick is rejected before rendering. Instrument patterns keep their sixteenth-note step lengths. The piano roll uses the meter at the clip start or insertion point. Printed material does not change length as meters change.

## Remaining work

1. Qualify real Android phone and tablet audio, USB controllers, Bluetooth and wired device changes, background recovery and storage. Test iPhone and iPad in Safari and installed mode. Verify latency and listen to the exact delivered renders. Browser and emulator checks cannot establish these properties.
2. MIDI output, clock synchronization, motor feedback, MPE, per-channel hardware output buses and full desktop plug-in hosting remain outside this build. The portable engine supports specific instrument families and the supported NAM paths.
3. The [offline model check](../../tools/platform/stem-handoff.md#check-an-installed-model-before-sending-audio) still requires authorized BS-RoFormer SW and DeFormer checkpoints and runtimes. DeFormer also requires its pinned inference source and eligible noncommercial use. ACE-Step and full on-device six-stem processing remain unqualified. No automatic cloud substitution.
4. Recheck actual provider consent and expiry with separate devices and a sustained seven-day trial. Simultaneous project-media editing, public community moderation, hosted media and royalty services remain open. Keep publication and store submission last. No recurring infrastructure was added.

## Verification

- **pass** · Web type checks, 689 portable tests and 26 desktop project tests. The full portable browser run passed 428, with seven skipped for unavailable simulated microphone, MediaStream or directory fixtures. Three additional combined project transfers passed across Chromium, Firefox and WebKit. Within each browser, exporting before and after opening the Studio ZIP in a fresh tablet profile produced identical WAV bytes. All three outputs had the same hash. The standalone review gallery passed four offline display checks.
- **pass** · 4,539 desktop tests, 65 desktop browser cases and macOS CMake Debug. The desktop JS and CSS matched the baseline. The packaged desktop web UI matched the built assets. No changes in `Source` or `frontend/src` from `7162cc1`. Build warnings include large chunks, a desktop Tailwind source map warning and six Android lint warnings with no errors.
- **pass** · Android debug assembly, 10 host tests, signing, four architectures, permissions and editor files. The final APK passed six Android 16 cold starts across emulator phone and tablet. Both retained 7/8 at two seconds and accents 1, 3 and 5, discovered the MIDI input screen with no device connected, rendered a WAV and recovered the completed queue entry. The UI checks covered 54 captured screens. The tests used no guest account or microphone grant.
- **pass** · Static policy, offline cache, update from `91dc7cd`, rollback and session recovery. Six simulated Drive and Hugging Face tests, three managed Drive round trips, folder recovery, 32 authorization, three community, 73 Python platform, 11 pairing and update tests and four disabled website entry checks. No public endpoints changed.
- **pass** · 40,778,640 matched sample values across legacy and earlier instrument fixtures. A synthetic recording with 31 backing tracks ended with zero pending writes. All three browsers streamed a 16-track project to 43,200,000 frames. Basic Pitch tests include stereo polarity, reconstruction, page boundaries, cancellation and the packaged model on a test tone.
- **diagnostic_only** · Synthetic timing, throughput, memory and emulator measurements. **not_asserted** · Subjective audio quality, real-device monitoring, actual USB controller timing, Apple installation, live account renewal and full desktop parity.

Evidence lives on the external SSD under `Developer/Builds/OpenStudio/platform-qa/meter-7162cc1`. The `final` directory contains final package digests and editor results. The `verified` directory retains the first run and the desktop browser, service and host checks. See `emulator-final/verified.log` and `emulator-final/accents.log` for the final Android comparison. The matching private website guide is at `1d97854`.

[Live NAM checks](../../frontend/web/live/nam-performance.md#output-selection-regression--28-december-2026) · **pass** on all 49,152 sample comparisons. **fail** for both Firefox live admission checks and the initial Chromium timing run under load. Chromium and WebKit passed the final timing runs. Keep the device check and offline rendering available.
