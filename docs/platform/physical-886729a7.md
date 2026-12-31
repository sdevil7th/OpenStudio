# V2309 physical checks

31 December 2026 · [Checklist](editor-delivery.md#99-workflow-checklist) · [Offline results and APK](offline-8e9ffd44.md#android-package)

The owner authorized this USB pass. The installed private pilot matched the known December 30 test build before update. After update, the installed APK matched the signed `abe68771` package. The saved project digest and account, audio and journal counts were unchanged. The existing project had no active sync link. No live account operation was requested.

For edits and captures, a separate, temporary package with its own Android user ID ran the identical 59 assets from that build. It had a different label, no network permission, no provider configuration and blocked network loads and login. Results below refer to that isolated app unless stated otherwise. No owner project was used for test edits. Evidence is private in `platform-qa/physical-886729a7`. Remaining conditions are listed by ID in the offline results.

| Workflow | Observed on device | Limit |
|---|---|---|
| 84 · Storage | Imported a synthetic clip, undid and redid it. After a forced stop at idle, a cold launch recovered the same project digest and one clip with no pending recording. | Real sync, conflicts and seven-day testing remain separate. |
| 02 · Input | Android default mono captured on the phone. | No independent multichannel sources. |
| 03 · Monitoring | No suitable headset. The monitoring control stayed disabled in both recording settings and Quick. Playback of a synthetic clip advanced the transport. | No return monitoring or listening verdict. |
| 04 · Delay | Rejected 501 ms. Accepted 29 ms as 1,392 samples. Home cleared it. The physical measurement control required loopback confirmation. | No physical loopback performed. |
| 05 · Interruption | The foreground take reopened with 33,600 frames after a cold start. Background capture grew from 44,204 to 157,484 bytes across Home. Launcher returned to Quick. Stop saved 109,440 frames. Two WAV files, two receipts and no partials. Service stopped and the next take defaulted to foreground. | The first harness counted a receipt as a take and stopped the isolated process after the WAV was sealed. The corrected inventory and reopen passed. This does not simulate a killed writer, an incoming call or an unplugged interface. |
| 27 · Workspace | On the installed pilot at 420 × 892 and in the offline 893 × 379 layout, both metronome icons had independent 44-pixel targets. BPM and meter captions aligned. Click-only left the playhead stationary. Returning from FX and nested input settings restored focus. Restored the original rotation lock. | Automated touch through the physical WebView. External keyboard, screen reader and Apple checks remain. |
| 79 · Export | Drew a 125–875 ms loop and independent 250–750 ms edit range on the ruler. Canceling Android Files kept the clip. Retry saved the edit range to a fresh local file. Verified 24,000 stereo frames at 48 kHz and removed the matching test file. | Single short PCM WAV. No listening verdict, external player or cloud destination. |
