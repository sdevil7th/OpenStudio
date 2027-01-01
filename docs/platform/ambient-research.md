# Evolving pads for film scoring

The design goal is to let a held note develop beneath dialogue, sustain a
recognisable pitch through a swell and leave the choice of room to the mixer.
These three original instruments generate their own sound. They need no samples,
downloads, network connection or impulse responses.

## Sound design evidence

- Richard Veenstra describes keeping one oscillator in tune, blending subtly
  detuned oscillators, modulating one LFO with another and using slow envelopes.
  Velvet horizon uses a stable centre and four individually moving sawtooth
  voices. Each strike has its own rates and phase offsets so the whole chord
  need not swell at once. [Ableton, Pad It Out](https://www.ableton.com/en/blog/pad-it-out-10-ways-make-distinctive-pad-sounds/)
- In an Elektronauts discussion, Sternenlicht suggests separate modulation
  rates for depth and speed. Alfred describes how different cycle lengths
  extend variation, and how changing sections can cut off reverb tails. We
  use four interacting clocks inside each note and leave reverb to the
  session. [Elektronauts, Tips and Tricks for ambient/pads on OT?](https://www.elektronauts.com/t/tips-and-tricks-for-ambient-pads-on-ot/17513)
- Sound On Sound explains how bell modes can sit near a harmonic series while
  retaining a distinct metallic character. Glass aurora uses a steady pitched
  foundation, a drifting octave pair and deliberately displaced upper partials.
  The strongest glints swell at different times. The upper modes taper at high
  pitches. We used bells as a design analogy for glass.
  [Sound On Sound, Synthesizing Bells](https://www.soundonsound.com/techniques/synthesizing-bells)
- Ableton and Applied Acoustics Systems describe varying the noise excitation
  independently of an instrument's resonant body. Distant tide layers a
  bandwidth-limited friction texture over bowed harmonics. Its lower octave
  fades out as the played fundamental moves from 98 Hz down to 53 Hz, limiting
  sub-bass buildup. [Ableton, Collision](https://www.ableton.com/en/live-manual/11/live-instrument-reference/#collision)
- Musicians describe moving oscillator level and
  envelope intensity in real time. We map pressure to brightness and level.
  Motion changes both modulation depth and rate. We treated these forum
  posts as practitioner suggestions.
  [Gearspace, Post Your Pads](https://gearspace.com/threads/post-your-pads-synth-challenge.1151242/page-2)

## Playing and arranging

| Voice | Default attack | Try this |
| --- | ---: | --- |
| Velvet horizon | 900 ms | Hold a low note and move Colour slowly to reveal the upper strings. Raise pressure to bring the note forward. |
| Glass aurora | 550 ms | Sustain a middle-register note for several seconds. Increase Motion for more frequent glints or lower Colour beneath a voice. |
| Distant tide | 1,450 ms | Leave space in the low register for the octave beneath the played pitch. Increase pressure to bring out the friction texture. |

These are kernel defaults when the caller omits the attack time or supplies
zero. The kernel accepts explicit attack times from 10 to 8,000 ms. It starts
the fade immediately. Release, legato and polyphony are handled by
`StudioPerformance`. Allow enough time at the end of a fixed-length pattern
for the sound to fade. A long attack on a very short note will stay quiet.
The shared voice outputs mono. Stereo placement and ambience remain mix choices.

## Isolated verification

### Original voicing

`pass` for the standalone C++17 voice in an optimised build and one using
AddressSanitizer and UndefinedBehaviorSanitizer. The probe exercised six
sample rates from 8 to 768 kHz, four starting frequencies from 32.703 to
12,543.856 Hz, moving pitch and controls, repeated seeds, different seeds
and short, default and eight-second attacks. At 261.626 Hz, the smallest
first-four-millisecond energy among the 44.1, 48, 96 and 384 kHz checks
was 5.85 × 10⁻⁹. The voice occupies 128 bytes against a 160-byte budget.

`diagnostic_only` for the measurements below. Peak and RMS use a held
261.626 Hz note for 16 seconds at 48 kHz with full velocity, no pressure,
Colour 0.5 and Motion 0.45, before mix gain. The centroid column uses a
separate sustained-note analysis with velocity 0.89, pressure 0.12 and the
same Colour and Motion. The analysis uses power-weighted 8,192-sample
Hann windows after the first two seconds.

| Voice | Peak | RMS | Centroid relative to fundamental |
| --- | ---: | ---: | ---: |
| Velvet horizon | 0.430 | 0.134 | 1.25 × |
| Glass aurora | 0.357 | 0.125 | 1.49 × |
| Distant tide | 0.429 | 0.129 | 0.93 × |

The first Velvet pass spanned 11.78 dB between quiet and loud windows at
this pitch. Reducing the detuned layers and raising the centre reduced this
to 9.52 dB. Increasing Glass's upper modes moved its centroid from 1.32 to
1.49 times the played frequency. The isolated probes and reports live in
the local QA folder `instruments-3bdc3602/atmosphere`.

`not_asserted` for subjective quality, physical-device performance and
audio quality under dialogue. Listen to the same performance dry and in
the intended mix at matched levels before drawing those conclusions.

### Key lift and moving layers

An early key lift used to leave Rise running under the volume fade. A tap on
Distant tide could grow into a full swell more than a second later. Release
now holds the current Rise position while the bank fades the note. Hold the
sustain pedal to let the swell finish. The brighter layers recede on their
own clocks after release. They leave a quieter pitched tail. This follows the
approach of keeping separate filter and level envelopes in
[Omnisphere](https://support.spectrasonics.net/manual/Omnisphere2/25/en/topic/layer-page-envelopes-page05).
A [Sequential player’s example](https://forum.sequential.com/index.php?topic=5966.0)
suggested checking what happens when short notes interrupt a long attack.

Velvet horizon moves the upper bow and detuned saws in opposite directions.
The filter follows part of the played pitch so the upper register retains some
bow texture. A stronger strike on Glass aurora brings out briefer highlights on
the fifth and sixth modes. On Distant tide the wash opens as friction rises.
Its lower octave recedes above 130 Hz and after key lift to leave room for the
next chord.

`pass` for [the release and control checks](../../tools/tests/studio_atmosphere.cpp)
in optimized C++17 and AddressSanitizer/UndefinedBehaviorSanitizer builds.
They check the response to an 80 ms tap, pedal holds, complete tails and
render-block splits at 8, 44.1, 48 and 96 kHz. A separate case exercises
an eight-second Rise and ten-second Release at 8 kHz. Moving controls and
release boundaries were checked at nine rates up to 768 kHz. The early-release
case failed against the prior bank. The revised voice occupies 136 of 160 bytes
on the test Mac.

`diagnostic_only` for these comparisons with the initial voicing. The first
two columns give RMS relative to a continuously held note, measured from one
to two seconds after key lift. Each comparison uses MIDI 60 at velocity 112
and 48 kHz, an 80 ms tap and the factory settings. The last two columns use
the original sustained-note analysis above, independent of that tap.

| Voice | Previous tap | Revised tap | Previous centroid | Revised centroid |
| --- | ---: | ---: | ---: | ---: |
| Velvet horizon | −7.2 dB | −35.7 dB | 1.25 × | 1.26 × |
| Glass aurora | −5.8 dB | −28.5 dB | 1.49 × | 1.59 × |
| Distant tide | −4.9 dB | −38.1 dB | 0.93 × | 0.97 × |

Local reports live under `instruments-219c4894/atmosphere`. Musical preference,
speech intelligibility in a mix and hardware playback remain `not_asserted`.
### Continuous pad control

[GarageBand's iPad keyboard guide](https://support.apple.com/en-az/guide/garageband-ipad/chs39282dbe/ipados) illustrates the benefit of moving two dimensions together while playing. On Velvet horizon, Glass aurora and Distant tide, right increases Colour and up increases Motion. CC74 at 64 and CC1 at zero recall the patch's starting values. The same surface offers focused range controls. Desktop Hold keys sustains an audition while the pointer moves to the pad. Web and mobile keep the most recent value of each controller per sixteenth. Use the MPE manager to record CC1.

Qualification includes the four corners, reset during a held sound, starting a take away from centre, switching away from Bend before release, gesture limits and reopening the project's timbre and modulation lanes. The listening room's single held note sweeps both axes and can be compared with an unmodulated print.
