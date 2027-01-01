#include "../../Source/BuiltInStringExcitation.h"
#include <algorithm>
#include <cassert>
#include <cmath>
#include <limits>
#include <type_traits>

// Transfers copy the sounding string into a new slot during legato.
static_assert(std::is_trivially_copyable_v<BuiltInStringExcitation>);

int main()
{
    BuiltInStringExcitation source;
    assert(source.sample(0, 1) == 0.f);
    source.prepare(60, 0);
    assert(source.sample(0, 1) == 0.f);

    for (const unsigned rate : { 8000u, 22050u, 32000u, 44100u, 48000u, 96000u, 192000u })
    {
        double previous = 0;
        for (unsigned note = 0; note <= 127; ++note)
        {
            const double hz = std::clamp(440. * std::exp2((double(note) - 69.) / 12.), 20., rate / 3.);
            const unsigned period = unsigned(std::round(rate / hz));
            source.prepare(note, period);
            const auto transferred = source;
            for (const float position : { .05f, .2f, .5f })
            {
                const unsigned delay = std::max(1u, unsigned(std::round(period * position)));
                double dc = 0, real = 0, imag = 0;
                for (unsigned i = 0; i < period + delay; ++i)
                {
                    const float x = source.sample(i, delay);
                    assert(std::isfinite(x) && std::abs(x) < 2.f);
                    assert(x == transferred.sample(i, delay));
                    dc += x;
                    if (position == .2f)
                    {
                        const double phase = 6.283185307179586 * i / period;
                        real += x * std::cos(phase);
                        imag += x * std::sin(phase);
                    }
                }
                // The pick and reflection must cancel DC and must not recur
                // on a long hold, even at the end of the age counter.
                assert(std::abs(dc) < 1.e-4);
                assert(source.sample(period + delay, delay) == 0.f);
                assert(source.sample(std::numeric_limits<unsigned>::max(), delay) == 0.f);
                if (position != .2f || note < 24 || note > 95) continue;
                // Bound the energy of the injected fundamental independently
                // of the downstream pickup, body, damping and output gain.
                const double level = 20. * std::log10(std::hypot(real, imag) / period);
                assert(level > -25. && level < -13.);
                if (note > 24) assert(std::abs(level - previous) < (rate >= 44100 ? 2.1 : 4.));
                previous = level;
            }
        }
    }
}
