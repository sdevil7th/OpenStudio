# Studio development build 3964892

27 December 2026 · private test build · website guide 9c665db · branch `codex/web-mobile-platform` in both repositories

Use the [editor guide](../../frontend/web/README.md), [native Android notes](../../apps/android/README.md) and [dated work log](work-log.md) with this report. The [earlier evidence](build-evidence.md) covers 6dbe900. That build cannot reopen large new workspaces. Export a ZIP before updates and retain the newer build for large projects. Desktop source, production releases, update feeds and public hosts were left unchanged.

## Artifacts on the external SSD

Paths are relative to `Developer/Builds/OpenStudio`. The SHA-256 files are alongside each artifact.

| File | SHA-256 |
| --- | --- |
| `Android/3964892/OpenStudio-Android-debug-3964892.apk` | `65c3b0bc61bd35d435e47490be875e0d18b976ebd4d56feca4f969fcc96fe2d4` |
| `Web/3964892/OpenStudio-Web-preview-3964892.zip` | `7ea4d2b72c4ad829e3bbcc60117652b3083a4e6e1154435b20944aa69897b01e` |

The debug APK has four ABIs, 26 packaged editor assets, no Internet permission and no store signing. The web ZIP contains 28 files, including the service worker and headers. Host that directory at the root of its own secure origin or use the local preview command. Opening index.html directly from a file manager does not provide a secure app origin. The production launcher remains disabled.

## Priority review

| Priority | Working code and evidence | Remaining qualification or delivery |
| --- | --- | --- |
| 1 · Recording and playback | IndexedDB journal, bounded WAV import, paged mix and export, visible waveform tiles, interruption recovery, opt-in input chain, wired delay measurement and native Android recorder monitoring. Up to 30 minutes, 16 tracks, 512 clips and 1 GiB of sources. A profile unable to persist Blobs is capped at 64 MiB. | Physical iPhone, iPad, Android phone and tablet, installed and browser modes, long hot sessions, route changes, USB devices, actual latency, storage pressure, battery behavior and listening. Android Quick recorder and the WebView multitrack engine remain separate. The session ceiling is not a device guarantee. |
| 2 · Editing | Sample-aligned loop pages, punch to a new track, note-range transforms, reviewed MIDI import and export and opt-in Web MIDI audition and step entry. Undo covers the whole edit. | Four-bar patterns, 128 notes and four portable voices remain limits. Test real controllers. Further mixer routing, full song-length MIDI sequencing, desktop device parity and arbitrary desktop plug-in hosting are outside this build. |
| 3 · Storage | Local save, private file recovery, user-granted browser folders and Android 10+ local directories. Backups run automatically while open. Foreground work, free space and grants affect progress. Android pauses at 256 MiB or 128 copies and never deletes older external files. | No qualified Google Drive, Hugging Face or other remote connector, two-way conflict resolution, credential renewal or seven-day provider trial. User-owned local files cannot prove delivery to another device. |
| 4 · AI | On-device Basic Pitch. [Three-minute desktop handoff](../../tools/platform/stem-handoff.md) for BS-RoFormer SW and eligible noncommercial DeFormer. No silent cloud fallback. | Authorized model runtime, weights and audition, authenticated pairing with approval and revocation, and larger on-device generation are outstanding. Handoff verification checks bytes and alignment only. |
| 5 · Creator services | An artist can save a standalone, accessible HTML release page without embedded audio or tracking, select optional fields and export a JSON release kit. Local discovery, follow, playlist and report workflows remain available. | No public identity, public writes, live collaboration, hosted media, streaming or payouts. Public service activation requires verified hard free caps, moderation ownership, recovery, deletion and abuse handling. |
| 6 · Distribution | APK and web bundle verified locally. Existing site and release contracts retained. Offline update and rollback of a short project rehearsed with a rebuilt 6dbe900 and 3964892. | Physical qualification and release review remain open. No store enrollment, new service, Apple subscription, DNS change, public deployment or payment. Preserve desktop release holds and the notes gate. |

## Audio and reliability evidence

- **pass** · The revised recording-engine bundle completed 900 seconds of real-time offline Chromium input with 15 simultaneous backing tracks sharing four sources. Stop and reload retained 43,211,776 mono frames on track 16 with no pending journal blocks. The engine test preceded later integration. Independent persistent Chromium, Firefox and WebKit tests each checked every sample of a synthetic 15-minute encrypted project and a [streamed WAV mix](../../frontend/web/stream/README.md). These are separate tests.
- **pass** · The packaged 3964892 web bundle completed its 121-second real-time check with 16 tracks, 5,822,720 newly recorded mono frames, 23,290,880 bytes and zero pending blocks after reopening. Its digest matched the offline rehearsal. Earlier integrated builds passed 125 and 135 seconds. The full 900-second test was on the earlier engine bundle.
- **pass** · 140 web tests and 68 browser cases. Four platform-specific exclusions covered WebKit synthetic microphones and the Chromium-only directory test in the other engines. Eight release and moderation checks, 11 Python worker tests and four website entry checks passed. Android signature, alignment, matching asset bytes and ABI checks passed. Android lint reported zero errors and four existing warnings. Android 16 emulators with WebView 133 reopened the eight-track phone session and three-track tablet session. During integration three automatic Android folder backups were verified, independently unlocked and reopened across a restart, then retained on disconnect. The app exported an approved standalone HTML page via the local picker. The final tablet range endpoint displayed 6.72267 seconds, preserving the original frame.
- **pass** · macOS Debug CMake build, matching bundled webui and unchanged desktop JS and CSS hashes. 4,539 desktop unit tests and 15 targeted Chromium regressions passed. The final seconds-format change was isolated to the browser editor. No Windows or Linux native build was run here.
- **fail** · The initial recorder exhausted the storage queue after the 90-second checkpoint. The revised flat durable writer passed the sustained rerun. Firefox failed the [live NAM timing gate](../../frontend/web/live/nam-performance.md) on this host, so it declined the amp. Private WebKit rejected IndexedDB Blob persistence and used the smaller profile limit.
- **diagnostic_only** · Worker timings, the host memory snapshot, emulator PSS and measured synthetic throughput. They do not establish mobile thermal headroom or glitch-free monitoring.
- **not_asserted** · Physical route behavior, acoustic performance, subjective sound, actual stem separation inference and cloud delivery. No personal recording or paid service was used.

The local QA evidence is under `Developer/Builds/OpenStudio/platform-qa` on the external SSD. See `engine` for the two recorder attempts, package checks, browser suites, desktop-final, offline rehearsal, Android backup and HTML results. See `native` for Android host tests, `android` for emulator captures, `longfiles/logs` for encrypted and six-stem results and `engine-stream` for the independent paged mixer tests. No recovery code is committed.
