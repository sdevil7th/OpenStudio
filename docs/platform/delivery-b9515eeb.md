# Development and field acceptance from b9515eeb

The old Partial status mixed missing implementation, incomplete validation and features that the private pilot excludes. The [live checklist](editor-delivery.md) and [acceptance register](parity-99.md) now distinguish these. Testing means the scoped software path is present with no known outstanding code change. A device, account or listening test may still reveal defects. Local means only the named baseline has passed. Neither implies full desktop equivalence.

## Current result on 30 December 2026

Private code revision `2b0bd123`. The first audit found 18 development cases and three that appeared to need testing only. Staff review found an expired-link race shared by 94 and 96. That brought the total to **20 with development work and one with testing only**. The latter was **31, hardware MIDI**. The installed helper check reopened storage and the map and dialogue checks reopened interchange work. All three corrections are included below.

For these 21 private workflows there are now **zero known implementation blockers and 21 field checks**. We have kept every box unchecked. The 67 Local rows in the wider register refer to tested subsets. Five desktop workflows and six deferrals are separate. The [longer desktop comparison](desktop-parity-plan.md) remains relevant for extensions beyond those subsets.

| Order | IDs | What changed or was already available | What still determines acceptance |
|---|---|---|---|
| 1 | 84 | Storage pauses, cleanup, recovery and installed helper protocol | Seven actual days on private Drive and Hugging Face, phone and Mac restart, divergence, recovery and sharing the same stereo reference. No live access this pass. |
| 2 | 02–05 | Multi-input layers, permissions, route loss and calibration reset | An interface with several inputs, headphones, a wired loopback, plug removal and permission changes |
| 3a | 27 | Assistive fader input, focus, cancel and Undo | TalkBack, VoiceOver and hardware keyboards on the supported devices |
| 3d | 53, 79 | Tuning preset review and encoder availability, portable audio handoff | Actual latency, listening, device file choosers, hardware encoders and compatible players |
| 3e | 31, 34, 56, 57, 59 | Existing port recovery, expression, maps, original files, amp metering, plug-in transfer and timecode locate | Multiple ports, sustain, reconnection, instrument and amp loads, vendor presets and external transports |
| 4 | 60, 61, 65, 73, 76, 77 | Local separation recovery, desktop jobs, linked picture edits and dialogue returns | Long model runs, licensed ACE-Step generation, voice and language review, full-length picture timing and an actual spoken take |
| 5 | 94, 96 | Expiry in the private dashboard and showcase | Independent owner and moderator sessions, permission changes, privacy review and device file pickers |

### What the private scope leaves out

- Storage returns the verified stereo mix and supported edits. It cannot recreate every desktop plug-in on a phone. Hugging Face recovery follows the existing append-only history policy. A provider wait can delay maintenance.
- A timecode locate sets a position once. It does not follow a moving deck. Articulation triggers are for explicit MIDI file export. The original-file locker is local. Unsupported events are preserved in that source, separate from edited MIDI.
- The Mac Debug inbox needs an installed engine. It handles instrumental music requests through the paired local path. Device-native generation, lyric conditioning and arbitrary desktop options remain outside this implementation. Real ACE-Step generation was not exercised. The transport fixture used a stand-in engine.
- Linked video remains on its device. The picture handoff carries timing and a mix. The dialogue return reads selected audio from the original export and a matching edited document. New recordings require separate import. Manual word drafts remain local for approved English, Spanish or German passages of 0.5 to 20 seconds.
- The creator dashboard measures the private owner's links and the showcase accepts invited submissions. Public analytics, a public feed, licensing, unrestricted edit links and hosted media stay outside the pilot. No new paid service or hosting commitment.

## Starting audit in delivery order

This is a snapshot before changes. Each entry names a concrete development target or explains why the next check needs outside evidence. Follow the checkpoints below for subsequent changes.

