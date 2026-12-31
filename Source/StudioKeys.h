#pragma once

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

    // Wrapped cycles, not radians. Reduce the cosine to an odd polynomial
    // on [-pi/2, pi/2]. This also keeps long, moving pitches phase continuous.
    static float cosine(float phase) noexcept
    {
        const float a = turn * (std::abs(phase - .5f) - .25f);
        const float b = a * a;
        return a * (1.f + b * (-1.f/6.f + b * (1.f/120.f + b * (-1.f/5040.f + b/362880.f))));
    }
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
    } body, air;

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
    bool metal = false;
    float oscillatorA = 0, oscillatorB = 0, oscillatorSub = 0;
    float detune = 0, brightness = 1, filterHz = 0;

    void add(float frequency, float amplitude, float seconds, float tint, float phase) noexcept
    {
        if (count < maxModes)
            partials[count++] = {phase, frequency, amplitude, pole(seconds), tint};
    }
    float ring(float scale, float tone) noexcept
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
                sum += cosine(advance(m.phase, delta)) * m.level * (1.f + m.tint*tone) * limit;
            }
            m.level *= m.damping;
        }
        return sum;
    }

    void strikePiano(float v) noexcept
    {
        const float bass = 1.f / (1.f + noteHz*.009f);
        const float treble = unit(noteHz / 2600.f);
        const float hammer = .14f + .86f*v*v;
        // Felt compresses on a hard strike. The short contact sound, the
        // initial bright string motion and the held string decay separately.
        attackPole = pole(.00052f + .0015f*bass + .00083f*(1.f-hammer));
        burstPole = pole(.0031f + .0022f*bass + .0016f*(1.f-v));
        sweepPole = pole(.052f + .026f*bass);
        sweepDepth = .13f + .99f*hammer;
        impact = (.024f + .078f*hammer)/std::sqrt(48000.f*invRate);
        // Fixed soundboard response. A broad low-mid dip and a brighter
        // bridge band colour different partials as the player changes keys.
        body.tune(518.f*invRate,.52f);
        air.tune(2340.f*invRate,.77f);
        gain = v*(.46f + .54f*v);
        // Stiff strings stretch the upper modes; n=1 stays exactly on pitch.
        // The strike position leaves a dip around partial eight. Small changes
        // affect the excitation, while the tuning remains fixed across strikes.
        const float stiff = .000095f + .008f*treble*treble + .00026f*bass*bass;
        const float point = .119f + .004f*noise() + .019f*treble;
        const float life = 2.25f / (1.f + noteHz*.00115f);
        const float spread = .00069f / (1.f + noteHz*.0006f);
        const int strings = noteHz < 56.f ? 1 : (noteHz < 115.f ? 2 : 3);
        const int harmonics = noteHz < 155.f ? 20 : (noteHz < 530.f ? 15 : 10);
        for (int k = 1; k <= harmonics; ++k)
        {
            const float n = float(k);
            const float ratio = n * std::sqrt(1.f + stiff*(n*n-1.f));
            const float frequency = noteHz*ratio;
            const float shape = std::sin(.5f*turn*n*point) / (.5f*turn*n*point);
            const float rolloff = (n-1.f) / (1.15f + hammer*6.7f + 3.f*bass);
            const float bridge = frequency / (frequency + 52.f);
            const float amplitude = .335f*bridge*shape / (1.f + rolloff*rolloff)
                                  / (1.f + (.22f + .24f*(1.f-v))*(n-1.f));
            const float lifetime = life / (1.f + .19f*(n-1.f) + frequency*.00032f);
            const float tint = .86f*(1.f - 1.f/n);
            const float phase = .75f + noise()*(.03f+.16f*unit((n-1.f)*.125f));
            // The common motion loses energy to the bridge first. The residual
            // unison motion beats slowly and survives the initial bright attack.
            if (k <= 4 && strings > 1)
            {
                add(ratio, .62f*amplitude, lifetime*(.57f-.075f*(n-1.f)), tint, phase);
                add(ratio*(1.f-spread), (strings == 2 ? .38f : .215f)*amplitude, lifetime*1.17f, tint, phase+.022f);
                if (strings == 3)
                    add(ratio*(1.f+spread*.83f), .165f*amplitude, lifetime*1.33f, tint, phase-.022f);
            }
            else add(ratio, amplitude, lifetime*(k <= 3 ? 1.f : 2.45f/n), tint, phase);
        }
        // A low soundboard impulse below the pitched string group.
        add(111.f/noteHz, (.025f+.025f*hammer)*(1.f-treble), .065f, -.25f, .78f);
        add(285.f/noteHz, .018f+.016f*hammer, .032f, 0.f, .67f);
    }

    float piano(float hz) noexcept
    {
        const float contact = decay(attack,attackPole);
        const float knock = impact*decay(burst,burstPole)*noise();
        const float edge = sweepDepth*decay(sweep,sweepPole);
        const float tone = colour-.5f + pressure*.28f + edge;
        const float strings = ring(hz*invRate,tone);
        // Very high keys can exhaust every string while the pedal is
        // still down. Retire each spent filter before it reaches denormals.
        if (strings == 0.f && burst == 0.f)
        {
            if (std::abs(body.s1)+std::abs(body.s2) < 1.e-16f) body.s1 = body.s2 = 0.f;
            if (std::abs(air.s1)+std::abs(air.s2) < 1.e-16f) air.s1 = air.s2 = 0.f;
        }
        // A single rounded force pulse drives the board during contact.
        // Keep the string path running through both bands after the tap.
        const float pulse = .16f*contact*(1.f-contact);
        const float wood = body.band(pulse+knock-.19f*strings);
        const float bridge = air.band((.62f+colour)*knock+(.13f+.17f*edge)*strings);
        return gain*(1.f-contact)*(strings + wood + bridge);
    }

    // Membrane and cavity modes share a short tension drop, but have individual
    // damping. A second, longer layer of filtered impulses excites the wires.
    void skin(float hz, float tail, float strength, float v, bool wires) noexcept
    {
        const float centre = hz*(1.f + noise()*.006f);
        const float edge = .82f + .18f*noise();
        sweepDepth = hz < 72.f ? .78f + .64f*v : .07f + .12f*v;
        sweepPole = pole(hz < 72.f ? .013f : .019f);
        add(centre,         strength,           tail,      -.14f, .75f);
        add(centre*1.538f,  strength*.38f*edge, tail*.57f, .24f, .77f);
        add(centre*1.982f,  strength*.26f*edge, tail*.40f, .36f, .65f);
        add(centre*2.31f,   strength*.19f,      tail*.31f, .48f, .41f);
        add(centre*2.68f,   strength*.11f*edge, tail*.28f, .55f, .52f);
        add(centre*3.604f,  strength*.08f,      tail*.19f, .64f, .32f);
        if (wires)
        {
            add(centre*4.24f, .07f*v, .028f, .54f, .62f);
            add(centre*5.81f, .042f*v, .032f, .63f, .37f);
            washLevel = .36f + .18f*v;
            washPole = pole(.075f + .024f*v);
        }
    }

    void plate(int note, float v) noexcept
    {
        metal = true;
        const bool hat = note == 42 || note == 44 || note == 46;
        const bool ride = note == 51 || note == 53 || note == 59;
        const bool bell = note == 53;
        const bool splash = note == 55;
        const float band = hat ? 3600.f : (ride ? 1700.f : 1120.f);
        const float size = note == 57 ? .84f : (note == 52 ? .75f : (splash ? 1.5f : (note == 59 ? .89f : 1.f)));
        const float life = hat ? (note == 46 ? .285f : (note == 44 ? .044f : .034f))
                              : (ride ? .75f : (splash ? .39f : .68f));
        const float strike = .96f + .04f*noise();
        // A plate keeps its eigenfrequencies between hits. The point of impact
        // changes which ones sound, and the higher modes die away first.
        constexpr float ratios[] = { .49f,.707f,.912f,1.016f,1.152f,1.331f,1.457f,1.714f,
            1.815f,2.06f,2.293f,2.512f,2.949f,3.082f,3.367f,3.882f,4.181f,4.792f,5.231f,5.915f };
        for (const float ratio : ratios)
        {
            const float frequency = band*ratio*size;
            const float level = (hat ? .026f : .031f) * (.84f+.35f*noise()) * (bell ? .47f : 1.f);
            add(frequency, level, life/(.81f + frequency*.000098f), .55f, .5f + .49f*noise());
        }
        if (ride)
        {
            add(942.f*size, bell ? .171f : .085f, life*.81f, -.22f, .82f);
            add(1917.f*size, bell ? .12f : .052f, life*.65f, .20f, .62f);
            add(3091.f*size, .06f, .11f, .44f, .77f);
        }
        impact = (ride ? .27f : .19f) * strike;
        washLevel = (hat ? .40f : ride ? (bell ? .108f : .23f) : .51f) * (.78f + .22f*v);
        if (note == 44) washLevel *= .72f;
        washPole = pole(life*.75f);
        burstPole = pole(hat ? .0045f : .008f);
        attackPole = pole(hat || ride ? .00033f : .0021f);
        body.tune((hat ? 4950.f : 2720.f)*size*invRate, .72f);
        air.tune((hat ? 9900.f : 6800.f)*size*invRate, .88f);
    }

    void percussion(int n, float v) noexcept
    {
        // Hand percussion, bells, blocks and whistles in the upper GM range.
        if (n == 54 || n == 58 || n == 69 || n == 70 || n == 73 || n == 74)
        {
            const bool scraped = n == 73 || n == 74;
            const float time = n == 74 ? .22f : (n == 73 ? .065f : (n == 54 || n == 58 ? .13f : .055f));
            roll = n == 58 ? 52.f : (scraped ? 115.f : 0.f);
            rollDepth = .94f;
            washLevel = .62f;
            washPole = pole(time);
            attackPole = pole(n == 70 ? .012f : .002f);
            body.tune((n == 58 ? 1410.f : 3150.f)*invRate,.6f);
            air.tune((scraped ? 5200.f : 7900.f)*invRate,1.2f);
            if (n == 54)
                for (int i = 0; i < 6; ++i)
                    add(2950.f + float(i)*636.f, .044f, time, .5f, .5f+.45f*noise());
            return;
        }
        if (n >= 60 && n <= 66)
        {
            constexpr float pitch[] = {453,352,277,218,169,301,239};
            skin(pitch[n-60], n == 62 ? .033f : .119f, .28f, v, false);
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
        const bool triangle = n == 80 || n == 81;
        const bool cowbell = n == 56;
        const bool agogo = n == 67 || n == 68;
        const float root = triangle ? 2760.f : cowbell ? 562.f : agogo ? (n == 67 ? 947.f : 728.f)
                            : n == 75 ? 2320.f : n == 76 ? 892.f : n == 77 ? 646.f : 1650.f;
        const float tail = n == 81 ? .46f : (cowbell || agogo ? .16f : .035f);
        add(root,.245f,tail,0.f,.78f);
        add(root*(cowbell ? 1.5f : 1.746f),.14f,tail*.92f,.3f,.73f);
        add(root*2.37f,.081f,tail*.66f,.52f,.57f);
        add(root*3.465f,.046f,tail*.25f,.6f,.16f);
    }

    void strikeDrum(int n, float v) noexcept
    {
        if (n == 22) n = 42;
        if (n == 26) n = 46;
        gain = v*(.67f+.33f*v);
        attackPole = pole(.00021f);
        burstPole = pole(.0058f);
        sweepPole = pole(.011f);
        washPole = pole(.05f);
        impact = .15f + .24f*v;
        body.tune((1170.f+960.f*v)*invRate, .84f);
        air.tune((3150.f+1700.f*v)*invRate, 1.13f);
        if (n == 35 || n == 36)
        {
            skin(n == 35 ? 49.f : 56.f, n == 35 ? .175f : .127f, .395f, v, false);
            burstPole = pole(.0038f);
            impact = .128f + .145f*v;
        }
        else if (n == 38 || n == 40)
        {
            skin(n == 38 ? 184.f : 217.f, .102f, .286f, v, true);
            if (n == 40)
            {
                add(754.f,.088f,.054f,.58f,.62f);
                washPole = pole(.062f);
            }
        }
        else if (n == 39)
        {
            // A short group of hand impacts followed by the diffuse tail.
            roll = 83.f;
            rollDepth = .97f;
            washLevel = .89f;
            washPole = pole(.084f);
            body.tune(1110.f*invRate, .84f);
            air.tune(2400.f*invRate, 1.2f);
        }
        else if (n == 41 || n == 43 || n == 45 || n == 47 || n == 48 || n == 50)
        {
            const float tom = n == 41 ? 81.f : n == 43 ? 99.f : n == 45 ? 116.f :
                              n == 47 ? 137.f : n == 48 ? 162.f : 194.f;
            skin(tom, .228f, .338f, v, false);
        }
        else if (n == 42 || n == 44 || n == 46 || n == 49 || n == 51 || n == 52 ||
                 n == 53 || n == 55 || n == 57 || n == 59)
            plate(n,v);
        else
            percussion(n,v);
        wash = washLevel;
    }

    float drum(float hz) noexcept
    {
        const float tension = 1.f + sweepDepth*decay(sweep,sweepPole);
        const float modes = ring(hz/noteHz*invRate*tension,colour-.5f);
        const float source = noise();
        const float thud = body.band(source);
        const float fizz = air.band(source);
        const float tip = decay(burst,burstPole)*impact;
        const float rattle = decay(wash,washPole);
        float pulse = 1.f;
        if (roll > 0.f)
        {
            const float train = .5f + .5f*cosine(advance(rollPhase, roll*invRate));
            pulse -= rollDepth*(1.f - train*train);
        }
        const float brightnessGain = .46f + colour*.84f + .21f*pressure;
        const float wires = (metal ? .58f : .87f)*thud + brightnessGain*fizz;
        const float signal = modes + tip*(thud+.56f*brightnessGain*fizz) + rattle*wires*pulse;
        return gain*(1.f-decay(attack,attackPole))*signal;
    }

    // A band-limited edge at each saw reset. Subtracting two such ramps
    // produces a zero-mean, continuously variable pulse at the second pitch.
    static float saw(float phase, float step) noexcept
    {
        const float ramp = 2.f*phase-1.f;
        if (phase < step)
        {
            const float distance = 1.f-phase/step;
            return ramp + distance*distance;
        }
        if (phase > 1.f-step)
        {
            const float distance = 1.f-(1.f-phase)/step;
            return ramp - distance*distance;
        }
        return ramp;
    }

    void startSynth(float v) noexcept
    {
        const bool solo = model == lead;
        gain = v*(.76f+.24f*v);
        // Vary envelope timing and filter trim independently of oscillator
        // tuning. The voice remains repeatable across offline render passes.
        attackPole = pole((solo ? .0023f : .012f)*(1.f+.085f*noise()));
        burstPole = pole((solo ? .124f : .49f)*(1.f+.1f*noise()));
        detune = (solo ? .0016f : .0033f) + .00039f*noise();
        oscillatorA = .16f+.09f*noise();
        oscillatorB = .41f+.15f*noise();
        oscillatorSub = .72f+.04f*noise();
        brightness = (.52f+.48f*v)*(.96f+.08f*noise());
        filterHz = noteHz;
    }

    float synth(float hz) noexcept
    {
        const bool solo = model == lead;
        const float drift = cosine(advance(driftPhase,(solo ? .36f : .18f)*invRate));
        const float step = clip(hz*invRate,.000001f,.42f);
        const float stepA = step*(1.f-.38f*detune);
        const float stepB = step*(1.f+.62f*detune+drift*.00024f);
        const float a = saw(advance(oscillatorA,stepA),stepA);
        const float bPhase = advance(oscillatorB,stepB);
        const float b = saw(bPhase,stepB);
        float opposite = bPhase + .48f + drift*.083f;
        if (opposite >= 1.f) opposite -= 1.f;
        const float pulse = .5f*(b-saw(opposite,stepB));
        const float sub = cosine(advance(oscillatorSub, step*.5f));
        const float env = 1.f-decay(attack,attackPole);
        const float sweepLevel = decay(burst,burstPole);
        const float shape = .39f*a + (solo ? .18f : .23f)*b + .22f*pulse + (solo ? .125f : .07f)*sub;
        const float base = (solo ? 670.f : 420.f) + 2.2f*hz;
        const float target = (.42f + 1.16f*colour + .88f*pressure)*brightness
                           * (base + (solo ? 6200.f : 3850.f)*env*sweepLevel);
        filterHz += smoothing*(target-filterHz);
        body.tune(filterHz*invRate,solo ? .84f : 1.03f);
        body.band(shape);
        const float level = (.77f+.23f*sweepLevel)*(.9f+.17f*pressure);
        return gain*env*level*body.low;
    }

public:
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
        pressure += smoothing*(unit(force)-pressure);
        colour += smoothing*(unit(tone)-colour);
        modulation += smoothing*(unit(vibrato)-modulation);
        const float motion = cosine(advance(pitchPhase,5.46f*invRate));
        const float frequency = clip(hz,1.f,.48f/invRate)*(1.f + motion*modulation*.018f);
        float value = 0.f;
        switch (model)
        {
            case grand: value = piano(frequency); break;
            case drums: value = drum(frequency); break;
            case poly: case lead: value = synth(frequency); break;
            default: break;
        }
        // Unity small-signal gain and a smooth knee on coincident transients.
        return value/std::sqrt(1.f + 2.f*value*value);
    }
};
}
