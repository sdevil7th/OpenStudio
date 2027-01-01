// Classic guitar delay and pickup checks. No JUCE, device or audio files.
#include "../../Source/BuiltInStringLoss.h"
#include <cstdio>
#include <cstdlib>
#include <limits>

namespace
{
using namespace BuiltInStringLoss;
constexpr double turn = 6.283185307179586;

void check(bool ok, const char* message)
{
    if (ok) return;
    std::fprintf(stderr, "Plucked loop: %s\n", message);
    std::exit(EXIT_FAILURE);
}

void history()
{
    // The portable line starts uninitialised and native storage may still
    // contain another string. Poison anything older than this attack.
    constexpr int size = 11;
    for (int cursor = 0; cursor < size; ++cursor)
    {
        float line[size];
        for (float& x : line) x = std::numeric_limits<float>::quiet_NaN();
        DelayLine taps {line, size, cursor, 0};
        check(taps.feedback(2.5f) == 0.f, "heard an unplayed string");
        for (int lag = 1; lag < size; ++lag)
        {
            line[(cursor+size-lag)%size] = float(lag*lag*lag);
            taps.history = lag;
            check(taps.feedback(float(lag)) == float(lag*lag*lag), "integer delay read stale history");
            check(taps.feedback(lag+.5f) == 0.f, "read before the attack");
            if (lag > 1)
            {
                const float expected = .5f*(lag*lag*lag + (lag-1)*(lag-1)*(lag-1));
                check(taps.feedback(lag-.5f) == expected, "missing outer neighbour");
                check(taps.pickup(lag-.5f) == expected, "pickup changed interpolation");
            }
            if (lag >= 4)
            {
                const float d = float(lag)-1.5f;
                check(taps.feedback(d) == d*d*d, "wrapped cubic read");
            }
        }
        check(taps.feedback(0.f) == 0.f && taps.feedback(float(size)) == 0.f, "invalid delay");
    }
}

void circulation()
{
    // A stationary fractional delay must not amplify a mode. Place an
    // impulse on each tap to measure the actual interpolation response.
    constexpr int size = 32;
    float line[size] {};
    const DelayLine taps {line, size, 0, size-1};
    for (int i = 0; i <= 64; ++i)
    {
        const float lag = 23.f + i/64.f;
        float weights[4] {};
        for (int j = 0; j < 4; ++j)
        {
            auto& sample = line[size-22-j];
            sample = 1.f;
            weights[j] = taps.feedback(lag);
            sample = 0.f;
        }
        const auto magnitude = [&](double radians)
        {
            double x = 0, y = 0;
            for (int j = 0; j < 4; ++j)
            {
                x += weights[j]*std::cos(radians*j);
                y += weights[j]*std::sin(radians*j);
            }
            return std::hypot(x,y);
        };
        for (int k = 0; k <= 128; ++k)
            check(magnitude(turn*k/256) < 1.000001, "fractional delay amplifies feedback");
        const double fundamental = turn/(lag+1);
        const double fir = 1. - 2*damping(.35f,lag)*(1. - std::cos(fundamental));
        // At ~2 kHz even 1% lost per cycle would cost over 170 dB/s.
        check(fir*magnitude(fundamental) > .998, "high fret lost its fundamental too soon");
    }
    check(damping(.35f,23.f) < damping(.35f,239.f), "ignored circulation rate");
    check(damping(0.f,23.f) == 0.f && damping(1.f,239.f) <= .25f, "FIR outside passive range");
}

void bodyAndRetirement()
{
    // Check the fixed portable coefficients against the two desktop bands.
    for (int i = 0; i < 2; ++i)
    {
        const double angle = turn*(i ? 420 : 180)/48000;
        const double alpha = std::sin(angle)/(2*(i ? 2.0 : 2.5));
        const auto& c = body48[i];
        check(std::abs(c[0]-alpha/(1+alpha)) < 1.e-7 && c[1] == 0 && c[2] == -c[0]
              && c[3] == 1 && std::abs(c[4]+2*std::cos(angle)/(1+alpha)) < 5.e-7
              && std::abs(c[5]-(1-alpha)/(1+alpha)) < 5.e-7, "body response mismatch");
    }
    Body body;
    const float first = body.process(1, .4f, body48);
    check(first > .94f && first < 1.f, "missing direct pickup");
    check(body.process(0, .4f, body48) > 0, "body has no memory");
    for (int i = 0; i < 96000; ++i)
    {
        const float x = body.process(0, .4f, body48);
        check(x == 0 || std::isnormal(x), "invalid or subnormal body tail");
    }
    for (auto& band : body.state)
        check(band[0] == 0 && band[1] == 0, "body state did not retire");
    check(retire(std::exp(-pickSeconds/.018f)) == 0, "audible pick cutoff");
    check(retire(-1.e-25f) == 0 && retire(-1.e-7f) == -1.e-7f, "retired a playable signal");
}
}

int main()
{
    history();
    circulation();
    bodyAndRetirement();
}
