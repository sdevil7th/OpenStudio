# Platform development log

The dated notes below summarize the integration history. Earlier identifiers refer to private QA builds. The original checkout retains the complete engineering log and the source for those builds. The public change set omits operator records, local identifiers, account setup and raw evidence. Refer to [editor delivery](editor-delivery.md) for the current 99-workflow classification.

## 27 December · Platform foundations

- Added the offline browser editor and private Android shell. Kept project assets local and separated the desktop audio host from the browser worker bundle.
- Added portable project exchange, permission handling, recovery, input selection, recording and browser transport tests. The [web editor](../../frontend/web/README.md) and [Android guide](../../apps/android/README.md) describe the build and support boundaries.
- Added optional direct storage adapters. Live pilot checks use a different environment from offline provider fixtures. Integration in source does not activate provider access or publish a service.

## 28 December · Storage reliability from 30f7482

- Exercised interrupted writes, stale heads, encrypted rescue, account and provider isolation, retries and foreground recovery. See the [reliability checkpoint](reliability-checkpoint.md) for scenarios, limitations and regression evidence.
- Separated desktop-only and deferred functionality from portable equivalents. A locally reproducible operation can still require device checks.

## 29 December 2026 · Qualification on top of 9b53cf1

- Checked tempo review and undoable balance changes, combined preview and repeated prints. See [tempo and mastering](tempo-mix-master-plan.md). The synthetic checks do not certify subjective sound quality.
- Reviewed editing, desktop session transfer and the immediate controls available on smaller screens. Reviewed unsupported vendor state and operations requiring real hardware.

## 29 December 2026 · Ordered follow-up from 0e3ab7f

- Kept individual checks for offline transfer, recording, connection loss, MIDI and native plug-in compatibility separate from field tests. See the [verification notes](verification-0e3ab7f.md).
- Continued desktop comparison and private Android qualification. See the [field checks](field-9ba1f91a.md) for input and launcher regression coverage. Multi-day provider durability and other physical devices remain unverified.

## 30 December 2026 · v0.1.10 integration and CI

