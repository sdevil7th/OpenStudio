// Device-free companion to studio_transitions.mjs. Render a single bounded
// four-second synthetic controller trace. Stdout is interleaved float PCM.
#include "../../Source/StudioPerformance.h"
#include <algorithm>
#include <cmath>
#include <cstdio>
#include <iostream>
#if defined(_WIN32)
 #include <fcntl.h>
 #include <io.h>
#endif

int main()
{
    StudioPerformance::Settings preset;
    int rate = 0;
    if (!(std::cin >> rate >> preset.model >> preset.colour >> preset.vibrato >> preset.glide
                   >> preset.release >> preset.gain >> preset.attack)
        || (rate != 44100 && rate != 48000 && rate != 96000)
        || preset.model < 1 || preset.model > 18) return 2;
   #if defined(_WIN32)
    if (_setmode(_fileno(stdout), _O_BINARY) == -1) return 2;
   #endif
    StudioPerformance::Bank bank;
    bank.configure(float(rate), preset);
    constexpr int block = 257;
    float left[block], right[block], pairs[2 * block];
    int at = 0, time, status, a, b;
    while (std::cin >> time >> status >> a >> b)
    {
        if (time < at || time > 4 * rate || a < 0 || a > 127 || b < 0 || b > 127
            || status < 128 || status >= 240) return 3;
        while (at < time)
        {
            const int n = std::min(block, time - at);
            bank.render(left, n, right);
            for (int i = 0; i < n; ++i)
            {
                if (!(std::abs(left[i]) <= 1 && std::abs(right[i]) <= 1)) return 4;
                pairs[2*i] = left[i];
                pairs[2*i+1] = right[i];
            }
            if (std::fwrite(pairs, 2 * sizeof(float), n, stdout) != static_cast<size_t>(n)) return 5;
            at += n;
        }
        const int ch = status & 15;
        switch (status >> 4)
        {
            case 8: bank.noteOff(ch, a); break;
            case 9: bank.noteOn(ch, a, b); break;
            case 10: bank.touch(ch, a, b / 127.f); break;
            case 11: bank.control(ch, a, b); break;
            case 13: bank.pressure(ch, a / 127.f); break;
            case 14:
            {
                const int delta = b * 128 + a - 8192;
                bank.bend(ch, 2.f * delta / (delta < 0 ? 8192.f : 8191.f));
                break;
            }
            default: return 6;
        }
    }
    return at == 4*rate && std::cin.eof() ? 0 : 7;
}
