# Clip processing

Select an editable clip. Choose an effect and **Render**, compare **Dry** and **Wet**, then **Apply**. A render keeps the selected length, sample rate and channel count. The Studio caller installs it as a separate asset through its ordinary undoable edit. Before Apply, closing or cancelling discards the temporary result. Effect changes invalidate the preview. Each render works on the same input until Apply. NAM, cabinet and FX form one reorderable rack. Pitch correction runs on the dry source before that rack.

- **FX rack** runs three peaking EQ filters, a linked peak compressor, feedback delay, a small Schroeder room and output trim. Add [Gate, Saturator, Modulation or Limiter](../../../docs/platform/effect-controls.md) with the **+** controls. Tap a pencil to return to an added effect. Tails stop at the original boundary.
- **Pitch** estimates stable monophonic notes at 20 ms intervals, approximately 70–1000 Hz. Select a target on the graph or with previous and next. Change its semitone with the minus and plus buttons. **Target offset** sets the shift in cents relative to detection, up to six semitones either way. **Use detected pitch** leaves that note unchanged. Choose **Key** and **Scale**, then **Snap note** or **Snap all notes**. Snapping replaces targets using the original detections. The correction percentage scales all requested shifts before printing. The offline overlap-add algorithm estimates one period per note for fixed shifts and follows a changing period for drift or vibrato edits. It does not model formants or polyphonic voices. Fast vibrato, noise, phase cancellation in stereo, large shifts and note transitions can produce artifacts. Check the render before applying it.
- **NAM** accepts user-supplied legacy standard A1 WaveNet 0.5.0 files, at most 1 MiB, 48 kHz or unspecified. The two ungated Tanh stacks have 16 and 8 channels, kernel size 3, powers-of-two dilations from 1 through 512 and a total of 13,802 finite weights of absolute value up to 64. The second supported offline format is mono LSTM 0.5.4 with an explicit 48 kHz rate, one layer, input size 1, hidden size 3 and 70 bounded weights. A2, other LSTM sizes and nested or slimmable models remain unsupported. Stereo uses two independent instances. The default offline order puts cabinet and FX after the amp. [Live A1 monitoring](../live/nam-performance.md) supports a short mono cabinet after both pass a combined timing check. The dry take stays separate. Use captures you have permission to use. Renderer notices are available in the NAM panel.
- **Cabinet** in the NAM tab accepts a mono or stereo PCM WAV impulse response up to 500 ms and 1 MiB. A mono impulse applies to each channel. A stereo impulse runs independently on left and right, with mono clips using the left channel. Render the cabinet alone, before or after other inserts. The cabinet mix controls the balance between the cabinet input and convolved sound. The convolution ends at the clip boundary.

For an LSTM clip, go to **More edits → Effects, pitch & NAM → NAM → Choose .nam**. A matching file displays **LSTM 1×3** next to its fingerprint. Set drive and trim, render, compare, then apply. The LSTM renderer is offline only. The printed audio can play on another device without the capture. Re-link the identical file to re-render. If a capture fails validation, check its original export settings. Editing model metadata cannot convert an incompatible architecture.

## Edit the pitch contour

1. Choose **More edits → Effects, pitch & NAM → Pitch → Analyze pitch**. Use up to two minutes of an isolated voice or single-note instrument. Analysis starts with the saved dry audio. The amber line shows detection. Blue shows the requested correction. Changing the scale alone leaves the targets untouched.
2. Tap a segment, drag it vertically to tune, or use **Previous note**, **Next note** and the sliders. **Focus note** expands the selected segment. Pick a split point on the graph or use **Split position**. Leave at least 40 ms on both sides of **Split note**. **Join next** combines touching notes within two semitones and keeps the first note's controls.
3. Under **Drift, vibrato and transitions**, reduce slow changes with **Drift correction** and scale faster movement with **Vibrato depth**. The original depth is 100%. **Edge blend** fades the correction into each end of this note for up to 100 ms. **Bypass note** retains its controls. **Reset targets** reanalyzes the dry source and discards draft splits and tuning.
4. Select **Render** to include pitch edits and all active inserts. Compare **Dry** and **Wet**, then **Apply** to save the whole edit as one undoable action. Reopening a print recalls the note controls and clip-local contours. **Remove pitch edits** on the FX rack or NAM tab clears only the pitch draft. Render and apply to keep the other inserts. Saved rack presets exclude per-clip pitch data.

### Draw bends and edit a phrase

