# Private verification · 29 December 2026

Scope covers `f8ef28f..f93f7dc` on `codex/web-mobile-platform`. The first integrated editor checkpoint was `2c14bf8`. The follow-ups cover the ruler, audio joins, multi-area edits, version comparison, storage limits and Android recorder handoff. Later targeted runs overlap earlier coverage. No release or live account qualification is implied.

The main changes protect [workspace recovery](integrity-recovery-f8ef28f.md), [provider writes](integrity-providers-f8ef28f.md), [damaged ZIPs](integrity-relink-f8ef28f.md), [recording journals](integrity-journal-b986a68.md), [saved versions](integrity-library-f8ef28f.md) and [desktop returns](integrity-interchange-3f0e05a.md). This range also adds checked multi-file import, [input continuity](integrity-packets-f8ef28f.md), [route calibration](integrity-calibration-b91522c.md), [track management](integrity-tracks-43eede3.md), track reordering and clearer project sync status.

## Automated evidence

Paths below are relative to `/Volumes/External/Developer/Builds/OpenStudio/platform-qa`. The first five rows use `parity-f8ef28f/`.

| Evidence | Result |
| --- | --- |
| `desktop-tests`, `integrated-unit` | 4,565 desktop frontend tests and 1,101 portable tests passed. |
| `integrated-web` | Chromium, WebKit and Firefox recorded 971 passes, 78 skips and four failures. Populated mixer selection failed on all three engines. Chromium checked private drafts before asynchronous deletion finished. |
| `dock-regressionlog`, `order-proof` | `c640d31` restored clip focus for populated strips and made erasure tests await visible completion. Focused reruns passed 33/33 and 54/54 including track order and workspace integrity in the latter. See the subsequent matrix and targeted reruns below. |
| `tracks.log`, `emu-tracks` | Private Android package checks passed. The emulator exercised offline refusal, periodic job registration across reboot, cold dispatch and stale job retirement with microphone denied. This APK predates the follow-ups. |
| `room-all`, `room-handoff` | 34 service tests and three loopback browser checks passed, including restart, handoff and erasure. |
| `phone-b91522c-auth/` | Authorization 38/38 in `worker.log`. The companion initially timed out on simulated Google sign-in. The loopback rerun passed 54/54 in `companion.loopback.log`. |
| `portable-s01-2c14bf8/unit-reviewed` | 49/49 focused sync tests passed. A failed final scan after a committed upload no longer presents a prior head as newer. Older grants with no recovery code type display unknown. |

## S07 · Desktop round trip

`portable-s07-2c14bf8/current-engine.log` records 26/26 synthetic tests covering both providers, competing edits, interruption and reconnect. The existing signed Mac helper passed byte-exact stereo readback of 12,037 frames and disconnect for both intercepted providers. That packaged worker predates `6a07a90`. See `portable-s07-2c14bf8/cli/run.log`, `portable-s07-2c14bf8/cli/sha256` and the [provider harness](../../tools/platform/desktop_cloud_check.mjs).

Separately, [the phone transfer harness](../../tools/platform/native_phone.mjs) in `portable-s07-2c14bf8/synthetic-native/run.log` records a 390 × 800 Chromium session, the existing `verify-0b68105` offline JUCE probe and a browser reload. Collection preserved both WAVs, track and clip identities and the muted source alongside the audible reference. The 96,000-frame reference matched exactly at 48 kHz. The −6 dB edit returned at 131.5 BPM with 240,000 frames including a silent tail. Maximum gain error was 2.8 × 10⁻⁹ and the 16-bit export differed by at most 0.000016.

These are signal checks only. Listening quality, vendor plug-in equivalence, physical hardware and two live account cycles remain unverified. `parity-f8ef28f/fixture-week` and `week-hf` simulated eight renewal days each. Seven elapsed days of account use remain outstanding.

## Follow-up verification through f93f7dc

All rows use `parity-f8ef28f/` unless another folder is named. Reruns overlap. Counts should be read separately.

