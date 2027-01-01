# Which desktop frontend code actually reaches the portable editor?

## Short answer

**The portable editor shares controls and musical utilities. It builds its own workspace.** The web app, Android shell and Apple web app use `frontend/web/main.tsx` → `Studio.tsx`. Desktop loads `frontend/src/main.tsx` → `App.tsx`. The portable entry does not mount desktop `App`, `Timeline`, `TransportBar`, `MixerPanel`, `ChannelStrip` or `PianoRoll`. A desktop-looking button in a different layout can still have different behavior, labels and availability.

The most useful change is to share the visible control groups and command rules, then adapt layout and input to the device. Keep the desktop host working while migrating one group at a time. This work can be done locally with the existing repositories and tools.

## Runtime import audit

I traced local runtime imports in the private branch at **3e7325b**, repeated the trace with the private editing changes committed in **b715a29**, and checked both the private desktop entry and the active desktop entry at **bb76fd1**. The latter is the reference for what currently exists on the separate desktop branch. Paths below are relative to `frontend/`. “Reachable” means the static module graph can load a file. It does not imply that a particular control was rendered during a session, or that a bundler kept every export.

| What was traced | Private baseline | Private editing changes |
|---|---:|---:|
| Local modules reached from `web/main.tsx` on synchronous edges | 414 | 416 |
| Total including literal dynamic imports, before worker entry points | 431 | 433 |
| Total including workers and audio worklets | 479 | 481 |
| TSX implementation files under `web/` in that total | 126 | 127 |
| TSX implementation files under `src/` in that total | 6 | 6 |
| Distinct `web/` files importing a runtime value from `src/` | 59 | 59 |
| Direct import or re-export edges across that boundary | 92 | 92 |
| Distinct `src/` target modules of those direct edges | 38 | 38 |
| All reachable `src/` modules including indirect dependencies | 78 | 78 |

Only 77 of the 78 `src/` modules are reachable synchronously. The extra one is `utils/masterMeter.ts` through `render/master.worker.ts` → `render/master.ts` → `render/masterMeter.ts`. The literal lazy loads are `Studio` → `Artist` and `sync/direct/auth` → `drive` or `huggingface`. None adds a desktop panel. The two extra editing modules are the MIDI join control and its planner.

Of these 78 modules, **76** are also reachable from the private branch's `src/main.tsx`. The two exceptions are `platform/capabilities.ts` and `platform/project/portableProject.ts`. Against the active desktop branch, **67** paths also occur in its runtime graph. Of those, 55 file contents match exactly and 12 differ. The other 11 files exist only in the private tree. These counts measure dependencies. They cannot be converted to a percentage of features delivered.

### Visible components

This is the complete set of six TSX files under `src/components` reached by the portable entry. Index files re-exporting them and the `*.types.ts` files containing live style constants are not additional controls.

| Source implementation | Actual portable use | Active desktop and private desktop |
|---|---|---|
| `ui/Button/Button.tsx` | `Studio`, `Arrangement`, `MixerStrips`, metronome controls and editors, `shell/Transport`, `Commands`, `ProjectSettings` and `MarkerManager` | Both desktop versions use the same implementation, including in `TransportBar`. Several portable actions still use standalone HTML buttons and local classes. |
| `ui/Input/Input.tsx` | `shell/Transport` tempo field | Both desktop versions use it in multiple forms and the transport. Portable numerical and ordinary form inputs elsewhere are often separate. |
| `ui/TimeSignatureInput/TimeSignatureInput.tsx` | `metronome/Metronome`, `MeterEditor` and `shell/ProjectSettings` | Both desktops render it in `MetronomeSettings` and `TransportBar`. Portable transport opens an editor from a separate time-signature button. |
| `icons.tsx` | `metronome/Controls` uses `MetronomeIcon`. `Arrangement` chooses `KeysIcon`, `DrumsIcon` or `MicrophoneIcon`. | The active desktop uses `MetronomeIcon` in `MetronomeControls`. The other three exports occur in this shared source file, but I found no corresponding active desktop call sites. |
| `ImportTempo.tsx` | `Studio` renders `ImportTempoNotice`, `shell/ProjectSettings` renders `ImportTempoPreference`. | The private desktop uses `DesktopImportTempo` and `ProjectSettingsModal`. This component file is absent at active desktop **bb76fd1**. |
| `FinishPanel.tsx` | `render/Mastering` renders `FinishPanel`, `AppliedStrips` and `MixReview` with the portable range control. | The private desktop uses these through `DesktopFinish` with its own range input. This implementation is absent at active desktop **bb76fd1**. |

