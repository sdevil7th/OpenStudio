# Portable clip timing

## Using Clip properties

Select one editable audio clip. Open **More edits → Clip properties**, then pick **Position, source offset and length** under **Audio edit**. Timeline position is the clip's start in the project. Source offset is the first frame played from the linked audio. Length determines how much audio plays.

Enter seconds or exact 48 kHz sample frames. Changing units rounds to the nearest frame. Reset restores the fields for the open clip. **Use full source at this position** keeps the current timeline position, resets the offset to zero and selects all available audio. **Apply clip timing** commits one reversible change through the editor's existing save and history path. Trims keep the original media, so the user can extend either edge later.

The [portable dialog](../../frontend/web/ClipProperties.tsx) follows the [desktop clip inspector](../../frontend/src/components/ClipPropertiesPanel.tsx) with a compact timing action. The [timing helper](../../frontend/web/clipTiming.ts) edits a single selected clip and preserves its group, gain, mute, instrument and processing metadata. Adjacent clips may meet exactly. Overlaps on the same track, stale selections, locked clips, desktop prints, empty slices, missing audio and edits beyond the 30-minute session are blocked. A rack print must fit the printed audio and the underlying dry recording at the stored processing offset.

Trims preserve where the original fades occurred. A source offset change at fixed length keeps the fades in clip coordinates. When extending outside the original fade span, select **Move fades to the new edges** to reuse their durations at the new boundaries. The durations must fit in the edited clip.

## Development log

2026-12-28 · Implemented the timing action and full-source recovery in the portable editor. No desktop, hosting or account changes. Corrected a case-sensitive assertion on the first unit run and checked missing-source handling before repeating the suite.

- **pass** — Web TypeScript check, isolated Vite build and 59 focused tests across 10 files, including [timing and ZIP round trips](../../frontend/web/clipTiming.test.ts). Vite reported a large-chunk warning.
- **pass** — 18 browser cases across Chromium, WebKit and Firefox. [Phone and tablet cases](../../frontend/web/e2e/clip-timing.spec.ts) checked exact WAV pulse offsets, source bounds, Undo and Redo, reload, full-source recovery and collision refusal. Existing audio-edit and clip-property cases passed alongside them.
- **not_asserted** — Listening quality and physical phone or tablet behavior. Browsers used simulated viewport sizes.
- Local logs live under `/Volumes/External/Developer/Builds/OpenStudio/platform-qa/parity-053d6a4/clip-times`.