| Priority | ID and workflow | At audit | Software target | Field evidence still required |
|---|---|---|---|---|
| 1 | 84 Cloud library | Development | Honor provider delays on manual cleanup, adoption, comparison and opening | Seven elapsed days on both live accounts across phone and Mac, including interruptions and recovery |
| 2 | 02 Simultaneous inputs | Development | Opt-in repeated layer arming with explicit input identity | Physical pin order, removal and revocation |
| 2 | 03 Input monitoring | Development | Revoke monitoring consent on a missing-device scan | Headphones, feedback, cancellation during route loss |
| 2 | 04 Latency compensation | Development | Invalidate calibration when rescanning loses a route | Physical loopback per device, rate and buffer |
| 2 | 05 Audio hardware | Development | Clear stale route checks after explicit device discovery | Actual USB interfaces and route changes |
| 3a | 27 Keyboard and accessibility | Development | Save discrete assistive mixer changes without a pointer gesture | VoiceOver, TalkBack and external keyboards |
| 3d | 53 Live vocal tuning | Development | Improve vocal control and preset transfer | Measure live latency and audition dry and printed results |
| 3d | 79 Codecs and video | Development | Disclose encoder support and inclusions before a render | Hardware codecs, native file pickers and long playback |
| 3e | 31 Hardware MIDI | Testing | Routing and cleanup have simulated coverage | Multiple real ports, hot plug and held notes |
| 3e | 34 Advanced MIDI | Development | Controller editing, articulation and safe zone changes | Hardware polyphony, ranges and sustain |
| 3e | 56 Guitar and bass | Development | Improve amp and cabinet workflow | Real interface, device load and audition per model |
| 3e | 57 Plug-ins | Development | Guard lossy note and plugin handoffs | Vendor and format specific recalls with printed returns |
| 3e | 59 Sync and surfaces | Development | Add a bounded MIDI timecode locate path | External clocks, one-shot locate and feedback |
| 4 | 60 Six stems | Development | Resume interrupted local separation across reload | Long real jobs and thermal limits on eligible devices |
| 4 | 61 Twelve stems | Development | Apply recovery to permitted DeFormer variants | Long jobs, memory limits and noncommercial evaluation |
| 4 | 65 Song generation | Development | Desktop review and execution of local requests | Installed licensed ACE model, actual generation and resource use |
| 4 | 73 Speech and translation | Development | Desktop capabilities and request review | More installed languages, speakers and listening |
| 4 | 76 Picture | Development | Extend linked picture timeline operations | Full-length timing, frame presentation and lip sync |
| 4 | 77 Dubbing and post | Development | Guided cue and take workflow | Real speakers, punch and player timing |
| 5 | 94 Artist dashboard | Testing | Private owner comparison and export only | Independent device file picker and privacy review |
| 5 | 96 Creative opportunities | Testing | Private showcase submission and withdrawal only | Independent owner and moderator sessions |

Visitor tracking, curated public opportunities, licensing, open invitations, camera capture and hosted public services remain unbuilt outside the approved scope. No test can enable them. The five desktop and six deferred checklist rows remain separate. A private fixture cannot certify a live account, device, model license or subjective audio result.

## 84 · Respect storage retry delays through manual actions and cleanup

Staff review caught a polling race, separate provider tab locks and a cleanup retry after successful publication. Corrected all three. Offline checks passed for 200 portable sync, 61 desktop helper and 10 desktop queue/watch cases. The web grant persists delays. The Mac queue is in-process per project and provider. Tests simulated 92 seconds across a blocked comparison. No live account sign-in or real-week claim.

## 02, 03, 04, 05 · Recheck recording routes and support deliberate repeated layers

Staff approved repeated layer arming and explicit rescan invalidation. Input and delay cases ran with the mixer suite across three engines, 110 passed and 85 skipped by capability or suite rules. The first combined run had six mixer failures, tracked in 27. An operating system can withhold route identity. Real simultaneous pins, physical loopback and headphone monitoring remain unverified.

## 27 · Keep assistive fader commits separate from cancelled gestures

After four focus and two Firefox Escape failures, the revised guards passed 39 mixer, linked window and live mix checks. Staff reviewed the cancellation and focus lifecycle. Tests include 320 and 1366 CSS pixel widths. Synthetic input and keyboard checks do not establish screen reader quality.

## 53 · Review desktop tuning presets before monitoring

Staff reviewed reduced mapping for legacy and corrected scale modes, rejection of transpose and bypass, and the dry editor link. All 28 focused tests and the desktop-tuning browser flow passed. The monitor does not reproduce desktop DSP or apply a pitch edit to the take.

## 79 · Check encoder capabilities and add desktop audio handoff

Staff reviewed non-rendering capability checks and private MP3 and Ogg transfer. Tested local archive conversion and independent decode with FFmpeg, plus short and 31-second stereo exports. Unavailable AAC or AVC is a verified fallback. MP3 and Vorbis encoding use an installed desktop FFmpeg. No portable codec binaries are bundled.

## 56 · Show offline NAM amp input and output levels

Staff reviewed sample-peak calculations and the unchanged monitoring safety thresholds. Passed 37 focused tests. A stale test incorrectly expected automatic monitoring permission after removing an amp. Updated the fixture to require fresh headphone confirmation. No live performance or listening claim. The combined LSTM and locate rerun passed 15 browser cases.

