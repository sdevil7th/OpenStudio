# Private workflow test pass from 9ba1f91a

30 December 2026 · `codex/web-mobile-platform` · [Checklist](editor-delivery.md) · [External acceptance cases](parity-99.md) · [Scope](delivery-b9515eeb.md)

**Reading these results.** Software regression checks exercise a defined failure and recovery path. A simulated clock, operating-system mock or browser viewport cannot sign off a physical device, network, account, model or listening test. The external checks remain unchecked until observed. Reopen a row for development when a failure is reproducible and mark it Testing again after the fix and review.

Private logs are on the external SSD under `Developer/Builds/OpenStudio/platform-qa/field-9ba1f91a`. Numbers in this ledger come from overlapping runs and should not be summed.

## Disposition of the 21 workflows

Private editor and APK at `99694975`. The new Local result is 96. The other 20 remain Testing. These are the remaining checks for this batch in priority order. An open hardware case can uncover more development. The full register is 68 Local, 20 Testing, five desktop and six deferred.

| ID | Evidence here | What still determines acceptance |
|---|---|---|
| 84 · Cloud library | Mac helper, two clients, loss and renewal with intercepted HTTP | Seven elapsed days with both live providers, phone and desktop, including conflict, rollback and private reference recovery. Accounts stayed offline. |
| 02 · Simultaneous inputs | Real Audient stereo meter, single mic on V2309, synthetic multi-input tests | Drive each input separately, verify exact source, removal and revocation. Eight browser channels failed here. |
| 03 · Monitoring | Route-loss interlocks and dry handset capture | Controlled monitoring, headphone changes, feedback prevention and interruption. Monitoring remained off. |
| 04 · Delay | Calibration route-loss tests | Measure residuals at each rate and buffer with a confirmed loopback. No cable was connected. |
| 05 · Audio hardware | Actual USB stereo and Android activity lifecycle | Changing physical routes and Bluetooth, interruptions and additional device classes. |
| 27 · Accessibility | Narrow layout, real Android Back and focus, multiple keyboard widths | TalkBack, VoiceOver, physical keyboard navigation and tablets. No accessibility settings changed. |
| 53 · Live tuning | Preset validation and monitor safety controls | Vocal input latency, live versus dry and printed sound at supported loads, and audition. |
| 79 · Delivery | Export and codec capability rechecks | Real destination players, system pickers, encoder support and long exports. |
| 31 · Hardware MIDI | Java USB parser and browser routing/reset | Physical ports, held notes and cable disconnects. |
| 34 · Advanced MIDI | Controller reset, expression, MPE and keyswitch returns | Receiver behavior under polyphony, pitch range, pedal and multiple zones. |
| 56 · Guitar and bass | NAM storage, offline processing and monitoring admission tests | Real guitar, approved level, long monitoring load and listening per model and phone. |
| 57 · Plug-ins | Five instrument fixtures, one VST3, muted backup and reactivation | More vendors, clean host, automation, MIDI FX, active desktop host and live phone round trips. |
| 59 · Sync and surfaces | Clock follow, reset and simulated feedback | Four real ports, transport, timecode locate and surface feedback. |
| 60 · Six stems | Private BS-RoFormer SW on short synthetic input | Long real jobs, phone memory, heat, cancellation and listening. |
| 61 · Twelve stems | Private DeFormer S and M on short synthetic input | Eligible devices, lengthy jobs, listening and use within the relevant license. |
| 65 · Song generation | Encrypted transport, model preflight and cancellation | Complete authorized ACE assets, actual generation and resource measurements. |
| 73 · Speech | Installed system voices, English to Spanish translation, rejected missing packages | More supported pairs, speaker selection, cue alignment and listening. |
| 76 · Picture | Stale reference, follow and relink tests | Long decoder drift, loops, interruptions and lip sync. |
| 77 · Dialogue | Two-line edit, overlap, cue and synthetic capture | Actual spoken takes, punch, native edit, re-import and listening. |
| 94 · Dashboard | Local owner comparison, service recovery and export | Independent device picker and recovery, owner privacy review. No visitor analytics. |
| 96 · Private showcase | **Local** after independent profiles, real SQLite, withdrawal and late decision tests | Separate human operators and devices before operating a service. No public listing. |

