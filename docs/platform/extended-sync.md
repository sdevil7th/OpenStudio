# Direct sync continuity

## 28 December 2026 · development log

Scope covers the browser and Android editor, cold startup and the exclusive Android job. All data in this pass was synthetic. No external accounts, provider writes, billing changes, publishing or desktop changes were involved.

### Changes and recovery rules

- A committed edit previously replaced the provider retry timer. Direct sync now records a per-project wait deadline or an access or review pause in the same local grant as the revision pointer. The hold stores no response text or URLs. New edits, reopening the project, visibility changes, Android jobs and **Sync now** respect a valid wait. Pauses survive reload and require user action. A fresh sign-in clears a revoked-login pause. Editing and local saves stay available.
- The normal save debounce is 2.5 seconds. Continuous edits can defer an eligible upload for up to 30 seconds before Studio queues the latest committed snapshot. Playback, recording, suspended tabs, existing work, device policy, network loss and provider limits can delay actual delivery. A hidden editor can accept a delegated one-pass save while it owns the workspace lock.
- A worker can be stopped while IndexedDB is committing a reservation or verified revision. Studio waits for that write before restarting from the new pointer, reconnecting or disconnecting. A failed pointer write leaves the prior local pointer in place and sends no acknowledgement. The foreground scheduler backs off in memory when device storage prevents saving a new checkpoint.
- A scheduled pass closes its database on every exit. A draft, pending take blocks, offline state or an abort leaves work for a retry. An enrolled project awaiting its first take keeps its schedule. A job interrupted by an editor launch finishes any in-flight pointer transaction before returning the workspace lock.
- A device returning after [managed Drive history cleanup](managed-history.md) can have a parent revision represented only by a verified receipt. The intermediate upload checkpoint now carries the original parent pin until the new revision is verified. Relaunch revalidates the receipt, reuses the reserved names and preserves both branches. A concurrent local edit also invalidates an in-progress conflict choice before Studio adopts a different parent.
- Hugging Face uses the same direct scheduling controls. The Drive cleanup rules stay exclusive to opted-in managed Drive projects. There is no new remote deletion mode.

### Checks

Ran `npm run test:web -- web/sync/` and `./node_modules/.bin/tsc -p web/tsconfig.json --noEmit` in `frontend`. All 115 tests across 12 files passed and the TypeScript check passed. Local logs are in `platform-qa/priority-5f2508b/extended-sync` on the external SSD.

The first scheduler run caught immediate reattempts after failed local writes and a fake-timer expectation that omitted the second timer turn. Added the local cooldown and stepped through both timers. A later type check caught the empty mirror's nullable base. The corrected helper keeps a new project's link unchanged.

The deterministic cases cover throttling, revoked access over seven simulated days, cold startup, continuous edits, delegated jobs, durable writes during interruption, cancellation and conflict handling. A separate run inside the suite used real encrypted archives against an in-memory Drive. It created 29 revisions followed by a save on each of 35 simulated days, interrupted a trash acknowledgement, crossed the page grace period, and simulated process death after an offline branch reservation. Fresh readers restored both branches and their expected audio samples, then restored the selected resolution.

These tests exercise logic under accelerated clocks. Live provider longevity, actual Android WebView suspension, device shutdown, hardware testing and audible quality remain unverified by this pass.
