# Production workflows 27–30 (development)

The December 26, 2026 voice-reference update describes unshipped work after
app commit `b553971df2a1669d7431345806410ca1662b1519`. The November 18 update
covered linked video and speech. Earlier dated entries describe their original scope.
The **View** menu / Command Palette entries open task-named project editors.
The former generic Production Tools caption is retired; use Dialogue & Dubbing,
Speech & Voices, Video & Export, Project Versions & Review or Score Exchange.
Windows native WebView checks exercise linked editing, responsive project
editors, speech insertion and decoded video delivery. Manual audition, physical
speaker-to-display timing, recipient apps and other platforms require separate
checks. See the [dated tests](testing.md).

The November 13 review makes AAF/Production Tools status request-specific. The
last 16 completed native results remain available until app exit even if another
tool starts afterward. Recheck cannot race an outstanding start response. An
expired or unknown request reports an error; inspect its destination before
repeating a write. MusicXML integer fields reject fractional/out-of-range input
instead of truncating it, and locking the project during score preparation
prevents publication. See the [review](low-latency-review.md).

## Dialogue continuation — November 17

P1.1 adds **View > Dialogue & Dubbing…**: speech-SRT import with offset,
characters/language labels, review status/notes, retained takes, acceptance and
one-pass arrangement rehearsal. Take files remain in the vocal-source bank and
travel with project collection/relinking. An accepted take survives new alternatives
and becomes needs-review after script/timing/assignment edits. All document edits
and accepted-take insertion use Undo/Redo. Use an existing recording or the later **Record cue** workflow for native count-in/punch and retained take attachment. See [the bounded contract](video-dubbing-plan.md#p11-implementation-and-bounds).

The P1.2 continuation adds installed-language filtering, stock rate/pitch controls
and measured cue fit. Explicit timing-fit alternatives retain original sources,
parent hashes and provider attribution; adoption/acceptance/insertion remain separate
Undo steps. The bounded renderer scales the whole phrase and its pauses, not
individual words. See [speech controls and limits](speech-synthesis.md).

The preparation continuation adds project spoken-spelling dictionaries, stock voice
suggestions and SSML emphasis/line pauses, reviewed phrase cues and pasted translation
alternatives, and retained sequential 1–16-cue batches with explicit retry/resume.
Generated spoken controls travel with attribution; document edits support Undo.
The November 18 work first exercised English recording alignment, English-to-Spanish
translation and an English directed voice. The current desktop checkout can
align matching English, Spanish and German takes. The optional multilingual
translation pack creates drafts for review. Original VoiceDesign accepts a
saved script and written direction in ten languages. See [speech setup,
provider limits and tested examples](speech-synthesis.md).

## 27 — Speech & Voices

**New cue at cursor** creates a four-second cue bounded by the 24-hour timeline.
Select a cue, edit start/end/text/kind/source, then **Save cue** for one Undo.
Stamp start/end from the playhead or **Seek to cue**. The active-cue display
follows transport. Times are absolute project seconds; moving/stretching audio
does not automatically align or retime cues. Overlaps are allowed.

**Import SRT / LRC** appends up to 2048 cues. SRT preserves millisecond intervals
and multiline text. Plain LRC timestamps/repeated tags end at the next line; the
last line gets four seconds. Offset directives, duplicate starts and unsupported
SRT timing/position directives reject before mutation. **Export SRT** writes all
saved cues. Text files are bounded to 2 MiB; the timed parser accepts 1 MiB.

**Use lyrics on selected AI track** passes saved Lyric text in time order to an
existing model/workflow that exposes a Lyrics field, with one Undo. It does not
start generation or transfer timestamps. Existing song generation remains
model-dependent; generated word alignment is unasserted.

Register an existing vocal recording with name, rights category (own voice,
speaker permission or licensed recording) and nonempty provenance details.
These are user-supplied records, not independent verification of consent.
Link a record to a saved cue, choose a new/existing audio/AI destination and
**Insert saved cue's vocal audio**. The worker probes the source, starts at sample
zero. Speech must fit completely; longer files require an explicit cue extension.
Lyrics retain the shorter cue/file window without stretching/padding.
Native acceptance precedes one Undo/Redo insertion. Changed preparation and
frozen/unavailable targets reject; existing destination FX remain active.
Linked records cannot be removed while cues or retained dialogue takes use them; removal never deletes audio.

### Preview a line with a stock voice

The [speech tools](speech-synthesis.md) below describe unshipped development
work after `b553971`. On Windows, Mac or Linux, open **AI Tools Setup →
Stock voices → Offline stock voices**. Use **Choose stock voice folder** to
select the drive. Confirm the download of about 10 MB from PyPI and choose
**Install stock voices**. eSpeak NG needs 64-bit Python 3.10 or later and
64 MiB free. Once installed, it works offline without a microphone.

Save a cue, select Studio A or Studio B for its language, adjust the rate
and generate a preview. Use the result on its original cue or keep it as a
synthetic vocal source. Extend the cue if the full take will not fit.
The local request history survives restart. **Hide from speech history** clears a
slot while keeping the recording and request details available to saved projects
and Undo on this computer. Earlier Microsoft voice assignments keep their
original identity. Choose a current voice explicitly to generate a new take.

### Use a saved voice across dialogue cues

In the development checkout, the experimental Qwen3-TTS 0.6B CPU provider
targets Windows x64, Apple silicon and Linux x86-64. Choose **AI** at the top right and
select **Qwen3-TTS** in **AI Tools Setup**. Use **Install to…** before
the initial setup to choose the drive. See [platform requirements and
recording steps](speech-synthesis.md#experimental-local-voice-cloning).
For Hindi or Bengali, install **IndicF5** with 64-bit Python 3.10 or 3.11,
Hugging Face model access and a local sign-in. Verify the exact reference
words before generating. **BanglaBox** reads Bengali without a transcript.
Both packs support CPU and offer NVIDIA CUDA where available.

Use **Add my voice** for one permitted 3–15 second excerpt. In **Dub to
picture**, choose the reference in **Voice library**. Use **This line** for a
single cue or **Use for character** for a speaker's other lines. Choose
**Generate speech** and review each take against picture. Qwen accepts ten
output languages, up to 160 characters per line and complete readings under
20 seconds. A cue must have room for the entire selected take.

The private reference, permission record and optional transcript stay encrypted
for the original account. Windows uses DPAPI, Mac uses the login keychain and
Linux needs libsecret and an unlocked default Secret Service keyring. Keep
the original recording and key available for future synthesis. Collected
projects carry the adopted audio and its attribution. They exclude the private
reference. Deleting a reference leaves accepted takes intact. Listen for
mispronunciations, missing words and changes in speaker before delivery.

### Draft and time dialogue

The Qwen environment supports separate downloads on the same three platforms.
Use **Design a new voice** in **Direct line** for an original performance.
Use **Check local transcription** for an editable English reference draft.
For English, Spanish or German picture audio, **Draft cues from picture**
proposes lines. Correct the speaker, wording and timing before importing.
**Word timing** can then align a saved script to a matching take.
In **Reviewed translation alternative**, choose the compact English-to-Spanish
model or multilingual M2M100. Choose **Translation setup in AI Tools** to install
the selected pack. Close setup to return to the same cue and language, then
draft and review the translation before using it for another take.

## 28 — Project Versions & Review

**Create media-inclusive version** captures strict project/plugin state and known
media into an immutable local version. Concurrent edits/project replacement
during capture reject. The active document, Save path and sources stay intact.
Retrying the same identity returns the retained version without replacement.
Limits: 64 retained versions, 16 MiB serialized project JSON; media copies may be
large. Opaque plugin resources, binaries and NAM/IR assets transfer separately.
No automatic pruning is performed. Incomplete metadata writes are not listed;
a complete collected copy can remain after a metadata-publication failure.

**Refresh versions**, select an entry and **Compare with current project**.
Comparison covers complete serialized fields and summarizes added/removed tracks,
changed track fields and audio/MIDI clip counts. Collected media paths can differ.
It compares documents, not audio. Acknowledge review before restoring.

Restore checks known media, writes recovery before teardown and uses the existing
guarded loader. It preserves project identity/current Save path, marks the session
modified and owns both complete snapshots for one Undo/Redo. Native failure rolls
back; failed rollback blocks Save/editing and retains recovery. Foreign project
versions reject. Missing external resources can prevent restore.

**Collect portable copy of version** writes a new folder through Project Manager.
Transfer the entire project/media/report folder plus separate plugin dependencies.
The app does not upload it.

Comments retain author, text, playhead position, open/resolved status and base
version identity. Export **.osreview**, transfer through your chosen file service,
then **Review incoming comments** in the matching project. Base mismatch and
conflicting IDs are shown. Choose **Keep my existing comment** or **Use incoming
comment/status**, then merge with one Undo. Unchanged IDs deduplicate; status
changes are undoable. Limits: 1024 comments, 8000 characters per comment and bounded
file size. Review files contain comments/IDs, not a project or audio.

This provides asynchronous portable review. Realtime co-editing, accounts,
presence and automatic track/clip/plugin merges require a production collaboration service.
The separate [November 17 local placement-session prototype](realtime-collaboration.md)
provides a two-member marker/audio-placement board in this panel, with explicit
reviewed stopped-project application and local Undo/Redo. It owns a localhost TLS
service, encrypted credentials/queues, role/revocation controls and explicit WAV
sharing. It is not cross-machine co-editing or live audio; full service operations
and separate-user/network qualification remain held.

## 29 — Score Exchange

Select MIDI/instrument tracks and **Export MusicXML**. Uncompressed MusicXML 4.0
score-partwise output includes concert-pitch notes, rests, voices, cross-measure
ties, base meter and tempo directions. It uses visible trims/loops and enabled
MIDI effects, excludes muted material, rounds to 1/960 quarter note and retains
absolute project positioning. Limits: 32 parts, 8192 notes, 16 simultaneous voices
per part, 256 export measures and 2 MiB XML. Each part declares its first channel.

Baked keyswitches remain pitched notes: review/remove them before notation export.
CC, expression, lyric assignment, symbolic plugin/articulation maps and engraving
are omitted. **Open Articulation Maps** returns to the existing composition editor;
assign maps/bake controllers there and use MIDI export for instrument performance.

**Review MusicXML import** supports divisions, concert pitches, rests, chords,
backup/forward voices, pickups, contiguous ties, per-part MIDI channel and
quarter-note sound-tempo directions. Repeats/endings/navigation, transpose,
grace/cue/unpitched notes, fractional MIDI pitches, changing meters, unresolved
ties and oversized structures reject before changing the project. External
DOCTYPE is stripped without resolution; internal entities/deep XML reject.
Missing sound tempo defaults to 120 BPM.

The preview shows pitch/timing references, MIDI labels and duration lines across
up to four responsive measures, at most 256 visible notes. It is not engraving/printing.
Review/import converts source beats through its own tempo map to ordinary MIDI
seconds and appends tracks with stable-ID native-confirmed Undo/Redo. Assign
instruments/hardware afterward.

Project tempo/meter remain by default. Explicit **Replace project tempo/meter with
score map** requires offset zero and replaces the map in the same Undo command.
Existing clips retain absolute times. Native MIDI/map rejection rolls back.
MXL, score-timewise, polymeter, engraving and expressive notation remain outside
this subset; notation-app and instrument-library interoperability are unasserted.
The implementation follows W3C [duration](https://www.w3.org/2021/06/musicxml40/musicxml-reference/elements/duration/)
and [tempo semantics](https://www.w3.org/2021/06/musicxml40/musicxml-reference/elements/sound/).

## 30 — Video & Export

In the current development checkout, choose **View → Video & Export → Import
linked video** for a movie up to 8 GiB and one hour. Its picture and source
audio share timing. The timeline shows the first and last source frames when
the clip is wide enough. **Export video** combines the linked picture with
the project mix. A compatible whole source can be copied to MP4 for up to one
hour. Edited SDR delivery supports up to 30 minutes at Full HD and up to 60
fps. Above Full HD, the limit is 60 seconds at up to 30 fps and 3840 × 2160
in either orientation. On all desktops OpenStudio offers H.264/AAC if the selected
FFmpeg includes a supported [encoder](ffmpeg-runtime.md#edited-h264-in-the-development-checkout).
See the [project editors in the user manual](USER_MANUAL.md#21-production-tools-development) for the other
codecs, HDR10 copy requirements, stems and disk-space requirements.

**November 17 P0.2 continuation:** imported videos now show a picture header and
an adjacent linked-audio header using the ordinary track styling. One canonical
interval links both rows. Stopped timeline body drags, picture-edge trims, the
split tool/command and Delete route through native-confirmed linked Undo. Audio
body/header Delete preserves picture, removes only source-audio contributions
and hides an empty audio row; Undo/Restore restores it. Picture crop stores
normalized edges without changing audio/timing, including split and project/media
recall. Linked preview retains a worker decoder, samples native transport time,
steps source frames while stopped and presents up to 30 fps at 640×360. Two
viewers / 16 frames each are bounded; hidden/closed/idle decoders retire. Slow
decode may hold a frame. See the [dubbing contract](video-dubbing-plan.md#p02-implementation-and-bounds)
for the original scope and physical/platform limitations. The later pinned
Windows runtime bundles FFmpeg and FFprobe. P0.3 exports edited linked picture with the DAW master mix,
conservative unchanged-picture MP4 copies, optional stems and SRT sidecars.
See the [export contract](video-dubbing-plan.md#p03-implementation-and-bounds) for
codec, timing, staging/cancel and acceptance limits. The legacy reference below
remains separate and is not included in linked video exports.

**Link video reference** inspects a local movie off the message/audio threads.
Path, dimensions, duration, nominal FPS and timeline offset persist with Undo and
portable media traversal. Linking extracts no adjacent audio. Source time equals
playhead minus saved offset. The preview keeps one decode in flight, ignores stale
project/file/seek replies, clears outside the interval and preserves aspect ratio.
**View > Video Window** floats the same reference.

The independent reference provides a silent preview at up to four reference
frames/second and can lag. Import the movie as linked video for the
transport-following monitor and video delivery. Independent-reference bounds
are 24 hours, 1–240 nominal FPS, 16384-pixel source dimensions,
decoded pictures within 640×360. Hiding/closing stops the request loop; an already
started bounded decode retires in the background. Network protocols are blocked.
**Timecode / Sync Settings** opens existing MIDI clock/MTC controls; physical sync
and LTC output remain unqualified/stubbed.

**Analyze full audio file** inspects an existing 1–8-channel decoded export up to
two hours, using FFmpeg loudnorm input statistics over the complete file. It does
not use the older ten-minute-capped analyzer as a delivery gate. Results include
integrated loudness, true peak, range, duration, channels, rate, decoder bit depth,
available metadata, method and source SHA-256. No processed audio is written.
Failed/changed/timed-out or undefined/silent measurements cannot claim a match.

Set the recipient's target and peak ceiling. The report gives requested linear
gain and peak-limited gain, explaining when dynamics processing is needed. It does
not normalize, limit or certify an export. Process/render normally, then inspect
the actual delivered file. Defaults −23 LUFS / −1 dBTP follow
[EBU R128](https://tech.ebu.ch/publications/r128) and
[Tech 3343](https://tech.ebu.ch/docs/tech/tech3343.pdf); recipient requirements prevail.
The measurement uses [FFmpeg loudnorm](https://www.ffmpeg.org/ffmpeg-filters.html#loudnorm).

Declare a reviewed mono/stereo/5.1/7.1 layout. The UI flags channel-count mismatch;
matching counts do not verify speaker order, routing, LFE or object metadata.
**Save delivery report** exports measurement identity, targets, declared layout
and gain advice, with compliance marked not_asserted. Speaker calibration,
hardware, Atmos/ADM/object authoring and immersive delivery remain separate
milestones; labels do not qualify the existing layout/VBAP code.

## Shared contracts

Production data is optional within the existing project format; old projects
initialize empty data without a project-schema bump. Voice/video paths join
frontend/native collection and relinking. Review metadata stays local unless
explicitly exported.

Long tasks use owned client request identities with cancel/recheck and bounded
output. Lost replies retain ownership; closing a window does not cancel. A
published version/file survives a cancellation race. Media copying can take time
to retire; cancellation before metadata publication discards only its owned new
copy. Text writes publish through same-directory temporary files. Video frames
use a serialized background pool with bounded owned child lifetime.

Deterministic checks do not establish listening, alignment, standards
certification, recipient-app parity or platform acceptance. The broad phase 1–8
review/performance work remains separate.
