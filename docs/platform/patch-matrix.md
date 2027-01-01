# Instrument controls and sound design

**Private development · 28 December 2026**. This extends the [portable instrument profiles](instrument-voices.md) on `codex/web-mobile-platform`. The web editor, Android package and Apple web app share the controls. No additional services, downloads or sign-in are required.

## Hear a change before applying it

1. Open **Instruments & drums**. Choose **Synth**, **Kit**, or a Piano or Clean Guitar starter followed by **Tone**.
2. Tap the keyboard or drum icon next to the patch title. **B · Draft** plays the current controls. Switch to **A · Prior** to compare with the pattern as it was before entering the patch editor. Set the preview velocity from 1 to 127. On pitched instruments choose a one-octave keyboard from C1 through C6. Its upper limit is B6.
3. Tap notes or drum pads. These are short auditions with up to four concurrent hits and reserved output headroom. They do not enter notes, update velocity in the pattern, or change the MIDI connection. Use **Loop** with an existing pattern to check held notes, controller changes and longer envelopes. Editing stops a running preview.
4. Choose **Apply synth**, **Apply kit** or **Apply tone** to commit one pattern edit. Undo and redo inside the pattern editor restore the complete patch. **Add track** or **Update track** saves the pattern and its rendered audio through the normal project history. Closing the patch dialog without applying discards draft changes. The [player](../../frontend/web/instruments/player.ts) retires active previews and ignores late completions.

## Reuse a sound

**My sounds** keeps up to 64 named presets for each of Basic Synth, Piano, Clean Guitar and Drums. Type a name and choose **Save sound**. **Load saved sound** replaces the controls in the draft. Apply to commit. Type an existing name to replace or remove it with confirmation. Changing or deleting a library entry leaves project clips and the current draft intact.

The [local bank](../../frontend/web/instruments/patchLibrary.ts) stores controls and the starter, excluding recordings, note events and personal controller IDs. Browser profiles and Android installations have separate libraries. The read, revision check and write share one IndexedDB transaction. If another window changed the library, reload the list before saving. Clearing site or app data deletes it. Use preset files for transfer or backup. Only the chosen patch travels with an editable project or sync.

## Basic Synth matrix

Open **Matrix**. Use **+** to add a route, select the source and destination, then enter an amount between −1 and 1. Choose a numbered slot to inspect it. Toggle **Enabled** to bypass a route while keeping the settings. **Remove route** frees the slot. Up to eight routes can coexist. Contributions add at each destination and clamp to the same signed range before scaling.

| Source | Behavior |
|---|---|
| Velocity and key position | Values follow each strike. Key position rises from C1 to B6. |
| Expression and pitch bend | Use the existing CC11 and signed bend lanes from **MIDI → Edit controllers** or a take. The normal expression and two-semitone bend behavior still applies. |
| Amp envelope and filter envelope | Use the corresponding ADSR controls. Routing the independent filter contour makes those controls available even when the filter itself follows the amp envelope. |
| LFO | The waveform and speed come from **LFO**. A route has its own amount even when the LFO's direct destination is Off. Phase starts at each note. |
| Macros 1–4 | Set each knob's value from 0 to 1 in **Macros**. Assign the same macro to more than one destination, with separate amounts. Values are saved with the patch and stay constant during a note. |

There are 27 destinations. Try **Macro 1 → Cutoff** at 0.5 and **Macro 1 → Resonance** at 0.2. Choose a low-pass filter. Raise Macro 1 gradually, replaying the sound between changes. Pulse width affects the square waveform. Some other targets require a source to be active, such as a routed LFO or independent filter envelope.

The [portable voice](../../frontend/web/instruments/synth/BasicSynth.h) uses the desktop [matrix](../../Source/BuiltInSynthMatrix.h), [oscillators](../../Source/BuiltInSynthOscillators.h) and [modulation and envelope](../../Source/BuiltInSynthModulation.h) helpers. An immutable frame replaces desktop smoothing between live selector edits. Envelope stages and LFO rate use the previous sample's routing result to support self-modulation. The validator counts the maximum possible routed release toward the worker budget. The next strike of that pitch and the pattern end still limit tails.

The mono profile excludes the stereo pan target. Expression, bend and key position occupy portable source slots in place of desktop wheel and pressure controls. There is no MPE, pressure, live macro learning or native instance exchange. Existing matrix-free presets continue to save in version 1. Preset JSON with matrix settings uses version 2. Earlier readers can reject newer files and project recipes. Keep a print for interchange.

## Development log and evidence

- **`e33fe1e`, `e623c84`, `c6d271a`** · Integrated bounded preview strikes, the optional WASM matrix snapshot, the local library, routing controls and patch comparisons. All code changes are in the portable frontend. The desktop headers are read-only dependencies.
- **pass** · Zig 0.14.1 rebuilt the 50,307-byte kernel with zero host imports. Compared the previous kernel at `7162cc1` against 513 legacy voice fixtures and 1,044 editable patches. All 40,778,640 synthetic sample positions matched byte for byte in those unchanged paths.
- **pass** · 140 selected Vitest cases in the instrument, archive and settings suites. [Matrix tests](../../frontend/web/instruments/matrix.test.ts) exercise every source and destination, bypass, amounts, cancellation of opposite routes, held controls, modulation tails, invalid snapshots and preset round trips. [Audition checks](../../frontend/web/instruments/audition.test.ts) use a simulated output context with the actual voice module to verify concurrent strike bounds and late completion after dismissal.
- **pass** · 18 isolated browser cases across Chromium, Firefox and WebKit. [New cases](../../frontend/web/e2e/synth-matrix.spec.ts) include A/B audition, loop and restart, 320-pixel layouts, a short landscape view, stale bank changes, confirmation, Undo, Redo, a preset file and an editable project ZIP. A web type check passed on the integrated patch controls. Vite retained the large chunk warning.
- **Corrections** · The first invalid-selector test held a stale WASM view after a memory growth. Moved rejection ahead of arena growth. The malformed-payload test also needed to build the bad object independently of its valid TypeScript type. Both passed after correction. A subsequent type check during concurrent output work reported an unrelated missing `resumeOutput` import in the effects panel. After the output import was added, the type check and all 140 selected tests passed again.
- Evidence on the external SSD under `Developer/Builds/OpenStudio/platform-qa/meter-7162cc1/instruments` includes the comparison scripts, tests, browser logs and screenshots. **diagnostic_only** · Synthetic signal differences and peak bounds. **not_asserted** · Physical devices, controller response, audible quality, latency, or full native equivalence.
