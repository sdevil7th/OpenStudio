# Arrangement input profiles

28 December 2026 · Development branch only. [Controls and setup](../../frontend/web/shell/README.md#mouse-and-trackpad).

The portable arrangement now reads the same 19 profile IDs as desktop. The adapter uses `getMouseBehaviorProfile`, `resolveWheelGesture`, `normalizeMouseModifiers` and `resolveMouseModifierAction` directly. The chooser and gesture guide use the same resolver as input dispatch. Its device preference is independent of keyboard shortcuts, project files and sync. Private browsing can keep a session-only profile.

## What changed

- The timeline handles desktop wheel units, anchored exponential zoom, horizontal and vertical scroll, track height steps, per-track visual amplitude and pinch events. Zoom events coalesce on the animation frame. A wheel over an input remains native. Existing finger gestures keep their own touch path.
- Primary mouse drags show destinations and times on each affected channel. A drop reuses the existing selection, paste, validation, save and undo commands. Snap uses the dragged clip as its anchor. Each additional clip retains its relative offset. Undo or Redo spans the entire change, including linked clips. A copied group gets a separate group ID and reuses the source audio. Locks, desktop reference tracks and invalid placements reject the edit through the editor's error path.
- Escape, blur, capture loss, cancellation or stale project state discard previews. Escape during the drag preserves the selection. Fine trimming bypasses snap and keeps the clip selected. Shift and platform-primary clicks toggle clips. Supported track-name gestures include solo and selection.
- Current drag scope is horizontal. Cross-channel transfers, slip, stretching, symmetric resize, range-selecting track headers and full per-surface desktop parity remain outside this change. OS shortcuts and hardware trackpad behavior require device checks.
- No native source changes, deployment, new dependencies, remote storage or service costs.

## Verification log

QA files are on the external SSD under `Developer/Builds/OpenStudio/platform-qa/parity-053d6a4/timing`. The first typecheck exposed the difference between React and DOM modifier key types. Passing the original native events resolved it. Web typecheck, isolated Vite build and 35 focused shell/editing tests passed. Vite still warns about large chunks. See `pointer-final-types.log`, `build.log` and `mouse-unit.log`.

The initial 54 Chromium, WebKit and Firefox checks passed. Expanded checks exercised snap, fine trim and Alt drag. The first expanded run raced the IndexedDB restore after Undo on Chromium and Firefox. The test now waits for the restored position and an enabled clip before dragging again. All 12 focused pointer cases then passed. See `mouse-browser.log`, `mouse-final.log` and `mouse-retry.log`. These checks use browser automation, including synthetic wheel events. Physical devices, real trackpads and audible quality remain unverified.

The clean combined run passed all 57 pointer, gesture, clip group, shortcut and shell checks across three browser engines. See `mouse-clean.log`.
