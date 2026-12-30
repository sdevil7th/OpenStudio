# Instruments, private sync and collaboration

28 December 2026 · Development build `bcb1ecf` · Both repositories on `codex/web-mobile-platform` · [Implementation log](work-log.md)

## Builds

Private files are under `/Volumes/External/Developer/Builds/OpenStudio`. The APK uses the registered debug identity. The web ZIP needs HTTPS or a loopback server. Keep real sign-in on the approved origins. Neither package has been published. The restricted site still serves its earlier editor. No access expansion, paid infrastructure, relay, DNS change or store submission was needed.

| File | SHA-256 |
|---|---|
| `Android/bcb1ecf/OpenStudio-Android-pilot-bcb1ecf.apk` | `d2ff33e523b65a1324a64955446589d010bb29e5aa2da37c77cf550d465a8b41` |
| `Web/bcb1ecf/OpenStudio-Web-preview-bcb1ecf.zip` | `6af85d3b57082e697f53be6ac83570f78caa6e3924bc580e4df471aebb5b57b3` |

The web shell digest starts with `89a972c7dc2b`. The sync changes were first tested with shell `0170e6a524ea` in `93638f6`. The later client additions show pattern details and sharing status. The subsequent mobile MIDI test only changes simulated event delivery. Qualifying a development package is separate from preparing a release.

## Desktop instruments and effects

**Historical host limitation** · This worktree used an older macOS host. The separate active desktop revision `9d99538` rejects Audio Units in `Source/PluginManager.cpp`. The tests with Apple instruments and ordered filters cannot be used to qualify that revision. Keep a rendered substitute.

Start with a collected copy of a trusted desktop project. Follow [Use desktop plug-ins](native-interchange.md). Choose an empty destination with a prepared instrument for notes or an empty audio track with the intended effects. Keep an editable Studio ZIP as well as the original desktop folder. A printed performance and an editable MIDI part serve different purposes. The desktop destination supplies the sound. In particular, the native Notes transfer does not carry per-note MPE. Use the MIDI file or private pattern exchange for that material.

**pass** · The [instrument test](../../tools/platform/native_voices.py) made a controlled MIDI part in Chromium, WebKit and Firefox. For each export it compared the complete desktop descriptor outside the expected MIDI list, checked paired events, velocity and timing, loaded the instrument, rendered, serialized the result and reopened it in a new process. Both [standalone probes](../../tools/platform/native_roundtrip.cpp) reuse the macOS Debug engine objects. They never open a physical audio device or touch existing sessions.

