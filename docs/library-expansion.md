# Local library and current-project insertion (development)

Open **File > Starter Library / Stock Sounds…**, its Help/Command Palette entry,
or **Starter Library…** in Media Explorer. This November 16 development slice
extends the existing twelve sounds and three original MIDI sessions. It is not
advertised as released in a tagged build.

## Your audio folders

Choose **Your audio folders**, **Add folder…**, then **Rescan folders**. Adding a
folder does not start a scan automatically. Discovery indexes WAV, AIFF/AIF,
FLAC, Ogg and MP3 file names, sizes and modification dates without decoding audio.
Duplicate roots and overlapping roots do not duplicate a file path. Identical
audio stored at different paths remains separate; content hashes are not indexed.

Search matches all words across paths and saved tags. Select a file to save up
to eight comma-separated tags of 1–32 characters, toggle its favourite, preview,
or open its folder in Media Explorer for ordinary import. Preview uses the
existing audio player and its level/seek/stop controls. It adds no clips and
never starts the project transport. Closing the library, switching out of this
tab, leaving the page or replacing the project retires its preview owner.

Queried files are checked on a worker: missing files stay listed with their tags;
files whose size/date changed require a rescan before preview. There is no file
watcher: use search/navigation or rescan to refresh availability. Newly added
files appear after rescan. Native decoders may reject an indexed extension or an
unreadable file at preview/import time; indexing is not a decoder qualification.

**Cancel scan** retires unfinished work and keeps the previous published index.
A final atomic save already in progress may complete. Closing this tab cancels
its owned scan. A cancelled scan queued before worker execution cannot restart
after closure. Removing a folder removes only index entries/annotations not
covered by another chosen root; it never deletes media. Cancel first if a scan
is running. Missing indexed paths remain until their covering folder is removed.

The version-1 catalog lives in application data (`OpenStudio/user-library-v1.json`;
on Windows, `%APPDATA%\OpenStudio\user-library-v1.json`). Roots, indexed paths,
favourites and tags survive a normal process restart. They are local to this
computer and are not project contents or project Undo steps. Catalog writes use
checked same-directory atomic replacement. Failed writes retain the old saved
catalog. Malformed/future catalogs fail closed and remain intact: move the file
aside while OpenStudio is closed to start a new catalog. If another process
changes the catalog, reopen OpenStudio to reload it rather than overwrite it.

Bounds: 16 roots, 10,000 retained paths, 50,000 visited filesystem entries per
scan, 16 directory levels, 100 query results per page and a 16 MiB catalog.
Symbolic links are skipped. A scan-limit message means partial discovery; choose
narrower folders. Catalog/index operations run outside UI/audio callbacks.
These bounds do not establish a total app-memory cap or a storage-latency promise.
UNC/network indexes, automatic watching, hash deduplication, user MIDI/preset
indexing and large downloadable sample packs are outside this slice.

## Insert starter sounds or patterns

In **Starter sessions (3)** or **Stock sounds (12)**, select an entry and use
**Insert into current project**. Stop playback and recording first. Insertion
adds one new instrument track per included sound, with its complete factory
state. Keep **Include original MIDI pattern when inserting** checked to add the
authored phrase at the playhead; uncheck it for instruments without clips.

Phrase beats follow the current project tempo map, including changes after the
insertion point. Project tempo, meter, key, notes, range and all existing tracks,
FX and routing are retained. The original phrases are authored in C minor and
are not automatically transposed to another project key. Existing instruments
are never replaced. New tracks are disarmed, monitoring is off, and insertion
does not open live MIDI inputs or start playback. Their names/colours and MIDI
remain editable through normal track/clip commands.

Preparation and publication are one native-confirmed Undo step. Undo removes the
new tracks; Redo reuses their captured states and track/clip/note identities.
An unavailable factory state or rejected native preparation does not publish
partial UI tracks. Project replacement retires pending results and cleans up
owned native tracks. Failed Undo compensates already removed tracks and keeps
the history step retryable. A native cleanup failure is reported and requires
reopening the saved project before playback; this does not qualify arbitrary
vendor/native-engine failures as recoverable.

**Open as new project** retains its existing Save/Discard/Cancel and document
Undo behavior; only this mode adds the learning steps to Project Notes. Content
licensing remains CC0-1.0 for the original MIDI/starting choices; instrument
software retains its own license. Isolated starter-instrument audition is not
added; insert then play when ready, or open a new sketch.

See [verification](testing.md#library-expansion-november-16-2026). User audition,
physical audio/MIDI I/O, actual OS folder-picker interaction and installed
macOS/Linux behavior remain **not_asserted**. **96 kHz/16-sample deadline
qualification remains pending.**
