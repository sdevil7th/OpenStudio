# OpenStudio visual repairs and qualification

14 December 2026 · Development checkout based on `e989f7af` with local changes

[Latest comparisons](../output/playwright/p2-dec14/index.html) · [Offline ZIP](../output/playwright/p2-dec14/OpenStudio-visual-review.zip) · [Earlier repairs](../output/playwright/repairs-dec14/index.html) · [Priority plan](visual-qualification-plan.md) · [Original gallery](../output/playwright/visual-qualification-dec14/index.html) · [Scenario inventory](ui-coverage-inventory.json)

This review covers specific defects in the plan. The whole-app visual gate remains open. The inventory contains 243 feature declarations and 284 component or window sources. Of these 527 entries, 128 have 247 scoped records and 399 have no mapped evidence. Only the named interactions, builds and environments below are covered. All image and log paths in this report are local to `output/playwright/repairs-dec14/` unless otherwise indicated. Evidence includes fixtures as well as real window captures.

The [latest results](#native-windows-and-editor-coverage) cover the subsequent Mac WebKit views, two Linux virtual screens, Windows scaling and third-party editors. The earlier measurements below are retained for comparison.

## P0 · Controls and windows

| Reproduction | Change and measured result | Evidence |
| --- | --- | --- |
| Light dialog text nearly disappeared | Theme colors for app dialogs, About and recovery. Opaque body samples for Confirm, Prompt and Alert measured 17.4 to 1 against white, previously 1.26. The About heading measured 14.2. Composited pixel contrast needs a separate check. | `contrast/results.json`, 36 captures across three themes |
| Close hit Snap and the inspector ran below the screen | Clip Properties uses the workspace height with a fixed header and scrolling content. All seven layouts reached Lock and Close at center and side points. A real click closed the inspector without changing Snap. Two layouts used 100 tracks × 100 clips with mixed Arabic, Bengali, Hindi and Japanese labels. | `final-ui/results.json`, 640 × 480 to 2048 × 1152, simulated DPR 1 to 2 |
| Onboarding obscured Mixer | The tip stays within the workspace above an open mixer. An earlier attempt hid the tip on normal startup. Retested with the tip present, detached the populated mixer by mouse and observed a separate MIDI editor. | `mixer-final/responses.json`, `mixer-final/shots.json` |
| EQ panels exceeded the viewport | View, References, Peaks and Display use the shared popup placement calculation, constrain height, reposition on resize and release listeners on close. An initial rectangle check missed 37 pixels hidden behind the output strip. The final popup uses the editor scroll area. Intersection was 100% for all 12 cases at widths 640, 940 and 1280 before and after shrinking. Escape restored focus in 12/12. | `eq-verified/results.json`, `eq-regression2.log` (failure), `eq-regression3.log` (pass with display edits and zero parameter writes) |
| Folders displaced the plugin list | Folder management scrolls separately. With 150% text at 800 × 540 the result viewport went from 48 px below the window to 125 px inside it. Twelve synthetic scan states cover progress, partial results, skip reasons, failure, blocked item and rejected retry. | `final-ui/results.json`, `scan-ui/results.json` |
| Lua appeared blank | A software framebuffer batches drawing and releases its graphics context before repaint. Idle windows no longer continuously tick. The 32-update script showed text and a level bar. A subsequent draw showed the red rectangle. The baseline JSFX control was already visible. | `lua2/007.jpg`, `lua2/008.jpg`, `lua2/responses.json` |
| Dismissing menus lost keyboard focus | Return focus to the owning trigger. ArrowDown and Escape passed on all nine menu triggers at two widths. Additional controls, context menus and dialogs yielded 32 captures. | `extra2.log`, `extra2/results.json` |
| Isolated plugin activation and return | The worker requests foreground only during a transition owned by host or worker. The harness observes both process IDs. The first grant-only change still failed. After correction, two complete editor runs passed 44/44 each including three handoffs per run. | `output/review/isolation-Debug-20261214-123738-9b0cd7/result.json` and `output/review/isolation-Debug-20261214-123754-57a752/result.json` |

## Native builds and independent platform results

Portable changes include Apple header order, explicit 64-bit integer bounds for GCC and a CLAP integer limit include. Both remote Debug builds used cached dependencies and normal SIMD with reduced debug symbols. All three native copies matched the 178-file web manifest before the last EQ popup correction. Windows repeated the lifecycle suite on the final copy. Both remote packaged browser suites were repeated. The remote native lifecycle numbers below precede that EQ-only correction. The lifecycle harness runs offline. It cannot establish audio device performance.

| Platform | Normal | Safe | What the run established |
| --- | --- | --- | --- |
| Windows 144 DPI, WebView2 | pass 101/101 | pass 92/92 | `physical-verified`, `safe-verified` |
| Mac mini arm64 | pass 88/88 | pass 79/79 | `mac-native/hostr3.log`. Screen capture unavailable. Data volume had 146 GiB free after cleanup. |
| Linux desktop Xwayland with zero active monitors | fail 85/87 | fail 76/78 | `linux-native/hostr3.log`. Main move/resize and plugin geometry restoration failed in both. |
| Linux Xvfb 1680 × 1050 | pass 88/88 | pass 79/79 | `linux-native/virtualr3/windows.json`, `linux-native/safevirtualr3/windows.json`. Virtual display only. |
| Linux forced Wayland | fail at startup | not_asserted this round | `linux-native/waylandr3/run.log`. GTK could not open the display. Process exited on signal 13 before producing a report. |

On Xwayland all eight recorded client rectangles agreed with their expected coordinates in both runs. The 640 × 480 fallback display left 640 × 443 below the 37 px decoration. The harness requires at least 800 × 600 for the main move and 640 × 480 for plugin restoration. Neither size fits. Retain the size checks and repeat on an active desktop. See `geometryMeasurements` in `linux-native/x11r3/result.json` and `linux-native/x11-safer3/result.json`.

The [speech report](speech-workspace-validation.md) separates the Linux and Mac packaged browser runs from Windows native speech and delivery. Native speech on Linux and macOS remains unqualified.

## P1 · Editing, plugins, setup and audio

* **NAM Rack.** The compact utility row stays visible as the faceplate scrolls. Tuner, calibration and chain start at y = 502 instead of 657 in the 720 × 540 fixture. The drawer exercise produced 14 captures. Twelve requested triggers were absent or disabled in their tested contexts. See `rail/results.json` for the exact combinations. The follow-up below separates conditional actions from navigation failures.
* **Plugin recovery.** A Linux CLAP load failure can now report the missing library name. A ProM scan returned `no-types` with the specific `libprojectM.so.2` reason. The independent 3 Band EQ CLAP and MDA Delay LV2 scans returned one plugin each. See `linux-native/virtualr3/*.xml`. Built-in Find results show readable parameter roles and choices while preserving identifier search.
* **Storage and speech.** Setup uses a background status refresh to report paths and free space for four roots. Display the model and runtime separately, indicate reusable runtime, show the check time and explain fresh-install estimates. Exact incremental downloads and peak staging bytes remain unmeasured. The voice picker reports readiness or the next requirement. No personal recording or new model download was used. See `lua2/responses.json`, the storage unit test and the [speech verification](speech-workspace-validation.md).
* **Project integrity.** The previously skipped saved-project cases used an isolated synthetic 31-track project with a 450-second mono source and four real peak levels. Undo after MIDI Join formerly changed omitted controller arrays to empty arrays. The clone now preserves absence. Both cases passed. The 45 checks include 644 MIDI events, exact one-step restoration, a 95 to 91 second trim with Undo and unchanged input hash. Browser bridge mutations were simulated. See `project3.log` and `project3-data/report.json`.
* **Audio claims.** See the [NAM experiment history](nam-optimization-history.md) for the four-track trials, and the [speech report](speech-workspace-validation.md) for the original failed Bengali listening review. No pedal transfer function, oversampling, delay budget or voice pacing was changed. Subjective tone, absence of crackle and human voice quality remain **not_asserted**.

### Additional packaged Windows journeys

* **pass** · Native render queue 26 initial and seven after restart. Expanded the saved path list using Enter, compared both paths, cancelled an active render, exercised missing dependencies, collisions and interrupted work. See `durable-r1/`. Project tabs passed 28 initial and seven recall checks with independent graph and routing state. See `tabs-r1/`.
* **pass** · The picture and project editor review passed 65 checks on the final assets, including seven zoom levels, source trim, Undo, focus and compact sizes. The old harness treated View → Dialogue & Dubbing as the advanced form. It now enters through More speech tools in the workspace. See `editors-r3/`.
* **pass** · Windows native speech passed 38 initial and nine reopen checks on the final assets. The 24-track playback window at 128 samples had zero reported host overruns with generation and zero without. See `speech-native-b.log`. This is a separate workload from the failed 16-sample NAM run.
* **pass** · Dubbing preparation passed 19 initial and nine recall checks with a synthetic reference. A stale assertion expected the translated cue to lose its speaker. The updated assertion checks speaker retention, source link, absence of an inherited English take and the missing voice state. Recovery discovery could also interrupt menu entry. The harness defers it without deleting the session. See `dub-r4/`, with failed attempts retained in `dub-r1` through `dub-r3`.
* **pass** · The mixed memory check passed 14/14 using 256 tracks, 16,384 audio clips, 2,048 MIDI clips, 1,048,576 MIDI events and 1,024 independent files. The derived caches and pending requests cleared on document retirement. **diagnostic_only** · JS heap after forced collection was 106.7 MB loaded, 107.4 MB on revisit and 13.9 MB after retirement. These are short-path renderer observations with the device offline. No claim about total process memory or a long soak. See `memory-r1/result.json`.

## P2 · Consistency and regression testing

Preferences, help, About, recovery and render job details received targeted readability and navigation changes. Render failures and paths are selectable. Expand the saved count to read paths with the keyboard. The browser helper waits for the workspace and keeps test imports in the document to survive a long debugger evaluation.

| Check | Result and interpretation |
| --- | --- |
| Production web build and CMake Debug | Both completed. `web6.log`, `debug5.log`, `webui-verified.json`. SHA-256 of OpenStudio.exe is `ae3566afe214f0506829c8c0564c8b0033af421c1bf03efdacb8f4971d124508`. Compared every packaged web file against `frontend/dist` and 12 speech/voice files against `tools`. |
| Unit tests | 4,276 passed in 341 files. `vitest-full-final.log` |
| Windows Chromium before the last EQ fix | Earlier failures kept in `c2.log`. Focused plugin, mixer and onboarding checks passed 33/33. Broad run 293/294, Hindi draft import failed. After updating test readiness the affected 27/27 passed. `c3.log`, `speech4.log` |
| Windows WebKit before the last EQ fix | 103/104 in the broad run. Secondary render failed during Vite startup. All eight render cases passed on repeat. `w2.log`, `w3.log` |
| Final affected suites | 68/68 in 3.3 minutes, 48 Chromium and 20 WebKit. Includes built-in effects and precision fixtures on Chromium, plugin isolation controls, menu drag, UI regression and render tests. The new EQ test first timed out during cold Vite startup, then reproduced real clipping. The focused retest and this final run used a 105-second test budget. The browser-only development server logged unavailable native startup reporting. See `related-final.log`. |
| Added browser regressions | 4/4 across Chromium and WebKit. Exercise nine trigger focus returns, Project Tabs with Left and Escape, the last Clip Properties control, Snap state and Folders at 150% text. See `frontend/e2e/ui-audit-regressions.spec.ts` and `new-regression.log`. |
| Simulated recording | **diagnostic_only**. With peak data loaded the largest observed frame was 33.4 ms. Peak and MIDI requests each had at most one pending. Menu show times were 32.8, 12.8 and 9.6 ms. This measures browser scheduling. See `project3-data/recording-performance.json`. |
| Sibling website | Development guides updated for recording, plugins, NAM Rack and local setup. Typecheck passed. No publication. |

## December 14 follow-up

[Compare the forced-color controls](../output/playwright/followup-dec14/index.html).
Evidence in this section lives under `output/playwright/followup-dec14`.
The inventory gained 13 narrowly scoped records. 404 entries still
have no mapped evidence.

* **pass** · With 17 native editor schemas in Chromium, inspect the
  accessibility tree including the underlying track and transport.
  The text heuristic had flagged icon buttons. Actual names were empty
  for the tempo field and audio input selector in each view. Added explicit
  names including track context for the input, mode and type selectors.
  The 2,271 observations include repeated controls. Empty names fell from
  34 to zero for the sampled roles. See `ax-before/results.json` and
  `ax-final/results.json`. This does not exercise a screen reader.
* **pass** · In forced colors the knob pointer vanished, Limiter faders
  lost their rails and selected Reverb tabs blended into the other tabs.
  Restored position indicators with system colors and selected-state
  outlines and underlines. Verified the knob and fader positions move with
  the keyboard and the selected tab moves with focus. Compare
  [Reverb before](../output/playwright/followup-dec14/ax-before/reverb.png),
  [Reverb after](../output/playwright/followup-dec14/ax-final/reverb.png)
  and [Limiter](../output/playwright/followup-dec14/ax-final/limiter.png).
* **pass** · A separate [NAM Rack check](../output/playwright/followup-dec14/ax-rack/nam.png)
  shows the 4× dot, profile, section and footer over the same image as
  the [earlier view](../output/playwright/followup-dec14/ax-final/nam.png).
  The browser emulated forced colors. Physical Windows themes remain open.
* **pass** · 4,276 Vitest cases and 118 Windows Playwright cases
  (80 Chromium and 38 WebKit). Coverage includes compact plugin geometry,
  gesture boundaries, drag recovery, focus, file picker bridge arguments
  and menu dismissal. See `vitest.log` and `full.log`. The real OS picker
  and vendor dialogs are outside this fixture.
* **pass** · `catalog.json` and `catalog-final.json` exercised the native catalog reader and writer
  with temporary files on E:. A truncated document, wrong root and
  incomplete entry all recovered the previous list. A deliberately empty
  list stayed empty. With two invalid copies the live list survived.
  The scanner already saves on both commit paths. Removed the redundant
  write on shutdown so a stale window cannot silently replace a newer list.
* **pass** · The Windows voice regression now covers restoring a protected
  pack before preflight, retaining unrelated folders and discarding an
  abandoned provider stage. See [speech qualification](speech-workspace-validation.md).
  See the [NAM evidence](nam-optimization-history.md) for independent audio
  results. No platform visual result establishes monitoring capacity.

### Signal chain and Device controls

The original 12 missing triggers came from context assumptions. App Audio
is present in the main window role. Amp and Cab have permanent source
drawers at 1280 × 800 and toggles at 720 × 540. The Device controls
footer action depends on Gate, Mod or Delay focus. Checked the relevant
paths in 12 detached and two main-window role fixtures. No errors in
`drawer2/results.json`. Opening Audio Settings used a mock device.
The narrow drawer closes when the signal chain opens.

**fail** · In the loaded rig, selecting 11 enabled Signal chain entries
from Amp left focus on the page body without revealing the control.
PRE EQ was disabled. Five advanced panels opened, also leaving focus
on the body. See `routes-before/results.json`.

**pass** · Signal chain now opens five device panels and focuses 12
faceplate or header controls. The two widths above passed on both
Chromium and WebKit, 68 selections in all. The tests compare rig
parameters before and after the entire sequence and check focus,
visibility, Escape and return to the launcher. See `chain1.log`.
The Gate footer now requests Gate directly. Before the change it
requested Compressor and relied on a fallback to the first panel.

A separate [compact layout comparison](../output/playwright/followup-dec14/index.html#mod)
shows why checking the panel alone was insufficient. The Mod explanation
pushed Pedal Sweep into a partly hidden second row. The note now spans a
separate row and the panel fits all three controls. See `drawer1` and
`drawer2`. These are browser fixtures. Physical scale and assistive
technology still require independent checks.

### Final build and retest

* **pass** · The final TypeScript checks, 4,276 Vitest tests, website
  typecheck, production frontend build and CMake Debug build completed.
  Fixed the dubbing test bootstrap's invalid function truthiness check.
  It now checks that both the store reader and the bridge method are callable.
  All 178 web files and 12 speech and voice files matched their sources.
  See `chain-e2e-types2.log`, `vitest-chain.log`, `website-final.log`,
  `web-chain.log`, `debug-chain.log` and `assets-chain.json`.
* **fail** · The targeted run passed 58/60 (36/38 Chromium and 22/22 WebKit). The two Chromium
  workers exceeded 30 seconds during initial navigation to Vite before
  reaching the Fuzz Clean and accessible name checks. **pass** · Both
  passed in a separate 36.1 second retry using one worker and a 90 second
  test timeout. The permanent test timeout did not change. See
  `nam-final1.log` and `nam-final2.log`. The four Signal chain tests
  passed in the first run including the new Mod visibility assertion.
  The earlier 118-case pass predates these navigation changes.
* The [speech report](speech-workspace-validation.md) records the
  packaged browser tests and Windows native checks separately. The final
  editor changes followed the [live NAM trial](nam-optimization-history.md).
  The executable hash is unchanged. No sustained monitoring result is
  claimed for the revised web assets.

## Native windows and editor coverage

The December 14 follow-up used synthetic projects. Paths in this section are under
`output/playwright/p2-dec14/`. The [local gallery](../output/playwright/p2-dec14/index.html)
has 17 matched comparisons, 27 native views and 10 dialog details. Its first seven
pairs cover this pass. The remaining ten include earlier NAM Rack, EQ, Reverb,
clip, discovery and script repairs. The before pictures are local development
states captured before individual repairs. They do not represent a released tag.
Each pair has matching pixel dimensions and distinct image hashes. The ZIP
contains the page, a manifest and 71 images. The page works offline and was
checked at 1280 and 390 CSS pixels wide.

### Interaction fixes

| Area | Reproduction and result | Evidence |
| --- | --- | --- |
| Grid and quantize | At 900 × 640 and 150% text the popup extended off the left edge. The first correction still placed the panel behind the menu on a narrow screen. It now uses the visible toolbar boundary, repositions during resize, scrolls inside the panel and returns focus. Checked hit targets through 480 × 540, 640 × 480 and back. | `inner/contrast-fail-quantize.png`, `inner2/contrast-compact-grid.png`, `tools-done/results.json` |
| Script editor | A fixed sidebar left almost no space for code. Scripts toggles the library on narrow windows. Long lines scroll horizontally. Keyboard users can reach labeled actions, cancel deletion and return to the editor. | `before/small-script.png`, `batch/small-script.png`, `batch/small-deleteLua.png` |
| Toolbar editor | The inner panel overflowed by 138 CSS pixels at 480 × 540 with 150% text. The controls wrap, the button strip scrolls, the selected toolbar is marked, and new toolbars become selected. Verified action removal and deletion confirmation. | `before/small-toolbar.png`, `batch/results.json` |
| Prompt focus | The initial name previously arrived after focus. Each queued dialog initializes before focus. Typing replaces the selected suggestion. Escape returns focus to New Toolbar. | `batch/results.json`, `host-ready/responses.json` |
| Multiple tracks | Insert and the track list now use one labeled form. Previously one path stopped at 100 and the other silently reduced 129 to 128. Invalid, fractional and out-of-range counts now prevent submission. The prefix follows type until edited. In Windows Debug the track count went from 1 to 4 to 1 to 4. One Undo removed three MIDI tracks. Redo restored their names and IDs. | `before-multi/small-invalid.png`, `batch/results.json`, `host-ready/responses.json`, `atomicShortcutMutations.test.ts` |

The two packaged browser exercises recorded 108 and 48 states with empty
error lists. These are captures of scenarios, including deliberately invalid
inputs. The count is separate from test assertions. Other paths included
About, licenses and notices, a mock device report, keyboard profile deletion,
render preset replacement and removal, malformed preset library recovery,
marker and region names, tempo, mixer snapshot cancellation and quantize
preset management. Coverage included light, dark and high contrast themes,
large text and independent browser scale factors. A synthetic context-menu
event with no pointer coordinates failed in the initial capture script. The
retake used real pointer coordinates.

### Native results

All lifecycle runs here used offline audio. The normal and safe columns count
named checks, including creation, placement and shutdown. They do not establish
physical input, GPU rendering in every window, or real-time audio deadlines.

| Platform and display | Normal | Safe | Evidence |
| --- | --- | --- | --- |
| Windows Debug, JUCE WebView2 at physical 144 DPI | 101/101 | 92/92 | `win-ready/result.json`, `safe-ready/result.json` |
| Mac mini Debug, native WebKit | 88/88 | 79/79 | `mac-ready/result.json`, `mac-safe-ready/result.json` |
| Linux Debug, X11 on two Xephyr screens | 88/88 | 79/79 | `ready/summary.json` |
| Linux Debug, XWayland on isolated Weston | 87/87 | 78/78 | `xready/normal.json`, `xready/safe.json` |

**Windows.** The desktop remained on its single 150% screen. Inside WebView2
the five requested device scale factors from 100% to 200% in 25-point steps
all passed checks for prompt selection, fit, keyboard focus, Escape and editor
closure. The original viewport returned to 1280 × 800 at 1.5. The first check
used strict floating-point equality and rejected values such as 1.00000003.
The retest allowed a difference below 0.000001. See `win-scale/` and
`host-ready/responses.json`. This exercise leaves the native title bar and
other applications at their original desktop scale.

**Mac mini.** The standard app ran the lifecycle suite. A separate test
executable linked a capture observer to the same objects, calling
`WKWebView.takeSnapshot` on visible OpenStudio documents. This provided Mac
pixels for the track area, Grid popup, nested prompt, Lua, mixer, MIDI, pitch
and EQ. The 67 images in `mac-ready-studio/` come from a separate populated
project using the native bridge. It opened six synthetic tracks and a
28-note piano roll. That interactive mode exited 0 and produces no lifecycle
report. The other capture run passed 89/89 and recorded 47 views in
`mac-ready-views/`. System
chrome, native file choosers and other applications were outside the capture.

**Startup regression.** The original Mac lifecycle capture logged 20 JUCE
assertions when events reached a blank WebKit document. The populated run
logged seven (`record.log`, `studio.log`). Waiting for document readiness
before building timer snapshots reduced those counts to zero and two.
An instrumented rerun identified the two remaining early events as
`mixerUISync` and `midiEditorUISync` during mixer creation (`traced.log`).
The host retains these two snapshots for editors to read on mount. It now
starts live delivery at boot-started and checks the destination on the
message thread. One-shot commands keep their original routing. The
watchdog, recorder maintenance, processor fault reporting and stem recovery
continue during navigation. The populated rerun showed both editors with
their contents. All four Mac logs showed zero bridge assertions
(`studio-ready.log`, `capture-ready.log`, `mac-ready/run.log` and
`mac-safe-ready/run.log`). The instrumentation
was confined to the test checkout. Windows passed all 508 runtime safety
checks, including the new startup-state regression (`safety-ready.log`).
The optional crash injection suite was skipped.

**Linux.** The X11 screens were 1680 × 1050 and 1440 × 900 with the second
origin at x = 1680. Both runs moved the main and EQ windows to x = 1760 and
returned them to their original positions and sizes. An earlier attempt
included a 10 × 10 helper window. The corrected procedure selected the
visible editor. In a separate test-only build on input `2eb0fc47b063`, a
pitch window moved to the second display and back (`twin/summary.json`,
89/89). Starting with just the first screen constrained the saved second-head
coordinates to visible positions. A resize test then reapplied the obsolete
coordinates, causing 87/89 in `mono/`. Resizing from the actual visible
position yielded 89/89 in `returned/`. See `visible.py` and
`returned/normal.log`. This simulated a missing display at launch. Live
unplug and mixed physical DPI remain open.

**fail** · Direct Wayland in isolated Weston failed before producing either
report (`way1/`). The pinned JUCE Linux browser selects X11 in
`juce_WebBrowserComponent_linux.cpp`. XWayland on Weston provided that
connection. The X11 diagnostics include repeated X_GetProperty BadAtom messages.
The isolated D-Bus session also logged a secrets service timeout. The
check counts do not certify those services or a warning-free desktop.
The tests exercised a virtual desktop, with no change to the logged-in
session. The older zero-monitor results above remain valid for that setup.

### Third-party editors and scripts

* **pass** · 184/184 editor creation and visibility assertions across 45
  packages, two cycles and 46 plugin types (Reaktor exposed two). Windows
  had 19 VST3 packages. Linux had 14 CLAP plugins (nine vendor interfaces
  and five generic parameter editors) and 12 generic LV2 editors. See
  `editor-checks.json` and the referenced XML results. These checks preceded
  the final startup-only change. In the subsequent Windows app test all
  seven selected VST3 editors loaded, opened and were removed. A synthetic
  JSFX meter and a Lua window drew content, with 32 Lua updates.
* **diagnostic_only** · The Windows captures show NeuralAmpModeler, Raum
  and TONEX. Both PrintWindow and window-only Windows Graphics Capture
  showed indistinct controls on Dream and Ruby. Genome requested sign-in.
  The initial RePitch window had no clip. Attaching a synthetic source via
  ARA displayed a region. Attachment, detach and removal succeeded
  (`ara/responses.json`, `ara/vendor-1.bmp`). Analysis, licensing and detailed
  vendor editing remain unverified. No accounts were used.
* **fail** · 37/45 wider probes passed. The other eight reported zero
  output in at least one default-state synthetic processing check. They were
  Archetype Misha Mansoor X, Komplete Kontrol, Kontakt, Kontakt 7, Kontakt 8,
  Reaktor 6, RePitch and MDA RePsycho. A default patch may require content,
  authorization or an attached source. The measurement alone cannot identify
  a processor defect.
* **not_asserted** · Sound quality, acoustic latency, real instrument
  monitoring, NAM deadlines and crackling. No DSP algorithm changed here.

### Verification and remaining work

The Windows frontend passed 4,277 tests across 341 files and 53 targeted
browser checks (27 Chromium and 26 WebKit). The earlier 52/53 run lost an
evaluation promise before its test could start. The fixture now loads the
store in the document and waits for readiness. The next browser run
caught a duplicate variable in the test and the corrected run passed.
See `regress3.log` through `regress6.log`, `vitest4.log`, `types4.log`,
`website2.log`, `build4.log`, `debug-ready.log` and `ready-assets.json`.
The website development guides and app manual describe the same behavior.
See [packaged Speech & Voices tests](speech-workspace-validation.md) for
the two remote browser suites, separate from the lifecycle tests.

1. **P0** · Qualify sustained NAM deadlines separately. Keep NVIDIA services and Windows diagnostics running.
2. **P1** · Retest real scan crash recovery, drive loss, model and runtime removal in a disposable store, file choosers, licensed editor workflows, sidechains, IR paths, pedal states and docked transfers. Real microphone capture, acoustic latency, picture sync and listening with consented references remain independent gates.
3. **P2** · Check physical mixed-DPI moves, live unplug, OS frames and dialogs, Linux on an active physical desktop, screen reader output, system contrast, long multilingual histories and untested nested states. Compare memory, bridge traffic and painting during playback and project retirement. Camera, HDR, research and release certification stay separate.
