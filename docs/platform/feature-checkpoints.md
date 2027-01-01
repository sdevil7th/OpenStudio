# Desktop parity after the 0.1.10 merge

Private branch `codex/web-mobile-platform`. The reference is `9ecf4210` on develop, with the same source tree as the release on main. The [99 workflows](parity-99.md) group many operations into one row. Each entry here tracks one behavior within a row. A local pass means only the stated path was exercised. A fixture does not certify a physical device, vendor, real account or a released build.

## Integration

| Feature | Workflow | Code | Review and acceptance |
|---|---|---|---|
| Desktop effect slot recovery | 57 | [`a8e90a2f`](https://github.com/sdevil7th/OpenStudio/commit/a8e90a2f8f70476bf668948080bb63529962aa47) | Staff approved. Retain original slot and opaque state, reject missing or duplicate identities, and clear stale mappings in three engines. |
| Offline desktop project reader | 83 | [`8c7c098d`](https://github.com/sdevil7th/OpenStudio/commit/8c7c098da415df9225b2e32ed7933672a1181314) | Staff approved. Build the real isolated helpers without importing the audio host. Reject malformed input in a single JSON response. Mac Debug package and local signature checked. |
| Automation recovery warning | 57 | [`5627e9a8`](https://github.com/sdevil7th/OpenStudio/commit/5627e9a8dce13bf5e52cd2a6ec1629f65e93c258) | Detect missing AU dependencies saved only in parameter lanes. Check both transfer paths for opaque state retention. |
| Live input warning | 03 | [`5627e9a8`](https://github.com/sdevil7th/OpenStudio/commit/5627e9a8dce13bf5e52cd2a6ec1629f65e93c258) | Flag saved recording arms and monitoring on unmapped tracks. No actual recording in this pass. |
| Dialogue return | 77 | [`5627e9a8`](https://github.com/sdevil7th/OpenStudio/commit/5627e9a8dce13bf5e52cd2a6ec1629f65e93c258) | Disclose metadata retained in the native original. Do not copy private text into warnings. |
| Automatic cloud sync | 84 | Existing private pilot | Offline helper suite passed. A week with both real providers, retries, cleanup and phone return remains on hold at the owner's request. |

## Desktop controls on the portable editor

| Feature | Workflow | Code | Review and acceptance |
|---|---|---|---|
| Direct channel FX | 44 | [`e4bb1aee`](https://github.com/sdevil7th/OpenStudio/commit/e4bb1aeea6b19b08dd60dd16ac0e77bcb1718782) | Open the strip's channel panel in dock, inspector and linked window. Preserve the current clip and return focus after closing. |
| Per-strip insert bypass | 50 | [`e4bb1aee`](https://github.com/sdevil7th/OpenStudio/commit/e4bb1aeea6b19b08dd60dd16ac0e77bcb1718782) | Toggle an existing insert, confirm its header state, Undo and reopen. Empty chains omit the power button. Sends keep their own controls. |
| Header volume by keyboard | 27 | [`e4bb1aee`](https://github.com/sdevil7th/OpenStudio/commit/e4bb1aeea6b19b08dd60dd16ac0e77bcb1718782) | Escape cancels repeated keys without writing. Single input and change events save independently. Undo, Redo and reload checked. |
| Dock alignment | 26 | [`e4bb1aee`](https://github.com/sdevil7th/OpenStudio/commit/e4bb1aeea6b19b08dd60dd16ac0e77bcb1718782) | Compare fader bounds with master and check rotated touch targets at 1024 × 720. Recheck with the numeric editor. |
| Independent mixer selection | 16 | [`309dfdff`](https://github.com/sdevil7th/OpenStudio/commit/309dfdfff50489a0a38d15787606eeacf65d6577) | Changing tracks retains a multi-clip selection. **Select first clip on track** is explicit. |
| Track mute and solo shortcuts | 27 | [`309dfdff`](https://github.com/sdevil7th/OpenStudio/commit/309dfdfff50489a0a38d15787606eeacf65d6577) | Apply M and S to focused strips or headers using the active profile. Preserve the clip commands in the arrangement. |
| Track removal by keyboard | 27 | [`309dfdff`](https://github.com/sdevil7th/OpenStudio/commit/309dfdfff50489a0a38d15787606eeacf65d6577) | Confirm the intended target, cancel safely, retain focus through slow confirmation, then Undo. Protect the desktop print and locked audio. |
| Focus after a save | 28 | [`309dfdff`](https://github.com/sdevil7th/OpenStudio/commit/309dfdfff50489a0a38d15787606eeacf65d6577) | Consecutive keys, linked-window activation and F6 from a settled slider. Hardware keyboards and screen readers remain unverified. |
| Paste at pointer | 15 | [`6fbb91ba`](https://github.com/sdevil7th/OpenStudio/commit/6fbb91ba6e91c7dc254adab2f028f6ca73f86dca) | Open the paste review at the chosen frame, check the destination rows, cancel or commit without seeking, then Undo, Redo and reload. |
| Source slip | 18 | [`4683aca6`](https://github.com/sdevil7th/OpenStudio/commit/4683aca6a0c53a918896c04ae7d66ed24009443c) | Move the source without moving the clip. Check exact samples, cancel, history and reload. |
| Select tool | 14 | [`fe468aa7`](https://github.com/sdevil7th/OpenStudio/commit/fe468aa7419ca8eea63a8e019cd727b7baae21f4) | Return to ordinary selection with V or Escape. Clear on project replacement. |
| Split tool | 15 | [`fe468aa7`](https://github.com/sdevil7th/OpenStudio/commit/fe468aa7419ca8eea63a8e019cd727b7baae21f4) | Repeat splits with snap preview, cancel stale gestures, respect protected clips and keep custom B assignments. |
| Mute tool | 15 | [`fe468aa7`](https://github.com/sdevil7th/OpenStudio/commit/fe468aa7419ca8eea63a8e019cd727b7baae21f4) | Mute the hit clip on successive taps and Undo the individual edits. |
| Numeric channel gain | 44 | [`a595775d`](https://github.com/sdevil7th/OpenStudio/commit/a595775d73ddd872dde693fe0b5aefecdc905c7d) | Reuse the desktop editor. Validate the 0 dB ceiling, fader endpoints and recalled levels. |
| Numeric master gain | 44 | [`a595775d`](https://github.com/sdevil7th/OpenStudio/commit/a595775d73ddd872dde693fe0b5aefecdc905c7d), [`831004d4`](https://github.com/sdevil7th/OpenStudio/commit/831004d44bc34d96afa7ba2849a2fee30454ecfb) | Reject invalid text and avoid duplicate history for silence. |
| Solo Safe control | 44 | [`5de299d1`](https://github.com/sdevil7th/OpenStudio/commit/5de299d146209dc17afd71c4ab816edf62a61533) | Explicit phone checkbox, context click on either S button and multi-track command. Printed reference excluded. |
| Solo Safe render | 47 | [`5de299d1`](https://github.com/sdevil7th/OpenStudio/commit/5de299d146209dc17afd71c4ab816edf62a61533) | Compare the guide mix before and after a solo. Verify explicit mute, send, stem, bus and master isolation. |
| Solo Safe save and transfer | 49, 83 | [`5de299d1`](https://github.com/sdevil7th/OpenStudio/commit/5de299d146209dc17afd71c4ab816edf62a61533) | Recall snapshots and archives, review desktop returns and reject a peer proposal after isolation changes. Use a current reader when this field is set. |
| Phone mixer visibility | 26 | [`4809f6ff`](https://github.com/sdevil7th/OpenStudio/commit/4809f6ff8e2cfc239cdccf819a7966dfd09c1ca1) | Open directly on strips above MIDI, mastering and automation. Check the active channel and master numeric fields at 320 × 700. |
| Import tempo review | 08 | [`4809f6ff`](https://github.com/sdevil7th/OpenStudio/commit/4809f6ff8e2cfc239cdccf819a7966dfd09c1ca1) | Preserve pending evidence on identical audio and timing. Never reassign an applied tempo's Undo to a later mixer edit. |

Staff reviewed each change above. Chromium, WebKit and Firefox ran in local automation. Phone and tablet sizes were simulated. No physical device or cloud sign-in was used.

## Remaining development and external checks

See the [20 individual PR 44 results and remaining checks](pr-44-qualification.md) for sign-in backoff, device discovery, narrow export sheets, current instrument returns and offline speech.

The [workspace](parity-workspace-capture.md), [timeline](parity-editing-midi.md), [mixer](parity-mixer-routing.md), [processing](parity-processing-delivery.md) and [services](parity-services.md) registers retain the operation-level work outside this pass. The [field ledger](field-9ba1f91a.md) tracks equipment and real-device checks separately. These remain open until the matching evidence exists.
