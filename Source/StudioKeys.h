#pragma once

#include "StudioControlSmoothing.h"
#include "StudioSaw.h"
#include <algorithm>
#include <array>
#include <cmath>

// Self-contained sample-clock models for the native and WebAssembly voices.
// All times below are in seconds. The host owns note release and hat choking.
namespace StudioKeys
{
class Voice
{
    enum Model { grand = 0, poly = 1, drums = 2, lead = 3 };
    static constexpr float turn = 6.28318530718f;

    static float clip(float x, float low, float high) noexcept
    {
        return x >= low ? (x <= high ? x : high) : low;
    }
    static float unit(float x) noexcept { return clip(x, 0.f, 1.f); }

    static float cosine(float phase) noexcept { return StudioSaw::cosine(phase); }
    static float advance(float& phase, float delta) noexcept
    {
        const float previous = phase;
        phase += delta;
        if (phase >= 1.f) phase -= 1.f;
        return previous;
    }
    static float decay(float& value, float coefficient) noexcept
    {
        if (value < 1.e-14f) value = 0.f;
        else value *= coefficient;
        return value;
    }
    // A linear passband avoids introducing harmonics of bright upper modes.
    float brightLimit(float value) const noexcept
    {
        float linear = value*(1.f-.06f*gain*gain);
        const float excess = std::abs(linear)-.58f;
        if (excess > 0.f)
            linear = std::copysign(.58f + excess/(1.f+8.f*excess),linear);
        return linear;
    }
    float pole(float seconds) const noexcept { return std::exp(-invRate / seconds); }

    // Xorshift32. A fresh strike has a reproducible seed, independent of the
    // number of voices or block size. No dependence on the host's PRNG.
    unsigned randomState = 1;
    float noise() noexcept
    {
        randomState ^= randomState << 13;
        randomState ^= randomState >> 17;
        randomState ^= randomState << 5;
        return float(randomState >> 8) * (1.f / 8388608.f) - 1.f;
    }

    // A trapezoidal state variable filter. Prewarp bounded below Nyquist.
    // tan(x) from a short continued fraction for 0 <= x <= .37*pi.
    struct Filter
    {
        float a = 0, b = 0, c = 0, qInv = 1, s1 = 0, s2 = 0, low = 0;
        void tune(float cyclesPerSample, float inverseQ) noexcept
        {
            const float x = .5f * turn * clip(cyclesPerSample, .00002f, .37f);
            const float z = x*x;
            const float g = x / (1.f - z / (3.f - z / (5.f - z / (7.f - z/9.f))));
            qInv = inverseQ;
            a = 1.f / (1.f + g * (g + inverseQ));
            b = g*a;
            c = g*b;
        }
        float band(float x) noexcept
        {
            const float difference = x - s2;
            const float v = a*s1 + b*difference;
            low = s2 + b*s1 + c*difference;
            s1 = 2.f*v - s1;
            s2 = 2.f*low - s2;
            return qInv*v;
        }
        void clearIfSpent() noexcept
        {
            if (std::abs(s1)+std::abs(s2) < 1.e-16f) s1 = s2 = low = 0.f;
        }
    } body, air, pianoPlate, pianoRim;

    // Ratios are relative to the key for piano, absolute Hz for a drumhead
    // or plate. Each mode has independent phase, damping and colour response.
    struct Mode
    {
        float phase, ratio, level, damping, tint;
    };
    static constexpr int maxModes = 20 + 2*4 + 2; // partials, unisons and soundboard
    Mode partials[maxModes] {};
    int count = 0;
    int model = grand;
    float invRate = 1.f / 48000.f, noteHz = 440, gain = 0;
    float attack = 1, attackPole = 0, burst = 1, burstPole = 0;
    float sweep = 1, sweepPole = 0, sweepDepth = 0;
    float colour = .5f, pressure = 0, modulation = 0, smoothing = 1;
    float pitchPhase = 0, driftPhase = 0;
    float impact = 0, wash = 0, washLevel = 0, washPole = 0;
    float roll = 0, rollPhase = 0, rollDepth = 0;
    enum class Contact : unsigned char { stick, wires, plate, beads, ridges, struckBar };
    Contact contact = Contact::stick;
    float oscillatorA = 0, oscillatorB = 0, oscillatorSub = 0;
    float detune = 0, brightness = 1, filterHz = 0, targetVelocity = 0;

    void add(float frequency, float amplitude, float seconds, float tint, float phase) noexcept
    {
        if (count < maxModes)
        {
            // The first oscillator sample reads the initial phase before
            // advance() wraps it. Include the unison offset in this wrap.
            partials[count++] = {phase - std::floor(phase), frequency, amplitude, pole(seconds), tint};
        }
    }
    // Mean of sin²(n*pi*x) from x=.12 to .18 along the speaking string.
    // A partial with a node near the felt, such as n=7, keeps ringing.
    // Repeat the first four weights for each unison string at compile time.
    static constexpr int receivingModes = 4;
    static constexpr auto felt = [] {
        constexpr float motion[] {
            .208f,.651f,.951f,.867f,.500f,.176f,.151f,.398f,.672f,.752f,
            .624f,.447f,.376f,.426f,.500f,.517f,.491f,.489f,.535f,.578f
        };
        std::array<std::array<float,maxModes>,3> table {};
        for (int strings=1; strings<=3; ++strings)
        {
            int n=0;
            for (int i=0; i<20; ++i)
                for (int j=0; j<(i<receivingModes ? strings : 1); ++j)
                    table[strings-1][n++] = motion[i];
        }
        return table;
    }();
    int contactLeft = 0;
    float contactScale = 0, feltDepth = 0, feltTarget = 0, feltLevel = 0;
    float depthAtContact() const noexcept
    {
        // Let the felt travel 7 ms before a rounded contact pulse.
        const float x = float(contactLeft)*contactScale;
        const float amount = unit(std::min((1.f-x)*5.f,x*1.25f));
        return amount*amount*(3.f-2.f*amount)*feltDepth*feltLevel;
    }

