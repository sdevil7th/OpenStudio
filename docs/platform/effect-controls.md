# Clip effects on web, Android and the Apple web app

**Private development, 28 December 2026.** Open an editable clip and select **More edits → Effects, pitch & NAM → FX rack**. Choose a plus button to add an effect and jump to its controls. The pencil returns to an existing effect. Drag a slider or type an exact number. A red field is outside the allowed range or step. Leaving the field restores the last accepted value. Escape restores its value when focused.

| Add | Starting position | What to adjust |
|---|---|---|
| Gate | Before the NAM slot | Use Peak or 18 ms RMS detection. Set the opening threshold, closing hysteresis and hold. Gate range sets the minimum gain. Select Downward expander for ratio and soft knee instead. Detector filters change what triggers the dynamics. They leave the direct signal unfiltered. |
| Saturator | Before the compressor | Choose Tape, Tube, Clip or Foldback. Raise drive to shape the sound. Low cut, tone and output act on the processed signal before mixing with the original. |
| Modulation | Before the delay | Choose Chorus, Flanger or Phaser. Set a sine or triangle wave, rate, depth, signed feedback, voice count, spread and mix. Mono sources stay mono. Each phaser voice contributes two all-pass stages. |
| Limiter | Last | Threshold sets the input level that reaches the ceiling. Lookahead anticipates peaks by up to 20 ms without shifting the clip. Review the largest gain reduction in the render status. Later effects, clip gain, sends and summing can raise peaks again. |

**Signal order & bypass** moves or skips each insert without removing its settings. A rack accepts one of each optional device. **Remove** deletes a device from this draft. **Reset order & bypass** preserves devices. **Reset rack** removes added devices and resets EQ, compressor, delay, reverb and output trim. NAM and cabinet links stay in place.

Use **Render** and compare **Dry** with **Wet**. Applying saves the rendered sound, its source and settings through one undoable edit. **Restore dry** recovers the original and its editable instrument notes. [Saved racks](../../frontend/web/process/README.md#reopen-a-rack), JSON files, project ZIPs and automatic sync carry the optional settings. Existing seven-slot presets retain their original representation. Older portable builds can reject projects with added effects. Desktop transfer plays rendered audio only.

## Processing limits

The [worker](../../frontend/web/process/render.worker.ts) processes the selected span locally at 48 kHz. Printed audio ends at that span. No capture, service, subscription or download is required for the four optional inserts. The controls use the desktop [Gate and Limiter](../../Source/BuiltInEffects.h) and [modulation and saturation](../../Source/BuiltInEffects2.h) families as references. These are portable implementations with distinct algorithms and settings. Native plug-in interchange, real-time operation, external sidechains and native sample parity are outside this workflow.

- [Dynamics](../../frontend/web/process/dynamics.ts) use stereo-linked gain, bounded detector filters and a sample-peak limiter. Limiter timing uses a sliding maximum of upcoming linear gain reductions. It measures samples only. True peak and intersample overs are unmeasured.
- [Saturation and modulation](../../frontend/web/process/colour.ts) use aligned 2× half-band interpolation around the waveshaper, independent stereo state and bounded feedback. Chorus sweeps 7–20 ms and flanger 0.55–4.95 ms at full depth. Phaser sweeps 200–4,000 Hz. Modulation runs at 0.01–20 Hz. Tempo lock, random modulation and preset exchange with the native processors remain separate work.

## Work log

- **pass** · Web TypeScript, isolated web build and 88 unit tests in 14 suites across processing, live monitoring, settings and archives. [New cases](../../frontend/web/process/devices.test.ts) cover exact bypass and old preset representation, invalid settings, ZIP reopen, direct limiter reference comparison at both edges, expansion boundaries, stereo linkage, delay locations, separation and extreme modulation settings. The first TypeScript pass inferred the older fixed rack alone. Explicit typing now includes all optional controls. The build retains its existing chunk-size warning.
- **pass** · 27 browser cases across Chromium, Firefox and WebKit, including [the new phone and tablet tests](../../frontend/web/e2e/optional-rack.spec.ts). The first exact label lookup included select option text. Explicit accessible names resolved the ambiguity. The tests check three modulation modes, 320 px and 740 px viewports, precise entry and cancellation, malformed imports, bypass, preset reload, WAV peak limits, identical rerenders, Undo, Redo and dry recovery.
- **diagnostic_only** · Synthetic levels, limiter gain and waveform comparisons. **not_asserted** · Subjective audio quality, hardware, device performance and live monitoring of these inserts.
- Evidence stays on the external SSD under `Developer/Builds/OpenStudio/platform-qa/routing-ebfafd3/rack`, including `types.log`, `units.log`, `build.log`, `smoke1.log` and `e2e.log`. No publishing, desktop code or billing changes.
