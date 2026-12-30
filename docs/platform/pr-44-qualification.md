# PR 44 · evidence for the 20 remaining workflows

30 December 2026 · [Pull request](https://github.com/sdevil7th/OpenStudio/pull/44) into `develop`. See the [99-workflow checklist](editor-delivery.md#99-workflow-checklist) and [original field results](field-9ba1f91a.md).

All 20 rows remain **Testing**. Each has a working local path and at least one acceptance check that needs another device, elapsed time, a compatible runtime or a listener. Each row below separates this pass from the next required test. No phone, external audio or MIDI device, private sign-in or paid service was used. A simulated viewport is only a layout test.

## Results in priority order

| ID | Local evidence in this pass | What still needs to pass |
|---|---|---|
| 84 · Personal sync | Fixed sign-in backoff across panel reopen, resume and polling. Two simulated clients per provider for eight accelerated days in each browser. Repeated fresh transfers and encrypted restore with both rebuilt Mac helper paths. All 12 desktop transfers matched 96,000 stereo frames per test after the source pad was explicitly unassigned, including clips with a gap. | Seven elapsed days on both approved accounts. Create on phone, open and edit on desktop, return to phone, check media, frozen references, conflicts, cleanup, history and recovery. Recheck the gateway header after an approved deployment. |
| 02 · Simultaneous inputs | Timed out blocked discovery safely. Checked input assignment, revocation and capture recovery with synthetic sources. A 15-minute take on a 15-track session reopened with 16 tracks and zero pending chunks. A muted four-second playback check exercised the transport and master meter. | Drive each physical channel separately. Confirm channel order, isolation, disconnect and limits. A mono fixture cannot verify multichannel capture. |
| 03 · Input monitoring | Exercised preview, headphone acknowledgement and route-loss protection. | Use an agreed headphone path, interrupt it and check that live monitoring stays off after a route change. |
| 04 · Latency compensation | Exercised input delay and interrupted calibration paths. | Measure repeated round trips for each rate and buffer with a confirmed line-level loopback and monitoring disabled. |
| 05 · Audio hardware | Bounded both input and output discovery. Tested route changes and Android host code without an attached device. Verified a signed private APK for four Android architectures. | Confirm USB and Bluetooth route changes, calls, suspend, permission loss and resuming a real take. |
| 27 · Keyboard and accessibility | Keyboard profiles, shortcuts, back navigation, touch layout and mixer controls passed the 75-case group. | Actual screen readers, external keyboards, tablet split view and focus return across dialogs. |
| 53 · Live vocal tuning | Checked tuner, presets, dry and processed routing and monitor safeguards. | Sing into the real route, compare dry and printed takes, measure latency and audition under load. |
| 79 · Codecs and video | Fixed the narrow Save As sheet. All 84 follow-up export, mixer and navigator tests passed. The longer fixture was 31 seconds plus 137 frames. | Open the results in actual destination players. Exercise system file pickers, missing codecs and large files on each OS. |
| 31 · Hardware MIDI | Tested Android host parsing and synthetic browser input, output, disconnect and reset. | Real USB ports, cable removal, held notes, reconnect and no stuck notes. |
| 34 · Advanced MIDI | Covered MPE import, keyswitches, learned controls and expression resets. | Use a compatible receiver. Check bend range, sustain, zone boundaries and simultaneous notes. |
| 56 · Guitar and bass | NAM model validation, local rack and monitoring admission cases. | Approved instrument route, model-specific monitoring load, thermal behavior and listening. |
| 57 · Desktop plug-ins | Synth, piano and drums with two ordered native effects passed 18 returns. Active and bypass PCM each matched their own reference across reloads and browsers. AmpliTube 5 VST3 passed six control and signal checks. | Native app and phone transfers, missing plug-ins, more vendors, automation, MIDI FX and listening. This Mac build cannot load Apple Audio Units. The [historical AU command](instrument-sync-checkpoint.md#repeatable-regression-checks) requires an AU-capable build. |
| 59 · Sync and surfaces | Covered simulated clock follow, transport resets, routing and feedback. | Four real ports, clock and timecode locate, controller feedback and clock loss. |
| 60 · Six stems | Private BS-RoFormer SW processed 245,761 synthetic frames in Chromium. Two window pauses, cancel, review, six tracks, Undo, Redo and reopen. | Long songs on eligible devices, background cancellation, heat, memory pressure and listening. Private weight permission does not cover distribution. |
| 61 · Twelve stems | Private DeFormer S processed 288,001 frames with two pauses. M processed 16,383 frames without stepped pauses. Both returned twelve tracks and passed cancel, review, Undo, Redo and reopen. | Same sustained device and listening checks. Retain noncommercial restrictions. |
| 65 · Song generation | Exercised encrypted requests, model selection, missing assets, cancellation and return handling. | A complete permitted local ACE-Step runtime, actual generation, time and peak memory. No new model download or cloud job. |
| 73 · Speech and translation | Restored direct Node loading of the shared file reader. Ten inbox and renderer cases and 45 browser cases passed, including Spanish, German and French voice returns and local English to Spanish translation. | Additional installed voices and translation pairs, cue alignment and audition. |
| 76 · Picture | Tested a 30-minute fixture, three wraps, and 1,790 seconds of real-time playback with muted picture on three engines. A five-minute rerun also counted delays across recovery. See the clock measurements below. | Verify visible frames and audible timing with real footage, device decoding under load and interruption recovery. |
| 77 · Dubbing and post | Cue, overlap, return, timing, reload and reversible edits. The combined picture and dialogue group passed 61 with two Chromium-specific capture cases skipped on other engines. | Real dialogue take, punch, desktop edit and re-import. Check lip sync and listen to the joins. |
| 94 · Artist dashboard | All 87 local creator, version, private listening and privacy cases passed. | Independent device file selection, owner recovery, account isolation and privacy review. Public analytics and distribution remain deferred. |

## Picture clock and file storage

A silent mono source played for 29 minutes 50 seconds starting at picture offset 4.125 s. For settled samples, the 95th percentile absolute difference between the picture clock and the displayed playhead was 41 ms on Chromium, 61 ms on Firefox and 64 ms on persistent WebKit. They reported zero, eight and three seek events respectively. None reported a backwards playhead jump over 100 ms. These are diagnostic measurements of clocks. They do not establish visible frame timing or audible sync.

Temporary WebKit rejected the same single-file import because its IndexedDB Blob write failed. The 345,600,000 decoded bytes exceeded the 64 MiB fallback. With one three-minute source and nine additional references the same duration passed at 64 ms p95. The import warning now suggests a shorter clip or a regular window when browsing privately. The saved track survived rejection, dismissal and reload in three engines.

The first long test understated polling gaps on recovery. A corrected five-minute repeat measured the interval before resetting the last good sample. The longest poll intervals were 111 ms on Chromium, 125 ms on Firefox and 113 ms on WebKit. The longest intervals between good samples were 200, 213 and 113 ms. The earlier duration results do not establish a bound on stalls.

## One future phone session

The reviewed private APK was built from `441440fb` with Node 26.15.1 and npm 11.21.3. Its SHA-256 is `89ead41edc83d9e5ec46724f1a45e2531c800574e653b38f21fe918093de528e`. The 20 host tests and package checks passed. Device testing is outstanding. If the app changes before the session, record the new build and checksum separately.

1. Wait for the owner's permission. Record the private build identity. Preserve existing projects, system volume, account choices and accessibility settings. Use isolated test projects.
2. Start offline. Check tap targets in portrait and landscape, timeline range, header FX, standalone metronome, keyboard focus, Android Back, long names, exports, picture relinking and owner recovery.
3. With separate permission in a private setting check a short take, playback, lock, return, cancellation and permission withdrawal. Keep monitoring disabled without a confirmed safe route. Repeat with synthetic stems only on eligible hardware and stop on memory or thermal warnings.
4. Only if approved, add the two private sync round trips and schedule the later manual observations. A single phone session cannot cover seven elapsed days, Apple devices, a MIDI surface or electrical loopback.
5. Remove only temporary fixtures created for this test with the owner's agreement. Record pass, fail, skipped and diagnostic findings separately.

## Evidence and limits

The initial seven browser groups passed 654 cases and skipped 117 conditional cases. Later targeted runs above overlap the first pass. Do not add the counts. The initial accelerated sync run preceded the backoff change. All six direct transfer cases and six sign-in timing cases passed on the corrected code. A second eight-day simulation added pitch edits, printed audio and a stalled save in all six combinations. Both providers were intercepted throughout.

Private evidence lives under `platform-qa/pr44-ffc25e58`. The staff reviewer checked storage, both CI fixes, sync, input discovery, layout, exports, MIDI and instrument returns, local AI and speech, picture, dialogue and creator privacy. These checks cover behavior and signal integrity. Listening quality and physical hardware performance are **not_asserted**. Synthetic timings are **diagnostic_only**.
