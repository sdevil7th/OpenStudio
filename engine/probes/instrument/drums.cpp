#include "BuiltInDrumArticulations.h"

namespace drums = BuiltInDrumArticulations;

namespace
{
constexpr unsigned capacity = 1024;
float samples[capacity];
std::array<float, 4> phases {};
unsigned cursor = 0;
}

extern "C" void restart()
{
    phases.fill(0);
    cursor = 0;
}

// One isolated voice, with each sample driven by deterministic diagnostic
// inputs. The mapping, decay, oscillators and articulation are production code.
extern "C" const float* process(unsigned note, unsigned rate, unsigned count, float pedal)
{
    if (count > capacity || rate == 0 || note > 127) return nullptr;
    const auto voice = drums::identify(2, static_cast<int>(note));
    for (unsigned i = 0; i < count; ++i, ++cursor)
    {
        const float noise = static_cast<float>((cursor * 73u + 19u) & 255u) / 128.0f - 1.0f;
        samples[i] = drums::render(voice, phases, 173.0f, static_cast<float>(rate),
                                   static_cast<float>(cursor) / static_cast<float>(rate),
                                   noise, 0.75f, pedal, 0.5f);
    }
    return samples;
}

#if defined(OPENSTUDIO_PROBE_NATIVE)
#include <cstdio>
#include <cstdlib>

// Send the native reference directly to the comparing process. No media files.
int main(int argc, char** argv)
{
    if (argc != 4) return 1;
    const unsigned note = static_cast<unsigned>(std::atoi(argv[1]));
    const unsigned rate = static_cast<unsigned>(std::atoi(argv[2]));
    const float pedal = std::strtof(argv[3], nullptr);
    restart();
    for (unsigned block = 0; block < 32; ++block)
    {
        const auto* data = process(note, rate, 128, pedal);
        if (!data || std::fwrite(data, sizeof(float), 128, stdout) != 128) return 1;
    }
    return 0;
}
#endif
