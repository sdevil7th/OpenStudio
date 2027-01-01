# Web and mobile editor verification

28 December 2026 · OpenStudio `053d6a4` through `b3b3feb` · Website notes `e114319` · `codex/web-mobile-platform` in both worktrees

This development build is local. Nothing was published or promoted. The public site, restricted web editor, live authorization service, client registrations and billing settings are unchanged. The Android package is a private debug build for the registered pilot. Apple remains a browser and Home Screen target. No subscription, paid infrastructure, model download, GPU service or storage account was added.

## Locate the build

Files are under `/Volumes/External/Developer/Builds/OpenStudio`. Prior packages remain separate. The Android build has the same app ID as the previous debug pilot. Retain a project ZIP before switching versions. Clearing local app storage can erase sessions.

| File | SHA-256 |
|---|---|
| `Android/b3b3feb/OpenStudio-Android-pilot-b3b3feb.apk` | `bf026722c0ed8d1a17b2461e2c77421bd50ff3a926617b195b3544940a772788` |
| `Web/b3b3feb/OpenStudio-Web-preview-b3b3feb.zip` | `b72a05783b1a41c2751b883347ab05c77fc684e54903352a501d1d40f87fac64` |

Open `Web/b3b3feb/OpenStudio-editor-review-b3b3feb.html` directly for an offline comparison with the previous layout and desktop frontend. Twelve screenshots rendered and switched at 320 and 1366 px wide. The editor ZIP itself needs a secure web origin or local preview. The sign-in service accepts only the approved clients and origins.

## What changed

