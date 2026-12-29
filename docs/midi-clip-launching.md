# MIDI clip launching (November 16 development checkout)

Open **View > Clip Launcher (Session View)**. This bounded extension retains the
audio launcher and adds MIDI loop/one-shot sources for existing MIDI/instrument
tracks. It does not create instruments or open MIDI devices automatically.

## Load and launch

1. Create or choose a MIDI/instrument track with the desired instrument/FX. The
   Starter Library can create a stock-instrument track and phrase.
2. Select its arrangement MIDI clip, add a launcher lane and choose **Copy selected
   arrangement clip**. Choose that lane's MIDI/instrument destination. A lane
   holds audio or MIDI sources; clear/replace its sources to change kinds.
3. Choose **Loop** or **One shot**, then launch a slot or scene. Quarter/half-bar
   and 1/2/4-bar requests use the existing project meter/tempo map; Immediate
   starts at the next native processing opportunity. Empty scene cells stop lanes.
4. **Stop lane** is quantised; **Stop all / arrangement** is immediate. Closing
   the panel keeps playback running. Slot edits/reassignment stop current sources
   during preparation. Wait for native ready/error feedback before launching.

Copying creates an independent, project-saved snapshot of the visible source
window and materialised source loops. Trim history is retained for native chase
of notes, pedals, banks/programs, pitch, channel pressure, poly pressure and
RPN/NRPN state. Timing is stored in quarter-note beats using the source-time
tempo map; playback follows the destination project's current tempo map. Live
tempo edits during ordinary launching preserve the current position in the phrase.
The original arrangement clip and instrument state are not changed.

The existing deterministic chance/mute/velocity projection and source inline
MIDI modifiers are baked into that snapshot. Later edits to the original phrase
or inline modifiers do not alter it; copy again to update. Destination MIDI
automation, instrument and native MIDI/audio FX still process the launched
stream. A destination's separate inline MIDI modifiers are not applied a second
time to the snapshot. Ordinary arrangement/live MIDI remains alongside it.

MIDI positions display **beats**; audio positions remain seconds. Audio slots
retain source-speed playback, their existing modes/follows and media relinking.
A separate [experimental one-slot audio stretch prototype](realtime-launcher-stretching.md)
has narrower opt-in bounds; MIDI launching is unchanged.
MIDI slots have no external audio path and need no file relinking. Old audio-only
projects remain compatible. Save/load restores slot data and destination IDs,
without restarting playback or restoring an unfinished capture.

## Note ownership and cleanup

The launcher and ordinary arrangement/live input keep separate key and
sustain/sostenuto leases. Stops, replacement, transport stop, seek/arrangement-loop
wrap, static mute/solo suppression and processing overflow retire launcher-owned
keys/pedals. A failed nonblocking launcher lease releases its MIDI owner; a later
clock discontinuity stops that performance. Device stop/restart stops the performance
and resets prepared processing state. Physical device-loss acceptance is separate.

MIDI 1 has no independent voice identity for equal channel/key pairs. Shared keys
remain held until both owners release; deferred Note Off messages then drain.
Pedals combine both owners, so voices follow their shared pedal state. Channel-wide
cleanup is scoped while the other owner still has keys/pedals.
Reset Controllers releases the owner's pedals while preserving held keys;
unmatched releases from the other stream cannot cut a launcher-held key.
Other shared-channel
controllers, pitch and program changes can affect both streams. Separate channels
or tracks when independent expression is needed; this is not native note-ID/MPE
voice isolation. Existing ordinary System/SysEx bytes remain outside key ownership.

## Capture into the arrangement

Choose **Capture performance**, perform, then **Finish capture / stop clips** and
**Insert captured arrangement**. Starting capture during a MIDI source chases its
current notes/controllers, including released keys still held by a pedal.
Musical positions are materialised using the take's retained tempo map. A tempo
map/base-tempo edit while capturing a MIDI-enabled grid invalidates the take;
discard and capture again. Existing tempo changes encountered during playback work.

MIDI capture adds ordinary MIDI clips alongside existing arrangement MIDI, matching
live coexistence. Audio capture retains its existing replacement of performed
ranges and protection for comp/warp/locked material. Mixed insertion has one
native-confirmed Undo/Redo. Captured MIDI retains same-sample releases and adds
one final sample for closing controller events. The take is retained if publication
fails; failed Undo/Redo remains retryable with compensation. Project replacement
rejects stale reads/publications. Insert before project replacement/export: live
sources and uncommitted capture are excluded from offline export and are session-only.

## Bounds and remaining scope

The grid retains 32 lanes, 32 scenes, 256 populated slots and 4,096 capture
intervals. MIDI snapshots allow 8,192 projected events per slot, including trim
history, and 65,536 source events per grid. Very large hidden loop/trim histories
are rejected before expansion; materialise a shorter phrase first. MIDI length
is bounded to 65,536 quarter-note beats, with source windows up to four hours.
There is an 8,000-event lane/block limit, 8,192 combined-event track/block limit,
2,048 unreleased note leases per track and 65,536 materialised capture-event limit.
Overflow reports an error and releases owned notes; an invalid MIDI take cannot
be inserted as a silently truncated performance. These are capacity bounds, not
audio-deadline guarantees or a total heap cap.

Gate/legato, toggle/follow actions for MIDI, probabilistic follows, native note-ID
expression, production multi-slot/other-rate audio stretching and wider
instrument/sample content remain separate slices. See [verification](testing.md#midi-clip-launching-november-16-2026).
Subjective sound, third-party instruments, physical MIDI/audio interfaces and
installed macOS/Linux acceptance remain **not_asserted**. **96 kHz/16-sample
deadline qualification remains pending.**
