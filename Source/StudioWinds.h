#pragma once

#include "StudioControlSmoothing.h"
#include "StudioSaw.h"
#include <algorithm>
#include <cmath>

// Shared by the native processor and the freestanding portable renderer.
// One instance per note. Pitch is instantaneous Hz, including bends/glides.
// The host applies the key-up envelope. Short gestures also decay while held.
namespace StudioWinds
{
struct Voice
{
    enum Model { violin, section, pizzicato, flute, tenor, spiccato };

    void start(int model, float rate, float hz, float velocity, unsigned seed) noexcept
    {
        *this = Voice{};
        kind = model >= violin && model <= spiccato ? Model(model) : violin;
        inverseRate = 1.0f / (rate >= 8000.0f && rate <= 768000.0f ? rate : 48000.0f);
        level = targetLevel = unit(velocity);
        slurRate = pole(kind==section ? 4.5f : kind==violin ? 8.f : 13.f);
        gain = level * (.58f + .42f * level);
        randomState = seed * 2654435761u + 1013904223u;
        if (!randomState) randomState = 1;
        const float variation = noise();
        speed = (kind == tenor ? 4.65f : kind == flute ? 5.0f : 5.65f) + .31f * variation;
        lfo = .5f + .42f * noise();
        drift = .5f + .48f * noise();
        for (unsigned i = 1; i < 5; ++i) players[i] = .5f + .49f * noise();
        const float softness = 1.0f - level;
        const float onset = kind == pizzicato ? .0014f : kind == spiccato ? .009f + .006f * softness
            : kind == section ? .08f + .07f * softness : kind == tenor ? .023f + .037f * softness
            : kind == flute ? .030f + .038f * softness : .036f + .048f * softness;
        const float response = kind == flute ? 1.12f - .32f * unit((hz - 260.f) / 700.f)
                             : kind == tenor ? 1.23f - .42f * unit((hz - 110.f) / 220.f)
                             : kind == violin ? 1.09f - .23f * unit((hz - 200.f) / 520.f) : 1.f;
        attackSpeed = inverseRate / (response * onset * (1.0f + .08f * variation));
        breathPole = pole(kind == flute ? 5900.0f : 4200.0f);
        breathBase = pole(kind == flute ? 1450.0f : 970.0f);
        // Keep the noise bed consistent when the device clock changes.
        // This is the white-noise power gain of the two one-pole stages
        // used to produce hiss - low. Preserve the 48 kHz reference level.
        const float a = breathPole, b = breathBase;
        const float power = 2.f * a * a * (1.f-b) * (1.f-b)
                          / ((2.f-a)*(2.f-b)*(a+b-a*b));
        noiseScale = (kind == flute ? .51f : .44f) / std::sqrt(power);
        driftScale = 1.f / std::sqrt(48000.f * inverseRate);
        pitchDrift = pole(13.0f);
        smoothing = pole(42.0f);
        transitionPole = pole(220.f);
        dark = pole(kind == tenor ? 1050.0f : 1570.0f);
        bright = pole(kind == tenor ? 5600.0f : 7600.0f);
        transientLoss = loss(kind == pizzicato ? .006f : kind == spiccato ? .015f : .024f);
        if (kind == violin || kind == section || kind == tenor)
        {
            // Changing pressure and contact position take independent
            // paths through a stroke. Do not advance the air-noise stream.
            weight.start(randomState, -.18f);
            contactShape.start(randomState * 2246822519u, .22f + .64f * variation);
        }
        if (kind == tenor)
        {
            // Broad lower bore response and two alternative upper voicings.
            formant[0].tune(440, 1.3f, inverseRate);
            formant[1].tune(870, 1.7f, inverseRate);
            formant[2].tune(1520, 2.2f, inverseRate);
            formant[3].tune(2710, 1.9f, inverseRate);
            // Reuse the violin plate filters for the player's vocal tract.
            // The peaks colour the reed and air at the lips differently.
            plate[0].tune(824, 5.8f, inverseRate);
            plate[1].tune(1380, 6.4f, inverseRate);
            plate[2].tune(2010, 6.2f, inverseRate);
        }
        else if (kind == flute)
        {
            // The air column colours the noise of the jet at the embouchure.
            // Half-widths are in Hz. Reuse the otherwise idle body-filter state.
            formant[0].tuneNoise(pole(35.f));
            formant[1].tuneNoise(pole(79.f));
            formant[2].tuneNoise(pole(64.f));
        }
        else
        {
            // Give low section and pizzicato notes a larger resonating body.
            // Once chosen, its modes stay fixed through a bend or slur.
            const float size = kind == section || kind == pizzicato
                ? .55f + .45f*smooth(unit((hz - 80.f) / 150.f)) : 1.f;
            const float width = kind == section ? .58f : 1.0f;
            const float focus = kind == violin ? .94f : 1.f;
            formant[0].tune(277*size, 4.8f * width, inverseRate);
            formant[1].tune(466*size, 6.4f * width * focus, inverseRate);
            formant[2].tune(552*size, 5.7f * width * focus, inverseRate);
            formant[3].tune(2550*(.52f + .48f*size), 1.95f * width, inverseRate);
            if (kind == section)
            {
                for (unsigned i = 0; i < 4; ++i)
                {
                    vibratos[i] = .5f + .5f*noise();
                    const float initial = .67f*noise();
                    // Hash a distinct stream per player. Advancing xorshift
                    // a few draws would just offset the same pressure curve.
                    const unsigned stream = randomState ^ (0x9e3779b9u*(i+1));
                    deskPressure[i].start(stream ? stream : i+1, initial);
                    // The front pair enter within one bow attack. Keep
                    // the first 2 ms centred, then open out to the left
                    // before the back desks join in their own time.
                    const float jitter = noise();
                    entry[i] = i == 0 ? .0028f + .00045f*jitter
                                      : (.011f + .009f*i + .007f*jitter)*(1.18f-.44f*level);
                }
            }
            if (kind == violin || kind == spiccato)
            {
                // Irregular resonances between the signature body modes
                // and the bridge hill. Tune once, never follow the pitch.
                const float peak = kind == violin ? 2.26f : 1.f;
                plate[0].tune(736, 11*peak, inverseRate);
                plate[1].tune(1018, 14*peak, inverseRate);
                plate[2].tune(1310, 13*peak, inverseRate);
                plate[3].tune(1738, 10*peak, inverseRate);
                plate[4].tune(2220, 12*peak, inverseRate);
                plate[5].tune(3020, 8*peak, inverseRate);
                contactPoint = .107f + .015f*variation;
                if (kind == violin)
                {
                    // Unevenly spaced, lightly damped modes between the
                    // signature resonances. As pitch wanders a partial can
                    // pass through a peak and out of it inside one stroke.
                    ribs[0].tune(598, 22.f, inverseRate);
                    ribs[1].tune(864, 27.f, inverseRate);
                    ribs[2].tune(1220, 33.f, inverseRate);
                    ribs[3].tune(1570, 30.f, inverseRate);
                    ribs[4].tune(2380, 24.f, inverseRate);
                    ribs[5].tune(2790, 21.f, inverseRate);
                }
            }
        }
        if (kind == pizzicato || kind == spiccato)
        {
            // Stopped high notes ring for less time. The upper partials die first.
            const float registerWeight = unit(hz / 1300.0f);
            stringLoss = loss(kind == spiccato ? .041f : .32f - .17f * registerWeight);
            edgeLoss = loss(kind == spiccato ? .025f : .174f);
            contact = kind == spiccato ? .051f + .043f * level + .009f * variation : 0.0f;
            if (kind == pizzicato)
            {
                const float position = .220f - .067f*level + .035f * variation;
                for (int i = 1; i <= 9; ++i)
                    pluck[i - 1] = std::sin(pi * position * i) / (i * std::sin(pi * position));
            }
        }
    }