    float closing() noexcept
    {
        // Pedal changes alter pressure without restarting this clock.
        StudioControl::slew(feltDepth,feltTarget,smoothing);
        --contactLeft;
        return depthAtContact();
    }

    template<bool touching=false>
    float ring(float scale, float tone, float depth=0.f) noexcept
    {
        float sum = 0;
        for (int i = 0; i < count; ++i)
        {
            auto& m = partials[i];
            if (std::abs(m.level) < 1.e-10f) continue;
            const float delta = m.ratio * scale;
            // Fade partials over a band during a bend rather than folding them
            // back or switching them abruptly at a Nyquist crossing.
            if (delta < .48f)
            {
                const float limit = unit((.48f - delta)*16.f);
                float motion = m.level;
                if constexpr (touching)
                    if (i < count-2) motion *= 1.f - depth*felt[pianoStrings-1][i];
                sum += cosine(advance(m.phase, delta)) * motion * (1.f + m.tint*tone) * limit;
            }
            m.level *= m.damping;
        }
        return sum;
    }

    // The first four piano modes include all the unisons. Only the central
    // motion couples to the bridge. Deposit energy in that existing mode,
    // keeping its phase, damping, tuning and stereo placement intact.
    struct Coupling
    {
        float pending = 0.f, ringing = 0.f;
    };
    Coupling sympathetic[receivingModes] {};
    int pianoStrings = 1;
    unsigned coupled = 0;
    float transferRate = 0.f;

    void transfer() noexcept
    {
        for (int i = 0; i < receivingModes; ++i)
        {
            if (!(coupled & (1u << i))) continue;
            auto& energy = sympathetic[i];
            auto& mode = partials[i*pianoStrings];
            // The ringing amount follows the same pole as the actual mode.
            // This lets repeated strikes share a bounded excitation budget.
            const float feed = energy.pending*transferRate;
            energy.pending -= feed;
            energy.ringing = energy.ringing*mode.damping + feed;
            mode.level += feed;
            if (energy.pending < 1.e-10f) energy.pending = 0.f;
            if (energy.ringing < 1.e-9f && energy.pending == 0.f)
            {
                energy.ringing = 0.f;
                coupled &= ~(1u << i);
            }
        }
    }

    // Short, undamped string segments beyond the speaking length answer
    // the hammer through the bridge. Their frequencies are near, but do
    // not coincide with, the regular upper string modes. Their attack
    // follows the impact so they don't make a second key click.
    Mode duplex[3] {};
    float afterlength(float scale) noexcept
    {
        float sum = 0;
        for (auto& m : duplex)
        {
            if (m.level < 1.e-10f) continue;
            const float step = scale*m.ratio;
            if (step < .48f)
                sum += m.level*cosine(advance(m.phase,step))*unit((.48f-step)*16.f);
            m.level *= m.damping;
        }
        return sum;
    }

