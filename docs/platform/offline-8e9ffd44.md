# Offline checks after PR 44 verification

31 December 2026 · Started at `8e9ffd44`. [99 workflows](editor-delivery.md#99-workflow-checklist) · [Physical session](consolidated-06a954ea.md#one-physical-session-when-requested)

The checks below use synthetic projects, intercepted storage and local tools. Test groups overlap. A local pass does not certify physical hardware, provider availability or sound quality. Private evidence stays on BLR-SSD under `platform-qa/remaining-8e9ffd44`. No production deployment or phone session.

## Priority 1 storage

### 84 Cloud library

Fixed two automatic retry errors. Moving the system clock back while Studio was open could delay an upload again after its wait expired. A late rate limit from an earlier login could also discard the new login’s wait. All three new regression cases failed before the fixes. All 216 storage tests passed afterward. The packaged Mac helper completed fresh encrypted transfers, restore and disconnect against local Drive and Hugging Face fixtures.

**Still needed** — Seven actual days using authorized storage on both providers, a phone → desktop → phone edit cycle and gateway validation. Restart still depends on a usable saved clock.

## Priority 2 recording and routing

### 02 Multiple inputs

Checked independent channel routing, recovery after unplug and interrupted paired takes. Android recorder host tests passed using local fixtures.

**Still needed** — Drive each physical pin separately and confirm order, isolation and removal.

### 03 Monitoring

A silent output check now closes its temporary context and times out after five seconds if a driver hangs. Verified that a late reply cannot replace the last approved output or a successful retry. User permission prompts are separate.

**Still needed** — Approved headphone monitoring and physical disconnects on each device.

### 04 Input delay

Checked sample compensation, lost base latency, manual settings and simulated measurement failure.

**Still needed** — Repeated physical line-level loopback on each route, sample rate and buffer.

### 05 Hardware interruption

Exercised input change, page hide, interrupted recording and recovery, including host-side Android lifecycle tests.

**Still needed** — Actual USB and Bluetooth changes, calls, process death and permission withdrawal.

## Priority 3a workspace

### 27 Keyboard focus

Expanding the compact layout reused the title button for a different command. Closing nested Input settings now returns to Session options across layout changes. Reproduced in Chromium first. Both resize directions passed in Chromium, Firefox and WebKit.

**Still needed** — Physical keyboard, screen reader, tablet split view and OS dialogs.

## Priority 3d vocals and delivery

### 53 Vocal tuning

Checked dry and tuned paths, silent input, bypass, cancellation and desktop tuning review in the live and delivery suite. Clock and routing guards were exercised without a microphone.

**Still needed** — A monitored vocal take on the approved route, latency under load and listening.

### 79 Media export

Added an opt-in 121-second synthetic sweep plus 137 frames. FFmpeg verified both channels around each 256-packet boundary. A separate [macOS 26+ reader](../../tools/platform/check_export.swift) checked the stream format, counts and video cover. Both decoders read all 22 files at 48,001 or 5,808,137 frames. Three engines produced WAV, AIFF and FLAC. Only Chromium produced M4A and MP4.

**Still needed** — Platform pickers, very large media, sharing interruptions, other destination players and listening.
