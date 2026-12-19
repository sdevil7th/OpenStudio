# Modal sizing review · December 17, 2026

## Regression and correction

The responsive conversion changed fixed dialog widths to `w-full` plus
size-specific maximum widths. Metronome Settings and Keyboard, Mouse &
Trackpad both retained `max-w-full`. That rule came later in the generated
CSS and won at equal specificity. Both panels expanded to the width of the
window minus 16 CSS pixels on either side.

The [shared size definitions](../frontend/src/components/ui/Modal/Modal.types.ts)
now set the width itself to the smaller of the available space and the
desktop size. Both conflicting overrides were removed. A caller can still
set a narrower maximum such as the routing panel's 560 px limit.

| CSS viewport, 100% | Metronome before | Metronome after | Keyboard before | Keyboard after |
| --- | ---: | ---: | ---: | ---: |
| 3840 × 2160 | 3808 | 600 | 3808 | 900 |
| 2560 × 1440 | 2528 | 600 | 2528 | 900 |
| 1920 × 1080 | 1888 | 600 | 1888 | 900 |
| 480 × 540 | 448 | 448 | 448 | 448 |

## Scope

The source audit covered 65 shared `Modal` instances. Eight retained
custom classes after the correction. Preferences uses the same 700 px
limit as its size. Track Routing narrows its panel. Script Editor specifies
height. Speech & Voices styles its own frame. NAM preset prompts, the
library and Save Tone use custom bounded styles.

The custom dialog review included the Command Palette, Help Reference,
FX chain, Plugin Browser, MIDI FX, Correct Pitch, impulse response progress,
the two timeline prompts, sampler root note, piano roll dialogs and NAM
calibration and advanced controls. Full-window backdrops and the in-rack
inspector were distinguished from floating panels. No other occurrence
of the conflicting shared width and maximum was found. This was a source
audit. The measured panels are the five below.

## Chromium results on Windows

**Pass** · Five scale groups completed, covering 85 panel measurements.
The [Playwright spec](../frontend/e2e/modal-sizing.spec.ts) opened the
dialogs through the menus and transport. It verified width, horizontal
centering, vertical bounds, the close button, and horizontal overflow in
the panel's immediate sections. The frontend E2E type check passed.

| Dialog | Desktop limit, CSS px | 480 × 540 | 360 × 640 |
| --- | ---: | ---: | ---: |
| Add Multiple Tracks | 400 | 400 | 328 |
| Metronome Settings | 600 | 448 | 328 |
| Preferences | 700 | 448 | 328 |
| Keyboard, Mouse & Trackpad | 900 | 448 | 328 |
| Script Editor (Lua) | 1160 | 448 | 328 |

For each 1920 × 1080, 2560 × 1440 and 3840 × 2160 display, Chromium used
an isolated device scale factor of 1, 1.25, 1.5, 1.75 or 2. The viewport
dimensions were divided by that factor and rounded to whole CSS pixels.
The 4K case at 150% therefore used 2560 × 1440 CSS pixels. All five panels
reached their desktop limits in each 4K case. At 1080p, Script Editor
contracted to 1065 CSS pixels at 175% and 928 at 200%. Both compact
viewports were additional 100% checks.

Windows desktop settings were unchanged. A separate packaged Debug
WebView2 check at the actual 150% scale and a 1280 × 800 CSS viewport
measured Metronome Settings at 600 px, Keyboard, Mouse & Trackpad at
900 px and Preferences at 700 px. It exercised all three monitoring
choices through JUCE. The MIDI selector now allocates space for the
channel independently, so All Inputs and Ch 10 both fit in the default
track header. See the [recording review](recording-review-2026-12-17.md).

Physical DPI transitions, native plugin windows, other platforms and
exhaustive nested control states remain outside these measurements. The isolated Vite
run logged unavailable native startup reporting because the JUCE host
was absent. The browser rendered the application and all tested dialogs.

## Reproduction and local evidence

Run from `frontend` in PowerShell with the test port free.

```powershell
$env:OPENSTUDIO_E2E_PORT = '53127'
npm run test:e2e:types
npm run test:e2e -- e2e/modal-sizing.spec.ts --project=chromium --output=../output/playwright/modal-sizing-review/recheck
```

The local [evidence folder](../output/playwright/modal-sizing-review/)
holds the original 100% reproduction in `before` and the final matrix in
`verified`. Each scale has a `measurements.json` report. The original run
failed the six affected desktop width assertions. An intermediate run in
`after` failed to open Keyboard, Mouse & Trackpad at two scales using a
direct store call. The final test uses the actual Options menu for every
scale. Playwright stopped its isolated server on port 53127 after testing.

| 4K screenshots | Original | Corrected |
| --- | --- | --- |
| Metronome Settings | [Before](../output/playwright/modal-sizing-review/before/modal-sizing-Windows-layou-c3f24-dths-stay-bounded-on-resize-chromium/dialog-600-at-3840.png) | [After](../output/playwright/modal-sizing-review/verified/modal-sizing-Windows-layou-c3f24-dths-stay-bounded-on-resize-chromium/dialog-600-at-3840.png) |
| Keyboard, Mouse & Trackpad | [Before](../output/playwright/modal-sizing-review/before/modal-sizing-Windows-layou-c3f24-dths-stay-bounded-on-resize-chromium/dialog-900-at-3840.png) | [After](../output/playwright/modal-sizing-review/verified/modal-sizing-Windows-layou-c3f24-dths-stay-bounded-on-resize-chromium/dialog-900-at-3840.png) |
