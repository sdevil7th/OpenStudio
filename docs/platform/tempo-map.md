# Tempo changes in the portable arrangement

28 December 2026 · Development branch `codex/web-mobile-platform`, starting at `de9f3e7`. [Editor instructions](../../frontend/web/metronome/README.md#tempo-map).

## Implementation log

- Compared desktop [marker commands](../../frontend/src/store/actions/markers.ts), [musicalWarpClock](../../frontend/src/utils/audioWarp.ts) and [grid intervals](../../frontend/src/utils/snapToGrid.ts). Tempo markers step immediately while the accumulated beat remains continuous. That first version used one time signature. See the [subsequent time signature editor](../../frontend/web/metronome/README.md#time-signatures). Playback, capture monitoring, practice and printed clicks share one scheduler.
- Added optional `tempoMarkers` in version 2 editable ZIP settings and the local document. Each marker has a stable ID, an integer frame and BPM in tenths. Validation rejects unknown fields, duplicate positions or IDs, invalid rates and markers beyond the 30-minute session. The 256-marker maximum bounds work on a phone. Standalone desktop audio arrangements contain desktop `{id,time,tempo}` values in seconds. Desktop overdub returns preserve their original descriptor. Selected-track collaboration packages still omit project maps and private settings.
- Integrated the tempo history in integer units at 48 kHz. One frame at 0.1 BPM advances by one unit. A quarter note spans 28,800,000 units. Segments record cumulative units at each change. Binary search locates a frame or beat without a running sum in the audio callback. The click scheduler observes the same nearest-sample tie rule as snapping, independently on each side of a loop wrap.
- The tempo lane reports active BPM, groups crowded markers and opens a touch-sized editor. All saves use the existing durable undoable command path. The transport, musical ruler, grid actions and timeline edits use the same map. Insert and ripple actions preserve the active rate at the splice. The ruler only generates lines for a guarded viewport.
- Printed media and local patterns retain their original length. New instrument patterns sample the active rate at the playhead with a 20 BPM minimum. Markers may go as low as 10 BPM. The [mapped transcription update](../../frontend/web/transcribe/README.md) handles changes inside the clip and offers MIDI output below 20 BPM. Tempo ramps and automatic re-stretching of audio remain outside this change.

## Verification

**Pass** · The web typecheck, isolated Vite bundle, 156 unit cases and 44 browser cases across Chromium, Firefox and WebKit passed. Unit coverage includes non-beat markers, six beat denominators, half-sample boundaries, late seeks, loop wraps, click tails, printed PCM, ripple changes, malformed input, portable ZIP restore and desktop descriptor fields. Browser coverage includes 320 px controls, editing and removing markers, Undo, Redo, reload, live BPM during playback, active tempo in new instruments, snapping and ruler labels. The first browser test toggled the musical display off after enabling snap. It now checks that snap already selected that display. The first integration also caught a missing JSX closing brace, corrected before the passing build.

**Not asserted** · Physical microphones, audible transitions, hardware latency, public hosting and native desktop playback. WebKit skipped simulated recording because its current runner has no fake microphone. The existing large-chunk warning appears in the isolated build. No desktop source, hosting or billing changes.

Evidence remains on the external SSD under `Developer/Builds/OpenStudio/platform-qa/editing-de9f3e7/tempo` in `types.log`, `build.log`, `tempo-unit.log`, `tempo-web.log`, `tempo-retake.log` and `tempo-final.log`.
