# Hardware routing, synchronization and controller feedback

**28 December 2026 · Private client `a34379b` · Web, installed web app and Android debug package**

Open **Session options → Hardware routing**. The **Options** menu also offers **Hardware routing**. Leave interface volume low for the first pass. Check the device and channel before pressing Play. A Studio project never selects an external instrument or authorizes an output on another device.

## Send a pattern to a synth

1. Connect a dedicated MIDI output. Use a USB host connection on Android. In **MIDI & sync**, choose **Find MIDI outputs**. Select the device. No hardware is scanned when opening a project.
2. Select the instrument track and set **First MIDI channel** to a free channel from 1 to 16. Repeat for other tracks. A track with simultaneous layers needs consecutive channels. Studio checks the allocation before connecting. Set **Off** to remove a track.
3. **Program → Keep** leaves the current sound selected. Select 1–128 to send the corresponding program on each playing layer. Set **Transpose** within ±24 semitones. Studio refuses notes outside the MIDI range.
4. Leave local playback enabled to hear both instruments. Enable **MIDI only** to remove that track's local signal and sends from listening during playback and recording. Put audio clips on another track first. Apply and play. Press **Panic** to stop and send note releases, sustain off, all notes off, all sound off, centered bend and full expression on assigned channels. Hardware may ignore messages or lose its connection. Use the instrument's own panic function if necessary.
5. Record the physical audio return to include it in a mix. Avoid feeding that signal back into itself. Mute or remove the original local part before exporting if only the recorded synth should sound. MIDI-only monitoring and audio pair assignments do not change exported audio, MIDI files or shared projects.

[Scheduling](../../frontend/web/hardware/score.ts) follows each pattern's trim, start, note duration, velocity and local tempo. It restores held notes, CC11 and 14-bit pitch bend at a mid-clip start. Configure matching bend ranges on the instrument. It applies mute and solo changes by clearing scheduled output and rebuilding from the current position. A change in audible tracks can restart an external sequencer and retrigger sustained notes. Mixer gains and audio effects do not program the external synth.

## Use several MIDI outputs

Apply the first port, then reopen **Hardware routing** or use the active routing indicator. Choose **Output slot → + Add MIDI output**. Find and assign a different port. Apply each slot before switching. You can route to four instrument outputs and use a fifth, separate controller for fader feedback. Each instrument output has its own program, channels, transpose, timing offset and **Send sync** setting. Audio pairs and **Follow** are shared.

The same track can play on several outputs. If any assignment uses **MIDI only**, its local sound is muted across the session during playback. To remove one destination, select its slot and choose **Disconnect MIDI**. **Reset all** clears all routing. Studio checks the assignments before playing. If an active output disconnects, playback stops and the remaining destinations receive note cleanup. Check the connections before restarting. Device names can repeat, so verify the physical ports.

## Play and edit MPE

1. Use a pitched pattern in **Instruments & drums**. For live input choose **MIDI**, connect a controller, then choose **Record MIDI take → Expression input**. Match **MPE · Lower zone** or **MPE · Upper zone** to the controller. These modes listen to all channels. Use one note per member and avoid simultaneous unisons within one pattern.
2. For manual editing choose **MIDI → Per-note expression · MPE**. Select the note, then its attack or an offset in 1/64 notes. Set bend, pressure and slide. The previous values hold until the next point. Pressure changes the local voice level and slide changes brightness. **Center pitch** resets bend. **Delete point** removes one event. **Apply expression** makes one undoable change. Commit the pattern to keep the edit. A pattern accepts up to 1,024 points.
3. For external playback, select **Voice mode** on the output. Standard MIDI skips individual gestures. An MPE track owns a whole port. Configure the receiver first, using manager 1 for lower or 16 for upper, ±2 semitones on the manager and ±48 on the 15 members. Studio sends member pitch bend, channel pressure and CC74. It refuses to steal a sounding member if simultaneous layers need more than 15. It does not program a zone or change the receiver's bend range automatically.
4. Save the editable project ZIP for round trips. The pattern MIDI file uses a lower zone. **Export → Session notes · MIDI** gives each expressive layer a separate logical MIDI port. Route those layers separately in the receiving software. A player that ignores port metadata can mix the channels. Auto detection reads the declared zone on each port. Keep a project backup before using older clients.