**Draw bend** opens a second graph for the selected note. Draw in either direction to add or subtract cents. A stroke fills the points between touch samples. Use **Bend point** and **Bend offset** for keyboard edits. The horizontal center means zero extra bend. **Clear bend** keeps the target and other motion settings. The upper graph combines the requested curve with the detected contour. The final shift is capped at ±600 cents before scaling by **Correction**.

With more than one note, select a starting note and open **Phrase**. Set **Through note** to the last note. Raise or lower the whole selection by one semitone, snap to the chosen key and scale, bypass or reset it. The editor blocks transposition if any target would exceed the limit. Selecting another starting note collapses the range.

Turn on **Loop phrase** for repeating **Dry** and **Wet** previews with up to 100 ms of surrounding audio. A single selected note also works. Render after a pitch change to hear the updated Wet version. Applying processes the clip, including notes outside the preview range.

**Undo pitch** and **Redo pitch** retain up to 40 local steps while the dialog is open. A drawn stroke or a slider drag counts as one edit. On the Pitch tab use Ctrl or Command with Z, and add Shift to redo. **Apply** puts the whole print on the project Undo stack. Save an editable ZIP to preserve the curve and dry audio. Use the same or a newer Studio build to reopen bends. Earlier builds can reject the new field.

## Change the signal order

Open **Signal order & bypass** on the FX rack or NAM tab. Use the arrows to move an insert earlier or later. Select **On** to bypass it while keeping its controls and file links. A bypassed amp or cabinet can be rendered without re-linking its file. Turning it back on requires the original matching file. Only linked amp and cabinet slots appear. Moving one insert leaves any hidden slots in their previous positions. **Reset order & bypass** restores the original order and enables every insert. **Reset rack** removes optional inserts and resets the numeric controls for EQ, compressor, delay, reverb and trim.

Open **Saved racks on this device** to store up to 64 named settings in this browser profile or Android installation. Loading a saved rack replaces the controls in the open editor and clears any pending preview. Replacement and deletion require confirmation. Preset files remain available if local settings storage is unavailable. The local library stays outside project backups. The rack you apply to a clip is included with that clip.

## Reopen a rack

**Apply** in any tab writes ordinary audio for playback and retains the original source, its trim position, any instrument notes, the pitch edits and the rack settings. Use **Listen to print** to compare the previous print, **Dry** to hear the saved source, and **Wet** for the new render. Changes always render from dry to avoid stacking the previous processing again. After a split or trim, a fresh render begins at the selected slice. **Restore dry** removes pitch edits and the entire rack in one undoable action. Both dry and printed files count against project limits.

Use **Save preset** and **Load preset** to move settings between clips. Presets store numeric controls, custom order and bypass choices, and SHA-256 file fingerprints. Re-link the same authorized local .nam and cabinet WAV files after reopening, or remove a link deliberately before loading a different file. Projects and presets never embed the original model weights or impulse files. The last print remains playable without re-linking. Keep your authorized local copies.

Private Studio ZIPs and automatic sync preserve the rack settings, the full original audio, including trimmed regions, and the processed audio. Desktop opens the printed tracks. A separate desktop overdub return includes the rendered clips only. Older Studio builds may reject these new archive fields.

All computation runs in a dedicated worker. The only fetch is the bundled same-origin WASM module. The 48 kHz result is attenuated uniformly if a sample exceeds full scale. The amount is shown before applying it.

See the [rack and pitch development log](../../../docs/platform/rack-parity.md) for compatibility and current verification.

## Local checks

Run from the repository root with existing frontend dependencies. The optional dialog test needs cached Playwright browsers and the same pinned example as the [reactor parity check](../../../engine/probes/nam/README.md).

    (cd frontend && npm run test:web -- web/process/process.test.ts)
    node frontend/web/process/smoke.mjs

The original seven unit checks cover bypass, gain, linked compression, repeat positions, room response, note grouping, identity, bounds, model validation and synthetic WASM execution. The dialog test builds in memory, intercepts requests locally, and verifies a changed, finite render and intact input in all three tabs. During development WebKit failed to read File objects inside the worker. The picker now reads a bounded ArrayBuffer asynchronously, then transfers the bytes for worker-side decoding and validation. Chromium 151 and WebKit 26.5 passed with a 360 × 740 touch viewport after this change. These checks establish processing and interaction invariants only. Audio quality, listening, latency, physical phones and tablets are not asserted.

The additional editable rack tests cover convolution against delayed references across block boundaries, dry/wet and stereo handling, malformed settings, safe dry asset lifetime, ZIP recovery and trimmed instrument restoration. The rack browser test covers save, reload, wrong and right cabinet file selection, re-render, Undo and returning to editable notes on Chromium, Firefox and WebKit. These checks use synthetic sources and make no audible quality claim.