### Planning estimate

With one full-time engineer and prompt access to devices, a wired route, controllers, authorized models, both private pilots and a listener, reserve roughly 10–20 working days to finish the private qualification and respond to failures. Budget 3–5 days for hardware and accessibility, 3–5 for MIDI and audio, 2–4 for model and media checks and 2–6 for storage, integration and retests. The seven-day live test must overlap that work. No live clock started here.

For wider desktop parity and release hardening, allow roughly 3–6 months total for that staffing level. The estimate includes rechecking the Local workflows against the actual desktop target, reconciling branches, device coverage, fixes and regression passes. Hardware access, model access and measured failure rates can change it. It excludes public operations, paid services, deferred features, app-store approval and a new native Apple distribution path. There is no dependable end date while the required resources are unavailable.

## 84 · Protect unverified desktop files during cloud render recovery

Staff review found destructive cleanup when an unused render path contained a file. The cancel, reset and hour-old replacement checks reproduced deletion after restart. A simulated crash also allowed a substituted same-length WAV to be uploaded before the mix had a durable identity. All five initial regression checks failed. The engine now releases the reservation alone and keeps interrupted, unverified files in the project folder. Verified prints retain their existing cleanup checks. A queued transfer now has an audio digest and timing at its first commit. Added the reviewer's missing-timing case and the desktop collision case where rendering must never start.

Passed 67 helper cases, 11 queue and watcher checks, 4,576 desktop unit tests, frontend build, CMake Debug and both installed helper transfers against intercepted HTTP. Fresh processes restored identical stereo samples. See `storage-red`, `storage-final`, `storage-watch`, `desktop-units`, `desk-build` and `p1-installed`. The original web bundle also passed two separate device profiles per provider over eight simulated broker days including three seconds of actual offline time and comparison before adoption (`p1-week`). This does not count toward seven elapsed days. Repeated on the e83ec2b6 editor bundle in Chromium, Firefox and WebKit, both providers per engine. All six passed eight simulated days in `week-final-c`, `week-final-ff` and `week-final-w`. Only input discovery and launcher behavior changed in the editor after those runs.

## 84 · Honor provider pauses while browsing and joining cloud projects

A 429 on an unlinked project could be bypassed through refresh, a stored bookmark, a recovery code, Open or Compare. The original browser fixture failed to observe any pause. The read guard now observes the provider deadline across panel changes and reloads in this tab. It uses the random local login identity. Other providers, invalid recovery codes and cancellations remain independent. Manual requests need another explicit action. Active project holds use their existing durable storage. No claim of a global rate limit across devices or tabs.

Staff requested a delayed-discovery regression to ensure a late response cannot interrupt setup. After the correction, 203 sync unit tests and three fully intercepted browser flows passed for Chromium Drive and Hugging Face, plus WebKit Drive. 34 desktop dialogs passed. Their harness logs expected native startup warnings without the full native host. See `p1-sync-final`, `library-red`, `library-final` and `desk-ui`. The live 168-hour requirement remains.

## 02, 03, 04, 05 · Retire lost recording routes and reject remapped loopback inputs

Input calibration now observes the graph width and selected return channel before emitting the next probe pulse. Count-in, external clock wait and punch pre-roll retire an established stream that disappears before the first recorded block. A missing or ignored output, including a suspended cached output retired during idle, invalidates the delay and headphone confirmation before requesting the microphone. An intentional output change remains distinct from failure.

Staff inspected each issue and found the additional idle case. Passed 128 focused checks across 16 files after reproducing failures in the capture worklet, calibration and startup. The first three-engine input and monitoring pass returned 118 passes with 86 conditional skips. A combined rerun on the later source included recording and route checks, with the separate keyboard issue recorded under 27. See `inputs/inputs-combined-final.txt`, `p2-first` and `p23`. Pin isolation, same-width electrical changes, headphone feedback and measured loopback remain physical tests.

## 27, 53, 79 · Keep keyboard edits together and recheck tuning and export capabilities

Two held arrow keys originally made one fader move into two Undo steps at 320 and 1366 px. Presets accepted blank or directional-control titles. Export could advertise AAC when the decoder rejected its clock or keep offering video after a capability change. Staff reviewed gesture cancellation, pitch mask checks and availability changes. The input grid and controller paths retain existing playback semantics.

