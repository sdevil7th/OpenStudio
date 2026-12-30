# Durable render queues

Development checkout, November 16, 2026. This extends the existing output presets
and opt-in WAV/MP3/Ogg metadata; it does not change their format allowlists.

## Supported workflow

Stop transport and finish recording finalization, Preview, analysis and other media
jobs. In File > Render, choose source/range, destination, formats and metadata, then
Add to Queue. Capture serializes complete available native FX/instrument state and
project tempo/routing, copies the shared known-media inventory, fixes selections
and expands filenames once. Capture may take time. A failed capture does not add a
job or close the dialog. Unavailable FX and unidentifiable local resources fail closed.

The queue is application-wide on this computer, separate from project files and
independent-tab checkpoints. Edit/close A and activate B: A's job still owns A's
snapshot and copied sources. Open View > Render Queue and choose Render N Jobs.
The existing single native graph is exclusively paused and restored from the
captured document for offline rendering. Editing/playback is unavailable during
this transaction. Before replacement, B gets a checked recovery copy. On success
or failure B's data, path/dirty state, view, executable history and FX identity
aliases are restored. A failed B restore stays silent and blocks saving/playing;
open the retained recovery copy. This is not a second concurrent playback engine.

Each source/range produces one completed float WAV master. Primary/secondary
encodings read that master with independent precision/dither/quality and supported
metadata. Normalization/tail planning remain in the ordinary renderer, before
encoding. Integer quantization is applied once per encoding, after the master;
lossy output uses codec quality and no integer dither. Manual Render's secondary
output retains its existing separate render pass. Nondeterministic vendors can
still differ between separate jobs or a retried unfinished range.

## Recovery and file ownership

New jobs keep the resolved destination folder. If a parent link leads
elsewhere later, restore the original location or recapture the job.
Queue storage and filenames beginning with `.openstudio-render-` are
reserved for internal use. Case variants and paths through different
links to the same destination cannot reserve a second export. Cleanup
checks the captured folder and staging filename before removing a file.
An old checkpoint without a captured folder can leave a temporary file
behind. Keep the export and review the job before removing temporary data.

Native job records atomically retain pending/rendering/done/error/interrupted/
cancelled state, immutable snapshot/media fingerprints, settings, resolved plans
and completed output paths/hashes. OpenStudio never starts recovered jobs by
itself. Retry validates resources and moves an interrupted/error/cancelled job to
pending; then Render runs it. Completed outputs are checked and skipped. An app
binary change requires a newly captured job; retry does not silently accept it.
The captured encoder executable, local plugin binaries/bundle members and known
NAM/IR references are also fingerprinted. Missing or changed dependencies stop work
before graph installation. Source originals may be removed after successful copy.

Cancel job or the progress screen's Cancel queued render requests cooperative
cancellation. Plugin callbacks cannot be forcibly interrupted, so a hung vendor
may delay it. Pending jobs can also be cancelled. Completed exports remain when
later encoding/cancellation fails. Saved-file counts expose their full paths.
Remove/Clear All removes retained vault snapshots/media, never published exports.
An in-use retired directory is retried before admitting more copied media.

Existing destinations are always retained. Conflicts fail before rendering; a
race at final publication also fails without replacement. Move/rename the existing
file or create a new job with another filename. Publication uses an atomic hard
link from a same-directory, uniquely owned temporary file; the initial Windows
path is local NTFS. Unsupported filesystems fail with an explanation. Encoding
staging is journaled before writes. After interruption, a publication-intent hash
can adopt an already completed destination, and only recorded owned staging and
vault work are removed. A failed status write never claims completion. Unreadable
records remain on disk and report an error; the app does not reset a corrupt vault.
This does not promise durability against filesystem/controller power loss.

Production storage is the user's OpenStudio/RenderQueue directory. Review mode
isolates the vault beside its report, leaving the user's queue untouched.

## Bounds and exclusions

- Eight retained jobs; 16 MiB collected project JSON and 4 MiB manifest per job.
- 2 GiB collected media per job, 8 GiB aggregate retained media; up to 10,000
  inventory files. Collection checks capacity before copying and rechecks growth.
- 64 source/ranges and 128 delivered files per job; at most one hour per range;
  at most 2 GiB float scratch master, including declared effect tails.
- Plugin bundle fingerprint: at most 2,048 regular files / 512 MiB; unsafe symlink
  resources and unresolvable plugin identities fail. Up to 12,000 dependencies.

These bound owned payloads, not total disk/heap usage, decoder scratch, sidecar
peaks or all concurrent caches. Destination space, encoder availability and write
failures are checked/reported; no physical disk-full endurance test is implied.

Opaque plugin-owned sample libraries/licences and FX Rack embedded resources
cannot all be inventoried or copied. Warnings require explicit acknowledgement
before execution; known NAM/IR files stay external and must remain unchanged.
No portable plugin installation, automatic replacement/bypass, background playback,
cloud queue, arbitrary job editing or network/removable-media qualification is
provided. Old session-only jobs had no durable snapshot to migrate: create new
jobs; project file/schema compatibility is unchanged.

See [verification](testing.md#durable-render-queues-november-16-2026). User listening,
third-party cold/repeated parity, physical devices/recording and installed macOS/
Linux acceptance remain **not_asserted**. **96 kHz/16-sample deadline qualification
remains pending.**
