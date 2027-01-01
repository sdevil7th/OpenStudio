# Personal sync and editor evidence · fb82948

27 December 2026 · Local development builds on `codex/web-mobile-platform`. The source used for packaging is `fb82948c8fc24a244e65fbca51755c6eb583ea00`. The website's private guide is `5e11259`. See [the prior baseline](continuation-evidence.md), [work log](work-log.md), [editor guide](../../frontend/web/README.md) and [companion setup and recovery](../../tools/platform/sync-guide.md).

## Packages

Each path is relative to `/Volumes/External/Developer/Builds/OpenStudio/` and has an adjacent SHA256SUMS file.

| Package | SHA-256 |
|---|---|
| Android/fb82948/OpenStudio-Android-debug-fb82948.apk | `bcc809d5d58f2760cb0d3a33d56ab4a8c01220c5454dddaf67e3e66c3ac7e1bb` |
| Web/fb82948/OpenStudio-Web-preview-fb82948.zip | `045ffbfccfa34bdb74bed551b9d8f18b1209ac7f156677f9e08094550c3ffba0` |
| Sync/fb82948/OpenStudio-Sync-fb82948.zip | `28ef863f926a87160dfcb1f0f2ac140ab345f039593c4f7b5dfed1a62296e633` |

The web preview needs its own localhost or HTTPS origin. The companion ZIP contains source, setup guides, dependency specifications and the license. It requires a separate Python 3.12 environment and OS credential store. No cloud grant, installer, API key or startup service is bundled. Use an independent editable export before switching builds.

## Implemented and deferred

| Area | Working path | Limits and remaining gates |
|---|---|---|
| Recording | The integrated web editor passed the 32-track synthetic offline capture and reload check. The Android build contains the same editor plus its separate native recorder. | Physical Android phones and tablets, iPhones and iPads, real interfaces, monitoring, interruptions, storage pressure and latency remain untested on this build. |
| Editor | Startup announces verified updates and keeps a recovery copy. An artist can explicitly jump to a feedback cue without starting playback. Existing mixer, group, instrument, export, recovery and Undo checks ran again. | Desktop plug-ins still travel as prints. No expanded live NAM compatibility claim. Consult the prior baseline for format and duration limits. |
| Personal sync | A browser with a writable directory picker can exchange one encrypted working project with another computer through the companion. Verified revisions, automatic idle saves, clean startup retrieval, retry, endpoint identity, quota stops and explicit conflict decisions are implemented. | Actual Google OAuth, native credential store integration, HF private grants, long-term delivery and live revocation need authorized accounts. The APK has no Internet permission. Mobile clients without the picker can exchange private files. The Android local folder backup remains separate. |
| AI | The local Basic Pitch reader now covers the last source frame of a 30-minute selection. MIDI can be saved independently of track capacity. Six-group desktop exchange checks passed with synthetic data. | No new model download, external processing or real BS-RoFormer SW or DeFormer inference. Model authorization, DeFormer noncommercial eligibility, hardware capacity, quality and audition remain open. |
| Artists | Kit-bound listener feedback can include a moment or range. Version 1 untimed feedback still works. | The reply is unsigned. No live playback service, public identity, public moderation, streaming, distribution, payouts or always-on collaborative service was started. |
| Distribution | Private web, sync and Android packages, local update and rollback rehearsal, website guide and disabled-launcher checks. | No DNS, production traffic, store registration, billing, publishing or release. Preserve all existing desktop release holds. |

### Sync choices

