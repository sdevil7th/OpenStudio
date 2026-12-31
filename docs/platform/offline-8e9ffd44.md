# Offline checks after PR 44 verification

31 December 2026 · Started at `8e9ffd44`. [99 workflows](editor-delivery.md#99-workflow-checklist) · [Physical results](physical-886729a7.md)

The checks below use synthetic projects, intercepted storage and local tools. Test groups overlap. A local pass does not certify physical hardware, provider availability or sound quality. Private evidence stays on BLR-SSD under `platform-qa/remaining-8e9ffd44`. No production deployment or physical phone session.

## Android package

The private debug APK from `abe68771` is `Developer/Builds/OpenStudio/Android/abe68771/OpenStudio-Android-pilot-abe68771.apk` on BLR-SSD. Its adjacent SHA-256 file contains the following digest.

```text
7e5733770a4c0060a730c9838d0ef3c18670529715813c047a042f09ff9ce703
```

Built offline from a Git archive with Node 26.15.1. Verified the expected debug signer, package, manifest, alignment, permissions, four ABIs, license files and 56 assets against the working web build. Lint reported no errors and three warnings about attribute availability, WebView JavaScript and a possible layout simplification.

Android 36 emulators ran that APK at 412 × 815 and 815 × 384 CSS pixels on the virtual phone and 1280 × 720 and 800 × 1200 on the virtual tablet with synthetic audio, no accounts, no microphone and no speaker output. Import, recording setup, Inputs, Monitor, Delay, nested latency settings, Undo and Redo passed. Both metronome buttons were icon-only, with separate 44 × 44 targets reachable by center hit testing before and after rotating in the latency dialog. No horizontal overflow was measured on those screens. The disposable emulator data was removed after the checks. The [subsequent V2309 pass](physical-886729a7.md) used this pilot and a separate offline test package.

## Priority 1 storage

### 84 Cloud library

Fixed two automatic retry errors. Moving the system clock back while Studio was open could delay an upload again after its wait expired. A late rate limit from an earlier login could also discard the new login’s wait. All three new regression cases failed before the fixes. All 216 storage tests passed afterward. The packaged Mac helper completed fresh encrypted transfers, restore and disconnect against local Drive and Hugging Face fixtures.

Repeated the offline endurance test before and after the sync changes. Two isolated clients per provider renewed for 32 simulated days in Chromium. The pending offline edit survived a slow open, stalled save, reload and retry. First requests after the forced stall arrived after 60.730 s for Drive and 60.848 s for Hugging Face. Each restored mix matched the reference audio over all 96,000 frames. Drive retired eight old revisions. Hugging Face retained its history under the current policy. Neither run retired media chunks. These simulated dates do not replace a live provider test.

The initial Hugging Face stem transfer timed out in the fixture at four minutes. With a longer wait tied to successful fixture writes, the first save took 261.371 seconds and the second client restored the backing track and all 12 stems. This is a diagnostic_only local timing under the app's request limits. From minute four, the test stops waiting for the initial save if no new write was confirmed in the previous minute. This wait is capped at ten minutes. Restore and later edits have independent deadlines. The provider limits are unchanged.

For slower transfers, Studio shows the number of verified parts before final checks. It includes unchanged parts whose provider metadata still matches the stored verification. The counter cannot mark a revision saved or keep a stalled worker alive. All 219 storage cases passed. Chromium, Firefox and WebKit displayed progress in a 320-pixel Drive session, restored 13 clips and received the next edit. The same progress check passed for Hugging Face in Chromium. Its initial save took 261.408 seconds. All four checks used the same editor build. After reloading the restored sessions, the stereo WAV samples matched the 96,000-frame reference in each case. Private login replacement and cancellation passed across all three engines. The library remembered the provider wait during reopen, join and comparison for both services in all three engines.

**Still needed** — Seven actual days using authorized storage on both providers, a phone → desktop → phone edit cycle and gateway validation. Restart still depends on a usable saved clock.

## Priority 2 recording and routing

### 02 Multiple inputs

Checked independent channel routing, recovery after unplug and interrupted paired takes. Android recorder host tests passed using local fixtures. The full recording and routing suite passed 261 cases across Chromium, WebKit and Firefox without skips. WebKit uses a private synthetic stream and output for punch, monitor bypass and MIDI-follow recording.

**Still needed** — Drive each physical pin separately and confirm order, isolation and removal.

### 03 Monitoring

A silent output check now closes its temporary context and times out after five seconds if a driver hangs. Verified that a late reply cannot replace the last approved output or a successful retry. User permission prompts are separate.

**Still needed** — Approved headphone monitoring and physical disconnects on each device.

### 04 Input delay

Checked sample compensation, lost base latency, manual settings, rescans and simulated measurement failure. The same 44 CSS pixel minimum was checked across rotations in all engines using the in-page element geometry.

**Still needed** — Repeated physical line-level loopback on each route, sample rate and buffer.

### 05 Hardware interruption

Exercised input change, page hide, interrupted recording and recovery, including host-side Android lifecycle tests. Firefox ignored injected track events. The test then stopped the simulated track or marked it muted to verify the recorder also detects silent changes.

**Still needed** — Actual USB and Bluetooth changes, calls, process death and permission withdrawal.

## Priority 3a workspace

### 27 Keyboard focus

Expanding the compact layout reused the title button for a different command. Closing nested Input settings now returns to Session options across layout changes. Reproduced in Chromium first. Both resize directions passed in Chromium, Firefox and WebKit.

At 815 × 384 the tempo prompt leaves about 99 pixels for the first 116-pixel track. The lower edge of the control row can extend below the scrollable viewport. The browser test rotates after import, checks the centers of Mute, Solo and FX before scrolling, brings both toggles fully into view, taps each one and undoes each change. It opens track FX and checks that focus returns. The tempo decision remains available.

**Still needed** — Physical keyboard, screen reader, tablet split view and OS dialogs.

## Priority 3d vocals and delivery

### 53 Vocal tuning

Checked dry and tuned paths, silent input, bypass, cancellation and desktop tuning review in the live and delivery suite. All three engines now exercise the live tuner, retuning and release. The synthetic source supplies real silent frames by summing opposite signals. A zero-gain branch can disappear from a Firefox graph, which tests input loss instead. No microphone was opened.

**Still needed** — A monitored vocal take on the approved route, latency under load and listening.

### 79 Media export

Added an opt-in 121-second synthetic sweep plus 137 frames. FFmpeg verified both channels around each 256-packet boundary. A separate [macOS 26+ reader](../../tools/platform/check_export.swift) checked the stream format, counts and video cover. Both decoders read all 22 files at 48,001 or 5,808,137 frames. Three engines produced WAV, AIFF and FLAC. Only Chromium produced M4A and MP4.

**Still needed** — Platform pickers, very large media, sharing interruptions, other destination players and listening.

## Priority 3e instruments and hardware

### 31 MIDI ports

Reproduced a port vanishing or being silently replaced with a key held. Playback and MIDI Thru now check port identity on their existing heartbeat. The replacement receives no messages. A failed reset keeps its warning.

**Still needed** — USB connection, held key release, cable loss and reconnect on physical hardware.

### 34 MPE and expression

Exercised per-note pressure, pitch and slide, import, patch zero, keyswitches, history and reopening in the instrument suite.

**Still needed** — Confirm MPE zones, pressure, bends and sustain on a physical receiver.

### 56 NAM Rack

Checked monitoring loss, saved guitar models, relinking, bypassed cabinets, latency guards, effect order and dry recovery using controlled inputs.

**Still needed** — Sustained heat, real instrument monitoring and a listening check for the chosen amp and cabinet.

### 57 Native returns

Repeated 18 desktop synth, piano and drum returns with ordered effects, plus six AmpliTube 5 VST3 returns through three engines. Recall and reopen matched controls and PCM. Active and bypassed paths differed as expected.

**Still needed** — Physical transfers, other plug-in vendors, automation and MIDI effects. This Mac build lacks Audio Unit hosting.

### 59 Hardware sync

Checked clock follow, transport, timecode, feedback and output loss. Playback checks every 250 ms and Thru every 200 ms without adding timer or MIDI traffic. Background throttling may delay detection.

**Still needed** — Connect four real ports and verify clock loss, locate, feedback and disconnects.

## Priority 4a separation and private render jobs

### 60 Six stem separation

BS-RoFormer SW separated 528,137 synthetic frames in Chromium. Cancel, pause after window one, reload, fresh approval, resume, six-track review, insertion, Undo, Redo and reopening passed. The local run took 194 s including test interactions. No model is packaged.

**Still needed** — Sustained physical-device memory, heat, interruption, a full song and listening. Time is diagnostic_only.

### 61 Twelve stem separation

DeFormer S repeated that recovery sequence with 528,137 frames and twelve tracks. DeFormer M completed the same recovery with 192,037 frames and six grouped tracks. These private noncommercial runs took 239 s and 301 s respectively including test interactions. WebKit and Firefox also passed the synthetic worker and real local storage tests.

**Still needed** — Check sustained separation on target devices and listen to the outputs. Timings are diagnostic_only. The M run here did not exercise twelve individual outputs.

### 65 Song generation

Exercised encrypted requests, seed zero, missing assets, cancellation, reply validation and reversible import. The music reply was a transport fixture. The installed ACE-Step directory has no complete compatible XL Turbo model. No weights were fetched or remote generation used.

**Still needed** — Run the actual model on a compatible installed runtime with enough local storage and assess execution and output.

### 73 Speech and translation

All three browsers returned short phrases through the local Mac voices in 13 languages, inserted audio and undid it. Checked English to Spanish through local OPUS. Also exercised the installed helper, including English and Arabic speech.

**Still needed** — More language pairs, dialogue timing against real takes, physical output changes and human listening.

## Priority 4b picture and dialogue

### 76 Picture timing

Used a silent 30-minute VP8 source. In 120 seconds of continuous playback near its end, the 95th percentile absolute difference between video and the displayed cursor was 41 ms in Chromium, 42 ms in WebKit and 52 ms in Firefox. No rewinds. Firefox sought once. All engines also followed three short loops with no missed wraps. Seek, relink, stills and handoff checks passed.

**Still needed** — Full-length playback on target devices, actual render and lip sync. The sampled cursor differences are diagnostic_only.

### 77 Dialogue recording

The guided take test now runs in all three browsers. A denied permission followed by two controlled worklet takes produced separate muted candidates of 57,600 samples with distinct expected levels in the editable ZIP. Also checked approval changes, cue review and desktop returns.

**Still needed** — Real spoken take, punch, returned edits, private monitoring and listening at joins.

## Priority 5 artist workspace

### 94 Artist dashboard

Private listening now starts with the code hidden. Hiding the page stops and disconnects an active source, hides the code again, clears sharing approval and cancels preparation before file handoff. A picker already open can cancel or finish. On the Android phone and tablet emulators, pressing Home hid a revealed code. Returning required fresh consent. The code could still be revealed and cleared. No plaintext code or file was sent elsewhere. Verified retry, excerpt boundaries, timed feedback, private actor isolation, recovery after host restart, handoff to a second temporary host, erasure and showcase races on loopback.

**Still needed** — Independent physical devices, native file pickers and a privacy review before any wider rollout. No public room, feed, paid service or publication was enabled.
