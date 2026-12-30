# Portable metronome and timing

28 December 2026 · Development branch `codex/web-mobile-platform`

[Desktop Project Settings](../../frontend/src/components/ProjectSettingsModal.tsx) accepts 20–300 BPM at 0.1 BPM resolution. The [native regression](../../Source/MetronomeRegression.cpp) distinguishes independent click-only monitoring from [timed practice](../../frontend/src/components/PracticeTimer.tsx). A standalone click follows the transport. Timed practice ends on a transport start. The earlier desktop action comparison bundled those two cases together.

## Changes

- [Project Settings](../../frontend/web/shell/ProjectSettings.tsx), [transport](../../frontend/web/shell/Transport.tsx), mixer, metronome, tap tempo and portable restore share the [tempo limits](../../frontend/web/metronome/tempo.ts). The [grid](../../frontend/web/shell/grid.ts) uses the desktop interval in integer tenths to match the nearest sample in monitoring, printing and note placement, including half-frame ties. The desktop ZIP interchange format remains unchanged. An older portable editor can reject tempos outside 50–200 whole BPM. Keep a copy before transferring to older devices.
- [Shared controls](../../frontend/web/metronome/Controls.tsx) show the click and standalone state. Wide layouts expose a separate click-only button and a clickable practice indicator. Phones also have tap tempo inside the dialog. The temporary standalone monitor choice follows playback or recording through the same mixer. The independent output disconnects during handoff and resumes at the returned frame on a clean stop. Starting playback during a countdown or stopwatch, even while paused, leaves an interrupted timer. Interrupted time reflects the last acknowledged frame count, normally refreshed every 200 ms.
- Guarded printed clicks keep their clip edits. A lock, group, gain or processing change makes the existing print ineligible for replacement. Settings changes and print operations use the existing undoable editor command path.
- Short transcription at lower tempos retains its 19.2 second allocation limit. Longer audio uses bounded streaming windows. The portable project still has one constant tempo, a 48 kHz session clock and a 4/4 transcription grid. Existing audio and instrument prints retain their length. Tempo maps and tempo-aware stretching remain separate work.

## Checks

**pass** · TypeScript, an isolated Vite build, 67 unit cases and 32 targeted browser cases. Chromium and Firefox checked handoff into simulated recording. WebKit skipped that case because the runner has no simulated microphone. Playback, timer interruption, phone edits and Undo, Redo and reload ran on all three engines. A separate Chromium touch layout check sampled 26 viewport widths from 320 through 1440 pixels with the timer paused. No footer buttons overlapped. The built-in project clock and synthetic click samples were checked numerically.

**not_asserted** · Seamless audible transitions across independent audio contexts, real microphones, input latency, device routing and subjective sound quality. No remote transfer, hosted compute or deployment in this check. Portable ZIP and encrypted local restoration used synthetic data. Local logs live under `platform-qa/parity-053d6a4/timing` on the external SSD.
