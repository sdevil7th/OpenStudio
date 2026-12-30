# AI alternatives, takes and project history

Development checkout, reviewed 12 November 2026. These are unshipped changes
after app commit `e989f7af0371e445be88fe5af112bf433fc7d640`.

New [arrangement-aware requests](arrangement-generation.md) retain their captured
cursor/selection/section and musical context inside request parameters. Original
placement, completed journal import and restart reuse those exact boundaries;
changed source, chosen section or opted-in musical map rejects stale placement.
Inpaint placement uses only the selected generated interval as an alternative.
Legacy requests keep their earlier placement contract. Cursor reuse and take
attachment remain explicit separate operations on the full retained candidate.

Open **File / View > AI Alternatives & History…**, the matching palette command,
or **Alternatives & history** in an AI generation dialog. Navigating away from
the generation form does not cancel its application-owned job.

## Retain attempts and compare audio

Each generation records its resolved seed, model/workflow, captured parameters,
destination, source-clip identity where applicable, request identity and status.
Completed output is retained before automatic insertion. Reported backend,
runtime/script/protocol versions, execution mode and generation details are kept
when available. Failure and cancellation remain visible; import failure retains
the completed candidate. Generation still uses the existing one-worker lease and
ordinary automatic placement rules.

Search by name, notes, prompt, model, seed or status. Name and annotate a candidate,
mark it as a favorite, and use the Favorites filter. Assign completed candidates
to **A** and **B**, then choose **Play A** or **Play B**. Only one preview plays
at a time; each starts at the beginning. Shared preview controls provide Stop,
seek and level. They use the existing Media Explorer output audition path,
following master level and bypassing track/master FX. Closing, project loading,
recording, or removing/relinking the auditioned artifact retires the preview.
This is neither synchronized switching nor automatic loudness matching.

The saved request/runtime text is an inspection and copy surface. It records
identifiers and reported settings, rather than proving file authenticity or
checkpoint identity. A saved seed does not promise bit-identical audio across
versions, devices, model variants or execution policies.

## Reuse a candidate

- **Insert candidate at cursor** captures the cursor when clicked. Choose a new
  audio track or an existing editable audio/AI destination. Each explicit
  insertion is independent and may reuse the same candidate. The engine must
  accept the native track and clip before they appear in the project. Failure
  attempts resource rollback and preserves the history artifact.
- **Add to selected clip's takes** attaches a candidate to one unlocked audio
  clip while keeping its active audio. The new take starts at that clip's
  position, uses at most its duration and never stretches audio. Frozen tracks,
  active comps, empty audio items and full take banks are rejected. Open the
  existing Take Lanes & Comping editor to choose passages.
- **Resume original placement** uses the existing generation recovery workflow.
  Its original project, destination and source identity must still match, and an
  already visible import is not duplicated. Variations/inpainting remain on a
  separate track; continuations reuse a clear source tail or create a new track.

**Undo AI edit / Redo AI edit** replay the next AI candidate-detail, removal,
take or audio-insertion command and await native acceptance. They cannot undo an
unrelated workspace edit behind this dialog. Close the window to use ordinary
project-history shortcuts; focused text fields retain their text-editing undo.
Undoing an insertion keeps its candidate in history. Saved candidate-name/notes
fields refresh on replay. Removing a history record is undoable and does not
delete the audio file. New generation attempts, runtime status and recovered
journal evidence form a retained activity log, independently of clip Undo.

## Generate another alternative

**Generate again — same seed** reuses the saved request and records a separate
attempt. A missing/unknown seed disables same-seed replay. **Generate a new-seed
alternative** chooses a different seed while keeping the prior request and
candidate. Requests require an unchanged original source/destination and a
currently supported model/workflow. Otherwise the completed audio can still be
inserted independently. Model setup/readiness and native generation errors use
the existing worker behavior; this feature does not install models.

**Cancel current generation** cancels the owned request and waits for its stop
before releasing the worker. It never sends an unbound cancel to another job.
Cancellation keeps request history, and any already retained artifact remains
available. Late completions cannot insert into a replacement project or changed
source. These controls run one request at a time; they do not add batch sampling.

## Save, reopen and recover

History is part of the ordinary project/recovery document, using an optional
field in the existing project version. Old projects load with empty history.
Use a history-aware build when editing/resaving these projects; older builds
can discard the optional history field even while retaining ordinary clips.
Pending saved attempts reopen as **interrupted** and require an explicit restart;
the app does not pretend to resume a model sampling checkpoint.

**Recover journal entries** merges this project's durable native generation
journals, including completed, failed, cancelled and previously acknowledged
attempts. Current-instance entries and inactive sessions can be read; another
live instance's session is excluded. Candidate names/favorites/notes and already
relocated artifacts are preserved. Unsupported entries are reported and originals
remain on disk. The scan is bounded to 1,000 returned records / 16 MiB, with at
most 10,000 journal directories examined; truncation is reported. Each project
supports 1,000 history records and refuses further generation rather than
silently dropping records.

An explicit successful project save containing a candidate artifact can retire
its separate recovery reminder even when that candidate has no timeline clip.
This acknowledgement retains the journal and audio; it does not erase history.
An autosave/recovery snapshot or failed save cannot acknowledge that work.
Collection acknowledges work only after the complete collected folder is
published; temporary staging/report failures leave reminders intact.

Project Manager inventories candidate-only audio and captured request-source
files. Collection/archive copies them with ordinary media, relative paths resolve
after moving the collected folder, and relinking rebases matching source
identities. Original output-path provenance remains unchanged. Stale source
identities stay stale; unrelated parameter strings are not treated as media.
Missing candidate files remain visible for relinking and do not create phantom
clips. Timeline and take media retain their normal playback/export contract.

Scope limits: this initial workflow has no ranked multi-output generation,
cross-project content index, checkpoint/model hashing, synchronized/loudness-matched
comparison, or destructive replacement. Initial section/context and bounded
placement now follow [arrangement-aware generation](arrangement-generation.md);
[local setup and failure recovery](local-ai-setup.md) now covers item 22's initial
workflow. Live model inference, native WebView
integration, hardware and listening acceptance remain unasserted for this change.
See [qualification](testing.md#ai-alternatives-takes-and-history-november-12-2026).
