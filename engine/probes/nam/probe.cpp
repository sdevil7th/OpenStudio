// Offline check of the cached NAM core with no JUCE, audio device or file render.
#include <NAM/get_dsp.h>
#include <NAM/wavenet/model.h>
#include <NAM/lstm.h>
#include <algorithm>
#include <array>
#include <cmath>
#include <fstream>
#include <iostream>
#include <limits>
#include <stdexcept>

namespace {
constexpr int rate = 48000; // The pinned example has no sample_rate field.
constexpr int frames = 8197;
constexpr int maxBlock = 128;
using Samples = std::array<float, frames>;

Samples run(const nlohmann::json& fixture, bool excited, bool irregular) {
    auto dsp = nam::get_dsp(fixture);
    if (!dsp || dsp->NumInputChannels() != 1 || dsp->NumOutputChannels() != 1)
        throw std::runtime_error("Expected a mono model");
    dsp->SetPrewarmOnReset(true);
    dsp->Reset(rate, maxBlock);
    Samples output {};
    constexpr std::array<int, 5> lengths {17, 64, 127, 3, 128};
    std::array<float, maxBlock> in {};
    std::array<float, maxBlock + 2> out {};
    int block = 0;
    for (int pos = 0; pos < frames; ++block) {
        const int count = std::min(frames - pos, irregular ? lengths[block % lengths.size()] : maxBlock);
        for (int i = 0; i < count; ++i) {
            const int frame = pos + i;
            in[i] = !excited ? 0.0f : frame == 11 ? 0.125f : frame == 2713 ? -0.1f : 0.0f;
        }
        out.fill(std::numeric_limits<float>::quiet_NaN());
        auto* src = in.data();
        auto* dest = out.data() + 1;
        dsp->process(&src, &dest, count);
        if (!std::isnan(out.front()) || !std::isnan(out[count + 1]))
            throw std::runtime_error("Output crossed the requested frame span");
        for (int i = 0; i < count; ++i) {
            if (!std::isfinite(out[i + 1])) throw std::runtime_error("Non-finite or missing output");
            output[pos + i] = out[i + 1];
        }
        pos += count;
    }
    return output;
}

float difference(const Samples& a, const Samples& b) {
    float peak = 0.0f;
    for (int i = 0; i < frames; ++i) peak = std::max(peak, std::abs(a[i] - b[i]));
    return peak;
}
} // namespace

int main(int argc, char** argv) try {
    const bool compare = argc == 3 && std::string(argv[2]) == "--reference";
    if (!compare && argc != 2) throw std::runtime_error("Use the pinned fixture runner");
    std::ifstream input(argv[1]);
    const auto fixture = nlohmann::json::parse(input);
    auto& registry = nam::ConfigParserRegistry::instance();
#ifdef OPENSTUDIO_NAM_LSTM3
    if (!registry.has("LSTM")) registry.registerParser("LSTM", nam::lstm::create_config);
#else
    if (!registry.has("WaveNet")) registry.registerParser("WaveNet", nam::wavenet::create_config);
#endif
    const auto silent = run(fixture, false, false);
    const auto reference = run(fixture, true, false);
    const float delta = difference(reference, silent);
    const float drift = difference(reference, run(fixture, true, true));
    if (delta <= 1e-6f || drift > 1e-4f) throw std::runtime_error("Response or partition check failed");
    if (compare) {
        // Captured in memory by the runner and piped to the WASM harness.
        std::cout << nlohmann::json(reference).dump();
        return 0;
    }
    std::cout << "diagnostic_only frames=" << frames << " rate=" << rate
              << " peak_input_response=" << delta << " peak_partition_error=" << drift << '\n';
    std::cout << "pass mono finite bounds response block_partition\n"
                 "not_asserted device latency tone native_mobile live_monitoring\n";
    return 0;
} catch (const std::exception& error) {
    std::cerr << "fail " << error.what() << '\n';
    return 1;
}
