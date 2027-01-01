# Follow-up on 39 partial workflows

29 December 2026 · Private development after `678350c7`. [Latest verified packages](#latest-integrated-checkpoint) · [Checklist](editor-delivery.md) · [Acceptance and remaining gaps](parity-99.md) · [Work log](work-log.md).

No physical phone, real microphone, live account, public deployment or paid relay was used. Test runs and local fixtures are under `platform-qa/parity-678350c7` on the external SSD. Prior live results apply only to the [earlier builds](verification-0e3ab7f.md).

## 1 · 84. Cloud storage

A losing desktop writer could stay stuck after a user chose the other version on a phone. Both new fixtures failed on the old helper. A [reviewed checkout](phone-desktop-sync.md) now follows the authenticated resolution graph for that specific action. A check can download a separate copy. Automatic startup cannot open that losing branch. User consent binds the local save and selected head. A second provider inventory guards desktop reservations against a newer edit. Deferred Drive cleanup has a manual retry after verified delivery with no new render. Staff review also caught stale clock, account and Trash permission cases.

- 54 helper tests passed, including independent saves from a shared base on both simulated providers, an edit after resolution and an edit between inventory calls. The first cleanup retry fixture tried after another save had already queued and correctly refused. Retesting on the intended idle project passed, including clock rollback.
- 192 portable sync tests and 18 desktop browser checks passed. The latter used Chromium and WebKit with a simulated native bridge. No test grants live permissions. Device sign-out, a real week, live simultaneous writer isolation and eventual cloud listing behavior remain unqualified. Duplicate provider objects must continue to fail closed.

## 2 · Recording, routing and recovery

- **01, 02, 06, 13.** Android Quick and its optional background take retain their own WAV receipts. Newly started Studio foreground takes save the ordered input assignment once and advance two counters in the same transaction as each block. Publication checks project ownership, the journal, block keys and exact lengths for every input. The second restart rejects changed pin assignments. Legacy recordings have no independent assignment receipt. Equal-length sample replacement under an identical key is outside this check. The browser still cannot promise background capture.
- **03, 04, 05.** The host remembers the input as it was granted. A changed track, channel layout or measured timing invalidates the monitored or calibrated route. The editor keeps committed blocks and requires rechecking the route.
- 17 journal and 35 route unit checks passed. In `recording-final-qa`, 142 cases passed and 68 were skipped by the browser fixtures. These are synthetic tests with no physical microphone. Real loopback, headphones, interface loss and service interruptions remain open.

## 3a · 14 and 27. Arrangement and keyboard

Track manager stores up to four levels of visual folders separately from bus destinations. Choosing a parent preserves nested folders. Rows can be reordered using the grip or keyboard. Compact layered tracks still have accessible clip targets. A second pointer cancels a drag. The active key assignment stays reachable while filtering shortcuts. The editable project and portable arrangement tests cover the optional layout. Older builds can reject projects using newer fields. Use the same build on every editing device.

Staff caught the parent path and pointer cancellation issues. The focused unit pass covered 63 cases. The first combined browser pass covered 96 cases across Chromium, WebKit and Firefox including project switching, track order, keyboard profiles, layers, track manager and workspace integrity. Assistive technology, hardware keyboards and native folder equivalence remain open.

## 3a · 28. Local project histories

The portable switcher keeps independent recent Undo and Redo entries for up to four inactive songs. Histories are scoped to the exact inactive slot and document. Each slot is limited to 512k UTF-16 units. Commands are rebuilt against the reloaded sources. No original audio buffers, prior host calls or backup grants belong to an inactive history. Source changes interrupt the chain. Closing or reloading drops it. The switch to a new local project remains immediately undoable. An existing song without eligible history resumes empty.

Staff caught a cross-song Undo fallback and a closure lifetime issue. The second pass of 90 browser checks included 320 px switching, independent Undo and Redo, audio replacement, reload, keyboard, folder, layer and track-share cases. Independent linked editing windows and iPad split view remain open.

## 3c · 19 and 21. Range recall and source anchors

Save In and Out as a named region and recall them without arming a loop or punch. Reprinting a trimmed rack now carries the full warp map against the original audio if the print cuts either boundary. Missing originals fail validation. Staff reviewed both changes. The focused checks covered 45 cases. The combined range, warp, sidechain, MIDI access, learn and sharing run passed 117 browser cases with three skips across the three engines. The run preceded follow-up checks on isolated sidechain export. Audio quality remains not_asserted.

## 3d · 47. Live sidechain routing

Select a key in Sidechain ducking. The detector follows the dry clip sum including clip envelopes and excludes muted clips. Track mute and fader do not silence the detector. Attenuation feeds the target and its sends. The follower resets on seeks and jumps, so a render beginning mid-phrase can differ during the initial attack or release from a crop of the full mix. Printed volume points remain a separate option. The protected desktop reference cannot be ducked.

The first 33 deterministic checks covered live, resident and streamed paths, layers, sends and archive recovery. Staff caught isolated sharing, Balance eligibility, mix review invalidation and hidden controls. All were corrected and re-reviewed. The expanded 57 checks include a real WAV readback with both channels attenuated, no extra key audio, and the target duration intact. The 320 px browser scenario covers reload and removal. Subjective sound is not_asserted. Arbitrary input pins and plug-in detector maps remain open.

## 3d · 53 and 79. Monitor alignment and exports

A dry monitor bypass and wet processing retain the same 768-frame delay when shared. The printed preview flushes the tail and crops the initial latency. Timing checks are pass for the synthetic reference only. Microphone and headphone round trips, live performance and user listening are not_asserted. AAC framing and AVC configuration are checked before muxing. Unsupported 960-sample and ADTS frames fail before sharing. The checks exclude unsupported encoder profiles and oversize configuration payloads. Staff reviewed both paths. The focused sets passed 19 monitor and 22 media cases. The following shared run of rack, pads, MPE, ducking and track sharing passed 68 cases with one skip.

## 3d · 51. Linked rack settings

Capture two endpoint settings and move their changed controls together at device precision. Changing the insert layout, device modes, bypass, parallel endpoints or NAM file prevents interpolation. Manual changes detach the slider. Slider moves invalidate prior previews without starting render jobs. Render and Apply use the existing undoable print. Save endpoints as ordinary presets to use them later. No stored macro assignment or background automation.

Staff reviewed the state and interpolation. Eight focused checks passed. The first 320 px browser attempt used a desktop shortcut. A later run reloaded before Redo completed. The test uses More edits and waits for the history to settle. A saved-amp mismatch also needed its specific error back. All 57 rack and monitoring browser checks passed on the follow-up run.

## 3e · 31, 34 and 59. MIDI ownership and expression

Port ownership follows the current input and output objects, including same-ID replacement. Late completions cannot reclaim retired ports. Overlapping unisons get separate layers with independent expression. Manager sustain is applied before allocating layers. A collision beyond 15 layers is reported. The MPE import, arrange, MIDI export and reimport checks use declared zones and synthetic messages.

Staff found the overlap between a key release and pedal release. The new regression and other focused suites passed 43 MIDI cases plus 25 port cases with a five-case recheck. The three-engine run passed 143 cases with four skips across hardware simulations, MIDI Learn, MPE, pads, range, warp and sidechain tests. This evidence does not measure external clock drift or receiver behavior.

## 3e · 38 and 39. Sample repair and live scene insertion

Relink a shared sample from one pad. Review affected sounds and loop boundaries before a single undoable replacement. Invalid transposition lengths can still exceed the playback limit. Stop and insert commits only launched bars including the current bar. Pending follows stay out of the arrangement. The capture is limited to 16 bars.

Staff reviewed both changes. The 14 sample and 18 scene checks and integrated three-engine pads run include relink, cancellation, placement, Undo and reopen. The local acceptance rows for 21, 38 and 39 now cover editable pitch and duration, mapped sample playback and repair, and pad performance insertion. These do not establish editable native transfer, a general-purpose session launcher, hardware timing or sound quality.

## 3e · 56 and 57. Guitar monitoring and desktop templates

Selecting a stored capture in Input monitoring now checks its fingerprint, cabinet timing, eligibility and headphone consent. Route loss retires pending loads. A focused storage check passed. Staff reviewed the explicit mismatch response after the first browser failure. The combined rack and monitor run passed 57 cases. No new weights were used. Physical monitoring is not_asserted.

A mapped return keeps silent source clips muted, including a disconnected route without an audible send. There is also an option to start every mapped clip muted. Template routes and settings stay unchanged. Solo audition, automation and plug-in output do not transfer as static routing settings. Staff reviewed both the portable transfer and native receiver code. Ten focused checks passed. An initial test queried a collapsed mute control. Opening the strip on a compact screen corrected the test. The final 66 tests passed across template, backup, sample, live follow, pitch, speech jobs and sharing.

## 4 · 60 and 61. Compare separated audio

A shared playback clock and one attenuation setting let the listener change between the input excerpt and the checked parts without restarting. Comparison spans up to eight seconds, reads one part at a time, and stops when selection or route changes. A locked source cannot be split or muted. Keeping it intact still permits separate tracks. Staff reviewed source retention and preview ownership.

The 15 focused tests passed. The three-engine run across stem windows, local and on-device fixtures, text, cues and picture passed 70 cases with two skips. A synthetic response exercises the paired path. This does not qualify real BS-RoFormer or DeFormer inference time, device memory, licensing for distribution, or stem quality.

## 4 · 65, 73, 76 and 77. Render jobs and picture

The instrumental request can target an edit selection, punch or loop without changing project tempo. Whole BPM and 10–60 second job limits are explicit. Insertion uses returned duration. A single-frame discrepancy now displays as frames. The path uses the existing optional desktop helper. No real generation or paid job ran.

Linked script requests compare speaker and language as well as text and boundaries. Recreate older named-cue requests lacking this evidence. A reviewed translation adds its own line. Picture trim stays private to this device. Replacing audio-only media cannot take down a working picture. For two overlapping named speakers, assign stereo channels to produce muted alternatives with a single Undo. No approval transfers. Staff flagged post-verification ownership, positive video dimensions and high-peak preview handling. All three protections are in place.

The initial build caught a case-only file naming collision. A job test first looked for an unavailable tempo caption and later reloaded before the Redo was visible. With the editable BPM value and settled-history assertions the integrated three-engine pass reached 76 passed and two skips. This included stem source protection. Focused suites passed 25 speech/picture and 11 placement/job cases, with some shared tests.

## 5 · 85, 86, 90, 91 and 92. Private actors and peers

Private bands, explicit peer exchange and private moderation meet the local criteria. The restricted host ran from temporary SQLite files on loopback. Chromium, WebKit and Firefox each exercised fresh invitation, roster updates, removal, refused stale edits, account recovery, independent appeals, erasure and unpublishing after migration. Two restarts and a second host were included. A separate peer run completed all nine engine pairs with synthetic editable data, rejection, interrupted transfer, retry and review. No relay, public endpoint, live account or phone took part.

Searching by @handle resolves a single account even when display names collide. Private comment drafts are isolated per owner and link for the current results. A retry keeps its ID. Leaving those results retires the draft. The 38 service tests and the 81 collaboration and creator browser cases passed on the first integrated build. Two unrelated BPM test lookups needed correction. A later concurrent rerun hit the shorter Firefox timeout on the version history page. Retain that result alongside the isolated rerun. Staff reviewed the code and local scope. Pending gates include independent physical peers, production connectivity, authenticating unverified artist names, and broader inbox behavior.

## 5 · 88 and 94. Local release identity

The new revision comparison sorts object properties while preserving array order. Editable and standard ZIP checks include retained audio offsets and labeled cues. A v1 reference can be upgraded after a verified exact match. A legacy stamp that no longer matches after restore needs explicit relinking. Matching checks metadata and source references only. It does not compare audio samples.

My links offers an explicit local comparison on the owner's visible releases. The result expires with the active account, feed or project. It never posts the reference or reveals a private version name. Twenty focused checks passed. The normal-timeout rerun including the new upgrade, cancel, reload, stale owner and local disclosure checks passed all 87 cases across the three engines. Staff reviewed the implementation. Public listings and listener tracking remain outside the private pilot.

## Follow-up · 84 and media verification

A phone save can arrive while the desktop verifies a local checkout. Ordinary adoption now repeats the provider inventory after media checks and then verifies the local files again before switching. The targeted three regression cases failed before the correction. All 57 cloud-helper tests passed afterward and the TypeScript helper built. Staff reviewed both providers. This closes changes visible by the last inventory. A newer remote save after that point still requires a subsequent sync. No new live credentials or charges were involved.

## Follow-up · 19, 38, 60, 61 and 77. Shared sources

Direct edits, multi-clip operations, healing, transient splitting and selection-based stem insertion now protect audio assigned to pads and approved or alternate dialogue takes. Reassign the pad or clear the cue reference before cutting the source. Splitting a selection for stem mute is unavailable while it would change a pinned source. Keeping the original allows insertion.

Staff reviewed this shared rule. The expanded focused tests passed 70 cases. One prior dialogue test expected the destructive split and therefore failed in all three browsers. The replacement first checks the refusal, moves the whole clip to verify the stale approval warning, undoes the move, then explicitly clears approval before splitting. All six focused browser checks passed.

## 5 · 92, 95 and 96. Concurrent replies and showcase consent

Two independent profiles submitted replies on the replacement host. Marking the visible batch as read left a later reply unread. Erasure removed that author's replies. A mandatory fresh artist action now covers submission and withdrawal. Replacing or deleting the entry, a new session, a block, expiry or host migration retires older actions. Curator receipts rotate on migration. Current hosts and clients must be used together. See the [upgrade procedure](../../services/community/README.md#move-a-private-room-to-a-second-local-host).

Staff flagged older hosts and delayed resubmission after deletion. Both paths were corrected. The 40 service tests, all three handoff browser runs and the 98-pass browser rerun with one skip covered stale writes, UI expiry, old service handling and assigned media safety. Local status covers activity and a restricted, curated showcase. There is no public directory, direct messaging, paid promotion, verification badge or external licensing catalog. Workflow 96 stays partial against the broader external-listings requirement.

## 5 · 91. Distinguish imported releases

When artist names collide, a release can be included or excluded from Following independently, hidden on its own, and restored in Safety. Existing reports and name-wide blocks still apply. The link distinguishes identical artist and title pairs, including for assistive technology. Local choices stay out of shared kits and prevent feedback for hidden items. A name in a kit is not proof of identity.

Staff requested the duplicate-title labels. The 26 focused checks and the three-engine browser cases passed. One earlier parallel run saw Artist tools unavailable in Firefox during a bundle rebuild. The private listening case passed again on the final stable bundle. The local discovery baseline covers tags, unambiguous room handles and link-specific library choices. There is no external identity verification or cross-service search.

## Follow-up · 01, 02, 03 and 06. Damaged journals and input lifetime

A present but empty key blocks scheduled sync. Studio can set aside strictly comparable metadata only when the journal has zero blocks. It preserves the damaged records under a separate local key and checks the same revision, project, records and zero block count atomically. Unsupported or changing metadata stays protected. On cancellation the owner closes the original granted track even if it was detached before a lease was established. No native Quick recorder code was changed.

Staff caught an unusable recovery action for unsupported records. The 23 journal checks and 43 grant checks passed. A full run initially exposed eleven failures in the scheduled sync fixture, which lacked key-presence and keyed read support. Three added tests verify that even present undefined records block scheduled transfers. All 35 continuity checks passed.

## Earlier integrated checks at `ee0873ab`

- Desktop TypeScript, cloud-helper build and desktop frontend bundle passed. All 4,565 desktop frontend tests passed. The frontend build reported chunk-size and source map warnings. The native C++ application was not rebuilt. The primary desktop checkout remained independent.
- The stable web bundle passed type and notice checks. All 1,357 portable tests in 206 files passed. The last joint run across three browser engines had 256 passes, 73 skips and one failure out of 330. Counts from earlier targeted runs overlap.
- The Firefox NAM worker timed out during its initial gate under concurrent tests. An isolated repeat on the same build passed in 49.4 seconds. See `editor-final` and `nam-alone` on the external SSD. This control changes competing workload only. A failure under load remains recorded. A future test should measure admission and playback on an actual target device. No DSP thresholds were loosened.
- **pass** covers the deterministic checks described above. **fail** includes the parallel Firefox timeout. Timing probes are **diagnostic_only**. Subjective audio, vendor plug-in round trips on physical devices, physical background operation and new live-provider or long-duration reliability are **not_asserted**.

## Earlier private artifacts and comparison scope

App code `ee0873ab` and the separate website preview notes in `docs/studio-preview.md` at `74dc6718` remain on `codex/web-mobile-platform`. The historical desktop source comparison uses `bb76fd1`. The active desktop checkout at `0963568e` has identical `Source` and `frontend/src` trees to that comparison. Its launcher, QA scripts, tests and release notes have separate changes. No merge or changes to that checkout were made. All four website entry checks passed.

The verified the external SSD local folder is `Developer/Builds/OpenStudio/platform-qa/parity-678350c7`. It contains private development artifacts only.

| Artifact | SHA-256 | Verification |
|---|---|---|
| `OpenStudio-ee0873ab-debug.apk` | `2decb95ed28705520357841009d515d674a5def2bc491d96cc3e69752ec20262` | Offline Debug assembly, lint, instrumentation source compilation, signature, alignment, permissions, four ABIs, 55 bundled editor files and licenses |
| `OpenStudio-ee0873ab-web.zip` | `944056c1721a42a3fc943a7b5f469d1f9dc315e6fef688f21fa4a96cab7f0a67` | All 57 entries match the web build byte for byte, including the service worker. The two final build inventories have the same 48 generated asset paths. |

No phone access, installation, publishing, paid infrastructure, network account trial or physical listening check was performed. Local browser service tests used temporary private roles and synthetic inputs. The activity, discovery and curation checks concern private rooms and local kits. No public artist service is enabled.

## What is still open

The [acceptance table](parity-99.md) contains updated exit criteria for all 39 reviewed rows. Nine now have local baselines, numbered 21, 38, 39, 85, 86, 90, 91, 92 and 95. The other 30 remain partial. The priorities below include software gaps as well as independent qualification.

| Order | IDs | Next evidence or implementation |
|---|---|---|
| 1 | 84 | Seven elapsed days on the intended accounts, two physical clients, recovery and revocation. |
| 2 | 01–06, 13 | Route changes, input ordering, loopback, actual lock, interruption and recovery on supported platforms. |
| 3a, 3c | 14, 27, 28, 19 | Folder behavior, input profiles, linked windows, cross-track ripple and assistive technology. |
| 3d | 47, 51, 53, 79 | Hardware ports, plug-in key paths, arbitrary rack mappings, tuning latency and encoder interoperability. |
| 3e | 31, 34, 56, 57, 59 | Real MIDI endpoints, timing and articulations, sustained NAM load and native plug-in round trips. |
| 4 | 60, 61, 65, 73, 76, 77 | Approved local model execution, real installed voices and translations, long-picture drift and native dialogue interchange. |
| 5 | 88, 94, 96 | Independent restore and relinking, public listing scope, tracking permission and external opportunities. Public launch and tracking remain off. |

## Additional staff review · 47

The detector can high-pass its stereo key at 20–500 Hz. The same coefficients, independent channel histories and pre-fader clip sum feed live ducking, print analysis and a three-second attenuated preview. Analysis still uses 20 ms energy windows to write fixed points. The live follower uses continuous smoothing. They do not promise identical envelopes.

Staff requested cancellation under an overlaid sheet and rejection of previews reduced to silence by the edge fades. Both guards are in place. Nine synthetic unit cases passed, including streamed, archived and live output comparisons, high-pass rejection, opposing channels, summed peaks and existing automation. An initial WebKit test relied on a statechange notification that did not arrive. Polling the actual context state verified closure. The rerun passed all nine browser cases on Chromium, Firefox and WebKit, including a withheld worker response. This did not test physical output or listening quality.

## Additional staff review · 51

Named macro pairs store only the controls and required asset identities in this browser profile. The library is limited to 32 entries and 131,072 serialized characters. Explicit recall at A checks the graph and file identities before replacing a draft. Applying a rendered result is an ordinary undoable project edit. The library itself is independent of Undo, archives and cloud accounts.

Staff reviewed name validation, malformed storage, concurrent edits, file mismatch and phone layout. Forty focused unit and all 30 rack browser cases passed, including the 320 px workflow. Arbitrary plug-in mappings and deeper parallel graphs remain open.

## Additional staff review · 19

Clip ripple stays active within the current workspace. A change of project resets it to Off. The review lists what will move and how far, and identifies any timeline data or automation that stays put. Delete and cut merge overlapping intervals. A cut publishes the clipboard only after saving. The planner preserves empty channels and rejects changed overlaps, locked or pinned material, misaligned takes and unsafe group changes. Cross-track moves require switching ripple off.

Staff requested better narrow-screen access. The 57 focused unit cases and six movement and confirmation cases passed. The first fine-pointer width sweep passed, but a coarse-pointer Android fixture with the extra Quick recorder control reproduced clipped zoom buttons in all three engines at 768 px. Moving the inactive shortcut to wide screens alone left 12 px outside the viewport. A shorter Grid label and adjusted spacing resolved this fixture. The six final geometry cases check five tablet and desktop widths, both ripple states and both pointer types. They verify center hit targets and the 44 px touch minimum. The fixture uses a simulated Android origin served entirely from the local build.

## Additional staff review · 47 preview retirement

Broader browser coverage exposed an intermittent WebKit failure after the initial nine cases passed. In the 168-case run, 164 passed, three were skipped and WebKit still reported a running audio context after closing the panel. A diagnostic with a silent, scheduled source showed the same context acknowledging closure and subsequently returning to running. The short suspend experiment also hit an earlier setup timeout while the import tempo prompt was settling. The workflow now resolves that prompt before opening the panel.

The owner disconnects and stops the source synchronously. A running, visible key preview then requests suspension before closing. This cleanup waits at most 150 ms for suspension in the background. The UI never waits. Missing or rejected suspension, exceptions and a late response cannot retire a newer owner. Staff approved the change. Seventeen focused unit cases and eight repeated WebKit cases passed. The UI test uses a muted synthetic buffer and checks source disconnection, the same context's close resolution and state, plus cancellation of a held worker request when another sheet opens.

## Latest integrated checkpoint

Private editor `58c668ba` and website notes `0200e911` supersede the earlier packages above. Staff reviewed all three additional workflows, including responsive layout, source cleanup, bounds and recovery. These follow-ups extend the existing partial rows. The remaining-work table still applies.

- All 1,376 portable unit tests in 207 files passed. TypeScript and notices passed. The bundle retained a chunk-size warning. No desktop frontend code changed after its 4,565-test pass. Native desktop C++ compilation and device testing remain outside this result.
- `extra-integration` ran 204 cases across Chromium, WebKit and Firefox. 201 passed and none failed. Three were skipped. This WebKit runner lacks the simulated recording input, and two engines skip a Chromium-only synthetic touch painting case. This targeted suite excludes the previous Firefox NAM stress case. Its failure under concurrent load remains open.
- Four site entry tests passed. The website entry stays closed. No phone, personal accounts, real recordings, paid resources or public deployment were used.
- The latest Android offline Debug assembly, lint and instrumentation source compilation passed. The private APK passed signature, alignment, package, permissions, four ABIs, editor asset and license checks. No instrumentation was run on a device.
- The 57 web archive entries matched the output before and after the Android build. All 55 shared files matched the APK byte for byte. Only the web package includes `_headers` and `sw.js`.

| Local file in `Developer/Builds/OpenStudio/platform-qa/parity-678350c7` | SHA-256 |
|---|---|
| `OpenStudio-58c668ba-debug.apk` | `7cb015061a5f85013599259a5a5faef8e09bc5f532176cb7a6e0d435fb50c8bd` |
| `OpenStudio-58c668ba-web.zip` | `d49bfdb96d79935b67a0f3d17d751f2c7aba784dba0a3741a76dde0219029fe0` |
