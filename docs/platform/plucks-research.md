# Guitar and bass voices

The [shared player](../../Source/StudioStrings.h) synthesizes each pluck on the device. The five models have no dependency on NAM, recordings, impulse responses or a network connection. These are original design choices informed by acoustics and players' accounts. The exact filter settings, partial counts and time constants are voicing decisions.

## How each sound takes shape

| Voice | Character to listen for | How it is produced |
| --- | --- | --- |
| Steel acoustic | A distinct pick contact, a bright edge on firm strokes and a changing balance of overtones as the string rings | The bridge drives four fixed bands at 98, 193, 391 and 1,810 Hz. Higher partials stretch slightly and decay faster. |
| Clean electric | A clear attack and a sustained note whose overtones change as it rings | The vibrating string is sampled at a virtual pickup. Its position suppresses some partials. A resonant rise near 2.6 kHz and a high cut shape the result. |
| Driven electric | Pick strength changes the amount of breakup. Bending a held note carries the distortion with it. | A bridge pickup feeds bass reduction, soft clipping, a little asymmetry, DC removal and a cabinet with low and upper-mid resonances. Softer strokes also reduce the drive before clipping. |
| Palm-muted drive | A short, pitched thump with a quickly darkening tail | Quiet ghost strokes decay faster than full accents. The pick excites the same cabinet as the driven guitar. |
| Fingerstyle bass | A round low note with a softer finger contact. Stronger attacks bring out the upper partials. | A wider plucking position, a slower attack, less high-frequency contact noise and a pronounced fundamental keep low pitches distinct. |

## From research to controls