- Restored normal remote branch discovery for the shared clone. The earlier narrow fetch rules omitted develop. Saved both original rules in the private QA folder and created local develop tracking origin/develop. Main and its untracked docs stayed in place.
- `9413d5ec` merges `9ecf4210` into the SSD branch. The release on main (`3f6910e9`) and develop had the same tree. Using their squash history directly reported 205 conflicts. Reconciled file contents at `b553971d`, retained both additions to projectManagement.test.ts and compared all 1,313 private change paths against develop. Staff reviewed the overlap and merge parents.
- `ab5865e3` addresses both web test failures after the merged desktop validator began requiring effect slot identities. 24 focused cases and nine browser checks passed. `7a757481` extracts a pure parser after the merged voice metadata import pulled JUCE into a private worker. Verified the real bundle before and after, kept the isolation check, and rebuilt and verified the signed Mac Debug app and its packaged UI. Both changes received staff review.
- `ce412aa8` on `codex/ci-verification` is independently applicable to develop. Merged locally as `19a6a20a`. See [the prior audit run](https://github.com/sdevil7th/OpenStudio/actions/runs/52610976900). Unit and type checks run once per OS. Intel diagnostics can start independently. Universal Support waits for successful native inputs. PR updates supersede earlier attempts while retries, main and manual checks stay isolated. `f70d250c` adds offline portable checks only on this branch.
- Local verification passed. Eight workflow tests, actionlint on both YAML files, TypeScript and 519 discovered browser cases matched both the four-way and eight-way splits. This was discovery, not 519 browser executions. 4,755 desktop, 1,620 portable and 68 offline cloud tests passed. Staff reviewed both CI changes. GitHub reported no hosted Apple silicon runner for [the cancelled browser job](https://github.com/sdevil7th/OpenStudio/actions/runs/52676746773/job/163020802165). Hosted runs and cache performance remain unverified for the new code.
- Evidence retained under the external platform QA directory `integrate-f4a10c75`. No pushes, hosted retries, new services, public release, physical phone use or live sync.

## 30 December 2026 · Desktop controls and project interchange

- `608fb1e5` · Track header faders now handle discrete input, Escape and one history action per gesture. Channel strips open the exact channel FX panel and bypass its inserts. Staff caught a rotated fader geometry issue at tablet size. After correction and waiting for Firefox popup closure, all 87 targeted controls and layout checks passed.
- `f695b8e3` · Pointer paste maps the destination frame and rows before committing. A review can be cancelled without seeking or editing. Staff approved and the six-suite run passed 96 cases across three browsers.
- `4795ab21` · Selecting a track in the mixer preserves selected clips. M, S and Delete use track focus. Three browsers reproduced focus loss during a save. Added restoration and cancellation for navigation, native button keys, an F6 guard and a slow confirmation test. Staff approved after the timeout moved past the durable write. All 90 focused tests passed before the final timeout adjustment. Later tests included the 5.2-second confirmation.
- `7f9d2ec3` · Slip audio from gesture or exact source entry. Protected selections fail together. Corrected the fixture's second PCM conversion and awaited durable Redo. The new case compared 71,997 stereo frames byte for byte at the shifted source position, including Undo, Redo and reopen. Large drags may move cached waveform art out of view until the new peaks arrive.
- `62060c89` · Select, Split and Mute persist until explicitly changed within a project. Staff requested scroll and changed-focus cancellation. After testing, we accounted for macOS context clicks and preserved custom B assignments. Imported conflicts require review.
- `0f7890fe` and `69253d2c` · Reused the desktop dB field within portable project bounds. Staff checked stale owner cancellation, the minimum and maximum fader positions and repeat silence. Desktop retains its original +12 dB limit. All 13 desktop mixer regressions passed. Corrected an ambiguous test that matched both the inspector and strip FX bypass buttons.
- `a7485301` · Before returning a project, review unavailable plug-ins reconstructed from automation, saved input arming and monitoring, and details retained only by the source dialogue project. Staff reviewed native recovery logic and disclosure. Tests compare metadata, with no claim of third-party sound equivalence.
- Integrated runs `tools-4` and `return-qa-2` passed 162 and 166 cases respectively. The latter skipped the Chromium-only touch driver on two other engines. The suites overlap. See [feature checks](feature-checkpoints.md) for the individual operations and exclusions.

### 30 December · Mixer, tempo and final integration checks

- `f46c4f33` · Solo Safe persists with the track. Playback, offline mix, sends, MIDI, Undo, snapshots and desktop return use the same solo decision. Peer updates reject stale routing and protection state.
- `5fd7fd1a` · Compact strips keep controls in reach above the total. A finished, unapplied tempo suggestion can return after a view change only for the same sources and grid. Undo does not apply a suggestion again. Staff reviewed the mixer, the stale evidence guards, the regressions and the manual.
- The combined browser checks passed 234 cases before the final adjustments. The final controls run passed 219 across Chromium, Firefox and WebKit. These runs overlap. Desktop passed 4,755 unit tests, portable passed 1,643 and offline cloud passed 68. The macOS Debug build, signature, embedded frontend comparison and helper probe passed. Four entry tests passed on the separate website branch with a local guide draft at `9b64c35`.
- Scanned 3,954 files for the [action comparison](desktop-actions.md). Counts help identify candidates for direct checks. The [workflow checklist](editor-delivery.md) remains at 68 local baselines, 20 awaiting qualification, five desktop and six deferred. No phone, fresh account, hardware or listening checks in this pass.

## 30 December 2026 · Integration on the original checkout

- Merged the updated develop tip `f961fdbc`. It added the release ancestry with no file changes. Tested switching from the platform branch to develop and back. The linked checkouts were retired after preserving the ignored state. The original directories are the only checkouts.
- Preserved the private implementation history offline. Rebased the review snapshot on the same develop tip with separate feature commits. A staff reviewer compared every non-Markdown file at all 19 checkpoints. See the [feature tracker](feature-checkpoints.md) for public commits and remaining limits.
- The UI inventory check initially failed. Reconciled six new components with empty coverage and checked all 297 component paths. Product naming, coverage, release note validation for 0.1.10 and workflow lint passed. The Python tooling suite ran 491 tests with 57 skipped, zero failures.
- The primary checkout had stale type dependencies and lacked twelve packages. Restored the matching dependency tree on external storage and kept the existing link. Rebuilt both frontends and the CMake Debug target. Verified the local signature, embedded UI and sync helper. All 81 selected browser cases passed across three engines from the primary checkout.
- The standard `node tools/platform/check_workflows.mjs` check works from the public tree. Historical desktop comparisons require original build revisions. No new phone, hardware, listening or live account results. This review does not publish a release or deploy services.

## 30 December 2026 · PR 44 follow-up

- Storage review covered inactive QA builds and compiler caches. A staff review flagged that object files may be needed to regenerate crash symbols. Saved two compressed archives, verified all 800 member hashes against the original files and recorded their exact restoration directories. Removed only the verified intermediates and 635 inactive compiler cache entries older than seven days. Free space increased from about 1.5 to 3.7 GiB. Keep the archives and manifests under the private QA folder `pr44-ffc25e58`.
- Left active build links, dependency trees, private settings, recordings, models, release packages and production project links intact. OpenStudio and its website still have one checkout each.

### Windows WebKit · master comparison

- [PR 44, Windows partition 7](https://github.com/sdevil7th/OpenStudio/actions/runs/52685708105/job/163050193041) showed a missing `OfflineAudioContext` in the status region. The failure prevented channel analysis from producing the Role field. Reused the portable WAV parser and resampler in the desktop preview. A browser without an offline decoder can analyze a native PCM preview without opening speakers. Playback still needs an output context.
- Staff reviewed the fallback and the shared source. Added a native float fixture with a JUCE padding chunk, 44.1 kHz conversion, rejection of invalid input and cancellation. Passed 16 desktop mixer browser cases including forced absence of the API. All 4,757 desktop, 1,643 portable and 68 isolated helper checks passed, as did both frontend builds. Audible quality and hosted Windows playback remain unasserted.

### macOS Intel · hosted dependency setup

- [Intel configuration](https://github.com/sdevil7th/OpenStudio/actions/runs/52685708105/job/163050192253) exhausted three clone attempts for YSFX. Native Verify jobs now use hash-checked archives of the same pinned YSFX and dr_libs commits. Local and release builds keep the existing checkout path. Compared all 270 regular source files to the pinned checkout.
- The first standalone probe lacked two tracked assembly validation inputs from the application root. Repeating the probe with both files present built YSFX with its validation intact. Staff reviewed source selection, overrides and all four hosted native jobs. Nine workflow and Node tooling tests passed along with actionlint. Hosted rerun required.

### Priority 1 · private library (84)

- Reproduced ignored Retry-After delays on sign-in. Both clients respect bounded waits. Staff review also identified a polling bypass on resume or reopening the panel. Store the deadline with the exact sign-in ticket and reject stale replies. The gateway change exposes only the retry header and remains undeployed.
- All six two-provider delay cases passed across Chromium, WebKit and Firefox. The initial offline endurance run passed six eight-day simulations with two clients. Four browser and Python transfers and the Drive cleanup checks passed against isolated fixtures. Custom QA output can now be selected explicitly without relaxing the release bundle checks.
- Private accounts stayed offline. Simulated time cannot qualify seven elapsed days, real token expiry or a physical phone return.

### Priority 2 · audio routes (02, 03, 04, 05)

- Staff review found an unresolved inventory request could leave setup stuck. Reproduced in a test. Bound input discovery, the second scan with a stream and output discovery to five seconds. An expired scan does not request the microphone. Preserve existing routes and allow a retry.
- Passed 354 focused live and sync unit cases and 20 Android host checks. The focused browser rerun including authorization passed 91 with 86 conditional skips. No phone, physical channel mapping, loopback signal or monitoring was used.

### Priority 3 · controls, tuning and delivery (27, 53, 79)

- Staff review found that a 95-character track title widened the Save As sheet. Reproduced before preparation on narrow and rotated screens. Bound the fieldset and grid and allow long words to wrap without truncating the filename.
- All six new cases passed before and after preparing the download. The follow-up export and mixer run passed all 84 cases with long exports enabled. The keyboard and layout group passed 75. Screen readers, physical pickers and listening remain open.

### Priority 3 · hardware, NAM and instruments (31, 34, 56, 57, 59)

- Staff reviewed MIDI reset, transport and NAM validation. The first group passed 143 cases with one WebKit synthetic mic and Follow skip. Physical controllers and an approved instrument route remain untested.
- All five original instrument probes required Apple Audio Units, including the three built-in voices. The current host cannot load that format. Separated the historical AU run behind an explicit option and documented both paths after review. Current tests exercise two ordered native effects and fail on missing controls or changed samples.
- Passed 18 recall and reopen cases for synth, piano and drums with 75 controls each, matching active and bypass PCM per mode across three browsers. The installed AmpliTube 5 VST3 passed six control and signal checks. No sound device opened. Subjective quality and vendor-wide support remain unasserted.

### Priority 4 · local models and speech (60, 61, 65, 73)

- Standalone Node failed to load the extensionless shared Blob reader. Specified the TypeScript filename. Passed ten installed inbox and renderer tests and 45 browser cases, including the nine previously gated speech returns. Local English to Spanish translation ran. ACE-Step routing and refusal checks passed without generating a song or fetching missing assets.
- Private synthetic BS-RoFormer SW returned six tracks. DeFormer S and M each returned twelve. All three exercised cancellation, review, Undo, Redo and reopen in Chromium. Only SW and S exercised two window pauses. Timings are diagnostic only. Staff reviewed model, privacy, recovery and speech checks. No model redistribution.

### Priority 4 · picture and dialogue (76, 77) and priority 5 · artist dashboard (94)

- The 30-minute silent picture fixture passed interruption, repeated wrap and 90 seconds of continuous follow in each browser. Combined picture and dialogue tests passed 61, with two synthetic microphone skips outside Chromium. Clock differences are diagnostic only. Dubbing and lip sync still need real takes.
- The private creator group passed 87 cases. Staff reviewed reference identity, consent before dialogue return and owner-only access. No public service, analytics or deployment was added.
- Updated the [individual workflow ledger](pr-44-qualification.md) and kept all 20 as Testing. The 99-row checker still finds 68 Local, 20 Testing, five Desktop and six Deferred. The final web run passed 1,647 unit tests. Rebuilt the Mac Debug app and verified the signature and packaged frontend. Six direct transfers and both fresh helper processes passed on offline fixtures.

### Further SSD cleanup and CI follow-up

- Archived 27 retired private QA probe executables and 27 matching compiler objects after checking active files and link counts. Verified every SHA-256 against five archives and retained matching restore manifests in `pr44-ffc25e58`. Staff reviewed the guards before removal. Three hard-linked probes were left alone. These archives preserve file contents and permissions, without macOS provenance metadata. Retain archives with their manifests and restore into an empty staging directory before placing any needed file back.
- Free space rose to about 5.3 GiB. This remains below the Android build wrapper's 10 GiB requirement. Left all handset testing and APK installation for a later approved session.
- [Hosted checks on 3aa89fc8](https://github.com/sdevil7th/OpenStudio/actions/runs/52687227401) passed Windows WebKit partition 7 and reached compilation on Intel. GitHub cancelled the Apple Silicon AI job before it acquired a runner. Keep the actual architecture check enabled and inspect the next PR run.

### Additional checks on the application at 52a799d7

- With explicit cleanup approval, removed exactly two inactive incomplete Stable Audio downloads from the old FeatureTour QA environment and 1.32 GiB of its disposable Python, Swift and uv caches. Preserved working models and cache roots. The two downloads would restart. Measured space was still below the Android build threshold, so consolidated only this pass's five new probe archives to `qa-probes.tar.xz` plus `qa-probes.tar.json`. Compared all member hashes and metadata, read the XZ stream to EOF and removed the redundant gzip copies after staff review. Saved a further 608 MB and reached the 10 GiB requirement.
- Built from the committed source on the external volume with cached dependencies, the existing registered debug signer and the same public pilot client. APK alignment, permissions, four ABIs, all 56 editor files and licenses passed. The staged web build matched the tested distribution. Lint reported zero errors and three warnings covering API 33 Back support, the local WebView JavaScript setting and a layout suggestion. No handset or account access.
- A 15-minute muted Chromium run stored 43,219,840 frames on the new sixteenth track. Reload passed with no pending chunks. A four-second playback check exercised transport and meter updates. The synthetic peak of +1.06 dB is diagnostic only. Listening quality is not asserted.
- A deeper arrangement return found two stale assumptions in `check_direct.test.mjs`. A split must respect a sample pad assigned to the clip. Project switching must wait for Undo to finish its backup. Tested the warning, explicit unassignment, second-client recall and backup completion instead of weakening either guard. Passed six provider and browser combinations plus a simulated Drive week starting with a pinned source, released on day one. The Mac engine matched all 96,000 stereo frames per transfer in 12 continuous and gapped returns. A muted instrument backup passed isolated reactivation and reopen.

### Extended sync and Linux CI follow-up

- Six corrected-code runs restored pitch edits, printed audio and an offline split with two clients over eight simulated days. Both providers were intercepted. The first request after an interrupted save took between 60.7 and 61.0 seconds following reload. No physical week or live account activity is implied.
- On [Ubuntu partition 2](https://github.com/sdevil7th/OpenStudio/actions/runs/52690393176/job/163065715568) the combined Playwright install stayed in progress for over 18 minutes while the three peer installs took 47–55 seconds. The running log was unavailable. Split APT and browser setup with separate eight-minute limits and bounded package acquisition. The runner removes the temporary APT configuration on exit. No browser assertions or test deadlines changed.
- The workflow regression failed against the combined step and passed after separating it. All ten candidate and Node tooling tests and actionlint passed. A shell fixture verified temporary configuration cleanup with both success and a simulated installer exit of 42. The error remained visible. Hosted Linux verification still required.

### Mac recording gesture regression

- [Hosted Chromium](https://github.com/sdevil7th/OpenStudio/actions/runs/52692985026/job/163074144751) delivered two synthetic wheels 220.9 ms apart, outside the editor's 200 ms gesture window. The fixture now advances the browser clock 45 ms per wheel and checks all gaps, the final tail and total time. The two-track cadence, request bound, one pending request and recording checks remain.
- Staff noted that the simulated clock also replaces Event timestamps. Verified native PerformanceMark time advances while timer time is paused. A separate synchronous handling check keeps the 200 ms bound. All 20 local recording and zoom cases and TypeScript checks passed. No production debounce or drawing behavior changed.

### Windows runtime checks for the Store scan

- Replaced the shell adapter probe with DXGI enumeration. Ignore software/remote adapters and handle hybrid machines. CUDA candidates require a successful driver query. The app and installer check the Windows system and NVIDIA vendor paths directly. Replaced the bundled installer's process-kill script with bounded locked-file retries and an actionable error.
- New localhost rooms use an account-only directory with checked inheritance, an ephemeral RSA key, a seven-day localhost certificate and the existing account-bound DPAPI format. Resume retains the old identity. Refuse stale readiness markers and retire a temporary key after failed startup. The old script is removed from incremental builds and rejected by package checks. Support and certification gates are intact.
- Staff review identified the driver validation and lookup mismatch, an interrupted-start key and a stale marker case. Corrections reviewed. On macOS, 42 Python checks and actionlint passed, 21 local collaboration tests passed and one Windows test skipped. CMake Debug rebuilt and passed signature, packaged UI and 29 native collaboration checks. The Windows QA executable cross-compiled and linked for x64. This is not Windows execution.
- The existing Windows jobs build the separate QA target and exercise private-directory creation, non-overwrite, key recovery, certificate dates and TLS, host stop/resume and failed-start cleanup with PowerShell off the worker search path. The QA binary stays outside the app. Windows execution, physical GPUs and WACK require separate evidence. No release, tag, submission or extra CI dispatch.

### Import guidance from workflow 76

- An ephemeral WebKit profile refused an IndexedDB Blob write even with a two-byte payload. A fresh persistent WebKit profile accepted the same transaction. The editor correctly limited the temporary profile to 64 MiB of decoded audio, but the one-file warning suggested reducing a batch.
- The warning now identifies the 64 MiB limit when an individual source exceeds it. For exhausted project space, the text distinguishes single files and batches. No change to memory limits, permission requests, project mutation or Undo.
- The regression failed on the earlier warning. After correction all 1,648 web tests, TypeScript, a separate web build and six import cases across Chromium, WebKit and Firefox passed. Staff review requested checking the exact original after rejection. At 320 × 670 and 667 × 320 the Dismiss control stayed visible. Reload retained the original Keep track at frame zero, 48,000 frames and one source. A temporary browser profile is not a phone qualification.

### Workflow 76 · extended playback

- The silent 1,790-second tests passed on Chromium, Firefox and fresh persistent WebKit. The temporary WebKit profile failed on the large file before playback. Ten references to a smaller source passed there. The individual clocks and recovery evidence are recorded in [the PR checklist](pr-44-qualification.md#picture-clock-and-file-storage).
- Staff review found a late poll could hide a sampling pause. Measure the interval before accepting the recovered timestamp and log the maximum poll interval separately. Three 300-second repeats passed with this stricter timing check. The longer run used the earlier timer. Clock figures are diagnostic_only. Physical alignment and audible sync are not_asserted.

### Node 26 LTS for app, mobile and website development

- Pinned the app root to the existing frontend CI version, 26.15.1. Both packages request npm 11.21.3 and enforce the 26 LTS line from 26.15.1 for local npm workflows, including Android's build:web invocation. Updated pairing instructions, local service guides, the separate sync builder and remote speech QA selection. Historical measurements retain the original runtimes.
- Website `f3d525e` follows its existing upstream CI and Netlify pin. Website build, lint and 269 tests passed. Both repositories rejected npm commands using Node 24. Staff caught a missing lower bound in the direct helper and a shell path restoration problem. The corrected helper test covers lower, later and non-LTS versions. The project-specific shell setup on this Mac preserved an external Node path placed first or last and restored the normal default after leaving both checkouts.
- Desktop build, 4,757 unit tests, CMake Debug, code signature and copied UI passed. The actual private sync executable returned 26.15.1 Lithium. Web build, 1,648 unit tests and 15 browser cases passed. Offline speech packaging on a private copy verified all 218 inputs and the pin. No SSH connection, phone, account, website publication or hosting change. The existing external dist symlink is incompatible with direct SSH fixture packaging. Keep the link check and stage a physical copy for that test.
- The existing Windows Release job on `d8563afb` passed native compilation and desktop workers including the restricted-PATH collaboration checks. That run precedes this further Node enforcement. WACK status is separate.

### Final hosted verification and private Android build

- [Verify on d8563afb](https://github.com/sdevil7th/OpenStudio/actions/runs/52701720026) completed with 31 successes. The optional Snap diagnostic had no source run and was skipped. The Windows, macOS, Linux and installed Intel checks passed. This run predates the individual import warning, picture sampling adjustment and additional local Node checks.
- [Windows Release](https://github.com/sdevil7th/OpenStudio/actions/runs/52701720026/job/163102528199) passed the restricted-path GPU and collaboration tests. All 22 collaboration tests and 33 native checks passed. Actual NVIDIA and hybrid hardware remain untested. [WACK](https://github.com/sdevil7th/OpenStudio/actions/runs/52701720026/job/163130408143) passed all 13 required tests. The optional checks flagged two applications and 177 executable-related references. The three PowerShell matches were in `msedge.dll` and `resources.pak`. The separate Support launcher remains. No Store submission, tag or certification rule changed.
- Staff reviewed the private APK from `441440fb`. The offline build, signature, alignment, four architectures, assets and 20 Android host checks passed. Android lint reported three warnings and no errors. See [the field checklist](pr-44-qualification.md#one-future-phone-session) for the checksum. No device was accessed. All 20 field rows remain Testing.
- Removed three approved inactive website QA dependency directories. Kept the fourth because 284 links in other snapshots use it and rechecked all 284. Free space increased by 67.5 MiB for that step. The external disk has about 10.2 GiB available after the Android build. Keep checking free space before builds.

### Field pass from cfa09f1d · 84

- [Personal sync evidence](field-cfa09f1d.md#1--personal-sync). Staff identified worker restart and desktop history timeout defects. Four worker failures and both repeated-history cases failed before the fixes. Staff also caught missing verified-upload progress, reproduced separately. The corrected 74 desktop and 215 portable tests passed, as did the rebuilt Mac Debug helper with both offline providers.
- Corrected the browser fixture's early library-only exit and attempted-trash counter. The 32-day simulation is a separate run with two intercepted services. No live sign-in, phone access, automatic scheduling, pushes or deployments.

### Field pass · 02–05

- [Input evidence](field-cfa09f1d.md#2--inputs-and-monitoring). Staff accepted local results for 02–05. One guarded, input-only stereo check ended normally at the meter display floor. The 201 mixed browser and 20 Android host passes cannot establish electrical separation, monitor safety or measured round-trip latency.

### Field pass · 27, 53 and 79

- [Keyboard, tuning and delivery](field-cfa09f1d.md#3a-and-3d--keyboard-live-tuning-and-delivery). Staff identified lost keyboard focus and stale tuning readiness. Four focus and three readiness cases failed before the changes. The cancel fixture also needed to wait for the blocked export request. Reran three browser engines and decoded the generated files locally with FFmpeg and AVFoundation. No system audio changes or user files involved.

### Field pass · 31, 34, 56, 57 and 59

- Reproduced delayed MIDI forwarding, late clock Start and program zero changing on MPE import. Fixed and reviewed. 303 units and 170 browser cases passed, one skipped. Repeated 18 native instrument and six VST3 returns. No hardware sends. [Field checks](field-cfa09f1d.md#3e--midi-guitar-and-native-returns).

### Field pass · 60, 61, 65 and 73

- Protected separation preparation and restore, output checks, private job preparation and short history reads. Verified private synthetic outputs twice for each model. Corrected Arabic voice recognition. All 13 language returns passed on each engine. Rebuilt and verified Mac Debug. Staff approved. ACE-Step generation, physical routes and listening remain open. [Details](field-cfa09f1d.md#4a--device-separation-and-private-render-jobs).

### Field pass · 76 and 77

- Reviewed decoded picture seeks and approved-voice export. Added explicit ZIP cancellation before native handoff and corrected WebKit keyboard return. All three engines passed targeted cases. [Details](field-cfa09f1d.md#4b--picture-and-dialogue).

### Field pass · 94

- Interrupted private room startup now requires an explicit retry. Fixed stale recovery listeners and first-feed instructions. Passed 102 local browser, 48 service and six host scenarios. Staff reviewed each correction. No public service or account access. Clarified the earlier test type-check history. [Details](field-cfa09f1d.md#5--artist-workspace-and-private-rooms).

### Field pass · 84 follow-up and short imports

- All six 32-day synthetic sync scenarios passed. A separate WebKit load error failed one shorter check and did not recur in three same-bundle repeats. Added bounded diagnostics and fixed three independently reproduced unnecessary worker starts. Staff reviewed the guards. [Detailed evidence](field-cfa09f1d.md#1-follow-up--sync-endurance-and-startup). Linked all 20 Testing entries to their field results.

### Field pass · closing verification

- [Results at 73e394fe](field-cfa09f1d.md#consolidated-results-at-73e394fe). Staff checked the evidence. The mixed browser run passed 839 with 115 conditional skips. The final web build matched the staged transfer bundle exactly. All six updated browser transfer checks and both Debug helper checks passed with offline provider fixtures. One previous intermittent WebKit error remains unexplained.
- Rebuilt Mac Debug and verified the signature and packaged desktop UI. Released the input meter and test servers. Removed the two temporary native probe executables generated by this pass and kept evidence on BLR-SSD. No phone, live account, service change or publishing. The 20 Testing rows each have a separate link to their outstanding field checks.

### PR 44 · nine commits and private Android preparation

- Pushed the nine commits after `cfa09f1d` through `06a954ea` to the existing PR branch. Verified the PR head and base. See [package checks and the per-workflow device plan](consolidated-06a954ea.md).
- Cleared the four approved inactive caches. Gradle still required more free space. Reused the unchanged, verified private native shell with the current editor, corrected the first signature metadata mismatch and verified the final APK. Staff reviewed the changes and package. No device installation.
- Passed 20 host tests, 97 APK-backed Chromium tests, two PWA-specific offline tests and 42 tests at the simulated packaged origin. Coverage overlaps. Logged the initial test harness mismatches and final results. FFmpeg decoded the synthetic short and long exports. No production security settings changed.
- The owner deferred the phone until last. Neither account was used. The 99-workflow check still reports 68 Local, 20 Testing, five Desktop and six Deferred. Live transfers, hardware behavior and listening remain unverified for this build.

### Desktop NAM Rack · TONE3000 return guidance

- Reviewed [Select](https://www.tone3000.com/api#select), the provider design requirements and the native callback. Kept the existing browser flow. Connect and Browse explain selecting a tone, connecting via the provider toolbar × after sign-in and waiting for **Connected to OpenStudio** before switching back. The waiting instructions stay available with the rack. Closing a browser tab has an explicit cancel and retry path.
- Staff review separated post-sign-in library errors from authentication, removed raw callback text from errors, guarded late cancellations, and checked a transient account read. Corrected an initial pedal test that tried a startup URL instead of **Pedal Captures**. Visual review caught covered guidance at 667 × 375 even after a geometry-only check passed. Updated grid sizing and checked hit targets across eight window sizes.
- **pass** 4,760 desktop units, E2E type checking, 18 picker cases across Chromium and WebKit, two Chromium rack lifecycle checks and five packaging-policy tests. Rebuilt the frontend and CMake Debug app. Code signature and packaged UI matched. The portable bundle rebuilt byte-identically. Staff approved. Private evidence is in `platform-qa/consolidated-06a954ea` under `tone-*` and `results-tone-engines`.
- **not_asserted** live TONE3000 exchange, native focus and subjective listening. No real credential, device or account was used for these fixtures. Local next-release work only, outside PR head `06a954ea`.

### PR 44 · final verification

- GitHub could not assign a hosted Apple Silicon runner on attempt one. Retried only that job within the same run after Windows certification passed. The Apple Silicon build and dependent Intel installer passed. The [final verification](https://github.com/sdevil7th/OpenStudio/actions/runs/52755061373/attempts/2) for `06a954ea` reports 31 passes, one optional diagnostic skipped and zero failures. PR 44 remained open and mergeable. Staff checked the record.
- Updated the [consolidated checklist](consolidated-06a954ea.md) and rechecked the signed APK, the 99 workflow classifications and the Debug signature and frontend files. Left the user's original untracked documents intact. No phone session or live account access.
- The separate desktop sign-in guidance is local at `dd1b1a26`. The website guide at `48943ea` distinguishes 0.1.10 from development, passes content, type and browser checks, and matches the parallel guide edits on website `develop`. The pre-existing website Download page conflict remains outside this PR. No additional push, deployment or release.

### 30 December 2026 · PR 44 and website integration

- Prepared the three commits through `b112355e` for [PR 44](https://github.com/sdevil7th/OpenStudio/pull/44). The previous run covers `06a954ea`. The next run must cover the new TONE3000 return paths as well. Kept the five original untracked documents out of the change and checked their hashes.
- Integrated website `develop` at `12be99f` into its separate feature branch. The Download page needs both the install help links and the optional Studio entry. Staff reviewed both changes. The website log tracks its own build and browser checks.
- Verified a private archive of the detached website checkout, including both generated edits and all ignored contents. Reapplied the binary patch in isolation and compared the files. Removed the idle checkout without force. Both repositories now have one primary checkout each. Phone testing remains last. No account tests, deployment or release requested.

### 30 December 2026 · PR 44 Linux package downloads

- [Ubuntu 24.04 browser shard 2 of 4](https://github.com/sdevil7th/OpenStudio/actions/runs/52778537396/job/163361181173) on `a34d4a2b` reached the eight-minute APT limit before running Playwright. Azure’s Ubuntu mirror was still transferring packages. One 12.6 MB package took roughly two minutes. The connection stayed active, so the idle timeout did not help.
- Reused the native Linux job’s official Ubuntu HTTPS mirror list before package installation in all four Linux browser jobs. Left runners without the mirror file alone. Preserved installer timeouts, download retries, test coverage and release checks. No release, deploy or manual workflow dispatch.
- Staff reviewed the fix. Parsed the workflow and compared all other steps to the preceding version. Checked missing, unwritable, existing and repeated mirror setup in temporary files. Actionlint passed. Of 30 workflow, policy, toolchain and qualification tests, 29 passed locally and Linux process-group cleanup was skipped on macOS. The GitHub run for this commit will exercise the hosted runners.
- Website `270dbee` is on the remote feature branch after 273 default and 34 opt-in tests. No website PR, deployment or GitHub Actions run was reported for that commit. The linked QA checkout was archived and removed. Both primary checkouts remain on their feature branches.

### 31 December 2026 · Priority 1 storage

- Added [individual results](offline-8e9ffd44.md). Staff reviewed 84 and the delayed status now uses the same monotonic deadline as the scheduler.
- Passed 216 storage checks, 74 isolated cloud tests, 54 Python sync tests, three renewal cases and both packaged desktop provider fixtures. No real account, private audio or network storage. Longer independent checks are logged separately.

### 31 December 2026 · Priority 2 recording and routing

- Reproduced a stuck browser output check. The previous test saw zero close calls after five seconds. Bounded silent driver verification and preserved the prior choice.
- Staff approved. 176 focused units, 20 Android host tests and 175 three-engine browser cases passed. 86 browser cases skipped, including capture cases limited to the controlled Chromium harness. Evidence in `p2-red`, `p2-unit`, `p2-browser` and `android-host`. No hardware used.

### 31 December 2026 · Priority 3a workspace

- Staff reviewed keyboard origin tracking and focus priorities. Verified the nested input dialog in both directions across the compact and wide layouts. 130 browser tests passed and two conditional cases skipped, including the related header FX, Android Back simulation, transport and timeline suites. Evidence in `p3a-red` and `p3a`.
- Storage follow-up on the rebuilt editor passed all four intercepted Drive and Hugging Face transfers in WebKit and Firefox. See `p1-repeat`.

### 31 December 2026 · Priority 3d vocals and delivery

- Staff reviewed 53 and 79. 254 live and export units passed. The three-engine group passed 75 cases and skipped six. Removed an unsupported Playwright command option and updated the Swift reader to use sampleCount. It compiled with warnings treated as errors.
- Run the existing long test in `track-share.spec.ts` with `OPENSTUDIO_VERIFY_EXPORTS=1 OPENSTUDIO_VERIFY_LONG_EXPORTS=1 OPENSTUDIO_VERIFY_FULL_TRACK=1 OPENSTUDIO_KEEP_TEST_EXPORTS=1`. Compile `tools/platform/check_export.swift` with `swiftc -parse-as-library` on macOS 26 or later. Pass the expected frame count then the matching fixture paths. Logs in `p3d-main`, `p3d-unit` and `decoder-verified`. Synthetic signal checks passed. Subjective quality not_asserted.

### 31 December 2026 · Priority 3e instruments and hardware

- Staff reviewed the routing change and evidence. Documented the loss callback contract. Two playback cases and one Thru case failed first. Then 342 unit checks, 170 browser cases with one conditional skip and 24 native recall/reopen cases passed. See `midi-red`, `thru-red`, `p3e-final`, `p3e-native`.
- No MIDI or audio sent to connected devices. Listening and real hardware performance are not_asserted.

### 31 December 2026 · Priority 4a separation and private render jobs

- Staff reviewed each boundary and its evidence. The browser group passed 110 with four conditional skips. Removed the two Chromium-only filters on synthetic stem checks. The three focused cases including guided dialogue then passed 9/9 across the engines and 12/12 on two extra WebKit and Firefox runs. The 131 focused unit cases include picture and cues. All 11 private helper and renderer checks passed.
- Actual BS-RoFormer SW, DeFormer S and M completed pause, reapproval after reload and insertion. No rights or model files shipped. The measured wall times include the automation. Subjective quality remains not_asserted. See `p4unit`, `p4a`, `inbox`, `models`, `portability` and `portability-repeat`.

### 31 December 2026 · Priority 4b picture and dialogue

- Staff review approved the initial 64 browser passes with two skips and the subsequent test expansion. Removed the Chromium restriction for controlled dialogue audio. All three browser implementations passed, and WebKit and Firefox passed twice more. No live input or personal footage. See `p4b`, `portability` and `portability-repeat`.

### 31 December 2026 · Priority 5 artist workspace

- Reproduced visible listening codes and a hidden page that could continue preparing a copy. Staff caught a further WebKit source retirement hazard. Added an explicit disconnect and stop and verified playback had advanced before hiding the page. Added picker cancellation and retry after the file handoff.
- Staff approved the 105 initial artist browser passes and 12 final focused passes including the new picker case. 48 community tests and six browser/temporary-host cases passed. No external traffic. See `listen-red`, `listen-stop-red`, `listen-final`, `p5`, `community` and `room`.

### 31 December 2026 · Follow-up on capture, monitoring and tuner coverage

- Revisited the conditional browser skips in #02–05, #53 and #59. Firefox ignored synthetic track events. The affected test now exercises the live polling guard when the probe event does not reach its observer. Pinned the test StorageManager wrapper across WebKit collection. Kept the exact 44 CSS pixel threshold with DOM measurements after the Firefox driver reported 43.9999847.
- Kept the recorder's lost-input guard intact. For the vocal meter, summing opposite signals keeps the worklet supplied with silent frames in Firefox. The live tuner and vocal suite passed all 36 cases over two runs. Input delay passed 60 over two runs. Punch, monitor and MIDI-follow capture in WebKit now use a private synthetic microphone and sink after navigation. Installing the stub earlier produced three permission denials. All six WebKit repeats passed after correction. These cases supplement prior tests, and counts overlap.
- Staff reviewed the fixtures, assertions and failure evidence. See `delay-more`, `delay-final`, `pins-more`, `pins-focus`, `voice-more`, `allpins-final`, `webkit-mic` and `webkit-repeat`. No hardware or subjective listening result is implied.

### 31 December 2026 · Offline acceptance and Android package

- [All 20 entries](offline-8e9ffd44.md) now have a dated result and a separate outstanding condition. The initial 86 conditional skips for recording and routing were revisited with controlled sources. All 261 passed without skips in `capture-final`. No physical mic, audio interface, MIDI equipment or real storage account was used.
- Both private storage simulations repeated 32 renewal cycles on two clients with synthetic pitch edits and forced interruption. The restored WAV samples matched the 96,000-frame reference on each. `sync-month` is the baseline and `sync-confirm` includes the retry changes. This is accelerated evidence only. No unattended test or live provider access was scheduled.
- The web build, TypeScript, all 1,673 Vitest cases in 234 files and 108 final artist and room browser checks passed. See `bundle-final`, `final-types`, `units-final` and `artist-final`. The suite totals in this log overlap.
- Built an interim private APK offline from `b637aa56`. Verified the existing pilot signer, SHA-256, permissions, alignment, ABIs, all 56 bundled editor files and notices. Android lint passed with three warnings. Results in `final-apk-build` and `final-apk-pin`. The earlier `880d19c5` package predates the private listening changes. A later slow transfer test prompted another build.
- Staff reviewed the Android package, controls and the privacy changes. Temporary Android 36 virtual devices ran `b637aa56` with isolated synthetic audio, no real phone and no linked accounts. See `emulator-phone` and `emulator-tablet`. Both Home and return tests hid the private listening code and cleared approval. See `privacy-android` and `privacy-tablet`. No public release, deployment or remote branch change. Desktop sources and the pre-existing untracked documents were left intact.

### 31 December 2026 · Priority 1 follow-up for large stem transfers

- A 12-stem project plus its backing track exposed a four-minute timeout in the Hugging Face fixture. The first save took 261.371 seconds under the actual client pacing and verified 29 simulated publications. The second client recovered 13 clips and received a later edit. The initial wait now extends only with new confirmed fixture publications, up to ten minutes. Provider limits and production timeouts are unchanged. See `stem-transfer` and `stem-progress`.
- Replaced the long foreground wait without feedback with a count of unique parts verified so far, including checked data reused on retry. Counts are throttled and cannot extend the watchdog, acknowledge storage, or complete a headless job. **Final checks** still requires confirmation before **synced** appears. No file names, paths or keys are in those messages.
- Three new regression tests cover interrupted readback, progress validation, overdue workers, late replies and scheduled jobs. The first run failed as expected. Fixed an overly narrow test type. The production web build and all 1,676 web cases in 234 files passed. Staff reviewed the implementation, user guidance and 320-pixel browser assertion. See `counts-red`, `counts-built`, `units-complete` and `stem-google-visible`. All cloud operations in this checkpoint used synthetic credentials and intercepted endpoints.

### 31 December 2026 · Android rotation and track controls

- Built and signed the private debug APK from `abe68771`. See [the package record](offline-8e9ffd44.md#android-package), `progress-apk` and `progress-apk-pin`. Confirmed 56 editor assets, four ABIs, pilot certificate, manifest, permissions, license files and alignment. Lint found zero errors and three warnings. The application code matches this checkpoint.
- Both isolated Android 36 emulators passed rotation with latency settings open, transport hit testing, import, Undo, Redo and private listening after Home. See `progress-virtual`. At 815 × 384 the first track extends below the viewport during tempo review. A new browser check verifies the initial control centers and the ability to reveal the full toggles before tapping. It checks Mute, Solo, Undo and track FX focus without dismissing the tempo choice. All 42 header, workspace and focus cases passed across Chromium, WebKit and Firefox. TypeScript passed. See `rotate-all` and `rotate-types`. No physical swipe or hardware routing is claimed.
- Staff reviewed the APK, emulator screenshots, regression coverage and individual acceptance conditions. Disposable virtual devices were removed. No physical phone, accounts or real audio routes were used.

### 31 December 2026 · Final offline sync evidence

- The current editor showed progress with all 12 stems and the backing track for Drive in all three engines and for Hugging Face in Chromium. Each second client recovered 13 clips, reloaded, exported identical PCM to the 96,000-frame reference and received another edit. The digest in the reports identifies the editor build. The WAV comparisons check the audio directly. See `stem-google-visible` and `stem-hf-visible`. The Hugging Face simulation took 261.408 seconds for the first save. Treat timing as diagnostic_only.
- All six library checks kept the provider wait during reopen, join and comparison. Private replacement and cancellation passed in all three engines. See `progress-library` and `progress-renewal`. These are intercepted fixtures. The seven-day real provider condition remains open.

### 31 December 2026 · PR 44 and the V2309

- Pushed the 12 commits through `886729a7` to [PR 44](https://github.com/sdevil7th/OpenStudio/pull/44). Confirmed both the remote branch and the PR head. [Windows WebKit 7/8](https://github.com/sdevil7th/OpenStudio/actions/runs/52919789905/job/163836908515) observed the profile copy prompt entering, with opacity still zero when the assertion expired. The other two widths passed. Six default-motion local profile checks passed. The failure did not reproduce on this Mac.
- For static profile review captures only, use the shipped reduced-motion preference on Windows WebKit. Other platforms keep animations. The same visibility, screenshot, copy, error and cancellation assertions still run. No retry or timeout change. Staff reviewed the transition and scope. All 18 NAM browser checks passed locally with the reduced-motion WebKit path exercised before narrowing to Windows. Type checking passed. This addresses test stability, without claiming a change to production transitions.
- [Physical session](physical-886729a7.md) began with the approved pilot APK. Verified the owner project and account inventory before and after the update. Checked the rest in a separate offline app with matching editor assets. Staff reviewed the two independent comparisons and the Quick recorder evidence. No service, release or billing change.

### 31 December 2026 · Physical editor and instrument checks

- Confirmed the new [PR head](https://github.com/sdevil7th/OpenStudio/commit/7d463116) started [Verify](https://github.com/sdevil7th/OpenStudio/actions/runs/52921532417). No manual dispatch.
- Added the phone's MIDI, tuning, NAM and six-stem evidence to the [field record](physical-886729a7.md). See private `tuner-approved.log`, `hw2.log`, `mpe.log`, `mpe-verify.log`, `program.log`, `amp2.log`, `nam-reopen.log` and `bs-review.log`. The first tuner run properly refused an unapproved input. The MIDI test initially asked for keyswitches on an expressive pattern. The editor explained why those require an ordinary pattern. The separate fixture passed.
- The private model was transferred over USB only into the isolated app and matched the installed local checkpoint. The first transfer method produced no file. Repeated over a binary stream, compared both hashes and then selected it via WebView automation. This does not certify an Android model picker or confer rights for distribution.
- The [replacement Windows 7/8 job](https://github.com/sdevil7th/OpenStudio/actions/runs/52921532417/job/163842753745) passed. The other jobs were still running at this checkpoint.
- Staff reviewed the focus, MIDI, NAM and BS-RoFormer evidence. The MPE reload assertion succeeded before a later button mismatch in the script. In edit mode the matching button is **Replace pattern**. The separate ordinary pattern and program-zero case passed. The non-sensitive `export-proof` and `model-checks` summaries distinguish file verification from listening or performance claims.

### 31 December 2026 · V2309 return and cleanup

- Linked each of the 20 Testing rows to its [physical result](physical-886729a7.md). Kept their wider acceptance conditions open. The device had no WebView speech API. The encrypted music request reopened with the same seed, timing and prompt prefix. No model generation or translation result was claimed.
- After cancellation, the second DeFormer S run reached 16%. The external harness stopped the test package at the first light thermal warning. Both clips reopened. Skipped the larger model on the phone. Evidence in private `dfs-status`, `dfs.log`, `jobs.log`, `job-reopen.log` and `job-private.log`.
- Verified muted picture relink, seek and playback, reviewed dialogue ZIP after cancellation and retry, and reset of private listening consent on Home. See `pic-link.log`, `voice-zip-verified`, `artist-privacy.log` and `artist-open.log`. No second participant, cloud operations or sharing.
- Tested the locked desktop reference last in the disposable project. The desktop parser on the Mac accepted the synthetic return. CRC, the entire original track including its FX sentinel, the new relative media path and the 48,000 mono float samples passed separate checks. This is file interchange, not a listening comparison. See `overdub-lock.log`, `overdub-out.log`, `overdub-validated` and `overdub-parser`.
- Confirmed temporary exports and private model copies were gone, then removed only the isolated test app with its private takes. The owner pilot matched the installed APK hash, original project digest, account and storage counts and permission flags. No recording service remained active. See `cleanup-confirmation`.
- Staff reviewed the remaining seven device results, timing and privacy limits, return checks and cleanup. Clarified the direct prompt-prefix check after the first text query was inconclusive. Corrected the previous emulator-only note. All 20 device links resolve and the 99-row check passed.

### 31 December 2026 · Metronome touch cross-check

- The first setup using intercepted files timed out waiting for the click-only Stop control. Serving the same packaged code over local loopback allowed the audio worklet path to run. Muted Chromium and WebKit touch checks passed at all seven sizes. Verified each center hit and both state changes. See the [comparison with the phone](physical-886729a7.md#metronome-cross-check-for-27) and private `targets.log`. Neither a production UI change nor additional handset access was required.
- Staff confirmed the 14 checks and the distinction between phone and browser measurements.

### 31 December 2026 · PR 44 verification complete

- At 08:09 UTC confirmed the [Verify run](https://github.com/sdevil7th/OpenStudio/actions/runs/52921532417) had finished successfully for `7d463116553609c8e40158d40e788e42113cd256`. Confirmed the complete 32-job list and the PR check rollup. **31 passed, one optional diagnostic Snap skipped, zero failures.** The ordinary installed Snap, [Windows certification](https://github.com/sdevil7th/OpenStudio/actions/runs/52921532417/job/163863450002), [installed Intel DMG](https://github.com/sdevil7th/OpenStudio/actions/runs/52921532417/job/163863917653) and previously failing Windows WebKit shard all passed.
- [PR 44](https://github.com/sdevil7th/OpenStudio/pull/44) remained open, clean and mergeable into `develop`. Checked the remote tip against the PR and confirmed the twelve original commits plus the test fix. Subsequent field records and checklist changes are documentation only, kept local to avoid another full build. No merge, deployment, tag or store submission.
- Staff checked the totals, PR state, commit count and documentation-only local changes. GitHub reported the successful run updated at 08:08:48 UTC.

### 31 December 2026 · DeFormer compute and phone heat

- Replaced scalar matrix tiles with four-wide storage and arithmetic on the same full-precision inputs. Kept all attention streams and skipped final decoding only for unselected outputs. Added coverage for grouped guitars, absent required lanes and heat replies.
- Both pinned private sweep comparisons passed the existing numerical threshold across 4,233,600 samples each. Maximum absolute difference was 0.000001425 for S and 0.000000256 for M. Numerical metrics and timings are diagnostic_only. Listening quality is not_asserted. Private reports in `platform-qa/ai-d390b7c9/{kernel-s,kernel-m,micro2.log}`.
- On V2309 the seven synthetic matrix cases measured six faster and one tied, including 91.8 to 7.1 ms on the large values operation. The earlier phone pass had stopped at 16% after 160 seconds. A separate, network-disabled QA package is testing the new worker.
- Staff flagged early admission and stale replies. Added a preflight before creating the worker and bound thermal replies to the active check. TypeScript and 38 separation tests passed after correcting an optional-lane annotation in a negative test.
- Staff approved the revised heat policy and selected-slot handling. Implementation remains separate from sustained on-device qualification.

### 31 December 2026 · Physical separation and first local generation runs

- V2309 completed all twelve DeFormer S outputs in the isolated app. Verified insertion and two-way history on the synthetic clip. See [device evidence](android-rendering.md#device-evidence) and private `deftest.log`, `defstatus` and `def-review.log`. Did not run M under sustained load.
- Prepared the pinned arm64 ACE-Step CLI on BLR-SSD. Streamed just the three pinned public model files into the temporary app over USB and verified every digest. No account, network permission in that app, microphone, paid service or public release.
- After checking active use, removed only the approved Android intermediates in the three old QA builds and website QA dependencies. Verified three APKs, the package manifest and lockfile were unchanged. The Android wrapper's external-volume threshold remains enforced.
- First phone run stopped during model admission. The three hashes matched. Replaced the absolute canonical-path comparison with explicit file and parent link rejection. The next run reached the real renderer, then stopped on moderate heat after about 71 seconds. No project insertion or scratch files remained. Limited the next engine build to two lower-priority CPU threads.
- V2309 cancellation preserved seed zero. Chromium exercised cancel, retry and Undo from a reopened random-seed brief. The two-thread request passed the earlier stop time, then USB dropped during evaluation. Waiting for verified device output. Added removal for partial installs and builds with retained files but no engine after staff review.
- After reconnect, the two-thread run had also stopped on moderate heat. Zero render folders remained. Added a baseline arm64 binary and feature-gated dot-product/FP16 engine that prefer efficiency CPUs when all capacity readings are available. Staff approved both variants in review and suggested the incomplete-topology fallback. The reworked Chromium retry test checks two independent, predetermined seeds on unchanged input before testing explicit zero. Web TypeScript passed.
- Cleared only the approved inactive Playwright Chromium 1217, headless 1217 and headless 1228 caches after file and process checks. Recovered 717 MiB. Preserved revision 1234.

### 31 December 2026 · Device rendering and speech

- **65.** The separate offline app ran the optimized executable on CPUs 0–3 with two threads. An original ten-second percussion request, seed zero at 120 BPM, reached review in approximately 4 min 45 s. The first readback script expected arrays. Reading the saved PCM blobs instead verified 480,000 frames per stereo channel with finite, nonzero levels. Insert, Undo, Redo and Undo passed. No scratch render folder remained. Private evidence in `platform-qa/ai-d390b7c9` includes `aceprogress4`, `ace-result.log` and `ace-readback.log`.
- **73.** Android's speech service is now available even when the WebView lacks speech synthesis. Only load voices on request. Review and insert via the existing project history. The V2309 offered 28 English entries. The selected en-AU voice at 1.1× returned 128,384 mono frames with nonzero levels. Review gating and two-way history passed at 420 × 892 with no sheet overflow. See `voice-real.log` and `voice-readback.log`. The editor had no Internet permission. The external speech service's network behavior and subjective quality were not assessed.
- Staff re-review approved engine identity checks, trust disclosure, interruption handling, space monitoring and preserving an existing take when a replacement is cancelled. The optional CPU selector now defers to Android on incomplete topology. Added an explicit response-side WebView feature check after lint. Storage admission counts actually available bytes without requesting cache eviction.
- 61 web tests, web TypeScript, 22 Android host tests and 14 Chromium cases passed, including unchanged random-seed retry, explicit zero, narrow-screen review and speed changes. Hardware and other-language limits are in [Android rendering](android-rendering.md). No desktop product source change.

### 31 December 2026 · Android pilot 5f4291da

- Final engine repeat on the isolated phone app returned the same measured frame counts, peaks and RMS. Both successful ten-second generations took under five minutes with normal or light heat at sampling. See `aceprogress5` and `ace-verified.log`. The realtime cost, full-song usability and listening quality remain unqualified.
- All 12 encrypted request and reply tests passed separately in WebKit and Firefox (24 cases). Staff integration review approved the code and requested clearer Android menu and desktop XL guidance. Updated the manual and web guide.
- Gradle offline Debug and lint passed. The report had zero errors and six warnings, including the three deliberate free-space checks. Verified signature, alignment, permissions, four app ABIs, 56 editor files, licences and both ARM64-only ACE-Step executables. Editor assets and music executables matched the isolated speech build. The final Java response feature guard received the pilot status check. Private APK SHA-256 `f9a270ecc6a7c2dfc5e37dca11378905196224fa84f3944a7748d8043f98a34e`.
- The background pilot WebView paused inspection. Resumed in foreground after the synthetic tests, compared the project digest and counts before updating, verified the installed signature-compatible APK by hash and rechecked them after opening. No active folder link or recording. Microphone and notification permissions stayed off. No sign-in, upload, account sync, deployment or public release.
- Placed three verified model files in a new private folder on the phone (2.57 GB), then checked the pilot reported them installed. No model files are in Git or bundled with the app. Confirmed removal of the isolated QA package and its test data. Only the installed pilot keeps the model files. The private results and build logs are in `platform-qa/ai-d390b7c9`.

### 31 December 2026 · PR 44 and follow-up checks

- Matched the open PR head and target before fast-forwarding the existing branch from `7d463116` to `0ae6ca34`. Left the original untracked documents alone.
- Staff reviewed the eight commits and CI coverage. Added [host and browser coverage](pr44-0ae6ca34.md#verification) without a new runner. Local evidence in `platform-qa/pr44-0ae6ca34` includes `ci-host` and `ciWeb`. Hosted results apply only to the pushed revision.

- [Priority 1 · interrupted uploads](pr44-0ae6ca34.md#check-84) · Staff reviewed verified part retention, the short startup budget and exclusion of desktop vault writes. Regression evidence in `red84`, `green84` and `final84`. The phone ran an isolated offline package.

- [Priority 2 · recording and hardware](pr44-0ae6ca34.md#check-02) · Staff review and regression checks covered input release, journal integrity and stale context ownership. 110 Chromium cases passed (route-final). Synthetic Android only, permissions unchanged.

- [Priority 3a · workspace](pr44-0ae6ca34.md#check-27) · Staff reviewed compact layout, focus and press behavior. No global accessibility settings were changed.

- [Priority 3d · audition and export](pr44-0ae6ca34.md#check-53) · Staff found both stalled reads, stale progress and a detached reply risk, then reviewed the fixes. Both stalled reads reproduced before the changes. 19 unit and 20 Chromium checks passed (green3d, verify3d). Java build tracked separately.

- [Priority 3e · hardware and interchange](pr44-0ae6ca34.md#check-31) · Staff flagged clock reassignment and stalled discovery, then reviewed the fixes. 37 browser hardware and interchange cases, 22 dedicated Chromium hardware checks and 306 instrument and hardware unit checks passed. TypeScript passed. No physical routes were opened.

- PR 44 follow-up · Added a host regression for a detached WebView, cancellation and a fresh save. All 25 Android host checks passed. Documented clock identity review and the microphone release deadline. Staff reviewed the writer harness and Follow changes.

- [Priority 4a · on-device AI](pr44-0ae6ca34.md#check-60) · Staff identified optional engine leakage and partial installation recovery. Gradle first assembled without the optional tasks. Verification caught it. Declared the preBuild dependencies and verified signatures, permissions, alignment, four ABIs, 56 editor files and notices with the pack on and then off in the same tree. Lint passed. Both extra-file and directory-link negative fixtures were rejected. Of 27 initial Chromium tests, 24 passed and the three opt-in Mac speech cases were covered in the later 13-language run. Corrected the missing await and Firefox Host header in the test harness. Staff rechecked packaging, recovery and the loopback-only harness.

- [Priority 4b · picture and dialogue](pr44-0ae6ca34.md#check-76) · Staff flagged a cancellation test that unblocked the operation before checking the UI. Confirmed failure, detached the preparatory wait and rechecked cancellation, focus and retry across three browser engines. Initial Chromium picture batch passed 19 with three opt-ins. The extended 10-case run passed nine and missed the loaded clock gate. Recorded the separate isolated pass without changing the threshold.

- [Priority 5 · artist review](pr44-0ae6ca34.md#check-94) · Staff found a stalled read and a second-stage verification retry issue. Both changes passed review. The creator browser batch passed 35 cases. The combined follow-up suite passed 72 cases in Chromium, Firefox and WebKit after correcting a WebKit blob-worker fixture. No cloud project, external listener or release was created. The temporary offline app and one-time test keys were removed. The installed private pilot remained in place.

- PR 44 · Staff reviewed the remaining phone-mix harness. Its hard-coded path rejected the Mac’s external build link. Switched to the shared QA helper and the physical output directory. The original release verifier still rejects symlinks. The phone-width synthetic mix, 18 built-in instrument and six signed AmpliTube round trips passed. The latest intercepted Drive and Hugging Face remix tests restored both notes and credit. BS-RoFormer SW passed the private six-track synthetic run. No subjective audio assessment.

- PR 44 · Rechecked DeFormer S and M with individual stems enabled. Both passed twelve-track insertion, history and cold reopen in Chromium on the Mac. Earlier M results covered a grouped output only. Sustained phone and tablet performance checks remain open. Private evidence under `platform-qa/pr44-0ae6ca34` includes `actualModels`, `webFinal`, `checkedFixture`, `final59`, `latestHost`, `pack4aV2`, `packPlain`, `long4b`, `isolatedClock`, `latestCollab`, `latestNative`, `latestVoices`, `latestAmp` and `handoffAgain`.

- PR 44 · [Verify 52947873676](https://github.com/sdevil7th/OpenStudio/actions/runs/52947873676) passed for the eight pending commits pushed through `0ae6ca34`. 31 jobs passed and the diagnostic Snap job was skipped. The WACK artifact recorded 13 required passes and two optional findings, application count and blocked executable references. All three PowerShell strings were in bundled browser resources. No hosted rerun, merge, publication or changes to the Store. Subsequent commits remain local.
- Final storage repeat · The verified editor bundle passed the intercepted 32-day renewal, interruption and cold restore on both providers (`finalMonth`). Observed eight older Drive revisions retired and no remote Hugging Face deletion, consistent with the selected policies. The real seven-day trial remains outstanding. Verified all 20 result links against the 99-row checklist. No change to the five existing untracked documents.

- [Priority 1 · cloud storage](pr44-22953b6f.md#check-84) · Pushed 13 commits to PR 44 through 22953b6f. Staff identified delegated save and recovery failures and caught a listing call and marker size omission during review. Corrected both. 75 targeted tests, portable type checking and the Chromium CI command passed locally. No live provider traffic.

- [Priority 2 · capture and routing](pr44-22953b6f.md#check-02) · Staff approved immediate startup release without unlocking the workspace while an unfinished journal can still commit. Chromium reproduced the former failure (red2). All 33 cross-browser targeted cases passed (green2) including interrupted recording and a retry in the same editor. Synthetic input only.

- [Priority 3a · compact mixer navigation](pr44-22953b6f.md#check-27) · Staff reviewed both inspector entry points and the direct FX path. The first fixture sent Enter before track creation completed. It now waits for the clip and checks the actual focused opener. All 12 cases passed (focus27c).

- [Priority 3d · monitoring and delivery](pr44-22953b6f.md#check-53) · Staff reviewed both fixes. A stale test expected headphone wording from the device error. The unit test now checks the typed error and the UI test checks the actionable message. Six targeted browser tests, 1,691 portable unit tests and type checking passed. Earlier routing run passed 332 with one missing WebKit simulated-mic test, and all 105 workspace and layout checks passed.

- [Priority 3e · controllers, instruments and interchange](pr44-22953b6f.md#check-31) · Staff approved the shared controller route guard. Three Chromium cases failed before the change, then 12 targeted cases passed across three engines. All 330 hardware, instrument and MIDI Learn unit tests and portable type checks passed. The monitoring and delivery suite also passed all 69 cases. No physical output or MIDI sent.

- [Priority 4a · cancellable local jobs](pr44-22953b6f.md#check-60) · Staff spotted a pre-render cue binding wait without a Cancel control and suggested distinguishable retry audio. Addressed both. The two failing cancellation cases passed on three engines. A missing page in a unit fixture now flows through normal incomplete-pause validation. 198 focused unit tests, portable type checks and 25 Android host checks passed. The phone is excluded from this pass.

- [Priority 4b · video and dialogue](pr44-22953b6f.md#check-76) · Staff approved separating cancellable reads from committed edits. The three old failures are covered by nine passing cross-browser tests (greenB). Type checking and all 189 MIDI, rack, routing and interchange tests passed. The offline provider and native desktop comparison matched all 96,000 frames in each of 12 arrangements (pcm57). Both DeFormer sizes completed twelve-track review with renewed consent and history (pause4).

- [Priority 5 · private collaboration](pr44-22953b6f.md#check-94) · Staff approved the private listening and recipient changes. Twelve cross-browser cases passed plus three repeat checks counting each source disconnect. Prior suite passed 66 picture and dialogue cases with six opt-in skips. Ran 13 separate local Mac voice round trips successfully. Both intercepted providers recovered a pending edit after eight real minutes offline, simulated eight daily renewals, an interrupted save and reload. This does not count as the live pilot.

- [PR 44 offline verification](pr44-22953b6f.md#local-verification-at-the-eight-checkpoints) · Staff reviewed the eight checkpoints through be38e7fa. All 1,692 portable unit tests, 25 Android host checks, 126 private-review browser cases and both offline debug package inspections passed. Recorded individual results, skipped cases, hashes and seven lint warnings. No phone installation, public services, sign-in or release. The initial clock launch found the collaboration test server on port 4336 and exited before testing. The isolated repeat uses a separate port.

- [Private backup and cloud recovery](pr44-22953b6f.md#recover-an-edit-before-switching-cloud-versions) · An initial harness run tried to split before selecting a restored clip. Corrected the selection. All six provider and browser combinations exported an offline split, restored it in an independent profile and reopened the single-clip original. Staff caught an upload counter that missed Drive trash operations, an incompatible short-circuit test flag and an ambiguous code comparison. Repeated all six checks with the stronger guard. Each version matched 96,000 stereo frames and no provider mutations were requested during recovery. Rejected the incompatible options before starting the browser. Updated the recovery and controller instructions after review.

- Final bundle · Both intercepted providers renewed across 32 simulated days and respected the interrupted-save hold. Managed Drive retired eight revisions while Hugging Face retained its history. All three approved local separation checkpoints passed pause, reload, review and history. All ten Chromium picture checks passed including five minutes of continuous playback. Clock and model timings are diagnostic_only. Listening quality and real device behavior are not_asserted.

- [PR 44 hosted result](pr44-22953b6f.md#hosted-verification) · Verify run 52976821845 completed successfully at 22953b6f. Confirmed the head and all PR checks separately. 31 passed, zero failed and only Diagnostic Snap skipped. Installed Snap and both Mac architectures passed. All 13 required Windows certification tests passed. Optional Application count and Blocked executables remain flagged. PowerShell matches occurred only in bundled browser files. No reruns, releases or deployments. Local changes through afedeb9d were reviewed and tested separately. No phone, live sync accounts or desktop source edits in this pass.

### 31 December 2026 · Consolidated Android checks and PR 44

- Pushed exactly 11 commits from `22953b6f` to `b1c659f2` on the [existing PR](https://github.com/sdevil7th/OpenStudio/pull/44) after checking the remote head, diff and local branch. [Verify](https://github.com/sdevil7th/OpenStudio/actions/runs/52988925657) includes the new intercepted Drive worker test in the existing Ubuntu shard. Staff reviewed its scope and the offline device plan.
- Built a separate, network-disabled Android QA app. Its 62 package assets and optional engines matched the checked APK. Android 36 virtual phone and tablet passed import, rotation, metronome button sizing, Undo, Redo and private code masking. The tablet kept focus on Session options after opening the mixer. Phone landscape showed clipped track buttons. Both reproduced on Chromium. Evidence for this pass is under `Developer/Builds/OpenStudio/platform-qa/pr44-b1c659f2` on BLR-SSD.
- Staff identified two additional checks. Reproduced lost focus after closing the inspector with Focus arrangement active. Preserved More edits on a short screen with an active loop. The first 18 portable cases and the seven-height check across all three browser engines passed. Staff approved the revised changes. The updated debug build passed signature, alignment, permission, four-ABI, license and editor checks. Android lint reported zero errors and seven warnings.

- [27 · Mixer and controls](editor-delivery.md#arrangement-and-projects) · 172 browser cases passed. The two WebKit and Firefox skips cover synthetic Chromium-only touch. The updated Android 36 virtual tablet passed both mixer paths, section geometry, keyboard traversal and private Files cancellation. On the V2309, both mixer entries focused the expected control, Tab reached Click off and Mixer channel, and closing restored Focus arrangement or the launching FX button. Held metronome targets and Stop click only measured 44 × 44 CSS pixels. The standalone click did not advance the arrangement. Neither device had horizontal overflow in these checks.
- [84 · Storage](editor-delivery.md#99-workflow-checklist) · The [hosted retention job](https://github.com/sdevil7th/OpenStudio/actions/runs/52988925657/job/164066278149) ran the named Chromium managed Drive worker round trip once and passed. It used provider fixtures. Offline Android import survived a cold start with the same project digest. The seven-day live test remains open.
- [02–05 · Recording](editor-delivery.md#99-workflow-checklist) · On the isolated V2309 app, Quick saved 34,560 frames in front and 115,200 frames through Home at 48 kHz mono. File size grew in the background. Two WAVs and two receipts remained on-device with no partials or running service. Revoked temporary permissions. A held synthetic editor start stopped its track before the delayed draft callback, leaving no draft or chunks. A fresh stereo fixture survived a cold start with 93,696 frames and distinct channels. Home reset the 29 ms correction. No loopback, external input or monitoring claim.
- [53 and 79 · Tuner and export](editor-delivery.md#99-workflow-checklist) · Synthetic A4 showed 440.0 Hz, zero cents. Selected the 250–750 ms edit inside the separate 125–875 ms loop. Observed Android Files cancellation and retried. The saved PCM16 WAV held exactly 24,000 stereo frames with signal at 48 kHz. Removed the matching synthetic export after verification. Staff reviewed capture, transport and export evidence. Listening quality is not asserted.
- The first unit run omitted the desktop headers from the QA copy and failed two suites on file lookup. Added the matching Git source to the external copy and ran all 236 suites again. All 1,692 tests passed.
- [31, 34, 56 and 59 · Instruments and routing](pr44-b1c659f2.md#instruments-and-mixing) · On the V2309, pressure 53 persisted after a process restart. MPE blocked keyswitch controls, while the separate plain pattern accepted program zero. NAM printed the test capture, supported undo and redo, rejected a changed file, relinked the original and restored dry audio. Staff checked the navigation retries and intentional export restrictions.
- [57 · Desktop returns](pr44-b1c659f2.md#check-57) · All three browser engines passed native restore with AmpliTube and the three built-in instruments. The explicit DLS and Sampler attempts failed at load. The Mac build specifies JUCE_PLUGINHOST_AU=0. Mobile return and backup passed separately.
- [60, 61, 65 and 73 · Device processing](pr44-b1c659f2.md#on-device-processing) · BS-RoFormer returned six tracks. DeFormer S reached 59% before the initial external thermal cutoff. Checked the empty ACE-Step install and a 61,010-frame Bengali speech render. All checkpoints and generated test assets stayed private.
- [76, 77 and 94 · Picture, dialogue and private feedback](pr44-b1c659f2.md#picture-and-dialogue) · Verified changed-file cancellation, matching video relink, approved-take archive contents and a synthetic encrypted note that returned to the correct half-second marker. Repeated the full listening check after correcting the driver to look for the marker on the timeline after the dialog closed.
- GitHub could not allocate the [macOS arm64 runner](https://github.com/sdevil7th/OpenStudio/actions/runs/52988925657/job/164070040410). No steps started. GitHub required the original run to finish before retrying the job. The targeted retry later passed. No change to CI gates.
- Staff reviewed all three browser returns, the disabled Apple format, the physical test evidence and the in-memory scope of the encrypted exchange. Updated all 20 Testing rows. Verified each current and earlier target, all 99 statuses and the five pre-existing untracked documents.
- [61 · DeFormer S](pr44-b1c659f2.md#check-61) · After cooling, allowed the phone's built-in pacing at light thermal load with an external stop at moderate pressure. The first review sample arrived about 448 seconds after retry. Battery temperature ended at 36.9 °C. All twelve outputs inserted and Undo, Redo and Undo again restored the three starting clips. Timings and temperature are diagnostic only.
- [57 · V2309 to Mac](pr44-b1c659f2.md#check-57) · Android Files exported a mapped synthetic take using a Mac AmpliTube template. The Debug probe recalled and reopened the transfer. It retained the exact template state and 17 controls. Active and bypass renders differed with signal in each. Respective digests matched across reopen. Staff confirmed the evidence and limits.
- [34 · Program-zero regression](pr44-b1c659f2.md#check-34) · Android Files exported two initial program-zero messages. The new chord regression reproduced two instead of one. Now an explicit program on tick zero replaces the default voice. The tests cover a zero program, matching and different defaults, a one-tick boundary, a later program and CC-only setup. The first build caught optional event metadata in the new tests. Corrected the assertions and reran the build and all 1,695 tests successfully. The updated physical export matched the 63-byte input exactly. Staff approved the fix and compared both files.
- On the rebuilt isolated V2309 app, cancelling the ACE-Step file picker kept the project and enabled retry. Verified both temporary permissions off and all five synthetic exports absent from Downloads. Verified the installed QA package ID, path and APK digest, removed that package with its private recordings and temporary checkpoints, and confirmed absence for user 0. No pilot update or publication.
- [Local Android results](pr44-b1c659f2.md#package-and-test-results) · Both Android 36 virtual form factors passed on the final MIDI APK. Inspected the short landscape display. The entire Arm, Mute and Solo row was visible above the clip actions, with BPM and meter values aligned. Staff reviewed the updated tests, phone file comparison, cleanup and [Windows certification report](pr44-b1c659f2.md#hosted-verification). All 13 required checks passed. Both prior optional warnings remain.
- [PR 44 final CI result](pr44-b1c659f2.md#hosted-verification) · Once the first attempt finished, retried the cancelled Apple Silicon job on the unchanged b1c659f2 revision. Both it and the dependent installed universal DMG check passed. Verified 31 passes and one diagnostic Snap skip on the open, mergeable PR to develop. The real installed Snap passed. No workflow edits, merge, release, submission or deployment. The subsequent device corrections at 9f2f8adb and 4a23d2eb are local.

### 1 January 2027 · PR 44 and follow-up verification

- Pushed the six reviewed commits to [PR 44](https://github.com/sdevil7th/OpenStudio/pull/44) at `e30f1f50` and verified the head against develop. The isolated build passed 1,695 web tests. Six intercepted provider recovery cases passed across Chromium, WebKit and Firefox on the pushed revision.
- [84 · Cloud library](pr44-e30f1f50.md#check-84) · Reproduced hidden healthy projects, unavailable reads after concurrent uploads and a restore blocked at 8,193 objects. Separated bounded recovery reads from writes and guarded cleanup. Staff reviewed the provider and desktop behavior. Added a pending-retirement test on their recommendation. All 233 scoped tests passed. Evidence in `cloud-red`, `cloud-verified` and `cloud-build`. No live accounts.

### 2027-01-01 · 02–05 · Protect recording when storage checks hang

- Reproduced a stalled microphone start and, on staff review, a separate stuck poll during a take. Bounded both and protected cancellation and retry. No callback work or native changes.
- 161 scoped unit checks and nine targeted browser checks passed. The initial broader run passed 275 with one documented WebKit microphone skip. Staff re-review approved. No physical signal, device or account used.
- Added accelerated 32-day fixture results and six post-change transfer checks to [the follow-up report](pr44-e30f1f50.md).

### 2027-01-01 · 27 · Keep keyboard focus visible in Session

- Reproduced partial command clipping in Firefox at widths 390, 568, 800, 854 and 1366. Increased scroll clearance without a scroll listener. Staff found the transparent picture input also needed a visible focus target.
- Staff re-review approved after strengthening both directions of traversal. All 18 targeted cases passed. Separated the global outline rule for browsers without selector support. See [follow-up tests](pr44-e30f1f50.md#check-27).

### 2027-01-01 · 53 · Bound tuner startup

- Added permission and audio-resume timeout regressions with a synthetic track. Both failed first. The tuner now releases the current stream and ignores any late grant. No audio is routed to speakers.
- Staff approved ownership, startup timeout and retry. Pinned the fake media device wrapper for WebKit. All 36 focused browser checks passed. Physical latency and listening quality were not assessed.

### 2027-01-01 · 79 · Recheck queued exports

- Reproduced starting a queued render after free quota fell to zero. Added a cancellable check and kept completed file retrieval available. Staff review then identified a false refusal with a highly compressed prefix. Reproduced it, checked the unfinished bounds in the worker and preserved the existing job format.
- Staff re-review approved. 85 unit and 69 browser checks passed. Updated [recording and keyboard evidence](pr44-e30f1f50.md#check-79) after the combined runs.

### 2027-01-01 · 31, 34, 56, 57, 59 · Controller lifecycle and desktop exchange

- Two permission and controller tests failed first. Bounded Web MIDI grants and released learned and step inputs on pagehide without waiting for a visibility event. Six focused browser passes. The larger run reported 143 passes and one WebKit simulated microphone skip. Staff approved the teardown and shared read deadline.
- 63 NAM, rack and native preflight checks passed. Staff reviewed this evidence separately from the 18 instrument and six AmpliTube recall/reopen checks and the offline Mac mix and backup probes. [Test scope](pr44-e30f1f50.md#check-31) excludes physical MIDI and live monitoring.

### 2027-01-01 · 60–61 · Local stem recovery and suspension

- Reproduced stale storage admission for SW and S after a simulated clock jump. Reused the bounded read helper while retaining the stricter estimate requirement for saved pauses. Staff review approved.
- [All three private model checks](pr44-e30f1f50.md#check-60) passed through saved-window recovery and editable insertion in Chromium. Tested only with generated sweeps on the Mac. No weights in Git, account access or physical audio. Performance is diagnostic_only and subjective quality is not_asserted.

### 2027-01-01 · 65 and 73 · Keep encrypted copies without late writes

- A pending local copy survived navigation and held the dialog open before the change. The owner now aborts preflight on leave. A timed-out file or quota read cannot commit a late history copy. Started transactions still complete or abort atomically.
- Staff approved. The [history, speech and translation checks](pr44-e30f1f50.md#check-65) include 42 real offline speech round trips. No new ACE-Step generation or cloud operations.

### 2027-01-01 · 76–77 · Verify picture links and prevent late dialogue playback

- An audio file renamed to MP4, a held picture read and two delayed take starts all failed their new regressions first. Verified metadata before linking and retired timed-out reads and output preparation. Preserved a separate preparation budget for the backing worker after staff review.
- [Picture and dialogue verification](pr44-e30f1f50.md#check-76) passed 72 browser cases, including independent FFmpeg checks. One earlier WebKit boot timeout is recorded there. Staff re-review approved. No recordings from a physical input.

### 2027-01-01 · 94 · Retire late private excerpt playback

- Reproduced a stalled decoder preventing a timely retry. Bounded preparation and release on Pause, unmount and navigation. Staff approved the replay and ownership checks. 87 artist, private room and listening cases passed with fixtures. Updated the private preview manual.
- The local web suite passed all 1,718 tests and the Node runtime check. All 25 Android host tests passed. [All twenty rows now have distinct evidence](pr44-e30f1f50.md). Device, listening and long-running checks stay separate.

### 2027-01-01 · Integrated private build and staff review

- Verified that the isolated build matches every changed frontend file through `386d6707`. Desktop source, CMake entry points and the five pre-existing untracked documents were unchanged. All 99 rows and 20 separate current and prior result links verified.
- Built the Mac sync helper locally and passed both isolated fresh-process provider tests. Android debug assembly, 25 host tests and package verification passed, with zero lint errors and seven warnings. No APK installation. [Package digest, format checks and remaining limits](pr44-e30f1f50.md#combined-qualification).
- Staff reviewed the integrated checkpoint. Clarified the two earlier short Android ACE-Step runs and the outstanding device endurance check.

### 2027-01-01 · 77 · Desktop placement and offline delivery

- A portable dialogue ZIP with an alternate and two overlapping lines passed desktop placement, duplicate prevention, Undo, Redo and delivery selection using the desktop store and a simulated bridge. A separate native Mac Debug scene passed independent decoding and rejected all three source hash mismatches. Staff approved. [Scope and results](pr44-e30f1f50.md#check-77).
- All 1,719 portable tests, the Node 26 runtime check and web type checks passed. Desktop tests passed 4,760 cases. The 57 selected Chromium cases passed after adding the tracked third-party notice to the partial QA copy.
- [Additional results](pr44-e30f1f50.md#additional-checks-on-the-integrated-build) cover playback and picture timing, offline sync and the Windows certification report. No device, real provider or release action.

### 2027-01-01 · PR 44 · Hosted verification at e30f1f50

- GitHub reported runner capacity cancellations before any steps in the macOS input-profile job. Retried that job alone twice. [Attempt 3 passed](pr44-e30f1f50.md#hosted-verification) with 31 checks successful and one diagnostic Snap skip. The installed Snap check passed. No CI settings changed.
- The [local desktop checks](pr44-e30f1f50.md#desktop-browser-coverage) passed 536 distinct cases including editor tests using exported Mac schemas. Three opt-in cases lacked their project or native preview input. Staff approved the local and hosted evidence separately.
- All 20 Testing entries have a result and outstanding conditions. The additional work through `642214d9` and this report are local. The six requested commits are on the open PR to develop. No merge, release, paid service or deployment.

## 1 January 2027 · Instrument performance from 3bdc3602

- Built 15 shared voices with a fixed 32-slot bank and independent key, channel and controller state. The [bow and wind](winds-research.md), [string](plucks-research.md) and [keyboard and drum](keys-drums-research.md) notes document the acoustics, player feedback and audition criteria. No new services, sample files or NAM changes.
- Staff review found a high-rate clamp, repeated-note level jumps, silent slides after long holds and a risk of releasing other channels during voice stealing. Added checks for the sample clock through 384 kHz, retained-key return, sustain, channel isolation, resets and hi-hat choke. The standalone suite passed. A deliberate local reversion to the old cap failed at 352.8 kHz.
- Prioritized playing response over compatibility. A fretted overlap carries string energy with finger contact. Connected bows and winds respond to the next key's velocity while preserving their resonances. The fretted tests used single notes, overlap, a bend and release at five sample rates. Signal measurements are diagnostic only.

### Default sounds, touch and controller monitoring

- The Mac Debug app passed 337 stock-content checks including 27 preset recalls, explicit Default, factory insertion, channel panic timing and four sample rates. The frontend passed 4,780 unit and 10 editor checks. The new insertions use Analogue poly, Concert grand, Steel acoustic and Acoustic kit. The factory bank uses no downloaded sounds.
- Web and mobile use the same 15 models for live monitoring and offline pattern rendering. Fixed a missing archive field, an overestimate of the closed-hat workload, key releases when a second pointer moved focus, duplicate monitoring and stale member expression. Web tests passed 1,785 checks. Browser tests passed 91, with the two non-Chromium multi-touch injection cases skipped.
- A standalone 48 kHz C++ versus WebAssembly diagnostic used one held note per model. Largest absolute sample difference was below 9e-8. Native app output, host mixing and speakers may differ. The [audition generator](../../tools/tests/studio_auditions.mjs) writes 57 isolated WAV checks to a new local folder.

### 2027-01-01 · Studio instruments, playing surfaces and ambient scoring

- [Instrument report and listening criteria](studio-instruments.md) · Checkpoints 40 and 41 now cover 18 shared Studio voices and 30 factory sounds across the existing four hosts. The 20 separate hardware and extended verification rows retain their prior status. No physical device, microphone, online account, publication or paid service used.
- `29775320` added three original scoring pads and CC66 selective sustain. Review found a two-second audition cutoff and stale cloned parameters. Added live control bindings, finite release retirement, session replacement and native coverage. The first grand stress probe found subnormal values after the highest key faded. The updated piano explicitly silences spent filters and has a nine-second regression.
- `fe7c2780` and `185c6c26` introduced the family picker, guide, expressive surfaces, visible worklet preparation and recording. Staff review found pointer ownership across octave and preset changes, a clipped landscape slider, lost unison takes, shared-controller routing and long previews on the main thread. Added matched input tests, moved pad previews to a worker and kept the first recorded unison with a visible warning. Desktop tests originally used Space, which is reserved for transport. Enter exercises the intended key. A fretboard-specific hint now also reports the live monitor state.
- `490c4754` adjusted the hammer and soundboard, steel-string upper modes, solo and short bows and reed. Staff review checked the voice budgets, resonance bounds, reset and real-time path. The standalone stress probe exceeded a 128-frame deadline under simultaneous builds. The report retains the loaded measurement alongside the isolated repeats.
- `2466d8fb` added the self-contained listening page. Review led to bounded WAV preflight, peak-aware attenuation and hiding the waveform during blind selection. Changing the recording or preset ends the comparison. No vendor audio was used. Preference and physical latency remain unverified.
- CMake Debug, native stock and preview, TypeScript, browser, Android package and emulator verification passed as detailed in the report. Local evidence under QA folder `instruments-3bdc3602` includes `stock.json`, `preview.json`, `desktop-complete`, `web-frozen`, `unit-frozen`, `apk-frozen`, `emulators/{Phone,Tablet}-frozen.json`, `cross18-results`, `bench-under-build.csv`, `bench-{1,2,3}.csv` and `listen-frozen`. The separate website guide commit `7a6ba81` records the desktop editor as development only.
- Website follow-up `e550314` explains that Rise takes effect on the next attack. Website typecheck, guide lint and an isolated rendered section at three widths passed. The full website build and deployment were outside this pass. App shortcut validation passed after separating unrelated manual bullets. An optional sibling-guide test still fails on six existing coordinated 0.1.10 references. The pre-instrument source has the same six provenance mismatches. The guide validator and those references were left intact.

### 2027-01-01 · Instrument articulation and endurance, checkpoints 40 and 41

- Free timing now stores key release to the nearest MIDI tick, including pedal lifts and Stop. Gesture timestamps start at the performed attack. This prevents counting a loose strike's delay twice. The editor offers positions inside the audible note. Any per-note expression switches the pattern to independent voices, matching the individual members used in its MIDI export.
- Staff review reproduced a disappearing final bend in a 1.75–2.4 step note and an inaccurate hint about mixed takes. Added finger, pedal, stop, archive, PCM and MIDI export checks. All 310 portable instrument tests passed across 34 files. A repeated pitch still occupies a single lane with one grid cell per attack.
- Plucked and driven strings now respond to fast ascending and descending legato, longer slides and interrupted travel. Cymbal rolls retain up to two previous undamped strikes. The acoustic kit changes the distribution of impact energy with velocity and sample rate. See [plucks](plucks-research.md) and [drums](keys-drums-research.md) for observations and limits.
- Desktop Studio voices accept explicit MPE zones and RPN bend ranges. Same-frame pre-bends start at the requested pitch. Review caught a short release still driving the string, spent drum noise paths and the export boundary cutting every tail to 12 ms. All Notes Off now releases keys and preserves ringing drums. All Sound Off remains immediate. The first mode-change regression exposed a missing ordinary-channel telemetry reset mask. Corrected and reran all five native suites and 18 single-note native/WASM comparisons. Sound preference remains unasserted.
- Part-pedal positions on Concert grand change the release. Reapplying sustain catches only the energy left in a fading note. Tests at 8, 44.1, 48, 96 and 192 kHz cover missed notes, retriggers, release and reset. New controller points preserve mod wheel, channel pressure, colour, soft pedal and damper through recording, editing and MIDI. Per-note data remains separate. Corrected playback of shared controls from a split keyboard after staff review. Hardware output qualification is separate.
- Connected fret modes use overlapped real notes for slides or hammer-ons and pull-offs. Bend still records independent MPE curves. The first browser run clipped Sostenuto in short landscape Firefox. The next exposed a WebKit focus and measurement race when moving along a held string. After revisions the WebKit Play suite passed all 17 cases and four additional repetitions. No physical phone was used.
- Eight standalone bank, instrument and routing probes, 18 native/WASM comparisons and 359 instrument and project return tests passed. These include separate motion for string players, pressure and register response for flute and sax, the new synth legato dynamics, earlier damper action and the pad's release envelope. Short pad notes no longer keep opening during release. Tone and Browse play the full tail on Worker hosts. See [winds](winds-research.md), [keys](keys-drums-research.md) and [atmosphere](ambient-research.md).
- Native preview review uncovered two races at the end of a lease. A generation now distinguishes a second strike of the same pitch and a short tap between callbacks. A press racing retirement marks the lease for another block or acquires a new one. The headless preview case compares a direct drum processor with the actual preview from frame zero through a re-strike, short tap and crash retirement. CMake Debug, isolated preview, stock content, MPE and MIDI/CLAP review passed. The first portable hold-and-arrow rerun exposed a WebKit timing race. Synchronous fret measurement and explicit focus handoff passed all 17 WebKit Play checks plus four independent repetitions.
- Simulated hardware and both MIDI file formats now reserve members under the damper, send the pedal lift before reusing a member, and merge agreeing manager lanes. Conflicting manager controls require separate zones. Staff review caught a soft pedal left active by cancelled playback. Regression coverage includes Android send/cancel behavior, both zone directions and overlapping layers. 186 portable checks and the JVM sender checks passed. No hardware messages were sent.
- Staff review traced stale channel state to member ownership changes, selector reset and pressure chase. Thirteen directed JUCE chase cases passed in optimized and sanitizer builds. Ordinary seeks preserved 83,553 messages in the comparison and a second run covered 3,900 pedal and expression cases. New checks include CC121 with channel volume and per-member timbre. Desktop MIDI/CLAP regression passed offline.
- Seven Studio models now use independent stereo components. Matching partials on already-open piano strings respond to later attacks. Staff review caught same-frame bends and superseded strikes. Upper-register oscillator and guitar tests exposed folded harmonics at extreme upward bends. Changes preserve the representative midrange probe samples on the tested guitar and synth, with an upper drive transition from 10–15% of the rate. Low sample rates reach that transition earlier. Spectral levels and CPU time are diagnostic only.
- Rebuilt the WASM bank and passed 11 standalone probes. Isolated 48 kHz native/WASM comparisons across all 18 voices, including stereo, had maximum absolute sample delta below 0.00000008 before the export ramp. The old JUCE regression failed 24 dual-mono assumptions. Replaced that expectation with two-channel bounds, mono or stereo placement, attack-block signal and exact panic silence. The new stock run passed all 30 presets, with Studio routing at 44.1, 48, 96 and 384 kHz. Started a four-pass paced test with 100 seconds per model. Evidence under platform-qa/instruments-219c4894, bank-final, dual-results, controller-reset, drive, alias, desktop-6 and soak-final.
- Preview follow-up covers one-block taps on both MPE zones, stop and panic before the first callback, source and sample-rate changes, heartbeat ordering, stereo preview and mono device folding. Corrected the report field ordering after a compilation failure. The rebuilt Debug instrument-preview, stock-content, MIDI/CLAP and MPE groups passed.
- Stereo portable output now survives Live, Loop, preview, harmony, trimming, joining, session archive and reopening. Each live plane has a bounded stride and mono remains available. Seven stereo profiles passed both-plane and mono comparisons against 120-frame live chunks. A second test covers real worklet processing of 128-frame blocks with a split piano, damper and channel controllers. Studio Play and preview behavior passed 87 cases across Chromium, Firefox and WebKit before the new key pressure changes. Shared note types now distinguish standard poly pressure and MPE members.
- Keep ordinary key pressure attached to its pitch without requiring an MPE zone or interrupting Glide. MPE pressure and brightness on a manager are separate from member gestures. The editor, portable archives, USB input and output, and both standard MIDI writers use the distinction. Fixed resets on split pianos and both managers after staff review. Matching split inputs, dormant pedals and event limits are covered. 203 focused portable checks, the 96-test controller pass, TypeScript and three synthetic Android Java checks passed. Physical MIDI remains unverified.
- Signed cents in the bend readout make a target bend visible through direction changes and horizontal movement. Slide and Hammer / pull keep their own instructions. Enlarged tablet strings and clarified the two playback stops for screen readers. 33 Play cases passed on three browsers, covering four viewports, editable recording, return to centre and stable geometry.
- Desktop keys and pads offer Soft 48, Medium 80, Firm 100 and Accent 127. The isolated bridge latches each strike. The grand reports partial damper levels and both other pedals. Staff review caught a lingering crash on immediate restart, queued blur strikes and click-only activation. Debug preview, stock, MIDI/CLAP and MPE groups and 22 desktop browser checks passed. The isolated preview does not write to tracks.
- Rejected incomplete, aliased and sparse planes before playback or commit. Resolved the preview timing in one place and bounded worker errors so malformed audio cannot stringify on the UI thread. The first 249-case browser run had six failures after adding the MIDI route suffix. The option was already selected in the accessibility snapshot. Targeting the named combo box produced 21 passes including the six failures. The web unit pass at this checkpoint had 1,896 tests.
- Audition export now covers pressure ramps, cymbal rolls, fast fret contacts, piano pedal depth and early pad release. Listening room compares an earlier local build where there is a comparable example, a dry control for new CC gestures, or a user-provided short WAV. Stereo folds to mono on demand. Staff review flagged peak memory on long examples. Release the encoded DOM text and decode without an intermediate number array. Chromium, Firefox and WebKit each loaded 82 examples offline at phone width and passed the A/B, reveal, clear, stereo and mono checks. The WAV ZIP passed integrity testing. Listening preference remains not_asserted.
- Staff review confirmed the two MPE zones handle overlapping member and manager pedal edges, including sostenuto on starting the recorder. 393 focused checks, TypeScript and paired 96k-sample comparisons passed. Member-only half-damper depths below 64, CC1 and CC11 do not have independent stored lanes. Use the manager for repeatable continuous values.
- Added Strum chords with a shared accelerating stroke, 1–120 ms total, direction and velocity drop. Kept original releases, Undo and Redo and note identity. Desktop secondary clicks preserve selection. Rejected crossings and key pressure that the stroke would overtake after staff review. A vertical drag on pitched Studio keys sends and records per-key pressure without requiring a zone. Guide and meter cover held fingers. Verified 311 desktop unit checks and four real piano roll checks across Chromium and WebKit. All 99 portable cases passed. A later offset-description assertion ran against stale preview assets and failed on all three engines. Rebuilt web and confirmed all three on reopen.
- Colour now sets the width and position of the initial pick or finger on all five fretted voices. The filter still responds as the string rings. Staff review found an initial MPE event could arrive just after note-on. Defer excitation within that sample, including before a same-sample legato. Pre-bend and immediate hammer/slide checks, all 11 native probes and both 18-model native/WASM plane comparisons passed. Max sample difference 7.451e-8. Diagnostic sweep of 3,150 isolated plucks showed different spectra across the range with fixed playback colour. Subjective realism remains not_asserted.
- Set fixed strengths to Soft 48, Medium 80, Firm 100 and Accent 127 on both editors. Firefox showed a clipped Medium button in landscape. Widened that column and all 81 relevant browser checks passed. Staff review caught two identical drum banks after choosing a strength. Kept both only on the original two-level recording route. All 12 drum-pad, Touch and Accent checks passed.
- Tuned flute air follows pitch and register. Air checks include 44.1, 48 and 96 kHz plus a low-register negative control. A brief modal piano damper contact follows lift and pedal depth. Kept the partial levels on early re-pedalling after a test revealed energy returning. Acoustic kit CC4 damps open hats and closes existing hits at 112, with MPE ownership and scoped reset on seek. Staff review found subnormal samples in 110/160 extreme hat closures. Reproduced the failure in the suite. A quiet envelope floor passed all 160 and the new cases. All 12 native groups, stereo and mono native/WASM comparison and Debug seek, MIDI, stock and instrument-preview cases passed. Rebuilt bank 2b11a957ec391aefd0ecb4f5baeb16fd44519c8dc41291583ee78cef5c7ca67d. 96 listening-room examples passed all three browsers before the floor change. Regenerate from final code before handoff.
- Desktop kit preview has a separate hi-hat pedal. It updates only the active isolated audition clone. The Mac Debug instrument-preview check confirmed sample agreement, no idle activation, track silence and ownership isolation. Staff review and 24 Chromium/WebKit cases passed, including controls at 640 × 480.
- Acoustic kit now exposes all 47 GM notes and both edge hits in five banks. Kept 12 prior Core shortcuts and measures with up to 32 lanes per compiler group. CC4 is editable, captured and exported. Imported drum parts use one kit even if only a later window needs extra sounds. Split hats share a track. Staff review caught stale contacts and cross-channel choke behavior. Added held pointer and keyboard changes during bank selection. All 27 browser tests and 95 focused data checks passed after correcting the invalid MIDI test fixture (40 is a real snare now) and targeting the bank selector separately from its arrow buttons. Automated Android MIDI sender checks passed. No hardware was used.
- Desktop uses the same 49-kit map. The compact preview offers direct bank buttons. Changing groups releases held inputs and keeps already-released cymbal tails after staff review. Both desktop TS checks, 26 browser checks and 8 focused checks passed.
- Staff review of percussion and ambient control ranges identified low-rate clock quantization, a possible fused rounding difference, undamped mute pairs, split-track isolation and pedal data on kits without hats. Corrected these and retained independent channels. The new WASM starts with 75a86ca7. Twelve native tests passed. A 49 × 3 pitch/velocity comparison found no identical or silent kit strikes. Live and offline stereo WASM agreed and the maximum difference vs native was 7.18e-7. A further 2,032 cabasa rate/velocity pairs and 66 choke cases passed. Web arrangement and grouped-hit tests passed. Added CC4, multiple kit pitches and simultaneous pad motion to the paced endurance test. No hardware involved.
- Desktop ambient preview now supports holding notes while sculpting Colour and Motion with a shared two-axis pad. Paired controller delivery is scoped to the current preview. Staff review covered lost pointer capture, stopped previews, coalescing and key release. Native instrument-preview, stock, MPE and MIDI/CLAP runs passed. Sixteen focused unit checks and 28 desktop Chromium/WebKit cases passed. Checked geometry down to 320 × 640 and 640 × 360, including the preset selector and output units. These are preview gestures and leave the track unchanged.
- Web and mobile now record the pad's CC74 and CC1 values per sixteenth, including the starting position carried from Play. Switching surfaces recentres a bent wheel. Stop, position and progress stay above the recorder. Both octaves remain next to the pad in short landscape windows. Staff review uncovered loss at the controller and gesture ceilings. Preserve the completed portion for review, include same-time replacement and check the remaining space before MPE resets. 64 related unit checks and 15 Chromium, Firefox and WebKit motion cases passed with 320, 640, 768 and 1440 pixel widths. Web views are automated. Member-local CC1 remains a monitor-only gesture, so use the manager for retained motion.
- Drum step editor, recording, playback, archive and MIDI share up to eight individually timed strikes in a cell. One Apply, one Undo. Velocity shifts retain accents even when the lead clips at 127. Staff review identified rounding across half ticks, a struck note before an imported excerpt, a late swing collision, gesture/CC121 overflow and an excessive render workload only visible on Stop. Keep a validated prefix with a visible warning and explicit review for a limited take. Pitched repeats in a single grid cell combine and are reported. 127 targeted tests and strict web type checks passed. The wider browser pass reported 298 passes and two skips, including roll edits on phone and tablet viewports.
- Added single-hit comparisons for all five pad banks, paired mutes, grace strokes and pad sweeps. Corrected an initial duplicated tom filename and made creation fail on duplicates. Verified 141 distinct WAV entries and the self-contained listening room offline in Chromium, Firefox and WebKit. Listening observations are diagnostic only.
