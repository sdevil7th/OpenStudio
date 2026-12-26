# One recording check with Sourav

Use one disposable project and one short performance. Allow about 10–15 minutes after connecting the instruments. The operator handles OpenStudio, logging, project copies, exports and resetting the test preferences. The player only needs to perform, reconnect the kit once and listen. Leave the live project closed.

## Setup

- [ ] Start the development build with `python build.py dev --run`. Note the original monitoring mode, interface settings and levels. Use headphones and turn speakers down before enabling any open microphone. Keep the existing Audient buffer unchanged.
- [ ] Verify the Audient at 48 kHz, optical expansion and five active inputs. Use guitar on 1 and bass on 2 through NAM Rack, stereo drums on 3–4 and a dry vocal on 5. Add a MIDI track with a drum instrument and map the TD‑17 on channel 10. Keep its instrument output separate from the kit's hardware audio when comparing them.
- [ ] Use Normal recording, ripple off and a nonzero start time. Save under a new name. Confirm that no direct mix is doubling the software returns.

## What the player does

| Done | Action | What to check together |
| --- | --- | --- |
| ☐ | Play a few soft and hard hits before arming, then after arming. | With MIDI Monitor on and All Inputs selected, the already connected kit plays. On the named TD‑17 input, the armed MIDI meter follows the hits. Check both rim and pad. |
| ☐ | Play guitar and bass one at a time, then together. | Automatic monitoring starts with arm. The headphones button cuts the software return immediately while the track stays armed. A second click restores it. Disarm stops it, and rearming restores the default. Compare sound and delay through NAM. |
| ☐ | Play a short phrase while the operator compares Manual and Direct. | Manual lets only the chosen tracks through the DAW. Direct leaves live mixing to the interface. Existing clips play in both modes. Listen for doubled sound, missing returns or unexpected gain. |
| ☐ | Record one short pass with the instruments and vocal. Strike a cymbal, let it ring, then strike and choke it. | Confirm five correctly mapped inputs, both stereo sides, working dry meters and the MIDI take. Listen for gaps, clicks and timing problems. |
| ☐ | During a separate MIDI-only take in the same project, play a few notes. Unplug only the TD‑17 USB cable, reconnect once, and play again after the port returns. | The input reopens without reselecting it. Notes and meter activity resume. No note or pedal should stay latched. A sustained key or pedal can be checked here if available. Hits while unplugged cannot be recovered. |
| ☐ | Listen to playback, then to the reopened project and imported MIDI export. | Compare the quiet hits, cymbal choke and timing with the live performance using the same drum instrument. Note which passage differs, if any. |

## Operator checks during that session

- [ ] Save immediately after Stop. Confirm the new clips in the saved project. Verify Delete removes the take as one group, Undo restores it, and Redo removes it. Undo again before saving.
- [ ] Run a silent MIDI-only take. Confirm the warning and that Delete leaves the old clips and track intact. Check the detached mixer and track header agree.
- [ ] Decode the saved and exported files. Compare note pairs, CC, channel, pressure values and timing. A choke requires nonzero pressure from the kit and an instrument mapping that responds. The previous TD‑17 file had only zero pressure values.
- [ ] Note the actual buffer, driver counters and any audible click or delay. This short session cannot establish long-run zero misses.
- [ ] Restore the original preferences, close the test project and release devices. Keep all recordings private.

## Only if extra equipment is already available

- [ ] Two same-model MIDI controllers can verify physical port identity after USB renumbering. A single TD‑17 cannot prove that case.
- [ ] A Mac with microphone access awaiting approval can verify the permission prompt and cancellation path. Leave existing privacy settings untouched.

Record each result as `pass`, `fail`, `diagnostic_only` or `not_asserted`. Listening remains separate from event counts and meter readings.
