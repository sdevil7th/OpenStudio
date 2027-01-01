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

    void start(int model, float rate, float hz, float velocity, unsigned seed, float colour = .5f) noexcept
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
        // Sample the point of contact once. Moving the wheel after the attack
        // can colour the ringing string, but cannot move the original pluck.
        const float edge = std::clamp(2.f * colour - 1.f, -1.f, 1.f);
        const float centre = bass ? .275f - .112f * v * v : steel ? .154f - .043f * v
                                   : kind == Clean ? .192f - .056f * v : .113f;
        const float reach = edge > 0 ? (bass ? .103f : kind == Clean ? .073f : .050f)
                                    : (bass ? .129f : kind == Clean ? .125f : muted ? .044f : .115f);
        const float position = centre - reach * edge + (bass ? .026f : .014f) * touch;
        const float width = 1.f + (edge > 0 ? -.19f : -.63f) * edge;
        // A clean pickup hears the velocity at a fixed point on the
        // string. Blend bridge and neck taps before the electrical rolloff.
        const float bridgeMix = kind == Clean ? .37f + .21f * edge + .10f * v : 0.f;
        const float pickup = bass ? .196f : kind == Clean ? .226f : .105f;
        const float stiffness = (steel ? .000061f : bass ? .000115f : .000036f)
                              * std::clamp(.67f + hz * .003f, .8f, 2.2f);
        const float cutoff = (bass ? 1450.f : steel ? 4450.f : kind == Clean ? 4180.f : 2750.f) * (.51f + .64f * v);
        // Short, soft palm-muted strokes lose more energy at the bridge.
        // A hard accent retains the original tight damping and attack.
        const float loss = (muted ? 16.4f + 6.8f * (1.f - v) : bass ? .63f : steel ? .87f : .72f)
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
            const float rel = n * width / ((bass ? 3.3f : 5.f) + v * (bass ? 8.4f : 10.f));
            const float roll = hz * ratio / cutoff;
            const float output = steel ? 1.f + (.18f + .88f * v) * (n - 1.f) / (n + 4.f)
                               : (1.f - bridgeMix) * std::sin(pi * n * pickup)
                               + (kind == Clean ? bridgeMix * std::sin(pi * n * .084f) : 0.f)
                               + (i == 1 ? rootSupport : 0.f);
            const float winding = bass ? 1.f + (n - 1.f) / (n + 4.f) * 1.45f * v : 1.f;
            const float amplitude = winding * output * std::sin(pi * n * position)
                                  / (n * (1.f + rel * rel + roll * roll));
            const float angle = (steel ? .06f : .48f) + noise() * (.018f + .009f * n);
            const float damping = loss + (n - 1.f) * (steel ? .087f + n * .0068f
                                : (muted ? 1.7f + .65f * (1.f - v) : bass ? .235f : .14f) + n * .012f)
                                + std::min(180.f, 2.8f * roll * roll);
            // A one-ULP difference in a pole near unity can retire a muted
            // partial one frame early. Its frozen phase then comes back on
            // the next hammer-on or slide. On Apple platforms narrow the
            // double exponential once at note start to match the WASI pole.
           #if defined(__APPLE__)
            const float decayPole = static_cast<float>(std::exp(static_cast<double>(-damping / sampleRate)));
           #else
            const float decayPole = std::exp(-damping / sampleRate);
           #endif
            modesBank[count++] = {angle < 0.f ? angle + 2.f : angle, ratio, amplitude, decayPole};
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
        hand = {};
        hand.rate = sampleRate;
        driveTouch = v;
        // Smooth both edges of a fret impact. A new stroke can interrupt the
        // last one at any sample without a step in the contact envelope.
        contactPole = coefficient(bass ? 310.f : 710.f, sampleRate);
        fretPole = std::exp(-1.f / (sampleRate * (bass ? .0045f : .0024f)));
        attack = 1.f;
        attackPole = std::exp(-1.f / (sampleRate * (bass ? .0031f : .00095f) * (1.4f - .68f * v)));
        tension = (bass ? .0095f : muted ? .008f : .0053f) * v * v;
        tensionPole = std::exp(-1.f / (sampleRate * (bass ? .061f : .037f)));
        transient = strength * (bass ? .105f : steel ? .235f : driven() ? .18f : .108f) * (.35f + .65f * v) / width;
        transientPole = std::exp(-1.f / (sampleRate * (bass ? .014f : steel ? .009f : .005f)));
        vibratoPhase = 0;
        vibratoStep = (5.35f + .36f * touch) * frequencyScale;
        pickLow = pickHigh = tone = preampLow = previous = biasLow = 0;
        previousRoot = powerRoot = 1.f;
        powerInput = interstage = 0.f;
        pickHighPole = coefficient(bass ? 2150.f : 7400.f, sampleRate);
        pickLowPole = coefficient(bass ? 450.f : 1850.f, sampleRate);
        tonePole = coefficient(bass ? 550.f : steel ? 1620.f : 1160.f, sampleRate);
        drivePole = coefficient(muted ? 210.f : 158.f, sampleRate);
        dcPole = coefficient(34.f, sampleRate);
        if (steel)
        {
            // Air cavity, soundboard, and four bridge and plate resonances.
            body[0].prepare(98.f, 6.1f, sampleRate);
            body[1].prepare(193.f, 5.3f, sampleRate);
            body[2].prepare(391.f, 3.9f, sampleRate);
            body[3].prepare(1810.f, 2.1f, sampleRate);
            body[4].prepare(735.f, 5.1f, sampleRate);
            body[5].prepare(3230.f, 3.4f, sampleRate);
        }
        else if (driven())
        {
            body[0].prepare(115.f, 1.55f, sampleRate);
            body[1].prepare(2190.f, 2.25f, sampleRate);
            body[4].prepare(3650.f, 3.7f, sampleRate);
            body[5].prepare(660.f, 1.32f, sampleRate);
            bite = v * v;
            biteFall = std::exp(-1.f / (.019f * sampleRate));
            interstagePole = coefficient(1030.f, sampleRate);
            body[2].prepare(4130.f, .86f, sampleRate);
            body[3].prepare(5100.f, .61f, sampleRate);
        }
        else
        {
            body[0].prepare(bass ? 970.f : 2960.f, bass ? 1.25f : 2.6f, sampleRate);
            body[1].prepare(bass ? 3100.f : 6200.f, .66f, sampleRate);
            if (bass)
            {
                // Larger excursions can graze the frets during the initial
                // decay. Couple a brief impact to the wound string's motion.
                fretEdge = std::max(0.f, (v - .49f) * 2.f);
                fretEdgePole = std::exp(-1.f / (sampleRate * .035f));
                body[2].prepare(1360.f, 1.95f, sampleRate);
                body[3].prepare(2180.f, 2.7f, sampleRate);
            }
        }
    }

    // Return the pitch travel in samples for the bank's exponential ramp.
    // Short Glide settings stop the string at a fret. Long ones move along it.
    // Keep the string phases, pick, body, pickup and amp histories intact.
    int slide(float from, float to, float velocity, int frames) noexcept
    {
        const float rate = hand.rate;
        if (!rate || !(from > 0.f && to > 0.f) || from == to || frames < 1)
        {
            stopSlide();
            return 1;
        }
        // Match the bank's millisecond rounding, including at 44.1 kHz.
        const bool stop = frames <= int(25.f * .001f * rate + .5f);
        const bool rising = to > from, bass = kind == FingerBass;
        const float v = std::clamp(velocity, 0.f, 1.f);
        const float contact = (kind == Steel ? .047f : bass ? .042f : driven() ? .007f : .023f)
                            * (.20f + .80f * v);
        hand.active = true;
        hand.touch = v;
        if (stop)
        {
            // A hammer meets the fret abruptly. A pull-off takes a little
            // longer as the fingertip drags the string sideways then lets go.
            const float onset = (rate * .0007f + frames * .106f)
                              * (rising ? 1.f : 1.38f) * (bass ? 1.25f : 1.f);
            hand.travel = std::clamp(int(onset + .5f), 1, frames);
            hand.tap = std::max(hand.tap, contact * (rising ? 1.f : .43f));
            hand.fretStep = hand.offset = hand.scrape = 0.f;
        }
        else
        {
            const float semitones = 12.f * std::log2(to / from);
            hand.travel = frames;
            const float speed = std::min(1.f, std::abs(semitones) * rate / (128.f * frames));
            const float winding = bass ? 1.f : std::clamp(320.f / std::max(from,to), .24f, 1.f);
            hand.scrape = .52f * contact * winding * speed;
            hand.raspTarget = std::min(.38f, (bass ? 1050.f : 2300.f) * speed * frequencyScale);
            // Signed fractional position survives a reversal between frets.
            hand.fretStep = semitones / frames;
        }
        hand.step = 1.f / hand.travel;
        count = std::max(count, fingerModes);

        // Combine the energy left in each partial with one bounded impulse
        // from the fretting hand. A long slide can sustain a quiet string,
        // but must not repeat that impulse at every crossed fret.
        const float force = v * (.55f + .45f * v) * (kind == Muted ? .55f : 1.f);
        const float flick = !rising ? 1.f - to / from : 0.f;
        hand.transfer = stop ? int(rate * (bass ? .010f : .006f) + .5f) : frames;
        hand.supply = 1.f - std::exp(-1.f / std::min(.008f * rate, .21f * hand.transfer));
        for (unsigned i = 0; i < fingerModes; ++i)
        {
            const float n = modesBank[i].ratio - 1.f;
            const float g = modesBank[i].gain;
            if (stop)
            {
                const float kept = g * (rising ? .81f : .86f) / (1.f + .012f * n * n);
                // A hammer excites more upper modes. On a pull-off the
                // released portion of string grows with the fret interval.
                const float tilt = rising ? .011f : .025f + .27f * flick * flick;
                const float added = shape[i] * force * (rising ? .59f : .50f) / (1.f + tilt * n * n);
                const float magnitude = std::min(std::abs(shape[i]), std::sqrt(kept * kept + added * added));
                targets[i] = std::copysign(magnitude, shape[i]);
            }
            else
                targets[i] = shape[i] * force * (rising ? .43f : .34f) / (1.f + .097f * n * n);
        }
        return hand.travel;
    }

    bool stopSlide() noexcept
    {
        const bool moving = hand.travel != 0;
        hand.transfer = hand.travel = 0;
        hand.offset = 0;
        return moving;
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
        // Only the fretting hand's modes can be re-energized. Let the rest
        // retire even through an uninterrupted series of overlapping notes.
        const unsigned keep = hand.active ? fingerModes : 0;
        while (count > keep && std::abs(modesBank[count - 1].gain) * level < 1.e-8f) --count;

        // The winding and the brief tap of each passing fret share the
        // contact filter with the pick, but never restart its envelope.
        float contact = 0;
        if (transient > 0 || hand.rub > 0 || hand.impact > 0)
        {
            pickHigh += pickHighPole * (noise() - pickHigh);
            pickLow += pickLowPole * (pickHigh - pickLow);
            contact = (transient + hand.rub + hand.impact) * (pickHigh - pickLow);
            if (hand.rub > 0)
                contact += hand.rub * (.18f * cosine(hand.rasp)
                              + .08f * cosine(2.f * hand.rasp - (hand.rasp >= 1.f ? 2.f : 0.f)));
            transient = decay(transient, transientPole);
        }
        // Evaluate at the strike boundary before advancing. A smooth
        // entrance also covers the plate and fret excitation at low rates.
        const float open = 1.f - attack;
        const float onset = open * open * (1.f + 2.f * attack);
        const float raw = onset * (vibration * level + contact);
        tone += tonePole * (raw - tone);
        const float string = (tone + (.26f + 1.3f * brightness + .26f * push) * (raw - tone))
                           * (1.f + .19f * push);
        float out;
        if (kind == Steel)
        {
            // The pick excites a fixed plate even as the player changes
            // pitch. The initial scrape couples more strongly than the tail.
            const float bridge = string + onset * (1.1f * contact + .42f * (raw - tone));
            out = .67f * string + .45f * body[0].band(string) + .58f * body[1].band(string)
                + .37f * body[2].band(string) + .50f * body[3].band(bridge)
                + .35f * body[4].band(bridge) + .53f * body[5].band(bridge);
        }
        else if (driven())
        {
            preampLow += drivePole * (string - preampLow);
            bite = decay(bite, biteFall);
            // Fade the pick edge out along with the extra clipping. At high
            // member bends the existing linear path should see only the string.
            const float window = std::clamp(1.45f - 13.f * step, 0.f, 1.f);
            const float headroom = window * window * (3.f - 2.f * window);
            const float signal = string - .74f * preampLow
                               + headroom * (.28f * driveTouch + 1.7f * bite) * (raw - tone);
            // Divide the difference of sqrt(1+x^2) by the input interval.
            // Rationalizing gives an antialiased soft clip without either
            // a zero-difference branch or cancellation at equal samples.
            // Back the preamp off on soft notes so a light stroke can clean
            // up. Firm accents still reach the original breakup region.
            const float drive = (10.f + 4.f * push + 4.f * brightness) * (.46f + .54f * driveTouch)
                              * std::clamp(1.08f - 1.55f * step, .1f, 1.f);
            const float x = signal * drive;
            const float root = std::sqrt(1.f + x * x);
            const float pair = x + previous;
            const float clipped = pair / (root + previousRoot);
            previous = x;
            previousRoot = root;
            float asym = clipped + .077f * clipped * clipped;
            // The clipper's upper harmonics can fold below the cabinet
            // cutoff. Between 10% and 15% of the sample rate, retain the
            // half-sample phase but move compression onto the fundamental's
            // envelope. Step is measured in half cycles.
            if (step > .20f)
            {
                const float t = std::min(1.f, (step-.20f)*10.f);
                const float mix = t*t*(3.f-2.f*t);
                const float peak = modesBank[0].gain * level * drive
                                 * (.26f+1.3f*brightness+.26f*push) * (1.f+.19f*push);
                const float linear = .5f * pair / std::sqrt(1.f+.55f*peak*peak);
                asym += mix * (linear-asym);
            }
            // AC-coupled, bright second gain stage. A light attack bypasses
            // most of the clipping, while firm strokes drive the upper mids.
            interstage += interstagePole * (asym - interstage);
            const float power = (asym - .62f * interstage) * (1.4f + 3.7f * driveTouch + 1.4f * push);
            const float norm = std::sqrt(1.f + power * power);
            const float saturated = (power + powerInput) / (norm + powerRoot);
            powerInput = power;
            powerRoot = norm;
            const float amount = driveTouch * (.30f + .59f * driveTouch) * headroom;
            asym += amount * (saturated - asym);
            // Both paths share DC rejection and the same closed cabinet.
            biasLow += dcPole * (asym - biasLow);
            const float amp = asym - biasLow;
            const float cab = .70f * amp + .38f * body[0].band(amp) + .58f * body[1].band(amp)
                            + .35f * body[4].band(amp) - .16f * body[5].band(amp);
            out = .308f * body[3].low(body[2].low(cab));
        }
        else
        {
            const float pickup = string + (kind == FingerBass ? .36f : .92f) * body[0].band(string);
            float impact = 0;
            if (kind == FingerBass && fretEdge > 0.f)
            {
                const float energy = fretEdge * (8.f * onset * contact + 1.45f * (raw - tone));
                impact = body[2].band(energy) + .52f * body[3].band(energy);
                fretEdge = decay(fretEdge, fretEdgePole);
            }
            out = body[1].low(pickup + impact);
        }
        attack = decay(attack, attackPole);
        if (hand.active) moveFinger();
        // Preserve quiet harmonics. Round only the occasional coincident peak.
        const float excess = std::max(0.f, std::abs(out) - .35f);
        return out - std::copysign(excess * (4.8f * excess / (1.f + 4.8f * excess)), out);
    }

