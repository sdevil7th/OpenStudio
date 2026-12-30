# Instruments, effects, routing and controller input

**Private build `91dc7cd` · 28 December 2026**. Both repositories use `codex/web-mobile-platform`. This work started at application `ebfafd3` and website `9779a91`. The [earlier editor guide](advanced-editing.md) covers selection, timing, comping and transfer. The matching private website notes are at `e61c1e9`. The live pilot still uses the previous online editor.

## Build a mix

| Task | Where to start | What to expect |
|---|---|---|
| Change a factory sound | **Instruments** | Edit one of twelve starter sounds in [Basic Synth, Drums, Piano and Clean Guitar](instrument-voices.md). Compare a draft, loop it, apply it, then add or update the track. Export a local preset for other projects. Existing unedited patterns retain their original rendering. |
| Mix the drum pieces | **MIDI → Repeat on timeline → Separate drum tracks** on a new kit | Create editable clips per used pad in one Undo step. The hats stay together so a closed hit can stop an open one. Adjust individual track levels after splitting. |
| Set up a clip rack | **More edits → Effects, pitch & NAM → FX rack** | Add a gate or expander, saturation, chorus, flanger, phaser or limiter. Choose one mode per device. Reorder, bypass, compare Dry and Wet, print or restore. [Rack details](effect-controls.md) cover limits and saved settings. The new effects process clips offline. Live channel width and saturation remain separate. |
| Feed a bus | **Mixer and recording settings → Channel FX & sends** | Leave the main output on for a parallel path or turn it off for sends only. Set each send's tap point, volume, balance, mute and polarity. **Group routing & receives** edits incoming feeds, connects groups and prevents cycles. Four groups are available. |
| Ride a send | **Automation target** when stopped, **Write target** during playback | Use the [mixer](mixer-controls.md) to edit points, trim a region or write with Touch and Latch. Disable looping to write. A whole pass is one Undo. A removed send's inactive lanes return when the destination is reconnected. |
| Connect a controller | **Instruments → MIDI** or **Mixer and recording settings → MIDI Learn** | The Android package accepts foreground USB MIDI input. Supported browsers use Web MIDI. [Learn](midi-learn.md) an absolute CC or pad, cross the stored value to pick up a fader, then move several controls together. After 350 ms idle, the gesture commits as one edit. Keep the panel open and reconnect after leaving. |
| Print a mix or stems | **Export → Render settings** | Choose WAV or [16/24-bit FLAC](flac-export.md), whole session or a range, track stems, regions or a track-by-region matrix. Normalize a batch with a common gain. **Add to render queue → Queue this mix** takes a separate project copy. Keep the queue open while rendering. [Queue recovery](render-parity.md#queue-a-local-render) explains pause, restart, Save result and removal. |
| Review a proposed mix | **Private collaboration** in a paired local review | [Suggest mix changes](../../frontend/web/collaboration/README.md#review-a-mixer-proposal) for up to eight controls. The recipient can decline, audition or apply selected values with one Undo. Conflicting values need review. No media changes are applied automatically. |

## Compatibility and storage

- Keep an **Editable project · ZIP** for recall on the same or a compatible newer portable version. Earlier readers may reject new patches, effects and routing. For desktop interchange keep the original desktop project and a rendered mix too. The arrangement transfer carries printed instruments and effects. It flattens part of the main path and omits additional sends. A parent group WAV already contains its child paths.
- MIDI mappings, output presets and queued renders stay on the device. The queue holds four jobs within a combined 1 GiB. Finish a job to release its input snapshot. Verify the saved download and remove the job to reclaim the remaining space. Restarting a batch preserves completed files. The unfinished file starts over. Interrupted Android saves can leave a partial copy at the chosen destination.
- This build uses the existing desktop synth helpers where portable and keeps the separate editor, storage and audio host. It adds no recurring service or permission. Google Drive and Hugging Face remain optional. The tests use simulated accounts. Automatic cleanup of managed Drive history is reversible. Remote Hugging Face deletion stays disabled until a safe version-specific recovery mechanism is available.

## Local packages

On the external SSD, open `Developer/Builds/OpenStudio`. The APK uses the existing private debug registration. The ZIP contains a static web app for an isolated secure origin with offline support. The local HTML gallery needs no server.

| File | SHA-256 or contents |
|---|---|
| `Android/91dc7cd/OpenStudio-Android-pilot-91dc7cd.apk` | `dbc2282e1ef2a139aaabdc6af2f2bc61c8889853e8f69d3c3673be0769b4a87a` |
| `Web/91dc7cd/OpenStudio-Web-preview-91dc7cd.zip` | `363c19aa6871ba57469eab7d466b2c4dde8252c3de9c685af03b00f310110227` |
| `Web/91dc7cd/OpenStudio-editor-review-91dc7cd.html` | 24 views across 12 topics, captured before the storage recovery correction. No UI changes separated the captures and final build. |

Use `91dc7cd` in preference to the superseded QA package `a6b96a7`. Save completed results from the previous package before upgrading. Incomplete jobs from that experimental queue must be queued again. The earlier `7813f15` build had no queue.

## Remaining work

1. **Editor and audio.** Verify hardware MIDI and monitoring on Android phones and tablets and Apple web apps. Extend changing-meter support, same-track overlaps, device routing and instrument coverage. MIDI controller support currently excludes output, clock, relative encoders, motor feedback and MPE. There is no browser host for desktop plug-in binaries. NAM live support depends on the rig and the device check.
2. **AI and stems.** Run the [offline readiness check](../../tools/platform/stem-handoff.md#check-an-installed-model-before-sending-audio) on a validated, authorized installation before inference. Local checks found a compatible DeFormer adapter and the BS-RoFormer configuration. Checkpoints, compatible runtimes and the pinned DeFormer inference source are absent. DeFormer remains restricted to eligible noncommercial use. ACE-Step is unqualified. No model jobs or hosted fallback ran.
3. **Collaboration and creators.** Review supports selective changes and exchanges. Simultaneous editing of project media and a generally available moderated network remain open. The community test service is local. Keep public hosting, paid processing and royalties outside the free operating plan.
4. **Qualification and publishing.** Check provider renewal over seven days, offline conflicts across physical devices, Apple Home Screen storage and downloads, external audio interfaces, latency, accessibility and listening. Keep downloads, general access, promotion and store publishing on hold through development and release review.

## Evidence

See the [work log](work-log.md) for the failed attempts and corrections. Local evidence lives under `Developer/Builds/OpenStudio/platform-qa/routing-ebfafd3`. Use `validated/` for final editor artifacts and `verified/` for the desktop, Android host, service checks and the earlier editor run.

- **pass** · Web type checks, 639 portable tests and 26 desktop project checks. The final browser suite passed 392 cases across Chromium, WebKit and Firefox with zero failures. Seven cases were skipped for unavailable microphone, MediaStream or directory fixtures. [Queue regressions](../../frontend/web/e2e/render-queue.spec.ts) cover source independence, removal, recovering a normalized batch after termination, damaged records, changed settings and stale staging.
- **pass** · 4,539 desktop unit tests and 65 desktop browser tests. The macOS CMake Debug build succeeded. The packaged web UI matched the desktop bundle and the JS and CSS hashes matched the baseline. No changes to `Source` or `frontend/src` in this development range.
- **pass** · Android assembly, ten Android host tests, signing, alignment, four ABIs, permission and editor asset checks. Lint reported six warnings and zero errors. Web and desktop builds emitted bundle size warnings, and the desktop build emitted a Tailwind source map warning.
- **pass** · Six simulated direct provider tests, three managed Drive retention checks, local folder recovery, offline update and rollback, 32 local auth checks, three community checks and four website entry checks. No new live accounts or public changes.
- **pass** · All 513 legacy instrument fixtures matched at 17,852,400 sample positions. [FLAC reference checks](flac-export.md) covered 260 byte-exact PCM comparisons and a 30-minute synthetic stream. Each browser exported 43,200,000 frames with 16 source tracks. A 15-second capture with simulated input and 31 backing tracks had zero pending writes.
- **diagnostic_only** · Synthetic response, throughput, memory, peak and compression measurements. **not_asserted** · Audible quality, hardware response, long recording endurance or full desktop parity.
- **pass** · Android 16 emulators, phone and tablet. On the corrected APK both completed an offline upgrade, opened USB MIDI discovery without a connected device, rendered a local WAV and restored it after a cold start. The verification covered six cold starts and 36 screen hashes in `emulator/recovery/verified.log`. The preceding build's separate 93-screen session and control checks are in `emulator/compat/verified.log`.
