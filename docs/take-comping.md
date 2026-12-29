# Take lanes, playlists and comp bounce

Audio-only cycle capture shares a continuous WAV between passes. Each source
retains its offset and duration through take selection, Undo, project recall
and rendering. Keep source offsets when registering the active clip. Capture
bounds stay fixed until Stop. Mixed MIDI/audio takes use the transport rollover
path. The ordinary-buffer device evidence is in the
[recording review](low-latency-review.md#ordinary-buffer-recording-acceptance-plan).

This guide describes the 0.1.10 source checkout. The historical test results
below apply to the fixtures and builds named in their reports.
**96 kHz/16-sample deadline qualification remains pending.**

## Workflow

Select an audio clip and open **Edit > Take Lanes & Comping...**, Command Palette
or Clip Properties. A source can have up to 128 retained takes and a comp up to
2,048 non-overlapping chosen regions. Swipe across a take or use the keyboard
Take / Start / End / Use range controls. The 0–50 ms handoff, initially 5 ms,
uses the existing composed clip envelopes and source-relative offsets.

If you start recording halfway through a loop, the first pass starts halfway
across its lane. For example, start at 6 seconds in a loop from 4 to 8 seconds.
**Use all** on that first pass replaces only seconds 6–8. The earlier two
seconds of your comp stay in place. Audition and crossfades stop at each
pass's recorded boundaries, even when several passes share a WAV.

New cycle recordings save each delayed pass's position relative to the active
clip. Moving the stack keeps the takes in time with one another. If a pass
extends before the start of the project, only its audio from zero onward is
available there. Splitting a short final pass keeps longer takes on the right
side of the split. Imported takes and older stacks without this timing
information keep their original alignment.

**Show timeline lanes** closes the window and expands that stack beneath its
track. One stack can be expanded per track. Drag on a visible take waveform to
replace only that interval, including at a horizontally scrolled position.
Only viewport-intersecting lanes request/display their waveform window. Track
headers and automation follow the expanded height. **Edit comp / playlists…**
returns to the keyboard editor; the inline and track-header Collapse controls
hide the lanes. Expansion is saved with the project and has an Undo step.

Enter **Playlist name** and choose **Save new playlist**. Each comp can retain
16 uniquely named playlists, with names of 1–80 characters. A playlist stores
regions and crossfade settings against the shared immutable source-bank order,
not copies of the source files. Choosing **Comp playlist** recalls it in one Undo.
Later swipes change the working comp; **Update playlist** explicitly replaces the
selected saved version. **Rename playlist** and **Delete playlist** are undoable
and do not delete audio. Projects, collected audio copies, relinking and track
copies retain the source bank and all playlist choices. Old projects need no
playlist migration and start with their existing working comp.

**Flatten comp** retains the current separate clips and source bank.
**Bounce comp to one file** instead creates a unique stereo 32-bit float WAV
before input/track/master FX, sends and track mixer settings. Clip gain, mute,
source fades and composed comp handoffs are included; the ordinary track chain
then processes the bounced clip once. Stop transport first. A bounce is limited
to 30 minutes, 2,048 pieces, one million gain-envelope points and project rates
44.1/48/88.2/96 kHz. Source files must be mono/stereo and contain the complete
retained ranges. Render speed/pitch/reversed take transforms to audio first.
Bounce covers the editor's displayed Length, including any unchosen gaps.
You can save a playlist and bounce it before your first swipe. The original
clip's fade curves are included in that bounce.

Successful native-confirmed replacement is one Undo/Redo command. The generated
file stays available for Redo. The original stack and playlists remain; a swipe
or playlist recall resumes comping from them, and **Restore original takes**
restores the original stack. A bounced clip starts with unity item gain and no
additional fades, so its already-rendered envelope is not applied twice.

## Protection and limits

Recording, frozen tracks, item/global locks and pending history work block edits.
The bounce participates in shared export ownership. **Cancel bounce**, closing
the editor, changing the project or editing/locking the source prevents late
replacement. A failed native clip publication restores owned state; an output
still referenced by current clips is protected from cleanup. A missing bounced
file can reject Redo while keeping its history position for recovery.

Native rendering uses an isolated worker PlaybackEngine with synchronous offline
source reads and bounded block buffers. It does not open an audio device, stop
the live graph or prepare any plugins. Partial files are staged and retired;
source size/modification checks reject changes during the work. Cancellation is
cooperative between decoder/preparation operations and blocks; it cannot force
an OS or codec read to return. Generated files live in OpenStudio's audio cache;
use project collection for a portable handoff. They are retained audio resources,
not a durable render queue.

Trimming a take stack before opening preserves the retained offsets. If generated
pieces are moved, trimmed or otherwise edited outside comping, the existing
fingerprint protection pauses swipes, playlist replacement and bounce. Keep
those edits as flattened clips, or explicitly restore the original stack; this
slice does not automatically reinterpret arbitrary edits as a new comp map.
Relinking rebases valid fingerprints and preserves playlist source indices.
Duplicating a track keeps the same protections on a comp edited in the timeline.

Automated checks cover region boundaries, handoff envelopes, lifecycle/Undo,
project recall, native cancellation and PCM invariants. The packaged app checks
real swipes, playlist selection, save/reopen, bounce and Undo/Redo. These are
**pass** for the tested fixtures. These earlier fixtures left physical multi-pass recording open. The newer [device capture results](low-latency-review.md#ordinary-buffer-recording-acceptance-plan) verify audio-only cycle takes on one Audient interface. Subjective join quality, mixed MIDI/audio rollover, installed macOS/Linux behavior and live capacity remain open.
No new crossfade DSP, groove/library expansion or deadline qualification is
included. See [dated evidence](testing.md#richer-comping-november-16-2026).