The distinction matters when comparing screenshots. Only four of those six implementation files are present on the active desktop revision. In particular, the tempo and mastering panels already demonstrate a useful sharing pattern inside the private branch but need deliberate integration with active desktop changes.

### Shared code without a shared screen

The 38 direct targets comprise six component entry points, one command manager, one starter data file, three platform modules and 27 utility modules. The following groups account for every direct non-component target.

| Module family | Files under `src/`, extensions omitted | What cannot be inferred from reuse |
|---|---|---|
| Commands, starters and host transfer | `store/commands/CommandManager`, `data/starterContent`, `platform/capabilities`, `platform/project/phoneMix`, `platform/project/portableProject` | Reusing command history and interchange validators does not run the desktop Zustand store or carry all native plug-in state into playback. |
| Editing and music math | `utils/audioWarp`, `clipEditLock`, `compositionHarmony`, `drumPatterns`, `fadeUtils`, `grooveExchange`, `pianoRollPitch`, `snapToGrid` | Pitched scales, drum timing, fades and warp geometry share helpers. The portable note editor, grid and clip actions remain distinct. |
| Time and click | `utils/importTempo`, `metronomeSounds`, `tempoAudition`, `tempoInput` | A shared sound label and BPM validation do not provide an identical click engine or settings dialog. |
| Interaction and profiles | `utils/customActions`, `mouseBehaviorProfiles`, `mouseModifierResolver`, `platform`, `popupPlacement`, `shortcutContext`, `shortcutProfiles`, `wheelGestureResolver` | Shared profiles define inputs. The host must still resolve scope, selection, command availability and execution. |
| Dialogue and subtitle data | `utils/dialogue`, `dialogueCsv`, `productionDocument` | Reading lines or timestamps does not add the native speech model manager. |
| Mix and mastering | `utils/assistedStrip`, `masterFinish`, `masterMeter`, `mixProposal` | Shared planning and meter logic do not prove identical native and browser playback, gain staging or real-time capacity. |

The 11 private additions are the two TSX panels above, the three `platform` modules, and `utils/assistedStrip`, `importTempo`, `masterFinish`, `masterMeter`, `mixProposal` and `tempoInput`. The 12 same-path files with diverging Git blobs are `services/NativeBridge`, `store/commands/CommandManager` and `utils/aiReadiness`, `characterVoice`, `clipLauncher`, `dialogueVariants`, `projectLifetime`, `speechControls`, `speechPreparation`, `speechSynthesis`, `speechWordTiming` and `takeComp`. Review those diffs before moving shared helpers. The desktop take-window changes are particularly important for source offsets.

### A dependency to remove first

`web/ClipProperties.tsx` → `web/warp/WarpEditor.tsx` → `src/utils/grooveExchange.ts` → `src/utils/midiClipSerialization.ts` → `src/services/NativeBridge.ts` is a real value import chain. Groove conversion needs `getMIDIClipSourceLoopLength`. The same serialization module imports the bridge for `setTrackMIDIClips`. This is the sole incoming bridge import found in the portable graph. The isolated browser asset `portable-d7f8c19/web/assets/index-C7JxSHsS.js` also contains `__JUCE__`, `setTrackMIDIClips` and `getTrackRoutingInfo` references. Their presence does not establish a working JUCE host in the browser.

Extract the source-loop calculation and its pure dependencies into a bridge-free utility. Re-export for current desktop callers, import the pure module directly from groove exchange and keep native publication in the desktop adapter. Add a regression that walks value imports from the portable entry and fails on `NativeBridge`, desktop app stores and native-only services. Check the emitted browser assets again, compare initial bytes using the same production settings and run desktop loop/trim, MIDI serialization and portable groove round trips. Do not claim a size saving before measuring it.

## What to unify next

