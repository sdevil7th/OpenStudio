# Web and mobile workflow audit

This is the historical 25/63 checkpoint. See the [subsequent reliability pass](reliability-checkpoint.md) for the current totals and new test evidence.

28 December 2026 · Private development client `9f36e9b` · Website guide `18b91cc` · Both worktrees on `codex/web-mobile-platform`.

The [99-row checklist](editor-delivery.md) links each feature to the original platform scope and source. **25 local baselines, 63 partial, 5 desktop and 6 deferred.** A local check covers the explicitly named behavior. Device qualification, listening, live account reliability and public operation remain separate. The [editor guide](../../frontend/web/README.md#private-editor-update--9f36e9b) explains the controls.

## Scope and builds

Compared app baseline `4e53774` to active desktop `9d99538`, including the ruler behavior in `46ac37c`. The web/mobile branch uses portable audio and storage adapters, desktop UI primitives and selected shared desktop logic. It does not include every subsequent desktop change. No changes were made to `Source` or `frontend/src` in this range. The desktop QA helper links existing Debug objects into its own process. It never replaces the desktop executable.

The packages are private development files under `Developer/Builds/OpenStudio` on the external SSD. The web ZIP requires loopback or HTTPS. Direct authorization remains limited to registered origins and approved pilot accounts. Neither the live editor nor the public website was upgraded. No new cloud account, external inference, store submission, paid deployment, DNS or billing change was needed.

| Local package | SHA-256 |
|---|---|
| `Web/9f36e9b/OpenStudio-Web-preview-9f36e9b.zip` | `5f3ef0584b70262f850cd541101cfd620f2e4bfbc4dec077e29fbd5533fef940` |
| `Android/9f36e9b/OpenStudio-Android-pilot-9f36e9b.apk` | `460cef35f75f29b396ebbde5c4ec6132bd325cab7a39eb8b8b50d6aee95d554c` |

The Android APK uses the registered private debug identity and bundles the editor. Web and Apple installation use the same static editor. The iPhone and iPad PWA currently require the editor to stay in the foreground for capture. A WebKit run on the Mac does not establish behavior on iOS or iPadOS. The [current provider limits](managed-history.md) still apply. Keep an editable ZIP, full source material and a rendered reference before changing versions.

## How to interpret the evidence

Local evidence is under `Developer/Builds/OpenStudio/platform-qa/workflow-4e53774`. Keep reports, screen captures, model files and synthetic audio out of published packages. Some checks below isolate a feature on an earlier build from the same series. Counts overlap between suites. Do not sum them as independent workflows.

| Check | Result and boundary | Local evidence |
|---|---|---|
| Desktop | **pass** 4,539 unit cases, 408 browser cases with 37 skips. Frontend output matched the baseline hashes. CMake Debug succeeded and the bundle's webui matched the frontend. The active desktop worktree and its untracked files were left alone. | `schema-desktop-units.log`, `desktop-browser.log`, `desktop-schema.log`, `debug-latest.log` |
| Browser editor | **pass** 555 passed, 24 skipped and zero failures with no retries on `9f36e9b`. Chromium, WebKit and Firefox. Skips cover controlled MediaStream or microphone simulation and the writable folder API. These checks include a real local speech voice and English-to-Spanish translation. | `schema-browser.log` |
| Portable code | **pass** 790 tests in 130 files on `9f36e9b`, including ZIP round trips, routing and the isolated pad schema. | `schema-units.log` |
| Recording failures | **pass** Controlled input mute, ended event, tab closure after three committed writes and simulated quota failure on the fourth. Both mono tracks recovered once. This does not simulate an OS killing the audio process. | `new-input.log`, `arming2.log` |
| Punch and transport | **pass** Two mono destinations, record-safe, undo and redo. A separate 1–2.5 s punch preserved the old source and muted only the replaced interval. Ruler holds the edge under the pointer during capture and resumes follow after release. WebKit cannot simulate microphone capture here. | `arming2.log`, `punch.log`, `edge.log` |
| Encrypted storage | **pass** Six transfers on `9f36e9b`. Two browser profiles per test with intercepted Drive or Hugging Face calls, a local authorization fixture and a synthetic recording. Restored the protection flag, cue, chord, scale, pitched pad and loop, checked the print, then repeated after an offline split. | `schema-offsets/transfer.log` |
| Desktop source offsets | **pass** Six exported desktop arrangements resolved the same stereo file twice. The second clip started at frame 38,400 and read from that offset. The offline native 24-bit PCM matched the continuous control at every one of 96,000 frames in each pair. Checks exclude private cues and do not cover arbitrary mix graphs or vendor editors. | `schema-recall.log` |
| Longer sync and collaboration | **pass** Six accelerated 32-day runs on the chord build, six guest instrument return checks on `3c737aa`, three Drive worker retention checks. Only the isolated broker clock advanced. The prior [personal account pilot](instrument-sync-checkpoint.md#personal-cloud-accounts) covered synthetic projects on one Mac. | `month-drive.log`, `month-hf.log`, `cloud-exchange-newdrive.log`, `cloud-exchange-newhf.log`, `retention.log` |
| Local community | **pass** 19 service cases and three multi-profile browser runs with invitation, submission, moderator selection, withdrawal, blocks and erasure. Local service only. | `room3.log`, `room-browser.log` |
| Trusted text jobs | **pass** Nine cases on `3c737aa`. Real Mac system speech and local OPUS English-to-Spanish replies. Only synthetic PCM transport and missing-model refusal for music. No complete ACE-Step checkpoint was available in the configured cache. | `text-browser.log` |
| Android packaging | **pass** Offline Gradle Debug, Android tests build, lint with zero errors and four warnings, signature, alignment, permissions, four ABIs, 36 editor files and license checks. Eleven Android host tests passed in this series. | `schema-build.log`, `schema.log`, `android-units.log` |
| Android emulation | **pass** Android 16 phone and tablet. Three cold starts and 37 screens each. Offline debug upgrade, denied microphone, MIDI discovery, 7/8 marker at two seconds, beats 1, 3 and 5 highlighted after reopen, rendered job restored after another cold start. Disposable overlays exited, with unchanged base images. | `latest-android/verified.log`, `latest-android/accents.log` |
| Web update and rollback | **pass** Seven static verifier cases. Supplied `bcb1ecf` → `9f36e9b` → previous build. Matched 36 cached files, restored the existing session and audio offline in Chromium. This check uses a basic older session. It does not establish forward compatibility for projects saved with pads, chords, cues or record-safe. | `schema-static.log`, `schema-rollback.log` |
| Public entry points | **pass** Four tests with Studio disabled. The website changes only affect private documentation. | `site-check.log` |

## Important failures and recovery

- **fail → pass** The desktop compiler caught ES2022 methods in a module graph newly reachable through the pad validator. Isolating [padSchema](../../frontend/web/instruments/padSchema.ts) removed the browser dependency without changing the desktop ES2020 target, test list or source. See `desktop-latest.log`, then `desktop-schema.log` and `debug-latest.log`.
- **fail → pass** The initial rollback rehearsal rejected the supplied previous policy after muted local video support was added. The [verifier](../../tools/platform/static_release.mjs) now accepts the exact pre-video policy only when checking a previous artifact. The candidate still requires the current policy. A permissive remote media policy is rejected.
- **fail → pass on retry** Android System UI stopped responding on the first tablet baseline before the candidate APK was installed. The isolated retry of `3c737aa` passed. See `final-android/tablet/final-app.log` and `tablet-retest/verified.log`. Each run used a disposable overlay. Older client results do not qualify a new APK.
- **diagnostic_only** Synthetic pitch convergence and measured timings. **not_asserted** Listening quality, real-time hardware deadlines, sustained thermal behavior, real mobile input/output switching, physical MIDI and USB devices or Apple background operation.
- **not_asserted** Full desktop window recall on `9d99538`. The native harness links the portable worktree's desktop objects. Earlier Apple instrument and filter runs used that older host. Active desktop `9d99538` rejects Audio Units. Preserve a printed substitute. The portable record-safe flag is part of the editable project. Standalone desktop arrangements start disarmed and need record-safe set again.

## Repeat the transfer and native render checks

Use the prepared development checkout, installed test browsers and macOS Debug objects on the external SSD. Set `QA` to a fresh private directory on the verified disk with temporary and cache paths there. Run from the repository root with the matching `frontend/dist-web`. The provider fixture intercepts storage and sign-in calls. The desktop helper accepts the fixed synthetic layout only. Never substitute user projects or real account exports.

```sh
node tools/platform/check_workflows.mjs --desktop
node tools/platform/compare_commands.mjs
mkdir "$QA/transfers"
OPENSTUDIO_CHECK_ARRANGEMENT=1 OPENSTUDIO_CHECK_DESKTOP_DIR="$QA/transfers" \
  node --test tools/platform/check_direct.test.mjs
python3 -B tools/platform/native_offsets.py "$QA/native" "$QA/transfers"
```

The [private text workflow](../../tools/platform/text-handoff.md) documents speech and translation prerequisites and the unqualified generation path. The [work log](work-log.md) preserves failures, repairs and earlier private account evidence. Continue with the [priority table](editor-delivery.md#next-work-in-order). Keep publication last.