private:
    static constexpr float pi = 3.14159265358979323846f;
    static constexpr unsigned fingerModes = 12;
    struct Hand
    {
        int travel = 0, transfer = 0;
        bool active = false;
        float rate = 0, touch = 0, step = 0, supply = 0, offset = 0, fretStep = 0;
        float tap = 0, impact = 0, scrape = 0, rub = 0;
        float rasp = 0, raspStep = 0, raspTarget = 0;
    };

    // Apply motion after sampling the current state. A retarget, reversal
    // or release cannot replace a live oscillator or cut a noise tail.
    void moveFinger() noexcept
    {
        if (hand.transfer)
        {
            if (driven()) driveTouch += hand.supply * (hand.touch - driveTouch);
            for (unsigned i = 0; i < fingerModes; ++i)
            {
                auto& g = modesBank[i].gain;
                if (hand.fretStep == 0.f || std::abs(g) < std::abs(targets[i]))
                    g += hand.supply * (targets[i] - g);
            }
            --hand.transfer;
        }
        float friction = 0;
        if (hand.travel)
        {
            if (hand.fretStep != 0.f)
            {
                const float remaining = std::min(1.f, hand.travel * hand.step);
                const float window = 4.f * remaining * (1.f - remaining);
                friction = hand.scrape * window;
                hand.raspStep += contactPole * (hand.raspTarget * (.65f + .35f * window) - hand.raspStep);
                hand.offset += hand.fretStep;
                if (std::abs(hand.offset) >= .5f)
                {
                    hand.offset -= std::copysign(1.f, hand.offset);
                    // Repeated taps share a bounded excitation envelope.
                    hand.tap = std::max(hand.tap, hand.scrape * (.86f + .26f * noise()));
                }
            }
            if (!--hand.travel) hand.offset = 0;
        }
        hand.rub += contactPole * (friction - hand.rub);
        hand.impact += contactPole * (hand.tap - hand.impact);
        hand.tap = decay(hand.tap, fretPole);
        if (hand.rub < 1.e-9f) hand.rub = 0;
        if (hand.impact < 1.e-9f) hand.impact = 0;
        if (hand.rub)
        {
            hand.rasp += hand.raspStep;
            if (hand.rasp >= 2.f) hand.rasp -= 2.f;
        }
        hand.active = hand.travel || hand.transfer || hand.rub || hand.impact || hand.tap;
    }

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
    Hand hand;
    std::array<float, fingerModes> shape {}, targets {};
    float fretEdge = 0, fretEdgePole = 0;
    float contactPole = 0, fretPole = 0, driveTouch = 0;
    std::array<Mode, 33> modesBank {};
    std::array<Resonance, 6> body {};
    float bite = 0, biteFall = 0;
    float powerInput = 0, powerRoot = 1, interstage = 0, interstagePole = 0;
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
