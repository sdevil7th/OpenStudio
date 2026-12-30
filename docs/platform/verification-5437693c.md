# Follow-up on the 30 partial workflows

Private branch `codex/web-mobile-platform` from `5437693c`. See the [checklist](editor-delivery.md), [acceptance table](parity-99.md) and [work log](work-log.md). All QA fixtures and builds stay on the external SSD in `Developer/Builds/OpenStudio/platform-qa/followup-5437693c`. Local simulations do not qualify physical hardware, live accounts, or elapsed weeks of use.

## 1 · 84 · Provider retries and downloaded updates

The desktop scheduler keys automatic work by project and file, and its monotonic retry deadlines also distinguish the provider. A tab switch or save cannot shorten a provider pause. Stale Save As acknowledgments cannot retire a newer queued save. An interrupted upload hands the prepared generation to the helper for verification without preparing the same audio a second time.

On a pending phone update, **Missing or changed download? → Download fresh copy** renders a new local checkout, preserves the original files and queue, and rechecks the cloud version before publishing the new receipt. Existing consent expires. An intervening edit can leave an extra, unused local folder but does not move sync. The action uses the existing account and space for a second copy. It never deletes an earlier project.

Staff found the duplicate-render risk and the stale retry message. After corrections, seven scheduler checks and 61 offline helper tests passed. A test initially wrote two competing revisions from the same simulated base. Reopening that fixture before its second write now covers ordinary succession separately from conflicts. Both provider fixtures cover a damaged download, restart, a fresh receipt and an out-of-date approval. The 32 Chromium and WebKit desktop dialog checks use a stubbed native bridge. Helper types and bundle passed. Retry holds are in memory for this run of the desktop app. A real-account soak and device revocation remain open.

## 2 · 01–06 and 13 · Input lifetime and recording recovery

Transport callbacks are bound to the run that installed them. Retired worklet, MIDI and feed errors cannot end a newer take. Invalid multi-input samples stop the transfer before storage without discarding earlier frames. Permission denial leaves manual timing alone, while a missing route invalidates its compensation.

New journal blocks record their asset, ordinal and a CRC over channel samples and clock timing. Readback stops at the first mismatched block and preserves the journal. Earlier formats remain readable. This detects accidental corruption at readback only. The host owns the extra checks outside the AudioWorklet.

Staff reviewed both stages. 63 focused unit tests passed. The first type check caught an optional transport stop reason. In the 267-case run, 189 passed, 77 were skipped and a test tried to apply an unchanged manual delay twice. It now sets the value once and checks both outcomes. The corrected case and all four new capture regressions passed in Chromium. All microphone streams were synthetic. Android notification, background, interruption and hardware route behavior remain unverified.

## 3a · 14 and 27 · Arrangement and shortcuts

From a folder heading, select the full subtree and rename, move or dissolve the visual folder. Refuse collisions or placement inside itself. Empty channels can be inserted adjacent to a focused track with the same visual folder. Routing is unchanged. Desktop profile export lists shared IDs, translated actions and omitted bindings before a copy is written. Import preserves foreign overrides and still requires conflict review and Save.

Staff reviewed focus, name validation, narrow screens, key equivalence and platform scope. 36 combined unit tests passed. All folder and keyboard cases passed on the three browser engines in `p3-edit`. The standard width tests do not qualify a physical keyboard, screen reader or tablet.

## 3a and 3c · 28 and 19 · One editor owner and moves across tracks

The optional browser mixer opens a blank window with the existing strips, theme and history. It loads no second application, project or device. A blocked popup leaves the existing mixer visible. Returning explicitly reveals the local mixer. An owner dialog, recording or a hidden owner blocks editing. Closing a parked project also retires its precise Undo or Redo transition after durable closure. A failed archive leaves both transitions available. Android WebView does not offer a second window.

With Clip ripple on, horizontal and diagonal drags and Move to tracks use the reviewed destination. Only the selected clips change rows. Following clips retain their original rows and receive the time delta. Fixed-time moves leave other starts unchanged. Check the source and destination mix and any anchored data before confirming. Final collisions, source protection and take alignment are checked before one history entry.

Staff checked stale window events, popup denial, archive failure, collisions, touch and history ownership. The first 57-case run lost the Firefox click reply because Return mixer had already closed its window. The test now pairs click with a close event and validates the restored dock. The 174-case combined run (including the rack work) had 172 passes, two skips and zero failures. The focused ripple and pointer unit set passed 29 cases. Actual split-screen behavior on a tablet remains open.

