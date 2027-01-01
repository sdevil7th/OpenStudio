# P1 · Desktop return checks

## Issues and implementation

- Empty tracks reserved for linked video were offered as ordinary audio or backup destinations. A returned project with one such audio clip fails desktop validation. `frontend/web/nativeTemplate.ts` now excludes these destinations before mapping or insertion. Automatic backup assignment also skips silent, disconnected, automated, delayed or externally routed candidates identified by the saved fields. Manual choices retain the relevant warning.
- Collected documents could be accepted for overdubbing or mapping and then fail the desktop loader because a source or origin pointed outside the collected folder, a route was broken, or the project structure was incompatible. `frontend/web/desktopCheck.ts` follows the media roots and path checks in `Source/ProjectMedia.cpp` and shares the desktop media field list. It also validates a disposable parse with `frontend/src/utils/projectValidation.ts`. The original text remains the source for insertion. No normalized desktop object is written back.
- `frontend/web/archive.ts` loads that check only on explicit desktop interchange. It runs on inspection, before accepting a desktop print and on the actual return document for both mapped and appended tracks. Unknown numeric spellings and unavailable plug-in state stay in the desktop descriptor. The template inspector exposes only names, counts and status. No file lookup, plug-in loading or availability claim occurs.
- `frontend/web/NativeTransfer.tsx` flags saved unavailable master or monitor effects, template dependencies, silent master and solo isolation. Search and 24-track pages limit mounted options per selector while retaining current choices. Name matching considers the full template. Ordinary Export no longer needs to evaluate performed notes before a template is chosen.

## Local verification

- Staff review flagged global silence and the cost of mounting every destination in every selector. Both were addressed and independently re-reviewed. A temporary malformed paging delimiter broke an intermediate build. It was corrected. Concurrent calibration changes briefly blocked web type checking, which then passed. Vite built the isolated client with the existing large-chunk warning. The separate desktop-check output measured 27.46 kB, 8.98 kB gzip.
- 53 unit cases passed across eight suites, including `desktopCheck.test.ts`. Tests distinguish an invalid linked video transfer from a valid empty owner, reject bad origins, media paths and routes, and preserve private unavailable effects and exact unknown integer text.
- 18 selected Playwright checks passed on Chromium, WebKit and Firefox. `e2e/native-preflight.spec.ts` uses a 320-pixel phone viewport with 4,096 destinations, checks page changes, search and retained choices, verifies only the last target received the mapped clip, and confirms an incompatible overdub leaves the original clip label and position intact after reload. Existing muted backup, original plug-in chain, timing fallback and locked desktop print cases were included.
- Evidence under `/Volumes/External/Developer/Builds/OpenStudio/platform-qa/interchange-3f0e05a` includes `types7`, `vb4`, `unit-final` and `pw-final.log`.

## Limits

A valid relative path does not establish that the file exists or matches the original. Existing dependencies still require the original collected folder. A desktop-only plug-in, incompatible state or unsupported route can still affect playback. These structural and synthetic tests do not establish native plug-in recall, device performance or sound quality. No live account, physical device, deployment, native build or desktop source change was involved.