    // A slur keeps the bow or air column moving. Gradually move toward the
    // new dynamic without restarting attack, phase, bore, body or vibrato.
    // A strong bow change gets more edge than a gentle change of finger.
    void connect(float velocity, int interval, int frames) noexcept
    {
        if (kind == pizzicato || kind == spiccato) return;
        targetLevel = unit(velocity);
        const float distance = unit(std::abs(float(interval))/12.f);
        const float accent = unit((targetLevel-.68f)*3.125f);
        const bool wind = kind == flute || kind == tenor;
        changeDepth = wind ? .05f+.07f*distance : .07f+.11f*distance+.18f*accent;
        friction = wind ? .015f+.025f*distance : .045f+.10f*accent;
        // Bound the transition noise independently of a very slow portamento.
        changeStep = 1.f/std::fmax(1.f,std::fmin(float(frames), (wind?.026f:.051f)/inverseRate));
        changePhase = 0;
        // The finger stops rocking as it travels, even if the bow keeps
        // going. Use the actual glide length, independent of the short
        // noise at the change. Preserve the current lift during a trill.
        if (kind == violin && interval != 0)
        {
            travelLeft = std::max(1,frames);
            liftTarget = .57f + .28f*distance;
            returnRate = inverseRate / (.066f + .074f*distance);
        }
    }

