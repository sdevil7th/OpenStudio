# Grand piano, acoustic drums and analog synth

[StudioKeys.h](../../Source/StudioKeys.h) makes four voices from oscillators, resonances and filtered noise. The native and WebAssembly engines use the same source. The articles below explain the acoustic mechanisms. Player discussions suggest what to audition. Specific tunings, response curves and decay times are original design choices.

## Grand piano

Try the same key softly and firmly, then hold notes in the bass, middle and top registers. A firmer strike excites more high partials and a brighter hammer transient. The model keeps the first partial on pitch and stretches the higher ones according to string stiffness. It models the hammer position as a dip in the overtone spectrum. Two low soundboard modes give the initial strike a body. [Physics-informed piano modeling](https://www.frontiersin.org/journals/signal-processing/articles/10.3389/frsip.2023.1276748/full) and [Klaus Wogram on grands and uprights](https://acoustics.org/pressroom/httpdocs/146th/Wogram.htm) describe how hammer contact, inharmonicity and onset affect piano sound.

Listen to the change from the initial bright ring into the quieter tail. The lower four partials split into a faster central component and slower, slightly detuned companions above the single-string bass range. The highest partials lose energy sooner. A [discussion among Pianoteq players](https://forum.modartt.com/viewtopic.php?id=3820) describes how changing sustain can also alter attack, and why direct and residual decay deserve separate attention. This model approximates that transition within each voice. It does not simulate energy transfer among all undamped keys.

## Acoustic kit

Compare a quiet snare ghost note with an accent, then strike adjacent toms. Several membrane modes relax together after impact, each with its own decay. A separate filtered stick impulse and a longer layer for the snare wires change with velocity. The low kick modes fall in pitch more quickly and further than the toms. See [Scott and Morrison on jazz kit acoustics](https://acousticstoday.org/wp-content/uploads/2022/11/The-Acoustics-of-the-Modern-Jazz-Drum-Kit-E.-K.-Ellington-Scott-and-Andrew-Morrison.pdf) and [Sound On Sound on the snare head and wires](https://www.soundonsound.com/techniques/engineering-drums-live-part-one).

Compare the closed, pedal and open hi-hats, then ride bow and bell. The plate voices combine unevenly spaced modes with short stick noise and a more diffuse wash. Bell strikes emphasize a few lower modes. The strike seed changes relative mode strength and phase. Colour shifts the spectral balance of both the modes and noise. A [Gearspace discussion of hi-hat dynamics](https://gearspace.com/threads/how-do-i-find-the-right-rythm-for-high-hats.846780/page-2) suggested linking attack to velocity. Test repeated strokes in a full kit at several velocities. The model recognizes [General MIDI](https://midi.org/general-midi) percussion numbers 35–81 and aliases 22 and 26 for hats. The host determines the exposed pads, note lengths and choking.

## Analog poly and lead

Hold a chord on the poly sound and then a single note on the lead. The poly voice has a slower opening and a wider tuning spread. The lead has a shorter filter sweep, stronger resonance and more sub-oscillator. A moving pulse width and small, repeatable differences in envelope time and filter trim give held notes movement. A pitch bend changes oscillator speed without restarting the attack. Aftertouch opens the filter. The host supplies the bend or glide trajectory.

The [Prophet-6 manual addendum](https://sequential.com/wp-content/uploads/2022/02/Prophet-6-Manual-Addendum-OS-v1.6.7.pdf) and [Sequential users' discussion](https://forum.sequential.com/index.php?topic=5846.0) distinguish differences among individual voices from continuous pitch drift. The saw and pulse oscillators use polynomial edge corrections to reduce aliasing. See [Välimäki, Pekonen and Nam on bandlimited synthesis](https://pubmed.ncbi.nlm.nih.gov/22280720/).

## Listening and limits

Audition at matched levels, both solo and with other voices. Check whether soft attacks speak clearly, held notes stay in tune and rapid accents leave room for the next hit. The models require no samples, paid services or network calls. Deterministic signal checks can identify clipping, discontinuities and incorrectly routed gestures. Perceived realism and musical preference require listening.
