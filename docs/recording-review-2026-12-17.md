# Recording and input recovery · 17 December 2026

Windows development checkout based on `e989f7af`. The follow-up Debug executable
has SHA-256 `54cef214fb81efb8c44604e53463042cd2d3d57ae48fdacd62db4f6a86bd7317`.
The evidence directory on this workstation is
`E:/OpenStudio-QA/reconnect-20261217`. Keep the hardware take private.
The [manual](USER_MANUAL.md) covers monitoring and recording in sections
4.3–4.4 and USB recovery in sections 5.1–5.2.

## Recording safety follow-up

See the [single-session checklist](recording-hands-on-checklist.md) for the
remaining physical checks. The original kit test below predates the changes
to port identity, held notes, preview contention and monitoring. The latest
tests reuse its private MIDI file and require no new hardware access.

### Defects reproduced and changes tested

- After an empty recording, Delete could remove an older clip or a whole
  track. During a slow Stop, an explicit reselection could be overridden.
  Stop now owns the pending Delete request. A selection change cancels it.
  Empty and partial takes require deliberate reselection. A second Delete
  after discarding a complete take cannot fall through to the old loop.
  Detached Delete also checks its project, target IDs and editor lifetime.
- A successful Save could omit the take. A tab change could retire the
  incoming result. Save and recovery await Stop. Document replacement and
  destructive operations check recording finalization. Failed Save New
  Version retains the existing project path.
- With Ripple All Tracks, deleting four simultaneous three-second items
  moved a cue from 20 to 8 seconds. It now moves to 17 seconds, or remains
  at 20 with ripple off. Cut and Delete use merged intervals and synchronize
  displaced MIDI and audio. Replace at 3–6 seconds keeps the first three
  and last 24 seconds of an editable 30-second clip. A locked clip survives
  in full. The active loop pass sets the boundaries. Undo restores the layout.
- Automatic retains monitor-on-arm. The headphones control can silence
  that arm immediately. Disarm clears the override. Direct blocks software
  return controls, including shortcut and NAM audition paths. Dry meter
  and clipping state no longer substitute playback for unavailable inputs.
- All Inputs checks connected ports on Monitor. After observing like-named
  siblings, reconnect requires the same identifier. Retries respect the
  interval even on repeated requests. Port retirement sends held note and
  pedal releases. Preview processing works on a swapped batch off the intake
  lock. The recording bridge now includes polyphonic and channel pressure,
  program changes and release velocity. Quantization associates pressure with
  the matching channel and key. Import preserves repeated messages, final
  pressure releases and soft strikes at integer velocity 1.
- The wider audit also covered consolidation, freeze, rendering, stem and
  pitch operations, speech, dialogue and rehearsal, detached mixer commands,
  and pending media imports. Relevant operations defer or refuse to start
  during finalization. The active dialogue punch can still attach its take.
  Media Explorer uses the undoable audio import path. Late MIDI imports
  cannot publish into a different project activation. This was a targeted
  lifecycle audit, not exhaustive certification of unrelated features.

### Follow-up evidence

Paths below are relative to the evidence directory. The `regression-fixes`
subdirectory holds the new build, frontend and browser reports.

| Classification | Check | Result |
| --- | --- | --- |
| pass | Frontend | `regression-fixes/all2.log` passed 4,448 tests across 349 suites. `build1.log` includes the notice check, TypeScript and Vite. `debug3.log` completed CMake Debug. `checksums.json` matches all 186 web files and 61 top-level worker and support files. |
| pass | Native offline | `regrsafe2.json` passed 584/584, including 56/56 prepared recording checks. `rtsafe2.json` passed its routing contracts. `safetysafe2/result.json` passed 519/519. Both `regression-fixes/clap-safe2` runs passed 84/84 plus nine related cases. |
| pass | Synthetic pressure | The native driver test made progress during a paused preview. The scheduled playback bytes matched the bridge. The independent decode in `regrsafe1/kit-expression/independent.json` checked seven messages including polyphonic pressure 127 then 0, channel pressure 50 then 0, program 0 and release velocity 71. The final native suite repeated the capture and scheduler assertions. |
| pass | Browser | `regression-fixes/web2.log` passed 53/53 development Chromium cases across recording, meter, device, edit, mixer, render and modal workflows. `packaged.log` passed six packaged Chromium cases including five simulated scales. The website type check, isolated Vite build and three guide routes at 390 and 1440 px passed. |
| pass | Windows WebView2 | `regression-fixes/juce1/ui.json` used the packaged app and JUCE bridge with hardware audio disabled. All three monitor modes, two-track virtual MIDI recording, Stop, Delete, Undo, Redo, missing-input warning and partial-take protection passed. The app exited with code 0. |
| pass | Saved TD-17 file | The same WebView2 run imported the previous hardware file, saved a private project, reopened it and exported the kit at time zero. Each stage retained 44 note-ons, 44 note-offs, 38 CCs and 15 polyphonic pressure releases. An independent Standard MIDI File comparison matched all 141 channel messages by payload and occurrence with zero timestamp difference. See `regression-fixes/midi-roundtrip.json`. |
| fail | Earlier attempts | The original audit in `audit/run3.log` and `frontend/output/stop-audit-dec17/probe.log` records the failures above. The first broad browser run passed 42/53. Three pages reloaded mid-check and eight render tests raced onboarding. The harness now completes onboarding before seeding fixtures. A stale source assertion in `all1.log` missed the new disconnect-release filter. It now checks that filter. The complete reruns passed. |
| diagnostic_only | Scope | Simulated device identity, preview contention and UI geometry tests do not measure physical driver timing. Tiny-buffer deadline diagnostics are separate from routing. The saved file contains only pressure zero, so it cannot demonstrate an audible choke. |
| not_asserted | Hardware and listening | Fresh physical disconnect under held notes, actual identical hardware after relaunch, simultaneous interface audio and MIDI, physical monitoring output, subjective timing, macOS microphone prompts and long-session reliability remain unverified on this revision. |

