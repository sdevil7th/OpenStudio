# Portable editing checks from f119e8e

Development worktree on 29 December 2026. No publication or paid service. The evidence below uses synthetic input and an isolated local Vite preview. These are partial workflows in the [delivery checklist](editor-delivery.md).

## Arrange, keyboard access and workspace views

| Workflow | Change | Still open |
| --- | --- | --- |
| 14 | Hold a loop edge, trim handle or mouse/pen move near the viewport edge to scroll. Previews include displacement under a stationary pointer. Escape, blur and lost capture discard a drag. The ruler bounds the scroll so a ghost cannot expand the timeline indefinitely. | Device stylus, pinch during capture, rotation and long interactive sessions. |
| 27 | Arrows on a focused clip navigate by timeline order or nearest start on the next visible track. Enter chooses the clip. Workspace focus cycling recognizes all track rows. A polite live region announces committed loop and punch ranges. | VoiceOver and TalkBack walkthroughs, full shortcut profile comparison. |
| 28 | Session options → Screensets → Project view saves zoom, collapsed tracks, inspector and compact mixer state per project on this device. Explicit update and forget, up to 32 views. Preferences stay outside song history. | Independent document windows, per-document undo stacks, asynchronous switching and exclusive hardware ownership. |

Staff review prompted guards for simultaneous stylus and touch capture. The first Escape regression exposed selection being cleared during trim cancellation. Capturing that key only for owned gestures resolved it. A separate test holds a simulated Chromium pen or mouse at the right edge through automatic scroll, then verifies one Undo. The staff re-review passed the ownership, keyboard and view changes.

**pass** — 62 Playwright checks in Chromium, Firefox and WebKit across `gesture`, `pointer`, `shortcuts` and `screensets`. WebKit's simulated microphone case was skipped. Chromium pen input was simulated.

## Comping, ranges and pitch

| Workflow | Change | Still open |
| --- | --- | --- |
| 11 | Aligned layers share a centered handoff, bounded by every source handle and the shortest affected phrase. Preview, saved timing, both stereo planes and ZIP recall are compared. The four-voice limit still rejects a fifth overlapping layer. | Native take-bank and playlist identity round trips, broader vendor and device checks. |
| 19 | Loop and punch → Edit time selection → Razor edit by track exposes individual overlap lanes. Partial lanes support edits that leave time in place. Insert and ripple require every lane on the checked tracks and include grouped partners while linking is enabled. Checked-track ripple moves their automation and leaves global markers alone. | Desktop free positioning, broader project comparison. |
| 21 | Clip properties → Time stretch and warp applies relative integer semitones from −12 through +12 independently of output duration. A band-limited worker resamples before waveform-similarity overlap-add. Intermediate and final maps stay within 100 ms to 120 s and 50–200% per segment. Apply keeps a muted original. Recall saved warp on the original recovers pitch, anchors and the loaded groove at matching source bounds. Repeated copies share one recipe in the optional portable ZIP settings. | Formant preservation, native renderer parity and listening checks. Desktop receives ordinary audio. Earlier portable readers with strict settings schemas may reject a ZIP containing a new warp recipe. |

An initial five-voice fixture correctly hit the track capacity. The regression now checks refusal as well as the four-voice round trip. Staff review identified earlier grouped partners and output loss during preview. The checked-row guard now includes those partners. Isolated previews use the shared route owner and recheck the output and foreground after reading audio.

**pass** — web TypeScript and 80 focused unit checks across nine suites. All 48 browser checks passed in the same three engines across `comp-playlist`, `layers`, `projectEditing` and `warp`. Synthetic ±4 and ±12 requests check relative cycle counts, duration, stereo polarity and source retention. **diagnostic_only** applies to interpreting these measurements as sound quality. **not_asserted** applies to subjective listening, physical device timing and native desktop round trips.

Local evidence lives under `/Volumes/External/Developer/Builds/OpenStudio/platform-qa/editing-f119e8e/` in `e2e-3a`, `e2e-3c`, `checkpoints-units` and `tsc5`. The last file contains no type errors.

## Controller, MPE and drum checks

| Workflow | Change | Still open |
| --- | --- | --- |
| 31 | Discovery keeps the selected physical input through unrelated device changes. Connect owns a single port ID even when two access objects wrap it. A disconnected or replaced input needs an explicit reconnect. The controller and MIDI Learn both surface conflicting ownership. | Physical USB, Bluetooth MIDI, background transitions and device permissions. |
| 32 | Absolute CC mappings support linear, fine and coarse response. Soft pickup and opt-in feedback use the corresponding inverse mapping. Saved profiles keep the choice. | Vendor control surfaces, motorized faders, real echo and latency measurements. |
| 34 | MPE import handles member-count changes declared through RPN 6 while the zone is quiet. It rejects ambiguous mixed roles and resizing across held notes. Explicit lower and upper modes respect a silent pickup. | Switching managers, same-channel overlapping notes at the same pitch, arbitrary MPE output zones and hardware qualification. |
| 36 | Drum lanes have unique swappable triggers. Hardware note-on, note-off and pressure use the same mapping. Triplet fills keep tick offsets through the editable archive and one Undo. | Additional synthesis lanes, broader proprietary kits and hardware playback. |

Staff review identified the silent pickup, a sustain change after key release and explicit 100% gate values. These cases now have regression coverage. **pass** — TypeScript, 71 targeted unit checks and 27 browser cases in `midi-learn`, `mpe-import` and `drum-kit`. Device messages were simulated. See `units36` and `e2e-36`.

## Sample splits and scene arrangement