    void strikePiano(float v) noexcept
    {
        const float bass = 1.f / (1.f + noteHz*.009f);
        const float treble = unit(noteHz / 2600.f);
        const float hammer = .14f + .86f*v*v;
        // A harder strike briefly couples upper string modes into the
        // bridge. Taper both ends of the scale. The heavy bass hammer and
        // the light, already bright treble need less mid-register bite.
        const float touch = unit((v-.38f)/.62f);
        const float low = 84.f/noteHz, high = noteHz*.00135f;
        brightness = touch*touch*(3.f-2.f*touch)/(1.f+low*low+high*high);
        // Felt compresses on a hard strike. The short contact sound, the
        // initial bright string motion and the held string decay separately.
        attackPole = pole((.00052f + .0015f*bass + .00083f*(1.f-hammer))*(1.f-.23f*brightness));
        burstPole = pole((.014f + .008f*bass + .005f*(1.f-v))*(1.f-.16f*brightness));
        sweepPole = pole(.073f + .039f*bass);
        sweepDepth = .13f + .99f*hammer + .31f*brightness;
        impact = (.104f + .125f*hammer + .06f*brightness)/std::sqrt(48000.f*invRate);
        // Fixed soundboard response. A broad low-mid dip and a brighter
        // bridge band colour different partials as the player changes keys.
        body.tune(518.f*invRate,.52f);
        air.tune(2340.f*invRate,.77f);
        // The felt impulse also reaches the frame through the action.
        // These modes stay fixed when the pitched strings change register.
        pianoPlate.tune(186.f*invRate,.087f);
        pianoRim.tune(1280.f*invRate,.071f);
        gain = v*(.46f + .54f*v);
        // Stiff strings stretch the upper modes; n=1 stays exactly on pitch.
        // The strike position leaves a dip around partial eight. Small changes
        // affect the excitation, while the tuning remains fixed across strikes.
        const float stiff = .00024f + .009f*treble*treble + .00026f*bass*bass;
        const float point = .134f + .005f*noise() + .012f*treble;
        // The lower register rings longer after the initial impact. Above middle
        // C the hammer felt progressively absorbs the high string modes.
        const float life = 2.76f / (1.f + noteHz*.00141f);
        const float registerLift = unit((noteHz-155.f)/375.f);
        const float feltWidth = .22f + 1.5f*registerLift + .42f*(1.f-v);
        const float spread = .00124f / (1.f + noteHz*.00107f);
        pianoStrings = noteHz < 56.f ? 1 : (noteHz < 115.f ? 2 : 3);
        transferRate = 1.f-pole(.011f+.006f*bass);
        const int harmonics = noteHz < 155.f ? 20 : (noteHz < 530.f ? 15 : 10);
        for (int k = 1; k <= harmonics; ++k)
        {
            const float n = float(k);
            const float ratio = n * std::sqrt(1.f + stiff*(n*n-1.f));
            const float frequency = noteHz*ratio;
            const float shape = std::sin(.5f*turn*n*point) / (.5f*turn*n*point);
            const float rolloff = (n-1.f) / (1.15f + hammer*6.7f + 3.f*bass);
            const float bridge = frequency / (frequency + 52.f);
            // Let the bridge carry the middle string modes beyond the
            // first tap. Keep the hammer notch and the four unison groups.
            const float crown = unit((n-5.f)/6.f)*brightness;
            const float ridge = k > 4 ? unit((11.f-n)*.2f)*(.25f+.75f*brightness) : 0.f;
            // The first four partials lose different amounts to the felt
            // and bridge. Let the upper register keep a clear fundamental
            // as velocity changes, without suppressing the attack band.
            const float lowModes = 1.f/(1.f+feltWidth*(n-1.f)*(.67f+.34f*(1.f-v)));
            const float loss = lowModes + brightness*unit((n-1.f)*.32f)*(.65f-.36f*registerLift);
            // Two bridge modes pass nearby partials more strongly than
            // their neighbours. Tune in absolute Hz rather than by key.
            const auto mode = [frequency](float centre,float width) {
                const float d=(frequency-centre)/width;
                return 1.f/(1.f+d*d);
            };
            const float coupling = 1.f-.27f*mode(895.f,150.f)+.28f*mode(1170.f,110.f)-.31f*mode(1570.f,190.f)
                                     + .84f*mode(2720.f,250.f);
            const float amplitude = .365f*coupling*bridge*shape*loss*(1.f+.19f*ridge+3.05f*crown)
                                  / (1.f + rolloff*rolloff)
                                  / (1.f + (.22f + .24f*(1.f-v))*(n-1.f));
            const float lifetime = life*(1.f+.21f*ridge+.7f*crown)
                                 / (1.f + .23f*(n-1.f) + frequency*.00032f);
            const float tint = (1.12f+.4f*brightness)*(1.f - 1.f/n);
            // Vary the phase of the transverse modes as the hammer rebounds.
            // Start the low partials together but disperse the upper ones.
            const float phase = .75f + noise()*(.022f+.31f*unit((n-1.f)*.32f));
            // The common motion loses energy to the bridge first. The residual
            // unison motion beats slowly and survives the initial bright attack.
            if (k <= receivingModes && pianoStrings > 1)
            {
                add(ratio, .60f*amplitude, lifetime*(.41f-.023f*(n-1.f)), tint, phase);
                add(ratio*(1.f-spread), (pianoStrings == 2 ? .40f : .235f)*amplitude, lifetime*1.17f, tint, phase+.043f);
                if (pianoStrings == 3)
                    add(ratio*(1.f+spread*.83f), .165f*amplitude, lifetime*1.33f, tint, phase-.031f);
            }
            else add(ratio, amplitude, lifetime*(k <= 3 ? 1.f : 3.63f/n), tint, phase);
        }
        // Shorter afterlengths at the treble end are less prominent.
        const float band = unit((noteHz-68.f)*.012f)*unit((1750.f-noteHz)*.0011f);
        const float voice = band*(.008f+.01f*v+.012f*brightness);
        for (int j=0; j<3; ++j)
        {
            const float ratio = (j==0 ? 2.011f : j==1 ? 4.028f : 5.957f) + .003f*noise();
            const float time = (.79f-.14f*j)/(1.f+.00065f*noteHz);
            duplex[j] = {.5f+.45f*noise(),ratio,voice*(1.f-.22f*j),pole(time),0.f};
        }
        // A low soundboard impulse below the pitched string group.
        add(111.f/noteHz, (.143f+.042f*hammer)*(1.f-treble), .048f, -.25f, .78f);
        add(285.f/noteHz, .085f+.040f*hammer, .022f, 0.f, .67f);
    }

    float piano(float hz) noexcept
    {
        const float contact = decay(attack,attackPole);
        const float knock = impact*decay(burst,burstPole)*noise();
        const float edge = sweepDepth*decay(sweep,sweepPole);
        const float tone = colour-.5f + pressure*.28f + edge;
        const float travel = hz*invRate*(1.f + .0012f*edge*edge);
        const float strings = (contactLeft ? ring<true>(travel,tone,closing()) : ring(travel,tone))
                            + (1.f-burst)*afterlength(travel);
        if (coupled) transfer();
        // Very high keys can exhaust every string while the pedal is
        // still down. Retire each spent filter before it reaches denormals.
        if (strings == 0.f && burst == 0.f)
        {
            body.clearIfSpent();
            air.clearIfSpent();
        }
        // The frame can go quiet several seconds before the strings.
        if (burst == 0.f && contact == 0.f)
        {
            pianoPlate.clearIfSpent();
            pianoRim.clearIfSpent();
        }
        // A single rounded force pulse drives the board during contact.
        // Keep the string path running through both bands after the tap.
        const float pulse = (.30f+.83f*brightness*contact)*contact*(1.f-contact);
        const float wood = body.band(pulse+knock-.19f*strings);
        const float bridge = air.band((.62f+colour)*knock+(.13f+.17f*edge)*strings);
        const float tap = brightness*contact*(1.26f*wood+1.12f*bridge);
        // Motion reaches the board after the first hammer contact. Allow
        // the percussive knock to lead the slower build of string energy.
        const float bloom = 1.f-.91f*contact;
        // Only the hammer drives these longer-lived frame modes. A brief
        // contact of the dampers must not imprint a second ringing tail
        // on the plate when the pedal is caught again.
        const float frame = pianoPlate.band(2.3f*pulse+3.2f*knock)
                          - pianoRim.band(2.6f*knock);
        return gain*(1.f-contact)*(bloom*strings + wood + bridge + tap + frame);
    }

    // The normalized band-pass has white-noise power gain qInv*b. Match the
    // 48 kHz excitation at other rates. Once tuned, qInv is the output trim
    // only, so this leaves the filter poles alone and costs nothing per sample.
    void drumBand(Filter& filter, float hz, float inverseQ) noexcept
    {
        Filter reference;
        reference.tune(hz/48000.f,inverseQ);
        filter.tune(hz*invRate,inverseQ);
        filter.qInv *= std::sqrt(reference.b/filter.b);
    }