The combined run passed 165 with 86 conditional skips and one Chromium failure at 1366 px. The fixture could dispatch the next accessibility action inside the cancelled gesture's stale-event guard. A separate task now represents the next discrete action. All 42 focused Chromium, WebKit and Firefox repetitions passed. See `keyboard-red`, `p23`, `p3-key` and `portable/`. Independent file decoding and synthetic control events cannot establish actual playback, accessibility tool or hardware encoder behavior.

## 31, 34, 56, 57, 59 · Handle USB MIDI resets and preserve original instrument and amp data

MIDI System Reset retires partial USB messages, held voices, through routing, clock and capture state. Reset All Controllers restores expression and pedal state while preserving pressed keys. Rechecked mutable original MIDI and NAM buffers and note release at the template backup boundary. Staff reviewed the fixes, including Android parsing and reset propagation.

131 focused tests across 14 files, 20 Android host checks and 137 browser cases passed, with one conditional browser skip (`portable/midi-android-green`, `android-host` and `p3-midi`). These used test messages and model fixtures. Physical MPE, feedback, pedal, clock and surface behavior, sustained NAM monitoring and vendor plug-in exchange still require the equipment or licensed installations in the acceptance list.

## 60, 61 · Validate saved stem order and source bounds before resuming

The saved window table now binds the ordered pages and overlap to the input signature. Reordered page and hash pairs, stale overlap and out-of-clip excerpts must fail. Legacy saves retain per-page validation and gain the manifest on their next completed window. Three failures were reproduced. Staff reviewed bounds, memory use and the fresh-approval test. The harness now also waits for the chooser before reselecting the model and checks consent again afterwards.

**pass** · Real local checkpoints in private Chromium on synthetic stereo audio. Each job cancelled without editing, paused after window one, survived reload, required fresh approval, then completed review, insertion, Undo, Redo and reload. BS-RoFormer SW returned six tracks for 163,841 frames. DeFormer S and M each returned twelve tracks for 192,001 frames. See `bs-real`, `deformer-s-real` and `deformer-m-real`. No BS-RoFormer or DeFormer weights were included in the editor or APK. Existing rights confirmation covers the private BS test. DeFormer runs used the noncommercial option. The first three runs preceded the two additional chooser assertions. BS and DeFormer S passed the stronger fixture again in `final-approval`. DeFormer M ran once with the original consent and restore checks.

**diagnostic_only** · The wall times include pause and a page reload. **not_asserted** · Stem quality, throughput on a phone, full songs, sustained thermals, background execution and rights for distribution.

## 65, 73 · Check private engine readiness and reject late or incomplete replies

Browser acceptance now checks cancellation and exact byte counts through late header and cue reads, pending history and final insertion. Cancellation no longer looks like a bad job code. The initial installed OPUS review reported ready before failing for a missing tokenizer. Local review now probes the translation imports and schema or the configured ACE snapshot and runtime metadata. It sends no prompt or reply code to the probe. Staff identified two additional gaps. Preflight now uses temporary home and cache paths matching the renderer and invokes the bundled OPUS schema helper. The new negative cases failed before these fixes. All probes run offline and capped, with cleanup.

**pass** · Rebuilt and verified Mac Debug. All 19 worker, pairing and local inbox checks passed with the existing translation environment, including real system speech and OPUS. All 42 browser cases passed after the earlier server released its port. The instrumental transport used a synthetic reply. See `local-inbox`, `inbox-red`, `probe-isolation-red`, `reprobe` and `p4-speech-retry`. No private jobs, model weights or audio were added to Git.

**not_asserted** · The ACE model folder on the SSD is empty and the older small fixture is incomplete. No model download or real generation. A successful probe checks files and package availability, without proving inference or sound. Further speaker, language and alignment evaluation remains.

## 76, 77 · Protect remembered picture timing and verify dialogue return boundaries

A delayed relink could replace a newer reference. Four stale-reference failures now pass. Apply and Forget check the current timing, and Unlink can retire the session without erasing another saved reference. This is an optimistic local comparison. Cross-tab writes are not transactional. Staff reviewed Unlink separately. Added an exact two-line test for shared dialogue media, contiguous versus one-frame overlap, rejected swaps and retained mute.

