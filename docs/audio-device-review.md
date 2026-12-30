# Audio device, latency and recording interruption review

Reviewed November 13, 2026 in the unshipped working tree after
`e989f7af0371e445be88fe5af112bf433fc7d640`. This is roadmap item 5.
Physical interface and platform qualification remains open.

## Inspected paths and changes

The existing `AudioDeviceConfiguration::apply` already validates device names,
preserves explicitly disabled sides, verifies accepted rate/buffer values, and
attempts rollback on failed opens or silent driver substitution. Inactive ASIO
inspection already avoids starting a stream. These paths were retained.

- Device-manager notifications now refresh the cached device catalog. The open
  settings dialog observes cached changes without reopening the device or
  replacing a pending selection. A significant change retires an outstanding
  query, preserves the draft and requires **Retry** before Apply. Older snapshot
  generations and late query completions cannot replace the recovery state.
- Driver errors publish unavailable status even if the driver omits its stop
  callback. Explicit Apply restarts a faulted/stopped device with unchanged
  settings, bypassing JUCE's identical-setup shortcut. A failed transaction still
  attempts rollback; an unavailable previous device is reported honestly.
- Changing device rate preserves transport time in seconds. Start preparation
  rejects invalid rates/blocks before buffer allocation, resets note state and
  refreshes capabilities before streaming. Catalog polling, unchanged Apply and
  a non-restarting control panel no longer re-query streaming capabilities.
- Buffer capabilities carry the rate at which they were observed. Another rate
  is labeled **unverified** until Apply checks what the driver actually opens.
  Inspection does not change an active ASIO rate to manufacture a capability
  table. This is not exhaustive per-rate hardware capability discovery.
- Settings displays driver-reported input/output latency separately from one
  processing buffer. Disabled/unknown sides are not invented as zero; stopped
  devices do not display stale active latency. These numbers are not measured
  round-trip latency and do not include all plugin delays.
- The separate input/output selectors now offer usable **Disabled** choices.
  Previously the word was a disabled placeholder. Input-only callbacks now run
  recording, transport and processing through preallocated internal output
  storage, discarded rather than sent to a nonexistent output. Existing
  output-only and coupled-driver selection rules remain covered; mismatched
  names on coupled devices are rejected before closing the working device.
- Recording and rendering block driver-panel/device changes. An error or
  restart during recording latches an interruption even without a preceding
  stop callback. Further callback/MIDI capture is excluded until the existing
  message-thread recovery finalizes the take once. Retained WAV frames keep
  their original sample rate and duration. The app's existing notification and
  completed-take publication remain in use; recording does not automatically
  resume through a replacement input.

`audioDeviceError` only publishes atomics. Input-only scratch is prepared outside
the processing callback. No new callback allocation, lock or disk access was
introduced by these paths. Offline test engines cannot save device preferences.

## Repeatable validation

Build the desired configuration, then run:

```powershell
tools/run-audio-device-review.ps1 -Configuration Release -Runs 3
tools/run-audio-device-review.ps1 -Configuration Debug
```

The headless fixture installs only simulated device types, calls the production
transaction and engine callbacks, and writes temporary real WAV recordings. It
does not open an app window, physical interface, microphone or vendor panel.
Reports retain executable hashes and refuse to overwrite an existing run.

The captured pre-fix implementation failed 11 of 62 initial assertions. The final
fixture adds six cases and passes all 68 in each of three Release runs and one
Debug run. It covers default/explicit selection, busy/unavailable devices,
permission-safe rollback, silent coercion, disabled sides, capability caching,
catalog changes, status/error recovery, transport time, panel guards, input-only
recording and exact retained WAV frame/rate/duration boundaries.

Frontend coverage includes six focused session/latency tests and the full 3,705
test suite. `tools/audio-device-browser-review.js` uses a simulated bridge in real
Chromium: 16 behavior/layout checks cover 1440/900/480 px widths, latency labels,
focus, pending edits, disconnect/retry/apply, stale queries, recording guards and
disabled-side selection. Screenshots were inspected. These browser checks do not
qualify native WebView or a driver panel.

Related Release validation passes 63 MIDI/CLAP assertions, nine existing MIDI
cases, 51 streaming assertions and 436 export checks. These suites overlap and
their totals are not a count of distinct new tests. See the [dated QA entry](testing.md#audio-device-latency-and-recording-interruption-november-13-2026)
for build evidence and artifacts.

## Remaining qualification

**Not_asserted:** actual USB unplug/replug, exclusive-device contention, clock
switching, interface panel behavior, sustained microphone capture, physical
loopback latency, audible continuity and Windows/macOS/Linux hardware coverage.
The simulated restart/error fixture proves retained-frame boundaries, not driver
behavior or perceived sound quality. Rate/buffer rejection remains possible and
rollback can fail if the previous interface is gone.

**Diagnostic_only:** driver latency readback and existing callback/storage
timings. No new CPU-headroom or latency improvement is claimed.

**Fail retained:** earlier item 1 deadline failures and documented automation
qualification failures are not waived. Current follow-up priorities are in the
[roadmap](roadmap.md#remaining-work-after-the-items-1-8-follow-up-review).
