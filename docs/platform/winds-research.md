# Playing bowed strings, flute and tenor sax

[StudioWinds.h](../../Source/StudioWinds.h) generates six voices with no sample downloads. Each note has its own phase, noise source and resonators. The design choices below are approximations informed by acoustics and by player reports. The reports describe individual preferences. Listening remains the test of whether a setting suits a particular part.

## Follow-up after the solo listening test

The user rejected the earlier Solo violin sound. After listening to the
supplied reference and isolated OpenStudio notes, we tried a quieter upper
register. The first attempt lost too much bow texture. The current version
lets the second harmonic carry more of the lowest string, varies the edge
with bow pressure and contact position, and adds six fixed body resonances.
The width of a sustained vibrato changes with bow weight. The wheel adds a
separately bounded movement. Listen to low G3, middle D4 and upper E5 before
trying the same change with an overlapping note.

The section shares that excitation. Four supporting players each have their
own entry time, pressure curve, vibrato clock and seat. The section remains
an interpretation because there was no isolated section in the reference.
The notes below include historical measurements of earlier versions.

## What to listen for

- **Solo violin.** Hold a note and slide the pitch slowly. The harmonics move across fixed body resonances, changing their relative levels during the slide. Bow contact introduces a brief noisy edge. Sustained vibrato builds around 5.65 Hz. The model uses three low body resonances, narrower plate modes and a broader 2.55 kHz bridge response. [UNSW violin acoustics](https://phys.unsw.edu.au/jw/violinarticulation.html), [McLennan's bridge measurements](https://www.phys.unsw.edu.au/music/people/mclennan_recipe.html), [Geringer and Allen on vibrato rates](https://journals.sagepub.com/doi/10.2307/3345438).
- **String section.** Hold the same pitch with the section. Five oscillator paths enter at slightly different times with independent phase, tuning and vibrato. The wider body resonances and slower attack are design choices for a blended sound. For a precise rhythmic entrance, use a short bow instead.
- **Pizzicato and spiccato.** Compare a long key hold at the same velocity. Pizzicato begins with a brief finger pluck, with partials shaped by contact position. Its upper harmonics die away first. Spiccato keeps the bow moving across the string for a short interval before the sound decays. Players describe a light brushing contact during the bounce. [UNSW articulation measurements](https://phys.unsw.edu.au/jw/violinarticulation.html), [violinists discussing spiccato](https://www.reddit.com/r/violinist/comments/1t7pnhj/struggling_with_spiccato_any_suggestions/).
- **Flute.** Compare a quiet and a strong entrance. Air precedes the settled tone. Pressure brings out higher harmonics. The vibrato pulse changes tone and amplitude more than pitch, keeping the upper register controllable. [UNSW flute acoustics](https://phys.unsw.edu.au/jw/fluteacoustics.html), [Fletcher's flute measurements](https://www.phys.unsw.edu.au/music/people/publications/Fletcher1974b.pdf), [flutists discussing high-register pitch](https://www.reddit.com/r/Flute/comments/1iidrdc/vibrato_in_third_octave_making_pitch_go_sharp/).
- **Tenor sax.** Increase pressure on a sustained note to hear the reed edge emerge. Short notes start almost straight. Automatic vibrato starts to develop after 320 ms, following a preference described by jazz players. For a scoop, bend from below into the target. Players generally have more latitude to lower pitch than to raise it. [UNSW reed acoustics](https://phys.unsw.edu.au/jw/saxacoustics.html), [Chen and colleagues on bending](https://www.phys.unsw.edu.au/jw/reprints/ChenISMA2010.pdf), [saxophonists discussing vibrato](https://www.reddit.com/r/Saxophonics/comments/o8gfrs/good_examples_of_jazz_vibrato_for_alto_or_tenor/).

## Scope

The host supplies note pitch and release. A bend on the same note keeps its oscillator and resonator history. Starting a new voice initiates a fresh gesture. The engine accepts chromatic keyboard input beyond the natural range of the instruments. It does not enforce fingerings, model every player's anatomy or turn a new note automatically into a slur. Timbre, ensemble realism and perceived articulation quality require listening at matched levels.

## Connected notes

With Glide above zero, overlapping notes on the same MIDI channel change the ongoing bow or air stream. Their velocity changes the dynamic progressively. A higher velocity adds friction on a bowed change. Breath and reed models have a briefer interruption as the fingering changes. Their resonances, phase and vibrato continue. A gap gives a new attack. Pizzicato and spiccato receive separate impulses.

[Measurements of bow changes](https://dael.euracoustics.org/confs/acoustics2008/data/articles/001373.pdf), [flute key transitions](https://newt.phys.unsw.edu.au/jw/reprints/AlmeidaetalJASA09.pdf) and [saxophone articulation experiments](https://www.frontiersin.org/journals/psychology/articles/10.3389/fpsyg.2014.00690/full) helped distinguish the changes. [Violin legato controls](https://d1t3zg51rvnesz.cloudfront.net/p/files/product-manuals/2510/1570717951/SpitfireSoloViolin_UM_V1.3.pdf#page=11) and [VI-Control users discussing attacks and overlap](https://vi-control.net/community/threads/bbcso-strings-questions.151894/) informed the playing gestures. The precise time constants and noise levels are design choices.

## Attack and held-note revision

On the first connected interval the solo string had an unusually even, reed-like middle. The solo and short bow now start with a brief secondary slip and the contact position moves during the stroke. Six fixed resonances between 736 Hz and 3.02 kHz colour different upper harmonics as the player bends a note. The frequencies and gains are design choices. [Bowed attack measurements](https://www.auditory.org/asamtgs/asa96haw/4pMU/4pMU14.html) motivate the settling interval. [Bowed glissando measurements](https://pubmed.ncbi.nlm.nih.gov/21877814/) motivate keeping body response independent of pitch.

For tenor sax the reed edge shifts with pressure, the relative second and third harmonics move during a hold, and a filtered tongue transient precedes the sustained tone. The aim is to distinguish a gentle entry, a pressure swell and a new tongued attack. [UNSW's explanation of the pressure-flow relationship](https://newt.phys.unsw.edu.au/jw/saxacoustics.html) describes the growth in harmonics with pressure. The model approximates this effect with oscillators and resonant filters. No measured response or sound from a commercial instrument is embedded.

## Register and response

For a playing comparison, [SWAM Solo Strings](https://static.audiomodeling.com/manuals/strings/SWAM%20Solo%20Strings%20-%20User%20Manual%20-%20v3.5.1.pdf#page=69) separates the start of a note from bow pressure and expression. [Spitfire's legato guide](https://support.spitfireaudio.com/en/articles/11815979-what-is-the-difference-between-the-legato-performance-and-performance-legato-patches) describes layered attacks and transitions that respond to playing speed. [SWAM Flutes](https://www.audiomodeling.com/products/swam-flutes) and [Saxophones](https://www.audiomodeling.com/products/swam-saxophones) describe continuous changes to a held note. These are published performance features to compare during audition. No vendor recordings were used.

- **Bow and pluck.** Try a low G3 and a high E6 at equal velocity. The lower solo string responds more slowly. Bow pressure changes friction while a slow stroke varies the level independently of finger vibrato. The section gives four surrounding players their own entry, contact position and vibrato phase around a central bow. Low section and pizzicato notes use lower body resonances. On spiccato the driven string gives way to a brief free vibration as the bow lifts. A second, slightly detuned component emerges as a plucked string rings. These approximations draw on [bow force experiments](https://www.diva-portal.org/smash/get/diva2%3A133385/FULLTEXT01.pdf) and [measurements of level changes during violin vibrato](https://violinacoustics.com/wp-content/uploads/2015/08/acustica-vibrato-paper.pdf).
- **Concert flute.** Hold C4, C5 and C6 in turn. Increase pressure on each. Six partials share one phase clock. The second and third can become prominent under strong breath at the bottom of the range. At the top, the fundamental carries more of the sound. The transition follows pitch continuously, including during bends. [Fletcher's measurements](https://newt.phys.unsw.edu.au/music/people/publications/Fletcher1975.pdf#page=3) motivate the register differences.
- **Tenor sax.** Compare a quiet low note with the same note under pressure. Low attacks take longer and carry more turbulence. As the pitch passes middle C the reed waveform and overall level change gradually to represent the upper register. See UNSW's [quiet and loud low notes](https://www.phys.unsw.edu.au/music/saxophone/tenor/Asharp3.html) and [register vent measurements](https://www.phys.unsw.edu.au/music/saxophone/tenor/D5.html).
- **Rapid overlaps.** Alternate two notes on one channel with Glide on. Start the next transition before the last one ends. The attenuation and contact noise continue from their current values. Releasing both keys before the next attack gives a fresh bow or tongue onset.

### Verification

The [standalone test](../../tools/tests/studio_winds.cpp) covers ten sample rates from 8 to 768 kHz, repeated slur interruptions, velocity, controls, pitch following, seed replay, short-stroke decay and numerical bounds. The following direct voice measurements compare with the previous implementation at `219c4894`. They are **diagnostic only**. At 48 kHz, velocity 0.82, factory colour and vibrato and zero pressure, the flute's second harmonic relative to its fundamental went from about −15 dB at both C4 and E6 to −5 dB at C4 and −18 dB at E6 (seed 1, Hann window from 200 to 250 ms). For a held section A4 the median span between loudest and quietest 30 ms RMS windows fell from 11.2 to 8.1 dB (seeds 1–12, 15 ms steps from 180 ms through the first second). A listener still needs to judge tone, dynamics and perceived realism.

## Flute air and attack

Try a soft low C4 and an upper C6 separately. The earlier flute used the same broad hiss filter at both pitches. [Verfaille, Depalle and Wanderley](https://pubmed.ncbi.nlm.nih.gov/20058998/) found that even the noise in a flute attack carries information about which fingering the player used. [Wolfe and colleagues](https://newt.phys.unsw.edu.au/music/people/publications/Wolfeetal2001.pdf#page=11) measured the input impedance of different flutes and fingerings.

The revised voice retains some direct lip noise. Two broad bands of filtered air follow the fundamental and second harmonic through bends and slurs. In the upper register a third band centred halfway between them fades away during the first 100 ms. It approximates a possible overblown fingering without introducing a second pitched oscillator into the output. The band widths and register transition are design choices. Individual flute fingerings remain outside the model.

**Diagnostic only.** Compared with the kernel at `f4ce5a3a`, a 48 kHz probe used isolated C6 strikes at velocity 0.82, colour 0.5, zero controller pressure and zero wheel, seeds 1–72. Subtracting the same gesture rendered without breath isolated the noise. In the first 32 ms the noise power at 1.5 times the playing frequency rose from 0.1 dB below its neighbours to 9.4 dB above them. The neighbouring bands were centred at 1.25 and 1.75 times the playing frequency. Each measurement used three Hann projections at the centre and ±16 Hz. From 250 to 500 ms the 3.8 kHz noise band fell 3.4 dB and the complete note stayed at −18.5 dBFS RMS. These are signal checks, pending listening review.

The new bands reuse existing filter storage. In a local native 24-voice probe at 48 kHz, the median compute time per voice sample rose from 27.3 to 30.6 ns at 440 Hz and from 30.1 to 34.5 ns at 1046 Hz over nine runs. Device costs will vary. A separate sweep at 13 sample rates from 8 to 768 kHz produced finite samples and left the other five models sample-identical on the tested inputs.

## Solo violin and tenor sax on long notes

Hold a firm C4 on Solo violin, then try a separate G3 on Tenor sax. Keep the wheel still at first. Listen past the attack for changes in which overtones stand out. Add pressure to hear how the instrument responds, then connect another key with Glide on. Two smooth, independently timed controls follow the ongoing stroke or breath through the transition. Each new strike gets its own repeatable variation. The pitch and vibrato clocks have stayed the same.

- **Violin.** [Schoonderwaldt tracked players' bow force, speed and contact point](https://pubmed.ncbi.nlm.nih.gov/19894847/) over sustained strokes. His [bowing-machine measurements](https://dael.euracoustics.org/landing_pages/aaua/64871.html) also relate the distribution of energy across harmonics to bow force. In the model, changing force shapes the upper partials while a moving contact point changes the slip waveform. Some surface noise precedes the stable tone. The body resonances stay fixed as vibrato sweeps harmonics across them. [Gough's measurements](https://violinacoustics.com/wp-content/uploads/2015/08/acustica-vibrato-paper.pdf) describe why the resulting level changes differ among partials.
- **Tenor sax.** [Work on tongue release, pressure and reed control](https://acoustics.asn.au/conference_proceedings/AASNZ2016/papers/p81.pdf) informed a short rise in breath pressure after the tongue releases. The reed's opening and the strength of the second through fourth harmonics change as the lips move. Three vocal-tract bands colour the reed and air differently, drawing on [UNSW's saxophone measurements](https://newt.phys.unsw.edu.au/jw/reprints/SMACtimbre.pdf). Their frequencies, gains and timing are design choices.

**Diagnostic only.** [The held-note test](../../tools/tests/studio_winds.cpp) uses the first strike at velocity 100 with factory colour and vibrato. Starting 500 ms in, it compares each harmonic to the fundamental over 52 consecutive 40 ms Hann windows. At 48 kHz, the range of the violin's second harmonic relative to the fundamental increased from 1.3 to 5.1 dB. For the tenor's fourth harmonic the range went from 4.2 to 17.2 dB. Both checks also passed at 44.1 and 96 kHz. A separate native sweep across 13 rates from 8 to 768 kHz retained the original pitch clock and left the four other voices sample-identical. These checks establish changing spectral balance. Listener preference and realism still require audition.