| Workflow | Change | Still open |
| --- | --- | --- |
| 38 | Sample pads → Sample keyboard assigns a root, a one-octave span on each side and a velocity range. Nonoverlapping splits support multiple samples on one key. Play or insert the selected note and velocity. Save pad bank retains assignments. | Continuous controller performance, independent loop markers and long multisample banks. |
| 39 | Sample pads → Arrange scenes queues up to 16 launches and rests in whole bars. The first launch aligns at or after the playhead through tempo and meter changes. Each sounding pad gets its own editable lane. Repeats reference one asset. One Undo removes the insertion. | Live launch recording, crossfades and uninterrupted tails. Changing scenes cuts previous sounds. |

Staff review prompted a warning about hard stops and pitches that exceed the 48-second budget. The first phone test used a label selector that included option text. Selecting the combobox by accessible name solved the test issue. **pass** — 22 focused checks and 26 browser passes across pad, drum and MPE cases. One WebKit microphone fixture skipped. See `units39` and `e2e-39`.

## Guitar monitoring and desktop plug-in transfer

**56** · Read the [native history](../nam-optimization-history.md), [run index](../nam-monitoring-runs.csv), [A1 worker checks](../../frontend/web/live/nam-performance.md) and [offline LSTM evidence](../../engine/probes/nam/README.md). The new question was whether the shipped LSTM 1×3 reactor could join the monitored signal path without allocating inside the callback.

**fail** — A local Zig 0.14.1 build with symbols matched every standard section in the shipped LSTM module. A temporary copy counted 144,549 allocation or deallocation entries at setup, 145,317 after the priming block and 1,720,320 additional entries over 2,240 blocks. These counts include nested allocator calls. The test failed its zero-call criterion. See `alloc.log`, `prepare.py`, `alloc.py` and `count.mjs`. The test used the pinned local example and no physical device. No native run report was produced. Reconsider live LSTM only after a preallocated implementation passes a fresh allocation check, output comparison, timing gate and device qualification.

**pass** — The live A1 gate is unchanged. The report now shows measured worker mean, p99, worst block and prepared reactor linear memory. Timing-rejected A1 and offline LSTM 1×3 can audition up to four seconds of a selected clip in a separate worker, with an optional short mono cabinet. Headphone confirmation remains required. Preview never arms recording. Dry audio stays separate. An initial partial-block comparison exposed two differing tail samples below 0.000000001 absolute difference. Padding the final block to 128 frames now matches the live reference exactly in the synthetic test. All 18 focused checks passed. The monitor browser suite passed 14 cases and skipped one WebKit simulated microphone case. Staff review checked the signal copy, admission boundary, cancellation, route recheck and memory limit. See `units56-first`, `units56` and `e2e-56`. Worker timing and memory are **diagnostic_only**. Device CPU, sustained deadlines, thermal behavior and listening quality are **not_asserted**.

**57** · Export → Use desktop plug-ins now states why each ineligible track is unavailable. A mapped notes track can carry its portable sound to a separate empty desktop audio track. Backup clips have new IDs and start muted. Unmute only the required clips after muting the instrument. The template still retains plug-in state and routing. Full source audio can include material outside a clip trim. Keep these exports private.

**pass** — Staff review checked destination conflicts, mute state, stale templates, opaque plug-in data and distinct clip identities. Nineteen focused archive and native-template checks passed. A combined browser rerun of template and monitoring paths passed 17 cases and skipped one WebKit microphone case. See `units57` and `e2e-57`. Real vendor availability, installation, routing and listening on desktop remain **not_asserted** in this set.

## MIDI clock and transport

**59** · Clock follow, stopped-position locate and clock-to-tempo capture now bind to one input object. Removal or replacement ends the connection even when a replacement advertises the same ID. An unrelated device change leaves the clock running. An input that hangs while opening times out after 12 seconds. Clock capture stops waiting after 30 seconds without a pulse. Re-arm explicitly to use a replacement.

Staff review passed the input lease, opening timeout, per-pulse ownership check and replacement disconnect. **pass** — TypeScript and 42 unit checks, including a delayed port opening after a successful retry, simulated pulse jitter through a 30-minute loop and capture timing. The hardware suite passed 32 browser cases. One WebKit simulated microphone case skipped. The new regression replaces the source while awaiting Start and checks that an explicit re-arm works. See `units59`, `tsc59` and `e2e-59`. An earlier test used `Promise.withResolvers` beyond the project compiler target. An ordinary promise now covers the same delayed-open scenario. The explicit drum gate case also passed a second 71-check run in `units36-recheck`.

**not_asserted** — Physical USB or Bluetooth devices, long simultaneous clock and audio capture, actual drift or hardware reconnect, vendor control surfaces and subjective pitch quality. Web MIDI or the packaged Android MIDI bridge is required. Follow the clock on one port and turn off outgoing sync before arming.

## Combined regression follow-up

The first global run exposed two additional failures. Both adjustments received a separate staff review.

- **31** · The Android bridge could announce disconnection while its panel was still mounted. Five tests then failed because the detached device ID was still reserved. Disconnect now removes the receiver, releases the ID and retires the close callback. A regression test opens a replacement before the old panel closes and checks that subsequent events go only to the new receiver. **pass** — 75 checks across 14 focused suites including all eight Android MIDI tests. Twelve browser cases for clock follow, MIDI thru and device replacement passed in Chromium, WebKit and Firefox. TypeScript passed. See `units59-unplug`, `e2e-unplug` and `tsc59-unplug`.
- **56** · A previous browser assertion expected valid LSTM files to trigger an A1 parser error. The revised test requires the explicit offline-only status, disabled live monitoring, no live retry, no audition without a clip and restored monitoring controls after removing the amp. No runtime change for this finding. **pass** — 20 cases across the three engines and one WebKit synthetic microphone skip. See `e2e-lstm`.
