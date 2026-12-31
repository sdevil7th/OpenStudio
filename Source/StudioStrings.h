#pragma once

#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>

// Original, sample-free plucked strings shared by native voices and the
// freestanding offline renderer. Glide and pitch bend change the rate of each
// oscillator without stretching its envelope or firing another pick transient.
namespace StudioStrings
{
struct Voice
{
    enum Model { Steel, Driven, FingerBass, Clean, Muted };

    void start(int model, float rate, float hz, float velocity, unsigned seed) noexcept
    {
        kind = model >= Steel && model <= Muted ? Model(model) : Steel;
        const bool bass = kind == FingerBass, steel = kind == Steel, muted = kind == Muted;
        const float sampleRate = std::clamp(rate, 8000.f, 768000.f);
        frequencyScale = 2.f / sampleRate;
        hz = std::clamp(hz, 8.f, sampleRate * .44f);
        const float v = std::clamp(velocity, 0.f, 1.f);
        random = (seed * 747796405u + 2891336453u) | 1u;
        const float touch = noise();
        // A firmer steel stroke moves towards the bridge, shifting the
        // first pluck null up and leaving more of the upper string audible.
        const float position = (bass ? .258f : steel ? .154f - .043f * v : kind == Clean ? .183f : .113f)
                             + (bass ? .026f : .014f) * touch;
        const float pickup = bass ? .235f : kind == Clean ? .207f : .105f;
        const float stiffness = (steel ? .000061f : bass ? .000115f : .000036f)
                              * std::clamp(.67f + hz * .003f, .8f, 2.2f);
        const float cutoff = (bass ? 920.f : steel ? 4450.f : 2750.f) * (.51f + .64f * v);
        const float loss = (muted ? 16.4f : bass ? .63f : steel ? .87f : .72f)
                         + std::min(2.f, hz * .0011f);

        // A triangular initial displacement gives a sin(n*pi*x)/n spectrum
        // in bridge force. A magnetic pickup samples velocity at a second
        // position. Higher modes depart from integer ratios and die sooner.
        count = 0;
        float power = 0;
        // Steel spends four slots on paired mid partials rather than the
        // faintest high modes. Both polarizations fit in the same 33 slots.
        const int modes = bass ? 18 : steel ? 26 : 22;
        // Keep the root audible on wound strings after the preamp bass cut.
        const float rootSupport = bass ? .5f : driven() ? .4f : .24f;
        for (int i = 1; i <= modes; ++i)
        {
            const float n = float(i);
            const float ratio = n * std::sqrt(1.f + stiffness * (n * n - 1.f));
            const float rel = n / ((bass ? 3.1f : 5.f) + v * (bass ? 3.7f : 10.f));
            const float roll = hz * ratio / cutoff;
            const float output = steel ? 1.f + (.18f + .24f * v) * (n - 1.f) / (n + 4.f)
                               : std::sin(pi * n * pickup)
                               + (i == 1 ? rootSupport : 0.f);
            const float amplitude = output * std::sin(pi * n * position)
                                  / (n * (1.f + rel * rel + roll * roll));
            const float angle = (steel ? .06f : .48f) + noise() * (.018f + .009f * n);
            const float damping = loss + (n - 1.f) * (steel ? .102f + n * .007f
                                : (muted ? 1.7f : bass ? .32f : .14f) + n * .012f)
                                + std::min(180.f, 2.8f * roll * roll);
            modesBank[count++] = {angle < 0.f ? angle + 2.f : angle, ratio, amplitude, std::exp(-damping / sampleRate)};
            power += amplitude * amplitude;
            // A second, slower-decaying polarization on the first three
            // partials adds gentle beating as the initial attack falls away.
            if (i <= 3 && !muted)
            {
                const float offset = (i == 2 ? -.0019f : .0014f) * (.85f + .22f * touch);
                modesBank[count++] = {angle + .24f, ratio * (1.f + offset),
                                      amplitude * .18f, std::exp(-.72f * damping / sampleRate)};
            }
            else if (steel && (i == 4 || i == 5 || i == 7 || i == 10))
            {
                // A slower transverse component rings through the first
                // decay. Stagger the beats so the whole string never pulses
                // in unison. The fundamental and its partner stay unchanged.
                const float offset = (i % 2 ? -.00135f : .00192f) * (1.f + .22f * touch);
                modesBank[count++] = {angle + .35f, ratio * (1.f + offset),
                                      amplitude * .29f, std::exp(-.69f * damping / sampleRate)};
            }
        }
        const float strength = v * (.67f + .33f * v);
        level = strength * (bass ? .35f : .312f) / std::sqrt(std::max(1.e-9f, power));
        // The fretting hand can feed energy back to the lowest modes, even
        // when a long hold has retired the high partials. Keep their signs.
        for (unsigned i = 0; i < fingerModes; ++i)
            shape[i] = modesBank[i].gain / std::max(1.e-7f, strength);
        travel = 0;
        fret = rasp = 0.f;
        fretPole = std::exp(-1.f / (sampleRate * (bass ? .0045f : .0024f)));
        attack = 1.f;
        attackPole = std::exp(-1.f / (sampleRate * (bass ? .0031f : .00095f) * (1.4f - .68f * v)));
        tension = (bass ? .0095f : muted ? .008f : .0053f) * v * v;
        tensionPole = std::exp(-1.f / (sampleRate * (bass ? .061f : .037f)));
        transient = strength * (bass ? .078f : steel ? .157f : .108f) * (.35f + .65f * v);
        transientPole = std::exp(-1.f / (sampleRate * (bass ? .014f : steel ? .009f : .005f)));
        vibratoPhase = 0;
        vibratoStep = (5.35f + .36f * touch) * frequencyScale;
        pickLow = pickHigh = tone = preampLow = previous = biasLow = 0;
        previousRoot = 1.f;
        pickHighPole = coefficient(bass ? 1100.f : 7400.f, sampleRate);
        pickLowPole = coefficient(bass ? 210.f : 1850.f, sampleRate);
        tonePole = coefficient(bass ? 550.f : steel ? 1620.f : 1160.f, sampleRate);
        drivePole = coefficient(muted ? 210.f : 158.f, sampleRate);
        dcPole = coefficient(34.f, sampleRate);
        if (steel)
        {
            // Air cavity, soundboard and two broader bands of bridge colour.
            body[0].prepare(98.f, 6.1f, sampleRate);
            body[1].prepare(193.f, 5.3f, sampleRate);
            body[2].prepare(391.f, 3.9f, sampleRate);
            body[3].prepare(1810.f, 2.1f, sampleRate);
        }
        else if (driven())
        {
            body[0].prepare(115.f, 1.55f, sampleRate);
            body[1].prepare(1970.f, 1.25f, sampleRate);
            body[2].prepare(4130.f, .86f, sampleRate);
            body[3].prepare(5100.f, .61f, sampleRate);
        }
        else
        {
            body[0].prepare(bass ? 740.f : 2580.f, 1.25f, sampleRate);
            body[1].prepare(bass ? 3100.f : 6200.f, .66f, sampleRate);
        }
    }

