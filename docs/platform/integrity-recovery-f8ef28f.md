# Private startup recovery · f8ef28f working tree

## Why this changed

A bad current project left only Reload Studio. A user could retry indefinitely even when the previous workspace or a manually saved version was healthy. The normal version browser can expire trash, so it would also be unsafe as a recovery browser.

## Implementation

- `frontend/web/main.tsx` keeps the existing exclusive editor lock after a foreground open failure. Insecure origins, failed acquisition, failed database open and Android scheduled jobs bypass this screen. A second tab still cannot open the workspace. Recovery starts only when the user chooses **Check local copies**. Initial copy names, damaged data, private errors and account details stay hidden.
- `frontend/web/startupRecovery.ts` depends only on `previous`, `recoveryVersions` and `version`. These read the snapshots and raw version list without pruning trash. Enumerate one snapshot at a time, use its independently validated document for the title, skip malformed and duplicate keys, trash and templates. An unreadable snapshot does not block later checks. Only summary fields stay in the list.
- Preparing a ZIP reads the choice again, checks version identity and basic project metadata, then uses the existing archive writer and opens the resulting ZIP through the ordinary importer before offering the download. This is validation under the editor lock, not a byte comparison with a prior scan. Large copies still require memory and space. A change to a saved version's availability prevents export. Cancellation stops further work after any pending read.
- The separate **Save recovery ZIP** tap uses the browser's download gesture or Android's document export. The suggested name contains no project title. Confirm the destination independently before deleting any data. This view cannot overwrite the damaged head, resume or discard a pending recording, activate a provider or replace the current workspace. It cannot repair unreadable source media. Open the editable ZIP in a separate workspace.

## Checks

- `frontend/web/startupRecovery.test.ts` passed 3 cases for invalid and repeated keys, trash and templates, an unavailable index, changed project identity and mid-read cancellation.
- `frontend/web/e2e/startup-recovery.spec.ts` and `startup.spec.ts` passed 9 cases total in Chromium, Firefox and WebKit on a local isolated build. Tests seed only synthetic IndexedDB data, verify a locked second tab and opt-in titles at 320 CSS pixels, import both ZIPs, compare all synthetic audio frames, and compare workspace, version, pending recording, grant and chunk entries before and after inspection, download and reload. They also retire a version between scan and preparation. No real device, account or remote upload was exercised.
- `tsc -p web/tsconfig.json` passed for the initial implementation. Local evidence is under `/Volumes/External/Developer/Builds/OpenStudio/platform-qa/phone-f8ef28f` in `recovery-unit.log`, `recovery-build.log` and `recovery-pw.log`. Packaging, physical document pickers, constrained-device memory and large archives require separate checks.
