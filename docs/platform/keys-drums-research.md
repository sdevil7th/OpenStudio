# Grand piano, acoustic drums and analog synth

[StudioKeys.h](../../Source/StudioKeys.h) makes four voices from oscillators, resonances and filtered noise. The native and WebAssembly engines use the same source. The articles below explain the acoustic mechanisms. Player discussions suggest what to audition. Specific tunings, response curves and decay times are original design choices.

## Grand piano

Try the same key softly and firmly, then hold notes in the bass, middle and top registers. A firmer strike excites more high partials and a brighter hammer transient. The model keeps the first partial on pitch and stretches the higher ones according to string stiffness. It models the hammer position as a dip in the overtone spectrum. Two low soundboard modes give the initial strike a body. [Physics-informed piano modeling](https://www.frontiersin.org/journals/signal-processing/articles/10.3389/frsip.2023.1276748/full) and [Klaus Wogram on grands and uprights](https://acoustics.org/pressroom/httpdocs/146th/Wogram.htm) describe how hammer contact, inharmonicity and onset affect piano sound.

Listen to the change from the initial bright ring into the quieter tail. The lower four partials split into a faster central component and slower, slightly detuned companions above the single-string bass range. The highest partials lose energy sooner. A [discussion among Pianoteq players](https://forum.modartt.com/viewtopic.php?id=3820) describes how changing sustain can also alter attack, and why direct and residual decay deserve separate attention. This model approximates that transition within each voice. It does not simulate energy transfer among all undamped keys.

### Middle C refinement

The first firm Middle C audition had a very even held tone. The revision separates the brief felt contact from a slower burst of upper string energy. A rounded force pulse excites the board, and the held strings continue to drive a low-mid dip and a brighter bridge band. The higher partials lose energy more quickly. The first partial, string stiffness, unison spacing and overall velocity-to-gain curve stay unchanged.

`pass` for the standalone [grand regression](../../tools/tests/studio_grand.cpp) and separate optimised and sanitizer probes. A nine-second hold exposed subnormal values in the revised resonators after MIDI 112 and 127 had decayed. Retiring the spent filter states removed those values in the repeat check. The rate sweep covered 8–768 kHz and checked finite, repeatable output under moving controls.

`diagnostic_only` for a 48 kHz Middle C strike at velocity 108, Colour 0.53, before output gain. Over the first 1.35 seconds, RMS changed from −19.24 to −19.50 dBFS. In the 15–70 ms window the fourth harmonic measured about 7.4 dB below the fundamental, compared with 10.4 dB previously. In the 220–700 ms window it was about 22.5 dB below. The short windows measure energy projected at integer multiples of the played pitch and do not track individual stretched string modes.

`not_asserted` for the revised sound's realism. Compare the attack, the change through the first half second and the quieter tail at matched levels.

### Hammer contact and early sustain

At velocities 48, 80, 100 and 127, listen for two things on Middle C. The
tap changes first. After the tap, listen for the ring from the string before
the softer tail settles in. Compare it to the same touch in the bass and
high treble.

[Askenfelt and Jansson](https://www.speech.kth.se/music/5_lectures/askenflt/stricont.html)
measured shorter hammer contact as playing intensity rises.
[Hall’s string measurements](https://www.speech.kth.se/music/5_lectures/hall/compare.html)
show how the string motion develops during the impact.
[Russell’s account of piano dynamics](https://www.acs.psu.edu/drussell/Piano/Dynamics.html)
explains why both register and striking speed matter for the upper partials.

OpenStudio gradually shortens and strengthens the tap above velocity 48,
with the largest change in the middle register. The bridge excites the
upper modes and keeps the fifth through tenth partials moving longer after
the initial impulse. The first four unison groups keep their tuning, decay
times and balance. The original dip near the eighth partial stays in place.
These are design choices for the shared model.

`pass` for the [attack and sustain](../../tools/tests/studio_grand.cpp)
and [damper](../../tools/tests/studio_damper.cpp) checks. An isolated
8–768 kHz sweep also checked finite and repeatable output. In a separate
630-case sweep, catching the note with the pedal preserved more energy than
leaving the pedal up. All 360 catches at velocities 1, 8, 24 and 48 matched
the previous model sample for sample.

`diagnostic_only` for six strike positions at 48 kHz, Middle C velocity 100,
Colour 0.53, before output gain. Relative to the preceding model, the share
of signal power in the 2–5 kHz band rose 6.9 dB during the first 4 ms and
6.6 dB over 50–280 ms. Total RMS over 700 ms rose 0.17 dB. The longer
ring also brightens the later tail. A simultaneous 16-key stress cluster
at maximum velocity and brightness reached 0.9984 after stereo peak
protection at 8 kHz.

`not_asserted` for realism or preference. Listen at matched levels on the
intended output and check dense chords as well as single notes.

### Sympathetic strings

Hold middle C very softly, tap the C above firmly, then let go of the upper
key. Compare the tail with a tap one semitone higher. This adapts a
[Pianoteq player’s listening test](https://forum.modartt.com/viewtopic.php?id=6239).
OpenStudio keeps a quiet attack at velocity 1. A key retained with sustain or
sostenuto can respond too.

[Zambon, Lehtonen and Bank](https://dafx.de/paper-archive/2008/papers/dafx08_37.pdf)
describe coupling through the bridge and how it varies with register.
Our approximation compares eight partials of a new hammer strike with the
first four stretched partials of each already open key on its MIDI channel.
Nearby frequencies transfer more energy. An 11–17 ms rise time constant
lets the receiving partials build without a new attack. They keep their
phase, tuning, damping and stereo position. Repeated strikes share a cap for
each receiving mode. Matching runs at the strike only, after resolving its
initial pitch gesture. It skips same-sample chords, keys still gliding and
closed or retired strings. It models previously played keys only. It adds
neither room acoustics nor a second set of voices for the full harp.

`pass` for [the coupling checks](../../tools/tests/studio_sympathetic.cpp)
in optimized and sanitizer builds. These exercise soft onset, register and
pitch matching, repeated excitation, key and pedal holds, channel isolation,
substitution before the first audio block, initial pitch gestures, key reuse,
voice stealing and panic. A separate comparison of 15,731,700 isolated piano
samples at 8–768 kHz found no change. The revised key voice occupies 840 bytes
on the test Mac including the earlier stereo work.

`diagnostic_only` for the following results. At 48 kHz a C5 strike at velocity
115 added an RMS of 0.00218 to a retained C4 at velocity 1 over 50–200 ms,
before output gain. Raising C5 by one semitone produced zero additional
signal. The 32-voice native stereo stress test averaged 407 µs of CPU time per
128 frames, compared with 400 µs before coupling and controller changes.
Both versions had occasional wall-clock overruns during concurrent work.
Local evidence lives under `instruments-219c4894/sympathetic`.
Hardware deadlines and perceived realism remain `not_asserted`.

### Damper contact and re-pedalling

Release a firm middle C with the pedal up, with Half pedal, then with
Sustain. For the last example, lift the pedal and catch the note again
while it is fading. Listen for a brief change in colour as the felt lands
and for the remaining string sound when you catch it.

Part-pedalling changes the rate of decay and the balance of harmonics
during contact. The shorter strings in the top register usually have no
dampers. [Lehtonen, Askenfelt and Välimäki](https://pubmed.ncbi.nlm.nih.gov/19640015/)
and [Yamaha on the treble register](https://faq.yamaha.com/uk/s/article/000012300)
describe these effects. The [Unsampled Piano technical notes](https://unsampled.mgth.fr/docs/parameters/dampers/)
explain why partials with little movement under the felt lose less energy.

OpenStudio approximates the contact with a short dip in the moving string
modes. Each mode's weight is its mean squared displacement over 12–18% of
the string length. The felt travels for 7 ms and applies pressure over the
next 72 ms. Strike strength, remaining vibration, pedal depth, register and
release time determine the amount. These timings and dimensions are design
choices. The effect tapers out by 1,200 Hz. All keys retain the selected
release envelope. Contact starts when a key is up and neither sustain nor
sostenuto holds it. Re-pedalling during contact
keeps the reduced motion of each partial. There is no separate noise source.

`pass` for [the damper checks](../../tools/tests/studio_damper.cpp) in optimized
and sanitizer builds. An isolated comparison ran 540 cases varying
pitch, velocity, hold length, release, pedal and sample rate, plus 450
early and late pedal catches. Tests included repeated half-pedal values,
block sizes, stereo fold-down, silent strings, panic and exact fade endings.

`diagnostic_only` for tone and runtime. At 48 kHz, middle C at velocity 108
released after 180 ms with a 320 ms fade showed a 1.69 dB reduction near
the third partial and 0.28 dB at the fundamental over 7–65 ms. Overall RMS
over 7–79 ms fell by 0.46 dB with the pedal up and 0.11 dB at CC64 = 40.
On the test Mac the key voice grew from 840 to 860 bytes. With all 32 keys
released together, the median paired runtime increased 11.5% over the first
80 ms and 2.0% over the whole 320 ms fade. The local reports are under
`instruments-219c4894/damper-proposal`. Hardware performance and subjective
realism remain `not_asserted`.

## Acoustic kit

Compare a quiet snare ghost note with an accent, then strike adjacent toms. Several membrane modes relax together after impact, each with its own decay. A separate filtered stick impulse and a longer layer for the snare wires change with velocity. The low kick modes fall in pitch more quickly and further than the toms. See [Scott and Morrison on jazz kit acoustics](https://acousticstoday.org/wp-content/uploads/2022/11/The-Acoustics-of-the-Modern-Jazz-Drum-Kit-E.-K.-Ellington-Scott-and-Andrew-Morrison.pdf) and [Sound On Sound on the snare head and wires](https://www.soundonsound.com/techniques/engineering-drums-live-part-one).

### Articulation and repeat strokes

The model recognizes [General MIDI](https://midi.org/general-midi) percussion numbers 35–81 and two additional hi-hat edge inputs, 22 and 26. Pad exposure, any upstream note remapping, choking and note lifetimes belong to the host.

- **Kick and toms.** Compare the softer beater on 35 with the harder attack on 36. On 41, 43, 45, 47, 48 and 50, repeated strikes redistribute energy between the coupled head modes and upper ring. Impact position also shifts the stick sound. Timing stays on the grid. [Drumeo's explanation of stroke position and touch](https://www.drumeo.com/beat/master-your-snare-sound/) informed the variation.
- **Snare.** Play 38 softly, then with an accent, then compare the tighter 40. Displacement of the head shapes the buzz that follows the stick. A ghost stroke still engages the wires while an accent excites higher resonances and sustains the buzz longer. This is a compact approximation of the coupled heads and wire collisions discussed by [Bilbao](https://pubmed.ncbi.nlm.nih.gov/22280714/). The separate cross-stick on 37 models wood against the rim with a damped head.
- **Hi-hats.** Alternate the tip on 42 and 46 with the broader edge stroke on 22 and 26. The pedal close on 44 lacks the wooden attack. [Yamaha's playing guide](https://data.yamaha.com/files/download/other_assets/1/1354801/DTX-PROX_owners_manual_En_D0.pdf#page=33) distinguishes playing zones and foot closure. A [Gearspace discussion](https://gearspace.com/threads/how-do-i-find-the-right-rythm-for-high-hats.846780/page-2) suggested testing hi-hat dynamics across repeated strokes.
- **Cymbals.** Compare the bow on 51 with the more focused bell on 53. Try light and firm strokes on crash 49 and the broader China on 52. Nearby pairs of resonances beat against each other. Velocity changes how much energy reaches the upper modes and how long the bright wash lasts. The Colour control shifts the balance. [Nguyen and Touzé](https://perso.ensta.fr/~touze/PDF/2019_BaoCT_TaperedCymbals_JASA.pdf) discuss the impact site, taper and nonlinear plate response. The kit approximates these contrasts with a fixed bank of resonances and two independent bands of filtered noise.

### Shaken, scraped and struck percussion

- **Cabasa and maracas.** Compare the bright, tightly spaced contacts of the [steel chain](https://www.lpmusic.com/products/lp234a-afuche-cabasa-standard/) on 69 with the slower build and lower resonances of loose seeds on 70. Seeded impulses excite two filtered bands. [Cook’s particle modelling study](https://www.cs.princeton.edu/courses/archive/spring05/cos598E/bib/CookWASPAAFinal03.pdf) and [McGill’s collision model](https://caml.music.mcgill.ca/~gary/307/week11/node12.html) informed the design.
- **Güiro, vibraslap and tambourine.** The scraper slows as it crosses the ridges. A short stroke on 73 starts faster than a long one on 74. On 58 a knock sets off a slower chamber rattle, inspired by the [wooden Vibra-Slap](https://www.lpmusic.com/products/lp208-vibra-slap-standard/). On 54 a frame hit accompanies closely spaced pairs of jingles.
- **Wood and metal.** The short upper modes of the claves on 75 give way to a clear bar resonance. Compare that with the hollow attack of the high and low [slit blocks](https://omeka-s.grinnell.edu/s/MusicalInstruments/item/2699) on 76 and 77. Cowbell 56 and agogos 67 and 68 have different mode spacing and sustain. The open triangle on 81 has beating resonances that die quickly when played muted on 80. [Measurements of musical triangles](https://www.mdpi.com/2076-3417/12/12/6275) motivated independent mode damping. All tunings and decay times are OpenStudio design choices.

### Closing a ringing hi-hat

Strike an open tip (46) or open edge (26). CC4 at 0 leaves the plates open. Increase it to shorten their decay. Pressing through 112 closes a ringing hat over 15 ms. Striking with the pedal already down gives a short hit. Reopening never brings back the lost ring. A pedal closure alone makes no new sound. Use 44 for a separate foot chick. Notes 22 and 42 stay closed. No other kit pieces follow the pedal.

The [XLN MIDI mapping manual](https://support.xlnaudio.com/hc/en-us/articles/16593408783389-MIDI-Mapping-Window) and [Toontrack controller range discussion](https://www.toontrack.com/forums/topic/hihat-pedal-range-tuning/) informed the polarity and continuous transition. The damping curve and closure threshold are specific to OpenStudio. Some devices send reversed values or cover a narrower range. Adjust the module before playing. Physical pedal calibration remains unverified.

### Isolated checks

`pass` for [studio_drums.cpp](../../tools/tests/studio_drums.cpp) in optimised and sanitizer builds. Every listed input produced a repeatable onset across six rates from 8 to 768 kHz. The old header failed the sample-rate check for snare 38. Normalizing the filter excitation at note-on keeps its power consistent across rates. A separate stress probe covered 6,912 strikes and 51,882,144 samples with changing controls. No non-finite or subnormal output was observed. Skipping both filters after the strike and wash envelopes reach zero preserved the exact output across 42,467,600 comparison samples.

`diagnostic_only` for comparisons with `219c4894`. On closed hat 42 at velocity 115, the difference in first-100-ms RMS between 48 and 768 kHz fell from 5.67 dB to under 0.01 dB across 12 strikes. At 48 kHz the mean spectral centroid of crash 49 rose from 4.44 kHz at velocity 27 to 5.94 kHz at 105, using ten seeded strikes and a 4,096-sample Hann window. The earlier values were 6.07 and 6.36 kHz. The revised cross-stick and snare use more resonances. The shared key voice occupied 788 bytes on the test Mac at that revision.

`pass` for the extended percussion tests in optimized and sanitizer builds. The earlier voice failed the cabasa and maracas comparison. Fixed-point collision timing reduced the largest difference across fused and unfused builds from 0.187 to below 0.000001 in 432 comparisons. A separate moving-control probe covered 616 strikes across 11 rates from 8 to 768 kHz with no non-finite or subnormal samples. The changes kept the same voice size and preserved 10,260,000 samples exactly on unaffected voices. Local evidence is under `instruments-219c4894/kit-isolated`.

`diagnostic_only` at 48 kHz, velocity 96 and factory Colour. The first 8,192 samples of cabasa and maracas had spectral centroids of 8.0 and 8.0 kHz before, then 8.5 and 5.1 kHz. The time to 99% of total hit energy changed from about 79 ms on all three wood sounds to 51 ms on claves, 71 ms on high block and 94 ms on low block. The triangle test checks a specific folded tone at 8 kHz sample rate. It does not rule out every form of aliasing.

`not_asserted` for perceived realism and preference. Listen for the distinction between tip and edge, changes in the snare decay and the wash behind repeated ride notes at matched levels.

## Analog poly and lead

Hold a chord on the poly sound and then a single note on the lead. The poly voice has a slower opening and a wider tuning spread. The lead has a shorter filter sweep, stronger resonance and more sub-oscillator. A moving pulse width and small, repeatable differences in envelope time and filter trim give held notes movement. A pitch bend changes oscillator speed without restarting the attack. Aftertouch opens the filter. The host supplies the bend or glide trajectory.

The [Prophet-6 manual addendum](https://sequential.com/wp-content/uploads/2022/02/Prophet-6-Manual-Addendum-OS-v1.6.7.pdf) and [Sequential users' discussion](https://forum.sequential.com/index.php?topic=5846.0) distinguish differences among individual voices from continuous pitch drift. The saw and pulse oscillators use polynomial edge corrections to reduce aliasing. See [Välimäki, Pekonen and Nam on bandlimited synthesis](https://pubmed.ncbi.nlm.nih.gov/22280720/).

### Playing through a slide

Set Glide above zero and overlap a soft note with a stronger one. Both synths
now ease toward the new key’s level and filter brightness while keeping the
oscillators and envelopes running. Lift the second key while holding the first
to return to its touch. Leave a gap for a fresh attack. With Glide off the
polyphonic voices stay independent. This choice of legato response draws on
[Native Instruments’ mono modes](https://docs.native-instruments.com/ni-tech-manuals/conflux-manual/en/settings-page)
and a [player discussion of retriggering](https://forum.sequential.com/index.php?topic=2968.0).

The [Prophet-5 guide](https://sequential.com/wp-content/uploads/2021/02/Prophet-5-Users-Guide-1.3.pdf#page=37)
describes separate filter and loudness envelopes. Here, the poly filter opens
more slowly than the level rises. The lead has a short velocity-sensitive
filter accent that also changes pulse width. Its main oscillator carries more
of the sustained tone. The octave-down oscillator tapers away as the played
pitch moves from 86 Hz down to 45 Hz on either synth.

`pass` for [the synth checks](../../tools/tests/studio_synth.cpp) in optimized
and sanitizer builds. The previous bank failed two cases. A later touch did
not change the sustained velocity, and beating between the two main
oscillators could leave the lower octave stronger than the played pitch.
The regression includes held-key return, 32 interruptions, two render
block sizes and moving controls at nine rates from 8 to 768 kHz. The shared
key voice occupies 792 bytes on the test Mac after this revision.

`diagnostic_only` for a separate four-second 440 Hz hold at 48 kHz, velocity
0.88, factory Colour and vibrato off. Across eight seeds we compared 440 and
220 Hz magnitudes in 480 consecutive 50 ms Hann windows excluding the first
second of each strike. The sub was stronger in 32 windows on the earlier poly
and 76 on the earlier lead. It was stronger in zero windows on each revised
voice. Reports are local under `instruments-219c4894/synth`. Subjective
preference and instrument response on hardware remain `not_asserted`.

## Listening and limits

Audition at matched levels, both solo and with other voices. Check whether soft attacks speak clearly, held notes stay in tune and rapid accents leave room for the next hit. The models require no samples, paid services or network calls. Deterministic signal checks can identify clipping, discontinuities and incorrectly routed gestures. Perceived realism and musical preference require listening.
### Grace strikes, drags and rolls

[Drumeo's flam lesson](https://www.drumeo.com/beat/flam/) describes the lighter lead-in and stronger main hit. [Logic Pro's step sequencer](https://support.apple.com/en-gb/102117) demonstrates editing repeat counts inside a step. OpenStudio keeps a separate timing and velocity for every hit. On web and mobile a flam begins within the selected step, so its accented strike is later than the start of that step. Drag adds a second grace stroke. Roll divides the space remaining in the step. The editor can adjust the lead as well as every following contact.

The recorder keeps as many as eight hits per pitch per sixteenth at 480 PPQ. Snap anchors the first hit and carries the spacing of a double across the rounding boundary. Free timing rounds each strike independently. A hit at the same tick keeps the stronger velocity. Chance applies once to the group. Swing shifts and compresses its span with one tick reserved per hit. A nonzero gate ends each strike by the next one. Archive and MIDI regressions include the final ticks of a heavily swung step, same-pitch hits, tempo changes, an empty hat lane and replay after a split. No drum audio from any third party is needed.