Projects persist MIDI display names. Requested inputs can remain registered
until explicit close or shutdown. Hardware output and control-surface ports
have separate lifetimes. Older editable clips are not silently reconstructed
from raw recordings. No release or website publication was performed.

## Earlier run

The preceding Debug executable had SHA-256
`ca3afc703cf36bb7fdf5997a1c713dea84b39c114150fac8388cd20e9c50b251`.

- An open MIDI input name could outlive the Windows device handle. The
  native manager now retains requested routes, retires disconnected
  inputs and reopens returning endpoints. It retries visible busy ports
  up to six times, 500 ms apart. Where available, Windows device
  notifications also cover a rapid restart with the same identifier.
  Ambiguous matches stay closed. The selector offers a stopped-transport
  Reconnect action. All Inputs includes available devices on project recall.
- Stop identifies missing armed MIDI takes even when other tracks
  succeeded. Clock and active sensing are excluded from take data.
  New MIDI files use clip-relative ticks at the stored tempo. Previously
  the second JUCE sequence argument added an offset to an existing
  timestamp. Existing files have not been rewritten.
- Stop groups newly recorded timeline clips into one selection. Delete
  targets that selection and Undo restores the group. A Delete during
  finalization waits for a successful take. Empty, failed or superseded
  reads never redirect a queued Delete to a prior selection. After an
  empty take, check the prior selection before pressing Delete again.
  Repeated Stop shares the outstanding request. A new Play or Record
  during finalization gets a brief notice to try again.
- Automatic audio monitoring on arm is the default. Manual uses the
  headphones button. Direct leaves the live mix to the interface.
  Neither changes the raw input tap. The separate track monitor flag
  persists when changing preferences. The preference is local to this
  computer. Its store is separate from the audio driver configuration.

## Evidence and limits

| Classification | Check | Result |
| --- | --- | --- |
| pass | Physical TD-17, `kit2` | One continuous capture through the native MIDI manager, armed track, meter and recorder. Unplug and reconnect required no selector change. An independent Standard MIDI File decoder found 39 note-ons before unplug, 5 after reconnect and 44 note-offs, all on channel 10 at 480 PPQ. Both meter checks passed. |
| pass | Native offline capture, `regrfinal.json` | All 577 checks passed. Includes automatic mono and stereo monitoring, disarm, mute, no double gain, recording at zero and 17.25 s, Manual, Direct, solo meter reset, decoded dry WAVs, named and All Inputs MIDI. Independent decoding found 25 ms note gates in both synthetic files. |
| pass | Native safety and routing | `rtfinal.json` passed. `safetyfinal/result.json` passed 519/519. `midi-final/qualification.json` covers two 84/84 MIDI and CLAP runs and nine related cases. |
| pass | Packaged Windows WebView2, `juce4/ui.json` | Real JUCE bridge in isolated offline mode at 150%. Two armed MIDI tracks received virtual notes 38 and 36. Stop selected both clips. Delete removed both while preserving both armed tracks. Undo restored the same IDs and Redo removed them. A second take warned only about the silent track. The three monitoring choices were confirmed through native readback. Process exited with code 0. |
| pass | Frontend | 4,406 tests across 348 files. Ten Chromium development cases including the two-track synthetic audio Stop/Delete/Undo/Redo flow. Six packaged Chromium cases including [85 panel measurements](modal-sizing-review.md) and preference switching. 186 web files and 61 matching top-level worker files verified by SHA-256. |
| fail | Earlier attempts | `kit1` timed out with no note before the player responded. Early browser runs timed out on first module load or used an ambiguous button locator. The first native UI script looked in the entry module for the store. The corrected script loads the packaged store chunk. One intermediate UI shutdown exceeded the helper wait. The final repeat exited cleanly. |
| diagnostic_only | Timing | The kit probe advances a silent 48 kHz clock on a message loop. The hardware file split at 27.096 s and 73.514 s includes time waiting for the player. It does not measure reconnect latency. The WebView2 virtual notes share a stopped hardware clock and test event flow only. |
| not_asserted | Remaining hardware and listening | Physical speaker output, software monitoring latency, long-session event loss, a rapid same-ID reset, other drivers and live audio plus MIDI together. Hits sent while unplugged cannot be recovered. The physical run preceded the final selector and new-device list event changes. The native reopen and recorder paths were unchanged. |

For another hardware check use Debug with `--midi-reconnect-probe TD-17 --output-dir <new-absolute-directory>`.
Read `status.json` before each step. Strike pads at `play-before`, unplug
at `unplug`, reconnect at `reconnect`, and play again at `play-after`.
The probe closes after the final burst, a ten-minute timeout or a
`stop` file. It opens only the requested MIDI input and no audio driver.
