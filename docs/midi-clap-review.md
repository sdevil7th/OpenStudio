# MIDI and CLAP timing, routing, cleanup, state and offline review

Roadmap item 4, reviewed 13 November 2026 in the unshipped working tree after
`e989f7af0371e445be88fe5af112bf433fc7d640`. This review follows the existing
MIDI scheduler, input/output queues, track routing, CLAP wrapper and render
preparation/restoration. It does not qualify physical MIDI timing or a vendor's
plugin, GUI, instrument library or audio quality.

## Existing implementation retained

The [December 17 recording review](recording-review-2026-12-17.md)
supersedes the November review for USB input reconnection, newly
recorded MIDI file timing, empty takes and selection after Stop.

Scheduled clips already use a chronological event index, prepared note lifetimes,
stable equal-time ordering and controller/note chasing. Existing tests cover
overlapping same-key notes, sustain/sostenuto history, RPN/NRPN, expression and
hardware-output queue recovery. These are retained capabilities rather than new
features. Audio sends are not MIDI sends; this review does not add track-to-track
MIDI routing or a multi-port MIDI patch bay.

The hardware input route filters by the selected device name and MIDI channel.
Instrument tracks accept live input; ordinary MIDI tracks require monitoring.
Input activity metering and armed recording have separate eligibility checks.
The hardware sender keeps OS calls off the audio callback and has a bounded
queue with channel cleanup after overflow. Its deadlines and driver jitter
remain hardware qualification work.

## Findings and targeted changes

| Finding | Work and reason |
| --- | --- |
| Flooring a relative event-time difference could place the same event one sample early under a different block partition. | Quantize scheduled events and seek/chase boundaries to the same absolute sample clock. Verify note edges at 44.1, 48 and 96 kHz with different live/offline block partitions and a fractional-sample seek boundary. |
| The CLAP wrapper always declared MIDI input/output and sent to port zero. | Discover advertised note ports and select the first compatible MIDI 1/MPE input and output. No note extension means no MIDI capability. Native-note-only input and MIDI 2 are not misreported as MIDI 1 support. |
| CLAP output was appended to its input, duplicating an echo and defeating MIDI filters. | An output-capable plugin owns the resulting stream, including an empty result. Plugins without a MIDI output retain the existing downstream input stream. Actual short-message lengths and bounded SysEx bytes/offsets are preserved. |
| Invalid output times, ports and native note addresses were clamped or acknowledged. | Validate time/order, declared port, payload size and supported event type. Reject unsupported voice identity/expression instead of redirecting it to another channel/key. Bounded event queues retire compromised bursts and send cleanup after overflow. |
| Every plugin received an aliased stereo input/output, irrespective of its declaration. | Map declared audio buses/channels into prepared separate input/output buffers, including no-input instruments, mono, multi-channel and MIDI-only layouts. A changed topology requires reload instead of processing with stale buffers. |
| Activation declared one fixed block length although export and processing can use shorter blocks. Reset and render-mode requests were not forwarded. | Activate for 1 through the prepared maximum frames, guard oversized blocks, and deliver queued reset before events. Apply realtime/offline mode during preparation; reject a declared hard realtime requirement for offline work. Report CLAP processing failure to the existing host fault boundary. |
| An absent playhead was advertised as having tempo, despite its zero value. | Advertise only valid available transport fields and preserve known beat loop points. Do not fabricate a valid zero tempo. |
| Failed state saves published partial data; uint64 stream sizes were narrowed to int; pre-restore automation could replay afterward. | Stage successful saves within a bounded stream, read using checked remaining sizes, and retire stale pending events on successful load while retaining parameter identities. |
| Offline preparation could exit without restoration; latched processor faults could become silent export audio. | Restore live configuration on preparation rejection and reject failed track/master processing. Freeze also checks preparation and processing failure. Pending host parameter values flush before state capture. |
| Offline blocks could consume queued live input while hardware/virtual input continued changing the render's processors. | Exclude live queues from export/freeze scheduling and gate hardware, virtual keys and deferred mapped CC updates during the offline transaction. Musical clip events still use the shared scheduler. |
| Input-queue overflow could lose a Note Off and leave a voice held. Old queued input could also survive stop/solo transitions. | Recover on the consumer, retire the compromised burst, and issue channel cleanup. Reset epochs reject older queued input; cleanup precedes newly admitted same-sample notes. |
| Solo exclusion skipped a track before its cleanup ran; static mute returned before hosted instruments saw cleanup. | Admit a cleanup block while keeping its audio silent. Suppress new notes on excluded/muted routes, release sustain and sostenuto explicitly, and chase the current arrangement when a route becomes audible again. |

