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
