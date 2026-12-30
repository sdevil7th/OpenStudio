# P1 · Manual ZIP audio recovery

This describes the ordinary editable ZIP. The later [checked backup](verification-2c14bf8.md#backups-placement-and-physical-device-boundaries) also detects absent companion files and verifies original audio for missing sources. Existing sync and desktop exchange formats stay separate.

## Scope

- Studio’s explicit Open project path now offers local recovery when only specific audio entries in a supported editable or arrangement ZIP are absent or damaged. OpenStudio’s structural ZIP, canonical path, project, settings and source bounds checks remain required. Unattended sync, library, collaboration and `openSession` keep strict behavior. No provider request, filesystem scan or source modification occurs.
- The review sheet groups references by source. Choose the matching original 48 kHz float WAV extracted from a trusted backup, or another same-project ZIP for all outstanding matches. A batch publishes choices only if all selected files pass. Only selected media from the donor is read and checked. Donor settings and other media do not replace intact project material.
- When headers retain the original checksum, size and CRC32 must match. CRC32 detects accidental corruption and does not authenticate a file. For a completely missing entry there is no original checksum. Only ordinary, unprotected media can be selected with an explicit trust acknowledgment. Locked material, cue approvals, pads, recipes, warp sources and original or rendered rack material cannot use that exception. Desktop-linked overdubs require an intact backup to keep return identity.
- Final validation covers the assembled project and the combined 1 GiB budget. A successful recovery opens a new project ID with a recovered title using the existing workspace confirmation and recovery flow. Cancel, rejected choices and a declined replacement leave the workspace untouched.

## Local evidence

- `frontend/web/archive.ts`, `archiveRelink.ts` and `RelinkPanel.tsx` with the Studio integration. `archive.test.ts` plus `archiveRelink.test.ts` passed 26/26, including malformed metadata, rejected files, cancellation, whole-batch rollback, locked sources, shared split offsets, desktop-link guard and independent re-export.
- Isolated Vite build and web TypeScript passed. Earlier checks caught two transient type conflicts during concurrent changes in scheduling and library imports. Both cleared before the final pass. Vite still warned about existing large chunks.
- `web/e2e/relink.spec.ts` passed 3/3 in Chromium, WebKit and Firefox at 320 × 640. Delete, Ctrl+Z and Escape preserved the original workspace. The test removes and reselects audio, checks trust reset and wrong-file errors, declines replacement once and reopens the two-source copy after reload. Simulated viewport and synthetic local files only.
- Staff review caught the initial desktop-overdub identity issue. Added the guard and exercised both missing and damaged print and overdub tracks. Re-review passed. Local QA files under `/Volumes/External/Developer/Builds/OpenStudio/platform-qa/archive-relink-f8ef28f` include `unit-final`, `types-final`, `vb-final` and `pw-final.log`.

## Limits

Truncated directory structures, malformed metadata, files with a matching checksum but incompatible audio, and arbitrary replacement formats still fail closed. No physical device, live account, large-archive memory, or subjective listening result is asserted. No deployment.