    float next(float hz, float pressure, float colour, float vibrato) noexcept
    {
        if (level == 0.0f || amplitude < .000001f) return 0.0f;
        if (level != targetLevel)
        {
            StudioControl::slew(level,targetLevel,slurRate);
            gain = level * (.58f + .42f * level);
        }
        StudioControl::slew(force,unit(pressure),smoothing);
        StudioControl::slew(tone,unit(colour),smoothing);
        StudioControl::slew(depth,unit(vibrato),smoothing);
        const float air = noise();
        wander += pitchDrift * (air * driftScale - wander);
        hiss += breathPole * (air - hiss);
        low += breathBase * (hiss - low);
        float texture = noiseScale * (hiss - low);
        const float seconds = float(age) * inverseRate;
        if (seconds < 2.0f) ++age;
        onsetPhase = unit(onsetPhase + attackSpeed);
        const float attack = smooth(onsetPhase);
        const float delay = kind == tenor ? .32f : kind == violin ? .074f+.046f*(1.f-level) : .115f;
        const float gesture = unit((seconds-delay)*3.5f);
        const float swell = smooth(gesture);
        const float motion = sine(advance(drift, .79f * inverseRate));
        const bool sustainedBow = kind == violin || kind == section;
        const float support = sustainedBow ? weight.next(inverseRate*3.6f) : 0.f;
        const float point = sustainedBow ? contactShape.next(inverseRate*5.3f) : 0.f;
        const float rubato = sustainedBow ? .55f*support + .22f*motion : 0.f;
        const float cycle = sine(advance(lfo, (speed + .14f * motion + .83f * wander + rubato) * inverseRate));
        const float wave = cycle * (swell * (1.0f + .09f * motion) + 1.65f * depth);
        const float energy = unit(.18f + .49f * level + .33f * force + .44f * (tone - .5f));
        const float pitch = unit(hz * inverseRate * 2.5f) * .4f;
        if (pitch <= 0.0f) return 0.0f;
        float sample;
        if (kind == flute)
        {
            // The low octave can overblow into strong second and third
            // harmonics. The upper register concentrates on the fundamental.
            const float bottom = 1.f - smooth(unit((hz - 285.f) / 265.f));
            const float top = smooth(unit((hz - 540.f) / 465.f));
            const float step = pitch * (1 + (.0018f - .0006f*top) * wave
                                      + .009f * wander - (.002f + .003f*bottom) * transient);
            const float phase = advance(players[0], step);
            const float jet = unit(energy + .070f*wave + .018f*motion + .14f*wander);
            const float s = sine(phase), c = sine(wrap(phase + .25f));
            const float x = airJet(s, 2.f*c, step, jet * (.42f + .58f*attack), bottom, top);
            // Mix direct lip noise with broad air-column bands. The upper
            // register can use an overblown fingering: the first moments
            // of its attack also carry air between the first two partials.
            const float fundamental = formant[0].noiseBand(air, s, c);
            const float octave = formant[1].noiseBand(air, 2.f*s*c, c*c-s*s);
            float wind = .58f*texture + .43f*fundamental
                + .40f*unit((.48f - 2.f*step)*12.5f)*octave;
            if (seconds < .1f)
            {
                const float p = advance(players[1], 1.5f*step);
                const float between = formant[2].noiseBand(air, sine(p), sine(wrap(p+.25f)));
                const float registerWeight = smooth(unit((hz - 465.f)/145.f));
                wind += .64f*transient*(1.f - 10.f*seconds)*registerWeight*unit((.48f - 1.5f*step)*12.5f)*between;
            }
            texture = wind;
            const float breath = .064f + (.072f + .038f*bottom) * (1.f-jet);
            const float chiff = (breath + .30f * transient) * texture * (.87f + .13f * x);
            sample = .220f * (attack * x * (1 + .050f * wave) + chiff * unit(seconds * 330));
        }
        else if (kind == tenor)
        {
            // The tongue releases the reed before the bore settles. Pressure
            // drives the waveform from nearly round to asymmetric and buzzy.
            const float bottom = 1.f - smooth(unit((hz - 110.f) / 125.f));
            const float vent = smooth(unit((hz - 225.f) / 90.f));
            const float step = pitch * (1 + .0072f * wave + .022f * wander
                                       - (.013f + .008f*bottom) * transient);
            const float phase = advance(players[0], step);
            // The tongue moves first. Air pressure briefly builds beyond
            // its held value while the embouchure opens at a different rate.
            const float rise = unit((seconds-.009f)*8.f);
            const float tongueRelease = smooth(rise) - smooth(unit((seconds-.14f)*4.8f));
            const float support = weight.next(inverseRate*3.4f);
            const float mouth = contactShape.next(inverseRate*5.4f);
            const float breath = unit(energy + .032f * wave + .025f * motion + .42f * wander
                + (.16f - .08f * force) * support + .092f*tongueRelease);
            const float bite = breath * (.34f + .66f * attack);
            // Reed closure occupies a larger part of a loud cycle. Shift
            // the edge continuously and taper harmonics near Nyquist.
            const float aperture = std::clamp(.28f + .14f*bite + .007f*cycle
                + .032f*vent + .051f*mouth + .12f*wander, .15f, .58f);
            const float reed = -(StudioSaw::saw(phase, step)
                + (.35f+.28f*mouth)*StudioSaw::saw(wrap(phase + aperture), step));
            // A closing reed adds an edge above the lower harmonics as
            // pressure rises. Vary the balance with the mouth, even at a
            // fixed level. Share the existing phase and upper-band taper.
            const float root = sine(phase), twiceCos = 2.f*sine(wrap(phase+.25f));
            const float h2 = twiceCos*root, h3 = twiceCos*h2-root, h4 = twiceCos*h3-h2;
            const float core = (.89f - .64f*bite) * root + bite*(
                (.25f-.16f*mouth)*h2*unit((.48f-step*2)*12.5f)
                + bite*((.48f+.34f*mouth)*h3*unit((.48f-step*3)*12.5f)
                       + (.29f-.19f*mouth)*h4*unit((.48f-step*4)*12.5f)));
            // A soft bottom note has more turbulent air relative to reed
            // vibration. Venting the upper register changes the balance.
            const float airSound = .138f + (.11f + .16f*bottom) * (1.f - bite);
            const float source = core + (.53f + .96f*bite)*bite*reed;
            const float turbulent = (airSound + .18f*transient) * texture * (1.f + .60f*core);
            const float x = source + turbulent;
            // A tract resonance can favour a partial and attenuate some
            // of the broad turbulence in its neighbourhood.
            const float voiced = source - .7f*turbulent;
            const float tract = (.44f-.41f*mouth)*plate[0].process(voiced)
                + (.39f+.61f*mouth)*plate[1].process(voiced)
                + (.52f+.54f*support)*plate[2].process(voiced);
            const float pipe = .46f*x + .63f*formant[0].process(x) + .41f*formant[1].process(x)
                + (.07f + .42f*tone)*formant[2].process(x) + (.07f + .80f*bite)*formant[3].process(x)
                + tract;
            const float tongue = .19f*transient*texture*unit(seconds*430);
            const float balance = (.24f + .037f*bottom - .034f*vent) * (1.04f - .24f*bite*bite);
            sample = balance * (attack * shade(pipe, breath) * (1 + .046f * wave) + tongue);
        }
        else
        {
            const bool shortNote = kind == pizzicato || kind == spiccato;
            if (shortNote && seconds >= contact)
            {
                amplitude *= stringLoss;
                edge *= edgeLoss;
            }
            // A short gesture has no automatic vibrato. The player's wheel
            // can still shade it while the string rings.
            // A finger rolls into the centre of the pitch. Width changes
            // during the stroke, independently of the pressure controller.
            const float bowWidth = .012f + .0045f*support + .0045f*level;
            // Give the two halves of the finger roll different curvature.
            // The second term averages to zero over a complete cycle.
            const float roll = cycle + .19f*(.5f-cycle*cycle);
            const float violinPitch = roll*(bowWidth*swell*(1.f+.09f*motion)
                * (1.f-fingerLift) + .013f*depth);
            const float inflection = shortNote
                ? (kind == pizzicato ? .004f : .002f) * transient + .009f * depth * cycle
                : kind == violin ? violinPitch*(1.f-1.55f*contactDip)
                    - .029f*transient + .0036f*point - .002f*contactDip
                : .0076f * wave - .004f * transient;
            const float step = pitch * (1 + .009f * wander + inflection);
            const float phase = advance(players[0], step);
            float string;
            // Bow force drives the upper partials. Keep pressure from the
            // player in command as it rises, even on an emphatic stroke.
            const float frictionEnergy = kind == violin
                ? unit(energy + support*(.305f-.16f*force) + 1.42f*wander) : energy;
            if (kind == pizzicato)
            {
                // The slower second polarization emerges after the hard
                // fingertip contact. Both bend with the speaking string.
                const float second = sine(advance(players[1], step * 1.0027f));
                string = plucked(phase, step, energy) + .18f*(1.f-edge)*second
                    + (.31f + .19f*level) * transient * texture;
            }
            else if (kind == section)
                string = ensemble(phase, step, pitch, hz, seconds, swell, energy, support, point)
                    + (.034f + .032f*force + .11f*transient)*texture;
            else if (kind == violin)
            {
                // The bow starts on the string before the Helmholtz motion
                // settles. A quiet attack takes longer to reach full weight.
                const float seat = smooth(unit(seconds*(4.2f+4.8f*level)));
                const float bow = (.25f+.75f*seat) * (1.f + .066f*motion + .095f*support + .115f*wave);
                const float rub = (.082f + .049f*force + .046f*support + .49f*transient)*texture;
                string = bow*bowed(phase,step,BowRegister(hz),frictionEnergy,point,transient) + rub;
                // Move after the sample so interrupted gestures stay continuous.
                if (travelLeft > 0)
                {
                    fingerLift += smoothing*(liftTarget-fingerLift);
                    --travelLeft;
                }
                else
                    fingerLift = std::max(0.f,fingerLift-returnRate);
            }
            else
            {
                // The short bow can slip twice before leaving the string.
                const float bottom = 1.f - smooth(unit((hz-220.f) / 190.f));
                const float unsettled = transient*(.58f + .3f*(1-level));
                const float position = contactPoint - .046f*tone - .009f*force + .009f*bottom
                    + .012f*motion + .027f*wander + .008f*cycle;
                const float slip = StudioSaw::saw(wrap(phase + std::fmax(.025f, position)), step);
                const float scrape = (.029f + .071f*force + (.27f+.23f*level)*transient)
                                   * (1.f+.33f*slip) * texture;
                string = StudioSaw::saw(phase, step) - (.26f + .25f*frictionEnergy + .025f*motion) * slip
                    + unsettled * StudioSaw::saw(wrap(phase+.48f + .047f*point),step) + scrape;
                // As the bow lifts, the driven saw gives way to a brief
                // freely ringing string. The detached attack stays sharp.
                const float lift = smooth(unit((seconds-contact+.012f) * 38.f));
                const float ring = -.64f*sine(phase) - .24f*harmonic(phase, step, 2);
                string += .85f * lift * (ring - string);
            }
            const float box = .48f * formant[0].process(string)
                + .61f * formant[1].process(string) + .49f * formant[2].process(string);
            float body = (kind == section ? .61f * string + .68f * box : .53f * string + box)
                       + ((kind==violin ? .46f : .32f) + .90f * frictionEnergy * edge) * formant[3].process(string);
            if (kind == violin || kind == spiccato)
            {
                // The moving harmonics pass through different peaks and
                // cancellations. Preserve the low body in softer strokes.
                const float wood = .74f*plate[0].process(string) - .55f*plate[1].process(string)
                    + .73f*plate[2].process(string) + .49f*plate[3].process(string);
                const float bridge = .71f*plate[4].process(string) + .59f*plate[5].process(string);
                const float plateScale = kind == violin ? 1.45f : 1.f;
                body = .89f*body + plateScale*(.47f + .51f*frictionEnergy)*wood + plateScale*frictionEnergy*edge*bridge;
            }
            if (kind == violin)
            {
                const float frame = .47f*ribs[0].process(string) + .96f*ribs[1].process(string)
                                  - 1.13f*ribs[2].process(string) + 1.03f*ribs[3].process(string)
                                  - .89f*ribs[4].process(string) + .95f*ribs[5].process(string);
                // Keep a broad path around the narrow modes. Otherwise a
                // semitone can move the fundamental from a notch to a peak.
                body = .75f*body + .29f*string + (.66f+.28f*support)*frame;
            }
            const float volume = kind == pizzicato ? .28f : kind == section ? .31f : .374f;
            const float initial = kind == violin ? .25f * transient * texture * unit(seconds*240) : 0.f;
            sample = volume * attack * amplitude * shade(body, frictionEnergy * edge) + volume * initial;
            if (kind == section)
            {
                const float toneRate = std::min(.85f, inverseRate*(7600.f + 19000.f*energy*edge));
                wide += toneRate*(spread-wide);
                spread = wide * volume * attack * amplitude * gain * (1+.19f*force) * (1-contactDip);
            }
        }
        if (transient > .000001f) transient *= transientLoss;
        const float value = gain * (1 + .19f * force) *
            (sample*(1-contactDip) + contactNoise*texture*.21f*attack);
        // A trill may interrupt a slur at the deepest part of the change.
        // Ramp from the current dip and key noise, even on the first sample.
        if (changePhase < 1.f || contactDip > 0.f)
        {
            const float pulse = 4.f*changePhase*(1.f-changePhase);
            contactDip += transitionPole * (pulse*changeDepth - contactDip);
            contactNoise += transitionPole * (pulse*friction - contactNoise);
            changePhase = unit(changePhase + changeStep);
            if (changePhase == 1.f && contactDip < 1.e-7f) contactDip = contactNoise = 0.f;
        }
        // Linear below the knee. Round occasional aligned section peaks.
        const float excess = std::abs(value) - .41f;
        return excess <= 0 ? value : std::copysign(.41f + excess / (1 + 6.25f * excess), value);
    }

