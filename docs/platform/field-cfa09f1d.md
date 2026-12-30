# Field checks from cfa09f1d

30 December 2026 · [Earlier results and priority order](pr-44-qualification.md) · [Checklist](editor-delivery.md#99-workflow-checklist)

The owner kept the phone and both sync accounts offline. Only brief input metering was authorized on the iD14. All projects were isolated fixtures. The following results apply to local behavior. Device, listening and live-provider requirements remain separate. The private evidence directory is `platform-qa/field-cfa09f1d`.

## 1 · Personal sync

- [x] **84** Reproduce script loading, message decoding, worker construction and posting failures. Fixed all four so an edit, foreground return, manual retry or restart cannot erase the saved one-minute wait. A retired worker cannot publish a stale revision.
- [x] Open 150 and 512 encrypted Hugging Face revisions. There were 450 and 1,536 revision downloads before the fix. The helper now makes 150 and 512 respectively. It still lists three times, checks the current digest, refuses a late successor and starts the next command without a cache. Only sealed metadata stays in memory. Audio pages stay outside the cache.
- [x] Verify progress during a long transfer, verified uploads and corrupt readback. A simulated provider clock crosses ten minutes in the 512-version case. Only actual remote work can extend the ten-minute idle budget, at most once per 30 seconds. The cloud command has an absolute one-hour ceiling. The local job budget stays at 31 minutes. These are limits, not measured service times.
- [x] Pass 74 desktop and 215 portable sync cases, cloud and web type checks, 54 Python sync tests and 39 Node checks with two conditional skips. The Mac Debug app rebuilt, signature and packaged UI matched, and its helper passed isolated process restart, encrypted restore, exact stereo PCM and disconnect for both providers. Six separate browser library wait cases passed. A library-only run now rejects incompatible long-test options. Drive retirement counts require confirmed successful responses.
- [ ] Seven real days against both providers, private gateway check and phone → desktop → phone return. Confirm conflict handling, audio and plug-in references, ownership and cleanup on real accounts. No account or publishing action in this pass.
