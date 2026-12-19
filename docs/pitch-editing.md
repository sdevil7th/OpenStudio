# Graphical pitch editing and restoration

Development checkout reviewed 16 November 2026, following app commit
e989f7af0371e445be88fe5af112bf433fc7d640 plus uncommitted changes. This is source
behavior, not a claim about an installed release or listening acceptance.

## Accepted edits and project recall

Open Edit Pitch for an eligible audio clip. Committed note edits share the
project Undo/Redo history. The clip now also stores its accepted note geometry,
pitch curves, analysis coverage and the scale/snap settings used at commit time.
Save the project to retain them across restarts. An unfinished drag is excluded.
Projects without this optional field still load; the project format remains 1.2.0.

Reopening restores accepted notes immediately. Source contour analysis refreshes
without replacing those notes or recreating deleted intervals. Reopening does
not silently start another correction render. If a render was interrupted or
failed, use **Reapply saved pitch edits**. The project retains the last confirmed
playback file until a new native completion is accepted. Pending edits are not
proof that playback already contains them. Analysis failures expose **Retry
pitch analysis**, rather than retrying continuously.

Moving a clip retains its clip-relative edit session. A changed source path,
trim/duration, take, reverse, rate or clip transpose invalidates its source-window
identity. Undo the source change or restore original audio before editing again.
Render/glue reversed, stretched or transposed clips first. Media relinking and
portable collection rebase valid session identities; already-stale sessions stay
stale. Identity does not hash externally overwritten source-file contents.

Sessions are bounded to 4,096 notes, 4,096 coverage ranges, 200,000 curve samples
and 2 MiB per clip. Invalid saved sessions fail project validation before the
current project is retired. An oversized live edit leaves the prior accepted
session intact and asks you to undo the unsupported edit.

## Restore and compare

**Restore original audio** switches to the pre-correction file and its original
trim offset, removes this clip's saved pitch edits, and preserves its timeline
position, duration, gain and fades. It is one project Undo step. Undo restores
the previous corrected file and saved notes; Redo restores the original again.
The native engine must confirm each source switch before history advances.
Missing files leave history in place and display a retryable error. Restoring
does not delete the source or previous uniquely named correction outputs.

The A/B control auditions either the last confirmed corrected file or the
original at its correct source offset. It does not perform automatic loudness
matching. Note editing is blocked while B is active. Return to A to edit; closing
the session, changing the clip or restoring original retires the audition route. The same commands
work in docked and detached views, with the main window retaining authority.

## Scope and separate research

Graphical correction remains monophonic and pitch-only. Stereo clips use a mono
sum for detection while the renderer retains multiple channels. Formant editing
is disabled. Do not infer polyphonic correction from Basic Pitch detection or
Audio to MIDI: PolyResynthesizer::process and soloNote still return empty results.

A usable polyphonic renderer needs separation/recombination that protects
unedited notes and transients, aligned multichannel output, overlapping-note
ownership, cancellation, portable state and qualified reference sessions. The
existing detection output and historical spectral helper files do not establish
those capabilities. This remains research and is not exposed as finished audio
resynthesis. No new production polyphonic engine or dependency is introduced here.
The [November 16 bounded research](polyphonic-pitch-research.md) reviewed previous
attempts and tested one offline ownership prototype. It ends with no production
promotion: synchronous chords lack its required isolated templates, and changing
timbre exposes its limits. The prototype is not an app editing mode.

Restoration in this workflow means returning to pre-pitch audio. Dedicated
denoise, de-click, de-clip and spectral repair require a separate design and
audition corpus; this item does not add those processors. Existing formant and
transition/audio-quality qualification remains open. Deterministic route/state
checks are pass/fail; listening quality is not_asserted until user audition.