- **Google Drive** requires the user's own desktop OAuth client and affirmative Standard Tier and primary working-project selection. The scoped grant cannot verify the project's billing tier. No Drive API backup mode. See [Google setup](../../tools/platform/studio_sync/drive.md).
- **Hugging Face** requires a permitted private personal bucket and dedicated credentials. Ambiguous payment capability, paid access, public storage or a broader grant pauses transfers. Some free accounts may lack the required fields. No AWS account or shared OpenStudio storage. See [Hugging Face setup](../../tools/platform/studio_sync/huggingface.md).
- **After connection** the browser must be able to write the folder and the companion must run. Optional macOS and Linux login exports are inactive until explicitly installed. A recent authenticated status describes the computer's last verification. Simultaneous edits, missing files or unreliable status prevent automatic replacement. Local edits and recording recovery have priority. The user may disable startup following.
- **Recovery** retains originals. A missing or switched transfer ledger pauses transfer. Explicitly choosing a working mix creates a version 2 manifest and keeps every earlier version. Computers on another branch must choose the winning version themselves. Shared history stops at the local safety limits or earlier at account capacity. There is no shared automatic deletion. Update every client before approving a conflict decision or saving a timed inbox. Earlier clients cannot follow the new records.

## Verification

Evidence is in `platform-qa/providers` under the same external build directory unless stated otherwise. Digest `ae057a58537bb8b938c9fd52560edf81a8de8c796b9a5bbe6b38de6ee480c733` ties the packaged web bundle to the capture, update, rollback and provider checks.

- **pass** · 54 Python companion tests including two accelerated continuity tests added after packaging. Over 14 simulated half-day intervals each adapter exchanged edits both ways, reopened stored connections and paused on a changed owner or payment capability. The Drive fixture required at least 28 refresh grants. No wall clock or provider account was modified. See `companion-tests.log`.
- **pass** · The extracted companion source passed four browser-to-Python-to-browser trials with intercepted providers, a disposable origin-private folder picker and real local encrypted files. Each provider transferred a normal six-object project and an eight-object project after a conflict decision. A second browser profile opened, reloaded and exported exactly 576,000 stereo frames per trial. See `browser-packaged.log`. Separate browser checks cover cancellation, both saved branches, delivery report validation and clean startup with a recovery copy across two reloads.
- **pass** · 193 web unit tests, including 30 sync tests. Chromium, WebKit and Firefox ran 78 browser cases with six skips for directory access, controlled stereo injection and synthetic microphone limitations. Twelve static, pairing and moderation checks and eleven worker checks passed. A 125-second synthetic Chromium run with 31 backing tracks sharing four sources reopened 32 tracks, 6,003,200 new mono frames, 24,012,800 bytes and zero pending blocks. See `web-tests-final.log`, `web-e2e-final.log` and `soak-125-31.log`.
- **pass** · Android offline Debug assembly, signature, alignment, package and permissions, four ABIs, licenses and 27 editor files. Lint had four warnings and no errors. All 29 web ZIP files matched the rebuilt editor. A short session reopened offline after both update and rollback to the actual f60662d web ZIP. No downgrade claim for newer records. Four website entry and release route checks passed on its existing disabled build.
- **pass** · Desktop frontend and macOS CMake Debug built. The desktop JavaScript and CSS entry hashes matched the original baseline. The entire copied webui matched `frontend/dist`. All 4,539 desktop unit tests and 15 targeted Chromium regressions passed. The normal `python build.py dev --run` command requires no pre-running server.
- **fail** · The initial branch-choice probe looked for status in a subview where the badge is hidden. It passed on returning to the library. The first companion checksum file had a single separating space. After correcting the writer all three packages passed `shasum -a 256 -c SHA256SUMS`. Previous live Firefox NAM timing failure remains unqualified.
- **diagnostic_only** · Browser processing durations, synthetic capture capacity and timing. Chromium and WebKit read 86,400,000 frames per channel in bounded Basic Pitch windows and produced editable notes and a standalone MIDI. See `platform-qa/sequence/long30`. The web entry chunk remains above Vite's 500 kB advisory threshold.
- **not_asserted** · Listening quality, physical device behavior, live provider credentials or costs, an actual seven-day unattended trial, Windows and Linux native builds, production operations and release readiness.