    float side() const noexcept { return spread; }

private:
    float spread = 0, wide = 0;
    static constexpr float pi = 3.14159265359f;
    struct Resonance
    {
        float g = 0, a = 0, b = 0, z1 = 0, z2 = 0;
        void tune(float frequency, float q, float inverse) noexcept
        {
            const float angle = 2 * pi * frequency * inverse;
            const float alpha = std::sin(angle) / (2 * q);
            g = alpha / (1 + alpha);
            a = 2 * std::cos(angle) / (1 + alpha);
            b = (alpha - 1) / (1 + alpha);
        }
        // Demodulate into two quadrature components, low-pass them and
        // return to the original pitch. The pole stays stable on any bend.
        void tuneNoise(float coefficient) noexcept
        {
            g = coefficient;
            // Match the direct breath noise across sample rates.
            a = .51f*std::sqrt(2.f*(2.f-g)/g);
        }
        float noiseBand(float noise, float s, float c) noexcept
        {
            z1 += g*(s*noise-z1);
            z2 += g*(c*noise-z2);
            return a*(s*z1+c*z2);
        }
        float process(float x) noexcept
        {
            const float y = g * x + z1;
            z1 = a * y + z2;
            z2 = b * y - g * x;
            return y;
        }
    };
    static float unit(float x) noexcept { return x > 0 ? (x < 1 ? x : 1) : 0; }
    static float smooth(float x) noexcept { return x * x * (3 - 2 * x); }
    float loss(float seconds) const noexcept { return std::exp(-inverseRate / seconds); }
    float pole(float hz) const noexcept { return 1.0f - std::exp(-2 * pi * hz * inverseRate); }
    static unsigned draw(unsigned& state) noexcept
    {
        state ^= state << 13;
        state ^= state >> 17;
        state ^= state << 5;
        return state;
    }
    float noise() noexcept
    {
        return float(draw(randomState) >> 8) * (1.0f / 8388608.0f) - 1.0f;
    }
    float shade(float x, float amount) noexcept
    {
        const float coefficient = dark + (bright - dark) * amount;
        filtered += coefficient * (x - filtered);
        return filtered;
    }
    static float wrap(float phase) noexcept { return phase >= 1 ? phase - 1 : phase; }
    static float advance(float& phase, float increment) noexcept
    {
        phase = wrap(phase + increment);
        return phase;
    }
    static float sine(float phase) noexcept
    {
        // Fold into a half wave to keep this bounded polynomial accurate.
        const float x = (.25f - std::abs(phase - .25f - (phase >= .75f ? 1.0f : 0.0f))) * (2 * pi);
        const float u = x * x;
        return x * (1 + u * (-.16666667f + u * (.008333333f + u * (-.0001984127f + u * .000002755732f))));
    }
    static float harmonic(float phase, float step, int n) noexcept
    {
        const float gain = unit((.48f - step * n) * 12.5f);
        return gain * sine(wrap(phase * n - std::floor(phase * n)));
    }
    // All six components share the same phase clock. Use a recurrence and
    // roll each out at the Nyquist boundary, including during pitch bends.
    static float airJet(float s, float c, float step, float jet, float bottom, float top) noexcept
    {
        const float h2 = c * s, h3 = c * h2 - s, h4 = c * h3 - h2;
        const float h5 = c * h4 - h3, h6 = c * h5 - h4;
        const float power = jet * (.54f + .46f * jet);
        const float focus = power * (1.f - .66f*top);
        const float edge = focus * jet * (.54f + .46f * bottom);
        const auto weight = [step](int n) { return unit((.48f - step * n) * 12.5f); };
        return (1.f - (.16f + .14f * jet) * bottom) * s
            + (.04f + (.56f + .32f*bottom) * focus) * weight(2) * h2
            - (.02f + (.41f + .32f*bottom) * focus) * weight(3) * h3
            + edge * (.31f * weight(4) * h4 - .18f * weight(5) * h5 - .08f * weight(6) * h6);
    }
    float plucked(float phase, float step, float energy) const noexcept
    {
        const float fundamental = sine(phase);
        const float twiceCos = 2 * sine(wrap(phase + .25f));
        const float decay = (.57f + .41f * energy) * (.20f + .80f*edge);
        float strength = 1, previous = 0, partial = fundamental, sum = fundamental;
        for (int i = 1; i < 9; ++i)
        {
            const float nextPartial = twiceCos * partial - previous;
            previous = partial;
            partial = nextPartial;
            strength *= decay;
            sum += strength * pluck[i] * partial * unit((.48f - step * (i + 1)) * 12.5f);
        }
        return sum;
    }
    // The body radiates little of the fundamental below its air mode.
    // Let the next two harmonics carry the low string, then gradually
    // favour the fundamental as the stopped length shortens. The higher
    // modes are driven by a moving contact point and the initial slip.
    struct BowRegister
    {
        explicit BowRegister(float hz) noexcept
            : low(1.f-smooth(unit((hz-195.f)/100.f))), high(smooth(unit((hz-290.f)/245.f))) {}
        float low, high;
    };
    static float bowed(float phase, float step, BowRegister range, float pressure,
                       float point, float catchNoise) noexcept
    {
        const auto [low,high] = range;
        const float drive = .27f + .78f*pressure + .30f*catchNoise;
        const float h1 = sine(phase), twiceCos = 2.f*sine(wrap(phase+.25f));
        const float h2 = twiceCos*h1, h3 = twiceCos*h2-h1;
        const float second = (.17f+.43f*low-.136f*high)*(.87f+.43f*pressure+.61f*point);
        const float third = (.147f+.021f*low-.128f*high)*drive;
        const float core = (.64f-.54f*low+.24f*high)*h1
            + second*h2*unit((.48f-2.f*step)*12.5f)
            + third*h3*unit((.48f-3.f*step)*12.5f);
        const float shift = .06f+.06f*point+.045f*(1.f-pressure);
        const float edge = StudioSaw::saw(phase,step)-StudioSaw::saw(wrap(phase+shift),step);
        const float h4 = twiceCos*h3-h2;
        const float scratch = (.117f+.041f*low-.104f*high)*drive*h4*unit((.48f-4.f*step)*12.5f);
        return -core - scratch + (.52f+.19f*low+.16f*point)*drive*edge;
    }

