# Track identity, editing and arming

29 December 2026 · private editor after 43eede3 · T01, T02, T04, T05 and T06

## Using the controls

- Open **Create & recent versions** in an empty workspace or **Add track** in an arrangement, then **Manage tracks**. The same command is in the command palette and Track properties. **Add empty audio tracks** accepts a base name and count within the existing 32-track limit. Leave free tracks for recording.
- Select several rows, including nonadjacent rows, to change mute, solo or record-safe, duplicate tracks or confirm removal. **Keep track selection** changes the track selection only. The command palette can toggle the mute or solo of each chosen track in one operation. Picking a clip returns focus to its channel. Track selection itself is temporary and local.
- On a phone tap the compact name or **Track mixer** to expose the larger strip. **R** arms one Layer take at the current input. When using split channels, **R** opens input mapping so you can assign each pin. A record-safe row says **Safe**. Arm never starts capture, grants microphone access or enables speaker monitoring. Ordinary mixer changes preserve the arm. Changing projects or inputs, an unavailable destination or completing a take clears it. Changing the underlying clips disarms Replace.
- The selected clip can remain on a different channel. Clip actions target the clip owner. Header properties, keyboard track actions and opening the mixer respect explicit track focus. The FX shortcut still opens its own channel. A newly focused off-screen lane is revealed once.
- Empty tracks can survive project reload, ZIP exchange and unrelated clip and time edits. Deleting the last clip from a populated track retains the existing removal behavior. Private exchange skips empty rows. Desktop overdub return requires audio on each added track. Populate the empty tracks first. The app never removes them to force a return.

## Safety and review

Track edits use the existing portable CommandManager and storage transaction. Batch operations validate the complete next state before publication. Duplicates share media and receive fresh track, clip and group identities. The source print is protected. Removal refuses locked clips, partial linked groups and referenced sampler or dialogue takes. A failed edit leaves the original workspace in place. The recovery journal still needs one free track slot per incoming take, including when routing to existing tracks.

Independent staff review identified empty-track loss during unrelated edits, an invalid Exchange dereference, stale inspector and clip targets, off-screen focus, first-row-only toggle, width at 115% text size and recovery capacity. Follow-up review accepted the changes. A keyboard trace showed Enter activating the next dialog's Close button in Chromium and WebKit. Consuming the palette action before dispatch avoids that second click. IME composition and arrow navigation stay separate.

## Limits

This checkpoint leaves track hierarchy, custom icons, spacers, advanced multirow reordering, template collections, persistent record plans, live punch from playback, complete console parity and device tests open. Record-safe, one-take arm and monitoring remain distinct. Automatic recording after opening a project is deliberately excluded. A partial workflow is still partial even when its representative test passes.

## Evidence

61 focused portable checks, 29 shared project checks and the 1,101-test portable suite passed locally. The first browser test mistakenly looked for the empty-project Create command after adding a clip. After correcting that selector the command-palette issue reproduced on Chromium and WebKit. After the shared Enter fix, the integrated browser run passed 139 with eight skips across the three engines. This run includes independent empty and populated selection, mixer ownership, mixed mute, Undo/Redo, 32 tracks, reload, collaboration, desktop return and phone geometry. Earlier counts overlap. The 320 CSS pixel screenshot was inspected. Evidence lives under `platform-qa/parity-f8ef28f` in `trackreview`, `track3-ui`, `debug-managerlog` and `track4-ui`. No personal phone, real microphone or live cloud account was exercised.