| Check | Scope and result |
|---|---|
| `parity-matrix` | At `57f0d25` Chromium, Firefox and WebKit passed 1,023 tests with 78 skips and zero failures. This covers the integrated arrangement work before the final version and recorder changes. |
| `unit-final`, `final-tsc` | 1,130 portable tests passed in 182 files and the web type check passed. The desktop frontend suite above runs separately. |
| `handoff-ui-final`, `ack-confirm`, `candidate-clean` | The first 312-case pass had 255 passes, 56 skips and one Chromium failure from an already-disposed test response. An earlier fixture registered the database commit observer too late. The revised fixture observes the right transaction before the app listener, reads static assets independently of page navigation and waits for in-flight routes. The focused rerun passed 15/15. The complete 312-case rerun passed 256, skipped 56 and failed zero. |
| `quick-header` | Staff review noted the test server accepted an absent first offset as zero. The fixture now requires the same numeric header as Android. All 15 focused cases passed again. |
| `branches-transfer` | Drive and Hugging Face each passed on all three engines with synthetic accounts and intercepted requests. A narrow screen could compare versions without writing during comparison. This predates the last audio buffer allocation guard and Android handoff. |
| `portable-mirror-79b053b/distinct.log` | A separate Chromium pass at 320 × 750 used the local browser file system, a competing head and a real synthetic overdub. The muted sources measured 0.500 and 0.250 at frame 4,800. After switching, stopping and returning, the conflict warning and every encrypted filename and digest remained unchanged. Both local clips survived reload. The first harness expected the library to stay in the history view after connection. The corrected version explicitly opened synced folder versions. |
| `cache-candidate`, `room-candidate`, `handoff-candidate` | Cache update, rollback and offline session and audio recovery passed with 55 cached files. The community service passed 34 tests and private room handoff passed three loopback checks. |
| `android-java-final`, `gradle-candidate`, `candidate.log`, `signed-out-candidate` | 12 host tests, offline Debug assembly and lint passed. The package check verified signature, alignment, permissions, four ABIs, 55 editor files and licenses. A disposable signed-out emulator passed offline refusal, reboot, cold dispatch and stale job retirement. It did not exercise physical microphone capture. |

The private `candidate.apk` SHA-256 is `1b2173025515148b3cf177e423285da5e6521cec6c80161a88df411aa71b16d7`. The editor bundle identifier in `cache-candidate` is `e5243eb13567ac14eddad9c4908cef32d04772fa9bf57b3c9f6fa4833a71b762`. The emulator did not use a tester account. No phone, production site, credentials, provider data or billing changed.

For the later desktop sync check, `portable-s07-worker-79b053b/` records the inputs, signed helper hashes, worker hashes and `offline.log`. The existing signed Debug Node helper ran a fresh external copy of the sync worker from the `57f0d25` tree (sync changes through `79b053b`). Both intercepted providers passed encrypted upload, discovery, recovery-code reopen, exact stereo readback and disconnect in fresh processes. The original native file and signed package stayed unchanged. This exercised a command-line helper. The newer capacity display from `a9e7bf7` and the live desktop sign-in flow were outside the check.

Staff review covered the changed interactions, bounded reads and allocation, stale state, recovery and test behavior at each checkpoint. **pass** applies to the listed deterministic checks. **not_asserted** applies to subjective sound, hardware latency, physical Android or Apple behavior, live provider durability, sustained memory pressure and skipped tests. The [execution order](desktop-parity-plan.md) and [99 separate acceptance cases](parity-99.md) remain open.

## Backups, placement and physical-device boundaries

- **Priority 1, `1ff3caa`.** The optional [checked backup](../../frontend/web/e2e/checked-backup.spec.ts) keeps the normal editable ZIP, legacy transport and desktop export paths intact. Checked exports include a project inventory, checksums of the required metadata and fingerprints for each source in 65,536-frame pages. Repairs require the matching WAV or a matching source from the same project. The recovery draft preserves processing, opens as a separate project and does not modify the donor. The checks detect accidental damage. They do not provide encryption or an authenticated signature. Checked exports require Web Crypto and a current reader. Desktop-linked projects, missing settings, absent inventories and invalid ZIP structures require an intact backup.
- **E01 and E02, `5333fad` and `af727cf`.** The [selection action](../../frontend/web/e2e/inside-selection.spec.ts) includes only fully contained clips on editable tracks, with separate counts for extra linked members and locks. [Paste to tracks](../../frontend/web/e2e/paste-to.spec.ts) keeps the existing default paste, maps the selected rows in track order, and lets the user override each destination. A rejected write leaves the dialog open for retry. Individual tracks in the portable model can accept a pattern with its audio or plain audio. The protected desktop reference stays unavailable. This does not convert native instrument or plug-in state.
- **E03, `61b8eec`.** [Mouse and pen drags](../../frontend/web/e2e/vertical-drag.spec.ts) use existing track rows. Vertical moves keep an off-grid start. A block of clips must fit the destination set as a unit. **Move to tracks** on a touchscreen also creates new rows. Original channel strips, clip identities and the clipboard survive a move. Overlap requires explicit layers. Cross-track moves use the destination mixer. A change of sound is possible when the mix settings differ. Automation stays on the strip. A straight drag onto empty space does not create a row. Use the sheet for that. Direct finger drag, vertical auto-scroll between off-screen rows, marquee selection and full lane painting are open.

