# Desktop parity after the 0.1.10 merge

Private branch `codex/web-mobile-platform`. The reference is `9ecf4210` on develop, with the same source tree as the release on main. The [99 workflows](parity-99.md) group many operations into one row. Each entry here tracks one behavior within a row. A local pass means only the stated path was exercised. A fixture does not certify a physical device, vendor, real account or a released build.

## Integration

| Feature | Workflow | Code | Review and acceptance |
|---|---|---|---|
| Desktop effect slot recovery | 57 | `ab5865e3` | Staff approved. Retain original slot and opaque state, reject missing or duplicate identities, and clear stale mappings in three engines. |
| Offline desktop project reader | 83 | `7a757481` | Staff approved. Build the real isolated helpers without importing the audio host. Reject malformed input in a single JSON response. Mac Debug package and local signature checked. |
| Automation recovery warning | 57 | `a7485301` | Detect missing AU dependencies saved only in parameter lanes. Check both transfer paths for opaque state retention. |
| Live input warning | 03 | `a7485301` | Flag saved recording arms and monitoring on unmapped tracks. No actual recording in this pass. |
| Dialogue return | 77 | `a7485301` | Disclose metadata retained in the native original. Do not copy private text into warnings. |
| Automatic cloud sync | 84 | Existing private pilot | Offline helper suite passed. A week with both real providers, retries, cleanup and phone return remains on hold at the owner's request. |

## Desktop controls on the portable editor

| Feature | Workflow | Code | Review and acceptance |
|---|---|---|---|
| Direct channel FX | 44 | `608fb1e5` | Open the strip's channel panel in dock, inspector and linked window. Preserve the current clip and return focus after closing. |
| Per-strip insert bypass | 50 | `608fb1e5` | Toggle an existing insert, confirm its header state, Undo and reopen. Empty chains omit the power button. Sends keep their own controls. |
| Header volume by keyboard | 27 | `608fb1e5` | Escape cancels repeated keys without writing. Single input and change events save independently. Undo, Redo and reload checked. |
| Dock alignment | 26 | `608fb1e5` | Compare fader bounds with master and check rotated touch targets at 1024 × 720. Recheck with the numeric editor. |
| Independent mixer selection | 16 | `4795ab21` | Changing tracks retains a multi-clip selection. **Select first clip on track** is explicit. |
| Track mute and solo shortcuts | 27 | `4795ab21` | Apply M and S to focused strips or headers using the active profile. Preserve the clip commands in the arrangement. |
| Track removal by keyboard | 27 | `4795ab21` | Confirm the intended target, cancel safely, retain focus through slow confirmation, then Undo. Protect the desktop print and locked audio. |
| Focus after a save | 28 | `4795ab21` | Consecutive keys, linked-window activation and F6 from a settled slider. Hardware keyboards and screen readers remain unverified. |
| Paste at pointer | 15 | `f695b8e3` | Open the paste review at the chosen frame, check the destination rows, cancel or commit without seeking, then Undo, Redo and reload. |
| Source slip | 18 | `7f9d2ec3` | Move the source without moving the clip. Check exact samples, cancel, history and reload. |
| Select tool | 14 | `62060c89` | Return to ordinary selection with V or Escape. Clear on project replacement. |
| Split tool | 15 | `62060c89` | Repeat splits with snap preview, cancel stale gestures, respect protected clips and keep custom B assignments. |
| Mute tool | 15 | `62060c89` | Mute the hit clip on successive taps and Undo the individual edits. |
| Numeric channel gain | 44 | `0f7890fe` | Reuse the desktop editor. Validate the 0 dB ceiling, fader endpoints and recalled levels. |
| Numeric master gain | 44 | `0f7890fe`, `69253d2c` | Reject invalid text and avoid duplicate history for silence. |
| Solo Safe control | 44 | `f46c4f33` | Explicit phone checkbox, context click on either S button and multi-track command. Printed reference excluded. |
| Solo Safe render | 47 | `f46c4f33` | Compare the guide mix before and after a solo. Verify explicit mute, send, stem, bus and master isolation. |
| Solo Safe save and transfer | 49, 83 | `f46c4f33` | Recall snapshots and archives, review desktop returns and reject a peer proposal after isolation changes. Use a current reader when this field is set. |
| Phone mixer visibility | 26 | `5fd7fd1a` | Open directly on strips above MIDI, mastering and automation. Check the active channel and master numeric fields at 320 × 700. |
| Import tempo review | 08 | `5fd7fd1a` | Preserve pending evidence on identical audio and timing. Never reassign an applied tempo's Undo to a later mixer edit. |

Staff reviewed each change above. Chromium, WebKit and Firefox ran in local automation. Phone and tablet sizes were simulated. No physical device or cloud sign-in was used.

## Remaining development and external checks

The [workspace](parity-workspace-capture.md), [timeline](parity-editing-midi.md), [mixer](parity-mixer-routing.md), [processing](parity-processing-delivery.md) and [services](parity-services.md) registers retain the operation-level work outside this pass. The [field ledger](field-9ba1f91a.md) tracks equipment and real-device checks separately. These remain open until the matching evidence exists.