## 59 · Locate once from validated MIDI timecode without starting playback

Staff reviewed one-shot forward F1 decoding, Android USB packet guards and listener retirement. Passed 87 hardware and Android MIDI unit cases, 20 JVM checks and 15 combined browser cases. A first fixture interleaved two different System Common statuses and correctly lost the first partial position. Tested both messages separately with interleaved real-time bytes. The timestamp is the encoded location at project origin. There is no moving-deck chase, delay prediction or full-frame SysEx. See [MIDI time code](https://midi.org/midi-time-code).

## 57 · Require review before exporting notes without audio edits

Staff approved the source-bound notes review and backup guard in the exporter. A TypeScript fixture required a typed assertion. The rebuilt backup, stem and picture suite passed 32 applicable cases with ten conditional skips. The reviewed source and destination must still match. Native plug-in execution remains on desktop.

## 60, 61 · Recover private stem jobs from verified local windows

Staff found stale deletion tickets, cancellation and damaged-slot handling. Fixed these and reran the saved-pause case on real IndexedDB using synthetic worker output. The stem suite passed 11 cases, four conditional skips. This is one opt-in local slot up to 256 MiB, subject to quota and storage eviction. It stores working audio. Users reselect weights and reconfirm permission. No model files are embedded. Interrupted inference inside an unfinished window restarts from the last verified boundary. Long physical model runs remain unqualified.

## 65, 73 · Review and render encrypted local jobs in the Mac Debug app

Staff reviewed cancellation, trust boundaries, local scratch and folder identity. Addressed a destination replacement race. The signed Debug bundle passed real system speech and offline OPUS English-to-Spanish reply checks. All eight worker and terminal cases passed, including changed-folder rejection. All 34 desktop dialog checks passed. Mac Debug only. The UI and installed worker were checked separately. The app never receives a cloud token for local jobs. The optional interpreter and model directories must already exist. Playback and insertion are reviewed on the originating device. ACE transport used fixtures. No actual ACE generation, voice quality or real-session pronunciation result is asserted.

## 77 · Guided recording and later audit findings

A repeat review of the private room found a shared expiry race affecting the dashboard and showcase. Rows 94 and 96 moved back to Development. This makes 20 rows with a code change during this pass and one, hardware MIDI 31, that only needed further qualification. The initial classification above is preserved for comparison.

## 34 · Write optional keyswitch articulations to exported MIDI

Staff caught trigger ordering at a delayed attack. Added the exact tick regression and chose unoccupied defaults. All 55 focused tests passed with browser file checks on three engines. This is a file preparation tool. Live hardware mapping, pedal response and actual instruments still require verification.

## 76 · Move linked picture cuts with audio and show bounded frame previews

Staff reviewed the one-command clip and picture shift, relink protection and serial thumbnail reads. All 19 picture tests passed. The initial browser assertion read an unused left style. The corrected timeline position check passed grouped Undo and Redo in all three engines. Three browser-decoded stills at most. A new grouped move clears picture-only history. Undo preserves a changed local picture, even after switching files. Pictures and cut lists stay on this device. The optional ZIP contains the mix and cut instructions, excluding source footage.

## Rechecking the installed Mac helper

The first packaged worker test failed after the unit and browser checks had passed. Validation imported the desktop MIDI serializer. Its JUCE bridge wrote a startup message on the helper's JSON channel. This blocked the packaged sync protocol before any provider exchange. Row 84 reopened pending a clean native fixture pass for both providers. The failing check used synthetic data, offline HTTP and a disposable vault. It never touched an account.

## 94, 96 · Enforce link expiry under the private room command lock

A new fixture reproduced stale activity after a lock wait. Staff reviewed the expiry and rollback changes. All 46 private community service tests passed offline. Concurrently, the installed desktop protocol check reopened 84. Expiry applies at locked admission. It cannot retract content already delivered. No public service or telemetry was activated.

## 84 · Isolate MIDI projections from the native bridge in private workers

Staff compared the moved serializer and unchanged native call. The CMake Debug build, signature, 4,575 desktop tests, 61 helper cases and eight local job tests passed. Both installed worker fixtures returned clean JSON, reopened an encrypted mix, matched its stereo PCM and disconnected. The bundle now rejects a JUCE bridge dependency. Keep the separate packaged protocol check in future rebuilds, since unrelated stdout can also corrupt framing. Live traffic remained disabled.

## 77 · Audition an approved line with its backing

The staff review required smaller cancellable copies of resident audio. The worker now receives Blob-backed channels, copied in 1 MiB pieces with a cancellation check every 4 MiB. The same clock plays the backing alone or with the dry approved overlap. Both share attenuation. Other references to the same recording are suppressed, but audio already mixed into another file cannot be removed. Cues up to 20 seconds use a two-second lead for processing. Staff approved after the change. All 1,542 portable unit tests passed. The final interchange pass below covered this preview in three browsers.

A final cross-check against [the earlier acceptance targets](remaining-work.md) reopened 34 for reusable assignments and preservation of untouched events. A one-off keyswitch export did not meet both requirements. Workflow 77 stayed open through the native return test. Device word drafts and a one-way approved-takes export cannot establish that return.

## 34, 77 · Retain original MIDI, recall articulation maps and return edited desktop dialogue

Staff approved the MIDI and dialogue return checks after addressing stale storage, long filename overflow on WebKit, old host string compatibility and cue capacity. Passed 1,553 portable tests and 82 of 84 browser cases. Two recording cases apply only to Chromium. All 21 entries now need external testing within the stated scope. The first map test matched a nested label incorrectly. Corrected the selector and repeated the 320 px flow in three engines, including mismatched target notes, command order and ordinary export isolation. Source preservation retains up to four explicitly selected, unencrypted 1 MiB files on this device. Untouched copies never feed hardware or cloud storage. New edits do not merge unknown events into their output. Maps use a separate portable JSON file. Only pitched channel 1 exports without MPE can include these commands.

The desktop store saved a changed alternate at sample 411. Returning its snapshot with the original recording ZIP restored that sample, timing and take identity. The test models absolute native file references, with no read of a native path. A project ID and CRC detect a mismatch or corruption. No signature is implied. Replacements, new recordings and desktop effects do not travel in this exchange. Confirm the source rights and evidence because full selected ZIP recordings, including material outside a new trim, and credits enter the project. Returned takes are muted and require renewed approval. A simulated recording does not qualify a microphone or lip sync.

## Integrated verification for 2b0bd123

All runs used local fixtures or previously installed tools and models on the external SSD. The folder `Developer/Builds/OpenStudio/platform-qa/followup-b9515eeb` holds the private outputs and logs. No public release, host, billing, account or phone changes. The Google and Hugging Face pilots stayed offline. The user's primary app checkout at `0963568e` remains separate.

| Check | Evidence | Outcome |
|---|---|---|
| Desktop | `desk-isolated`, `desktop-final-dialogs`, `desktop-final`, `desktop-worker-guard` | 4,575 unit tests and 34 Chromium and WebKit cases passed. The private frontend and CMake Debug app built. Signature verification and the copied index passed. |
| Mac job support | `native-job-isolated` and `actual-speech` | Eight job tests and 15 local browser checks passed. Includes actual OPUS English to Spanish and installed system voices. Generation transport uses a fixture. |
| Storage | `cloud-isolated` and `cloud-integration2` | 61 helper tests passed. The installed helper reopened an encrypted stereo fixture for both providers in fresh processes with provider HTTP intercepted. No elapsed week or live authentication claim. |
| Web and mobile | `units-final-all`, `final-accept`, `full-return` | 1,553 final unit checks passed. A broad browser run before the last two interchange changes passed 292 with 92 conditional skips. Final focused browser checks passed 82 with two Chromium-only recording skips on other engines. Suites overlap. |
| Private room | `community-new` | 46 passed including locked expiry. No live deployment. |
| Android | `java2`, `gradle-2b0bd123` | 20 host tests passed. Debug build, test compilation, signature, permissions, alignment and four ABIs passed. Lint reported no errors and three warnings about Android 13 Back handling, WebView JavaScript and a possible layout simplification. No device execution. |
| Shared bundle | `OpenStudio-2b0bd123-web.zip` and `OpenStudio-2b0bd123-debug.apk` | All 56 shared files matched the built site and APK byte for byte. The service worker and host headers are web-only. |

**Audio status.** Pass for deterministic signals, retained offsets, comparison timing and PCM assertions. No unresolved failure in the rerun suites. Synthetic routing and timing are diagnostic only. Real recording latency, subjective mix and voice quality, thermal behavior and physical playback are not asserted.

Artifact SHA-256 values

- Android Debug `93030c0fe94e55251782fafcfe8bb0eb16c9bf4c527797aa0f3944efd332619f`
- Web `97fff7331827cc7167f9665bda8557cb910658893a5cf392733a29aeb01ce2c5`