    float ensemble(float phase, float step, float pitch, float hz, float seconds, float swell,
                   float energy, float support, float point) noexcept
    {
        // Larger instruments carry the lower registers. Keep the first
        // partial present below the violin's range, including on a slur.
        const BowRegister range(std::max(hz,246.f));
        float sum = (.56f+.05f*support)*bowed(phase,step,range,energy,point,transient);
        spread = 0;
        constexpr float detune[] = { -.0054f, .0043f, -.0025f, .0029f };
        constexpr float seat[] = { -.65f, .37f, .66f, -.39f };
        for (unsigned i = 0; i < 4; ++i)
        {
            const float arm = deskPressure[i].next(inverseRate*(2.3f+.29f*i));
            const float rate = 4.85f + .36f*i + .39f*arm;
            const float wobble = sine(advance(vibratos[i],rate*inverseRate));
            const float pitchDepth = (.0085f+.0023f*arm)*swell+.012f*depth;
            const float delta = pitch*(1.f+detune[i]+.0011f*arm+pitchDepth*wobble);
            const float join = smooth(unit((seconds-entry[i])*(15.f+1.5f*i)));
            const float p = advance(players[i+1],delta);
            const float bow = bowed(p,delta,range,unit(energy+.19f*arm),
                                    .54f*arm+.38f*seat[i],transient);
            const float player = (.39f+.081f*arm)*join*bow;
            spread += seat[i]*player;
            sum += player;
        }
        return sum;
    }