| Area | Working path | Remaining work |
|---|---|---|
| Automatic sync | [Adaptive packing](automatic-storage.md) restores a 1,024-source session within the existing encrypted page limit. Managed Drive retirement keeps a recoverable history. | Live, authenticated device conflicts, sleep and revoked access. Automatic remote removal in mutable Hugging Face buckets remains disabled to avoid deleting another writer's data. |
| Desktop feel | Project strip, resizable lower mixer, keyboard focus, [19 pointer profiles](mouse-parity.md), drag and copy, [custom actions and toolbar](../../frontend/web/README.md#desktop-controls-and-precise-edits). | The desktop store, JUCE bridge, Konva view and native plug-in windows are separate. The portable UI reuses compatible controls, profiles, action definitions and history. Compact layouts keep their own touch sheets and gestures. |
| Timing and arrangement | [Tenths of a BPM, click-only monitoring and practice](timing-parity.md), loop seek and Pause, [position and source frames](clip-timing.md), group selection, locks and protected printed audio. | Variable tempo maps and sample rates, warp, curved crossfades and full take playlists. |
| Mix and sound | [Live strips, meters and Touch](mixer-controls.md), [seven ordered offline slots, presets, bypass and pitch targets](rack-parity.md). The edited name survives reprinting and restoring dry. | Latch, live insert processing, sends, hardware routing and complete graphical pitch controls. Live NAM is limited to the qualified legacy A1 and short cabinet path. Keep the [timing gate](../../frontend/web/live/nam-performance.md). |
| Instruments and exports | [Eight-bar patterns, held notes, expression, pitch bend and MIDI capture](midi-parity.md). [WAV depth, channels, sample peak normalization, dither, selection and region batches](render-parity.md). | More controller types, native instruments and plug-in interchange, extra render codecs and sample rates. |
| Desktop transfer | **Desktop arrangement · ZIP** retains tempo and meter. The desktop validator accepted 137.3 BPM in 7/8 and the boundary cases. **Editable project · ZIP** retains the portable settings and its backward-compatible audio descriptor. | Instruments and rack inserts transfer as audio. Full takes include trimmed material. Portable clip gains, fades, pan and automation need a separate rendered mix for exact listening. A desktop overdub still uses its original project. Real native playback of a transferred arrangement needs listening checks. |
| Stems and AI | [Local installation checks](../../tools/platform/stem-handoff.md) examine BS-RoFormer SW and DeFormer S/M before audio staging. The encrypted transfer, audition and selection paths run separately from inference. | Missing authorized checkpoints, compatible runtime and DeFormer source package. The checks never substitute another model. Verify rights, memory, cancellation and sound before offering inference. On-device ACE-Step generation remains unqualified. |
| Collaboration and creator services | Existing encrypted handoff and review, private credits and splits, and [invited community](../../services/community/README.md) tested on loopback. | Separate-network peers, simultaneous editing, shared identity, abuse handling and sustained moderation are outstanding. No public feed, music hosting, payments or distribution. |
| Hardware and publication | Local-only testing and Android emulation. Offline rehearsal with the previous web archive. | Physical Android phones and tablets, iPhones and iPads, store and release gates. Keep publication last. |

## Evidence

Logs and local checks are under `Developer/Builds/OpenStudio/platform-qa/parity-053d6a4` on the external SSD. The `final` directory holds the final bundle checks. Intermediate and failed runs are retained separately. See the [work log](work-log.md) and [previous baseline](december-28.md).

- **pass** · 480 portable tests in 76 files. All 266 applicable browser cases passed across Chromium, WebKit and Firefox. Seven skipped cases cover three missing simulated microphone cases in WebKit, two non-Chromium directory cases and two non-Chromium controlled input cases. Browser emulation does not certify iOS.
- **pass** · 4,539 desktop tests in 353 files, 26 project cases repeated separately, 58 browser regressions for mixer, automation, NAM surfaces and export. No change under `Source` or `frontend/src`. Desktop build and CMake Debug passed. The baseline index JS and CSS checksums matched and the Debug app's copied web UI matched `frontend/dist`. Build logs retain the Vite chunk-size warning and desktop Tailwind source-map warning.
- **pass** · Six final simulated direct-account round trips, two browser and Python exchanges, three in-memory managed retention checks and a 29-revision high-count restore. No personal files, live tokens or remote cleanup were involved. Four public website entry tests passed with promotion disabled. The private room passed three browser runs. Nineteen additional local package, pairing and community checks passed.
- **pass** · Previous web ZIP to final shell, offline recovery and rollback with session and audio intact. All 32 web archive entries match the built files. Final shell digest `821fd2b3481bac598df2f06def60d5af0fee2c94aa6eda4a0814a444d905cf71`. Gradle staged that tested output offline. Debug APK build, lint, test APK and verifier passed, including 30 editor files, licenses, signing, permissions, alignment, registered client and four ABIs. The separate Android 16 dispatch test verified offline job refusal, periodic registration through a reboot and stale job retirement while signed out.
- **pass** · Offline synthetic microphone run with 31 backing tracks plus the new take. Reopened 735,744 recorded frames with zero pending chunks. The 32-channel transport advanced through four seconds and exposed channel and master meters. This is a short signal-path regression.
- **pass** · [Streaming regression](../../frontend/web/stream/probe.mjs) in Chromium, Firefox and WebKit. A single synthetic source at 16 offsets generated 2,637 pages per browser. All 43,200,000 frames of each 15-minute WAV matched the independent PCM reference. This exercises streaming and rendering. It does not measure uninterrupted real-time capture.
- **diagnostic_only** · Browser timings, sample comparisons, reported peak levels, memory and emulator observations. No hardware or subjective inference follows from these numbers.
- **fail** · Local installation readiness for the specified BS-RoFormer and DeFormer packs. The readiness and conversion suite itself passed 19 tests. Earlier device-specific [NAM results](../../frontend/web/live/nam-performance.md) still apply.
- **not_asserted** · Physical interfaces, dropouts or latency on phones, thermal or battery limits, listening quality, real provider transfers from the new APK, real model inference and public service availability.

## Android and authorization

The isolated sign-in tests passed 32 of 32, including the Pages, Worker and D1 path in the local runtime. The first invocation skipped that case until the installed Wrangler test directory was supplied. No service deployment was needed.

The final APK passed in-place updates on two disposable Android 16 emulators without accounts or microphone access. The phone retained eight tracks, a note, click accents and a 40% first-strip fader after a cold restart. The tablet retained three tracks, a note, the click, a 49% second-strip level and snap. Its ruler switched back to bars and persisted through a second restart. The earlier phone run used a previous package and is logged separately. Consult `final/emulator/verified.log` for the final phone and `emulator/verified.log` for the tablet. WebView emitted cache and seed diagnostics. Crash buffers were empty and no application hang was observed in the sampled logs. Base image sizes and modification times matched after shutdown.
