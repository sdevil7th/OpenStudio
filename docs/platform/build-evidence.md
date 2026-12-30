# OpenStudio private development build · 27 December 2026

**6dbe900** contains the integrated editor and Android changes. Site commit **e7b1ccb** contains the launch rehearsal and internal guide. Both use the development branch `codex/web-mobile-platform`. The active desktop and website worktrees, production domain and public release channels were left alone.

## What can be tried

| Area | Available in this build | Still to qualify or implement |
|---|---|---|
| Session | Local recording and playback, trim, split, move, copy, undo, mix, project ZIP and printed desktop overdub return | Larger sessions, streamed playback, long recording, native timing and real devices |
| Instruments | Keys, Pluck, Bass and Drums, playable keyboard, pads, loop preview, editable step notes, velocity and duration | More stock devices, external controllers, native plug-in replacement and live performance tiers |
| Mixing | Track levels and balance, mute, solo, master, gain automation, tempo and click, manual input correction, comp to new track | Hardware calibration, monitoring, crossfade editing, multichannel routes and complex automation |
| Processing | Offline EQ, compression, delay, room, pitch work and user-supplied NAM A1 rendering | Real-time NAM rack, additional model families, cabinet stage, device stress and audition |
| AI | Local Basic Pitch with editable note review. Verified file exchange for six stems from an installed desktop worker | BS-RoFormer SW and DeFormer model execution on actual weights, authenticated live pairing, large-model inference and ACE-Step. No remote processing |
| Storage | Active workspace, journal, recovery copy, saved versions, reversible trash, encrypted file exchange and a Chromium folder experiment | Mobile folder adapters, cross-device conflict handling, renewal, revocation, safe reclamation under concurrent writers, real seven-day provider trial |
| Creator tools | Local profile and listening link, consent-based JSON kits, private discovery, playlists, follows, comments and Safety | Identity, moderation owner, appeal process, real reporting, public discovery and publishing. The separate moderation store is disabled |
| Delivery | Offline static web package, installable PWA source, debug APK, dormant website link and rollback rehearsal | Staging origin, physical device evidence, Play enrollment and testing, production signing and reviewed release notes |

The editor accepts two minutes, 16 tracks, 512 clips, 32 MiB per audio import and 64 MiB of decoded source audio. Archive, history and workers use additional memory. The long-session target cannot pass in this build. Raising the limit alone would increase mobile memory risk. Use the [editor guide](../../frontend/web/README.md) for exact workflows and loss boundaries.

## Build fingerprints

| Local test artifact | SHA-256 |
|---|---|
| `OpenStudio-Android-debug-6dbe900.apk` | `1ffb166f5f5bcd7d2e64df5824f79e5582de194385b6e6735873a95d5af529d9` |
| `OpenStudio-Web-preview-6dbe900.zip` | `3da2bf589eb88c7b324bd0474496043eea2f029f585500b3a8d0232167b8149b` |

The APK uses the prototype package and development signing key. The ZIP contains a complete static origin rooted at `index.html`. It requires HTTPS or loopback and correct static headers. Double-clicking the HTML does not supply this environment. Neither artifact is a store or production release.

## Verification

| Check | Evidence |
|---|---|
| Desktop isolation | **pass** · macOS Debug build, identical copied WebView assets, two unchanged entry hashes, 4,539 tests and 15 selected Chromium regressions. Other desktop platforms untested |
| Web development preview | **pass** · 63 unit tests. Chromium 18/18, WebKit 16/18 with synthetic capture and folder tests skipped, Firefox 17/18 with folder test skipped. 51 passed, three excluded, zero failures |
| Android package | **pass** · debug signature, alignment, permissions, four ABIs and 20 bundled editor assets. No Internet permission. Zero lint errors and four warnings for two dependency versions, JavaScript in the local WebView and a layout simplification |
| Android emulation | **pass** · offline Android 16 phone and tablet upgrade, editor reopen, eight phone tracks and three tablet tracks retained. Tablet gain point survived the second install. On the phone the OS picker exported capability JSON, and EQ Apply and Undo restored the original clip. Emulators ran without an audio device |
| Recovery | **pass** · simulated failed recovery save allowed export with journal retained and no duplicated take on retry. A failed folder acknowledgement after file creation was retried across real Chromium origin-private file operations. The test supplies a directory handle in place of the external picker |
| Processing | **diagnostic_only** · native and WASM A1 output comparison, Basic Pitch ONNX and WASM comparison. An emulator run detected two notes on one short synthetic key press. Review every draft. No physical performance or music quality claim |
| Stem return | **pass** · nine worker tests and synthetic JS → Python → JS check including SHA-256, 4,801 frames, channel order and placement. **not_asserted** · separation quality and actual model runs. Required installed checkpoints and runtime were absent |
| Creator and release | **pass** · eight local creator tests included in the web total. Three moderation tests and five release-checker tests. 266 website tests passed serially. A 42-page site build and checks with the launch flag both on and off were exercised |
| Rollback | **pass** · loopback Chromium transitioned between a rebuilt 5bd2c4a and 6dbe900, checked all 20 cached files, reopened offline and recovered test session metadata and audio bytes across rollback. This covers ordinary audio data. Older binaries cannot edit new settings safely |

For a repeatable private rehearsal, run the commands in [the web guide](../../frontend/web/README.md), then run `node tools/platform/static_release.mjs frontend/dist-web --previous /path/to/previous/dist-web`. Use the prior build independently. Do not roll a real session back to an incompatible reader. Retain its new ZIP and provide a compatible recovery build on the same origin.

## Exit conditions still open

1. **Compatibility and offline proof.** No physical iPhone, iPad, Android phone or Android tablet was attached. Test the first proof in [the plan](README.md), both browser and installed Apple modes, rotation, interruptions, denial, storage pressure and round-trip timing. A physical route and a listener are required to assess latency and quality.
2. **Private storage.** On day zero connect an exclusive test folder, save disposable media, record the verified revision and reopen it on a second device. On separate days test offline edits, a pending restart, revocation and renewed access, simultaneous edits, a malformed file and capacity pressure. After seven actual days compare recovery bytes, number of prompts, oldest pending change and retained files. Never treat simulated time or a local directory as a passed provider trial. The available experimental adapter does not provide automatic cloud reconciliation.
3. **Models.** Use only models authorized for the actual task. DeFormer carries its noncommercial restriction. See the [desktop helper](../../tools/platform/stem-handoff.md). Continue with 5-second and longer original test signals, actual hardware memory and thermal measurements, then listening. WebGPU and space checks alone cannot qualify generation.
4. **Public services.** Keep the moderation endpoint, signups, cloud jobs and public sharing disabled. A named owner, an identity system, abuse and deletion handling, enforced free caps and failsafe shutdown need verification before public writes. No service credentials, subscription, sponsor or unmetered bandwidth assumption is in this build.
5. **Launch.** Resolve the desktop release hold separately. Keep stable downloads, appcasts and Netlify unchanged. Review the exact release range, release notes, licenses, corresponding source, signing and store eligibility. Exercise rollback and offline recovery with newly edited projects on the intended origin before enabling the website link. No purchase, enrollment, push, public deployment or DNS change occurred.

The [work log](work-log.md) records failures, changes and test locations.
