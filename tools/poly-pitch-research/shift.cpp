#include <algorithm>
#include <array>
#include <chrono>
#include <cmath>
#include <fstream>
#include <iostream>
#include <limits>
#include <stdexcept>
#include <string>
#include <vector>
#if defined(_MSC_VER)
 #pragma warning(push)
 #pragma warning(disable:4244 4267 4305 4456)
#endif
#include "signalsmith-stretch.h"
#if defined(_MSC_VER)
 #pragma warning(pop)
#endif

int main(int argc, char** argv)
{
    try
    {
        if (argc != 8) throw std::runtime_error("input.raw output.raw frames channels rate semitones block");
        const int frames = std::stoi(argv[3]), channels = std::stoi(argv[4]), rate = std::stoi(argv[5]);
        const double semitones = std::stod(argv[6]);
        const int block = std::stoi(argv[7]);
        if (rate != 48000 || frames < 1 || frames > 8 * rate || channels < 1 || channels > 2
            || !std::isfinite(semitones) || std::abs(semitones) > 4 || block < 64 || block > 1024)
            throw std::runtime_error("Outside research bounds");
        std::ifstream inputFile(argv[1], std::ios::binary | std::ios::ate);
        const auto size = static_cast<std::streamsize>(frames) * channels * sizeof(float);
        if (!inputFile || inputFile.tellg() != size) throw std::runtime_error("Invalid input length");
        std::vector<float> input(static_cast<size_t>(frames) * channels), result(input.size());
        inputFile.seekg(0);inputFile.read(reinterpret_cast<char*>(input.data()), size);
        if (!inputFile || !std::all_of(input.begin(), input.end(), [](float v) { return std::isfinite(v); }))
            throw std::runtime_error("Unreadable/nonfinite input");
        int latency = 0;
        const auto start = std::chrono::steady_clock::now();
        if (semitones == 0) result = input; // Explicit no-op; not a DSP transparency claim.
        else
        {
            signalsmith::stretch::SignalsmithStretch<float, void, true> engine{0};
            engine.presetDefault(channels, static_cast<float>(rate), true);
            engine.setTransposeFactor(static_cast<float>(std::pow(2., semitones / 12.)));
            engine.setFormantFactor(1.f, true);
            latency = engine.inputLatency() + engine.outputLatency();
            std::array<std::vector<float>, 2> in, out;
            for (int c = 0; c < channels; ++c) { in[c].resize(static_cast<size_t>(block));out[c].resize(static_cast<size_t>(block)); }
            for (int first = 0; first < frames + latency; first += block)
            {
                const int count = std::min(block, frames + latency - first);
                for (int c = 0; c < channels; ++c) for (int i = 0; i < count; ++i)
                    in[c][static_cast<size_t>(i)] = first+i < frames ? input[static_cast<size_t>(first+i)*channels+c] : 0.f;
                const float* inputs[]{in[0].data(), in[1].data()};float* outputs[]{out[0].data(), out[1].data()};
                engine.process(inputs, count, outputs, count);
                for (int i = 0; i < count; ++i) if (first+i >= latency)
                    for (int c = 0; c < channels; ++c) result[static_cast<size_t>(first+i-latency)*channels+c] = out[c][static_cast<size_t>(i)];
            }
        }
        if (!std::all_of(result.begin(), result.end(), [](float v) { return std::isfinite(v); }))
            throw std::runtime_error("Nonfinite output");
        if (std::ifstream(argv[2], std::ios::binary).good()) throw std::runtime_error("Output already exists");
        std::ofstream outputFile(argv[2], std::ios::binary | std::ios::trunc);
        outputFile.write(reinterpret_cast<const char*>(result.data()), size);outputFile.flush();
        if (!outputFile) throw std::runtime_error("Output write failed");
        const auto ms = std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now()-start).count();
        std::cout << "{\"frames\":" << frames << ",\"channels\":" << channels << ",\"relativeSemitones\":" << semitones
                  << ",\"latencySamples\":" << latency << ",\"serviceMs_diagnostic_only\":" << ms
                  << ",\"branch\":\"" << (semitones == 0 ? "explicit-no-op-copy" : "vendored-signalsmith-pitch-only") << "\"}\n";
        return 0;
    }
    catch (const std::exception& error) { std::cerr << error.what() << '\n';return 1; }
}
