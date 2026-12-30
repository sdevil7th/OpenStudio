# Field checks from cfa09f1d

30 December 2026 · [Earlier results and priority order](pr-44-qualification.md) · [Checklist](editor-delivery.md#99-workflow-checklist)

The owner kept the phone and both sync accounts offline. Only brief input metering was authorized on the iD14. All projects were isolated fixtures. The following results apply to local behavior. Device, listening and live-provider requirements remain separate. The private evidence directory is `platform-qa/field-cfa09f1d`.

## 1 · Personal sync

- [x] **84** Reproduce script loading, message decoding, worker construction and posting failures. Fixed all four so an edit, foreground return, manual retry or restart cannot erase the saved one-minute wait. A retired worker cannot publish a stale revision.
- [x] Open 150 and 512 encrypted Hugging Face revisions. There were 450 and 1,536 revision downloads before the fix. The helper now makes 150 and 512 respectively. It still lists three times, checks the current digest, refuses a late successor and starts the next command without a cache. Only sealed metadata stays in memory. Audio pages stay outside the cache.
- [x] Verify progress during a long transfer, verified uploads and corrupt readback. A simulated provider clock crosses ten minutes in the 512-version case. Only actual remote work can extend the ten-minute idle budget, at most once per 30 seconds. The cloud command has an absolute one-hour ceiling. The local job budget stays at 31 minutes. These are limits, not measured service times.
- [x] Pass 74 desktop and 215 portable sync cases, cloud and web type checks, 54 Python sync tests and 39 Node checks with two conditional skips. The Mac Debug app rebuilt, signature and packaged UI matched, and its helper passed isolated process restart, encrypted restore, exact stereo PCM and disconnect for both providers. Six separate browser library wait cases passed. A library-only run now rejects incompatible long-test options. Drive retirement counts require confirmed successful responses.
- [ ] Seven real days against both providers, private gateway check and phone → desktop → phone return. Confirm conflict handling, audio and plug-in references, ownership and cleanup on real accounts. No account or publishing action in this pass.

## 2 · Inputs and monitoring

The mixed recording, transport, storage and layout suite passed 201 tests and skipped 87 conditional cases. The Android host tests passed 20 cases without a device. Staff reviewed the coverage and meter evidence. Source logs are `id14-meter`, `p2` and `android-host`.

- [x] **02** Open only the named Audient iD14 in a fresh local browser profile, read two meters and release the stream. macOS listed 12 inputs and six outputs at 44.1 kHz. Chromium opened a single stereo stream at the device rate and reported it ended. No input rose above the −72 dBFS display floor. This is diagnostic_only. No recording, monitoring, playback or device settings changed in this check.
- [ ] Drive independent physical inputs and check channel order and isolation. Browser simulations covered split channels, remapping, missing inputs and interrupted journal recovery.
- [x] **03** Verify simulated headphone acknowledgement, bypass reset, monitoring cancellation and route loss.
- [ ] Check the real monitored route and unplug behavior with a confirmed safe path.
- [x] **04** Exercise synthetic return timing, clipping refusal, rate changes, manual correction and partial-take recovery.
- [ ] Repeat electrical latency measurements at each rate and buffer. There was no loopback cable.
- [x] **05** Check simulated device discovery, removal, consent reset, host recovery and Android interruption guards.
- [ ] Check physical USB and Bluetooth changes, calls, lock and permission loss on devices.
