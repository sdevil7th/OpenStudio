# Private development and device verification after 4c36e0cf

Follow the [checklist](editor-delivery.md), [acceptance table](parity-99.md) and [log](work-log.md) together. This pass started with 25 partial rows. Tests use the private development worktree. Evidence labels refer to the local QA folder `followup-4c36e0cf`. No public service changes.

## 1 · Cloud library (84)

The running client holds provider backoff on a monotonic clock even when the user advances the wall clock during an edit. Retry, network recovery and page visibility share that deadline. Staff identified a stale display time and the same remaining interval now feeds Retry after. The persisted deadline still uses wall time across engine restarts.

Drive rechecks the managed object set after retained audio verification and again immediately before a trash batch. A changed listing defers cleanup. This narrows the window for a concurrent upload. Drive does not provide a transaction across the list and subsequent writes. Hugging Face cleanup remains conservative.

`sync2` passed 197 cases across 16 suites including a clock jump and a successor appearing during cleanup. `direct-ab` passed two Chromium transfers with pitch media, reload and export against isolated provider doubles. Both `monthly-google` and `monthly-huggingface` passed against intercepted local providers with two Chromium profiles at `25bb0e9b`. Each reached simulated broker day 32. Both clients renewed and the other profile restored the offline split or Undo across restarts. Drive retired eight items and Hugging Face retired zero as expected. These are accelerated sign-in clock tests. Neither live account was used. A seven-day test, including phone, desktop, offline changes, conflict and restoration, remains open.

## 2 · Recording (01–06, 13)

The first private APK reproduced two defects on a V2309 running Android API 37. The editor refused Quick while the idle WebView kept its screen awake. The OS also denied hard links inside the private recording directory. A 199,724-byte WAV remained under its temporary name. One intermediate NDK build failed because minSdk 27 hides the API 30 call without weak API declarations.

The corrected build `107cd2862153` used explicit capture state and the guarded no-replace rename. In-place installation preserved the recording. Quick opened from the command palette and recovered the same inode once. Each local PCM16 mono WAV had a matching 48 kHz header, frame count and sidecar. Only header and file metadata were inspected. Microphone audio stayed on the phone.

| V2309 test | Result |
|---|---|
| Recovery after denied publication | 99,840 frames. Original length preserved. |
| Record, stop and start playback | 139,200 frames, 144 saved blocks. Playback returned to Ready. |
| One background take, leave with Home and stop on return | File grew from 192,044 to 320,684 bytes offscreen. The foreground service stopped with 209,280 frames and 218 saved blocks. |
| Next take, Home with the default setting | Partial reason shown and 75,840 frames saved. No opt-in carried over. |

Four app-private takes remain on the handset. No unsealed files, active capture service or test forwards remained. Temporary microphone and notification permissions were restored to off. No monitor, cloud session or project import. Device volume unchanged.

All 19 Android host tests passed including separate processes killed around disk sync and publication, partial writes, simulated disk full and short, replaced or aliased files. API 27–29 rely on a serialized writer in the private directory and do not have kernel no-replace semantics. The host link fixture exercises an interrupted dual-name state. The API 37 test exercises rename. Staff reviewed both the first and corrected implementations.

**Open qualification.** The phone reported its default mono route. It had no wired headset for the monitor test. Multiple inputs, real device removal, loopback delay and monitoring (02–05), focus loss, sustained lock-screen recording, notification Stop, Android process termination, hardware disk exhaustion and power loss remain open. Acoustic quality is `not_asserted`.

## 3a · Arrangement and accessibility (14, 27)

A lane selector now stays reachable beside overlapping tracks. Shift+F10 opens the focused lane without moving the playhead. Linked selections show the actual expansion. Lane mute and confirmed separation are reversible. The editor rejects stale confirmation after a document change and incompatible protected or routed tracks. Separate processing can sound different, especially for nonlinear effects.

Staff requested the stale document and linked-selection checks. 67 focused checks passed. The first cross-engine run missed six combobox lookups because nested options contributed to label matching. The tests now address each named combobox by role. `layers-second` passed all 24 Chromium, Firefox and WebKit cases, including the 320 px hit target, focus return and undo. Physical nested-folder gestures, tablet layouts in hardware, hardware keyboards, VoiceOver and TalkBack remain open.

## 3d and 4 · Picture, dialogue and codecs (76, 77, 79)

Manual Resync picture now survives ordinary playback updates during a pending seek. Checks near 1,799 seconds exercise approved and alternate dialogue, sample offsets, desktop acceptance and CSV and WAV contents. A cancelled AAC encoder cannot publish after its final asynchronous flush. 39 focused checks passed after correcting the progress boundary used by the test.