| Desktop target | Checked through each browser export | Native recalls |
|---|---|---:|
| OpenStudio synth, piano and drums | Instrument mode plus AUHipass followed by AULowpass with changed parameters | 18 |
| Apple DLSMusicDevice and AUSampler | Changed instrument level, restored state and ordered filters | 12 |
| AmpliTube 5.12.0 VST3 | [Audio mapping](roundtrip-checkpoint.md#native-plug-in-return), all 17 exposed controls, including a non-default value | 6 |

Each recall produced two one-second stereo WAV files at 48 kHz and 24 bits. All 72 contained signal. Each active file differed from its effect-bypassed counterpart. **diagnostic_only** · PCM differences and timings. **not_asserted** · Listening quality, the full desktop window and vendor editor, other plug-ins, CLAP, LV2, physical controllers and device latency. No plug-in binaries are included in either client.

## Personal cloud accounts

The following observations describe an earlier client. The [current private startup policy](../../frontend/web/sync/direct/README.md) extends a skippable check when new project parts verify.

**fail on the earlier pilot** · The deployed editor could restore the original audio from both private accounts. After an offline split, the receiving profile did not show the new two-clip project in time. The seven-second startup deadline was shorter than the observed network operations.

**pass on the private branch** · The revised client reads from the same checked manifest used to select a successor, then checks the remote version list again before adoption. Two inventories replace four. Direct startup allows up to two minutes. **Open local copy now** cancels the pending read. If an update is skipped or times out, review cloud versions before editing. Pending local edits, a recovered take, changed history, an incomplete version or competing branches prevent automatic replacement. Existing folder and companion options remain separate.

For each service, two fresh Chromium profiles on one Mac used the actual pilot authorization service and account. Only the Studio application files were supplied locally. Profile one created a new private synthetic project. Profile two used the recovery code once, reopened and verified all 96,000 stereo sample frames. Profile one split the clip offline and reconnected. Profile two opened both clips on its first restart and showed two versions. Both device sessions disconnected with HTTP 204 per run.

| Service | Initial verified save | Sender reconnect to verified | Receiver restart to both clips |
|---|---:|---:|---:|
| Google Drive, existing `drive.file` tester | 48 s | 211 s | 9 s |
| Hugging Face, approved Free personal account | 27 s | 14 s | 4 s |

Timings are **diagnostic_only**. A sender can take longer to upload than a receiver takes to check for a version. Leave it open until it says synced. The cause of the long Drive delay is unconfirmed. [Direct storage controls](../../frontend/web/sync/direct/README.md) and [managed history limits](managed-history.md) apply.

The earlier and revised runs left two small encrypted synthetic projects per provider. They occupy personal storage. Their disposable recovery codes were held in memory only. Existing projects were left alone. Device sign-out does not promise account-wide consent revocation or deletion of remote data. The test did not purchase storage or exercise deletion against either real account.

## Collaboration

Use [Share instrument patterns](private-collaboration.md#share-instrument-patterns) to check what each person is sending. **Sending audio only** is the default. Both sides can inspect the available pattern list. A separate per-track choice in each direction permits editable patterns. A trim or split does not disclose hidden notes. Accepting takes adds separate tracks with Undo and Redo.

**pass** · Two isolated browser profiles exchanged a pattern, changed a note, returned it, accepted it, undid and redid the acceptance and reopened the project. The [local network suite](../../frontend/web/collaboration/nearby.smoke.mjs) paired all nine combinations of Chromium, WebKit and Firefox on one Mac with real data channels. It checked rejection, interruption, resumption, controls, per-note MPE and the encrypted reply. No hosted media, signaling or relay service was involved. Separate physical peers and restrictive networks remain unverified.

## Repeatable regression checks

Local evidence is in `platform-qa/interchange-19f6034` beside the package folders on the external SSD. Do not copy account tokens, recovery codes, trusted project files or personal recordings into these checks. The following commands run from a prepared external checkout with the Debug objects, test browsers and frontend distribution already available. Set `QA` to a new directory on the external drive and use fresh output paths for native runs. The browser scripts intercept provider calls or restrict traffic to local origins.

```sh
# Current Mac build checks synth, piano and drums with Gain Phase and Graphic EQ.
python3 -B tools/platform/native_voices.py "$QA/instrument-run"
# Historical five-voice checks require an Audio Unit host with the Apple filters.
# Run only on such a build, in a separate new folder.
# python3 -B tools/platform/native_voices.py "$QA/au-instrument-run" --apple-fx
python3 -B tools/platform/native_roundtrip.py "$QA/effect-run"
OPENSTUDIO_CHECK_EDITABLE_PATTERNS=1 node frontend/web/collaboration/nearby.smoke.mjs --matrix
OPENSTUDIO_CHECK_SYNC_MONTH=1 OPENSTUDIO_CHECK_PITCH_SYNC=1 node --test tools/platform/check_direct.test.mjs
OPENSTUDIO_CHECK_CLOUD_EXCHANGE=1 node --test tools/platform/check_direct.test.mjs
node frontend/web/sync/direct/retention.smoke.mjs
```

| Test | Result | Evidence |
|---|---|---|
| Portable editor | 769 unit tests and 496 full-editor browser tests passed. Eight skipped for microphone emulation and Chromium-specific APIs. | `complete-units.log`, `package-web.log` |
| Desktop | 4,539 units and 408 browser cases passed, 37 skipped. Debug rebuilt. Existing frontend JS and CSS hashes matched. | `desktop-units.log`, `desktop-debug.log`, `desktop-browser.log` |
| Native returns | Both the live-test client and the packaged build passed all 36 recalls. | `matrix-final.log`, `amp-final.log`, `voices-package.log`, `amp-package.log` |
| Approved accounts | The original and revised outcomes are separate. Only the latter passed offline edit delivery on restart. | `session-1.log` through `session-4.log` |
| Simulated month | 192 offline edits and 384 forced renewals passed over 32 simulated days per provider and engine. Drive retired eight eligible fixture records in each browser. Hugging Face received no cleanup requests. | `month-final-drive.log`, `month-final-hf.log` |
| Delayed restart | Cancellation and a separate 8.3-second provider response succeeded on both connectors and three engines. Concurrent history changes stop adoption. | `slow-again.log`, `slow-hf.log`, `sync-tests.log` |
| Private exchange to synced project | Six cases passed with two owner profiles and one guest without storage access. The guest returned a new instrument track. The owner accepted it, and the other owner profile reopened both editable notes. The storage APIs were simulated. | `cloud-exchangedrive.log`, `cloud-exchangehf.log` |
| Offline browser upgrade and rollback | The previous `a100816` preview upgraded to the exact development package. The session, audio and cached assets survived upgrade and rollback. | `upgrade-package.log` |
| Authorization and retention | 32 local authorization checks across both runs and three managed Drive worker cases passed. | `authorization.log`, `authorization-runtime.log`, `retention-current.log` |
| Private local room | 18 server cases and three browser runs passed using temporary databases and local connections. | `room-units.log`, `room-browser.log` |
| Delayed sync and guest reply | Chromium with Drive and WebKit with Hugging Face passed a real 92-second offline hold, delayed restart, eight simulated days and an editable reply. Providers were intercepted. | `cloud-exchange-idle-drive.log`, `cloud-exchange-idle-hf.log` |
| Android phone and tablet | 71 screens over six offline cold starts. Restored the saved WAV job and 7/8 meter. Only beats 1, 3 and 5 were highlighted as accents before and after reopening. Microphone permission remained denied. | `final-android/verified.log`, `final-android/accents.log` |
| Android | 11 host cases passed. The signed-out scheduler rejected offline dispatch, retained the periodic job across reboot and retired stale jobs. | `android-host.log`, `dispatch-repeat.log` |
| Package checks | Signature, alignment, permissions, four CPU architectures, bundled editor and licenses passed. No Android lint errors. Four warnings involve the message feature check, JavaScript in the packaged WebView and the recorder layout. Browser build retains a chunk size warning. | `complete.log`, `complete-build.log`, `complete-web.log` |

See [the log](work-log.md) for the first failed runs and changes made before repeating them. The [provider test](../../tools/platform/check_direct.test.mjs) expires access when the receiving profile starts navigating. It continues to reject access until each test client actually renews. This avoids granting fresh access just because a cancelled worker received a simulated 401.

## Remaining scope

- Repeat the personal storage test over seven actual days and separate devices. A simulated clock cannot establish natural refresh, quota behavior or real background operation. Keep provider data private.
- Test physical Android phones and tablets and the Apple Home Screen app on iPhone and iPad. Include interruption, input, external controllers, authenticated background dispatch where supported, and cross-device transfer.
- Keep visible desktop project recall, additional vendors, listening and live latency checks open. All audio quality judgments remain **not_asserted**.
- Keep publication, public sign-in, community hosting and store submissions on hold. No changes to the existing free plans or website are required for these checks.