    // Membrane and cavity modes share a short tension drop, but have individual
    // damping. A small change in impact position redistributes the energy
    // between modes without retuning the shell or moving the note onset.
    enum class Shell { kick, tom, snare, tightSnare, hand };
    void skin(Shell shell, float hz, float tail, float strength, float v) noexcept
    {
        const bool bass = shell == Shell::kick;
        const float centre = hz*(1.f + noise()*.002f);
        const float position = noise();
        const float edge = .83f + (shell == Shell::tom ? .55f : .32f)*position;
        const float hard = v*v;
        const float overtones = strength*(.59f + .51f*v);
        sweepDepth = bass ? .68f + .72f*v : .046f + .143f*hard;
        sweepPole = pole((bass ? .013f : .018f)*(1.f + .095f*position));
        tail *= (.88f + .14f*v + .03f*noise());
        add(centre,        strength,                      tail,      -.14f,.75f);
        add(centre*1.538f, overtones*.38f*edge,           tail*.57f, .24f,.77f);
        add(centre*1.982f, overtones*(.22f-.07f*position),tail*.40f, .36f,.65f);
        add(centre*2.31f,  overtones*.19f,                tail*.31f, .48f,.41f+.08f*position);
        add(centre*2.68f,  overtones*.11f*edge,           tail*.28f, .55f,.52f);
        add(centre*3.604f, overtones*.08f,                tail*.19f, .64f,.32f-.08f*position);
        if (shell == Shell::tom)
        {
            // Off-centre hits favour the upper ring over the low coupled mode.
            // The stick sound follows head size and hardness independently.
            add(centre*1.59f,overtones*.24f*edge,tail*.48f,.25f,.45f+.16f*position);
            add(centre*4.18f,overtones*.18f*edge,tail*.23f,.54f,.64f-.11f*position);
            impact = (.19f+.245f*v)*(1.f+.14f*position);
            burstPole = pole(.0082f-.0023f*v);
            drumBand(body,540.f+hz*3.7f+315.f*v,.69f);
            drumBand(air,2350.f+1810.f*v+350.f*position,.80f);
        }
        else if (shell == Shell::snare || shell == Shell::tightSnare)
        {
            contact = Contact::wires;
            // A ghost stroke still engages the wires, but excites much less
            // rim and has a shorter buzz. Keep the transition continuous.
            const float tight = shell == Shell::tightSnare ? .66f : 1.f;
            add(centre*4.24f, .074f*v*edge, .028f, .54f, .62f);
            add(centre*5.81f, .044f*v, .032f, .63f, .37f);
            add(1528.f, .092f*hard*edge, .016f, .64f, .81f);
            add(2981.f, .071f*hard, .008f, .73f, .26f+.12f*position);
            washLevel = .445f + .20f*v;
            washPole = pole((.047f+.056f*v)*tight*(1.f+.055f*position));
            impact = (.17f+.32f*hard)*(1.f-.14f*position);
            burstPole = pole(.0044f-.0016f*v);
            drumBand(body,1380.f+1050.f*v+120.f*position,.78f);
            drumBand(air,3490.f+2460.f*v,1.02f);
        }
    }

    void crossStick(float v) noexcept
    {
        // Wood against the rim, with a damped head under the resting hand.
        const float offset = noise();
        const float wood = 1.f+.18f*offset;
        add(376.f,.079f,.016f,-.2f,.73f);
        add(1032.f,.17f*wood,.021f,.1f,.78f);
        add(1633.f,.158f*(1.f-.22f*offset),.033f,.19f,.70f+.12f*offset);
        add(2470.f,.129f*v*wood,.017f,.43f,.43f-.07f*offset);
        add(3884.f,.09f*v,.010f,.55f,.73f);
        add(5310.f,.063f*v*v,.006f,.68f,.25f);
        impact = .17f+.28f*v;
        burstPole = pole(.0028f+.0005f*offset);
        drumBand(body,1290.f+410.f*v,.57f);
        drumBand(air,4680.f+280.f*offset,.78f);
    }

    void plate(int note, float v) noexcept
    {
        contact = Contact::plate;
        const bool edge = note == 22 || note == 26;
        const bool open = note == 26 || note == 46;
        const bool pedal = note == 44;
        const bool hat = edge || open || pedal || note == 42;
        const bool ride = note == 51 || note == 53 || note == 59;
        const bool bell = note == 53;
        const bool splash = note == 55;
        const bool china = note == 52;
        const float band = hat ? 3600.f : (ride ? 1700.f : 1120.f);
        const float size = note == 57 ? .84f : (china ? .75f : (splash ? 1.5f : (note == 59 ? .89f : 1.f)));
        const float position = noise();
        const float hard = v*v;
        const float time = hat ? (open ? .288f : (pedal ? .038f : .033f))
                               : (ride ? .73f : splash ? .39f : china ? .52f : .68f);
        const float life = time*(.88f+.14f*v+.042f*position)*(edge ? 1.19f : 1.f);
        // Neighbouring split modes beat at different rates. The plate keeps
        // its resonances across strikes, while the impact site changes their
        // relative strength. A hard strike spreads energy further up the band.
        struct Pair { float ratio, splitHz; };
        constexpr Pair bands[] = {
            {.49f,0}, {.707f,6.1f}, {.912f,0}, {1.016f,0},
            {1.152f,-10.7f}, {1.331f,0}, {1.457f,0}, {1.714f,17.2f},
            {1.815f,0}, {2.06f,-27.4f}, {2.293f,0}, {2.512f,0},
            {2.949f,0}, {3.367f,0}, {4.181f,0}, {5.231f,0}
        };
        const float strength = (hat ? .025f : .03f)*(bell ? .43f : 1.f);
        for (const auto& pair : bands)
        {
            const float frequency = band*pair.ratio*size;
            const float upper = unit(frequency*.00016f);
            const float level = strength*(.9f+.43f*noise())*(1.f+upper*(.84f*v-.61f));
            const float tail = life/(.84f + frequency*.000103f);
            add(frequency,level,tail,upper*.79f,.5f+.49f*noise());
            if (pair.splitHz != 0.f)
            {
                const float neighbour = level*(.7f+.24f*noise());
                add(frequency+pair.splitHz*size,neighbour,tail*.86f,.42f,.5f+.49f*noise());
            }
        }
        // The near-field stick sound and the broad wash are separate. A foot
        // close has no wooden attack. An edge hit is less point-like than a tip.
        if (ride)
        {
            const float ping = (bell ? .149f : .074f)*(1.f+.15f*position);
            add(942.f*size, ping, life*.84f, -.22f, .82f-.06f*position);
            add(949.6f*size, ping*.39f, life*.66f, .12f, .53f+.19f*position);
            add(1917.f*size, (bell ? .126f : .056f)*(.72f+.34f*v), life*.65f, .20f, .62f);
            add(3091.f*size, .058f*(1.f-.22f*position), .102f, .44f, .77f);
        }
        else if (hat && !edge && !pedal)
            add(5870.f,.062f*(.58f+.52f*v),.006f,.59f,.76f);
        const float stick = pedal ? 0.f : edge ? .19f : ride ? .38f : hat ? .29f : .24f;
        impact = stick*(.61f+.52f*v)*(1.f-.115f*position);
        const float washScale = hat ? (pedal ? .42f : edge ? .57f : .46f)
                                   : ride ? (bell ? .124f : .287f) : .604f;
        washLevel = washScale*(.54f+.52f*v);
        washPole = pole(life*.75f);
        burstPole = pole(hat ? .0045f : .008f);
        attackPole = pole(pedal ? .00091f : (hat || ride ? .00032f : .0016f));
        sweepPole = pole(life*(.16f+.18f*hard));
        const float bow = hat ? (pedal ? 3140.f : edge ? 3850.f : 5020.f) : 2720.f;
        const float airHz = hat ? (edge ? 8650.f : 9900.f) : china ? 8950.f : 6800.f;
        drumBand(body,bow*size*(.78f+.25f*v+.035f*position),china ? 1.13f : .72f);
        drumBand(air,airHz*size*(.74f+.30f*hard),.88f);
    }