    // Discrete independent changes of bow weight and position, or of
    // breathing support and embouchure. Interpolate in gesture time rather
    // than re-drawing at audio rate. Never perturb the oscillator's phase.
    struct Curve
    {
        double at = 1;
        float initial = 0, aim = 0, step = 0;
        unsigned state = 1;

        void start(unsigned seed, float value) noexcept
        {
            at = 1.0;
            state = seed;
            aim = value;
        }
        float next(float pace) noexcept
        {
            if (at >= 1.0)
            {
                // Use separate bits for the target and how fast to approach it.
                const unsigned bits = draw(state);
                initial = aim;
                aim = float(bits >> 16) * (1.f / 32768.f) - 1.f;
                step = pace * (.72f + float(bits & 65535u) * (.78f / 65536.f));
                at -= 1.0;
            }
            // Carry the fraction through each turn and accumulate in
            // double precision so long slurs stay in time at high rates.
            const float x = smooth(float(at));
            at += step;
            return initial + x*(aim-initial);
        }
    };
    Curve weight, contactShape, deskPressure[4];
    float entry[4] {};

    Model kind = violin;
    unsigned randomState = 1, age = 0;
    float inverseRate = 1.0f / 48000, level = 0, gain = 0;
    float targetLevel = 0, slurRate = 1, changePhase = 1, changeStep = 0, changeDepth = 0, friction = 0;
    float contactDip = 0, contactNoise = 0, transitionPole = 1, noiseScale = 1, driftScale = 1;
    float players[5] {}, vibratos[4] { .12f, .53f, .88f, .29f }, pluck[9] {};
    float speed = 0, lfo = 0, drift = 0, wander = 0, hiss = 0, low = 0;
    float transient = 1, transientLoss = 1, amplitude = 1, stringLoss = 1, edge = 1, edgeLoss = 1, contact = 0;
    float force = 0, tone = .5f, depth = 0, dark = 0, bright = 0, filtered = 0;
    float pitchDrift = 0, smoothing = 0, onsetPhase = 0, attackSpeed = 0, breathPole = 0, breathBase = 0;
    int travelLeft = 0;
    float fingerLift = 0, liftTarget = 0, returnRate = 0;
    float contactPoint = 0;
    Resonance formant[4], plate[6], ribs[6];
};
}