Owners: `Source/CLAPPluginFormat.cpp`, `Source/CLAPPortSupport.inc`,
`Source/TrackProcessor.{h,cpp}` and `Source/AudioEngine.cpp`. No project schema,
saved musical edit or Undo format changes.

## Scope and remaining limits

- JUCE supplies one MIDI 1 stream to this adapter. It selects one compatible
  port in each direction. Native CLAP note IDs/expression, native-note-only
  input, MIDI 2/UMP and independent multiple note-port routing remain unsupported.
  Concrete native output notes and channel-wide cleanup can map to MIDI 1;
  key-specific choke and voice-ID-specific output cannot be represented faithfully.
- Audio-port capacity is 16 ports and 64 total channels per direction. The
  adapter maps those buses; actual sidechain/send/output use still depends on
  OpenStudio's routing and plugin declarations. Runtime topology changes require
  a plugin reload. This does not qualify every vendor's bus configuration.
- Input event capacity is 4,096 events and 64 KiB of raw bytes per block;
  generated MIDI has a 64 KiB budget including per-event allowance. A rejected
  burst is a loss/recovery condition, not successful MIDI delivery. Realtime
  callers must retain their prepared MIDI-buffer capacity.
- State save payloads are bounded to 64 MiB. Opaque plugin state loaders may
  mutate themselves before returning failure; the JUCE void state API does not
  provide a transactional failure result. A successful fixture round trip is
  not proof that every vendor's state or external assets restore identically.
- Live hardware input uses the existing block-relative intake estimate and
  recording clock. Physical timestamp accuracy, OS output scheduling, hot-plug,
  long-held pedals, device changes and sustained overload need device testing.
  Muted automation transitions and plugin-specific handling/filtering of panic
  messages need separate qualification from the tested static route controls.
- The subsequent [item 7 review](export-delivery-review.md) implements CLAP
  finite/infinite tail reporting and runtime latency/tail notifications, with
  synthetic coverage and explicit infinite-tail duration. Vendor qualification
  remains open. The adapter does not claim complete tempo-map transport parity:
  available beat-loop points and explicit bar counts are forwarded, but seconds
  loop bounds and within-block tempo changes are not reconstructed here.
- No broad callback-deadline, heap-freedom, native-window or platform claim is
  made. Existing item 1 deadline failures and items 2–3 capacity limits remain
  open. Subjective audio quality and exact-artifact listening are not asserted.

## Starting playback inside an MPE performance

An explicit MIDI 1.0 RPN 6 message assigns the lower or upper zone. Before
that message, pedals and expression stay on their individual channels. During
schedule preparation and on seek, a member inherits its manager's sustain
and sostenuto pedals. Releasing one pedal source leaves the other in effect.
Sostenuto captures the notes down at the first effective press. The chase
replays the original pedal senders so a later physical release can lift the
hold. A zone resize retires reassigned voices, including channels that change
ownership when one zone expands into the other.

On a seek, a retired member no longer replays the bend range from its old
zone. A later explicit range on that channel still takes effect. A manager's
Reset All Controllers (CC121) clears the parameter selection on its members
while preserving their established ranges. An isolated Data Entry after that
reset therefore leaves the range alone. Other channels keep their selections.

A released member can still sound under a pedal when a second finger takes
over the channel. The seek scan keeps the last pitch wheel, pressure and CC74
for each of the 32 most recent retained releases, plus the current or pending
gesture on each member. It restores each gesture before the corresponding
Note On. No extra per-event state is stored in the published schedule.