`picture-long` passed all five Chromium cases with the local 30-minute fixture. `diagnostic_only` · the continuous 60.143-second run observed 595 samples, zero rewinds and zero unavailable samples, with a 39 ms p95 and 44 ms maximum absolute difference between media element and editor clock. This measures neither the physical display nor a listener's lip-sync perception. Browser cases requiring that fixture were skipped in the ordinary run.

`long-exports` passed nine cases. FFprobe inspected stream metadata and FFmpeg independently decoded 48,001 and 1,488,137 stereo frames per supported output. WAV, AIFF and FLAC passed on all three engines. M4A and covered MP4 passed on Chromium. WebKit and Firefox could not verify AAC availability or timing for the long files. Staff narrowed fallback acceptance to explicit capability messages. Hardware codecs, chooser delivery, long real performances and listening remain unqualified.

## 5 · Private rooms (94, 96)

A room only offers submission when the artist has no current entry. Review my entry works across filters and pages. Owner checks, session changes, expiry and withdrawal races are tested. Hidden links need no public title or address for withdrawal. A fresh review uses the ordinary read allowance.

The optional local comparison reads at most 4 MiB of exported room data. Only aggregate likes and replies for matching owned links on the current page are compared. The file is untrusted. Counts may include activity subsequently removed. The export is not uploaded. No visitor telemetry, paid listings or public access was added.

Staff found that a system picker can hide the editor and unmount the feed. The chooser now survives separately, retires old rows and checks identity, refreshed links and a one-minute deadline on both clocks before using a selection or displaying a result. Expiry rejects delayed results. It cannot cancel an OS read already in progress.

42 service tests passed locally. `capture-final` included the three-engine room suite with the final wake and late-read checks. Across seven suites, 170 passed and 82 were skipped, largely controlled-input fixtures restricted to particular engines. Physical picker and assistive technology behavior remain open.

## Additional device safety · 02–05, 31, 34, 53, 56, 59

The calibration worker silences a clipped, missing or invalid return before outputting the next test burst. A detected route loss clears the cable confirmation and old delay. Checking the lease every 100 ms during calibration supplements the route events. Very short changes, unchanged default-device identifiers and suspension can still escape detection.

MIDI thru and clock input recheck the actual port object, including before and after opening. A replacement with the same ID cannot inherit the connection. The output releases held notes when the input disappears. The user reconnects deliberately.

Staff approved the calibration and MIDI checkpoints. 23 focused input tests and 63 focused hardware/controller tests passed. `guard-8` passed 107 with 13 skipped across hardware, calibration, monitoring, pitch and stem cases. These include synthetic checks for NAM, clip protection, pauses and admission. They do not establish latency or tone. Sustained external clock, physical controllers, microphone tuning and calibrated wired monitoring remain open.

## 3e · Desktop returns (57)

The first five instrument probes stopped before export. The same plug-in names appeared in the template list and beneath the mapped destination. Staff approved a test that requires one mapped route and the destination's output and chain summary. `voices-9` reused the compiled private Debug probe in an isolated directory. All 30 combinations passed for synth, piano, drums, DLS and sampler, with Chromium, WebKit and Firefox each exercised on recall and reopen. Control values matched and rendered active and bypass signals differed. The private Debug host used Apple Audio Units in these tests. The separate active desktop branch at `0963568e` filters these out. Those renders cannot establish playback on that branch. `amp-map` reused a previous synthetic AmpliTube template and verified all three returned archives. This pass did not launch that vendor plug-in.

The synthetic `native-phone-8` phone-width browser and actual desktop Debug engine comparison measured floating delta 0 and maximum 16-bit reopen delta 0.000016. This separate check used no live cloud or physical microphone. Neither result certifies a third-party preset, song, room sound or listening quality.

## 4 · Local models and speech (60, 61, 65, 73)

Local separation can pause at the next complete window, without publishing any tracks. Cancel still interrupts during that wait. The final window goes directly to review. Completed windows stay in the open panel's memory, including the overlap but no duplicate weights. The capacity preview warns when even keeping the source active cannot accommodate all selected stereo outputs. Insertion rechecks the actual selection and mute policy.

Staff requested inline space guidance, focus on the paused summary, cancellation while waiting and final-window tests. The first synthetic quota stub ran out of replies and a text selector found both hidden and visible status text. Both tests were corrected. `pause-tests2` passed 26 cases and `pause-ui-browser` passed 22 with two skips. The full web suite at `25bb0e9b` passed 1,449 cases. The controlled browser pause fixture is Chromium-only.

Private local checkpoints, synthetic 48 kHz stereo sweeps, review, insertion, Undo, Redo and reload passed. The time column is `diagnostic_only`. Private BS-RoFormer and DeFormer weights and QA recordings are excluded from builds. The bundled Basic Pitch model is separate.

