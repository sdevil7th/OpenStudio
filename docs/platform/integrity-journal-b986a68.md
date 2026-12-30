# P1 · Recover a separate recording

## Changes and boundaries

- A new **Recover recording** action is available on the blocked Studio workspace and on the read-only recovery screen when a damaged head still has recording blocks. It works alongside full project rescue after a failed seal, so a short recording does not depend on a successful export of a large project.
- The first action checks a local, bounded sequence from block zero and stops at the first gap, malformed block or capacity limit. Up to eight aligned channels are preserved as individual mono tracks at zero. Only the first is unmuted. No labels, timing placement, processing, original project identity or previous take IDs are guessed. Clocked data requires explicit saved speed, channel layout and per-block timing. Both tape and pitch use the normal offline conformer.
- Each batch reads at most 32 records. Index traversal now starts before the first key and uses an exclusive lower bound on the actual preceding key after each page. The original query skipped foreign keys such as 31.5 and could clear those records during automatic recovery. Both ordinary recovery and separate rescue now detect them. The rescue path stops after 65,536 complete blocks, 30 minutes or 1 GiB of audio, whichever comes first.
- The draft and journal are read-only in this path. Verification reopens the generated ZIP and compares project, track, source, length and mute state. A separate tap requests a browser download or Android document save. The user should keep private recordings in a private location. Saving this ZIP never clears the journal, reconnects a provider, unblocks a workspace or replaces a project.
- `frontend/web/journalPrefix.ts` reads and validates the prefix, `startupRecovery.ts` prepares and verifies the independent copy, `JournalRecovery.tsx` owns the dialog and download, and `main.tsx`, `Studio.tsx` and `library.ts` expose it under the foreground workspace lock.

## Verification

- Initial web type check found a local name collision with the existing recording progress state. The reader now has a separate binding. Final TypeScript and isolated Vite checks passed, with Vite’s existing chunk-size warning.
- 25 unit tests passed across `journalPrefix`, `startupRecovery`, `recordingProgress`, `hardware/captureTiming` and `dualInput`. Clock tests compare rendered bytes with the existing conformer on the same complete blocks. That is a deterministic compatibility check. Subjective sound is `not_asserted`.
- 21 startup recovery browser checks passed in Chromium, WebKit and Firefox with synthetic local IndexedDB data. Coverage includes damaged project metadata, unassigned planes, malformed clock data, the fractional key between batches, no silent workspace replacement, and interrupted writes. A 320 × 620 portrait view and a 620 × 320 landscape view exercised the action and the separate ZIP save. The ZIP was reopened and channel data checked. The original database was compared before and after.
- Another 25 selected browser regressions passed across `engine`, `input` and `workspace-integrity`. The controlled Chromium failed-live-seal fixture was skipped by design on Firefox and WebKit. No live microphone or physical phone was used here.
- Staff review identified the page-boundary key risk, the need for separate rescue after failed seals and redundant sample scans on clocked recordings. All three checks were addressed, then re-reviewed. Local evidence is in `/Volumes/External/Developer/Builds/OpenStudio/platform-qa/journal-rescue-b986a68` under `types4`, `vb2`, `unit`, `pw2.log` and `extra.log`.

## Remaining qualification

Run real low-space, OS termination and document picker checks on devices. A storage read error, missing block zero, unrecognized clock mode or failed ZIP verification does not produce a substitute file. Later blocks after a gap are retained in place and excluded from this export. No desktop, live cloud or publishing change was made.