- **Pluck and sustain.** A string set in motion transfers energy through the bridge into the instrument's body. The air and soundboard have their own resonances. The steel model keeps these frequencies fixed as pitch changes. [UNSW guitar acoustics](https://www.phys.unsw.edu.au/music/guitar/guitarintro.html) and [measurements of body modes](https://www.phys.unsw.edu.au/music/guitaracoustics/modes.html).
- **Stiffness and decay.** Listening experiments found that inharmonicity can be audible on low steel strings. Bass string construction also affects the partial frequencies. The player stretches higher partials progressively while leaving the first mode anchored. A weaker, slower-decaying second polarization on the first three modes creates a small beat during sustain. The palm mute omits this long tail. [Acoustic guitar listening study](https://www.csc.kth.se/utbildning/kth/kurser/DT2212/Guitar%20J%C3%A4rveleinen%20HUT.pdf), [Kemp on bass string construction](https://link.springer.com/article/10.1007/s42452-020-2391-2) and [Smith on coupled strings](https://www.dsprelated.com/freebooks/pasp/Coupled_Strings.html).
- **Pitch bend.** A forceful pluck can raise initial tension briefly. The model relaxes this pitch offset exponentially, with a stronger effect at higher velocity. Wheel bends move the active partials without restarting the pick or extending the decay. Fretted vibrato adds small upward excursions that return to the current pitch, including during a held bend. [DAFx study of pitch glide](https://dafx.de/paper-archive/2009/papers/paper_86.pdf) and [JustinGuitar players discussing bends and vibrato](https://community.justinguitar.com/t/how-to-play-a-melody-on-guitar/87387?page=4).
- **Finger motion.** Overlapping notes on the same channel can reuse a vibrating string. The string carries its phase, body and amp response through the pitch change. [Fender's playing lesson](https://www.fender.com/articles/techniques/master-hammer-ons-and-pull-offs) describes the abrupt downward contact of a hammer-on and the sideways tug of a pull-off. [TalkBass players](https://www.talkbass.com/threads/pull-offs-help.1435794/) discuss the balance between energy already in a vibrating string and the release finger's contribution.
- **Contact.** Measurements on wound strings found that the pitch and level of handling noise rise with sliding speed. The model estimates speed from interval and glide time, adding two quiet moving harmonics, filtered friction and brief fret taps. The frets affect contact noise while pitch travels continuously. [Pakarinen, Penttinen and Bank on wound-string handling noise](https://pubmed.ncbi.nlm.nih.gov/18247641/) and [DAFx study of string and fret interaction](https://www.dafx.de/paper-archive/details/V4Cf7-bGBHWqxAXcEo5eEQ).
- **Touch.** Bass players describe a rounder sound farther from the bridge and a more defined attack near it. The bass and electric models use different pluck and pickup positions. The note seed varies contact position, phase and vibrato speed reproducibly. During a note, colour controls upper harmonics and pressure increases level and brightness. On the driven models pressure also pushes the preamp harder. [TalkBass discussion of finger position](https://www.talkbass.com/threads/where-do-you-pluck-the-strings-and-why.1374072/).
- **Drive.** Clipping can create frequencies above the Nyquist limit. The preamp averages the nonlinear transfer over each successive input interval using an antiderivative. Drive decreases at very high pitches, and the cabinet rolls off highs in two stages. The speaker response emphasizes the midrange. Aliasing remains possible, especially at low sample rates. [Parker, Zavalishin and Le Bivic on reducing aliasing](https://dafx.de/paper-archive/2016/dafxpapers/20-DAFx-16_paper_41-PN.pdf) and [Celestion on speaker voicing](https://celestion.com/blog/crafting-the-ideal-1x12-guitar-speaker-cabinet-a-diy-guide/).

## How to play connected notes

Glide is also the articulation selector on these five instruments. Overlap different pitches on one MIDI channel. A gap starts a new pick. The setting selects the gesture independently of the amount of overlap.

| Glide setting | Gesture | What to try |
| --- | --- | --- |
| 0 | Independent plucks | Play a chord or overlap two ringing notes. |
| 1–25 ms | Hammer-on up, pull-off down | Hold the lower key, press a higher one, then release it. Try the second note softly and firmly. |
| Above 25 ms | Slide | Hold one key, overlap another and listen to the travel. Return to the first key before the slide finishes. |

The short range controls contact speed. The pitch reaches the new fret in roughly one to six milliseconds. The hammer adds a stronger fret tap, while the pull-off releases a section of string whose length depends on the interval. The model combines the energy left in the lower modes with a bounded contribution from the finger. It takes 6 ms on guitar and 10 ms on bass to transfer that energy. This timing is a design choice. [Research on guitar synthesis](https://www.research.ed.ac.uk/en/publications/real-time-guitar-synthesis/) describes the more complex interactions between fingers, strings and frets. [Orange Tree's bass manual](https://www.orangetreesamples.com/download/manual/IconicBassJaco-UsersGuide.pdf#page=16) illustrates a different controller scheme for separating legato from slides.

Long slides use the full requested duration. A new target starts from the pitch and fractional fret position reached so far. Releasing the last key without sustain stops the travel there. Friction and taps fade out through the same pickup or body as the string. During a palm mute, quieter strokes lose more upper harmonics and decay sooner. This maps [variation in palm pressure](https://www.fender.com/articles/techniques/3-keys-to-ace-your-palm-muting) to velocity on fresh strokes. A connected note adjusts drive smoothly and keeps the previous stroke's damping.

The [offline regression](../../tools/tests/studio_frets.cpp) checks the threshold across 15 sample rates from 8 to 768 kHz, repeated reversals, first-sample continuity, release during a slide, return to the held key, retrigger state, velocity and damping. A diagnostic comparison to `219c4894` used a 48 kHz low E2 at Colour 0.56, seed 123 and zero pressure. For the first 50 ms of Driven electric, the RMS difference between 20% and full velocity increased from 6.9 to 10.6 dB. This measures dynamic range for one gesture. It does not assess listening quality.

## Steel acoustic sustain

The goal of this revision was to retain more upper harmonics after the pick on a firm E3 (MIDI 52). A harder stroke now moves the virtual pick closer to the bridge. This shifts the first weak harmonic higher. The model also rolls off high frequencies more gradually, gives the mid partials longer to ring and puts more of the bridge response around 1.8 kHz.

Four of the original 33 oscillators now follow the fourth, fifth, seventh and tenth partials at slightly different rates. As each pair falls out of phase and back in, individual overtones rise and fall at different times. This extends the [coupled-string approach](https://www.dsprelated.com/freebooks/pasp/Coupled_Strings.html) above the first three partials. The fundamental frequency, initial tension curve and rates of the first three pairs are unchanged.

For comparison, play the same E3 at velocities 52 and 108. Listen past the first 300 ms and again near one second. Check whether the firm stroke keeps a distinct steel-string edge without a pulsing chord or a single overtone sticking out. Repeat on the two open E pitches (MIDI 40 and 64) and bend a sustained note through the fixed body resonances.

## Web and mobile fretboard

Open **Play instrument → Frets** on Steel acoustic, Clean electric, Driven electric, Palm-muted drive or Fingerstyle bass. Choose a technique before recording. A vertical movement changes pitch only in Bend. To use a keyboard, focus a fret, hold Space or Enter and press the left or right arrow. Lift to start a new pick.

| Technique | How to play | What the pattern keeps |
| --- | --- | --- |
| Bend | Hold a note on each string. Move sideways to change frets and vertically to bend up to two semitones. | Each string has its own MPE pitch curve. Use different pitches when recording simultaneous notes. |
| Hammer / pull | Hold one string. Move to a higher fret to hammer on or a lower fret to pull off. | Separate overlapping notes with Glide at 12 ms, or the current value if it falls within 1–25 ms. |
| Slide | Drag along one string. The string travels to each new fret. | Separate overlapping notes with Glide at 80 ms, or the current value when it exceeds 25 ms. Fingerstyle bass starts with 78 ms Glide. |

The Record button carries the current technique and velocity into the take. Switching playing surfaces or expression input before the first note clears the previous input's controllers. Hammer / pull and Slide use free timing. A one-tick overlap keeps the notes connected when the sequencer processes releases before attacks at the same instant.

If an earlier note still occupies that pitch in the same sixteenth, the recorder shows **Repeat on a new step** and keeps the previous fret ringing. Move to another free fret or lift and try again on the next step. The take review counts skipped repeats. Use Bend for very fast returns within a single step.

Glide is shared by the whole pattern. Overdub a connected phrase into a pattern using the same Glide without MPE, or record the phrase separately. **Replace with take** replaces the original notes and commits the selected Glide together. Undo restores both. On browsers with short previews only, use Loop after keeping the take to hear the articulation.

The [portable tests](../../frontend/web/instruments/fretTake.test.ts) compare played and recorded PCM for both connected techniques across the five voices. They also check timing at fractional tempos, fast repetitions and the note limit.

## Listening checks and limits

Compare softer and harder strikes of the same note at matched listening level. Hold a bend before adding vibrato, then release the bend without a fresh attack. Compare a low picked note on the two driven voices for root clarity and the point where the mute dies away. Check bass sustain on headphones and its upper harmonics on a small speaker. Try the same fifth with a gap, a short overlap at 78 ms Glide, and a slow slide at 300 ms. Listen for a single pick during overlap and a distinct second pick after a gap. Repeat after a long quiet hold.

The models approximate individual strings. Each driven voice has its own nonlinear stage, so a chord does not produce the same intermodulation as several strings feeding one physical amplifier. Exact fret positions, string selection, sympathetic vibration between separate notes and room microphones are outside this model. Signal measurements are diagnostic only. Naturalness and listening preference require audition.

### Comparing strike positions and chord direction

For all five fretted voices, Colour now sets contact position and width on the next attack. Low values move towards the neck and soften the attack. Higher values move towards the bridge. A later CC74 changes the continuing tone. An initial CC74 or per-note brightness at the same sample as key-down also affects the first pluck. Compare the near-neck and near-bridge examples with identical key and strike velocity in the listening room.

The contact shape takes inspiration from [Carral’s plucking experiments](https://acoustics.org/pressroom/httpdocs/160th/carral.html). The numerical response and ranges are OpenStudio design choices. A 3,150-strike sweep used seven keys, three velocities, six seeds, five positions and five models. With the continuous filter fixed, the RMS first difference relative to signal RMS increased as the pluck moved towards the bridge on each model. This is a diagnostic of the model's response, not a listener rating.

For chords, compare the same notes with down, up and alternating strokes. Borrowing the whole-stroke timing concept in the [Ample Sound strummer manual](https://www.amplesound.net/en/Guitar_Strummer.pdf#page=4), OpenStudio uses a single duration in milliseconds. Down plays low to high, up reverses the pitches and alternate starts down. The final note can be softer by up to 40 velocity units. Doubled pitches move together, single notes stay in place and each release stays put. This edits your notes and does not infer a physical string or fingering from them.
### String contact, pickup and cabinet

The guitar body has its own resonant modes. The steel voice now routes the pick attack into additional fixed plate bands. The Clean electric blends two pickup positions before rolloff. The bass pluck point depends on finger strength and its brief contact with the fretboard excites two damped filters. The pressure response remains independent of the initial strike. These are implementation choices informed by the [UNSW guitar experiments](https://www.phys.unsw.edu.au/music/guitaracoustics/modes.html), [electric guitar modelling](https://www.dsprelated.com/freebooks/pasp/Electric_Guitars.html) and [Issanchou et al. on bass fret contacts](https://www.sciencedirect.com/science/article/pii/S0003682X1730261X).

Driven electric and Palm-muted drive have a second gain stage following a high-frequency emphasis. The circuit averages the soft-clipping transfer across each input interval and smoothly backs off that stage at high pitch. Four cabinet bands followed by two low-pass filters shape the output. Bending the string moves its harmonics through the cabinet response. The resonances stay put. The [DAFx loudspeaker cabinet study](https://dafx.de/paper-archive/details/AG5zvKHmRq14rK8R4Uyvew) informed the separation of distortion and frequency shaping. The OpenStudio filters are original tunings.

**diagnostic_only** · In a velocity 109 sweep across seven pitches the median driven attack centroid during the first 40 ms moved from 518 to 1,001 Hz. Median attack RMS changed from −22.0 to −22.7 dBFS. An earlier revision reached 1,187 Hz and was rejected after auditioning the upper notes. The bass test across six pitches showed more relative energy from 700–2,000 Hz on the attack. These values describe differences. They do not measure realism.

**pass** · Checked contact continuity over six rates from 8 to 192 kHz and retained the existing extreme-bend, hammer-on, pull-off and noise checks. The first revision failed the first-frame check at the brightest setting. On every note, the plate, fret and pick now start at zero before the envelope advances. Optimized and sanitizer builds passed. Separate sweeps of 31.6 million samples per instrument probed register, velocity and controller extremes.