| Host | Model | Frames | Check | Elapsed |
|---|---|---:|---|---:|
| Mac WebKit | BS-RoFormer SW | 8,193 | Six groups | 4.352 s |
| Mac WebKit | BS-RoFormer SW | 576,000 | Two explicit single-window steps then finish | 201.811 s |
| Mac Chromium | BS-RoFormer SW | 163,841 | Pause after window then resume to six groups | 48.494 s |
| Mac WebKit | DeFormer S | 8,193 | Twelve separate outputs | 89.401 s |
| Mac Chromium | DeFormer S | 192,001 | Requested pause after the first window, resume to twelve outputs | 96.189 s |

Physical iOS and Android inference, full songs, DeFormer M pause, thermal endurance and audio quality remain open. The local ACE-Step model directory was empty. No new model download or musical generation was performed. `text-local` passed six local translation and speech return, insertion and Undo cases across three engines using installed OPUS English-to-Spanish and macOS speech. No other language or voice-quality claim.

## 3e follow-up · Active Mac host compatibility (57)

The private development host and active desktop checkout have different Audio Unit support. Use desktop plug-ins now warns about dependencies in an instrument, on an input or insert, or in a saved, pending or legacy output stage. It offers guidance for a muted audio backup or a rendered copy. The original project and opaque presets remain untouched. Staff caught a truncated stage scan. Late-slot fixtures now cover the 34th legacy slot, 129th saved and pending slots and exported plug-in path and state on track 4,096. After the correction, 1,450 web tests and 22 browser checks passed, with two browser skips.

The DeFormer S pause run used the same panel with the private local file and explicit noncommercial consent. The 192,001-frame Chromium job paused on request, resumed and returned 12 tracks. No new sign-in or model download.

## Verification and packages

The staff-reviewed private build `25bb0e9b` was installed over the previous V2309 package. The device APK SHA-256 matched `7aad36e29fa4…`. With both microphone and notification permissions off, the protected test project retained its ID, 131.5 BPM and both hashes of 240,000-frame stereo desktop audio before and after the update. No draft or cloud binding was active. At 420 × 892 CSS pixels the two adjacent metronome buttons were icon-only, center aligned and 44 × 44. BPM, settings and tap targets shared the same vertical center. Metronome setup, FX, track mixer, monitoring, routing, mastering, desktop return and the four retained Quick takes were checked without changing the project. No new microphone audio, account or user project was used in that check. `transport-final` passed 87 cases with three skips including compact layouts, FX, metronome and the ruler.

The subsequent compatibility build `d26363de` was installed and verified with the complete on-device checksum below. The same protected session retained identical stereo hashes, tempo and project identity. Its original collected template was accepted. The synthetic AU template belonged to a different project and the editor rejected it before showing a mapping. The positive AU warning was tested across all three browser engines. The Android check left the editor open with no new export, recording, draft, cloud job or project edit, and microphone and notification permissions still off.

The updated private compatibility artifacts are `OpenStudio-d26363de-debug.apk` and `OpenStudio-d26363de-web.zip`. Both were built on the external SSD. The 55 common web assets matched byte for byte. Only the browser package includes `sw.js` and `_headers`. Android build, instrumentation compilation, signature, permissions, alignment, four architectures and licenses passed. Lint reported zero errors and two warnings, for WebView JavaScript and a possible compound drawable. The WebView uses script for the editor, disables direct file and content access and checks allowed requests. Vite reported large chunks and a desktop development source map warning. No public release was prepared.

| Package | SHA-256 |
|---|---|
| Android debug | `376e816db36127795692aa2094c01a6b235d155531a26365974f242a5193210e` |
| Web | `8c564c4efc93ce0002b01cc25408bfe586a0aeaf8bb92b0995b233784b480ec3` |

Desktop frontend, CMake Debug build, local signing verification, bundled index comparison, 4,572 desktop unit tests, 32 desktop dialog tests and 61 offline cloud-helper cases passed. The website maintainer guide at `b380fc38` passed four Studio entry tests. No active desktop source or checkout was changed.

The local searchable inventory `OpenStudio-d26363de-inventory.html` compares desktop `0963568e`, private client `d26363de` and website `b380fc38`. It includes 4,088 compared files, 9,160 control sites and zero parser diagnostics. Its five tabs and client search passed an offline Chromium smoke check. These are source registrations. They do not measure feature completeness.

The [acceptance table](parity-99.md) now has **67 local, 21 partial, five desktop-only and six deferred**. The four new local rows are 01, 06, 13 and 14. Physical checks on other systems, subjective listening and real service qualification are separate gates. No deployment, charge, domain, account or scheduling change was made.
