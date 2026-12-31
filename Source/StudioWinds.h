#pragma once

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
        attackSpeed = inverseRate / (onset * (1.0f + .08f * variation));
        breathPole = pole(kind == flute ? 5900.0f : 4200.0f);
        breathBase = pole(kind == flute ? 1450.0f : 970.0f);
        pitchDrift = pole(13.0f);
        smoothing = pole(42.0f);
        dark = pole(kind == tenor ? 1050.0f : 1570.0f);
        bright = pole(kind == tenor ? 5600.0f : 7600.0f);
        transientLoss = loss(kind == pizzicato ? .006f : kind == spiccato ? .015f : .024f);
        if (kind == tenor)
        {
            // Broad lower bore response and two alternative upper voicings.
            formant[0].tune(440, 1.3f, inverseRate);
            formant[1].tune(870, 1.7f, inverseRate);
            formant[2].tune(1520, 2.2f, inverseRate);
            formant[3].tune(2710, 1.9f, inverseRate);
        }
        else if (kind != flute)
        {
            // Fixed body modes stay put while the string sweeps across them.
            const float width = kind == section ? .58f : 1.0f;
            formant[0].tune(277, 4.8f * width, inverseRate);
            formant[1].tune(466, 6.4f * width, inverseRate);
            formant[2].tune(552, 5.7f * width, inverseRate);
            formant[3].tune(2550, 1.95f * width, inverseRate);
            if (kind == violin || kind == spiccato)
            {
                // Irregular resonances between the signature body modes
                // and the bridge hill. Tune once, never follow the pitch.
                plate[0].tune(736, 11, inverseRate);
                plate[1].tune(1018, 14, inverseRate);
                plate[2].tune(1310, 13, inverseRate);
                plate[3].tune(1738, 10, inverseRate);
                plate[4].tune(2220, 12, inverseRate);
                plate[5].tune(3020, 8, inverseRate);
                contactPoint = .107f + .015f*variation;
            }
        }
        if (kind == pizzicato || kind == spiccato)
        {
            // Stopped high notes ring for less time. The upper partials die first.
            const float registerWeight = unit(hz / 1300.0f);
            stringLoss = loss(kind == spiccato ? .041f : .32f - .17f * registerWeight);
            edgeLoss = loss(kind == spiccato ? .025f : .125f);
            contact = kind == spiccato ? .051f + .043f * level + .009f * variation : 0.0f;
            if (kind == pizzicato)
            {
                const float position = .175f + .035f * variation;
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
    }

    float next(float hz, float pressure, float colour, float vibrato) noexcept
    {
        if (level == 0.0f || amplitude < .000001f) return 0.0f;
        if (level != targetLevel)
        {
            level += slurRate*(targetLevel-level);
            gain = level * (.58f + .42f * level);
        }
        const float contactPulse = 4.f*changePhase*(1.f-changePhase);
        changePhase = unit(changePhase+changeStep);
        force += smoothing * (unit(pressure) - force);
        tone += smoothing * (unit(colour) - tone);
        depth += smoothing * (unit(vibrato) - depth);
        const float air = noise();
        wander += pitchDrift * (air - wander);
        hiss += breathPole * (air - hiss);
        low += breathBase * (hiss - low);
        const float texture = hiss - low;
        const float seconds = float(age) * inverseRate;
        if (seconds < 2.0f) ++age;
        onsetPhase = unit(onsetPhase + attackSpeed);
        const float attack = smooth(onsetPhase);
        const float gesture = unit((seconds - (kind == tenor ? .32f : .115f)) * 3.5f);
        const float swell = smooth(gesture);
        const float motion = sine(advance(drift, .79f * inverseRate));
        const float cycle = sine(advance(lfo, (speed + .14f * motion + .83f * wander) * inverseRate));
        const float wave = cycle * (swell * (1.0f + .09f * motion) + 1.65f * depth);
        const float energy = unit(.18f + .49f * level + .33f * force + .44f * (tone - .5f));
        const float pitch = unit(hz * inverseRate * 2.5f) * .4f;
        if (pitch <= 0.0f) return 0.0f;
        float sample;
        if (kind == flute)
        {
            // Air pulses primarily move level and upper harmonics. Keep pitch narrow.
            const float step = pitch * (1 + .0015f * wave + .009f * wander - .004f * transient);
            const float phase = advance(players[0], step);
            const float jet = unit(energy + .11f * wave);
            const float x = sine(phase) + jet * jet *
                (.63f * harmonic(phase, step, 2) + .35f * harmonic(phase, step, 3)
                 + .22f * jet * harmonic(phase, step, 4) + .12f * jet * harmonic(phase, step, 5));
            const float chiff = (.087f + .30f * transient) * texture * (.84f + .16f * x);
            sample = .219f * (attack * x * (1 + .056f * wave) + chiff * unit(seconds * 330));
        }
        else if (kind == tenor)
        {
            // The tongue releases the reed before the bore settles. Pressure
            // drives the waveform from nearly round to asymmetric and buzzy.
            const float step = pitch * (1 + .0072f * wave + .022f * wander - .019f * transient);
            const float phase = advance(players[0], step);
            const float breath = unit(energy + .059f * wave + .044f * motion + .14f * wander);
            const float bite = breath * (.34f + .66f * attack);
            // Reed closure occupies a larger part of a loud cycle. Shift
            // the edge continuously and taper harmonics near Nyquist.
            const float aperture = .29f + .14f*bite + .014f*cycle;
            const float reed = -(ramp(phase, step) + .23f*ramp(wrap(phase + aperture), step));
            const float core = (.88f - .68f*bite) * sine(phase)
                + bite*(.44f*harmonic(phase,step,2) + .22f*bite*harmonic(phase,step,3));
            const float x = core + (.40f + .89f*bite)*bite*reed
                + (.089f + .18f*transient) * texture * (1.f + .42f*core);
            const float pipe = .46f*x + .68f*formant[0].process(x) + .62f*formant[1].process(x)
                + (.22f + .69f*tone)*formant[2].process(x) + (.10f + .82f*bite)*formant[3].process(x);
            const float tongue = .103f*transient*texture*unit(seconds*430);
            sample = .25f * (attack * shade(pipe, breath) * (1 + .046f * wave) + tongue);
        }
        else
        {
            if (seconds >= contact)
            {
                amplitude *= stringLoss;
                edge *= edgeLoss;
            }
            // A short gesture has no automatic vibrato. The player's wheel
            // can still shade it while the string rings.
            const float inflection = kind == pizzicato || kind == spiccato
                ? (kind == pizzicato ? .004f : .002f) * transient + .009f * depth * cycle
                : (kind == violin ? .0116f : .0076f) * wave - .004f * transient;
            const float step = pitch * (1 + .009f * wander + inflection);
            const float phase = advance(players[0], step);
            float string;
            if (kind == pizzicato)
                string = plucked(phase, step, energy) + .43f * transient * texture;
            else if (kind == section)
                string = ensemble(phase, step, seconds, motion, swell) + (.04f + .10f * transient) * texture;
            else
            {
                // Before the string settles the bow can slip twice in a
                // period. A moving contact point also changes the harmonic
                // balance through a slur without introducing another note.
                const float unsettled = transient*(.58f + .3f*(1-level));
                const float position = contactPoint - .046f*tone + .009f*motion
                    + .027f*wander + .005f*cycle;
                const float slip = wrap(phase + position);
                const float scrape = (.043f + .032f*force + .47f*transient) * texture;
                string = ramp(phase, step) - (.26f + .25f*energy) * ramp(slip, step)
                    + unsettled * ramp(wrap(phase+.48f),step) + scrape;
            }
            float body = .53f * string + .48f * formant[0].process(string)
                + .61f * formant[1].process(string) + .49f * formant[2].process(string)
                + (.32f + .90f * energy * edge) * formant[3].process(string);
            if (kind == violin || kind == spiccato)
            {
                // The moving harmonics pass through different peaks and
                // cancellations. Preserve the low body in softer strokes.
                const float wood = .74f*plate[0].process(string) - .55f*plate[1].process(string)
                    + .73f*plate[2].process(string) + .49f*plate[3].process(string);
                const float bridge = .71f*plate[4].process(string) + .59f*plate[5].process(string);
                body = .89f*body + (.47f + .51f*energy)*wood + energy*edge*bridge;
            }
            const float volume = kind == pizzicato ? .28f : kind == section ? .31f : .374f;
            sample = volume * attack * amplitude * shade(body, energy * edge);
        }
        if (transient > .000001f) transient *= transientLoss;
        const float value = gain * (1 + .19f * force) *
            (sample*(1-contactPulse*changeDepth) + contactPulse*friction*texture*.21f*attack);
        // Linear below the knee. Round occasional aligned section peaks.
        const float excess = std::abs(value) - .41f;
        return excess <= 0 ? value : std::copysign(.41f + excess / (1 + 6.25f * excess), value);
    }

private:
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
    float noise() noexcept
    {
        randomState ^= randomState << 13;
        randomState ^= randomState >> 17;
        randomState ^= randomState << 5;
        return float(randomState >> 8) * (1.0f / 8388608.0f) - 1.0f;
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
    // Two-sample polynomial correction at the oscillator discontinuity.
    static float ramp(float phase, float step) noexcept
    {
        float value = 2 * phase - 1;
        if (phase < step)
        {
            const float t = phase / step - 1;
            value += t * t;
        }
        else if (phase > 1 - step)
        {
            const float t = (phase - 1) / step + 1;
            value -= t * t;
        }
        return value;
    }
    float plucked(float phase, float step, float energy) const noexcept
    {
        const float fundamental = sine(phase);
        const float twiceCos = 2 * sine(wrap(phase + .25f));
        const float decay = (.73f + .24f * energy) * edge;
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
    float ensemble(float phase, float step, float seconds, float motion, float swell) noexcept
    {
        // Separate phase trajectories and contact times keep held notes moving.
        constexpr float detune[] = { -.0064f, .0053f, -.0025f, .0029f };
        float sum = .52f * ramp(phase, step);
        for (unsigned i = 0; i < 4; ++i)
        {
            const float wobble = sine(advance(vibratos[i], (4.9f + .42f * i + .23f * motion) * inverseRate));
            const float delta = step * (1 + detune[i] + .006f * swell * wobble);
            const float join = smooth(unit((seconds - .006f * i) * 30));
            sum += .39f * join * ramp(advance(players[i + 1], delta), delta);
        }
        return sum;
    }

    Model kind = violin;
    unsigned randomState = 1, age = 0;
    float inverseRate = 1.0f / 48000, level = 0, gain = 0;
    float targetLevel = 0, slurRate = 1, changePhase = 1, changeStep = 0, changeDepth = 0, friction = 0;
    float players[5] {}, vibratos[4] { .12f, .53f, .88f, .29f }, pluck[9] {};
    float speed = 0, lfo = 0, drift = 0, wander = 0, hiss = 0, low = 0;
    float transient = 1, transientLoss = 1, amplitude = 1, stringLoss = 1, edge = 1, edgeLoss = 1, contact = 0;
    float force = 0, tone = .5f, depth = 0, dark = 0, bright = 0, filtered = 0;
    float pitchDrift = 0, smoothing = 0, onsetPhase = 0, attackSpeed = 0, breathPole = 0, breathBase = 0;
    float contactPoint = 0;
    Resonance formant[4], plate[6];
};
}