**pass** · P4 combined suite of 101 tests across 14 files, including picture and line-return cases. 59 additional browser passes with 10 conditional skips for stems, picture and dialogue. Cue checks passed 28 with two skips, including Chromium using a synthetic stream. See `inputs/p4-combined-final.txt`, `p4-picture` and `p4-cues`. **not_asserted** · Real performers, sustained picture drift, lip sync, native long-form playback and an actual physical recording route.

## 94, 96 · Expire stalled comparisons and retire stale showcase links

A never-ending picker read kept Compare unavailable. The original one-minute deadline now covers both selection and reading. Waking after expiry enables retry and ignores a late result. The browser may still finish the old read. A fresh status-only check for an off-page entry now clears the previous title, URL and controls while preserving the separate withdrawal receipt. Staff reviewed expiry, receipt lifetime and hidden and removed cases.

All three new Chromium cases failed on the prior bundle, then all 66 browser cases passed across Chromium, WebKit and Firefox. Also passed 12 focused creator tests, 46 community service checks and three local SQLite integrations. Separate profiles exercised host restart and migration, moderation, revocation, simultaneous replies, withdrawal and erasure. See `room-red`, `p5-room`, `portable/room-deadline`, `community` and `private-sqlite`. Independent sessions on one Mac are useful evidence. Cross-device file selection, separate operators and policy review remain open. No public service or tracking added.

## 96 · Retire a showcase when its curator loses permission

A demoted curator could leave an open showcase accepting submissions if a different moderator still existed. The isolated service returned 200 for a queued submission. It now returns 404. The same authenticated write transaction removes the invalid showcase, selections, receipts and pending permissions before a decision or export, preserving shared releases. A stale rejection cannot undo retirement. An unused submission permission from a retired host also failed after migration.

All 48 service checks passed. Three independent browser profiles on each engine used the real local SQLite server for both orderings of withdraw against selection and close against submission. Owner activity and export, title search, submitted and selected views and orphan checks kept the shared link and no stale badges. The first automation waited on a folded account panel. Opening the disclosure corrected the test. All three engines passed the race suite and the separate restart and handoff suite. See `room-host-red`, `room-host-green`, `room-races-2` and `room-migration`. Reproduce with `node services/community/check-room.mjs --showcase-races` and separately `--handoff` after the web build.

**Local** · Staff approved the invited showcase only. This closes the independent owner and moderator software check. Actual human moderation on separate devices, public posting and licensing remain outside that result.

## 57 · Verify silent instrument backups through desktop recall and reactivation

**pass** · The e83ec2b6 web bundle ran template transfers for synth, piano, drums, DLS and AU sampler against this branch’s isolated Mac Debug engine. All 30 instrument recall and reopen cases passed. All six AmpliTube 5 VST3 checks retained 17 parameters including a changed control. Active and bypass samples differed. See `voice-host` and `native-vst`. The main desktop checkout may reject AU. The desktop tests used the development worktree. Main at `3f6910e9` had no `Source` or `frontend/src` changes versus the `0963568e` desktop comparison. No change was made to that checkout.

**pass** · Staff reviewed the added muted backup fixture. An unsupported two-channel pattern in the first fixture was rejected. The corrected mono fixture sent the actual web export through the desktop store. Intercepted bridge commands were replayed in separate offline native engines. All 48,000 stereo frames were silent while muted. After enabling, the two impulses arrived at frames 2,881 and 19,401 in each channel. Reopen matched the enabled samples exactly and preserved MIDI events. See `portable/backup57/run.9Hy0zI/verify.log`. Reproduce with `python3 -B tools/platform/native_backup.py NEW_PRIVATE_QA_DIRECTORY` against the isolated Debug build.

**diagnostic_only** · Active and bypass comparisons. **not_asserted** · Listening quality, full native UI, other vendors and versions, missing vendor and automation cases or a real provider return.

## 02, 03, 05, 27 · Return launcher reentry to Quick without covering its Stop control

**V2309** · User-authorized private test. APK `e83ec2b6` matched the signed debug package. The protected test project remained unchanged. A 1.1-second foreground Quick take wrote 113,324 bytes (59 blocks). Play advanced the clock and returned to Ready. A separately authorized background take grew from 94,124 to 182,444 bytes offscreen and finished at 777,644 bytes (405 blocks, 8.1 s). The opt-in cleared. No audio left the phone. Both new recordings stay with four prior app-private WAVs. Neither was added to the project. The recording service stopped. Microphone and notification permissions were restored to off and volume was unchanged.

