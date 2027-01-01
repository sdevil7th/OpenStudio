# Pattern editor and MIDI import

## 28 December 2026 · development log

The [instrument guide](../../frontend/web/instruments/README.md) describes the updated controls. This work affects the portable editor only. It introduces no billing dependencies, service accounts, downloads or network requests.

### Editing

- The roll supports touch selection across octaves and pages. Shift, Ctrl or Cmd with a click also toggles individual notes. A group can be moved, copied, transposed, reversed, voiced, resized, adjusted in velocity or removed. Invalid overlaps, lengths and pitches reject the edit as a unit.
- A velocity ramp uses the earliest and latest selected attack times. Chords share the same interpolated value. The velocity slider applies one absolute value to the selection. The numeric adjustment applies an offset to existing values.
- Each complete gesture uses the editor's existing desktop command manager. Undo and redo restore the note data and its selected pitch and step identities. Empty cells in selection mode never place notes.
- The roll marks the project meter and accents from the pattern's first step. Beat accents in the note tools use the same divisions. A bar or beat between sixteenth lines gets no fabricated cell. Pattern duration and phase remain unchanged. Non-4/4 project meters show lengths as 16, 32 or 64 steps. The editor still uses 50–200 BPM, version 1 patterns and up to 128 notes.

### MIDI

- Format 0 and 1 imports read channel sustain at CC64 values 64–127. A lower value or a controller reset ends sustain. A separate control track can drive another part on the same channel. Equal-tick events follow file order.
- A sustained key release ends at the first pedal lift, the next matching attack within the part or the end of the song. The importer keeps the original key release while the file is open so users can switch pedal interpretation off. Channel 10 and one-shot kit playback keep their drum treatment.
- The option affects both song and excerpt import. Validation and export use ordinary note lengths. A long hold crossing a pattern boundary can retrigger in a sequence, and the single excerpt still clips notes to 16 steps. The file format for import and export remains 4/4. Live controller pedals, held-duration capture and realtime overdubbing remain outside this change.

### Evidence

- The isolated Chromium 151, WebKit 26.5 and Firefox 153 runs of `node frontend/web/instruments/midi.smoke.mjs` passed with 320 and 1,024 pixel viewports. The first run exposed an ambiguous pre-existing selector matching both the starter and MIDI sound lists. Scoping the check to the exact MIDI label resolved it. The expanded checks cover pedal opt-out and default handling, multiselect, velocity and ramp, duration, metered guides, keyboard commands, undo, redo, file exchange, multipart import and repeated patterns.
- `node frontend/web/instruments/controller-probe.mjs` passed in those three engines with synthetic ports. In `frontend`, `npm run test:web -- web/instruments/ web/archive.test.ts web/settings.test.ts` passed 72 cases across eight files. The web TypeScript check passed. Logs stay on the external SSD under `platform-qa/priority-5f2508b/instrument-controls`.
- Both browser probes run locally with synthetic data and muted auditions. Physical touch, MIDI hardware, live controller behavior on target devices and audible quality remain unverified.
