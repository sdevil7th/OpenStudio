# Groove exchange

This describes the November 16 development checkout after `e989f7af`.
It adds portable timing/velocity patterns to the existing project groove bank.
**96 kHz/16-sample deadline qualification remains pending.**

## Import, export and capture

Open **Edit > Groove Exchange...** or the same Command Palette action in the
main window. The docked piano roll also offers it in its Transform menu; use the
main window for a detached editor. The library works without a selected clip.

**Import groove…** reads one UTF-8 `.osgroove` document, validates it completely
and adds one project entry with a fresh ID. An existing name gets a numbered
suffix. Import is one Undo; Redo keeps that imported ID. A project holds at most
64 grooves. Import does not replace another project or reference external media.
**Remove project groove** removes only that bank entry, with Undo; exported files
and already applied notes/audio are kept.

**Export groove…** snapshots the selected entry before the Save dialog and asks
before replacing a destination. A checked atomic JSON write reports success or
failure. Export does not change the project. Project/window retirement before
reading or choosing a destination prevents late application; a write already
started may finish. Native picker interaction remains a manual platform check.

Choose a **MIDI clip**, **Groove name**, **Capture grid** and **Pattern steps**,
then **Capture from MIDI clip**. Capture averages timing deviations and velocities
per project grid step. Chord hits in the same step are averaged. Uncaptured timing
steps are straight; uncaptured velocity steps retain each target note's velocity.
The audio-warp editor's existing Capture timing groove remains timing-only.

The stored-pattern diagram displays timing displacements and optional velocity
targets. MIDI preview lists project seconds before/after and velocities for up to
16 visible notes, with total changed/skipped counts. Preview is visual and does
not send live notes, change source data or create Undo entries.

## Apply to MIDI

**Timing strength (%)** moves starts toward the groove target; **Velocity
strength (%)** blends toward a captured velocity. **Swing (%)** adds delay to
alternate straight-grid slots. The combined offset is limited to ±49% of a step.
Grid and pattern phase use project quarter notes from beat zero, integrated
through tempo changes, independently of the capture project's tempo.

**Apply groove to MIDI clip** edits all fully visible paired notes in one clip.
Transport must be stopped and the track/clip editable. Each apply, Undo and Redo
awaits native MIDI schedule acceptance. Failure restores still-owned events,
preserves later metadata and keeps the history position; it resynchronises the
winning current source instead of overwriting a later edit.

Duration, sourceStart/offset/loopOffset, source length and clip bounds stay intact.
Starts clamp inside the existing visible source window so releases do not cross
its end. Notes crossing trim boundaries are left untouched. Short note durations
are preserved. Existing pair IDs, release velocities, channels and note metadata
remain; edited legacy pairs receive stable linked IDs for later edits/Undo.
Controller/CC-lane timestamps are unchanged, including baked channel-expression
messages. Note-attached expression metadata follows its note. This slice does
not infer ownership of shared controller curves between overlapping notes.

The bound is 8,192 events / 4,096 paired notes per clip. A normal source-length
clip with looping enabled is supported; a repeated source phrase must first
become a single pass. Editing one repeated source cannot express different
project-phase timing for every repetition across a tempo change. Zero timing
and velocity strengths are an exact no-op, with no dirty state/history entry.

## Apply to audio anchors

Select an audio clip, then **Use with selected audio anchors…**, or open
**Edit > Audio Warp & Grooves...** directly. That editor also has Import/Export
controls. Choose **Timing groove**, set Strength/Swing and **Quantise markers**
to preview an existing anchor draft; **Apply warp** uses the ordinary renderer
and project Undo. Imported velocities have no audio-anchor meaning.

Source offsets, pinned endpoints, marker order, one-sample spacing and 1/8×–8×
segment bounds remain protected. Zero strength preserves the draft exactly.
The existing source/restore, stale-clip, cancellation and 600-second/1,024-anchor
limits still apply. This adds no new stretching DSP or automatic tempo following.

## Portable format and limits

One file contains one version-1 document, up to 64 KiB including whitespace:

```json
{
  "format": "openstudio-groove",
  "version": 1,
  "name": "Late offbeats",
  "gridBeats": 0.25,
  "offsets": [0, 0.05, 0, 0.05],
  "velocities": [100, 70, null, 80]
}
```

There are 2–64 steps. `gridBeats` is a quarter-note interval between 1/32 and 4,
including triplet fractions; each offset is bounded by 0.49 × gridBeats. Optional
velocity targets must match the step count and contain integers 1–127 or null.
Names contain 1–80 characters. Unknown versions/fields, malformed dimensions,
unsupported values, oversized files, invalid UTF-8 and embedded null bytes are
rejected. Export excludes project IDs, paths and media. Existing project-local
timing-only grooves remain valid and can be exported without velocity data.

Foreign proprietary groove formats, realtime audition, repeated-loop occurrence
editing, detached-window operation and multitrack phase-coherent warping are
outside this slice. Library indexing/expansion is a separate planned slice.
Subjective warp quality, physical MIDI/audio timing, native picker interaction
and installed macOS/Linux behavior remain **not_asserted**. See
[verification](testing.md#groove-exchange-november-16-2026).
