# Stem results, recovery and replacement

Development checkout reviewed 12 November 2026, after app commit
e989f7af0371e445be88fe5af112bf433fc7d640 plus uncommitted changes. This describes
source behavior, not a released feature or new model/hardware qualification.

## Separate instrument groups with DeFormer

In the development checkout after `b553971`, open **Separate Stems** for an
audio clip and choose **DeFormer**. Choose instrument groups and **Separate
and add tracks**. DeFormer processes the selected source interval. The new
tracks begin at the original clip position and share a single Undo command.
The source remains audible. Solo the new tracks to audition them.

Leave **Processing device** on **Automatic** or choose **CPU** if the graphics
driver is unreliable. Automatic uses CPU on Macs with less than 32 GiB of
unified memory. On Linux with AMD gfx1151, choose **AI → Stem separation →
DeFormer**. If you already have the CPU version, choose **Verify and repair
DeFormer**. Setup installs the ROCm 7.2 packages and checks that the driver
can run a calculation. Automatic uses CPU if this check fails.
Try a short section first. A few seconds of audio can take several minutes
on CPU. Even GPU processing can take time. In a development test on a Radeon
8060S, a 2.5-second stereo selection took 178 seconds on the first run and
92 seconds on the next. Both runs used ROCm 7.2 and produced drums and bass.
These measurements cover the test machine and clip only. Progress updates as
the model processes each window.

[Meta DeFormer](https://huggingface.co/facebook/DeFormer) has a **noncommercial
use only** license. Review the terms in **AI Tools Setup** before downloading.
The retained history and replacement controls below describe BS-RoFormer SW.

## Separate and retain results

Choose **Separate Stems** for an audio clip. In the development checkout
after `b553971`, if the model is missing, choose **Open AI Tools Setup**.
This opens the same window as the top-right **AI** button, with **BS-RoFormer SW**
selected under **Stem separation**. Choose **Install BS-RoFormer SW**.
Close setup when ready to return to the selected clip. Separation reads
local files only. If any files are missing, return to **AI Tools Setup**
for repair.

The development build can read and write mono or stereo PCM WAV files with
SoundFile when FFmpeg is unavailable. This includes 30-second sections.
The section merger and rolling writer use ordinary WAV for stems that fit
the RIFF size limit, reserving RF64 for larger outputs.

Existing BS-RoFormer processing/device,
rolling-buffer, 30-second-section and qualified acceleration choices remain.
Select the wanted stem names and start separation. The input is the audio file
before track FX, with its source interval captured at submission. Render/glue
reverse, speed or clip-transpose edits first. Source/window/take changes retire
the owned request rather than attaching its results to a different clip.

Closing the dialog keeps an owned job running. View > Stem Results & History,
also available from the Command Palette, reopens project requests without
requiring the original clip to be selected. Each request records options,
source identity and placement, requested names, reported backend and result
paths. Results appear in history for preview and explicit insertion; completion
does not automatically add tracks. Up to 64 records / 1 MiB of history are
accepted. Remove request (keep files) is undoable and does not delete audio.

New results use a per-user OpenStudio/StemSeparation workspace, with the worker's
existing uniquely owned output folders. The input directory need not be writable.
Original files and completed outputs are retained; incomplete owned temporary
workspaces may be cleaned after confirmed worker retirement.

## Preview, insert and replace

Preview source interval and each Preview stem button audition the same captured
source offset and duration. Audition is isolated from the arrangement; it does
not synchronize multiple stems or apply automatic loudness matching. Stop
preview or close the dialog to retire that preview owner's route.

Insert selected stems creates new audio tracks at the source clip's timeline
start, with the same source offset and visible length. Every requested file must
be readable and cover that interval; short or incomplete sets are rejected.
Actual file sample rates are used. Clip gain, fades and the combined manual/
crossfade envelope are retained. Track FX, pan, routing and automation are not
copied to the new tracks; these are file-based stems, not a rendered track mix.

Only the source clip is muted. The source track's other clips and mute setting
are retained. The source/stems share a clip group and a named track group; that
track group starts with no linked mixer parameters. Unselected stems remain in
history and can be inserted later, extending that group. Duplicate insertions
of the same named result are blocked.

To replace earlier stems, select a newer result from the same source interval,
then choose an existing set under Destination. Replacement keeps the destination
track and clip IDs, mixer controls, routing, FX, gain and fades. It changes only
the selected stems' files/metadata. Removed, trimmed, moved, transformed, frozen,
locked or pitch-edited destinations are rejected; use their current set or insert
new tracks. Earlier result files stay available.

A complete selected set is one native-confirmed project Undo step. Undo stem
edit / Redo stem edit only operate when the next project command is a stem
operation. A rejected later native step rolls earlier steps back; a failed
rollback exposes the existing project-restore error instead of claiming success.

## Interruptions and durable recovery

Requests use native-confirmed IDs. Cancellation waits for that exact worker to
retire. Lost start/progress replies or rejected cancellation retain uncertain
ownership: use Recheck worker/request or cancel again before starting another
separation. Another job's output is never consumed as this request's result.

Requests and terminal result paths are journaled outside the React dialog. The
native main-window monitor can publish completed paths while the dialog or its
frontend is absent. Late running updates cannot overwrite a completed file set.
Recover stem history reads only the current project's supported stem journals;
the work-recovery dialog can also recover a stem request/result into that project.
Recovery restores history for review, without inserting or restarting work.

Save the project to retain requests, result files and insertion identities.
Unfinished requests reopen as interrupted. Recheck can reconnect to an exact
still-running native request; Restart separation begins a new job using saved
options, not a model-step checkpoint. A missing file leaves the request/journal
available for recheck or recovery. Explicit saving of retained results retires
their recovery reminder; autosave snapshots do not acknowledge unsaved results.

Collect Media and Save Copy/archive workflows include both uninserted stem
results and their source files. Moved collections resolve those paths and rebase
valid source identities. Stale identities stay stale. Identity uses the recorded
path/window/transforms and does not hash externally overwritten source contents.

## Qualification boundary

Deterministic state, timing, ownership, native journal and media-publication checks
are pass/fail gates. No new inference engine or model is introduced here. Live
model/device tests, subjective stem quality, bleed/artifacts, recombination/null
quality, native WebView lifecycle and other platforms remain not_asserted for
this workflow change. Existing separately dated runtime/model qualification is
not replaced by mocked browser replies. Broad performance review remains phase
1–8, after the agreed feature work.