## 3d · Send position, rack macros and monitored tuning

A pre-FX auxiliary send branches from channel audio before inserts, mix assistance, ducking and channel fader. The saved send level and its automation multiply. Mute, solo, group and bus routing still apply. Single-track and batch controls share the same model. Print a reference for native interchange where one main route cannot represent the parallel path.

The rack can assign individual compatible targets, reverse their range, adjust the response curve or hold the initial value. Endpoint pairs stay on this device. Curves require a current reader. Applying the result records one history step.

Live tuning shows dry input pitch and clears stale readings on stop. A silent or unmeasurable probe keeps the dry path. This is a screening check on synthetic inputs. Hardware timing and listening remain unverified.

Staff reviewed all three changes, including pre-FX send ownership, bounded pair storage, render and live routing, dry journal isolation and worklet overhead. Focused routing, rack and voice sets passed 47, 43 and 33 checks respectively. The combined browser run in `routes` with MIDI included had 125 passes, four skips and no failures. A concurrent A1 naming error in `p3-build3` was corrected before this run.

## 3d · Local delivery and acceptance

Cancelling a picker retains the prepared file for a deliberate retry. A platform handoff cannot tell us whether another app subsequently delivered it. Android cancel and failure use different paths. Unit run `exports-unit` passed 85 cases including export, route trace and bridge tests. The `exports` browser run passed all 33 cases, including LSTM and picture tests. With `OPENSTUDIO_VERIFY_EXPORTS=1`, independent FFprobe inspection and FFmpeg decode read the full 48,001 stereo frames for WAV, AIFF and FLAC from all three engines. Chromium also produced M4A and MP4 with 48,001 decoded audio frames and an independently decodable 720 × 720 cover in MP4. Firefox and WebKit followed encoder fallback paths. Staff approved the change. These are short synthetic fixtures, with device choosers and long hardware exports still open.

Staff rechecked the feature matrix. The local baselines for #19, #28, #47 and #51 now cover reviewed cross-track clip ripple with fixed timeline guides, project switching and the linked browser mixer, selectable send positions and editable bounded rack assignments. They do not promise moving guides, independent native windows, arbitrary plug-in graphs, hardware routing or identical native recall. #27 retains its screen reader requirement.

## 3e · Hardware controls and amp admission

Classic receivers can opt into single-voice expression on a chosen channel. Polyphony and out-of-range bends do not fall through silently. A missing output must be found and reviewed again. Staff found a rounding error at the positive end stop. The correction permits only half a source tick at a centered global wheel. Both signs of the 12 and 24 semitone boundaries and one-tick overflow passed in the 36-case set. The `routes` run exercised the UI with synthetic ports.

NAM checks all four sustained windows separately. A different amp or cabinet clears the headphone acknowledgement. Offline rendering and monitoring share weight checks. The shorter cabinet limit applies only to live monitoring. Staff caught a stale A1 name during the refactor. The corrected unit set passed 29 tests. All 12 `nam-final` cases passed with one worker in 49 seconds, with offline LSTM and saved amp coverage in `exports`. **diagnostic_only** for synthetic timing. Physical monitoring and subjective quality are **not_asserted**. No thresholds or signal processing were relaxed.

## 3e · Desktop returns

The mobile backup preflight now checks current and recalled master and assisted mix settings before offering native interchange. Protected backup mode disallows hidden gain, pan or insert assistance on a dry target. Unprotected selection can still proceed after a warning, and master settings apply. Staff found an ES2020 incompatibility and a malformed snapshot case during review. Both were addressed before the 39-case passing run. The `native-picture` suite passed 49 cases with two synthetic worker skips across native backup, preflight, cue, picture and stem UI. Third-party plug-in rendering still belongs on its original host.

## 1 · Desktop build follow-up

All 4,572 desktop unit tests passed. The separate strict TypeScript build then caught a possibly absent cleanup callback in the new watcher fixture. Staff approved a setup assertion, all three watcher tests passed again, and `desktop-bundle2` and `native-build` passed. CMake updated the private Mac Debug bundle. Code signing verification and a direct comparison of the packaged web entry passed. The build reused existing native objects. Vite emitted chunk-size and source map warnings.

## 4 · Local separation

Run first window, Run next window and Resume allow a long selection to progress one step at a time. Each new worker checks the selected file again. A window is published only after both channels, all chosen parts and overlap are available. An unavailable next allocation preserves the previous prefix. Resume keeps only in-panel progress. Leaving the panel loses it.

