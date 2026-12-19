# Realtime launcher stretching — experimental prototype

November 16, 2026 development checkout after `e989f7af`. This is the bounded
one-slot prototype in the [expansion plan](feature-expansion-plan.md#5-realtime-launcher-stretching).
Production expansion awaits a listening and capacity go/no-go decision. Existing
source-speed and MIDI launching remain available with their previous bounds.

## Supported workflow

1. Set the output device to **48 kHz**. Open **View > Clip Launcher (Session View)**,
   use exactly one lane and one populated audio slot, and choose an Audio destination.
   Other scene cells can stay empty. Load audio or copy a selected arrangement clip.
2. Use a **0.1–8 second** mono/stereo source window. In **Audio timing**, select
   **Tempo stretch (experimental · one slot)**. This selects Loop and disables
   follow actions. **Loop quarter beats** declares the cycle length, from 1 to 64.
   **Downbeat source seconds** rotates the loop within its trimmed window; it is
   relative to that window, not the beginning of the file. These edits support Undo.
3. Wait for preparation, then launch the slot or its scene. Even Immediate has a
   **250 ms preparation lead**; other modes choose the next musical boundary at
   or after that lead. Priming/queued/playing/error feedback is native. Stop before
   relaunching the prototype. Stop lane is quantized; Stop all returns immediately.
4. Existing project tempo markers work. Keep the base tempo/map unchanged while
   playing or capturing this prototype: a live edit stops it with an explanation
   and invalidates its take. A seek, transport stop or device lifecycle change
   retains ordinary launcher cleanup behavior. Closing the panel does not stop it.

Input/output rate must stay **0.5–2**, including lookahead across known tempo
markers. Unsupported rates, ratios or late preparation reject/stop explicitly;
choose a suitable beat length/tempo or return to Source speed. There is no automatic
beat/downbeat detection, transpose, one-shot stretching, follows, multi-slot
stretching or mixed audio/MIDI grid in this prototype. The ordinary launcher
restrictions on ARA/frozen/incompatible destinations still apply.

## Timing, sound and resources

The existing vendored **Signalsmith Stretch 1.3.2** supplies the DSP under its MIT
license, already included in packaged notices. This slice adds no dependency,
provider, download or external service. Transpose/formant factors stay at unity;
pitch preservation is the requested behavior, not listening approval.

Workers decode/resample the retained source window, apply source gain/fades/envelope,
rotate it and blend the loop tail into its head over **240 frames / 5 ms**. The
overlap is included inside the declared beat cycle: prepared source PCM has
`round(duration * 48000) - 240` frames. The first 5 ms are blended; transients are
not guaranteed to retain their original shape. Start/quantized stop have bounded
5 ms fades. Track FX, controls and routing process the result normally.

Configuration, reset, seek and pre-roll run on the existing media worker. A fixed
64-output-frame adapter keeps behavior independent of the host block partition;
callback storage is preallocated. Native status reports **7,200 samples / 150 ms**
of total DSP lookahead for this configuration. Pre-roll compensates that lookahead
before the scheduled start; it is distinct from the 250 ms launch preparation lead.
This is not a live-input monitoring effect or a hardware latency measurement.

The UI reports source PCM plus the prepared 30-second capture buffer: the tested
1.005-second source uses **11,904,000 bytes**. At the eight-second source limit,
those two payloads total at most **14,590,080 bytes**. FFT state, temporary decoding,
launcher scratch, retiring owners and the rest of the app are additional memory;
this counter is not a total heap limit. CPU measurements are diagnostics only.

## Capture, files and recall

Capture performance records at most **30 seconds of actual stretched stereo PCM**
before track FX, including the prototype fades. Finish capture materializes a new
48-kHz float WAV on the media worker under
`Documents/OpenStudio/Audio/LauncherCaptures`. Insert captured arrangement uses
the existing range-replacement/native-confirmed Undo/Redo path. The printed clip
plays/exports as ordinary audio; it is not stretched again. Its source snapshot,
beat/downbeat mapping, crossfade length and compensation flag remain as provenance.
Media inventory, cleanup protection, collection and relinking include both files.

Accepted prints remain available for Undo and saved-project recall. A new take
always receives a fresh file; it never reuses the prior print or its retention flag.
Before returning
insertion data, native code retains the printed source so a delayed reply or project
retirement cannot delete a file already referenced by Save. A failed insertion
retains the take for retry; explicit uninserted discard releases its owned print.
If insertion/cleanup acknowledgement is interrupted, the file can remain for
recovery. An accepted take cannot be inserted twice after a cleanup reply fails.

Writing/flush/publication failures retain the PCM take with an error for retry;
capture-capacity or clock changes require a new take. Uninserted captures remain
session-only and must be inserted before changing projects/quitting. Do not rely
on an uninserted take surviving a crash. Export uses arrangement clips only.

## Go/no-go status

Functional, callback heap, packaged UI and file checks are recorded in
[testing](testing.md#realtime-launcher-stretching-november-16-2026).
The fixed set is synthetic transient, vowel-like harmonic and sustained material
at declared 0.5/1/2 ratios. A synthetic vowel is **not** a real vocal-quality test.

**Pending:** audition real drums, vocals and sustained material across those ratios,
loop/launch/stop transitions and tempo markers on the intended device; decide whether
quality and capacity justify a separate production slice. Multi-slot scheduling,
other rates, live tempo edits and wider modes require that decision and new scope.
No second engine or adjacent expansion begins here. Listening/physical I/O/other
installed platforms are **not_asserted**. **96 kHz/16-sample deadline qualification
remains pending** independently of this 48-kHz prototype.
