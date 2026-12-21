# PR #42 — OpenStudio 0.1.10 release plan

**Decision on 21 December 2026 — hold release.** [PR #42](https://github.com/sdevil7th/OpenStudio/pull/42)
is a draft against develop. The first review covered
[the six commits from e989f7af to e8b243d5](https://github.com/sdevil7th/OpenStudio/compare/e989f7af0371e445be88fe5af112bf433fc7d640...e8b243d52a439d13a9f5e738768d0977a03d9fe8).
There were 1,137 changed files and no submitted reviews or review threads.
The [original Verify run](https://github.com/sdevil7th/OpenStudio/actions/runs/50525461524)
had 24 successes, six failures and two skips across all 32 jobs. The optional
diagnostic Snap was skipped by design. The installed Intel DMG check never
ran because its prerequisite failed. The separate
[FFmpeg Runtime run](https://github.com/sdevil7th/OpenStudio/actions/runs/50525461565)
passed. The branch can merge mechanically. The failures, version mismatch
and unverified user workflows below prevent a release recommendation.

## 1. Establish the candidate and preserve the evidence

Use the [previous app tag v0.1.09](https://github.com/sdevil7th/OpenStudio/releases/tag/v0.1.09)
at ecb2a1f7 as the customer upgrade baseline. Develop already contained
eight additional changed files at e989f7af. Compare endpoint trees for the
customer change list and the PR merge base for review attribution. The
original tag-to-head comparison touched 1,143 files. Reviewing the commit
list alone double-counts work brought back through earlier branch merges.

1. Record source SHA, branch, dependency pins, platform, hardware, build
   configuration, enabled optional components, test fixture hashes and
   job links for each run. Preserve failures, skipped tests and timeouts.
   Retain recordings, model weights, customer projects and full traces privately.
2. Use a fresh checkout for the release tests. Exclude local, uncommitted
   generation experiments. Install locked frontend dependencies, check
   third-party notices and pin the lightweight Python test environment.
3. Correct Verify's 0.1.09 defaults. Prove each platform and manual default
   selects 0.1.10, validates its own notes, and executes the applicable worker,
   Store and package checks. Keep explicit version overrides working. Check
   invalid versions, missing notes, placeholders and inconsistent defaults.
4. Review [candidate notes](releases/0.1.10.md) against the exact diff,
   list limitations and upgrade precautions, and run
   `python tools/validate-release-notes.py --version 0.1.10` before building
   distribution artifacts. Check the companion draft [website PR](https://github.com/sdevil7th/OpenStudioWebsite/pull/38)
   against the same commands and release status. Do not change public feeds.

## 2. Repair the six failed verification jobs

| Original job | Failure to reproduce | Required repair and proof |
| --- | --- | --- |
| [Mac browser](https://github.com/sdevil7th/OpenStudio/actions/runs/50525461524/job/155899992016) | Keyboard-only dubbing at 480 and 800 px never focused Search commands. The NAM failure test also failed. | Use the platform's real shortcut. Prove focus, typing, audition, approval, replacement and Undo without mouse input at both widths. |
| [Windows 4/8](https://github.com/sdevil7th/OpenStudio/actions/runs/50525461524/job/155899992029) and [Ubuntu 2/4](https://github.com/sdevil7th/OpenStudio/actions/runs/50525461524/job/155899992152) | A rejected monitor write during NAM audition lost the warning. | Keep the loaded capture and make the failure visible. Never report live monitoring on rejection. Verify temporary monitoring is restored and history stays clean on stop, switch, use and failure. |
| [Windows 3/8](https://github.com/sdevil7th/OpenStudio/actions/runs/50525461524/job/155899992051) | The trace recorded Chromium’s `ERR_NO_BUFFER_SPACE` fetching `@react-refresh`. The static selector stayed empty. | Disable the Vite refresh client only in automated browser runs. Check module errors, listeners and populated profiles. Exercise all keyboard, mouse and wheel policies on a cold page. Avoid arbitrary sleeps, skipped assertions or global retries. |
| [Intel Mac](https://github.com/sdevil7th/OpenStudio/actions/runs/50525461524/job/155901681587) | System FFmpeg setup failed during a Homebrew link step. | Isolate the encoder dependency from unrelated runner packages. Check the resolved encoder and probe before running actual conversions. Keep Intel and Apple Silicon jobs independent. |
| [Apple Silicon](https://github.com/sdevil7th/OpenStudio/actions/runs/50525461524/job/155901681615) | The callback contract step failed on a durable render queue media snapshot. | Reproduce an encoder reached through a POSIX link. Verify the selected executable is fingerprinted and used on render and resume. Reject changed inputs or encoders, and preserve existing output on failure. Run export and metadata regressions with diagnostics off and on. |

Run focused failures first. Run the complete unit, browser, type and build
matrix after the repair. Keep the original job logs available for comparison.
Check the exact revision on GitHub after pushing. Keep each failed full job open until its replacement passes.

## 3. Protect project data before widening the rollout

**Project tabs and recovery.** Capture a document identity and edit revision
before each asynchronous checkpoint, tab switch, Save As, recovery write,
restore and quit. Revalidate ownership and edits immediately before replacing
state or declaring a document clean. Preserve the original state and report
a recoverable failure when a required FX snapshot fails. Reject two tabs
owning the same canonical path. Test edits during every await, cancellation,
retry, simultaneous opens, file aliases, path collisions, a second attempted
quit and recovery with missing media. Verify Undo, dirty indicators, active
tab, project identity, FX state and on-disk contents after each transition.

**Playback, comping and renders.** Force a source eviction between prime and
publication. Keep the original reader on failure. Recall plus sync must not
double a clip. Exercise different sample rates, offsets and partially missing
sources. Switch playlists after splitting, bouncing and undoing takes. Block
recording during freeze preparation and commit. Simulate a queued job being
interrupted, a read-only or full destination, source changes, existing output,
rate conversion and cancellation. Independently decode successful outputs,
check channel layout, duration and metadata, and reject partial publication.
Check plugin state and realtime block size after offline rendering.

**Recording and MIDI.** Follow the [hands-on checklist](recording-hands-on-checklist.md)
with a disposable copy of a real project. Check automatic, manual and direct
monitoring, arming during playback, empty MIDI, punch, loop passes, Delete
and Undo. Disconnect and reconnect a kit while stopped and recording. Exercise
cymbal choke, sustain, repeated notes, overlapping clips, launching, groove
edits and simultaneous audio inputs. Compare MIDI event times and counts
after recall and export. Document the device, driver, rate and observed
buffer separately. A synthetic test cannot approve a live input route.

## 4. Qualify NAM Rack and realtime behavior

The [four-rack trials](nam-mac-workers-2026-12-19.md) failed at both
16 and 64 samples. Distinct failed blocks were 15 and 39 on the Mac
Audient and 211 and 16 on Linux ALSA. Lost rack calls were 14, 31, 53
and 6 respectively. All completed dry files passed. Linux used RAM after
a separate SSD overflow. The 124 matching Linux offline hashes support
processing parity only.

1. Cover a single recommended lane and live pool resizing. Reserve the
   callback lane, bypass dispatch when no helper may run, retain device
   scheduling through count changes and clear it on stop. Exercise
   zero → automatic, reduced limits, no workgroup, rejection and repeated
   prepare/stop. Verify helper participation, idle shutdown and deadlines.
2. Distinguish a running helper at collection from a late callback after
   collection. Use the two trace frames in the [roadmap](roadmap.md)
   to select timing probes. Correlate wake, claim, DSP start/end, reduction,
   recorder, master and callback completion with system scheduling.
   Compare idle and controlled background load one variable at a time.
3. If the processing path changes, compare rendered PCM and repeat the
   [documented workload](testing.md) for at least 30 measured minutes per
   period. Require correct in-process device readback, four active racks,
   5,406,000 or 1,351,500 calls per rack including warmup, no cancellations,
   quarantine or misses, and four matching 86,496,000-frame dry tracks.
   Count overlapping failures once. Verify restoration and saved settings.
4. Repeat disk pressure separately on Linux and check physical duplex
   input, output, editor load and round-trip latency. Eight frames were
   refused on the earlier hardware. Do not substitute virtual acceptance.
   Keep any unqualified performance claim out of release messaging.
   Listening and tone acceptance require the intended player and chain.

## 5. Test the new user workflows end to end

| Area | Implementation or review task | Acceptance cases and evidence |
| --- | --- | --- |
| Speech & Voices | Keep consent and voice references tied to their owner. Ignore retired requests and preserve the approved take during regeneration. | No model installed, cancelled setup, invalid reference, switched project, late completion, retry, keyboard-only editing, replace, Undo, reload, deletion. Audition short and multilingual material for pronunciation and drift. |
| Linked video and dubbing | Keep source offsets and frame boundaries stable. Preserve linked audio and verify media before relink. Preflight disk needs and clean failed exports. | Picture-only, missing WAV, compatible and incompatible replacements, fractional rates, split/trim, first and last frames, undo, subtitles and multiple languages. Probe streams, timestamps and duration independently. Check visible lip sync on actual hardware. |
| Music, stems and generative audio | Keep model setup opt-in. Check runtime discovery, memory budgets, cancellation, worker cleanup, binary compatibility and recovery after update. | Clean and repaired environments on Windows CUDA, Linux CPU/GPU and Mac. Test no network, insufficient disk or memory, interrupted download, offline reuse, model change and failure during insertion. Verify actual audio length, channels and project recall. Track [issue #41](https://github.com/sdevil7th/OpenStudio/issues/41) separately from policy tests. |
| Interchange and plugins | Validate identities, source ranges, parameter/state preservation and vendor compatibility. | Round-trip AAF and groove files with an independent reader. Open, float, dock, close and reopen representative VST3, CLAP and AU editors while playing. Compare repeated renders, missing plugins and recovery in safe mode. |
| UI and accessibility | Preserve discoverable platform shortcuts, visible focus, pointer capture and detached-window ownership. | Small viewports, display scaling, keyboard-only actions, both shortcut profiles and pointer overrides, main and detached windows, modal dismissal and shutdown. Check packaged WebView2, WebKit and WebKitGTK in addition to browser automation. |

## 6. Installation, upgrade and rollback

Follow the [release checklist](release-smoke-checklist.md) and
[runbook](release-runbook.md). For each supported distribution keep its
package digest, source revision, test host and actual results together.

- **Windows.** Exercise fresh standard-user Windows 10/11 installs, upgrade
  from 0.1.09, repair and uninstall. Verify project associations, settings,
  writable caches, offline WebView2, Support, FFmpeg/FFprobe and source
  companion hashes. Validate Store identity, lean layout, licensing and
  certification separately from the direct installer. Confirm signature
  and timestamp chain for the deliverable.
- **Mac.** Check installed DMGs on Intel and Apple Silicon including the
  oldest supported OS. Validate universal slices, dependencies, microphone
  permissions, first launch, user paths, Gatekeeper and expected signing
  or notarization status. Exercise normal and safe startup plus detached
  windows with the development server absent.
- **Linux.** Test installed AppImage and DEB, runtime search paths, symbols,
  file associations, WebKitGTK, ALSA and PipeWire/JACK. Test the installed
  Snap only if offered. Report skipped distribution paths explicitly.
- **Updater.** Stage an isolated previous-version client with its own
  profile. Test correct upgrade, already-current, offline, wrong platform,
  corrupt download, cancellation and insufficient space. Preserve the old
  install and user projects on failure. Verify immutable payload links,
  version, signatures, notes, hashes, manifest and appcast before switching
  any feeds. Retain a previous installer and a pre-upgrade project backup.
  Do not round-trip new session metadata through an older writer.
- **Decision.** Recheck the tested revision against the proposed merge and
  any later release commit. Resolve new failures and obtain review for the
  affected subsystems. Stop distribution on data loss, startup failure,
  invalid upgrade or missing required qualification. Record any deliberately
  deferred capability, user-visible limitation and supported fallback.
  Tagging, signing, Store submission and publication are separate operations.

## 7. Implementation and evidence ledger

**Review on 21 December.** The following changes and local results belong
to the review of e8b243d5. Use the [PR checks](https://github.com/sdevil7th/OpenStudio/pull/42/checks)
for the result on the latest pushed revision. Recheck the commit SHA on
each artifact before using it to qualify a release.

| Work | Implemented change | Evidence and remaining checks |
| --- | --- | --- |
| Candidate version and release notes | The three OS builds, support, Intel DMG, Snap and manual default select 0.1.10. The validator now binds prose to the exact section heading. | Notes, naming and UI inventory validated. Python tooling ran 419 tests with 59 skips on Mac. Inventory membership alone gives no workflow coverage. Confirm the packaged version and notes at installation. |
| Browser failures | Keep the final NAM monitoring error visible, use the actual Mac keyboard commands for dubbing, and wait for the input policy harness to initialize. | The focused 25 Chromium cases passed. The local Chromium/WebKit run passed 406 cases with 37 skips before the last track and launcher guards. All 4,481 frontend unit tests passed after those guards. Require the final revision in hosted CI. |
| Project safety | Recheck edits and document ownership during save, open, tab changes, queue work and exit. Treat a failed FX capture as a save failure. Mark user-added audio and MIDI tracks, Undo and Redo dirty while preserving temporary timeline insertions. | Eleven original save and tab failures, two track cases and two teardown races reproduced before repair and passed in focused tests. A simulated launcher reset restored the original slots and route under a fresh revision. Check physical file aliases and real third-party FX state on upgrade. |
| Queued renders | Pin the resolved system encoder, check permissions and reject missing rate conversion or retained unavailable master and monitor FX before replacing the active project. | Five additional native checks passed on Apple silicon. Verify system links, bundled tools and interrupted queues separately on each OS. Recreate a job if its build or encoder has changed. |
| Export and metadata | Verify six distinct native fixture pairs, require clean decoder output and compare the requested rate. Decode Unicode Vorbis tags using the pinned JUCE patch. | The earlier render report passed while Debug logged eleven assertions. Five were application text conversions and six were Unicode Vorbis reads. The repeat passed 596 checks with zero assertions, device opens and callbacks. Six independent metadata and audio comparisons passed. The isolated-plugin latency case needs Windows. |
| Worker pool | Preserve device policy across count changes and identify automatic serial fallback when the workgroup reserves the only lane for the callback. | Mac Debug passed all 23 executor checks, the eligibility suite and 50 engine checks. Treat a serial run as unqualified for parallel capacity. The four-rack failures in section 4 remain open. |
| Mac build tools | Use signed, checksum-pinned FFmpeg and FFprobe in runner temporary storage. Keep them separate from application distribution. | Both CPU builds decoded six fixture pairs locally. The Intel tools ran under Rosetta. Require actual hosted Intel and Apple silicon jobs and the installed universal DMG. |

**Resume in this order.** Check every job in the new Verify run, including
dependent installation jobs. Preserve any failing report, reproduce on the
affected target, add a focused regression and rerun the full affected jobs.
Then run the physical sessions in sections 3–5 and the clean-install and
upgrade matrix in section 6. A release decision needs a named disposition
for each failed or untested feature, including the supported monitoring
configuration. The draft website and issue #41 remain separate follow-ups.
The test records for this review use local QA folder `pr42-20261221`.

## 8. Mac permissions and verification follow-up

[Revision 220a88d](https://github.com/sdevil7th/OpenStudio/commit/220a88d2634ed9b23c378054461a30c9a6b55633)
started a [new Verify run](https://github.com/sdevil7th/OpenStudio/actions/runs/50712265168).
Both previously failing Windows browser jobs and Ubuntu 2/4 passed.
[Windows 8/8](https://github.com/sdevil7th/OpenStudio/actions/runs/50712265168/job/156485216681)
then hit a new 100-second timeout on the sixteenth of seventeen NAM stage
transitions. The first fifteen had taken 3.7 to 7.6 seconds each. Keep the
same sequence, focus, visibility and unchanged-rig checks. Bound each
transition at 15 seconds and allow Windows WebKit 180 seconds for the
full sequence. Repeat that job on the next revision. The
[FFmpeg Runtime job](https://github.com/sdevil7th/OpenStudio/actions/runs/50712265138)
passed. These observations belong to that revision. Check the latest head
and every dependent job separately.

**Observed.** In a debugger session the same Mac process received four
removable-volume prompts in six seconds. The privacy log recorded a signing
requirement mismatch. The executable had a linker signature but the enclosing
app failed verification. No microphone prompt appeared in those events.
OpenStudio already coalesces concurrent microphone requests in one process.
Recording, live monitoring and project-folder access still require consent.

**Implemented.** The normal Mac Debug build seals the updater helper and
app after all asset changes and preserves valid signatures on no-op builds.
An explicitly configured development certificate must verify. Default ad hoc
signing is specific to the build. Frontend-only rebuilds refresh stale files
and restore the previous assets if writing the new build identity fails.
The updater's signing-team expression now uses the inline form accepted by
`codesign`. Fifteen tests passed, including strict verification of a disposable
app, changed resources, a failed refresh and retry. No private keys, user
permissions, trust settings or production feeds were modified.

**Release acceptance.** On a separate account open the same app twice,
grant recording once, switch among the interface inputs and record to a
selected project folder on the external disk. Repeat after an update signed
with the same team and identifier. Record the prompting process and resource
category. Exercise refusal, permission revocation, a missing disk, reconnect
and reselect. A refused microphone must leave playback available. An
unavailable project location must preserve the document and report the
problem. Verify a changed signer is rejected by the signed updater before
swapping anything. Keep the existing install available for rollback.
Treat cross-build consent and live microphone prompts as unverified until
these tests pass with an actual persistent signing identity.

**Local follow-up tests.** The second complete Chromium/WebKit run on
220a88d passed 406 tests with 37 skips. The updated tooling ran 434 tests
with 59 skips. A second Debug build preserved the exact executable hash
and passed strict verification. No further prompt was recorded during the
direct offline runs. They did not reproduce the debugger launch conditions.
The synthetic automation suite passed 91 checks. Stock content, FX stage
automation, clean guitar and exact relative pitch requests of +4 and −4
semitones passed their objective gates. No listening approval is implied.

The first NAM run outside the workspace failed four checks because its
example models could not be located from a Mac bundle. The corrected run
found the actual models from the build directory and passed 205 checks.
Eighteen results were diagnostic only and nine were unasserted.
The initial sine-wave probe failed peak and channel checks. The guitar
controls below use the prescribed direct guitar recording instead.

The [next Verify run](https://github.com/sdevil7th/OpenStudio/actions/runs/50714377354)
on b834217 passed [Windows 8/8](https://github.com/sdevil7th/OpenStudio/actions/runs/50714377354/job/156491999783).
The [installer safety](https://github.com/sdevil7th/OpenStudio/actions/runs/50714377349)
and [FFmpeg](https://github.com/sdevil7th/OpenStudio/actions/runs/50714377368)
workflows passed on that revision. The clean local 0.1.10 Release build
contained both x86_64 and arm64 slices. Two preview eviction checks used
implicit capture of structured bindings, a C++20 extension. Use explicit
reference captures for the project's C++17 baseline and repeat the streaming,
render and worker regressions. The Debug repeat passed all 65 streaming
checks, 596 export checks, the six independent decode comparisons and the
worker suites without assertions or audio-device starts in the render test.

Keep the existing Mac bundle identifier during this upgrade. The installer
requires the incoming and installed identifiers to match. The current
`com.yourcompany.OpenStudio` came from JUCE's default. Plan and test
migration of older clients, settings and permission prompts before any
rename. A new identifier by itself cannot preserve existing grants.

## 9. Guitar input and model selection

The offline DI test previously chose the first local model in filesystem
order or the A2 example. Its 1,870 weights matched the seeded values from
the feature example generator. This made the level and channel-correlation
checks depend on the user's library or a synthetic network. The build now
uses NAM Core's standard A1 benchmark for this routing test. A2 stays in
load, processing and swap coverage. Installed copies without the fixture
can still use the first sorted local model. An explicit path always wins,
even when it fails. Record the selected source and model SHA-256 in the
report. No audio processing, thresholds or user preset selection changed.

For each control, run `--nam-rack-di-regression-headless` from outside
the repository using the same 48 kHz FreePats CC0 direct guitar riff,
the restored Bestest clean! preset and a separate output directory.
Check the explicit path, digest, mono input 1 versus input 2, stereo
routing, output activity and full-preset assertions. Compare the generated
files against the earlier explicit controls. Keep user audio and captures
out of the repository.

| Model requested in the Debug repeat | Objective result | Interpretation |
| --- | --- | --- |
| Default A1 benchmark | 17 passed | All 20 WAVs matched the explicit A1 control byte for byte. |
| Explicit A2 example | 15 passed, 2 failed | Peak 0.998451 exceeded 0.99. The difference in wrong-channel correlations was 0.006279 against a minimum of 0.02. No clipped samples were counted. |
| Explicit restored Fender Twin amp with test cabinet | 16 passed, 1 failed | Three of 270 frames exceeded 0.001 RMS. Ten were required. The complete named preset passed its separate checks. Compare input trim, amp, saved IR and final output levels before revisiting this case. |
| Explicit absent file | Rejected as expected | Exit code 2, model load and both mono checks failed. The requested path was retained and the digest was empty. |

The two explicit model repeats also matched their earlier controls across
all 20 WAVs each. Every run had five diagnostic results and one unasserted
listening result. Evidence is local in `pr42-20261221/di-official` and
`pr42-20261221/di-recheck`. Repeat after a model, routing or gain change.
The live four-rack requirement in section 4 remains open.

## 10. Clean build, installer and browser follow-up

The [clean checkout of 1d9e9ea](https://github.com/sdevil7th/OpenStudio/commit/1d9e9eab6cd01a6ba3ce9b4b0a6c81268c445076)
passed 4,481 frontend tests, 406 Chromium and WebKit tests with 37 skips,
and 434 Python cases including 59 skips. The universal Mac Release build
passed startup, 466 runtime safety checks, 595 render checks and all six
independent metadata and audio comparisons. Two extra checks in Debug
exercise development-only updates and a deliberately stalled MIDI preview.
The isolated-plugin latency check still requires Windows. The A1 guitar
control passed 17 objective checks in each slice. Under Rosetta, 18 of 20
WAVs differed from native arm64. Decoded rates and dimensions matched,
with maximum absolute sample difference below 0.000175. Treat this
comparison as diagnostic only. It does not measure Intel hardware timing.

**External installation.** The updater passed 31 local checks. The helper
rejected a directory on a removable volume whose root permitted group
writes. All 27 helper checks passed on a private APFS image stored on the
same device. Preserve this rejection and manual DMG installation for
locations with an untrusted ancestor. Test user-owned destinations and
volume access separately. An external-drive grant does not change the
installer's ownership and write-access requirements.

**Browser setup.** The [hosted Mac run on b834217](https://github.com/sdevil7th/OpenStudio/actions/runs/50714377354/job/156491999817)
reported a garbage-collected promise in the common AI setup before the
Flash automatic-start case. All 631 requests in the trace succeeded.
The test now uses a document module and waits for its exports before
setting up each scenario. Keep page isolation, disabled auto-start under
the original conditions, cancellation, source offsets, Undo and the
existing assertions. Include this suite in the browser type check.
A separate forced-collection probe passed 12 times under each method and
did not reproduce the hosted fault. Recheck the complete hosted suite
without retries or time extensions before closing the issue.
