# Portable editing and transfer checkpoint

28 December 2026 · Private client `a34379b` · `codex/web-mobile-platform`

This revision adds portable editing and interchange. Desktop still owns the JUCE audio engine and third-party plug-in windows. The live editor, download feeds, public website, sign-in service and stores have not changed. No hosted service, paid dependency, subscription or new recurring cost is required.

## Start with the right files

Both files are local to the external SSD under `Developer/Builds/OpenStudio`. The APK is the signed **debug** build for the existing private Android package. It can update an earlier pilot installation. A downgrade can be refused by Android. Protect projects with editable ZIPs before changing builds. Keep the newer files when using editable bends, since older versions can refuse their recipes.

| Artifact | SHA-256 |
|---|---|
| `Android/a34379b/OpenStudio-Android-pilot-a34379b.apk` | `d10a9ac719b49ab98c4d0bb54de24fb79ebd3d91507ddf68ac8f439a3d08caaa` |
| `Web/a34379b/OpenStudio-Web-preview-a34379b.zip` | `fb151fa85b8ba31428b3b470b2aa2d314b7147c25867d7d8da1a0792b4a35509` |

The ZIP is a static deployment artifact. The editor requires a secure browser origin or local development server. Opening its HTML from the filesystem will not provide the required permissions. The existing private OAuth origins still apply. Apple devices use the installable web app. This revision has not been published to the pilot origin.

## What changed

| Workflow | How to use it | Limits |
|---|---|---|
| [Pitch](../../frontend/web/process/README.md#draw-bends-and-edit-a-phrase) | Draw an offset in cents, select through another note and repeat a phrase while comparing Dry and Wet. Undo a gesture or save the complete print in one project edit. | Single voice, at most two minutes, ±600 cents combined before correction strength. The printed clip and dry source are kept. |
| [Desktop plug-ins](native-interchange.md) | Route audio or eligible pattern notes to existing empty tracks in a trusted collected copy. Audition through desktop instruments and effects when reopening there. | No third-party binary is loaded by a mobile client. MPE uses the existing MIDI export. The mapped ZIP contains private desktop metadata. |
| [Live MIDI thru](hardware-routing.md#play-an-external-instrument-with-midi-thru) | Connect different devices, choose an input range and channel, transpose and play a dedicated external destination. | Local sustain, optional expression. Stop to release keys. A real instrument requires a recorded return to appear in a bounce. |
| [Song position](hardware-routing.md#locate-from-a-stopped-sequencer) | Cue a stopped playhead from a sequencer, then arm Follow and Continue. | One position at a time. Stop to relocate. Loop or punch ranges must be cleared first. |
| [Interface outputs](hardware-routing.md#route-audio-pairs) | Choose individual output channels per track or group. Send left and right to separate pins or pick one shared mono destination. Set the interface trim and optionally keep the signal on Main. | The interface must expose more than two channels. Main and recording monitor remain on 1–2. Hardware is session-local. |
| [Private mixer review](../../frontend/web/collaboration/README.md#continue-a-mixer-review) | Opt into multiple rounds when inviting. Approve each proposal and apply only selected controls. Continue reviewing without exchanging another invitation. | Two updated local clients, eight requests each, up to eight controls per proposal. No automatic remote editing or media hosting. |

## Evidence and boundaries

The [work log](work-log.md) records the checks, failures and the reasons for the follow-up builds. Local evidence folders are under `Developer/Builds/OpenStudio/platform-qa`.

- `parity-582b534` retains the starting evidence, desktop Debug and frontend checks, offline Android host tests, account simulations, folder recovery and local community checks. Earlier client `6beaf9d` is superseded.
- `parity-582b534-final` contains the review of the MIDI discovery warning and the first WebKit height measurements for the intermediate build `1e72f38`. The Firefox compensated punch check needed one retry in this run.
- `parity-582b534-layout` contains the four-width picker and pitch probes. Its extracted preview matched the intermediate height-corrected build byte for byte.
- The first height-corrected client `3e696e5` and its drag event tracing are in `parity-582b534-3e696e5`. Supplemental testing there exposed the WebKit slider problem.
- `parity-582b534-drag` contains the isolated repeat and 12 pitch checks with native range handling restored.
- `parity-582b534-a34379b` holds the current web and Android build reports, regression results, provider recovery fixtures, signature checks, hashes and static rollback rehearsal.

The WebKit range now accepts native thumb dragging. Completing a slider drag anywhere in the window groups the edit as one pitch command. Cancelling a bend discards the stroke.

The pitch recovery probe can be repeated with `OPENSTUDIO_CHECK_PITCH_SYNC=1 node --test tools/platform/check_direct.test.mjs` after the local test harness and web bundle are prepared. It uses intercepted provider transports. The first profile creates a two-second synthetic test print. The second recovers it, checks the second note's target and bend after a reload, then compares the printed PCM. It also exercises offline split and automatic retry. No personal library or account is required.

**Not qualified** · Physical Android and Apple hardware, USB disconnects on a real interface, microphone monitoring, long-term storage renewal, actual vendor instruments, subjective audio quality, live multi-network collaboration, full desktop parity and public release readiness. Review the [device model limits](on-device-stems.md) before using separation. No checkpoints are included.

## Next checks before sign-off

All rows below remain open. Keep one result per device, OS, interface and app build. A run without the required hardware remains untested.

| Area | Evidence needed |
|---|---|
| Phones and tablets | Reopen a saved phrase after an interruption. Exercise bend gestures, target dragging and Undo on both Android sizes and on iPhone and iPad in Safari and installed mode. Record any clipping of controls or lost edits. |
| Desktop plug-in return | Use a duplicate collected session and installed, authorized instrument and effects. Verify preset recall, bypass, automation, timing and linked media after reopening. Keep source sessions, private paths and plug-in state out of shared reports. |
| MIDI and interface | Check sustain, panic, unplug, reconnect, a stopped locate across a tempo change and Continue. Measure main, cue, mono and reversed outputs independently on a physical interface. Record actual port count and channel order. |
| Recovery and review | Verify direct transfers across two signed-in devices, a week of scheduled sync and interrupted recovery. Confirm no proposal applies after permission is withdrawn and both parties can undo separately. |

Public promotion, store submissions and live service changes remain on hold.
