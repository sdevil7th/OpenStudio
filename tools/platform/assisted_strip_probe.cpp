// Pipe stereo float32 samples to check_assisted_strip.mjs. No project I/O.
#include "../../Source/AssistedStrip.h"
#include <cstdio>
#include <limits>
#ifdef _WIN32
 #include <fcntl.h>
 #include <io.h>
#endif

int main()
{
   #ifdef _WIN32
    _setmode(_fileno(stdout), _O_BINARY);
   #endif
    AssistedStrip strip;
    if (strip.publish(1.f, 1.f, std::numeric_limits<float>::quiet_NaN()) ||
        strip.publish(.5f, 1.f, .1f)) return 1;

    double rate;
    float low, high, amount;
    while (std::scanf("%lf%f%f%f", &rate, &low, &high, &amount) == 4)
    {
        if (!strip.publish(low, high, amount)) return 2;
        constexpr int frames = 24000;
        float left[frames], right[frames];
        for (int i = 0; i < frames; ++i)
        {
            left[i] = static_cast<float>(((i * 37) % 257 - 128) / 150.);
            right[i] = static_cast<float>(((i * 17) % 251 - 125) / 180.);
        }
        // Non-power-of-two blocks and an explicit transport discontinuity.
        for (int i = 0; i < frames;)
        {
            if (i == frames / 2) strip.reset();
            const int next = std::min(i + 131, i < frames / 2 ? frames / 2 : frames);
            strip.process(left + i, right + i, next - i, rate);
            i = next;
        }
        if (std::fwrite(left, sizeof(float), frames, stdout) != frames ||
            std::fwrite(right, sizeof(float), frames, stdout) != frames) return 3;
    }
    return 0;
}
