// A bounded, freestanding kernel shared by the worklet and offline worker.
// One instance per renderer. Four planar channels, no allocator or WASI.
namespace {
constexpr unsigned capacity = 1024;
float scratch[4][capacity];
}

extern "C" {
float* planes() { return scratch[0]; }

void clear(unsigned count)
{
    if (count > capacity) return;
    for (unsigned i = 0; i < count; ++i)
        scratch[2][i] = scratch[3][i] = 0.0f;
}

void mix(unsigned first, unsigned count, float volume)
{
    if (first > capacity || count > capacity - first) return;
    for (unsigned i = 0; i < count; ++i)
    {
        scratch[2][first + i] += volume * scratch[0][i];
        scratch[3][first + i] += volume * scratch[1][i];
    }
}
}
