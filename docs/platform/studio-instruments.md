# Studio instruments

Development branch · 1 January 2027 · [User manual](../USER_MANUAL.md#included-sounds-and-starter-sessions-development) · [Web and mobile controls](../../frontend/web/instruments/README.md)

OpenStudio has 30 factory sounds across four instrument hosts. The 18 Studio voices below share a synthesis engine across the desktop app and the web and Android editors. All sound generation is local. No sample packs, account, hosted synthesis, external impulse responses or NAM Rack changes are required.

## Start playing

On desktop open **File → Starter Library / Stock Sounds…** or use **Preset** inside the instrument editor. Try a key under **Sound** and open **Playing guide** for controller tips. **Default** returns to the original editor. The guitar keyboard starts at C2 and bass starts at C1, making each low E accessible. The drum panel exposes 12 hits directly.

On web or mobile open **Instruments & drums**, choose a sound and tap **Play**. Use **Touch** for a stronger attack near the bottom of a key, or set a fixed strength. **Stop all notes** clears the current gesture. **Grid** returns to editing. **Record** carries the playing surface, octave and velocity into a take. **Tone** compares the original and draft. Apply creates one undoable edit.

| Host | Studio voices | Try this |
| --- | --- | --- |
| Basic Synth | Solo violin, String section, Pizzicato strings, Spiccato violin | Compare one sustained bow, five moving parts, a pluck and a short bow. Overlap two notes with Glide enabled for a slur. |
| Basic Synth | Concert flute, Tenor sax | Vary breath pressure and listen to how the upper harmonics grow. Bend a sax note up into pitch, then add vibrato. |
| Basic Synth | Analogue poly, Analogue lead | Compare a chord with a single sliding lead. Raise Glide and overlap two notes. Lift the higher one first. |
| Basic Synth | Velvet horizon, Glass aurora, Distant tide | Start on **Pad**. Hold one pitch for ten seconds. Vary Motion and listen through the release. |
| Clean Guitar | Steel acoustic, Clean electric, Driven electric, Palm-muted drive | Choose **Frets**. Press a string, slide horizontally and drag vertically to bend it independently. Lift and strike again. |
| Clean Guitar | Fingerstyle bass | Compare a short finger pluck with a slide on a low string. |
| Piano | Concert grand | Hold a chord, engage Sostenuto and let go. Play short notes over it. Compare with Sustain. |
| Drums | Acoustic kit | Strike the same piece softly and firmly. Close an open hi-hat with a pedal or closed hit. The GM input covers notes 35 through 81. |

### A starting point for scoring

| Pad | Rise | Release | Use |
| --- | ---: | ---: | --- |
| Velvet horizon | 900 ms | 4.4 s | A stable centre and slowly moving detuned layers. Reduce Colour to leave space under speech. |
| Glass aurora | 550 ms | 5.1 s | High partials that swell at different rates. Use Motion to change their activity. |
| Distant tide | 1.45 s | 6.2 s | A low layer of bowed harmonics with filtered air. Hold a low note and allow the swell to develop. |

Rise can reach eight seconds and Release can reach ten. A fresh pad opens with four bars and a one-bar note length. The editor leaves existing patterns at their chosen length. Portable audio ends at the pattern boundary, including a short edge fade. Leave enough empty space after the last note when you need the tail. The core produces a mono signal. Use track effects for stereo width or room.

## Design and comparison notes

The research informed playable controls and test cases. The YouTube references below come from indexed descriptions and chapters. They do not constitute listening comparisons. No vendor audio or instrument data was downloaded or included.

- **Playing surfaces.** [GarageBand guitar](https://support.apple.com/en-md/guide/garageband-iphone/chs39282a88/ios) and [GarageBand strings](https://support.apple.com/en-by/guide/garageband-iphone/chsf2f99a20/ios) illustrate different gestures for different instruments. [Ableton Note](https://www.ableton.com/en/note/manual/) and [BandLab instruments](https://help.bandlab.com/hc/en-us/articles/46380376077593-Using-BandLab-Virtual-Instruments) informed the transition from playing to recording. A player can keep a finger down, slide, then review the gesture in one recorded note.
- **Discovery.** [Kontakt's browser](https://docs.native-instruments.com/ni-tech-manuals/kontakt-manual/en/browser-and-presets) and [musicians discussing instrument interfaces](https://vi-control.net/community/threads/virtual-instrument-guis.88842/) informed the family chooser, instrument-specific controls, favorites and short performance hints. A sound change is a complete preset recall and can be undone.
- **Strings and winds.** Compare [bow and portamento controls](https://www.youtube.com/watch?v=8gKzjsRDx2s&t=407s), [legato and vibrato](https://www.youtube.com/watch?v=9fiUOKdE500&t=133s) and [breath control](https://www.youtube.com/watch?v=9fiUOKdE500&t=648s). Listen for a fresh attack versus a transition, the arrival of vibrato, and changes in tone under pressure. See [acoustics and player discussions](winds-research.md).
- **Guitar, bass, piano and drums.** The [comparison guide](instrument-reference-rhythm.md) links the Orange Tree, EZbass, Vienna and Toontrack demonstrations to specific gestures. See [pluck, slide and drive](plucks-research.md) and [hammer, kit and synth notes](keys-drums-research.md) for the changes and limits.
- **Scoring.** Listen for a stable pitch under moving overtones, a slow entry and a controlled return to silence. The [Omnisphere demonstration](https://www.youtube.com/watch?v=VxMuJGJQQ5k&t=283s) describes modulation and [layering](https://www.youtube.com/watch?v=VxMuJGJQQ5k&t=563s). The [Pigments demonstration](https://www.youtube.com/watch?v=ZPS_K3kPgEg) describes combining sound engines. Our implementation uses generated layers. See [pad research](ambient-research.md) for the articles, musician discussions and isolated measurements.

## Listening room

Run `node tools/tests/studio_auditions.mjs <new-output-folder>` with Node 26. The [generator](../../tools/tests/studio_auditions.mjs) writes 60 isolated 48 kHz mono WAVs and a self-contained **Listening-room.html**. The WAVs keep their velocity differences. Choose a matching note or gesture from your own authorized instrument if available. Keep the velocity, release and effects comparable.

The optional comparison accepts one short uncompressed WAV locally. It shuffles A and B, hides the waveform, and uses active-window RMS and peak headroom to attenuate the louder sample. This is an approximate match. Make a choice before revealing the identity. Revisit soft attacks, repetitions, overlapping keys and the end of each note. A single isolated-note choice cannot establish a preferred full instrument.

## Boundaries

- Studio voices are synthesized. A steel-string bend or a sliding transition does not model every fingering, pick direction, hammer-on, pull-off or sympathetic string. The driven voice processes each note separately. The grand supports CC64, CC66 and CC67, with discrete pedal thresholds. Continuous half-pedalling and a full interacting string bed remain outside this model.
- The web fretboard can sound the same pitch on two strings independently. A recorded pattern has one gesture per pitch at a time. It keeps the first simultaneous unison and reports the skipped duplicate. Pedal holds become note lengths. With Glide above zero the engine plays one held pitch per channel.
- Hosts without live AudioWorklet support give short key previews. Use Tone or the rendered pattern to hear the full envelope. Wait for the **Preparing** indicator or keep a key held through it. Startup drops taps released before the audio node is ready.
- The 12 earlier factory sounds and external plug-ins use separate processing paths. Hardware output, host routing, mix effects, format conversion, per-note expression and clip boundaries can affect project playback. A kernel comparison does not establish end-to-end identity.
- **not_asserted** covers premium instrument superiority, player preference, physical touch and latency, and iOS or iPadOS device behavior. Browser WebKit tests cover the browser engine only. All device work for this checkpoint used automation.

## Qualification record

The last synthesis edit is `490c4754`. The instrument run used Node 26.15.1. The final Android debug APK has SHA-256 `34a4a6a095239d6337b0da0e038f3a8c2753938ad8810a8a03d99112553cf9ff`.

| Check | Result | Extent |
| --- | --- | --- |
| Native kernel | pass | Voice-bank regression and grand excitation and decay regression. The two probes also ran under address and undefined-behavior sanitizers. Upper-register piano tails reach silence. |
| Desktop | pass | CMake Debug app, 382 stock checks and isolated preview lease tests. Live control copies and a 4.4 s release passed. 4,783 frontend tests. 18 desktop editor cases on Chromium and WebKit with a bridge fixture. |
| Portable editor | pass | 1,802 unit tests. 139 browser cases passed on Chromium, WebKit and Firefox. Two multi-touch injections run only on Chromium and were skipped on the other engines. Screens checked at 320×640, 640×320, 768×1024 and 1440×900. |
| Android | pass | Debug assemble, lint, package verification and four ABI checks. The packaged WebAssembly matches the checked-in kernel. Automated Android 36 phone and tablet WebViews at 412×815 and 1280×720. 40 matching fingerprints, frame counts, peaks and RMS. Eleven layouts on each without horizontal overflow. Only Solo violin, Spiccato violin, Steel acoustic, Tenor sax and Concert grand changed fingerprints after the last tuning pass. |
| Performance gestures | pass | Fret slide with one attack, per-string bend, upper octave capture and release, held-note recovery, kit controls, CC11, damper and sostenuto, editing, Undo, reopening and pad release. The sostenuto take held the first key for 11 steps and the next for one. |
| Listening room | pass | Generated all 60 WAVs, verified ZIP integrity and exercised playback routing with a silent sink in three browsers. Checked local file loading, both choices, reveal, reshuffle, invalid input and a 320 px viewport. |
| Clock and levels | diagnostic_only | One 48 kHz note per voice compared between standalone C++ and WebAssembly. Maximum absolute difference below 9×10⁻⁸ over the first 95,904 samples, excluding the explicit portable clip-edge fade. This does not compare DAW master outputs. |
| CPU time | diagnostic_only | 128-frame blocks at 48 kHz, 400 blocks per setting, 14 models and 1, 16 or 32 voices. Three isolated runs had largest observed 99th percentiles between 329 and 345 µs. During simultaneous compilation the worst setting reached 12.44 ms against a 2.67 ms block. This stress run exceeded the budget. No claim of uninterrupted real-time playback under contention. |
| Listening preference | not_asserted | Internal inspection used original isolated renders. The listener has not evaluated a matched premium comparison or this exact final set. |

### Documentation checks

The app shortcut documentation validator passed. The website guide for Studio instruments passed type checking, lint and an isolated rendering check. In the separate optional combined shortcut test, eight of nine tests passed. The failure predates this instrument work. Six other website guides reference a coordinated 0.1.10 review at `9d99538b` and the shortcut validator accepts only development guides. The three source files it checks match the 0.1.10 tag. This work did not relabel the six guides or change the provenance rule.

### Reproduce the local checks

- Run `python3 -B tools/tests/test_studio_performance.py -v` from the app root. The tests use a temporary C++17 executable and require no audio device.
- Build the portable kernel with `sh frontend/web/instruments/build.sh` using the project Zig toolchain. Two builds produced identical bytes. The module has no imports and starts with 262,144 bytes of linear memory.
- In `frontend`, run `npm test`, `npm run test:web` and `npm run build:web`. The focused browser suites include `web/e2e/studio-voices.spec.ts`, `web/e2e/studio-live.spec.ts` and `web/e2e/studio-play.spec.ts`. Desktop editor checks use `e2e/studio-voices.spec.ts` and the regular desktop Playwright configuration.
- Run the native headless free-plugin regression cases `stock-content` and `instrument-preview` on the Debug application. These use the actual native processor. Browser editor fixtures alone cannot verify audio.
