# Studio instruments

Development branch · 1 January 2027 · [User manual](../USER_MANUAL.md#included-sounds-and-starter-sessions-development) · [Web and mobile controls](../../frontend/web/instruments/README.md)

OpenStudio has 30 factory sounds across four instrument hosts. The 18 Studio voices below share a synthesis engine across the desktop app and the web and Android editors. All sound generation is local. No sample packs, account, hosted synthesis, external impulse responses or NAM Rack changes are required.

## Start playing

On desktop open **File → Starter Library / Stock Sounds…** or use **Preset** inside the instrument editor. Try a key under **Sound** and open **Playing guide** for controller tips. **Default** returns to the original editor. The guitar keyboard starts at C2 and bass starts at C1, making each low E accessible. The drum panel opens on Core. Switch banks for all 49 drum sounds. Use Soft, Medium, Firm and Accent to compare attacks at MIDI velocities 48, 80, 100 and 127.

On web or mobile open **Instruments & drums**. Use the selector for all 30 presets, the search icon for Browse or the quick buttons for eight starting points. Smaller screens offer arrows and swiping between two groups of four. Tap **Play** on a Studio voice. Use **Touch** for a stronger attack near the bottom of a key, or set a fixed strength. **Stop all notes** clears the current gesture. **Grid** returns to editing. **Record** carries the playing surface, position and velocity into a take. Keyboard takes keep expression, pressure and damper position. Strike the notes again to record them. In **Tone**, compare the original with your changes and choose **Apply tone** to keep them as one undoable edit.

| Host | Studio voices | Try this |
| --- | --- | --- |
| Basic Synth | Solo violin, String section, Pizzicato strings, Spiccato violin | Compare one sustained bow, five moving parts, a pluck and a short bow. Overlap two notes with Glide enabled for a slur. |
| Basic Synth | Concert flute, Tenor sax | Vary breath pressure and listen to how the upper harmonics grow. Bend a sax note up into pitch, then add vibrato. |
| Basic Synth | Analogue poly, Analogue lead | Compare a chord with a single sliding lead. Raise Glide and overlap two notes. Lift the higher one first. |
| Basic Synth | Velvet horizon, Glass aurora, Distant tide | Start on **Pad**. Hold one pitch for ten seconds. Vary Motion and listen through the release. |
| Clean Guitar | Steel acoustic, Clean electric, Driven electric, Palm-muted drive | Choose **Frets**. Press a string, slide horizontally and drag vertically to bend it independently. Lift and strike again. |
| Clean Guitar | Fingerstyle bass | Compare a short finger pluck with a slide on a low string. |
| Piano | Concert grand | Hold a chord, engage Sostenuto and let go. Play short notes over it. Compare with Sustain. |
| Drums | Acoustic kit | Strike the same piece softly and firmly. Close an open hi-hat with a pedal or closed hit. Use GM 35–81 plus hat edges 22 and 26. Try a triangle or cuica and its mute. |

### Control the transition between notes

- For a chord on a Studio guitar or bass, choose **Chords** in Sound on desktop or Tone on web and mobile. For one continuous line, choose **Hammer / pull** (12 ms) or **Slide** (80 ms) and overlap notes on the same MIDI channel. Fine-tune with Glide. The selected button follows the value and keeps a custom time when reselected. At whole milliseconds, 1–25 gives finger articulation and 26–400 slides. At the boundary, the processor rounds the duration to samples. For connected notes in Tone, loop overlapping notes. A single preview key can only demonstrate the strike.
- For strums, select notes starting together. On desktop right-click in Piano Roll and choose **Strum Chords…**. On web and mobile use **Edit → Operation → Strum chords**. Choose down, up or alternating strokes. Spread the attacks over 1–120 ms and reduce later velocities by up to 40. Releases stay in place.
- On the portable fretboard choose **Bend** for independent movement, including on a new Fingerstyle bass. Its factory keyboard setting is a 78 ms slide. **Hammer / pull** and **Slide** on Frets connect separate notes. If a pattern has independent MPE bends, the grid, Keys and printed pattern play polyphonically. Overdubbing an ordinary keyboard take retains the independent bends. Replacing the pattern with that keyboard take restores the saved Glide. Ordinary key pressure alone keeps legato available.
- For drums move the hat pedal through 112 to choke an open hat. Try closing a triangle, cuica or conga with its mute. In the portable grid select a hit and use **Edit → Operation → Flam, drag or roll**. Edit up to eight strokes in one step. Each stroke uses one of 128 attacks, or 256 for eight bars.

### A starting point for scoring

| Pad | Rise | Release | Use |
| --- | ---: | ---: | --- |
| Velvet horizon | 900 ms | 4.4 s | A stable centre and slowly moving detuned layers. Reduce Colour to leave space under speech. |
| Glass aurora | 550 ms | 5.1 s | High partials that swell at different rates. Use Motion to change their activity. |
| Distant tide | 1.45 s | 6.2 s | A low layer of bowed harmonics with filtered air. Hold a low note and allow the swell to develop. |

Hold keys in the desktop editor or tap **XY** in portable Play. Drag right for Colour (CC74) and up for Motion (CC1). On web and mobile record both axes as editable controller lanes. Rise can reach eight seconds and Release can reach ten. Choosing a pad as the first action in an untouched portable pattern starts with four bars and a note length of 16 sixteenths. The editor leaves existing patterns at their chosen length. Portable audio ends at the pattern boundary, including a short edge fade. Leave enough empty space after the last note when you need the tail. All three pads, String section, Concert grand, Analogue poly and Acoustic kit generate stereo. Other Studio voices are centred. Use Mono in the listening room to check the fold-down.

## Design and comparison notes

The research informed playable controls and test cases. The YouTube references below come from indexed descriptions and chapters. They do not constitute listening comparisons. No vendor audio or instrument data was downloaded or included.

- **Playing surfaces.** [GarageBand guitar](https://support.apple.com/en-md/guide/garageband-iphone/chs39282a88/ios) and [GarageBand strings](https://support.apple.com/en-by/guide/garageband-iphone/chsf2f99a20/ios) illustrate different gestures for different instruments. [Ableton Note](https://www.ableton.com/en/note/manual/) and [BandLab instruments](https://help.bandlab.com/hc/en-us/articles/46380376077593-Using-BandLab-Virtual-Instruments) informed the transition from playing to recording. A player can keep a finger down, slide, then review the gesture in one recorded note.
- **Discovery.** [Kontakt's browser](https://docs.native-instruments.com/ni-tech-manuals/kontakt-manual/en/browser-and-presets) and [musicians discussing instrument interfaces](https://vi-control.net/community/threads/virtual-instrument-guis.88842/) informed the family chooser, instrument-specific controls, favorites and short performance hints. A sound change is a complete preset recall and can be undone.
- **Strings and winds.** Compare [bow and portamento controls](https://www.youtube.com/watch?v=8gKzjsRDx2s&t=407s), [legato and vibrato](https://www.youtube.com/watch?v=9fiUOKdE500&t=133s) and [breath control](https://www.youtube.com/watch?v=9fiUOKdE500&t=648s). Listen for a fresh attack versus a transition, the arrival of vibrato, and changes in tone under pressure. See [acoustics and player discussions](winds-research.md).
- **Guitar, bass, piano and drums.** The [comparison guide](instrument-reference-rhythm.md) links the Orange Tree, EZbass, Vienna and Toontrack demonstrations to specific gestures. See [pluck, slide and drive](plucks-research.md) and [hammer, kit and synth notes](keys-drums-research.md) for the changes and limits.
- **String synthesis.** The [Karplus–Strong model](https://www.dsprelated.com/freebooks/pasp/Karplus_Strong_Algorithm.html) and [delay interpolation](https://www.dsprelated.com/freebooks/pasp/Delay_Line_Interpolation.html) explain why the fractional delay and loop response matter when changing pitch. The classic string tests measure adjacent frets and bending through fractional delays. They use generated excitation.
- **Scoring.** Listen for a stable pitch under moving overtones, a slow entry and a controlled return to silence. The [Omnisphere demonstration](https://www.youtube.com/watch?v=VxMuJGJQQ5k&t=283s) describes modulation and [layering](https://www.youtube.com/watch?v=VxMuJGJQQ5k&t=563s). The [Pigments demonstration](https://www.youtube.com/watch?v=ZPS_K3kPgEg) describes combining sound engines. Our implementation uses generated layers. See [pad research](ambient-research.md) for the articles, musician discussions and isolated measurements.

## Listening room

Run `node tools/tests/studio_auditions.mjs <new-output-folder>` with Node 26. The [generator](../../tools/tests/studio_auditions.mjs) writes 185 isolated 48 kHz WAVs covering all 30 sounds, a self-contained **Listening-room.html** and 30 smaller pages under **Individual instruments**. Supply the local voices.wasm from `219c4894` as a second argument to include earlier mono comparisons for the Studio bank. For CC and channel pressure examples, the alternate uses the same engine with those messages removed. Pitch bends remain in both versions. The classic examples accept a user reference. The WAVs keep their velocity differences. Choose a matching note or gesture from your own authorized instrument if available. Keep the velocity, release and effects comparable.

The optional comparison accepts one local uncompressed mono or stereo WAV of up to 20 seconds and 12 MB. It shuffles A and B, hides the waveform, and uses active-window RMS and peak headroom to attenuate the louder sample. This is an approximate match. Make a choice before revealing the identity. Revisit soft attacks, repetitions, overlapping keys and the end of each note. A single isolated-note choice cannot establish a preferred full instrument.

### Violin and piano listening target · 1 January 2027

The user rejected the Solo violin sound in the original room. The result for
violin realism is **fail**. The previous SWAM chapter notes informed the
controls only. No external instrument recording was used for comparison.

The new target for both voices is [Artur Sekura’s Stradivari Violin and Maverick Piano demo](https://www.youtube.com/watch?v=h9GmnnUiOmE).
The instrument names and manuals informed the initial checks. The user
subsequently supplied a local MP3. The first piano entrance, the violin
entrance and later sustained high notes informed a separate listening pass.
The reference stays outside Git, the test generator and the engines. The two
instruments overlap, so measurements of those passages are approximate.
The recording does not isolate a section. Matching its tone is **not_asserted**.

The generator also writes **Violin-and-piano.html**. Each instrument has
soft and firm G3, D4, A4 and E5 strikes. Start by matching the held note
to an authorized dry recording at the same pitch. The comparison slot is
empty until a local WAV is selected. The following checks are diagnostic.

- For violin, listen to the A4 to B4 change after a gap, with 8 ms Glide
  and with 140 ms Glide. The [articulation guide](https://docs.native-instruments.com/online-guides/stradivari-violin-manual/en/articulation.html)
  distinguishes a new bow, a finger change and a slide. OpenStudio approximates
  these with separate attacks and glide times. It has no dedicated finger
  change or continuous rebow model.
- For piano, compare the same D4 strike released at 285 ms with the pedal
  up, partway down and fully down. Listen for the hammer, the tail after
  key release and damping when the pedal lifts at 1.95 seconds. See the
  [Maverick manual](https://docs.native-instruments.com/pdf-guides/THE_MAVERICK_Manual_English.pdf#page=10)
  for the distinction between pedal resonance and overtones.

### Compare the new strings and piano with the earlier listening room

Use **Strings-and-piano.html** for a blind comparison against the previous OpenStudio voices. It includes 34 pairs. Choose a gesture, open **Compare earlier build**, alternate A and B, then select **Reveal**. **Shuffle** starts another blind round. **End comparison** restores the single-voice controls. **Mono** applies to single-voice playback. The comparison uses active-window RMS to approximate equal levels. The two builds receive the same events, with no added effects. Neither side contains the supplied recording.

- **Solo violin** keeps the bow moving during a slide. Compare the short finger change with a slower slide and listen for the vibrato to return after arrival.
- **String section** starts with the principal, then adds a nearby player before the remaining players join. Compare the low register, an expression swell and a four-note chord.
- **Concert grand** varies the hammer impulse and the decay of individual strings. Compare quiet and firm strikes, held notes and pedal lifts.

To reproduce this room, export `frontend/web/instruments/voices.wasm` from `219c4894` and `7b835092` using `git show <commit>:frontend/web/instruments/voices.wasm` with output redirected to separate files. Run `node tools/tests/studio_auditions.mjs <new-folder> <mono-bank> <previous-stereo-bank>`. The older mono bank belongs to the historical room. The earlier stereo bank supplies the before clips for this room.

## Boundaries

- These are synthesized instruments. String attacks, finger transitions and cabinet drive approximate specific playing actions. Drive processes each note separately. Concert grand models sympathetic ringing, variable damper lift from CC64 values 1–63, sustain and catching a fading note at 64 or above, sostenuto on CC66 and soft pedal on CC67. It models a limited set of string interactions.
- The web fretboard can sound the same pitch on two strings independently. A recorded pattern has one gesture per pitch at a time. It keeps the first simultaneous unison and reports the skipped duplicate. Portable takes extend note lengths for pedal holds and can retain partial damper positions. With Glide above zero the engine plays one held pitch per channel.
- Hosts without live AudioWorklet support give short key previews. Use Tone or the rendered pattern to hear the full envelope. Wait for the **Preparing** indicator or keep a key held through it. Startup drops taps released before the audio node is ready.
- The 12 earlier factory sounds and external plug-ins use separate processing paths. Hardware output, host routing, mix effects, format conversion, per-note expression and clip boundaries can affect project playback. A kernel comparison does not establish end-to-end identity.
- **not_asserted** covers premium instrument superiority, player preference, physical touch and latency, and iOS or iPadOS device behavior. Browser WebKit tests cover the browser engine only. All device work for this checkpoint used automation.

## Qualification record

### Reference follow-up

The updated engine at `f7a05efd` produced portable SHA-256 `15c18ef0841547690d94768c3683197843a54757f67b17d9bbd8b0ea19dc50de`. The offline debug APK built with this bank has SHA-256 `d4ee7dd733c7fa971099251bbe7c16891af7df1be03b14d95b9ff2a47a53781a`. The [work log](work-log.md) records the native, portable and comparison checks separately from the earlier results. The original listening verdict applies to the earlier build. A verdict on the new sounds is **not_asserted**.

### Earlier development build

These development results cover UI commit `7b835092`, the last portable synthesis commit `9c7fb65d` and the Apple precision change `2c70edbd`. The website development guide at `c78b5f7` references the UI commit. Node 26.15.1 ran locally. No release or live account was needed.

- Portable bank SHA-256 `36798587be6a7d20fda62f7d8007be1ecb4a44732a560213e9ac2f98f2cdb175`. Rebuilding after the Apple precision change produced the same bytes.
- Android debug APK SHA-256 `e44a4000446f16e75b78e70bc440336f03fa3f4a4a9d88cd5b559229ae12396c`. This is a private development build.

| Check | Result | Evidence |
| --- | --- | --- |
| Kernel safety | pass | 15 native suites. A separate pad sweep under address and undefined-behavior sanitizers exercised 17,694,720 frames across 12 rates from 8 to 768 kHz. |
| Keyboard range | pass | 30,552 native and 10,184 WASM cases across 17 pitched models and 49 drum sounds at eight velocities. Checked both channels for signal, finite bounded output and subnormal samples. C++ at 44.1, 48 and 96 kHz, portable print at 48 kHz. |
| Desktop | pass | Frontend build, CMake Debug, 424 stock checks with 180 strikes and 12 six-note attacks, isolated preview, MPE, 99 MIDI/CLAP checks and 16 additional headless cases. 4,798 desktop unit tests. 30 editor checks in Chromium and WebKit with the simulated bridge. |
| Portable | pass | 2,004 unit tests and E2E type checking. 388 browser cases passed against the final staged editor. One simultaneous touch and keyboard test requires Chromium. Firefox and WebKit each skipped it. Three browser engines covered compact layouts, preset search, editable rolls, gesture handoff, MPE, Undo, archive reopening and output routing. |
| Android | pass | Assemble, lint and four ABI packaging checks. All 51 compiled web assets matched the installed package contents byte for byte. Android 36 WebView phone and tablet emulators at 412×815 and 1280×720 passed 27 test groups each, with 53 live snapshots each. All 49 drum targets. 24 phone and 23 tablet layouts. Matched 52 render diagnostics per device including left-channel signatures, peaks, RMS and side sums. The overdub review message was checked in automated browsers. |
| Classic controls | pass | 7,440 portable measurements paired implicit and explicit factory settings. The 3,720 pairs agreed. Controls target the actual patch. Classic desktop and portable signal paths still differ. |
| Listening room | pass | Rebuilt the room, compared all 185 WAVs and 30 individual pages to the ZIP contents byte for byte, and checked local playback routing, shuffling, level matching and validation through a silent sink in three engines. |
| Transitions | pass | 18 models × three sample rates × three Glide settings. A 257-frame native buffer and 128- and 509-frame portable blocks carry the same timestamped controller trace. The portable results agree across block sizes. Both channels go silent after both MIDI channels receive All Sound Off. Ordinary pressure preserves legato. |
| Timbral and level differences | diagnostic_only | At 96 kHz an Apple partial could retire one frame earlier, changing the phase at a quiet palm-muted transition. The old 12 ms case exceeded the regression guard at 0.006234 peak difference. After widening the decay exponential on Apple, the maximum across all 162 cases was 3.13 × 10⁻⁷. This compares the engines before the host mix. |
| Low register | diagnostic_only | At velocity 100, maximum adjacent-key energy change fell from 6.66 to 2.98 dB for Velvet horizon and 4.37 to 2.64 dB for Distant tide. In a separate classic guitar test the maximum initial 250 ms spread fell from 10.74 to 1.47 dB. Different tone colours can still produce uneven perceived loudness. |
| CPU cost | diagnostic_only | In 84,864 dedicated 128-frame pad blocks at 48 kHz, no block exceeded its budget. With 32 held stereo voices, median time for Velvet horizon increased from 7.30% to 11.07% of the block. Distant tide increased from 7.89% to 10.34%. These figures describe this Mac and this test. |
| Listening preference | not_asserted | A player has yet to audition this exact set against matched licensed references. The demonstrations guided the gestures. No vendor audio was incorporated. No physical phone, touch latency, live hardware, iPhone or iPad qualification in this pass. |

### Sustained playback checks

Each row is one wall-clock run covering all 18 Studio voices. The bank column identifies the matching portable snapshot by the first eight SHA-256 digits. Native builds use those shared sources. The 48-second native run predates the final Apple-only change. Several runs overlapped with builds, emulators and tests. Their durations cannot be added to infer elapsed development time.

**Signal checks passed.** Repeated voices within each run produced the same signatures with no subnormal output. The live WASM buffer stayed at 458,752 bytes after warm-up. For the last bank, a separate unpaced 48-second rerun reproduced all 36 stereo hashes.

**Timing is diagnostic_only.** The uninterrupted deadline target failed under concurrent load. Native blocks contain 256 frames (5.333 ms at 48 kHz). Portable blocks contain 128 frames (2.667 ms). Late counts measure processing intervals beyond those budgets, including any scheduling interruptions. Native p99 is the worst per-voice p99. WASM p99 is over the run and includes event dispatch. Neither measures audio hardware underruns. Node scheduling and measurement overhead can also delay completion. In the 48-second portable run 8,382 finishes crossed the deadline including those costs, with 28 over-budget processing intervals.

| Bank | Engine | Passes × seconds per voice | Blocks | Late | p99 ms | Max ms |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| d9fdfb2c | Native | 4 × 100 | 1,350,000 | 113 | 2.802 | 45.369 |
| 2b11a957 | Native | 4 × 76 | 1,026,000 | 106 | 2.239 | 45.877 |
| 75a86ca7 | Native | 3 × 76 | 769,500 | 39 | 2.179 | 55.171 |
| d10487df | Native | 3 × 58 | 587,250 | 34 | 2.022 | 23.719 |
| 36798587 | Native | 2 × 48 | 324,000 | 38 | 2.007 | 16.182 |
| d9fdfb2c | WASM | 2 × 108 | 1,458,000 | 24 | 0.354 | 6.715 |
| 2b11a957 | WASM | 2 × 144 | 1,944,000 | 44 | 0.292 | 19.320 |
| 75a86ca7 | WASM | 2 × 120 | 1,620,000 | 43 | 0.266 | 12.957 |
| d10487df | WASM | 2 × 100 | 1,350,000 | 35 | 0.173 | 10.297 |
| 1ccee514 | WASM | 2 × 60 | 810,000 | 28 | 0.181 | 25.123 |
| 36798587 | WASM | 2 × 48 | 648,000 | 28 | 0.183 | 25.324 |

### Follow-up timing checks

After the Apple string change, the native probe completed two passes of six seconds per voice with matching signatures and no subnormal samples. Four of 40,500 blocks exceeded 5.333 ms. The highest per-voice p99 was 3.052 ms and the maximum was 12.841 ms. In a separate short portable check, two four-second passes had zero processing overruns in 54,000 blocks. The p99 was 0.291 ms and the maximum was 1.151 ms. Scheduling and validation together produced 25 late finishes. These runs used different event patterns and overlapping work. Sound quality and device latency remain outside the measurements.

With the builds, emulators and other stress probes stopped, a final native control ran two passes of two seconds per voice. The 13,500 blocks had zero processing overruns. The worst per-voice p99 was 3.275 ms, with a maximum of 4.871 ms. This short control does not rule out occasional stalls in longer sessions.

### Documentation checks

The app shortcut documentation validator passed. The website guide for Studio instruments passed type checking, lint and 10 local layout checks across five viewport widths and both motion settings. The private preview checklist also passed five width checks. The optional combined shortcut test initially failed on six coordinated 0.1.10 guides. The follow-up validator checks the reviewed source at `9d99538b` separately from the release tag at `3f6910e9`. Both revisions agree on the three input files. The development branch adds two unrelated actions. The combined audit passed without relabeling the guides.

### Reproduce the local checks

- Run `python3 -B tools/tests/test_studio_performance.py -v` from the app root. The tests use a temporary C++17 executable and require no audio device.
- Build the portable kernel with `sh frontend/web/instruments/build.sh` using the project Zig toolchain. Two builds produced identical bytes. The module has no imports and starts with 262,144 bytes of linear memory.
- In `frontend`, run `npm test`, `npm run test:web` and `npm run build:web`. The focused browser suites include `web/e2e/studio-voices.spec.ts`, `web/e2e/studio-live.spec.ts` and `web/e2e/studio-play.spec.ts`. Desktop editor checks use `e2e/studio-voices.spec.ts` and the regular desktop Playwright configuration.
- Run the native headless free-plugin regression cases `stock-content` and `instrument-preview` on the Debug application. These use the actual native processor. Browser editor fixtures alone cannot verify audio.
- Compile each of `tools/tests/studio_range.cpp`, `studio_transitions.cpp` and `studio_endurance.cpp` as a separate optimized C++17 executable with floating-point contraction disabled (`-O3 -ffp-contract=off` on Clang). Write executables and logs to the project QA volume.
- Run `node tools/tests/studio_range.mjs <range-executable>` and `node tools/tests/studio_transitions.mjs <transition-executable>`. The transition probe uses private pipes for synthetic PCM. It does not open audio devices.
- For native endurance, the arguments are seconds per voice, passes and optional `--paced`. To reproduce the 48-second portable test use `node tools/tests/studio_endurance.mjs 48 --paced`. This takes 28 minutes 48 seconds across all voices. Redirect stdout to a new JSONL file for the evidence. Omitting `--paced` exercises the same event stream without waiting for each block.
- For the complete offline listening room, extract the earlier kernel with `git show 219c4894:frontend/web/instruments/voices.wasm` into a new local binary file. Pass its path after the output folder to `studio_auditions.mjs`. Keep the generated assets outside the repository.