| Sequence | Consolidate | Keep host-specific | Evidence required before replacement |
|---|---|---|---|
| 1. Theme and accessible primitives | Move shared neutral, accent, transport-state, meter and focus tokens into one stylesheet. Use the same icon, label, disabled-reason and focus rules. Extend existing Button, Input and meter controls instead of copying local variants. | `src/index.css` and `web/studio.css` currently have separate Tailwind discovery. Preserve desktop density, phone hit areas, safe insets, contrast and reduced motion. Avoid importing either entire stylesheet into the other entry. | Compare active, disabled, focused and busy states at wide, narrow, landscape and tablet widths. Check touch targets, text scaling, keyboard focus and no desktop layout drift. |
| 2. Transport and metronome | Extract the view from `src/components/MetronomeControls` and `MetronomeSettings`, using portable `web/metronome/Controls` and `Metronome` as a second adapter. Share enable, standalone click, settings, tempo, tap, meter, accent, sound and count-in controls. | Keep desktop Zustand, native sound discovery and practice timer on desktop. Keep AudioWorklet start and foreground interruption handling on portable. Keep **Play metronome only** beside the click icon on phones as well as wide screens. | Compare standalone versus transport click, playback during edits, pause/restart, count-in, unavailable sounds, meter changes and restoring saved settings. Verify both adjacent buttons remain independently operable by touch and keyboard. |
| 3. Selection, command availability and clip inspector | Share typed command descriptors, required selection, eligibility, errors, snap and clipboard placement. Use pure presentation components for clip headings, time fields, fades and edit menus. Connect `Timeline` and `Arrangement` to those contracts. | Desktop Konva hit tests, native peak cache, portable tiles, touch panning and long-press handles stay in their respective renderers. Keep Undo under the host transaction owner. | Run the same named command over the same project fixture through pointer, shortcut and phone sheet. Compare resulting frames, grouped items, protected sources, one Undo and saved reload. Follow [editing rows E01–17](parity-editing-midi.md). |
| 4. Track headers and mixer | Share channel identity, status badges, mute/solo/arm controls, gain and pan readouts, send state and meter presentation. Derive these views from `TrackHeader`, `ChannelStrip` and `web/MixerStrips`. | Native metering and routing use the desktop graph. Portable uses route capability and the browser mixer. Virtualize visible channels on narrow screens. | Compare dB scale and peak hold with synthetic levels, touch gestures under scroll, linked actions, lost input and no full-project redraw on meter ticks. |
| 5. Piano roll, kits and expressive instruments | Share note transformations, time conversion, editable field specs, preset identity, lane rows and articulation editors. Reuse small views from `PianoRoll`, `DrumPatternEditor` and `components/builtin` through host-neutral props. | Keep desktop VST/native instruments and production callbacks separate from portable worklets and rendered recipes. Keep phone keys playable while adjusting a selected parameter. | Compare event order, expression, source loops, controller reset, preview, print and interchange on shared fixtures. Follow [M01–18 and I01–13](parity-editing-midi.md). |
| 6. Presets, dialogs and interchange | Use the existing `FinishPanel` and `ImportTempo` adapters as examples. Share visible preset and review bodies, parameter units, error banners, confirmation logic and accepted project data. | Desktop modal shells, native file dialogs, hardware access and plug-in windows differ from phone sheets, browser file pickers, Android permissions and Apple web limits. | Verify cancel, Escape, browser/Android Back, focus return, rotated sheets, unavailable host capabilities, stale async completion and private project reopen without overwriting untouched native data. |

## Reproducing the count

Use the existing TypeScript dependency from `frontend/node_modules`. For each entry, transpile TS/TSX to ES modules with the React JSX transform and isolated module semantics. Parse the emitted JavaScript so type-only imports, including mixed declarations' type members, cannot create edges. Recursively resolve local static imports and re-exports, then literal `import()` calls. Add entries for `new Worker(new URL(..., import.meta.url))` and `?worker&url` audio worklets. Resolve extensions and directory indexes, deduplicate normalized file paths and stop cycles. Exclude CSS, assets, packages, docs, tests and text loaded as data. This trace encountered no unresolved local portable source imports. Count direct crossings separately from transitive reachability.

For the desktop comparison, read each revision with Git, compare the `src/main.tsx` graphs by path and Git blob, then confirm actual JSX use at the call sites above. No subscription, deployment, install or platform release is needed. A future CI check should produce these same categories on every branch merge, plus a small-screen visual and interaction review. A module count alone cannot sign off a workflow.