**Regression and review** · Reopening via MAIN and LAUNCHER put a second Studio activity over Quick. Back revealed the recorder and allowed Stop. Reproduced on idle Quick without microphone access. Staff recommended narrowing the guard to NEW_TASK, confirmed from the duplicate intent (0x10000000). The extra activity now exits before creating a WebView when the intent is a fresh launcher request above an existing task. Saved activity state and result delivery stay separate.

**Final signed APK** · Recheck with both permissions off. Open Quick from the command palette, leave it idle and press Home. After Home settles, relaunch with MAIN and LAUNCHER using flags 0x10200000 and 0x10000000 separately. Each returned to the original recorder above one Studio. A first rapid return left the task stopped, so visibility was verified on the settled repetitions. Back returned to the original project. The microphone was not reopened after this change.

At 420 × 892 CSS pixels, the adjacent click-only and metronome targets measured 44 × 44 without text. Tempo and Tap shared a vertical center. Metronome Settings, Input monitoring & latency, and Range, loop and punch focused inside their dialogs without overflow. Android Back dismissed each. Channel FX opened the mixer, which closed without an edit. Immediately before removing the temporary WebView forward, the saved document and both 240,000-frame channel fingerprints matched the pre-test values. Six WAVs remained, no active recording service or new permissions. Playback state is **pass**. Listening quality is **not_asserted**.

## 02, 03, 04, 05 · List named inputs without opening the default microphone

**Audient iD14 MkII on Mac** · The user approved input checks only. macOS reported 12 inputs and 6 outputs at 44.1 kHz. The default microphone was a different device. Initial enumeration in the headless shell had no named input. The installed full Chromium browser exposed the named Audient. An exact-device guard rejected all other requests. The real meter opened a single two-channel stream at 44.1 kHz, displayed both meters, stopped and released the stream. No recording, monitoring, calibration or output. Both levels stayed at the −72 dBFS display floor. This is **diagnostic_only** and does not verify isolation, electrical signal, routing or latency. No loopback cable was connected.

**fail** · The browser rejected the exact eight-channel request on this configuration. **pass** · The final UI gave a channel-count adjustment and opened no substitute stream. A named inventory no longer opens the default microphone. With labels hidden, the permission flow retires stale routes, preserves manual delay on denial and stops its temporary stream on timeout. Staff reviewed that race and recommended the timeout. The new width test reproduced the unhelpful generic error. Updated the earlier mono assertion to verify the reconnect instruction.

Final checks passed 1,619 web unit tests and 104 browser checks, with 85 conditional skips. Both new discovery checks ran on Chromium, WebKit and Firefox. See `id14-input`, `id14-eight`, `width-red`, `id14-final`, `inputs/input-discovery.txt`, `web-final-units` and `inventory-after`.

## Artifacts and handoff

The local private build folder above contains the signed Debug APK and web ZIP. APK signature, alignment, permissions, four ABIs, license files and 56 shared editor files passed verification. Both browser-only files (`_headers` and `sw.js`) appear only in the ZIP. The APK installed on the V2309 matched the SHA-256 below. See `android-latest` and `android-host-return` for the build, lint, instrumentation compilation and 20 host checks. Lint reported no errors and three existing warnings on Android Back API version, packaged JavaScript and a layout simplification. The SDK tool also warned about an XML schema version. No store package, deployment, provider sign-in or billing change.

| File | SHA-256 |
|---|---|
| `OpenStudio-99694975-debug.apk` | `b694e808e070c87cbe2575306e0737cd7c12934ac63aa09e610a386f7a0a0d84` |
| `OpenStudio-99694975-web.zip` | `7a4b095f1f793f5313748cdd09a7b8de33ad4c7918516789c280db53039e6cf5` |

A staff engineer independently reviewed each code checkpoint. The review covered static code, interactions, error handling, bounded work and the supporting evidence. Device and model measurements were performed separately. A matching sample fixture establishes only that specific output. Subjective audio quality is **not_asserted**.
