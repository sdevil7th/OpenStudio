# Portable editor follow-up · 0b68105

Unpublished working tree on codex/web-mobile-platform. Evidence lives on the external SSD at `Developer/Builds/OpenStudio/platform-qa/portable-0b68105`. Local synthetic fixtures only. No device, commercial plug-in, account or model qualification in this pass.

## P3d

- #47 supports a single undoable send mute, unmute or base level adjustment on selected tracks. The phase, envelope and routing stay intact.
- #51 adds opt-in live rack preset comparison. The original dry track anchors the comparison and the new rendered wet signal starts at the corresponding sample-time position. Presets using external amp/cab files still require explicit loading.
- #53 invalidates vocal monitoring eligibility on hiding the app or changing device. #54 supports typed cents and relative changes across a phrase.
- #79 reads duration, channel and rate from the canonical WAV export header and rejects invalid lengths without decoding an entire recording.
- Web TypeScript, 6 unit checks and 54 browser checks passed (`tsc-3d`, `unit-3d`, `e2e-3d`). Staff accepted. Follow-up added the existing send percentage and an early return for already-ended dry playback. Sustained hardware and subjective pitch or preset listening quality are not asserted.

## P3e

- #31/32 inspect pressures, pitch bend, program and reserved control messages without writing the mix. Absolute controls show pickup direction. #34 supports disjoint upper and lower MPE zones on a single output. #36 adds an optional 12-piece drum kit with separate articulation and trigger controls while retaining the 8-piece default and preserving sound on expansion.
- `tsc-3e-mid` initially caught a lower/upper assignment inference error in a new test. Explicit assignment typing fixed it. Type checking and 244 unit checks passed (`unit-3e-mid`). 62 browser cases passed and one skipped (`e2e-3e-mid`). MIDI hardware was simulated.

- #38 adds a playable 12-key sampled octave. Hold up to four independent touches or use A W S E D F T G Y H U J. The selected note centers the octave, and the chosen velocity resolves existing layers. Each mapped pad is buffered once at source rate, with a 48-second total. The preview honors tuning and loop markers. Release all, focus loss, route interruption, hiding the page and closing the dialog release playback. This is live audition, with no claim of recorded performances or physical MIDI sampling.
- #39 expands next, previous and repeat follow actions into a visible sequence. Empty scenes are skipped. Reorder steps and rests before inserting as one edit. The existing 16-step limit remains.
- #56 reuses each completed timing window in the sustained NAM calculation. No change in the failure thresholds or number of blocks. Checked the NAM history and run index before the change. New live NAM timing, heat and audio quality remain unmeasured. #57 adds proposed exact-name matches for empty tracks in the desktop transfer sheet. Duplicate, ambiguous, busy, incompatible and warned targets stay manual. Backups and explicit routes are protected. Installed plug-in state is still opaque and controlled by desktop. #59 adds deterministic hard-release coverage for simultaneous lower and upper zones on one MIDI output, alongside existing four-port offset checks. Real interface timing and unplug handling still need hardware.
- Staff reviewed the changes. The 48-second allocation guard now runs before decoding, and sharp keys use the Unicode pitch names already shown in Studio. `unit-3e-follow` passed 23 checks. `e2e-3e-follow` had 37 passes, one WebKit microphone skip and four failures. A hidden duplicate dialog title conflicted with the existing selector. A rack assertion also ran before the browser audio clock advanced. Renamed the title and now wait for the audio clock before comparing offsets. The first rerun attempted to use port 4298 before the prior process exited and stopped without running. All six corrected cases then passed in `e2e-3e-rerun`.

## P4

- #60/61 add **Check model file only** to BS-RoFormer and both DeFormer sizes. User authorization is required. The existing worker verifies sequential bounded pages against the pinned digests with a cancellation path and watchdog. Verification receives no project audio and never replaces the checks at separation. Selecting another file clears verification. Unknown failures on this path no longer mention inference hardware. A synthetic invalid first page was rejected by the real worker. No inference or model-quality claim.
- #65 adds a visible random seed and reset to desktop music requests. #73 offers script language selection for a linked voice or translation source, and restores the actual cue after reopening a request even if multiple cues overlap. This remains the encrypted desktop job workflow.
- #76 shows the media element's dropped and total frame counters on enlarged reference video when available. It does not measure display-to-audio latency.
- #77 adds optional alternate takes to an approved dialogue project. Each take must still match its reviewed source and position. Consent and provenance reset when the export set changes. The default remains approved recordings only. Each WAV is limited to the overlapping cue window and retains lead-in silence. The muted safety track only contains the selected approvals. The desktop document keeps alternatives for review. The 64 MiB and 512-recording limits apply to the whole set.
- `unit-4-pre` passed 22 checks. `e2e-4-verify` passed seven checks and skipped two Chromium-only synthetic worker cases outside Chromium. `unit-4-full` passed 86 checks. `e2e-4-full` passed 39 checks. File chooser and request tests used synthetic data. Real provider accounts, vendor models and device playback are outside this evidence.

## Final focused regression

`tsc-freeze` and `unit-freeze` passed, with 340 checks in 56 test files. `e2e-4-matrix` passed 15 of 15 in Chromium, Firefox and WebKit, including retained alternate consent, overlapping-language cue recovery, invalid model rejection, four-voice keyboard controls with sharp labels and rack clock continuity. The keyboard browser case plays two voices and releases them independently. Larger timing and integration suites remain separate. Counts across steps overlap.

Next qualification requires actual MIDI receivers and controllers, headphone/low-latency devices, a trusted installed desktop plug-in set, supported local checkpoints and user audition. This pass makes no public release or billing changes.

Staff review accepted all three checkpoints including rechecks of #38, #60/61 and #73. Port 4298 had no listening process after the final checks.

## #36 expanded performance pads

A second staff inspection found that the expanded kit's independent controls and twelve lanes still shared the original eight-pad performance surface. The new pad bank follows the selected kit in the editor, draft versus previous audition, and both soft and accented MIDI take surfaces. Default kits retain eight buttons and 1–8. Opt-in kits add Stick, Pedal, High tom and Bell on 9, 0, minus and equals. Performance pads follow canonical notes. External MIDI devices still use their configured triggers.

The isolated `e2e-36` run passed ten cases. Two pre-existing Chromium-only multi-touch cases skipped on other engines. The new 320-pixel case passed on Chromium, Firefox and WebKit, checking original versus draft counts, four keyboard entries at consecutive steps, touch area, horizontal extent and recorded velocities. Physical multi-touch across all devices and real controller timing remain unqualified. The only new browser fixture is in `frontend/web/e2e/performance.spec.ts`.

Staff re-review accepted the expanded performance implementation. `tsc-36` passed. All 181 instrument checks passed in 24 files (`unit-36`).