Staff examined both hops, authorization, quota and immutable prefix reuse. The new equality boundary fixture initially supplied an unrelated clip. It now installs that exact trimmed clip in the fixture. All 29 tests passed with three times the hop and one frame beyond. The browser scenario exercises cancellation, selection changes, incremental progress, final review and Undo. Only the inference boundary in that scenario is simulated.

**pass** · Private Chromium tests of actual local weights with synthetic stereo sweeps ran BS-RoFormer SW (six parts) and DeFormer S and M (twelve each) on 8,193 frames. All three passed cancellation, insertion, Undo, Redo and reload. A 245,761-frame BS run also paused after windows one and two, then resumed and finished. No new downloads or weights in either package.

**diagnostic_only** · 3.86, 46.52 and 143.65 seconds respectively for the small fixtures. 82.93 seconds for stepped BS. These include startup, can overlap other tests and are unsuitable as speed comparisons. **not_asserted** · product audio quality, long-song thermal behavior and mobile hardware.

## 2 and 3e · Interruption and native transfer follow-up

When a graph loses an input or changes width without a browser event, the worklet marks that specific reason. The host rechecks the route before closing its tracks, retires stale calibration and keeps valid packets. Invalid data and storage errors do not imply a device change. Staff reviewed ordering and task ownership. All 41 focused units and six Android host checks passed. The `music-input` run passed 96 cases with 69 skips, including Chromium's synthetic device cases. Those skips include engines missing the emulation hooks.

The separate `native-phone-5437693c` run used local Chromium at phone width, synthetic PCM and the actual desktop Debug audio engine offline. It exercised reference import, level and fractional tempo changes, desktop return and reload. **pass** · floating comparison delta 0, 16-bit reopen maximum sample delta 0.000016. **not_asserted** · listening and parity for a real song, third-party instruments or a physical phone.

## 4 · Job returns and translated cues

A 288,001-frame DeFormer S run also finished through both explicit pauses with all twelve outputs. **diagnostic_only** · 144.54 seconds.

Instrumental replies keep their requested start and full audio by default. A shorter current selection starting on that exact frame can trim the new clip edge. Preview, time limits and marker warnings use the selected duration. **Use full source at this position** restores the full length. The browser run exercised insertion, Undo, Redo, reload, untrim and fractional tempo without generating music.

A linked translation keeps the current speaker and cue. A detached reply uses its own time, even when another line has identical words. Wording edits require review again and leave the encrypted file untouched. Oversize or invalid text cannot enter the preview or project. Staff approved both flows. All six offline returns using the installed English-to-Spanish OPUS model and the Mac system voice passed across the three engines. The `voice-compare` suite passed 100 cases with two skips. Complete ACE-Step weights were absent. That workflow uses synthetic audio replies here.

## 4 · Picture and dialogue

Pin a source point within picture trims to the current playhead and nudge the offset in frames using an explicit timing grid. Fractional rates step from the original anchor to avoid rounding drift. The alignment stays local. Compare a candidate dialogue take against the approved take over the same cue window, with a common peak allowance. Switching or leaving a comparison disconnects its sources. These previews make no project edit.

Staff rechecked the WebKit cleanup path. Eight picture and 24 comparison unit tests passed. `voice-compare` includes picture and cue changes alongside pitch and rack audition regressions. **not_asserted** · actual decoder drift on long video, lip sync and listening quality.

## 5 · Release kits and private submissions

A fresh browser profile can restore the project archive and import an older v1 release kit for review. The kit carries metadata only. Reconnecting the project is separate and explicit. Counts on My links cover visible links on the owner's current page, with no visitor telemetry. Showcase consent and host authority are checked again after a prompt or membership change.

Staff approved the restricted scope. All 16 focused unit tests and 18 browser tests passed, including fresh storage and independent local profiles. The room uses test responses. #88 now meets the private local release-kit baseline. #94 and #96 still exclude click analytics and a curated external directory. Nothing was published and no service was added.

## Android and mixer review

The Drive reply handler rechecks the Android message listener and Activity before responding, including the busy case. A closed WebView cannot receive or replay a code on its replacement. Quick now clears the ready hint while starting an optional background take, avoids repeating unchanged status announcements and formats saved blocks and frames by quantity. Staff reviewed both changes. All 18 Android host tests passed, including the synthetic long WAV, service doubles, Drive cancellation and detached replies. These checks did not use a phone.

