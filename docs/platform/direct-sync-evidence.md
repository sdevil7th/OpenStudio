# Direct sync evidence · 33a7468

27 December 2026 · Development source `33a746881030118cefbbba9bc308c59ca73d62f9` and private website guide `a85f978ecf286839e58d763e0f14aef1ba4034df`. Both use `codex/web-mobile-platform`. See [previous build](sync-evidence.md), [work log](work-log.md), [user instructions](../../frontend/web/sync/direct/README.md) and [authorization setup](../../services/authorization/README.md). This build predates deployment. The later [pilot verification](#live-web-pilot) covers a separate web build. The APK and packaged examples below remain offline evidence.

## Local packages

Paths are relative to `/Volumes/External/Developer/Builds/OpenStudio/`. Each folder has a verified SHA256SUMS file. The APK is a debug build. The web ZIP needs a separate origin with the supplied headers. The optional companion uses its own credentials and destinations. The operator ZIP includes a disabled configuration, authorization Worker, initial migration, setup guide and license. Its offline test commands refer to the full repository.

| Package | SHA-256 |
|---|---|
| Android/33a7468/OpenStudio-Android-debug-33a7468.apk | `9fdf1fdb165dba93934258f9c0464a863843f706cb3b7a5c68216ff272a89279` |
| Web/33a7468/OpenStudio-Web-preview-33a7468.zip | `9b73ec1b3b1900913ae4c2743544c5ae80150969b81797b842ea2bb8b5b05cba` |
| Authorization/33a7468/OpenStudio-Authorization-33a7468.zip | `61d14e01e39631b27ca310012ca6524d4c31dbb0c4147bf548d4d7df2413b1d3` |
| Sync/33a7468/OpenStudio-Sync-33a7468.zip | `9bf0a65010c1236fe3413a677a955a1c0a4ec2152fb3dfcb32a6c3265df819a1` |

## Test record

Logs are under `platform-qa/direct/` beside the package directories. All remote services in the integration tests were simulated. The provider adapters, editor, encryption, authorization handler and browser storage ran locally.

| Result | Check and evidence |
|---|---|
| pass | `direct-final.log` records six two-profile cases, one per provider on each of Chromium, Firefox and WebKit. No storage requests before consent. The second profile reopened the project and exported 96,000 identical stereo PCM frames. An offline clip split transferred on reconnect and appeared on clean reload. Sign-out retired the second session. Chromium exercised the Android JavaScript job with the editor closed and a simulated host bridge. |
| pass | `auth-final.log` has ten authorization and three browser cases. The service uses a local SQLite substitute for D1. `web-tests-final.log` has 218 passing cases, including the 55 repeated in `sync.log`. `web-e2e-final.log` has 78 passing cases. Six platform-specific checks were skipped for unsupported simulated microphone, MediaStream or writable-folder fixtures. |
| pass | `mirror.log`, `browser-cloud.log` and `companion-tests.log` cover the optional directory path, 320 px controls, 54 Python cases and two-profile exchanges of 576,000 frames with and without conflict resolution. The extracted package opened both provider help screens and the optional login setup help. Stem exchange regressions are in `worker-tests.log` and `stem-check.log`. |
| pass | `static-final.log` has six policy checks. `postcommit-rollback.log` verifies 28 cached resources, offline session and audio recovery, update and rollback in Chromium from the actual fb82948 archive. The rebuilt shell digest matches `4373177d0aa41df8a89f80aaa6cb5f52718169b54be8bb9fe72682083309675b`. The ZIP has 30 matching files including worker and host headers. |
| pass | `current-build.log` and `final-verified.log` cover offline Android assembly, lint with zero errors and four pre-existing warnings, signature, alignment, permissions, four ABIs, licenses and exact packaged editor bytes. Vite reports a main chunk above 500 kB. The website's disabled-launcher build passed four checks in `output/review/studio/direct/entry.log` in the website tree. |
| pass | `mac-build.log`, `mac-debug.log`, `mac-tests.log` and `mac-e2e.log` cover desktop build, CMake Debug, 4,539 unit and 15 targeted Chromium tests. Desktop JS and CSS match the original checksums. Packaged macOS webui and frontend/dist agree. |
| fail · corrected | Initial marker lookup, WebKit storage and multipart interception, Firefox worker import and the vendor hash module scanner failed during integration. See `drive-first.log` and `trial2.log` through `trial7.log`. The final independent runs above passed. An initial Android feature warning was cleared by guarding listener registration directly. |
| diagnostic_only | `soak-125-31.log` records synthetic 125-second offline capture with 31 existing tracks, ending with 32 tracks, 6,027,136 frames and no pending writes. This measures one host and browser. |
| not_asserted | Live provider grants, actual account quotas and free-plan enrollment, real D1 execution, seven-day renewal, hardware audio, audition quality, background scheduling, mobile storage eviction, Windows or Linux builds and public release readiness. |

## Before enabling either provider

Keep local saves available throughout. Check the approved editor and sign-in origins, including the separate hostname for the authorization service. Confirm enforced free plans and an unbilled Google project. Register confidential clients, configure secrets outside Git and verify consent and privacy terms. Test Google Drive first with a disposable working project. Separately confirm Hugging Face OAuth scope, free personal eligibility and private bucket access before enabling it. Use the independent provider flags to suspend a problem connection. No automatic provider backup, shared project deletion, billing escalation or public launcher change was authorized.

## Live web pilot

27 December 2026 · [Studio](https://studio.openstudio.org.in/) uses its own static origin. The marketing site launcher remains off. Google Testing and the Hugging Face profile restriction limit who can complete sign-in. A service-worker change waits for earlier tabs to close. Finish saving and close all Studio windows to receive the new version. If Studio asks for a temporary sign-in code, use only the code from that device. The separate project recovery key is still required on a new connection.

| Check | Evidence and limits |
| --- | --- |
| Google Drive | Chrome connected with the file-specific scope and synchronized two versions. An interrupted first save resumed after strict byte revalidation was added. After sign-out, a new sign-in and the recovery code restored the earlier version with the newer one still available. |
| Hugging Face | One personal Free account with payment capability reported false. No organization permission. A private bucket held the disposable project and its edited version. After reconnecting in Chrome, the new same-browser confirmation required no pairing code. Recovery restored the original name and unmuted track while v2 remained available. |
| Renewal and sign-out | An independent session renewed twice with the same restricted Hugging Face account and bucket. Both renewed access tokens could list the revisions. After disconnect, the session endpoint and the provider profile request both rejected the retired credentials with HTTP 401. A final aggregate D1 check found no device grants. |
| Boundaries | Live checks used one Mac, one browser profile and a synthetic project. No claim for natural expiry, long-term reliability, other accounts, hardware audio, audible quality, phones or tablets. Automated three-engine transfers use intercepted providers. The installed Android client remains outside the live pilot. |

See [the log](work-log.md) for the initial failures, fixes, test results and retained local evidence.