    // One bounded train of impacts excites two resonances. Loose seeds
    // leave longer gaps than a steel bead chain. A scraper, by contrast,
    // crosses roughly evenly spaced ridges and slows as the stroke ends.
    static constexpr int ticksPerSample = 32;
    void shaker(int n, float v) noexcept
    {
        const bool scrape = n == 73 || n == 74;
        contact = scrape || n == 58 ? Contact::ridges : Contact::beads;
        const float force = .69f+.38f*v;
        if (n == 54) // A frame hit starts pairs of small jingles.
        {
            roll = 230.f*force;
            washLevel = .92f;
            washPole = pole(.102f);
            burstPole = pole(.0032f);
            drumBand(body,1560.f,.67f);
            drumBand(air,6240.f*force,.65f);
            add(333.f,.109f,.032f,-.3f,.74f);
            constexpr float jingles[] = {2680.f,3710.f,4740.f,6310.f};
            for (float hz : jingles)
            {
                add(hz,.060f,.111f,.39f,.5f+.45f*noise());
                const float adjacent = hz+34.f+12.f*noise();
                add(adjacent,.050f,.09f,.48f,.5f+.45f*noise());
            }
        }
        else if (n == 58) // Ball, spring and rattling chamber.
        {
            // Round only once before quantizing to contacts per second.
            // A fused float multiply-add can otherwise cross a half-Hz boundary.
            roll = float(57.0+3.0*double(noise()));
            washLevel = 1.16f;
            washPole = pole(.17f);
            burstPole = pole(.0038f);
            drumBand(body,1160.f,.32f);
            drumBand(air,3890.f,.66f);
            add(648.f,.143f,.029f,-.31f,.72f);
            add(1286.f,.086f,.017f,.31f,.62f);
        }
        else if (scrape)
        {
            const bool shortStroke = n == 73;
            roll = (shortStroke ? 158.f : 88.f)*force;
            washLevel = 1.84f;
            washPole = pole(shortStroke ? .069f : .222f);
            burstPole = pole(shortStroke ? .0016f : .0023f);
            drumBand(body,1360.f,.37f);
            drumBand(air,3610.f*force,.42f);
        }
        else
        {
            const bool seeds = n == 70;
            roll = (seeds ? 457.f : 1310.f)*force;
            washLevel = seeds ? 1.32f : 1.04f;
            washPole = pole(seeds ? .075f : .047f);
            burstPole = pole(seeds ? .00143f : .00063f);
            attackPole = pole(seeds ? .011f : .002f);
            impact = .035f;
            drumBand(body,seeds ? 2130.f : 4190.f,.49f);
            drumBand(air,(seeds ? 4960.f : 9040.f)*force,seeds ? .74f : 1.12f);
        }
        // Keep time in 1/32-sample ticks. A rounded floating-point crossing
        // could otherwise consume the next random value on a different
        // frame in native and WASM builds, changing the rest of the hit.
        roll = float(int(1.f/invRate+.5f)*ticksPerSample / int(roll+.5f));
    }

    float collision() noexcept
    {
        rollPhase -= float(ticksPerSample);
        if (rollPhase <= 0.f)
        {
            const bool scrape = contact == Contact::ridges;
            const int period = int(roll);
            rollDepth = .82f+.18f*noise();
            // Centered low bits supply independent spacing jitter, about
            // ±8% for ridges or ±71% for loose beads. Limit period growth
            // so integer multiplications stay bounded through a long tail.
            const int jitter = int(randomState & 255u)-128;
            rollPhase += float(period + period*jitter/(scrape ? 1680 : 180));
            // At 8 kHz a fast cabasa can start below 256 ticks. Keep
            // decelerating by at least one tick on every contact.
            const int increase = std::max(1,period/(scrape ? 38 : 256));
            roll = float(std::min(1<<20,period+increase));
        }
        return .028f+decay(rollDepth,burstPole);
    }