A 320-pixel touch test reproduced a 36-pixel button in all three engines. Increasing the dock controls to 44 pixels passed 111 workspace and transport checks. Screenshot review found an eight-pixel vertical offset between master and channel faders. Matching the mono and pan rows brought the fader endpoints into alignment. All 12 final mixer checks passed, including touch centers, button sizes, Undo and geometry at 320 × 568, 568 × 320, 1024 × 720 and 1024 × 768. Staff rechecked the changes.

## Performance and long picture checks

The single-voice hardware path now reuses successful scans of unchanged clips for the same receiver range while the owning hook is mounted. Failed scans, port allocation and actual wire output are always checked. Staff rechecked identity, range changes and lifetime. All 38 focused tests and 1,424 portable units passed. Offline helper tests passed four cases, including safe cancellation and missing local models.

The long-picture fixture is a 5.1 MiB synthetic silent pattern. On a verified external QA volume run the command below, set `OPENSTUDIO_CLOCK_FIXTURE` to the absolute output path and select the `a long source` test in `web/e2e/picture.spec.ts`.

```sh
ffmpeg -nostdin -f lavfi -i 'testsrc2=size=64x36:rate=30000/1001' -t 1800 -an -threads 1 -c:v libvpx -g 30 -b:v 22k -deadline realtime -cpu-used 8 clock-30m.webm
```

**pass** · Playback sought to 1,795.125 s, recovered after a forced pause and wrong seek, looped three times and landed at the paused cursor in Chromium, WebKit and Firefox. **diagnostic_only** · The initial Firefox sample differed by 937 ms on a one-second loop. Two further runs per engine separated the boundary from the middle. WebKit reached 997 ms raw at an edge. Middle maxima across all six runs were at most 61 ms. Completed recoveries were observed within 25 ms of sampling the UI cursor wrap. The ruler, media element and decoder update independently. The final test also counts missed recoveries. **not_asserted** · continuous 30-minute drift, decoded frame identity or lip sync.

## Final verification · private build fa3f2a2a

Of the 30 initial partial workflows, 19, 28, 47, 51 and 88 reached the scoped local baseline. The [99-workflow acceptance table](parity-99.md) records the remaining work by ID. Totals are 63 local, 25 partial, five desktop and six deferred.

- **pass** · Desktop 4,572 unit tests, three watcher retests and 32 desktop dialog cases. Final frontend type build and CMake Debug bundle passed. Signature and copied index checked. The final headless synthetic phone-width browser → native desktop → browser run matched the earlier floating and 16-bit results.
- **pass** · 1,424 portable units. The final combined browser set passed 179 cases with one WebKit synthetic microphone skip. The last three picture cases counted zero missed wraps. They used the actual 30-minute file over a short loop. The scoped runs above overlap. Do not add their counts.
- **pass** · Two fresh profiles per provider and engine reached broker day 32 in Chromium, WebKit and Firefox for both Google Drive and Hugging Face. This tested token renewal, offline edits, undo and redo, restart and restored revision contents against local fixtures. The monthly tests started before the last mixer styling and MIDI cache changes. The final build also passed two standard Chromium transfers. **not_asserted** · real accounts, elapsed weeks or a phone-to-Mac live transfer.
- **fail** · The first monthly runner has a nonzero aggregate exit. After both of its Chromium cases passed, the duplicate engine runs were stopped intentionally. WebKit and Firefox ran separately and each exited successfully with both monthly cases passed. See `providers-final`, `providers-webkit`, `providers-firefox` and `providers-chromium-final`.
- **pass** · All 18 Android host tests, offline Debug assembly, instrumentation source compilation, lint, signature, app identity, permissions, four ABIs, byte alignment and notices. The two remaining lint warnings concern the editor WebView's JavaScript setting and the separate sized logo and title. The 55 shared editor assets match the web archive byte for byte. Only `_headers` and `sw.js` are web-only.
- **not_asserted** · physical devices, audible quality, installed third-party plug-in fidelity, long uninterrupted capture or video sync, actual ACE-Step generation and public service behavior. No installation, publishing, hosted changes, paid compute or billing changes.

| Private artifact in the QA folder | SHA-256 |
| --- | --- |
| `OpenStudio-fa3f2a2a-debug.apk` | `905a74e266d93284cecfbe8352b163b501000ed7ff7f3341c401a12da0305b96` |
| `OpenStudio-fa3f2a2a-web.zip` | `4791aaf9cb6641d56bdb13118b81796838734e0569d58fccdeb10f3b2f9e467c` |