    // A slide changes the speaking length of an already vibrating string.
    // Keep its phases, attack, body and amp histories. Do not reset a bend.
    void slide(float from, float to, float velocity, int frames) noexcept
    {
        if (frequencyScale <= 0.f || !(from > 0.f && to > 0.f)) return;
        const float rate = 2.f / frequencyScale;
        const float distance = std::abs(12.f * std::log2(to / from));
        const float v = std::clamp(velocity, 0.f, 1.f);
        travel = std::max(frames, int(rate * .006f));
        stepSize = 1.f / float(travel);
        const float speed = std::min(1.f, (distance * stepSize * rate) / 128.f);
        const bool bass = kind == FingerBass;
        const float winding = bass ? 1.f : std::clamp(320.f / std::max(from,to), .24f, 1.f);
        // Faster travel excites a louder, higher-pitched winding sound.
        scrape = (kind == Steel ? .024f : bass ? .018f : driven() ? .0032f : .011f)
               * (.35f + .65f * v) * winding * speed;
        raspStep = std::min(.38f, (bass ? 1050.f : 2300.f) * speed * frequencyScale);
        fretStep = std::min(distance * stepSize, 230.f / rate);
        crossing = .5f;
        count = std::max(count, fingerModes);
        // Finger pressure supplies a small energy floor during the motion,
        // never a fresh pick. A pull-off is a little weaker than a hammer-on.
        const float strength = v * (.5f + .5f * v) * (to < from ? .34f : .43f)
                             * (kind == Muted ? .44f : 1.f);
        supply = 1.f - std::exp(-1.f / std::min(.007f * rate, .24f * travel));
        for (unsigned i = 0; i < fingerModes; ++i)
            targets[i] = shape[i] * strength / (1.f + .036f * i * i);
    }