    void struck(int n, float v) noexcept
    {
        contact = Contact::struckBar;
        const float position = noise();
        const float edge = (.54f+.55f*v)*(1.f+.15f*position);
        if (n == 75) // Claves. A free bar with brief upper bending modes.
        {
            impact = .54f*edge;
            burstPole = pole(.00177f);
            add(2320.f,.322f,.023f,-.14f,.74f);
            add(2870.f,.14f,.0065f,.14f,.65f);
            add(6390.f,.19f*edge,.009f,.61f,.55f);
            add(12450.f,.083f*edge,.0041f,.71f,.81f);
        }
        else if (n == 76 || n == 77) // The hollow block has a short cavity knock.
        {
            const float root = n == 76 ? 892.f : 646.f;
            impact = .47f*edge;
            burstPole = pole(.0032f);
            drumBand(body,root*.81f,.28f);
            add(root*.73f,.123f,.012f,-.26f,.59f);
            add(root,.293f,n == 76 ? .032f : .042f,-.12f,.76f);
            add(root*1.42f,.141f,.015f,.19f,.89f);
            add(root*2.31f,.125f*edge,.013f,.47f,.64f);
            add(root*3.96f,.094f*edge,.0058f,.54f,.23f);
        }
        else if (n == 80 || n == 81)
        {
            // A muted triangle keeps the stick attack and loses the long
            // beating pairs. The open triangle has no harmonic ladder.
            const float life = n == 81 ? .466f : .028f;
            burstPole = pole(.0022f);
            impact = .42f*edge;
            add(1630.f,.072f,life*.51f,-.35f,.68f);
            add(2760.f,.126f,life,.03f,.72f);
            add(2767.f,.079f,life*.80f,.15f,.53f+.18f*position);
            add(4180.f,.104f,life*.89f,.25f,.78f);
            add(5740.f,.084f*edge,life*.84f,.40f,.21f);
            add(5753.f,.071f*edge,life*.66f,.42f,.63f);
            add(7080.f,.103f*edge,life*.58f,.5f,.88f);
            add(8290.f,.092f*edge,life*.41f,.58f,.65f);
            add(10120.f,.065f*edge,life*.24f,.61f,.45f);
        }
        else
        {
            const bool cow = n == 56;
            const float root = cow ? 562.f : n == 67 ? 947.f : 728.f;
            const float life = cow ? .119f : .178f;
            impact = .48f*edge;
            burstPole = pole(.0036f);
            add(root,.211f,life,-.24f,.78f);
            add(root*(cow ? 1.5f : 1.746f),.155f,life*.84f,.15f,.73f);
            add(root*(cow ? 2.34f : 2.61f),.117f*edge,life*.58f,.32f,.43f);
            add(root*(cow ? 3.73f : 3.19f),.119f*edge,life*.46f,.49f,.63f);
            add(root*(cow ? 5.38f : 4.14f),.108f*edge,.039f,.61f,.16f);
            add(root*(cow ? 6.21f : 5.72f),.074f*edge,.023f,.66f,.52f);
        }
    }

    void percussion(int n, float v) noexcept
    {
        if (n == 54 || n == 58 || n == 69 || n == 70 || n == 73 || n == 74)
            return shaker(n,v);
        drumBand(body,1170.f+960.f*v,.84f);
        drumBand(air,3150.f+1700.f*v,1.13f);
        if (n >= 60 && n <= 66)
        {
            constexpr float pitch[] = {453,352,277,218,169,301,239};
            skin(Shell::hand,pitch[n-60],n == 62 ? .033f : .119f,.28f,v);
            if (n >= 65) add(n == 65 ? 882.f : 712.f, .13f, .16f, .4f, .29f);
            return;
        }
        if (n == 71 || n == 72 || n == 78 || n == 79)
        {
            const bool whistle = n <= 72;
            const bool shortNote = n == 71 || n == 78;
            attackPole = pole(.009f);
            sweepDepth = whistle ? -.14f : .48f;
            sweepPole = pole(.047f);
            const float root = whistle ? 2150.f : (shortNote ? 660.f : 410.f);
            const float time = shortNote ? .057f : .22f;
            add(root, .33f,time,0,.75f);
            add(root*1.987f, .11f,time*.68f,.55f,.69f);
            return;
        }
        if (n == 56 || n == 67 || n == 68 || (n >= 75 && n <= 77) || n == 80 || n == 81)
            return struck(n,v);
        // Preserve the established fallback for unmapped MIDI inputs.
        add(1650.f,.245f,.035f,0.f,.78f);
        add(1650.f*1.746f,.14f,.035f*.92f,.3f,.73f);
        add(1650.f*2.37f,.081f,.035f*.66f,.52f,.57f);
        add(1650.f*3.465f,.046f,.035f*.25f,.6f,.16f);
    }

    void strikeDrum(int n, float v) noexcept
    {
        gain = v*(.67f+.33f*v);
        attackPole = pole(.00021f);
        burstPole = pole(.0058f);
        sweepPole = pole(.011f);
        washPole = pole(.05f);
        impact = .15f + .24f*v;
        if (n == 35 || n == 36)
        {
            const bool felt = n == 35;
            skin(Shell::kick,felt ? 49.f : 56.f,felt ? .175f : .127f,.395f,v);
            burstPole = pole(felt ? .0048f : .0036f);
            impact = (felt ? .096f+.115f*v : .124f+.214f*v)*(1.f+.11f*noise());
            drumBand(body,felt ? 810.f+520.f*v : 1340.f+950.f*v,.82f);
            drumBand(air,felt ? 2130.f+930.f*v : 2950.f+1720.f*v,1.1f);
        }
        else if (n == 37)
            crossStick(v);
        else if (n == 38 || n == 40)
        {
            skin(n == 38 ? Shell::snare : Shell::tightSnare,
                 n == 38 ? 184.f : 217.f, .072f+.031f*v, .235f+.056f*v, v);
            if (n == 40)
                add(754.f,.088f,.054f,.58f,.62f);
        }
        else if (n == 39)
        {
            // A short group of hand impacts followed by the diffuse tail.
            roll = 83.f;
            rollDepth = .97f;
            washLevel = .89f;
            washPole = pole(.084f);
            drumBand(body,1110.f,.84f);
            drumBand(air,2400.f,1.2f);
        }
        else if (n == 41 || n == 43 || n == 45 || n == 47 || n == 48 || n == 50)
        {
            const float tom = n == 41 ? 81.f : n == 43 ? 99.f : n == 45 ? 116.f :
                              n == 47 ? 137.f : n == 48 ? 162.f : 194.f;
            skin(Shell::tom,tom,.228f,.327f,v);
        }
        else if (n == 22 || n == 26 || n == 42 || n == 44 || n == 46 || n == 49 || n == 51 || n == 52 ||
                 n == 53 || n == 55 || n == 57 || n == 59)
            plate(n,v);
        else
            percussion(n,v);
        wash = washLevel;
    }

