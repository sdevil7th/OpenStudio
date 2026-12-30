# Storage reliability and portable editor checkpoint

28 December 2026 · App worktree `codex/web-mobile-platform` from `30f7482` through private client `3c71a34`. Website guide `8ba9655`. The active desktop checkout stayed at `9d99538`. [Checklist and scope](editor-delivery.md) · [Earlier audit](workflow-checkpoint.md) · [Work log](work-log.md#28-december--storage-reliability-from-30f7482) · [Editor instructions](../../frontend/web/README.md#private-editor-update--3c71a34)

**39 local baselines, 49 partial, 5 desktop and 6 deferred.** The earlier audit recorded 25 local and 63 partial. Fourteen more of those 63 now meet their named portable targets. The remaining 49 include engineering work as well as hardware, time and account checks. A checked row means the specified local test passed. It does not certify acoustic quality, desktop equivalence or launch readiness.

## Storage results

- **pass · foreground recovery**. A direct save worker that stops making progress for ten minutes is retired. The editor waits for the current durable checkpoint, respects existing holds and uses the latest saved revision. Offline edits, a late worker message, a stalled checkpoint and provider retry limits have automated coverage. There is no new permission or deletion rule.
- **pass · account checks on `38c7a82`**. Two fresh Chromium profiles on one Mac connected to each approved private account in turn. Each second profile restored cue text, chords, record protection, pad settings and 96,000 stereo frames. After one offline split the sender reconnected and the other profile picked up the edit without a manual upload. History contained two versions. Both device disconnects returned HTTP 204 per service. One new private encrypted synthetic project with two versions remains on each account. No existing projects were changed. The Hugging Face harness kept idle loopback sockets open after completing both disconnects. The test process was stopped after browser shutdown.
- **pass · controlled failures**. The [direct test](../../tools/platform/check_direct.test.mjs) uses intercepted storage APIs and a local authorization fixture. On `62bbc7f`, `OPENSTUDIO_CHECK_SYNC_STALL=1` dropped one save before it reached a worker. The test shortened the ten-minute alarm to 200 ms and left the persisted one-minute hold unchanged. After reload the six engine and provider combinations made their first request 60.782–61.591 seconds after reconnect. Another run advanced the authorization clock through 32 days per pair. All 192 restores passed. Each simulated Drive run retired eight eligible history versions. Hugging Face retired zero. Only eligible managed Drive history is automatically retired. A provider limit pauses syncing. Studio never buys capacity.
- **pass · independent native comparison**. The [desktop probe](../../tools/platform/native_offsets.py) compared a continuous split and a second arrangement containing a gap and tail. The split is at frame 38,400. The second arrangement copies 24,403 frames from offset 61,217 to position 55,211. Independent checks compare the entire 96,000-frame stereo result including silence. The desktop document reader checks static channel pan, polarity, record-safe and master controls. Keep a print for native inserts, group pan and send behavior.
- **not_asserted** Seven days of elapsed use, real account revocation and quota pressure, separate physical devices and unattended background operation. No unattended sign-in or week-long job was left running. Rerun the account exercise on an isolated project on two authorized devices. Compare the controls, PCM, recovery code path and conflict history after sleep, reconnect, token renewal and an offline edit. Use controlled fixtures for destructive and quota cases.

## Changed local baselines

| Rows | What the check now covers | Boundary |
|---|---|---|
| 83 | Editable archive, mixed project transfer and native source offsets | Portable document subset |
| 26 | Three named screensets, surface and accent choice, focus visibility and local recall | No native window geometry or third-party themes |
| 22 | Half and double tempo comparison, timing groove import and export | Groove velocities do not affect audio |
| 49, 52 | Strip mapping, mix presets and stock rack exchange | No foreign plug-in hosting |
| 80 | Consolidate before inserts, freeze after them, return to the original | Fader, automation, sends and pan stay live |
| 30 | Focused typing, independent touch contacts, note release and MIDI take Undo | Touch injection in Chromium, real hardware pending |
| 37, 42 | Direct sample capture and import, slicing, mapped pads and transfer with new IDs | 16 pads, 30 seconds per source and 64 MiB per kit, no folder index |
| 41, 43 | Three desktop sessions, twelve sounds, six beat patterns with separate MIDI parts | Portable instruments and sixteenth-note timing |
| 64 | Extend or fill a pitched clip or adapt it to chords | Grid-aligned, whole clip at a stable tempo |
| 72 | Three local mastering treatments and separate 24-bit WAV | Sample peak and RMS comparisons only |
| 89 | Optional private remix instructions, source credit and revision in an encrypted exchange | No rights check or enforcement after delivery |

## Remaining implementation and checks by priority

| Priority | Unchecked partial rows | Next work and exit test |
|---|---|---|
| 1 · Storage | 84 | Complete the elapsed and two-device exercise above. Verify the latest compatible clients can restore the older project after a reconnect. |
| 2 · Platform | 01–06, 13 | Test actual interfaces, input and output loss, focus, OS kill, full disk, calibrated placement and monitored versus dry recordings. Qualify the Android foreground recorder independently. Keep iPhone and iPad recording in the foreground. |
| 3a · Workspace | 14, 27, 28 | Inspect narrow and tablet navigation with real touch, VoiceOver and TalkBack. Isolate per-document history, pending saves and recording ownership before allowing concurrent project tabs. |
| 3b · Click | None | Retain the accent, reload, count-in and dry recording regression when routing changes. |
| 3c · Editing | 11, 19, 21 | Map desktop take banks by stable source index, preserve layered transitions and extend free positioning. Compare nonzero offsets before and after ripple, timing and native exchange. Audition pitch and duration changes. |
| 3d · Mix and delivery | 47, 51, 53, 54, 79 | Implement additional sidechain and parallel routing with identical live and offline graph checks. Exercise monitor delay and difficult vocal passages. Qualify other delivery codecs separately. |
| 3e · Instruments | 31, 32, 34–36, 38, 39, 56, 57, 59 | Add articulations and changing MPE zones, broader chord placement, assignable lanes and triplet steps, multisample mapping and quantized live scene capture. Check multiple devices, NAM models and supported native plug-in returns. Active desktop rejects Audio Units. |
| 4 · AI and media | 60, 61, 63, 65, 68, 71, 73, 76, 77 | Check sustained local separation within device limits, an actual permitted generation job, interrupted work and candidate recovery. Extend arrangements, automatic mix options, language pairs, video timing and dialogue approval. Keep weights private and respect usage restrictions. |
| 5 · Community | 85, 86, 88, 90–97 | Extend team permissions, separate-peer collaboration and opt-in notification handling. Check data removal, moderation capacity and independent operators before any network service. Validate exports with an authorized distributor only when publication is approved. |

The six explicit deferrals and five desktop decisions are listed individually in [editor delivery](editor-delivery.md). This work added no hosted storage, recurring service, paid API, public music uploads, billing enrollment or public deployment. The app can still work locally when a free service or user storage reaches a limit.

## Private packages

Files reside under `/Volumes/External/Developer/Builds/OpenStudio/`. These are development artifacts. No model weights or personal project files are part of the downloads.

| File | SHA-256 |
|---|---|
| `Android/3c71a34/OpenStudio-Android-pilot-3c71a34.apk` | `6f6ffd370ac87f9a53ecefac0f01de84546a6a853c30589800213bc8df4c96f7` |
| `Web/3c71a34/OpenStudio-Web-preview-3c71a34.zip` | `b4e8bab440aaeb2ef50a35eddf1f9388762673ad4abf8f7bab536be75b5a7329` |

## Evidence

Local evidence is under `platform-qa/reliability-30f7482/` on the same disk. Earlier `schema-*` files cover `38c7a82`, `final/` covers `62bbc7f` and `verified/` covers `3c71a34`. Account logs omit sign-in links. No codes or provider responses are required to verify the checklist. Run `node tools/platform/check_workflows.mjs --desktop --since=30f7482` to verify identities, references, counts and the 14 changes in classification.

| Result | Scope | Evidence file or location |
|---|---|---|
| pass | 831 portable unit tests, 135 files. TypeScript and web build passed. | `packs-units`, `packs-build` |
| pass | Chromium, WebKit and Firefox, 633 passed, 33 skipped, no retries or failures. Includes the local speech and translation configuration. | `verified-browser.log` |
| pass | Six synthetic direct transfers on the final web package plus twelve native comparisons, each exact for 96,000 stereo frames. | `verified/transfer.log`, `verified/recall.log` |
| pass | Desktop 4,539 unit cases, 408 browser passes, 37 skips. Final desktop JS/CSS matched the saved baseline. CMake Debug and comparison of the copied WebView with `frontend/dist` passed. | `desktop-tests.log`, `desktop-e2e.log`, `desktop-verified.log`, `debug-verified.log` |
| pass | Private accounts on earlier client and accelerated retention and worker tests on fixtures. | `google-private.log`, `huggingface-private.log`, `month.log`, `retention.log`, `final/stall-*.log` |
| pass | A guest returned a remix without access to the owner's cloud account. Both owner profiles and the guest retained identical credit with no exchange code in the notes. Six browser and provider fixture pairs checked editable note recall. | `verified/remix-sync-*.log` |
| pass | 20 private service cases and three disk-backed multi-profile tests. Reopening the host twice preserved state, denied previous access and retained account deletion. | `verified/room-unit`, `verified/room-restart` |
| pass | Seven static checks. Offline update from `62bbc7f` and rollback with session audio recovery across 38 cached files. Four website checks with the public entry disabled. | `verified/schema-static.log`, `verified/schema-rollback.log`, website `test/studio-entry.test.mjs` |
| pass | Offline debug APK, lint, test assembly, package signature, alignment, permissions, four ABI directories, 38 matching web files and license checks. | `verified/schema-build.log`, `verified/schema.log`, `verified/schema-hashes` |
| pass | Android 16 phone and tablet emulators. Three cold starts each, 37 phone and 38 tablet screen checks. Offline upgrade, denied microphone permission, MIDI discovery, completed render after restart and saved 7/8 marker. Only beats 1, 3 and 5 were highlighted before and after reload. | `verified/latest-android/verified.log`, `verified/latest-android/accents.log` |
| diagnostic_only | RMS matching, sample peaks, emulator timing and synthetic input levels. | [Log](work-log.md#28-december--storage-reliability-from-30f7482) |
| not_asserted | Subjective pitch, sound and live monitoring quality, physical device behavior, application store readiness and service capacity. | [Open rows](editor-delivery.md#next-work-in-order) |

**Earlier failures.** The first full run at `62bbc7f` reported a missed WebKit microphone spy. The current test retains the media wrapper and separately checks unavailable audio startup. The exact cause of the original failure is unconfirmed. The newer suite passed both paths. Other first-run failures and corrections are recorded in the [log](work-log.md). The browser skips include unavailable synthetic microphones, controlled input and directory fixtures and Chromium-only multi-touch injection. The web build still emits a large-chunk warning. Measure cold-load time and memory on real devices.
