# Android sync across interruptions

28 December 2026 · Development branch `codex/web-mobile-platform` · Baseline `5f2508b`

## Scope

Only a connected personal project or an explicit enrollment enables scheduled sync. The editor uses the existing [local grant and workspace lock](../../frontend/web/library.ts) for that project. The scheduler contains no provider account identifiers, codes, tokens, project IDs or audio. No paid process, provider operation, public upload or new hosted service is involved in these checks.

The [Android service](../../apps/android/app/src/main/java/org/openstudio/recorder/CloudJobService.java) requests an unmetered network, sufficient battery and available storage. It registers one periodic job with a requested 15-minute interval. An earlier nonpersistent job is replaced after the next confirmed opt-in. A delayed pass after the editor stops is temporary. A rejected background registration gets another opportunity when the editor stops. Android chooses when an eligible job runs.

The [persisted job](https://developer.android.com/reference/android/app/job/JobInfo.Builder#setPersisted(boolean)) requires `android.permission.RECEIVE_BOOT_COMPLETED`. The manifest has no startup receiver. The scheduler can deliver an existing job to a fresh process after restart. The worker checks for a matching local grant first. If a user force-stops Studio, reopen the editor to resume. A reboot, low battery or loss of network access does not imply an immediate transfer.

A [system interruption](https://developer.android.com/reference/android/app/job/JobService#onStopJob(android.app.job.JobParameters)) tears down the offscreen WebView and requests backoff for the current configuration. A busy transfer takes precedence over another overlapping job. A missing WebView, late callback or stale no-grant report cannot remove a more recent connection. Sign-out cancels both job IDs and suppresses a queued start and retry for the retired configuration. A confirmed missing grant disables scheduling. The job cannot start a provider sign-in or request microphone access.

## Request boundaries

[PackagedStudio](../../apps/android/app/src/main/java/org/openstudio/recorder/PackagedStudio.java) passes actual method, main-frame flag, scheme, encoded authority, encoded path, encoded query and foreground status to [CloudPolicy](../../apps/android/app/src/main/java/org/openstudio/recorder/CloudPolicy.java). The original policy blocked two legitimate operations.

- The visible packaged editor can send POST and preflight requests to the Android authorization endpoint. A scheduled job can request a renewed token. Interactive sign-in and disconnect remain foreground-only.
- Drive history management uses PATCH on one validated file path with the exact response query from [the Drive adapter](../../frontend/web/sync/direct/drive.ts). Cross-host PATCH, nested permission paths, upload endpoints, extra query options, top-level navigation and DELETE remain denied. The Android callback sees no body. File ownership, expected version, receipt, digest, trash payload and response checks remain with the adapter. See [managed history](managed-history.md).
- [WebView request interception](https://developer.android.com/reference/android/webkit/WebViewClient#shouldInterceptRequest(android.webkit.WebView,%20android.webkit.WebResourceRequest)) covers the initial URL of a redirect chain. The adapter rejects redirects for these operations. Browser transport, CORS and the packaged content policy continue to apply.

## Development log

The baseline callback probe recorded false for foreground Android consent, Drive trash forwarding and periodic persistence. The new host suite also rejected the old service's unknown job ID handling. Updated the interceptor and scheduler, added the manifest permission and extended the APK verifier to check the permission list and absence of startup receivers.

Run `python3 -B -m unittest discover -s apps/android/tests` from the application repository with JDK 17 and a C++17 compiler. On the external SSD, the existing Android tool wrapper sets the JDK, home and temporary directory. [The lifecycle harness](../../apps/android/tests/test_cloud_job.py) compiles the real service, policy and request interceptor against temporary framework doubles. [The callback cases](../../apps/android/tests/CloudJobServiceTest.java) supply lifecycle events and check initial cold delivery, old registrations, unmetered constraints, delayed passes, permission denial, timeout, cancellation, failed WebView, stale replies and teardown. They use the response fields from the TypeScript source.

- **pass** · All seven host suites. The first independent SDK compile omitted external annotation classes and warned about missing metadata. The repeat with cached AndroidX annotation and Kotlin dependencies passed SDK 36 and AndroidX WebKit 1.12.1 compilation with all javac warnings treated as errors.
- **Evidence** · `Developer/Builds/OpenStudio/platform-qa/continuity-5f2508b` on the external SSD. See `before-checks.log`, `pre-result.log`, `sdk-checked.log` and `all.log`.
- **not_asserted** · Real WebView network dispatch, Google registration, live provider access, deletion, Android scheduling intervals, reboot delivery and physical devices. The framework doubles do not perform network requests or establish system scheduler behavior.

Before enabling real accounts, use an isolated registered build and synthetic project. Verify permission refusal, reconnection, low storage, OS stop, immediate editor return and interrupted saves. Reboot with a pending offline change and reconnect on an unmetered network. Confirm exactly one recoverable new version before removing the account. Reboot again and confirm there is no scheduled work for that account. Keep public rollout on hold.

## Android 16 cold reboot

A [disposable emulator test](../../apps/android/README.md#reboot-and-signed-out-dispatch-regression) against pilot APK `79eeb06` extends the host checks. The test-only package seeds registrations through the installed application's scheduler while signed out. It never writes a fake grant, edits the workspace or asks for a microphone. The user-facing APK has no instrumentation entry point.

- **pass** · Android accepted periodic job 8021 with persistence, unmetered networking and battery and storage constraints. The one-shot job 8022 had the same resource constraints without persistence. A normal constraints-respecting request was refused in airplane mode.
- **pass** · A new kernel boot ID, both radios still disabled, no Studio process and only 8021 registered. A forced offline start produced the platform's periodic job start and app-initiated completion events. The stale schedule disappeared. A second seed request refused the used WebView profile.
- **not_asserted** · Provider access, timing under ordinary network conditions, transfers across reboot, sign-out racing a real upload, OEM background limits and physical device behavior. The empty workspace has no pending take recovery. An open editor, pending draft or recording chunks can require a later pass.
- Evidence lives under `platform-qa/priority-5f2508b/android-dispatch` on the external SSD. The host records APK digests and pass or failure details. The disposable AVD lives in the temporary directory and is removed when the check exits.
