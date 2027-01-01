#pragma once

#include <algorithm>
#include <array>
#include <atomic>
#include <cmath>

// An independent, zero-lookahead channel insert. A single control thread
// publishes the three coefficients. Audio uses the last complete set while
// publication is in progress. Keep the math in sync with assistedStrip.ts.
class AssistedStrip
{
public:
    bool publish(float low, float high, float compression) noexcept
    {
        if (!(low >= .7f && low <= 1.42f && high >= .7f && high <= 1.42f
              && compression >= 0.f && compression <= 1.f)) return false;
        sequence.fetch_add(1);
        lowGain.store(low);
        highGain.store(high);
        compressionAmount.store(compression);
        sequence.fetch_add(1);
        return true;
    }

    // Run on the owning processing thread, including after a discontinuity.
    void reset() noexcept
    {
        lowState.fill(0.);
        highState.fill(0.);
        envelope = 0.;
    }

    template<class Sample>
    void process(Sample* left, Sample* right, int count, double rate) noexcept
    {
        if (left == nullptr || count <= 0 || !(rate >= 8000. && rate <= 384000.)) return;
        const auto revision = sequence.load();
        if (revision != seen && !(revision & 1u))
        {
            const auto l = lowGain.load();
            const auto h = highGain.load();
            const auto c = compressionAmount.load();
            if (sequence.load() == revision)
            {
                seen = revision;
                lo = l - 1.;
                hi = h - 1.;
                amount = c;
                reset();
            }
        }
        if (lo == 0. && hi == 0. && amount == 0.) return;
        if (sampleRate != rate)
        {
            sampleRate = rate;
            lowCoeff = 1. - std::exp(-6.283185307179586 * 220. / rate);
            highCoeff = 1. - std::exp(-6.283185307179586 * 4200. / rate);
            attack = 1. - std::exp(-1. / (.003 * rate));
            release = 1. - std::exp(-1. / (.08 * rate));
            reset();
        }
        for (int i = 0; i < count; ++i)
        {
            const auto a = equalize(left[i], 0);
            const auto b = right != nullptr ? equalize(right[i], 1) : a;
            const auto peak = std::max(std::abs(a), std::abs(b));
            envelope += (peak - envelope) * (peak > envelope ? attack : release);
            const auto gain = 1. / (1. + amount * std::max(0., envelope - .18));
            left[i] = static_cast<Sample>(a * gain);
            if (right != nullptr) right[i] = static_cast<Sample>(b * gain);
        }
    }

private:
    double equalize(double x, std::size_t channel) noexcept
    {
        auto& low = lowState[channel];
        auto& high = highState[channel];
        low += lowCoeff * (x - low);
        high += highCoeff * (x - high);
        return x + low * lo + (x - high) * hi;
    }
    std::atomic<unsigned> sequence {0};
    std::atomic<float> lowGain {1.f}, highGain {1.f}, compressionAmount {0.f};
    unsigned seen = 0;
    double lo = 0., hi = 0., amount = 0., sampleRate = 0.;
    double lowCoeff = 0., highCoeff = 0., attack = 0., release = 0., envelope = 0.;
    std::array<double, 2> lowState {}, highState {};
};
