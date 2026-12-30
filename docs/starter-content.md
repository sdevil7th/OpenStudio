# Stock sounds and starter sessions

Source-checkout behavior, reviewed 16 November 2026. These are unshipped changes
after app commit `e989f7af0371e445be88fe5af112bf433fc7d640`.

Open **File > Starter Library / Stock Sounds…**, the same Help entry, or the
**Starter Library — Stock Sounds & Sessions** palette command. Search sessions
or sounds by instrument, category, description or key. **Open as new project**
uses the ordinary unsaved-changes Save/Discard/Cancel flow. Stop transport first.
Opening never plays, records, arms tracks or enables monitoring automatically.

| Starter session | Included instruments | Length / tempo |
| --- | --- | --- |
| Pocket electronics | Electronic kit, Round bass, Soft pad, Glass pluck | 8 bars / 120 BPM |
| Keys and strings | Felt sketch, Clean pick, Round bass | 8 bars / 92 BPM |
| Rhythm workshop | Studio kit, Round bass | 4 bars / 100 BPM |

All sessions use 4/4 and C minor. Each of the twelve sounds also opens a separate
four-bar, 100 BPM sketch: Round bass, Soft pad, Glass pluck, Clear lead, Studio
keys, Felt sketch, Bright keys, Clean pick, Muted pulse, Wide chorus, Studio kit
and Electronic kit. The four existing instruments synthesize their sound;
there is no bundled sampled piano, orchestral library or third-party sound pack.

The same sounds appear under **Factory - Starter …** in the instrument editor's
Preset selector, when the instrument is inserted in a track FX chain. Recall,
Save preset, Import/Export and Compare use the existing complete native state
and history paths. Constructors/default sounds and DSP versions are unchanged.
Existing Reverb factory voices and user presets remain available. Saturator was
already part of the free effects suite; the electronics tutorial points to it.

Each sketch has original, editable MIDI with paired note releases, actual stock
instrument FX and complete preset state. No downloaded assets or installed
plugins are needed. Guitar voices use automatic string ownership and drum
voices use GM notes on stereo Main. Notes and tutorial steps travel in Project
Notes; track notes retain the selected factory identity. Saving a project embeds
the instrument snapshots and MIDI, so reopening does not query the factory bank.

Before replacement, the current document is captured with its actual native FX
state and a recovery copy must be written. Failure to prepare a complete voice
or recovery copy aborts before teardown. Native apply failure attempts rollback;
a rollback failure leaves an explicit recovery error. One document Undo restores
the previous session; Redo restores the same saved IDs, MIDI and presets. This
shares the existing template transaction, while saved templates remain track
layouts with no clips. Session history is not a promise of document Undo after
restarting the application.

Ordinary preset recall keeps user files ahead of same-name generated entries.
Starter creation explicitly asks for the authored factory state, so a user file
with the same name cannot change the included arrangement. Generated factory
entries cannot be overwritten; save edited sounds under a new name.

The original MIDI and twelve authored parameter tables are **CC0-1.0**, available
for use and adaptation in commercial music without attribution. See the bundled
[content dedication](../frontend/public/content/starter-content-license.txt).
Application/instrument software and dependencies retain their own licenses.

The November 16 bounded extension adds **Insert into current project**: new
instrument tracks at the stopped playhead with complete factory states and optional
original phrases mapped through the current tempo map. Existing project settings,
tracks and FX are retained; one native-confirmed Undo/Redo covers the insertion.
The **Your audio folders** tab adds local audio indexing/search, favourites/tags,
missing/changed paths and explicit rescan/cancel with restart persistence. Audio
preview stays separate from ordinary Media Explorer import. See
[Library expansion](library-expansion.md) for bounds and failure behavior.
Isolated starter-sound audition, larger packs, sampled instruments and preset
loudness/listening qualification remain follow-ups.
Deterministic output/recall checks do not establish sound quality or hardware
acceptance. See [testing](testing.md#stock-suite-instruments-and-starter-content-november-12-2026).
