# Managed Drive history and local cloud cache

27 December 2026 · Private development branch. No deployment, live deletion, new storage service or paid dependency. See [the storage plan](automatic-storage.md), [direct sync](../../frontend/web/sync/direct/README.md) and [Drive adapter](../../frontend/web/sync/direct/drive.ts).

## User behavior

Enable **Manage Drive history automatically** when creating a new direct Google Drive project or configuring a default for new sessions. This is a per-project choice made at creation. Older clients reject the new encrypted project marker. Previously created folders and projects retain their original behavior. Keep a separate export before switching versions.

Studio preserves the first version, active tips, the most recent 20 versions in the current device's uninterrupted run, hourly recovery points for a day and daily points for 30 days. On a clean sync it can retire eight eligible older autosaves at a time. A competing edit, a different device's history, an active upload or an incomplete inventory prevents automatic removal of the affected versions. Locally saved named versions are independent.

Retired autosaves disappear from the version list. After verification Studio moves the obsolete encrypted version files to [Drive trash](https://developers.google.com/workspace/drive/api/guides/delete). Orphaned audio and data pages wait at least 30 days after the retirement receipt according to the device clock. Studio never empties trash or permanently deletes a Drive object. Trash still consumes quota until Drive removes it. Restoring an individual file from Drive trash does not reinsert that version into the Studio project history.

[Hugging Face Storage Buckets](https://huggingface.co/docs/hub/storage-buckets) delete by mutable path without recoverable trash. Studio leaves remote Hugging Face data intact. Both providers can discard re-downloadable encrypted metadata cached on this device after 24 hours, checking up to 128 cache entries per hour during active sync. Bookmarks, recovery keys, settings, uploads and local projects stay separate.

## Safety and limits

- [Each writer](../../frontend/web/sync/mirror.ts) owns a unique local editing run. It may reuse pages in its previous revision and in the permanently retained root. A newly opened copy cannot inherit the writer from the cloud. A branch or conflict resolution may need extra space because changed audio is copied instead of relying on another writer's expiring pages.
- The encrypted [retirement receipt](../../frontend/web/sync/direct/retention.ts) binds project, history, writer, removed parent links, object IDs, lengths and checksums. It is published and verified before trash operations. An interrupted receipt or move can be reconciled from the next complete listing. A returning device can follow a verified successor across retired parents or publish an independent local edit with new pages.
- A clean pass rechecks the inventory and refuses any retained page named in a retirement receipt. Removals require a private, app-owned file, stable ID, expected name, size, digest, version, workspace, owner and permission. The final metadata check and [Drive update](https://developers.google.com/workspace/drive/api/reference/rest/v3/files/update) are separate requests. Drive does not give this code a multi-file transaction. Studio checks the result and never repeats a move for a restored, newer file version.
- Each pass moves at most 12 files. A receipt covers at most 384 unreferenced pages. Up to 512 sealed receipts fit the protocol, subject to earlier project or provider caps. Cleanup can be deferred if the owning device disconnects, the project forks, the account is full or permissions change. Keep unconfirmed files. The app does not purge unrelated objects, delete entire cloud projects or auto-migrate existing destinations.

## Development log

- Commit c057b35 added owner-bound reservations for Drive and Hugging Face. A retry checks the original location before creating a new folder or bucket.
- Added opt-in history and cache maintenance. Tested interrupted creation, lost acknowledgements, stale devices, branches, damaged receipts, restored objects, version limits, page safety, resume and credential isolation using synthetic data. Web TypeScript passed. The focused sync run passed 85 tests.
- Run the browser check with the existing frontend dependencies and Playwright browsers using `node frontend/web/sync/direct/retention.smoke.mjs`. It bundles the actual worker in memory and intercepts the Drive API. Chromium, Firefox and WebKit verified encrypted saves, eight exact moves, cache aging, preserved bookmarks and fresh recovery. The initial WebKit harness intercepted local Blob reads, so the corrected fixture permits only the isolated test origin's own Blob requests. Logs on the external SSD under `Developer/Builds/OpenStudio/platform-qa/drive-managed`.
- Unverified on live providers, real devices, natural clock changes and long-running sessions. Test the managed mode on a new disposable project before expanding the private pilot.