    float drum(float hz) noexcept
    {
        const float charge = decay(sweep,sweepPole);
        const float tension = 1.f + sweepDepth*charge;
        const float modes = ring(hz/noteHz*invRate*tension,colour-.5f);
        const float level = gain*(1.f-decay(attack,attackPole));
        const float strike = decay(burst,burstPole);
        const float rattle = decay(wash,washPole);
        // Both excitation envelopes stay at zero until the next strike resets
        // all state. A ringing tom needs no more noise or filter updates.
        if (strike == 0.f && rattle == 0.f) return level*modes;
        const bool particles = contact == Contact::beads || contact == Contact::ridges;
        const float excitation = particles ? collision() : 1.f;
        const float thud = body.band(noise()*excitation);
        const float fizz = air.band(noise()*excitation);
        float pulse = 1.f;
        const float brightnessGain = .46f + colour*.84f + .21f*pressure;
        float texture = .87f*thud + brightnessGain*fizz;
        if (contact == Contact::plate)
        {
            // High-frequency wash becomes less prominent as the plate settles.
            texture = .67f*thud + brightnessGain*fizz*(.49f+.60f*charge);
        }
        else if (contact == Contact::wires)
        {
            // The lower head starts moving just after the stick hits. Its
            // changing displacement shapes the buzz until the head settles.
            pulse = (1.f-.86f*strike)*(1.f+clip(modes*1.45f,-.56f,.56f));
        }
        else if (!particles && roll > 0.f)
        {
            const float train = .5f + .5f*cosine(advance(rollPhase, roll*invRate));
            pulse -= rollDepth*(1.f - train*train);
        }
        const float signal = modes + strike*impact*(thud+.56f*brightnessGain*fizz) + rattle*texture*pulse;
        return level*signal;
    }

    void startSynth(float v) noexcept
    {
        const bool solo = model == lead;
        gain = targetVelocity = v;
        // Vary envelope timing and filter trim independently of oscillator
        // tuning. The voice remains repeatable across offline render passes.
        attackPole = pole((solo ? .0023f : .012f)*(1.f+.085f*noise()));
        burstPole = pole((solo ? .124f : .49f)*(1.f+.1f*noise()));
        detune = (solo ? .0016f : .0033f) + .00039f*noise();
        oscillatorA = .16f+.09f*noise();
        oscillatorB = .41f+.15f*noise();
        oscillatorSub = .72f+.04f*noise();
        brightness = .96f+.08f*noise();
        // Independent filter attack. A short edge on the lead precedes
        // full level. On the poly, let the chord open after the onset.
        sweepPole = pole((solo ? .00085f : .044f)*(1.f+.11f*noise()));
        filterHz = noteHz;
    }

    float synth(float hz) noexcept
    {
        const bool solo = model == lead;
        // Glide connects to the next touch without a new VCA or VCF
        // attack. Keep this sample unchanged at the control boundary.
        const float v = gain;
        StudioControl::slew(gain,targetVelocity,(solo ? .25f : .14f)*smoothing);
        const float env = 1.f-decay(attack,attackPole);
        const float sweepLevel = decay(burst,burstPole);
        const float contour = (1.f-decay(sweep,sweepPole))*sweepLevel;
        const float drift = cosine(advance(driftPhase,(solo ? .36f : .18f)*invRate));
        const float step = clip(hz*invRate,.000001f,.42f);
        const float stepA = step*(1.f-.38f*detune);
        const float stepB = step*(1.f+.62f*detune+drift*.00024f);
        const float a = StudioSaw::saw(advance(oscillatorA,stepA),stepA);
        const float bPhase = advance(oscillatorB,stepB);
        const float b = StudioSaw::saw(bPhase,stepB);
        float opposite = bPhase + .48f + drift*(solo ? .074f : .117f)
                       + .038f*pressure + (solo ? .087f*v*contour : 0.f);
        if (opposite >= 1.f) opposite -= 1.f;
        const float pulse = .5f*(b-StudioSaw::saw(opposite,stepB));
        // B and the pulse share a phase. Together they used to cancel A
        // on a slow beat, leaving the octave below stronger than the root.
        // Keep the lead centred and let the poly pair beat more freely.
        const float sub = cosine(advance(oscillatorSub, step*.5f))*unit((hz-45.f)/41.f);
        const float shape = solo ? .494f*a+.104f*b+.152f*pulse+.121f*sub
                                 : .454f*a+.152f*b+.164f*pulse+.063f*sub;
        const float base = (solo ? 670.f : 420.f) + 2.2f*hz;
        const float target = (.42f + 1.16f*colour + .88f*pressure)*brightness*(.5f+.5f*v)
                           * (base + (solo ? 4100.f+2700.f*v : 3850.f)*contour);
        filterHz += smoothing*(std::max(.88f*hz,target)-filterHz);
        body.tune(filterHz*invRate,solo ? .85f-.09f*pressure : 1.03f+.065f*drift);
        body.band(shape);
        const float level = (.77f+.23f*sweepLevel)*(.9f+.17f*pressure);
        const float envelope = v*(.76f+.24f*v)*env*level;
        if (!solo)
        {
            // Both oscillators pass through matched filters. Vary the
            // balance in opposite directions without moving the sub.
            air.a = body.a; air.b = body.b; air.c = body.c;
            air.band(.100f*a-.089f*b-.068f*pulse);
            spread = envelope*air.low*unit((hz-51.f)/72.f);
        }
        return envelope*body.low;
    }