See the [MIDI Association's expression guidance](https://midi.org/wp-content/uploads/2025/04/CCRMA-OH24-presentation.pdf#page=12), [MIDI file metadata](https://midi.community/docs/smf/), [member allocation](../../frontend/web/instruments/mpe.ts) and [session file writer](../../frontend/web/instruments/sessionMidi.ts).

## Import an MPE performance

Choose **Instruments → MIDI → Import MIDI**. After selecting a file, use **Interpret channels**.

- **Auto · detect MPE zones** reads fixed lower and upper zones declared at tick zero with RPN 6. Each logical MIDI port is handled separately, including controllers on another track. Outside those zones, ordinary channels stay separate. Channel 10 inside a zone plays pitched notes.
- For a single undeclared zone choose **MPE · Lower zone** or **MPE · Upper zone**. This interprets the whole port as one manager and 15 member channels. Use **Standard MIDI** if the channels are independent parts.
- Choose an excerpt or **Import song**. Check the chosen voice, tempo, sustain and the manager's bend and expression lanes. Open **Per-note expression · MPE** to edit member pitch bend, pressure and slide (CC74). Declared bend ranges are converted to Studio's ±2 and ±48 semitone ranges. Out-of-range bends stop import. Review the preview before committing.
- Use format 0 or 1 with beat timing, at most 1 MiB and 64 tracks. Note edges use the sixteenth-note grid and gestures use 1/64 notes. A held gesture at a clip boundary carries into the new clip. Song import splits dense passages where possible to fit 1,024 points per pattern. Use one note per member, avoid unison collisions within one pattern and split changing zones in the source editor.

[Studio's file reader](../../frontend/web/instruments/zoneImport.ts) interprets [MPE zone setup](https://d30pueezughrda.cloudfront.net/campaigns/mpe/mpespec.pdf#page=18) locally. Both writers declare the zone for expressive material. No file setup command is forwarded to hardware. An editable ZIP keeps the Studio session, audio, track routing and instrument patches together.

## Follow an external clock

Turn **Send sync** off on every output. Choose **Follow → Find sync inputs**, select **Follow MIDI input** and set **When I press Play**. Apply routing. Set the playhead in Studio, press Play, then start your drum machine within 30 seconds. Choose **Wait for Start or Continue** for a machine that sends transport commands or **Use incoming pulses immediately** for a running clock. The transport shows the measured tempo. It starts at the Studio cursor and does not chase an external song position.

Set **Playback speed** before applying. **Preserve pitch** is the default. It varies the spacing between short overlapping sections of audio while keeping the same alignment across both stereo channels and all cue pairs. **Varispeed · pitch follows speed** changes pitch with playback speed. The [follower](../../frontend/web/hardware/follow.ts) schedules clicks and external notes against the moving project cursor. The click sound itself stays at its original pitch. A large speed change can introduce audible artifacts. Keep the source between half and twice the project tempo. The saved tempo map and offline render speed stay unchanged.

External Stop ends the transport. Missing pulses, an unstable rate or another Start while running can stop the session. Press Play or Record again to rearm. To send clock, choose **Off · internal clock** and apply first.

If the sequencer changes, use **Find sync inputs** again. Studio checks the device name as well as its ID. Confirm the new device with **Use** and its name, then apply the routing. If discovery times out after 12 seconds, the pending take releases its microphone. Check MIDI permissions and reconnect before retrying. Two devices with identical IDs and names may be indistinguishable after reconnecting.

### Record a take or punch in Follow mode

1. Select the microphone or interface input and check its latency correction. A saved correction of 0–500 ms applies to that device and input mode. Keep Studio in the foreground. Set the cursor for a take or select a range for a punch.
2. Start recording and let Studio wait for the source. Start the external machine within 30 seconds. A punch plays its lead-in before recording. This records the dry microphone or interface input. Software monitoring and click stay outside the recorded signal. Use headphones to avoid acoustic bleed.
3. Stop the transport or let the punch finish. A completed punch waits for the delayed input at the end. A lost clock can leave a shorter take. Check both ends of it. An interrupted recording can recover the blocks already written to the device.
4. The [take converter](../../frontend/web/hardware/captureTiming.ts) fits the recording to project time. **Preserve pitch** uses the same linked stretch as playback. **Varispeed** applies the inverse speed change and can shift the recorded pitch on internal playback. Undo removes the take and Redo restores it.

Allow extra temporary storage. The journal keeps dry audio and timing together during recording. After the conformed take is saved, Studio removes its raw journal. It does not retain a second raw recording. This is audio capture, separate from **Record MIDI take** in the instrument editor.

## Synchronize a drum machine

- **Clock only** sends 24 pulses per quarter note, following project tempo changes. Start the external device separately. A meter change alone preserves pulse speed.
- **Clock, position & transport** can start the other device. At zero it sends Start. Elsewhere it sends Song Position Pointer and Continue. Position rounds down to the preceding sixteenth. The clock retains project phase. Loop jumps send Stop before relocating. For starts beyond 16,383 sixteenths choose Clock only. Some devices ignore position or Continue.
- **MIDI timing** advances or delays both notes and sync by up to 40 ms. The main transport reserves 6,144 silent frames at 48 kHz for MIDI startup. A timestamp from the worklet anchors [scheduling](../../frontend/web/hardware/transport.ts) to the audio context. Under internal timing the scheduler looks ahead 80 ms and stops on large delays or overload. A normal ending allows up to 250 ms for pending messages. Stop and Panic interrupt that wait.
- To capture an external performance's tempo, stop Studio, set the playhead and choose **Session options → Tempo map → Capture MIDI clock**. Select an input, choose one or four quarter notes per measurement, then **Listen for clock**. Start the source. Stop it or choose **Stop listening**. Review the measured changes or average. **Apply clock at playhead** makes one undoable edit. The original tempo resumes after the passage. Existing tempo markers inside the passage block import. Audio stays in place.
- Capture uses complete intervals between pulses, up to 254 measurements within 10–300 BPM and the remaining marker capacity. The first pulse is the origin. Early stop discards a partial interval. Timing jitter or dropped pulses can bias tempo. Check the map. Use **Follow** for live speed changes without editing the map.

## Play an external instrument with MIDI thru

Choose **Hardware routing → Thru → Find thru devices**. Select a keyboard and a separate synth. Disable external echo. Set an input channel, destination channel, inclusive key range and transposition in semitones. **Start MIDI thru** opens the route immediately. It uses its own unused output. MIDI output assignment for playback remains separate.

Only notes inside the selected range are forwarded. Transposed notes outside 0–127 are dropped. A held sustain pedal defers note releases inside Studio. Bend, channel pressure, expression and slide are optional. No program changes, clock echo or SysEx cross this route. A repeated attack releases the previous instance first. A traffic limit cuts off a possible feedback loop. Avoid routing one device back to itself through other hardware.

Use **Stop MIDI thru** or the toolbar **Thru ×** to release the keys. Transport stop, project switches, navigation and disconnects also retire the connection. Turn Follow off before connecting. Android has one USB input bridge, so release Thru before using that input elsewhere. Hardware recording can interrupt the route. The external synth needs an audio return for a recorded take or export.

## Locate from a stopped sequencer

Turn off the project range, then select an input under **Follow** and use **Wait for Start or Continue**. Choose **Locate from sequencer** and move the external position while stopped. The first valid MIDI Song Position Pointer moves the Studio cursor immediately. The listener closes after one message, cancellation or 30 seconds. A position beyond the available project is refused.

The position is measured in sixteenth notes through the project tempo map. Apply the routing and arm playback or recording at the resulting cursor. Use Continue on the sequencer. During playback and capture, subsequent position changes do not seek the active reader. Stop first to locate again.

## Route audio pairs

Select the listening interface under **Input monitoring & latency** or in system settings. In **Hardware routing → Audio pairs** choose **Check audio outputs**. The host can expose one to eight complete stereo pairs. The first pair is Main. A stereo-only result leaves the existing mixer in place.

Choose **Only** to divert a path or **Main +** for a cue copy. A track override includes its sends. Otherwise, each path follows its closest assigned group in the bus chain. The metronome has a separate choice. The recording monitor stays on 1–2. Check for channel remapping at the interface. A device change can clear assignments. Confirm routes again after switching interfaces. The [routing checks](../../frontend/web/hardware/routing.test.ts) use independent channel samples to verify exclusive output, summing, cue copies and restoration.

Select **Individual outputs…** on a track or group to send its left and right sides to separate channels. Main stays on 1–2. Choose any available channel from 3 to 16, or turn one side off. Assign both sides to the same channel for an averaged mono fold. The new route starts at −12 dB. **Interface trim** changes only the dedicated output. **Also send to Main 1–2** keeps the original stereo mix. The click still uses pairs. If an interface disappears, recheck the channels before playing.

## Send positions to a control surface

In [MIDI Learn](midi-learn.md), connect the input and learn at least one supported absolute continuous CC. Select the matching channel or all mapped channels. Choose an output that is free of instrument and clock assignments. Leave space for motorized faders to move and turn off controller MIDI thru. Use **Find feedback outputs**, select the dedicated control surface and press **Send fader positions**. Use **Disconnect feedback** to stop.

The [feedback filter](../../frontend/web/midiLearn/feedback.ts) permits controllers 7, 10, 16–31, 70–83 and 102–119. Switches, note pads and relative encoders are excluded. Each 50 ms window sends at most eight changed positions. Screen gestures, Undo and Redo update the positions. The input discards a matching return for 120 ms to limit loops. Feedback pauses during learning and pending controller changes. Confirm the controller's mode and disable hardware echo. Vendor protocols and physical motor travel need separate verification.

## Availability and safety

- Each output port has a single owner. On the web, the browser must expose MIDI and grant access. Where it does not, use touch entry and **Export → Session notes · MIDI**. On Android, the foreground packaged editor uses [USB MIDI](../../apps/android/README.md#usb-midi-input-in-the-editor--28-december-2026). The APK has a separate input and up to five output writers. The native sender validates packet types, schedules writes on a background thread and releases held notes on disconnect or heartbeat expiry.
- Keep Studio in front. Hidden pages, project changes, unplugged ports and interrupted audio invalidate connections. MIDI feedback closes with its inspector. Reconnect explicitly. Mixer input assignments may be remembered on this device. Hardware routes stay in memory and outside undo history. Recorded tempo changes are project edits and follow the normal history and sync rules.
- Protocol references include the [MIDI message summary](https://midi.org/summary-of-midi-1-0-messages), [Web MIDI send](https://developer.mozilla.org/en-US/docs/Web/API/MIDIOutput/send), [output timestamp](https://developer.mozilla.org/en-US/docs/Web/API/AudioContext/getOutputTimestamp), [output channel count](https://developer.mozilla.org/en-US/docs/Web/API/AudioDestinationNode/maxChannelCount) and [Android MIDI receiver](https://developer.android.com/reference/android/media/midi/MidiReceiver).

## Remaining work

Qualify physical Android phone and tablet, iPhone and iPad, browser availability, USB and audio interfaces, seeks, looping, clock drift, feedback, latency compensation, long takes and listening. The current scope excludes MTC, in-play song-position jumps, changing MPE zones, SysEx, unrestricted multi-destination matrices and native desktop plug-in hosting. No live external instrument appears in a bounce without an audio recording.

See [portable editing and transfer](portable-editing-checkpoint.md) for the current APK, routing coverage and limits. The [local separation checkpoint](local-stem-qualification.md) covers portable client `d035a5b`, the local installations of BS-RoFormer SW and DeFormer S and M on external storage, offline transfer checks and the newer private packages. The results below remain specific to the earlier hardware build.

## Verification and packages · 8c39cef

Private files on the external SSD under `Developer/Builds/OpenStudio/`

- `Android/8c39cef/OpenStudio-Android-pilot-8c39cef.apk` is a signed debug package for the private pilot.
- `Web/8c39cef/OpenStudio-Web-preview-8c39cef.zip` is a static preview for a secure origin with the supplied headers.
- `platform-qa/clock-7e34950/` holds the evidence. See `final/hashes` for both packages, `verified/` for desktop, `emulator/` for Android and the [work log](work-log.md) for later helper and test changes. Website draft `9cbf3ce` remains private.

| Result | Scope |
|---|---|
| pass | Type check and 734 portable tests including the extended [clocked recording fixture](../../frontend/web/hardware/captureTiming.test.ts) at `e7ae04b`. 26 project interchange tests. The [browser suite](../../frontend/web/e2e/) passed 457 cases in Chromium, Firefox and WebKit. Eight cases skipped for microphone or directory APIs. Chromium and Firefox exercised synthetic capture, external Stop, Undo, Redo and one-time recovery. All three engines exercised the phone MIDI import UI. |
| pass | 4,539 desktop unit tests and 65 desktop browser cases. macOS CMake Debug completed. The desktop JS and CSS still match their baseline. The existing source-map and chunk-size warnings remain. |
| pass | 11 Android host checks. Debug signature, alignment, architecture coverage and embedded editor checked. Lint reported six warnings and zero errors. Android 16 phone and tablet emulators covered six offline cold starts, 71 screens, denied microphone access, discovery without peripherals, meter and accent recall, rendering and restored jobs. |
| pass | Offline upgrade from `76c4816`, rollback and session recovery. Six simulated provider transfers, three managed Drive history cases, folder recovery, 32 local authorization checks, 13 private room tests, three room browser workflows, 81 Python tests, 12 pairing and static update tests, synthetic stem exchange and four website entry checks. |
| pass | The 32-track synthetic microphone run captured 745,472 frames with no pending writes. Each browser streamed 43,200,000 frames over 16 tracks. The minute-long variable-speed punch test preserved its exact project duration with 500 ms compensation. |
| fail | This Mac lacks compatible checkpoints and runtimes for BS-RoFormer SW and DeFormer S and M, and the DeFormer source pack. Installation checks stopped before loading libraries or running inference. |
| diagnostic_only | Synthetic tone, antiphase, phase tracking, timing and throughput measurements. |
| not_asserted | Listening quality, latency on real MIDI or audio hardware, physical Android and Apple devices, authenticated multi-day transfers, real model results and public readiness. |

## Earlier verification and packages · 76c4816

The private Android debug build and static browser preview are on the external SSD under `Developer/Builds/OpenStudio/`. The APK is `Android/76c4816/OpenStudio-Android-pilot-76c4816.apk`. The web archive is `Web/76c4816/OpenStudio-Web-preview-76c4816.zip`. Use the web archive with a secure origin that supports its response headers. The evidence folder is `platform-qa/expressive-787441f/`. The hashes are in `final/hashes`. Later tests and local operator tools leave both client packages unchanged. See the [work log](work-log.md) and private website guide at `8c3ba44`.

| Result | What was checked |
|---|---|
| pass | Portable type check, 716 portable tests and 26 project compatibility tests. The final [browser suite](../../frontend/web/e2e/) passed 452 cases across Chromium, WebKit and Firefox, with seven skips for directory and synthetic microphone fixtures. The [clock simulation](../../frontend/web/hardware/follow.test.ts) varied incoming timing between 90 and 150 BPM for 30 simulated minutes. After the first second the phase error stayed below half a pulse at 24 pulses per quarter. |
| pass | [Four destinations](../../frontend/web/hardware/score.test.ts) kept individual offsets across a speed change. [Five simulated Android writers](../../frontend/web/hardware/usbOutputs.test.ts) handled a lost port, replacement and stale callbacks. [An eight-bar ZIP](../../frontend/web/instruments/mpe.test.ts) retained 1,024 points across 256 notes. The previous portable kernel and new one produced identical bytes on 40,778,640 ordinary sample values. |
| pass | macOS CMake Debug, 4,539 desktop unit tests and 65 desktop browser cases. Unchanged desktop source directories, JS and CSS baseline, and matching packaged UI. The build retained existing chunk-size and CSS source-map warnings. |
| pass | 11 Android host cases. APK signature, alignment, permissions, four ABIs and bundled editor verified. Six lint warnings, zero errors. Android 16 offline emulators covered six cold starts and 71 screens, input and output discovery without instruments, denied microphone access, 7/8 meter with accent recall and a restored local render job. |
| pass | Offline cache, update from `0f30218`, rollback and audio recovery, six simulated provider cases, three managed Drive retention cases and folder recovery. 32 authorization tests, 10 private room tests, three local room browser cases, 77 Python tests, 12 pairing and update tests and four website entry tests. |
| pass | 32-track synthetic capture finished 733,184 frames with no outstanding writes. Chromium, WebKit and Firefox each streamed 43,200,000 frames over 16 tracks. |
| fail | This Mac lacks all three separator checkpoints and runtimes and the DeFormer source pack. The new aggregate check matched the individual reports. No inference ran. |
| diagnostic_only | Simulated phase, device timing, throughput and measured performance. |
| not_asserted | Physical MIDI, drift through external hardware, listening quality, iPhone, iPad and Android hardware, authenticated transfers with live accounts, real model inference and public launch readiness. |

## Device qualification still needed

Use a blank private project and a low monitoring level. Record device, OS, browser or APK revision, interface and route, sample rate, starting cursor and test duration in the work log. Do not record credentials or personal music.

1. Confirm a clean disconnect at idle and during playback. Check the other three instrument assignments, feedback, held notes and Panic. Repeat with the app backgrounded. Confirm importing an archive never reconnects a device.
2. Try transport and pulse-only start. Run a tempo sweep and loop across the project grid. Capture the master clock and output together using an independent measurement device. Measure startup, steady drift, jitter and restart separately. Cut clock and check that both audio and notes stop.
3. Play a chord in each MPE zone, move one note, retrigger and release. Check independent pressure, pitch and brightness through an actual receiver. Compare the saved clip, local sound, ZIP recall and receiver interpretation of the two MIDI export formats.
4. Repeat at three tempos in both speed modes. Test stereo polarity, long notes, percussion, looping, click and separate cue pairs. Record a punch with measured latency, then interrupt the clock during another take. Check the take boundaries, recovery, Undo, Redo and a saved reload. Reimport both MIDI files and inspect member gestures at clip boundaries.
5. Check controller and audio availability separately on each platform. Record unavailable APIs, OS permission behavior and interruption recovery. Leave publishing on hold.

## Earlier verification and packages · 0f30218

On the external SSD, under `Developer/Builds/OpenStudio/`, the private debug APK is `Android/0f30218/OpenStudio-Android-pilot-0f30218.apk`. The static preview is `Web/0f30218/OpenStudio-Web-preview-0f30218.zip`. The evidence directory is `platform-qa/midi-87d93d6`. Check the private file digests in `final/hashes`. The app and website work logs record the branch history. The website preview guide is at `ae954f4`. No public deployment or store submission.

| Result | Evidence |
|---|---|
| pass | Portable type check, 704 portable and 26 project compatibility tests. Browser run passed 446 with seven skips for directory and simulated microphone fixtures. [Hardware cases](../../frontend/web/e2e/hardware.spec.ts) simulate both Web MIDI and packaged USB. [MIDI Learn cases](../../frontend/web/e2e/midi-learn.spec.ts) echo every transmitted value back to the input. |
| pass | macOS CMake Debug, 4,539 desktop tests and 65 desktop browser cases. Desktop JS and CSS matched the baseline, packaged web UI matched the build and desktop source trees were unchanged. Build warnings include existing large chunks and Tailwind source maps. |
| pass | 11 Android host tests. Signed debug APK verified on four ABIs. Android lint had six warnings and zero errors. The Android 16 phone and tablet emulators covered six cold starts and 67 screens with no guest account or microphone permission. Both detected no attached MIDI input or output, inspected audio pairs, retained a 7/8 change with accents 1, 3 and 5 and restored the render job. See `emulator/verified.log` and `emulator/accents.log`. |
| pass | Offline caching, upgrade from `c439e05`, rollback, session and audio recovery. Six simulated direct provider cases, three managed Drive round trips, folder recovery, 32 authorization and three community cases, 75 Python platform and 12 pairing and update tests, four private website entry checks. |
| pass | Synthetic 32-track capture completed 737,664 frames with no pending writes. Chromium, Firefox and WebKit each streamed 43,200,000 frames across 16 tracks. |
| fail | Offline readiness for all three local separator configurations. Missing weights and compatible runtimes. DeFormer additionally needs the pinned inference source. The installed adapter passed discovery. |
| diagnostic_only | Timing, throughput and device simulation measurements. |
| not_asserted | Subjective audio, physical instrument and interface behavior, mobile hardware, Apple installation, actual separator inference, new live provider authorization and release readiness. |
