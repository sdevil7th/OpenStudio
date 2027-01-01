# Comp playlists on web and mobile

28 December 2026 · Development branch `codex/web-mobile-platform`. Local editing and audition use the existing audio transport. No account, additional download or paid service is required.

## Combine takes

1. Record or import alternate performances on separate tracks aligned to the same timeline. Select a clip on the track that supplies the base performance, channel settings and automation. A loop or punch selection sets the initial range when present.
2. Open **More edits → Alternate takes**. Check the source tracks and choose **New comp playlist**. The top lane starts with all clips from the base. The lower lane follows **Source take**. Tracks in a different alternate set must be unlinked before inclusion. A protected desktop reference print cannot participate.
3. **Show all takes** reveals a lane per take. Swipe across a source to replace that phrase in the draft, with the current grid snap. Overlapping layers in one take travel together. Alternatively, select the source and tap a piece for its full time span. You can enter precise start and end times in seconds, use **Cursor**, step to adjacent grid lines, choose **Selected clip** or **Time selection**, or snap both ends. Seconds are displayed with up to five decimal places for sample-accurate entry at 48 kHz.
4. **Source** plays the selected performance over this range through the base channel. **Range** plays the draft over the same interval. **All** plays the draft from its first piece to its end. These previews isolate the base mix and respect its routing, clip levels, fades and master controls. Stop the audition before changing a range.
5. For a typed or tapped selection, choose **Use phrase** to replace only that interval. The source must cover the whole range. Existing decisions outside it stay intact. Repeat with other takes. To restore part of the original performance, select the base as the source. Undo and Redo inside the sheet move through the last 64 draft states. Closing the sheet discards the draft.
6. Choose **Handoff (ms)**. The default of 0 preserves hard cuts. Values of 1–50 create linear crossfades at neighboring cuts between different tracks. Short phrases and the original clip bounds limit each overlap. The range preview includes both sides of the same handoff heard in the full playlist. Use 0 or change the cut if the selection has overlapping source layers, no usable handles or conflicting source fades.
7. Enter a unique name and choose **Save playlist**. This adds one track, mutes the original takes and linked alternates, and transfers any solo within the set. Other tracks keep their settings. One project Undo removes the playlist and restores the prior mix. Use **Next take** to cycle through all linked tracks or choose the named version with **Use take**. Start a new playlist with that version as the base to keep both edits.

## Storage and limits

Each playlist is an ordinary track with independent clip IDs. It shares the audio assets of the source takes and retains exact source offsets, trimmed fade positions, instrument recipes and printed effects. Original clips keep their locks and groups. Editing a playlist does not edit those originals. Each saved playlist counts toward 32 tracks and 512 clips per project. Cuts are on the timeline at exact frames. The desktop take-bank format is separate. A hard cut may click.

To flatten the chosen playlist, select one of its clips and expand **Freeze or consolidate this track** in **Alternate takes**. **Consolidate track** prints the clips before channel inserts. **Freeze track** also prints the inserts. The original remains in the alternate group. Use **Use take** to restore it.

The editable ZIP and encrypted sync already preserve these tracks and alternate groups. Desktop arrangement export opens the tracks as ordinary audio with mute and solo state. For portable playlist recall, retain the editable project.

## Verification

- **pass** · 16 tests across playlist, alternate takes, locks and editing. A synthetic disk-backed comparison checked every stereo sample in a cropped audition against the isolated saved track. The cases also cover adjacent clips, gaps, stale source selections, existing alternate sets, ZIP recall and project limits.
- **pass** · Six local Playwright cases covered phone-size editing and wide-screen recall in Chromium, WebKit and Firefox. The first run exposed an ambiguous source label. An explicit accessible name now identifies that selector. Each run used a separate build and a local preview server.
- **pass** · Two simulated encrypted saves and restores kept three original assets and two distinct five-piece named versions. The evidence directory is `Developer/Builds/OpenStudio/platform-qa/editing-de9f3e7/comp` on the external SSD. See `comp-units.log`, `play-final.log` and `check-comp-sync.log`.
- **not_asserted** · Physical phone or tablet performance, touch precision, native audio routing and subjective listening quality.