The release history matches the Studio bank's 32-voice limit. With more
simultaneous releases, the host can still send the older notes to other
instruments but cannot reconstruct all their earlier gestures. The chase
restores MIDI controller values. It does not rewind oscillator phase, acoustic
decay or changes to pitch-bend sensitivity during an already sustained note.
Only explicit zone setup in the scheduled MIDI stream establishes ownership
for seeking. Hardware configuration outside the timeline is unavailable.

Run the following with the built executable and a writable report path.

```sh
OpenStudio --midi-clap-review-headless --report /absolute/path/midi-clap.json
```

The [first ten MPE chase checks](../Source/PreparedMPEChaseRegression.h) cover both
zones, pedal handover, member reuse, gesture history, pending input, reset,
sample-clock boundaries, resizing, ended clips, duplicate ordinary notes and
NRPN isolation. Nine failed on the earlier implementation. All ten passed in
isolated optimized and sanitizer runs using JUCE 9.0.1 MIDI buffers and the
actual schedule and seek methods. A separate comparison of 1,620 ordinary
MIDI seeks produced identical note lifetimes and all 83,553 restored messages.
A controller-state comparison found no differences across 3,900 synthetic
seeks with mixed pedal and expression events. These are device-free checks.
Physical controllers and audio quality remain unverified by these results.

Two additional checks feed the chased messages through the desktop
[Studio MIDI adapter](../Source/StudioMidiRouting.h). They compare the
resulting pitch bend against a linear pass through the same events in both
lower and upper zones. Each checks a full wheel movement and a subsequent
Data Entry with no intervening selection. Both cases failed on the prior
parameter chase. A thirteenth check covers volume on a controller reset.
Both volume bytes survive CC121. Ordinary brightness survives too, while an
MPE reset centers its timbre. Reassigning a member starts a fresh voice
with the default volume. All thirteen passed in the isolated JUCE 9.0.1 run with
optimization and again with AddressSanitizer and UndefinedBehaviorSanitizer
on the schedule, chase and test code.

## Original review evidence and reproduction

All 63 final review assertions pass in each of three Release runs and one Debug
run, as do the nine existing MIDI/CLAP cases on both configurations. The broader Release export (436), streaming (51)
and preview (38) checks pass. These are deterministic fixture results, not
hardware or listening acceptance. Existing CLAP automation coverage also caught
a full-block output-buffer clear-state regression during implementation; the
final code marks raw-pointer writes correctly and tests both full and partial
blocks. Final detailed build/configuration evidence is in [testing](testing.md).

The initial fixture reproduced 20 failures out of 21 assertions; basic MIDI
sample offsets/channel preservation passed. Baseline evidence is
`output/item4-baseline.json` and `output/item4-baseline-build.log`. Source copies
under `output/item4-source-baseline/` distinguish this review from the earlier
unshipped working-tree changes.

From the repository root, after building the chosen configuration:

```powershell
./tools/run-midi-clap-review.ps1 -Configuration Release -Runs 3
```

The runner uses hidden, device-free native processes, refuses to overwrite
reports and records the executable hash. It also runs nine existing CLAP/MIDI
regression cases; `-SkipRelated` is available for focused iteration. Fixtures
live in `Source/CLAPReviewRegression.inc`, `Source/CLAPReviewCoverage.inc` and
`Source/AudioEngineMIDIReview.inc`. Final counts and qualification are recorded
in [testing](testing.md).

Protocol references were checked against the pinned CLAP 1.2.2 SDK as well as
the current upstream headers: [note ports](https://github.com/free-audio/clap/blob/1.2.2/include/clap/ext/note-ports.h),
[audio ports](https://github.com/free-audio/clap/blob/1.2.2/include/clap/ext/audio-ports.h),
[render modes](https://github.com/free-audio/clap/blob/1.2.2/include/clap/ext/render.h)
and [event contracts](https://github.com/free-audio/clap/blob/1.2.2/include/clap/events.h).
No SDK dependency upgrade is included.
