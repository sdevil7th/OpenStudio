// Single-instance offline NAM reactor. Only fixed-size numeric weights cross
// the WASM boundary. No external JSON, model-defined allocation or routing.
#include <NAM/get_dsp.h>
#ifdef OPENSTUDIO_NAM_LSTM3
#include <NAM/lstm.h>
#else
#include <NAM/wavenet/model.h>
#include <NAM/wavenet/slimmable.h>
#endif
#include <algorithm>
#include <array>
#include <cmath>
#include <limits>

namespace {
constexpr int maxFrames = 128;
constexpr int rate = 48000;
#ifdef OPENSTUDIO_NAM_LSTM3
// Four 3×4 gate matrices, four biases, initial hidden/cell states, mono head.
std::array<float, 70> weights {};
#else
std::array<float, 13802> weights {};
#endif
std::array<float, maxFrames> input {};
std::array<float, maxFrames + 2> output {};
std::unique_ptr<nam::DSP> dsp;
} // namespace

// Zig 0.14.1's single-threaded WASI libc++ has no exception unwinder,
// std::mutex registry or shared_ptr atomic publication. Fail closed if an
// unsupported loader branch is reached. Never replace DSP processing with a
// substitute. The Node and browser harnesses require these traps to propagate.
extern "C" void* __cxa_allocate_exception(size_t) { __builtin_trap(); }
extern "C" void __cxa_throw(void*, void*, void (*)(void*)) { __builtin_trap(); }

#ifndef OPENSTUDIO_NAM_LSTM3
std::unique_ptr<nam::DSP> nam::get_dsp(const nlohmann::json&, DspLoadOptions) {
    __builtin_trap(); // Nested conditioning DSP is outside this A1 fixture.
}
std::unique_ptr<nam::ModelConfig> nam::slimmable_wavenet::create_config(const nlohmann::json&, double) {
    __builtin_trap();
}

#endif

extern "C" float* modelData() { return weights.data(); }
extern "C" float* inputData() { return input.data(); }

extern "C" void prepare(unsigned length) {
    if (dsp || length != weights.size()) __builtin_trap();
    for (float x : weights)
        if (!std::isfinite(x) || std::abs(x) > 64.0f) __builtin_trap();

#ifdef OPENSTUDIO_NAM_LSTM3
    std::vector<float> values(weights.begin(), weights.end());
    dsp = std::make_unique<nam::lstm::LSTM>(1, 1, 1, 1, 3, values, rate);
#else
    using namespace nam::wavenet;
    using namespace nam::activations;
    WaveNetConfig cfg;
    cfg.in_channels = 1;
    cfg.with_head = false;
    cfg.head_scale = weights.back();
    const _FiLMParams off(false, false);
    const auto layer = [&](int inputs, int outputs, int channels, bool headBias) {
        cfg.layer_array_params.emplace_back(
            inputs, 1, outputs, 1, channels, channels,
            std::vector<int>(10, 3), std::vector<int>{1, 2, 4, 8, 16, 32, 64, 128, 256, 512},
            std::vector<ActivationConfig>(10, ActivationConfig::simple(ActivationType::Tanh)),
            std::vector<GatingMode>(10, GatingMode::NONE), headBias, 1, 1,
            Layer1x1Params(true, 1), Head1x1Params(false, 0, 1),
            std::vector<ActivationConfig>(10, ActivationConfig::simple(ActivationType::Sigmoid)),
            off, off, off, off, off, off, off, off);
    };
    layer(1, 8, 16, false);
    layer(16, 1, 8, true);
    dsp = cfg.create(std::vector<float>(weights.begin(), weights.end()), rate);
#endif
    if (!dsp || dsp->NumInputChannels() != 1 || dsp->NumOutputChannels() != 1) __builtin_trap();
    dsp->SetPrewarmOnReset(true);
    dsp->Reset(rate, maxFrames);
}

extern "C" float* process(int frames) {
    if (!dsp || frames < 1 || frames > maxFrames) __builtin_trap();
    output.fill(std::numeric_limits<float>::quiet_NaN());
    auto* src = input.data();
    auto* dest = output.data() + 1;
    dsp->process(&src, &dest, frames);
    if (!std::isnan(output.front()) || !std::isnan(output[frames + 1])) __builtin_trap();
    return output.data() + 1;
}