    float spread = 0;

public:
    float side() const noexcept { return spread; }

    void setFelt(int pedal) noexcept
    {
        if (pedal >= 64 && contactLeft)
        {
            // Re-pedalling catches the current spectrum. Keep the motion
            // that survived contact instead of brightening the string again.
            const float loss = depthAtContact();
            const auto& weights = felt[pianoStrings-1];
            for (int i=0; i<count-2; ++i)
                if (std::abs(partials[i].level) >= 1.e-10f)
                    partials[i].level *= 1.f - loss*weights[i];
            if (coupled)
                for (int i=0; i<receivingModes; ++i)
                    sympathetic[i].ringing *= 1.f - loss*weights[i*pianoStrings];
            contactLeft = 0;
        }
        const float rest = unit(1.f - pedal/64.f);
        feltTarget = rest*(.5f+.5f*rest);
    }

    // Only key or pedal releases can start contact. Draw from the moving
    // strings, never add a release sample or excite the board from silence.
    void landFelt(int pedal, float remaining, float releaseMs) noexcept
    {
        setFelt(pedal);
        if (contactLeft || noteHz >= 1200.f) return;
        float motion = 0;
        for (int i=0; i<count-2; ++i) motion += std::abs(partials[i].level);
        const float strength = unit(2.f*gain*motion*remaining);
        if (strength < 1.e-5f) return;
        // Taper out below the undamped treble. Soften at long releases
        // so the dispersing pulse cannot outpace the ordinary fade.
        const float damped = unit((1200.f-noteHz)*.0025f);
        feltLevel = (.05f+.20f*strength)*damped*(320.f/std::max(320.f,releaseMs));
        feltDepth = feltTarget;
        contactScale = invRate/.072f;
        contactLeft = int(.079f/invRate+.5f);
    }
    // Call only at a fresh hammer strike while this key's damper is open.
    // Each list is sorted. The comparison visits at most 4+8 modes and
    // excludes soundboard poles, unison copies and ultrasonic harmonics.
    void resonate(const Voice& hammer, float openHz, float struckHz) noexcept
    {
        if (model != grand || hammer.model != grand || this == &hammer ||
            !(gain > 0.f && hammer.gain > 0.f && openHz > 0.f && struckHz > 0.f)) return;
        if (std::abs(openHz-struckHz) < .02f*openHz) return;
        const float ceiling = std::min(6000.f,.4f/invRate);
        int i = 0, j = 0;
        while (i < receivingModes && j < 8)
        {
            const float target = openHz*partials[i*pianoStrings].ratio;
            const int index = j + std::min(j,receivingModes)*(hammer.pianoStrings-1);
            const auto& source = hammer.partials[index];
            const float input = struckHz*source.ratio;
            if (target > ceiling || input > ceiling) break;
            const float width = .17f+.006f*target;
            if (input < target-width) { ++j; continue; }
            if (target < input-width) { ++i; continue; }

            // The transfer falls away continuously with mistuning and is
            // strongest in the middle register. Scale with hammer motion,
            // independently of how softly the receiving key was opened.
            const float error = (input-target)/width;
            const float match = unit(1.f-error*error);
            const float bridge = target / ((target+64.f)*(1.f+.00047f*target));
            const float drive = .049f*std::abs(source.level)*hammer.gain*bridge*match*match;
            auto& energy = sympathetic[i];
            const float scale = 1.f / ((1.f+.36f*i)*std::max(.003f,gain));
            const float available = .008f*scale-energy.pending-energy.ringing;
            if (available > 0.f && drive > 0.f)
            {
                energy.pending += std::min(available,drive*scale);
                coupled |= 1u << i;
            }
            ++i;
            ++j;
        }
    }

    void connect(float velocity) noexcept
    {
        if (model == poly || model == lead) targetVelocity = unit(velocity);
    }

    void start(int selected, float sampleRate, float hz, float velocity, unsigned seed) noexcept
    {
        *this = Voice{};
        model = selected;
        const float rate = clip(sampleRate, 8000.f, 768000.f);
        invRate = 1.f/rate;
        noteHz = clip(hz,1.f,rate*.48f);
        const float v = unit(velocity);
        randomState = seed*747796405u + 2891336453u;
        if (!randomState) randomState = 1;
        pitchPhase = .5f + .49f*noise();
        driftPhase = .5f + .49f*noise();
        smoothing = 1.f - pole(.003f);
        switch (model)
        {
            case grand: strikePiano(v); break;
            case drums: strikeDrum(int(std::round(69.f+12.f*std::log2(noteHz/440.f))),v); break;
            case poly: case lead: startSynth(v); break;
            default: break;
        }
    }

    float next(float hz, float force, float tone, float vibrato) noexcept
    {
        StudioControl::slew(pressure,unit(force),smoothing);
        StudioControl::slew(colour,unit(tone),smoothing);
        StudioControl::slew(modulation,unit(vibrato),smoothing);
        const float motion = cosine(advance(pitchPhase,5.46f*invRate));
        const float frequency = clip(hz,1.f,.48f/invRate)*(1.f + motion*modulation*.018f);
        float value = 0.f;
        switch (model)
        {
            case grand: value = piano(frequency); break;
            case drums:
                value = drum(frequency);
                if (contact == Contact::struckBar || contact == Contact::beads || contact == Contact::ridges)
                    return brightLimit(value);
                break;
            case poly: case lead: value = synth(frequency); break;
            default: break;
        }
        // Unity small-signal gain and a smooth knee on coincident transients.
        const float limited = value/std::sqrt(1.f + 2.f*value*value);
        if ((model == grand || model == poly || model == lead) && frequency*invRate > .12f)
        {
            // At these pitches even soft saturation after the filter would
            // fold a new third harmonic. Match the usual level by touch
            // instead, keeping a knee only for exceptional transient peaks.
            const float linear = brightLimit(value);
            const float mix = StudioSaw::crossfade(unit((frequency*invRate-.12f)*25.f));
            return limited + mix*(linear-limited);
        }
        return limited;
    }
};
}
