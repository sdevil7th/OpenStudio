// Run with the private synthetic fixture from the check_linux_asio target.
#include "LinuxASIODevice.h"
#include <atomic>
#include <cmath>
#include <cstdlib>
#include <iostream>

namespace
{
struct Callback final : juce::AudioIODeviceCallback
{
    void audioDeviceAboutToStart(juce::AudioIODevice*) override { ++starts; }
    void audioDeviceStopped() override { ++stops; }
    void audioDeviceError(const juce::String&) override { ++errors; }

    void audioDeviceIOCallbackWithContext(const float* const* in, int ni, float* const* out, int no,
                                          int frames, const juce::AudioIODeviceCallbackContext&) override
    {
        if (ni != expected || no != expected || frames != 16) valid.store(false);
        for (int i = 0; i < std::min(ni, no); ++i)
            for (int j = 0; j < frames; ++j)
            {
                if (std::abs(in[i][j] - 0.5f) > 0.00005f || out[i][j] != 0) valid.store(false);
                out[i][j] = in[i][j];
            }
        ++blocks;
    }

    int starts = 0, stops = 0, errors = 0, expected = 4;
    std::atomic<int> blocks { 0 };
    std::atomic<bool> valid { true };
};

void check(bool value, const char* reason)
{
    if (!value) { std::cerr << "FAILED " << reason << std::endl; std::exit(1); }
    std::cout << "PASS " << reason << std::endl;
}

juce::AudioIODeviceType* find(juce::AudioDeviceManager& manager, const char* name)
{
    for (auto* type : manager.getAvailableDeviceTypes())
        if (type->getTypeName() == name) return type;
    return nullptr;
}
}

int main(int argc, char** argv)
{
    juce::ScopedJuceInitialiser_GUI juceInit;
    if (argc != 2) return 2;
    juce::AudioDeviceManager manager;
    for (const auto* path : { "", "relative.so", "/no-such-openstudio-driver.so" })
    {
        setenv("OPENSTUDIO_LINUX_ASIO_DRIVER", path, 1);
        LinuxASIO::registerIfAvailable(manager);
        check(!find(manager, "ASIO") && find(manager, "ALSA") && find(manager, "JACK"), "built-in fallback");
    }
    setenv("OPENSTUDIO_LINUX_ASIO_DRIVER", argv[1], 1);
    setenv("OPENSTUDIO_TEST_ASIO_MODE", "init-fail", 1);
    LinuxASIO::registerIfAvailable(manager);
    check(!find(manager, "ASIO"), "init failure");
    unsetenv("OPENSTUDIO_TEST_ASIO_MODE");
    LinuxASIO::registerIfAvailable(manager);
    LinuxASIO::registerIfAvailable(manager);
    auto* type = find(manager, "ASIO");
    check(type && type->getDeviceNames().size() == 1 && !type->hasSeparateInputsAndOutputs(), "driver discovery");
    auto name = type->getDeviceNames()[0];
    auto create = [type, name](const char* mode)
    {
        setenv("OPENSTUDIO_TEST_ASIO_MODE", mode, 1);
        return std::unique_ptr<juce::AudioIODevice>(type->createDevice(name, name));
    };
    juce::BigInteger all(15), sparse(10);
    for (const auto* mode : { "unsupported", "null" })
    {
        auto device = create(mode);
        check(device && device->open(all, all, 48000, 16).isNotEmpty() && !device->isOpen(), mode);
    }
    auto device = create("loopback");
    check(device && device->getDefaultBufferSize() == 64 && device->getAvailableBufferSizes().size() == 6
          && device->getAvailableSampleRates().size() == 2, "inactive capabilities");
    check(device->open(all, all, 96000, 16).isNotEmpty() && device->open(all, all, 48000, 17).isNotEmpty()
          && device->open(juce::BigInteger(16), all, 48000, 16).isNotEmpty(), "invalid rate, period and channel");
    auto second = create("");
    check(device->open(all, all, 44100, 16).isEmpty() && device->getCurrentSampleRate() == 44100
          && device->getInputLatencyInSamples() == 16 && device->getOutputLatencyInSamples() == 32, "rate and latency");
    check(second->open(all, all, 48000, 16).isNotEmpty(), "single stream ownership");
    Callback cb;
    for (int i = 0; i < 2; ++i)
    {
        device->start(&cb);
        juce::Thread::sleep(40);
        device->stop();
        check(cb.blocks.exchange(0) > 2 && cb.valid.load() && device->getXRunCount() == -1
              && cb.starts == i + 1 && cb.stops == i + 1, "duplex PCM bytes and restart");
    }
    device->close();
    check(second->open(sparse, sparse, 48000, 16).isEmpty() && second->getActiveInputChannels() == sparse
          && second->getActiveOutputChannels() == sparse, "sparse channel masks");
    cb.expected = 2;
    second->start(&cb);
    juce::Thread::sleep(40);
    second->close();
    check(cb.valid.load() && cb.blocks > 2, "sparse packed duplex callback");
    for (const auto* mode : { "start-fail", "reset", "overload", "" })
    {
        Callback probe;
        auto test = create(mode);
        check(test && test->open(all, all, 48000, 16).isEmpty(), "reopen after close or fault");
        test->start(&probe);
        juce::MessageManager::getInstance()->runDispatchLoopUntil(250);
        const bool fault = juce::String(mode) == "reset" || juce::String(mode) == "start-fail";
        check(fault ? (!test->isPlaying() && probe.errors == 1)
                    : (test->isPlaying() && probe.blocks > 5 && probe.valid.load() && probe.errors == 0),
              *mode != 0 ? mode : "recovered");
        if (juce::String(mode) == "overload") check(test->getXRunCount() == 1, "overload telemetry");
        test->close();
        check(probe.starts == 1 && probe.stops == 1, "balanced callback lifecycle");
    }
}
