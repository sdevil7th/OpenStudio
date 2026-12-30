# Overlapping clips on web and mobile

**28 December 2026 · Private development branch** `codex/web-mobile-platform`. The portable editor supports up to four simultaneous clips on an individual track. All clips share that track's inserts, sends, automation and output. A layer is a visible row within the channel. A separate mixer strip requires a separate track.

## Place a layer

1. Select the clip and open **More edits → Clip properties**. Under **Audio edit**, choose **Track layers**.
2. Choose **Copy clip** or **Move clip**. Set **Destination track**. Enter a position in seconds or choose **Original start** or **At playhead**. A copy shares source audio and retains its own identity, trim and processing settings. Moving the only clip to a different track removes its previous channel. Move individual members of an edit group only after ungrouping.
3. If the leading edge of one clip crosses the trailing edge of another, **Crossfade with** offers eligible partners. Choose **None · Mix both** to hear both at their existing gains. Select a partner and shape to replace both facing fades across the overlap. Placement and fades commit together. Check the mix level before raising the monitoring volume.
4. Choose **Copy as layer** or **Move as layer**. The destination now accepts overlaps. The affected clip becomes selected. One Undo restores the previous layout, settings and selection. On reload the saved audio and lane arrangement remain available. Undo history belongs to the current editor session.

To allow overlaps before dragging, resizing, pasting or using exact timing, enable **Mixer and recording settings → Channel → Allow clip overlaps**. The same switch is in **Track layers**. New tracks use collision protection by default. The track header shows a layers icon when overlaps are enabled. Select a clip in any row to trim, mute, change its gain or edit its source. Active overlaps prevent turning the switch off until separated.

To split a layer onto an independent channel, choose **Track layers → Layer action → Move to new track → Separate layer**. The new strip starts with a copy of the former mix settings. It sits immediately below the original strip and is independent of its take group. Check the sound after separation. For example, saturation of two combined voices can differ from saturation of each voice separately.

## Crossfades, comping and playback

- On an existing overlap, select the earlier clip and open **Clip properties → Crossfade into**. Select a partner and unlink the incoming shape for different curves on each side. Equal starts, complete containment, a single sample of overlap or a locked partner cannot form this paired edge edit. Fades that still refer to an earlier trim may need resetting first. Moving the clips later keeps the fades on their clip edges. Reapply the pair for a new overlap length.
- The [lane assignment](../../frontend/web/clipLanes.ts) reuses the first free row when a clip ends. The end frame is excluded, so adjoining cuts can occupy one lane. Rows may change after an edit. They have no persistent mixing order. The 32-track and 512-clip project limits are unchanged.
- A [comp playlist](../../frontend/web/shell/playlist.ts) takes every layer in the chosen source interval. An overlapping phrase must still cover the full selected time. Undoable ripple, transient and range edits retain chronological order, source offsets and trimmed fade anchors.
- The worker renders active clip trims, fades, gain and mute before the [mixer](../../frontend/web/mix.ts) applies the channel's nonlinear insert. The pre-fader and post-fader paths use this same dry sum. A selected-clip render omits unselected layers. A track stem includes the channel's combined clips.
- Keep an editable Studio ZIP for layer settings. Earlier readers can reject them. A desktop arrangement carries ordinary clips with their positions, offsets and fades. It does not recreate the portable lane layout or all routing. Private exchanges include the layer permission for selected tracks and new IDs for their trimmed audio. The protected desktop reference cannot be a layer source or destination.

## Development evidence

Changes at `74917ad`, `8ecc456` and `fa6dc90` cover the core, integration, mixer controls and paired placement. The [unit checks](../../frontend/web/layers.test.ts) include nested intervals, invalid settings, protection, placement in either direction, comping, transfer, ZIP and desktop descriptor validation, exact source offsets, and consistency between the live and offline signal paths. The [browser checks](../../frontend/web/e2e/layers.spec.ts) use generated test signals, verify the overlap and paired fades from the exported WAV, reopen a project and check Undo, Redo, extraction and the fifth-layer guard.

- **pass** · TypeScript and the isolated web build, 114 tests across 17 unit suites and 45 focused Chromium, WebKit and Firefox cases. Nine browser cases directly exercise the new layer controls at 320, 390 and 950 CSS pixels. The Vite build retained the existing chunk-size warning.
- **Checks and corrections** · The first new unit run caught an unmatched parenthesis in a test. After that correction the reference test for a paired equal-power placement initially expected symmetric PCM16 scaling. The positive full-scale code is 32,767. Quantizing the combined signal gives 5,792 at the midpoint, the exact value returned by all three engines. Corrected the reference and repeated the full focused set.
- **diagnostic_only** · Synthetic signal, screenshot and meter observations. **not_asserted** · Real-device performance, audio quality, native plug-in host playback or listening. Evidence is on the external SSD under `Developer/Builds/OpenStudio/platform-qa/meter-7162cc1/layers`. The final results are in `units.log` and `ui3.log`. The isolated preview is stopped. No hosted processing, deployment, billing or desktop source changes.
