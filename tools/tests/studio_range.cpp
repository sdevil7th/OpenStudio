// Device-free companion to studio_range.mjs. Read one bounded case per line,
// report only numerical measurements, and never save or play the audio.
#include "../../Source/StudioPerformance.h"
#include <algorithm>
#include <cmath>
#include <iomanip>
#include <iostream>

int main()
{
    using namespace StudioPerformance;
    Settings preset;
    int pitch, velocity, rate, gate, frames;
    constexpr int block = 128, edgeFade = 96;
    std::cout << std::setprecision(15);
    std::cin.tie(nullptr);
    while (std::cin >> preset.model >> preset.colour >> preset.vibrato >> preset.glide
                    >> preset.release >> preset.gain >> preset.attack >> pitch >> velocity >> rate >> gate >> frames)
    {
        if (preset.model < 1 || preset.model > 18 || pitch < 0 || pitch > 127 || velocity < 1 || velocity > 127
            || rate < 8000 || rate > 192000 || gate < block || gate % block || frames < gate
            || frames > 12 * rate || frames % block) return 2;
        Bank bank;
        bank.configure(static_cast<float>(rate), preset);
        bank.noteOn(0, pitch, velocity);
        double energy[2]{}, peak = 0.;
        float samples[2][block];
        for (int start = 0; start < frames; start += block)
        {
            if (start == gate) bank.noteOff(0, pitch);
            bank.render(samples[0], block, samples[1]);
            for (int side : {0, 1})
                for (int i = 0; i < block; ++i)
                {
                    const float x = samples[side][i];
                    if (!std::isfinite(x) || std::abs(x) > 1.f || std::fpclassify(x) == FP_SUBNORMAL)
                    {
                        std::cerr << "Unsafe output at model " << preset.model << ", key " << pitch
                                  << ", velocity " << velocity << ", sample rate " << rate << '\n';
                        return 3;
                    }
                    peak = std::max(peak, std::abs(double(x)));
                    if (start+i < frames-edgeFade) energy[side] += double(x)*x;
                }
        }
        std::cout << energy[0] << ' ' << energy[1] << ' ' << peak << '\n';
    }
    return std::cin.eof() ? 0 : 2;
}