    float next(float hz, float pressure, float colour, float vibrato) noexcept
    {
        if (count == 0) return 0.f;
        const float push = std::clamp(pressure, 0.f, 1.f);
        const float brightness = std::clamp(colour, 0.f, 1.f);
        // A fretted string gains tension when displaced sideways. The player
        // may add this upward vibrato on top of an independently held bend.
        const float lift = (1.f - cosine(vibratoPhase)) * .0072f * std::clamp(vibrato, 0.f, 1.f);
        vibratoPhase += vibratoStep;
        if (vibratoPhase >= 2.f) vibratoPhase -= 2.f;
        const float step = std::clamp(hz * frequencyScale * (1.f + tension + lift), 0.f, .89f);
        tension = decay(tension, tensionPole);

        float friction = 0;
        if (travel)
        {
            for (unsigned i = 0; i < fingerModes; ++i)
            {
                auto& g = modesBank[i].gain;
                if (std::abs(g) < std::abs(targets[i])) g += supply * (targets[i] - g);
            }
            const float remaining = std::min(1.f, float(travel) * stepSize);
            const float window = 4.f * remaining * (1.f - remaining);
            rasp += raspStep * (.65f + .35f * window);
            if (rasp >= 2.f) rasp -= 2.f;
            friction = scrape * window;
            crossing += fretStep;
            if (crossing >= 1.f)
            {
                crossing -= 1.f;
                fret = scrape * (.86f + .26f * noise());
            }
            --travel;
        }

        float vibration = 0;
        for (unsigned i = 0; i < count; ++i)
        {
            auto& mode = modesBank[i];
            const float delta = step * mode.ratio;
            // Silence out-of-band modes. At either edge of a pitch sweep
            // they reach zero smoothly before they stop advancing.
            const float nyquistGain = std::clamp((.94f - delta) * 6.25f, 0.f, 1.f);
            vibration += mode.gain * nyquistGain * cosine(mode.phase);
            mode.phase += std::min(delta, .94f);
            if (mode.phase >= 2.f) mode.phase -= 2.f;
            mode.gain *= mode.pole;
        }
        while (!travel && count && std::abs(modesBank[count - 1].gain) * level < 1.e-8f) --count;

        // The winding and the brief tap of each passing fret share the
        // contact filter with the pick, but never restart its envelope.
        float contact = 0;
        if (transient > 0 || friction > 0 || fret > 0)
        {
            pickHigh += pickHighPole * (noise() - pickHigh);
            pickLow += pickLowPole * (pickHigh - pickLow);
            contact = (transient + friction + fret) * (pickHigh - pickLow);
            if (friction > 0) contact += friction * (.18f * cosine(rasp)
                                                   + .08f * cosine(rasp + rasp - (rasp >= 1.f ? 2.f : 0.f)));
            transient = decay(transient, transientPole);
            fret = decay(fret, fretPole);
        }
        attack = decay(attack, attackPole);
        const float raw = (1.f - attack) * (vibration * level + contact);
        tone += tonePole * (raw - tone);
        const float string = (tone + (.26f + 1.3f * brightness + .26f * push) * (raw - tone))
                           * (1.f + .19f * push);
        float out;
        if (kind == Steel)
        {
            out = .72f * string + .42f * body[0].band(string) + .51f * body[1].band(string)
                + .37f * body[2].band(string) + .52f * body[3].band(string);
        }
        else if (driven())
        {
            preampLow += drivePole * (string - preampLow);
            const float signal = string - .68f * preampLow;
            // Divide the difference of sqrt(1+x^2) by the input interval.
            // Rationalizing gives an antialiased soft clip without either
            // a zero-difference branch or cancellation at equal samples.
            const float drive = (10.f + 4.f * push + 4.f * brightness)
                              * std::clamp(1.08f - 1.55f * step, .1f, 1.f);
            const float x = signal * drive;
            const float root = std::sqrt(1.f + x * x);
            const float clipped = (x + previous) / (root + previousRoot);
            previous = x;
            previousRoot = root;
            // Slight asymmetry, DC rejection and a closed cabinet response.
            const float asym = clipped + .077f * clipped * clipped;
            biasLow += dcPole * (asym - biasLow);
            const float amp = asym - biasLow;
            const float cab = .79f * amp + .34f * body[0].band(amp) + .31f * body[1].band(amp);
            out = .308f * body[3].low(body[2].low(cab));
        }
        else
        {
            const float pickup = string + (kind == FingerBass ? .18f : .33f) * body[0].band(string);
            out = body[1].low(pickup);
        }
        // Preserve quiet harmonics. Round only the occasional coincident peak.
        const float excess = std::max(0.f, std::abs(out) - .35f);
        return out - std::copysign(excess * (4.8f * excess / (1.f + 4.8f * excess)), out);
    }

private:
    static constexpr float pi = 3.14159265358979323846f;
    struct Mode { float phase, ratio, gain, pole; };
    struct Resonance
    {
        float a = 0, b = 0, c = 0, k = 0, state1 = 0, state2 = 0;
        void prepare(float frequency, float q, float rate) noexcept
        {
            const float g = std::tan(pi * std::min(.41f, frequency / rate));
            k = 1.f / q;
            a = 1.f / (1.f + g * (g + k));
            b = g * a;
            c = g * b;
            state1 = state2 = 0;
        }
        template<bool bandpass> float filter(float input) noexcept
        {
            const float d = input - state2;
            const float mid = a * state1 + b * d;
            const float bottom = state2 + b * state1 + c * d;
            state1 = 2.f * mid - state1;
            state2 = 2.f * bottom - state2;
            return bandpass ? mid * k : bottom;
        }
        float low(float input) noexcept { return filter<false>(input); }
        float band(float input) noexcept { return filter<true>(input); }
    };
    static float coefficient(float frequency, float rate) noexcept
    {
        return 1.f - std::exp(-2.f * pi * frequency / rate);
    }
    // Phase in half cycles. Fold into [-1,1] then use a seventh-order
    // approximation on the quarter cycle for a bounded per-mode cost.
    static float cosine(float phase) noexcept
    {
        const float t = 2.f * std::abs(phase - 1.f) - 1.f;
        const float square = t * t;
        return t * (1.570793f + square * (-.645890f + square * (.079437f - .004340f * square)));
    }
    static float decay(float value, float pole) noexcept
    {
        return value > 1.e-10f ? value * pole : 0.f;
    }
    float noise() noexcept
    {
        random ^= random << 13;
        random ^= random >> 17;
        random ^= random << 5;
        return float(random >> 8) * (2.f / 16777216.f) - 1.f;
    }
    bool driven() const noexcept { return kind == Driven || kind == Muted; }

    Model kind = Steel;
    static constexpr unsigned fingerModes = 9;
    std::array<float, fingerModes> shape {}, targets {};
    int travel = 0;
    float stepSize = 0, supply = 0, crossing = 0, fretStep = 0;
    float fret = 0, fretPole = 0, scrape = 0, rasp = 0, raspStep = 0;
    std::array<Mode, 33> modesBank {};
    std::array<Resonance, 4> body {};
    unsigned count = 0;
    std::uint32_t random = 1;
    float frequencyScale = 0, level = 0, attack = 0, attackPole = 0;
    float tension = 0, tensionPole = 0, transient = 0, transientPole = 0;
    float vibratoPhase = 0, vibratoStep = 0;
    float pickHigh = 0, pickLow = 0, tone = 0, preampLow = 0;
    float previous = 0, previousRoot = 1, biasLow = 0;
    float pickHighPole = 0, pickLowPole = 0, tonePole = 0, drivePole = 0, dcPole = 0;
};
}
