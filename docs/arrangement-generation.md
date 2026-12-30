# Arrangement-aware generation (development)

This describes item 21 in the November 12, 2026 working tree after
`e989f7af0371e445be88fe5af112bf433fc7d640`, not a released installer. Existing
ACE-Step / Stable Audio variation, inpaint and continuation workers, request
ownership, native-confirmed insertion and AI history were inspected first.

In an AI track's generation dialog, **Generate for** chooses **Cursor (use
requested duration)**, **Time selection**, or a named **Section** from timeline
regions. Empty, missing and model-oversized ranges are rejected. Track target and
context preferences survive project save/load, model/workflow changes and Undo.
Source generation keeps its existing clip, overlapping edit selection, or clip-end
target. Its context option belongs to the open dialog and the captured request.

**Use arrangement tempo, meter, key and chords** captures the tempo at the target,
tempo changes inside it, the Composition key and overlapping chord regions,
section names, quarter-note beat count and absolute duration. ACE-Step receives
its supported BPM/key/meter fields; Stable Audio and MiniMax receive descriptive
prompt guidance. The original direction remains at the front of the prompt.
The hardware check uses the same scoped duration and musical settings.

ACE's structured context accepts 40–240 BPM, major/minor keys and the currently
exposed 4/4, 3/4, 6/8, 5/4 and 7/8 meters. Unsupported combinations give an
explicit message; disable context or choose another model. Longer requests are
limited to the existing model caps: ACE 600 s, Stable Audio 360 s, MiniMax 300 s.
Short targets request at least the model minimum (10/1/5 s respectively), then
placement trims to the chosen end. MiniMax's length remains a maximum.

Submission freezes the target. Moving the cursor or changing the edit selection
does not retarget a running job. Musical-map changes cancel jobs that opted into
context; moving/removing a chosen section or editing the source invalidates its
request. The busy dialog displays the captured target. History and native request
journals retain that scope; restart and **Resume original placement** reuse it,
reject changed context and preserve failed output as a candidate.

Placement rules:

- Track generation uses the captured cursor or chosen range. Existing overlapping
  audio/MIDI material causes insertion on a new alternative track.
- Variation stays at the source start, bounded to its duration, on an alternative
  track. Inpaint inserts only the selected interval: the generated file's offset
  matches the selection's clip-relative start. The surrounding source is untouched.
- Continuation starts exactly at the captured source end and stops at the
  requested extension boundary. An occupied tail uses a new alternative track.
- No source file is overwritten or deleted. No output is stretched or padded to
  fill a target. Early output remains short; a file ending before the requested
  inpaint offset is retained in history with an insertion error.
- Each insertion is one native-confirmed Undo/Redo command with stable identities.
  Native rejection rolls back newly created resources before publishing a clip.

Compare or mute alternatives before playback; source and alternative tracks can
otherwise play together. Use existing takes/comping to choose passages. Source
conditioning reads the clip's file window before track FX. Render or glue speed,
reverse and nonzero clip-pitch edits first; these transforms are rejected rather
than silently feeding different audio to the model.

This scope does not render a surrounding arrangement mix for conditioning,
guarantee exact musical/model adherence, stretch generated audio to a tempo map,
replace the original destructively, or provide ranked multi-candidate batches.
Model inference, hardware, native WebView and subjective listening acceptance
remain unasserted. See [dated verification](testing.md#arrangement-aware-generation-november-12-2026).
