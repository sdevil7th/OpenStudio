# Advanced editing on web and mobile

**Private development build `7813f15` · 28 December 2026**

Application branch `codex/web-mobile-platform` from `de9f3e7`. The private website notes at `9779a91` point to this build. Download and website promotion, general sign-in, production deployment and store submission remain on hold.

This is the portable editor used by the browser, Android and the installable Apple web app. It reuses desktop controls, pointer profiles, the command manager, fade mathematics, tempo preview and the project writer. Audio playback, local storage, touch editing and effects have separate portable implementations. The desktop C++ engine and native plug-in hosts were not changed.

## Using this build

| Task | Where to start | Behavior and limits |
|---|---|---|
| Edit part of a take | **Loop and punch → Edit time selection → Razor edit by track** | Choose rows and a time interval. Split, copy, cut, clear, mute or unmute. Selection counts show the affected rows and clips. Explicit rows take priority over clip groups. Locked clips remain protected. Insert and ripple remain whole-project operations. |
| Shape a transition | **More edits → Clip properties** | Choose linear, equal power, S-curve, logarithmic or exponential. Overlap separate tracks for a paired crossfade. Link both sides or edit independently. One Undo covers both clips. A sliced clip keeps the original fade position. |
| Move an attack without changing the whole take | [Time stretch and warp](time-warp.md) | Edit source and target anchors in seconds or frames, detect attacks or quantize with strength and swing. Compare before applying. Use 0.1–120 seconds and 50–200% per segment. The output and a muted original persist. The draft anchor list closes with the panel. |
| Combine performances | [Comp playlists](comp-playlists.md) | Assemble named playlists from selected phrases. Audition the source, draft range or complete take. Save a separate editable alternate. Boundaries use cuts. Comping does not automatically crossfade them. |
| Find the pulse | [Detect tempo](../../frontend/web/metronome/README.md#detect-tempo) | Compare up to three local sections of a clip or range. Preview the detected quarter pulse with alternatives, edit BPM and set a starting tempo or marker. Pulse evidence is a guide. Applying preserves audio positions. |
| Change speed during a song | [Tempo map](tempo-map.md) | Up to 256 discrete changes. Ruler, metronome, click print, snapping, ripple edits and MIDI conductor share the timeline. Existing audio keeps its duration. The song has one meter. |
| Write a mix | [Mixer and automation](mixer-controls.md#latch-group-sends-and-channel-effects) | Touch returns on release. Latch writes to End pass or Stop. Add stereo width, saturation, wet/dry and up to four pre/post sends. Inspect master peak, 300 ms RMS, stereo correlation and overloads. Stop playback to change routes. Feedback routes are excluded. |
| Move notes between apps | [MIDI and desktop](midi-parity.md) | An empty unconfigured project may adopt a song's constant meter and tempo changes. Other sessions retain their conductor. Review sixteenth-note quantization and possible retriggers across clips. Use Session notes for conductor export. |
| Turn audio into notes | [Local Basic Pitch](../../frontend/web/transcribe/README.md) | Detection respects the starting tempo, intervening changes and meter. Preview and save a track in one edit or export MIDI. Below 20 BPM the supported route is MIDI export only. |
| Correct a vocal | [Graphical pitch editor](rack-parity.md#pitch-editing) | Analyze one monophonic clip of up to two minutes. Drag, split, join, bypass, adjust drift, vibrato and blend. Compare dry and rendered sound. The editable recipe follows the original dry source through save, recall and Undo. |
| Render an amp | [NAM rack](../../frontend/web/process/README.md) | Legacy A1 and a specific mono 48 kHz 0.5.4 LSTM with one layer and hidden size three. The LSTM renderer is offline only. The existing live A1 gate stays in place. |
| Export audio | [Render settings](render-parity.md#sample-rate-conversion) | 32, 44.1, 48, 88.2 and 96 kHz for mono or stereo WAV. The 48 kHz quick mix is unchanged. Peak measurement, dither, presets, files and ZIP byte estimates use the chosen output rate. |
| Review a song with another editor | [Live review](../../frontend/web/collaboration/README.md#live-review-on-a-local-network) | Open the same project separately. Confirm the local connection on both sides, exchange cues, notes or regions, then accept selected items into the timeline. No automatic remote edits, audio streaming or relay. |
| Ask a listener for comments | [Artist preview → Listen](../../frontend/web/creator/README.md#private-listening-copies) | Preview and approve a 0.25–60 second excerpt. Share the encrypted copy and its code separately. Check feedback against the original mix and accept selected comments. Anyone holding both file and code can listen. |

## Which file to keep

Use **Editable project · ZIP** for complete web and mobile recall. Make a separate copy before upgrading. Older readers can reject newer fields. Its internal compatibility project has reduced controls. Opening it by itself on desktop can make muted clips audible.

Use **Desktop arrangement · ZIP** for a new desktop arrangement. For a locked desktop overdub use **Return to desktop** with the exact original revision. Both export paths now write mute, gain and fades for new clips. Whole fades use native controls. Cuts through a fade use a sampled gain envelope. Original collected track data is preserved on return. Full source WAVs can include audio outside trims or muted passages.

Include a stereo WAV for the intended mix. The desktop transfer does not reproduce portable sends, live FX, automation, panning or master processing. For an outside listener use an approved excerpt instead of sharing full source files.

## Evidence and limits

- **Pass** · Local development builds of the web editor and registered Android debug package. Android lint, signing, alignment, permission list, four ABIs and 33 editor assets matched. All 35 web ZIP entries matched the output. Offline web update and rollback from `b3b3feb` recovered the stored project and audio in Chromium.
- **Pass** · 560 portable tests in 88 files and 26 desktop project tests. The desktop suite passed all 4,539 tests. After replacing an incompatible own-property check in the portable pitch validator, repeated all 4,539 desktop tests, the two project suites, the desktop frontend build and CMake Debug. The original desktop CSS and JavaScript hashes matched and the packaged resources compared cleanly. The earlier desktop browser pass covered 65 cases.
- **Pass** · A simulated microphone and 31 backing tracks saved and restored 733,440 frames with no pending chunks. A separate 16-track offline streaming check exported 43,200,000 frames per browser in Chromium, Firefox and WebKit. These 15-minute exports do not measure continuous microphone capture or device endurance.
- **Pass** · 338 portable browser checks across Chromium, WebKit and Firefox. Seven skipped cases depend on support for a simulated microphone, a controlled stream or a writable directory handle. This includes three actual razor edits checked against the downloaded desktop arrangement. There were no failing cases.
- **Pass** · The same APK upgraded in place on Android 16 phone and tablet emulators with WebView 133. Six cold starts and 45 saved screenshots covered the project note, metronome, a 96 BPM change at two seconds, Undo, Redo, jumping to the marker, persisted strip levels and private listening controls. No account or microphone was used. Temporary overlays were removed. A separate signed-out Android dispatch check verified network constraints, reboot persistence, cold dispatch and cleanup of stale jobs.
- **Pass** · Local service tests covered 32 authorization cases, three private community checks and four private website entry checks. All six simulated direct account transfers and three managed Drive worker round trips passed, as did the local folder checks. The test services used loopback, isolated data and simulated providers. No real accounts or user projects were modified.
- **Pass** · Offline screenshot guide with fourteen verified views at phone and desktop widths.
- **Diagnostic only** · Synthetic signal levels, timing and pitch contours. The reference comparison of the supported 1 × 3 NAM fixture measures numeric agreement with NAM Core. None of these measurements establish listening quality.
- **Not asserted** · Physical Android phones or tablets, iPhone and iPad browser and Home Screen behavior, real audio interfaces, audible quality, long-running reconnect, concurrent device sync and device-specific performance.
- **Blocked locally** · BS-RoFormer SW and DeFormer S/M inference lack validated checkpoints and a compatible runtime. DeFormer also needs its adapter and remains restricted to eligible noncommercial use. The handoff and readiness checks do not substitute for inference. ACE-Step remains unqualified. There is no paid inference path.
- **Still open** · Additional MIDI controller and changing-meter support, same-track overlapping clips, more desktop effect and instrument profiles, deeper routing and hardware monitoring, native plug-in interchange, resumable render jobs and compressed formats. Live review exchanges cues and notes. It does not provide simultaneous editing of project media. Shared public hosting and moderation remain deferred. Automatic remote deletion on Hugging Face stays off pending a safe version-specific recovery path.

The editor still saves locally first. No subscription, new service, hosting upgrade, storage purchase or billing configuration was added. See [the implementation log](work-log.md) for the intermediate failures and the checks used to distinguish candidates.

## Local packages

Both files remain on the external SSD under `Developer/Builds/OpenStudio`. The APK is a private debug build. The browser bundle is a static site archive for a secure origin. For a screenshot review open the self-contained `Web/7813f15/OpenStudio-editor-review-7813f15.html`. Its fourteen views were checked offline at 390 and 1366 CSS pixels.

| File | SHA-256 |
|---|---|
| `Android/7813f15/OpenStudio-Android-pilot-7813f15.apk` | `2bead4ebdd50f69336c88169a37239d2976d1afd09304e5edca3c1d01b4be743` |
| `Web/7813f15/OpenStudio-Web-preview-7813f15.zip` | `7905f956c73cb4cbd8e81a8cbaf2621c231724dd03e0c88473541cae38159ef5` |

Evidence is local under `Developer/Builds/OpenStudio/platform-qa/editing-de9f3e7`. Use `verified/` for package `7813f15`, `emulator/compat/` for its emulator runs and `final/` for earlier transfer and desktop checks at `027f087`. The folder named `final/` contains a superseded APK.
