# Field checks from cfa09f1d

30 December 2026 · [Earlier results and priority order](pr-44-qualification.md) · [Checklist](editor-delivery.md#99-workflow-checklist)

The owner kept the phone and both sync accounts offline. Only brief input metering was authorized on the iD14. All projects were isolated fixtures. The following results apply to local behavior. Device, listening and live-provider requirements remain separate. The private evidence directory is `platform-qa/field-cfa09f1d`.

## 1 · Personal sync

- [x] **84** Reproduce script loading, message decoding, worker construction and posting failures. Fixed all four so an edit, foreground return, manual retry or restart cannot erase the saved one-minute wait. A retired worker cannot publish a stale revision.
- [x] Open 150 and 512 encrypted Hugging Face revisions. There were 450 and 1,536 revision downloads before the fix. The helper now makes 150 and 512 respectively. It still lists three times, checks the current digest, refuses a late successor and starts the next command without a cache. Only sealed metadata stays in memory. Audio pages stay outside the cache.
- [x] Verify progress during a long transfer, verified uploads and corrupt readback. A simulated provider clock crosses ten minutes in the 512-version case. Only actual remote work can extend the ten-minute idle budget, at most once per 30 seconds. The cloud command has an absolute one-hour ceiling. The local job budget stays at 31 minutes. These are limits, not measured service times.
- [x] Pass 74 desktop and 215 portable sync cases, cloud and web type checks, 54 Python sync tests and 39 Node checks with two conditional skips. The Mac Debug app rebuilt, signature and packaged UI matched, and its helper passed isolated process restart, encrypted restore, exact stereo PCM and disconnect for both providers. Six separate browser library wait cases passed. A library-only run now rejects incompatible long-test options. Drive retirement counts require confirmed successful responses.
- [ ] Seven real days against both providers, private gateway check and phone → desktop → phone return. Confirm conflict handling, audio and plug-in references, ownership and cleanup on real accounts. No account or publishing action in this pass.

## 2 · Inputs and monitoring

The mixed recording, transport, storage and layout suite passed 201 tests and skipped 87 conditional cases. The Android host tests passed 20 cases without a device. Staff reviewed the coverage and meter evidence. Source logs are `id14-meter`, `p2` and `android-host`.

- [x] **02** Open only the named Audient iD14 in a fresh local browser profile, read two meters and release the stream. macOS listed 12 inputs and six outputs at 44.1 kHz. Chromium opened a single stereo stream at the device rate and reported it ended. No input rose above the −72 dBFS display floor. This is diagnostic_only. No recording, monitoring, playback or device settings changed in this check.
- [ ] Drive independent physical inputs and check channel order and isolation. Browser simulations covered split channels, remapping, missing inputs and interrupted journal recovery.
- [x] **03** Verify simulated headphone acknowledgement, bypass reset, monitoring cancellation and route loss.
- [ ] Check the real monitored route and unplug behavior with a confirmed safe path.
- [x] **04** Exercise synthetic return timing, clipping refusal, rate changes, manual correction and partial-take recovery.
- [ ] Repeat electrical latency measurements at each rate and buffer. There was no loopback cable.
- [x] **05** Check simulated device discovery, removal, consent reset, host recovery and Android interruption guards.
- [ ] Check physical USB and Bluetooth changes, calls, lock and permission loss on devices.

## 3a and 3d · Keyboard, live tuning and delivery

- [x] **27** Reproduce lost focus while preparing or canceling a file, when an encoder becomes unavailable and when reviewing a desktop tuning preset. Keep keyboard control on the progress action or next usable button, respect an intentional move to Close, and return to the file picker on preset dismissal. Retest workspace search, both FX entry points and short landscape sheets.
- [ ] Check physical keyboards, screen readers, split view and native share dialogs on relevant devices. A mocked share cancellation covers only the browser return path.
- [x] **53** Reproduce and reject three late benchmark conditions. Dropped results after a ten-second wall or monotonic deadline and while hidden cannot authorize live tuning. Test dry signal preservation and inserted delay separately. 154 live tests passed.
- [ ] Real vocal take, monitored routing, load and audition remain not_asserted. No recording in this pass.
- [x] **79** Decode actual short and 31-second synthetic track exports, including a partial last block. FFmpeg and macOS AVFoundation read all 22 files with 48,001 or 1,488,137 frames, stereo at 48 kHz. All engines produced WAV, AIFF and FLAC. Chromium also produced AAC/M4A and still-cover MP4. Both MP4 middle frames decoded at 720 × 720. No playback or sharing. The longer test uses independent channel sweeps to detect lost or repeated pages.
- [ ] Test more destination players and system pickers, interrupted sharing, very large files and other operating systems.

Staff reviewed the changes and the local results. The revised browser group passed 99 with six conditional skips. The original 105 keyboard and 84 vocal and delivery checks overlap this run. To retain only the generated synthetic files for a second decoder, use `OPENSTUDIO_KEEP_TEST_EXPORTS=1` alongside `OPENSTUDIO_VERIFY_EXPORTS=1` and `OPENSTUDIO_VERIFY_LONG_EXPORTS=1` for `track-share.spec.ts`. The first `green-tuning` run passed 154 tests but reported two test type errors, a picker variable and a mock postMessage signature. Both were corrected. The subsequent `unit-full` run passed both TypeScript checks. See `focus2`, `decoder.swift` and `av-final` for the other results.

## 3e · MIDI, guitar and native returns

- [x] **31** Reproduced a delayed Thru connection sending after page exit. Retire it and pending input discovery when the page goes away. Exercise replacement, loss and reset with simulated ports.
- [ ] Verify physical USB routing, held notes, disconnect and reconnect.
- [x] **34** Preserve an explicit MPE master program 0 (piano) over a member's bass patch. Verify the member fallback when there is no master program. Check expression and keyswitches.
- [ ] Confirm zone boundaries, bends, pressure and sustain with a real MPE receiver.
- [x] **56** Exercise NAM admission, saved models, re-linking, cabinet identity and simulated monitoring loss.
- [ ] Measure thermal behavior and audition each selected model on an approved instrument and monitoring route.
- [x] **57** Repeated 18 native synth, piano and drum returns with ordered effects, plus six AmpliTube 5 VST3 returns. Recall and reopen matched the corresponding controls and PCM. Active and bypass renders were distinct. No sound was sent to devices.
- [ ] Check physical transfers, additional vendors, automation and MIDI effects. This Mac configuration does not host Audio Units.
- [x] **59** Prevent late SPP, timecode and clock callbacks on page exit. Capture and Follow now reject pulses that arrive after the deadline even when the timeout callback is delayed. Checked Start, Continue, Stop and rearming.
- [ ] Exercise clock loss, locate, surface feedback and four physical ports together.

Staff reviewed the changes including the late Start regression. 303 hardware and instrument tests passed. Final browser group passed 170 with one conditional skip. See `red-midi`, `red-follow`, `midi-final` and `native-voices`. Audio quality is not_asserted.

## 4a · Device separation and private render jobs

- [x] **60** Private BS-RoFormer SW processed 480,137 synthetic frames in Chromium. Repeated 245,761 frames after the lifecycle changes. Both runs paused after a window and restored after reload and fresh approval. Six tracks, cancel, review, Undo, Redo and reload passed.
- [x] **61** Noncommercial DeFormer S passed the same cases with twelve tracks. DeFormer M returned twelve tracks on 96,037 and 16,383 frames without a stepped pause. No weights or generated audio are included.
- [x] Reproduced a page exit while checking space before the first window. Added foreground checks for the one-window and full jobs and when restoring a pause. An interrupted source check leaves the durable pause intact and never starts a new render. Tested with a synthetic worker and actual IndexedDB.
- [ ] Sustained device and full-song memory, heat, interruption and listening checks. Local execution times in `stem-models` and `stem-repeat` are diagnostic_only. Separation quality is not_asserted.
- [x] **65** Checked seed zero, cancellation, absent assets, encrypted requests, stale replies, scratch removal and reversible import. A hidden page masks the job code and stops a pending request before handing the file to the destination picker. Reject a truncated reread before adding a local history entry.
- [ ] Actual ACE-Step inference and resource measurements. No complete compatible XL Turbo Diffusers snapshot was found in the local model and QA locations checked. The separate old ACE-Music QA directory has no decoder weights. No download or paid inference.
- [x] **73** Rendered short test phrases in **all 13 languages** from the three browsers using the installed Mac voices. Reopened each encrypted return, inserted and undid the new track. Fixed Arabic voice selection for three-digit regions. Real local OPUS English → Spanish returns and the packaged helper's English and Arabic voice checks passed. No network or speaker playback.
- [x] Auditions now recheck an explicit output during playback and immediately before scheduling returned audio. A silent route change without a browser event was detected using fake timers. Polling runs every 100 ms during an explicit preview and stops on disposal. Detection can be delayed if the browser is busy.
- [ ] More translation pairs, real cue alignment, route changes and listening remain unverified.

Staff reviewed code and coverage. The revised group passed 110 browser cases with four conditional skips, 205 targeted units, web type checking and 11 installed-helper and renderer cases. The Debug build, strict signature check and copied desktop UI comparison passed. Evidence includes `red-preflight`, `red-text`, `red-send`, `testAI`, `ai4`, `mac-final`, `inbox-final` and `local-snapshot`. The expanded installed-language test uses `OPENSTUDIO_CHECK_LOCAL_TEXT=1` and `OPENSTUDIO_CHECK_ALL_VOICES=1`.

## 4b · Picture and dialogue

- [x] **76** Added an opt-in silent, three-color VP8 fixture generated locally by FFmpeg. Ruler seeks to 0.5, 2.5, 1.5 and 0.5 seconds showed the correct decoded cards in Chromium, WebKit and Firefox. Checked extracted pixels as well as visibility and mute. WebKit decoded green as RGB (63, 251, 0). Replaced a brittle 60-point secondary channel limit with a test requiring the intended channel above 200 and more than 150 above both others. The earlier test failure was in the assertion. The player did not change. Run with `OPENSTUDIO_VERIFY_EXPORTS=1`.
- [ ] Validate continuous visible sync with real footage, audibility and interruption under device load. Still-frame color alone cannot establish drift or lip sync.
- [x] **77** Cancel approved voice ZIP preparation by button, navigation or hiding the page. Stop before file handoff. Once handed off, a native file picker may open without triggering cancellation. During a delayed identity check, interruption produced no downloads. Retry returned both approved and alternate recordings. Return keyboard focus to Export unless it was deliberately moved to Close.
- [ ] Real spoken take, punch, returned edits and listening at joins.

Staff reviewed the privacy and keyboard behavior. The initial combined group caught a WebKit focus loss after cancellation. The corrected focused set including room tests passed 15/15. See `red-roomcue`, `post4`, `picture-rgb` and `target45b`.

## 5 · Artist workspace and private rooms

- [x] **94** Interrupt the first identity request with page exit or offline status. No old feed is shown on return. Recheck with Reconnect or forget just the tab's session. An expired session no longer leaves a listener that can cancel a subsequent one-use sign-in. If the identity is known and only the feed was lost, the message points to Refresh.
- [x] Run 102 private workspace and room browser cases and 48 service tests. Repeat with temporary SQLite, independent browser profiles, restart, a second local host, recovery, revocation, concurrent replies, withdrawal, erasure and showcase races. Three handoff scenarios and three race scenarios passed. All activity stayed in synthetic profiles on this Mac. No service was activated for real users.
- [ ] Check file selection, recovery and actor isolation on independent physical devices. Keep the privacy review separate from product tests. Public distribution and analytics remain deferred.

Staff reviewed the failed restoration, stale listener and first-feed guidance cases and their corrections. Logs include `red-roomcue`, `red-stale-listener`, `red-firstfeed`, `room-final`, `community` and `host-qa`.

## 1 follow-up · Sync endurance and startup

- [x] Run both provider fixtures on each of Chromium, WebKit and Firefox for 32 accelerated days. The fixture advanced the broker clock. Both profiles renewed each day. The first edited offline and then synced. The second reopened the project and checked the clip count. All six scenarios verified the samples in the final two-second stereo WAV. Each Drive profile pair retired eight qualifying old revisions, with zero chunks removed. The Hugging Face scenarios retired neither revisions nor chunks. An interrupted save survived a reload with the first subsequent provider request 60,720 to 61,090 ms later. The test took about 34 real minutes. See `sync-month-retry`.
- [x] A separate shorter WebKit Drive run (`direct-latest`) completed transfer and disconnect, then failed the client-error assertion with `Cannot load https`. Three isolated runs using the same bundle passed (`wk-diagnostic`). Preserve the failure assertion and restrict future diagnostics to a verified local asset name, error category and counters. The original cause is **unresolved**.
- [x] In separate, reproducible tests, a connection lost during a scheduled delay created a worker while offline. A previously cancelled read started a worker just to terminate it. A batch containing only clips under three seconds started an unused tempo worker. The three paths now skip startup. Reconnection saves the newest edit and a hidden Android client still needs explicit delegation. Tap remains available. None of these observations proves the cause of the earlier WebKit error.
- [x] Staff reviewed the guards and diagnostic change. All 68 targeted units and 24 browser tempo and import checks passed. The full portable unit suite passed 1,666 tests. Logs include `red-queued`, `red-preabort`, `red-pulse`, `green-preabort`, `unit-ready` and `pulse-ready`.
- [ ] The accelerated exercise predates the last worker launch guards. It cannot count as seven real days on live accounts or a device transfer.

## Consolidated results at 73e394fe

All 20 entries received local testing and staff review. The [99-workflow checklist](editor-delivery.md#99-workflow-checklist) still has 68 Local, 20 Testing, five Desktop and six Deferred. No entry was promoted based on a simulated device or accelerated date. The following groups overlap and should not be added together.

| Scope | Result | Evidence |
|---|---|---|
| Desktop UI, web editor and desktop cloud helper | 4,757 desktop, 1,666 portable and 74 cloud unit cases passed. Both TypeScript checks passed. | `desk-full`, `unit-ready`, `unit-full`, `bundle-match` |
| Combined browser regression | 839 passed and 115 skipped out of 954 on the integrated build before the final room guidance and worker changes. Conditional skips include inputs simulated only in Chromium, WebKit microphone limitations, synthetic separation worker tests and opt-in local voice renders. | `suiteFull` |
| Follow-ups | 102 creator and room cases, 186 workspace, keyboard, recovery and layout cases, then 24 import and tempo cases passed. These runs include the changes for their respective areas. | `room-final`, `workspace-final`, `pulse-ready` |
| Direct transfer | All six cases passed again with both storage fixtures across Chromium, WebKit and Firefox before and after the final worker guards. Each checked restored stereo samples. Keep the earlier intermittent WebKit error open for reproduction. | `direct-final`, `direct-ready-chromium`, `direct-ready-webkit`, `direct-ready-firefox` |
| Signed Mac helper | Node 26.15.1 from the Debug bundle passed Google Drive and Hugging Face fixture checks using fresh processes for encrypted save, reopen, stereo audio and disconnect. | `signed-debug-final` |
| Builds | The ordinary web build exactly matched the staged bundle for the final six transfers, digest `63b931a2fb46140cffebcbf5d0408eed8e4ba8a43a8de869379371b265d49098`. CMake Debug, strict signature verification and the desktop UI copy comparison passed. Vite's large chunk warning remains. | `bundle-match` |

The iD14 input meter was the only physical test. No phone, live sync accounts, audio output test, microphone recording, public service, deployment or purchase. This pass did not build or install an APK. The final decision on listening quality remains with the user.