### Checkpoint evidence

- `portable-inventory-f93f7dc/units.log` recorded 63 passing cases including 12 new ones. Long files, disclosure, exact donor, missing companion and cancellation were reviewed separately. No commercial services are involved.
- The first placement run assumed an opened archive had a clip selected. That run was stopped. The corrected tests select clips through the palette. An intermediate type check saw two unused imports while tests were still being added. WebKit then exposed overflow on 90-character destination names. `parity-f8ef28f/targets5` passed 24/24 across three engines after containment and retry fixes. `unit-checked` recorded 1,148 passing portable tests.
- `vertical1` recorded 44 passes, one skip and three failures. Bubbled trim pointer events stopped edge scrolling. With ownership checks in place, `vertical2` passed 74 with one skip. Staff review then identified the staged-area risk. The final guard hides trim handles and blocks drag creation and direct clip moves during a staged razor edit. `vertical3` passed 122 with one WebKit microphone skip. `unit-vertical` passed 1,151 tests across 183 files.
- A WebKit review of `placement-phone.png`, `placement-range.png`, `placement-move.png`, `placement-landscape.png` and `placement-tablet-after.png` prompted two columns for multi-row choices at 680 px and above. The reshot 844 × 390 landscape view fits both destinations and the footer. `vertical4` passed 66/66 after this change. These are simulations and include synthetic pointer input. Physical latency, listening, large text with every font and actual device interactions are **not_asserted**.
- The private website draft at `c245743` follows app `61b8eec`. Four website entry tests passed. No public route or store action was taken.

### Integrated browser run and NAM check

The full `checked-integrated` run on `af727cf` covered the checked backup, whole-clip selection and paste review before E03. Chromium, WebKit and Firefox recorded 1,058 passes, 78 skips and one failure out of 1,137 cases. Other checks were running concurrently. In Firefox, the synthetic A1 setup exceeded the unchanged 30-second worker limit. The UI offered **Retest NAM** and refused live monitoring. The sustained-check button was unavailable. See the [browser monitoring history](../../frontend/web/live/nam-performance.md) for the difference between a worker timing check and a hardware measurement.

The same bundle and Firefox test ran alone in `nam-serial`. **pass** for the isolated test with the same thresholds, including loss of route invalidating admission. **fail** remains recorded against the concurrent suite. This result leaves open the scheduling behavior under load. It does not establish the cause. The test accepts an explicitly failed timing window as a safe refusal. Real-time suitability and sound are **not_asserted**. No change was made to DSP, permission checks, benchmark windows or timeouts. The E03 results above are targeted reruns on later code. They do not replace the full suite.

### Private Android package for 61b8eec

The offline Gradle Debug build compiled and type-checked the web editor, validated notices, staged Android assets and passed lint. Vite warned about existing large chunks. `apk-61b8eec.log` verifies the Debug signature, alignment, permissions, four ABIs, the 55 editor files and licenses. `OpenStudio-61b8eec-debug.apk` has SHA-256 `55194919f92691240a52abad5e9a15709bf8c4d65fe37b579fba9d7fae507728`. This supersedes the earlier `candidate.apk`. No APK was installed on the connected phone.

The web output of that build matched the isolated `vertical4` test tree byte for byte. `cache-61b8eec` passed offline recovery, update and rollback against the prior build. Its bundle identifier is `c57d43702908e22476a3fe01f0704ee8d94bb4569eba5dadd38af112a50c866a`. These local builds and fixture checks do not update the hosted editor or its authorization service.

The default Pixel emulator requested 12,288 MiB with only 11,782 MiB free on the external drive. It stopped before installing the candidate (`signed-out-61b8eec` and `avd-diagnose.log`). A separate disposable 3 GiB trial succeeded (`dispatch-small`). The reviewed harness now sets a 3 GiB user data partition on its own fresh AVD and reports a bounded launcher diagnostic if the emulator exits. The port check refused immediate reuse of 5574. A fresh run on 5582 passed offline refusal, periodic registration across reboot, cold dispatch, stale job retirement and microphone denial (`dispatch-5582`). All 14 host tests including the two launcher-log tests passed (`host-61b8eec`). These checks exercised a signed-out emulator and local fixtures only.
