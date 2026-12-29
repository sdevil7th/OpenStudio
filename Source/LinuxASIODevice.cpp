#include "LinuxASIODevice.h"

#if defined(OPENSTUDIO_ENABLE_LINUX_ASIO)
#pragma GCC diagnostic push
#pragma GCC diagnostic ignored "-Wunused-parameter"
#include <common/asiodrvr.h>
#pragma GCC diagnostic pop
#include <atomic>
#include <cmath>
#include <thread>
#include <vector>

namespace LinuxASIO
{
namespace
{
using Factory = AsioDriver* (*)();
constexpr int maxChannels = 256;
constexpr int maxFrames = 16384;

// Module lifetime encloses every driver, including temporary setup probes.
// Do not search the working directory or load names from project files.
struct Module
{
    juce::DynamicLibrary library;
    Factory create = nullptr;

    std::unique_ptr<AsioDriver> instantiate() const
    {
        std::unique_ptr<AsioDriver> driver(create());
        if (!driver || driver->init(nullptr) != ASIOTrue) return {};
        return driver;
    }
};

struct Format
{
    void (*read)(float*, const void*, int) = nullptr;
    void (*write)(void*, const float*, int) = nullptr;
    int bytes = 0;
};

template <class Sample, class Endian>
Format pcm()
{
    using A = juce::AudioData;
    using Input = A::Pointer<Sample, Endian, A::NonInterleaved, A::Const>;
    using Output = A::Pointer<Sample, Endian, A::NonInterleaved, A::NonConst>;
    using FloatIn = A::Pointer<A::Float32, A::NativeEndian, A::NonInterleaved, A::Const>;
    using FloatOut = A::Pointer<A::Float32, A::NativeEndian, A::NonInterleaved, A::NonConst>;
    return {
        [](float* dest, const void* src, int n) { FloatOut{ dest }.convertSamples(Input{ src }, n); },
        [](void* dest, const float* src, int n) { Output{ dest }.convertSamples(FloatIn{ src }, n); },
        Input::getBytesPerSample()
    };
}

Format formatFor(ASIOSampleType type)
{
    using A = juce::AudioData;
    switch (type)
    {
        case ASIOSTInt16LSB:   return pcm<A::Int16, A::LittleEndian>();
        case ASIOSTInt16MSB:   return pcm<A::Int16, A::BigEndian>();
        case ASIOSTInt24LSB:   return pcm<A::Int24, A::LittleEndian>();
        case ASIOSTInt24MSB:   return pcm<A::Int24, A::BigEndian>();
        case ASIOSTInt32LSB:   return pcm<A::Int32, A::LittleEndian>();
        case ASIOSTInt32MSB:   return pcm<A::Int32, A::BigEndian>();
        case ASIOSTFloat32LSB: return pcm<A::Float32, A::LittleEndian>();
        case ASIOSTFloat32MSB: return pcm<A::Float32, A::BigEndian>();
        default: return {};
    }
}

struct Layout
{
    juce::StringArray inputs, outputs;
    std::vector<Format> inputFormats, outputFormats;
    juce::Array<int> sizes;
    int preferred = 0;

    bool read(AsioDriver& driver)
    {
        ASIOInt32 ins = 0, outs = 0, low = 0, high = 0, step = 0;
        if (driver.getChannels(&ins, &outs) != ASE_OK || ins < 0 || outs < 0
            || ins > maxChannels || outs > maxChannels || ins + outs == 0
            || driver.getBufferSize(&low, &high, &preferred, &step) != ASE_OK
            || low < 1 || high < low || low > maxFrames || preferred < low || preferred > high
            || step < -1 || (step == 0 && low != high))
            return false;

        for (int n = low; n <= high && n <= maxFrames;)
        {
            sizes.add(n);
            if (step == 0 || step > maxFrames - n) break;
            n = step == -1 ? n * 2 : n + step;
        }
        if (!sizes.contains(preferred)) return false;

        for (const bool input : { true, false })
        {
            for (int channel = 0; channel < (input ? ins : outs); ++channel)
            {
                ASIOChannelInfo info {};
                info.isInput = input ? ASIOTrue : ASIOFalse;
                info.channel = channel;
                if (driver.getChannelInfo(&info) != ASE_OK) return false;
                info.name[sizeof(info.name) - 1] = 0;
                auto name = juce::String::fromUTF8(info.name).trim();
                if (name.isEmpty()) name = juce::String(input ? "Input " : "Output ") + juce::String(channel + 1);
                (input ? inputs : outputs).add(name);
                (input ? inputFormats : outputFormats).push_back(formatFor(info.type));
            }
        }
        return true;
    }
};

class Device final : public juce::AudioIODevice, private juce::Timer
{
public:
    Device(const juce::String& name, std::shared_ptr<Module> m)
        : AudioIODevice(name, "ASIO"), module(std::move(m)), driver(module->instantiate())
    {
        if (!driver || driver->getSampleRate(&rate) != ASE_OK || !std::isfinite(rate)
            || rate <= 0 || !layout.read(*driver))
        {
            error = "Could not initialise the Linux ASIO driver.";
            return;
        }
        for (const double hz : { 8000., 11025., 16000., 22050., 32000., 44100., 48000.,
                                 64000., 88200., 96000., 176400., 192000., 352800., 384000. })
            if (hz == rate || driver->canSampleRate(hz) == ASE_OK) rates.add(hz);
        rates.addIfNotAlreadyThere(rate);
    }

    ~Device() override { close(); }

    juce::StringArray getOutputChannelNames() override { return layout.outputs; }
    juce::StringArray getInputChannelNames() override { return layout.inputs; }
    juce::Array<double> getAvailableSampleRates() override { return rates; }
    juce::Array<int> getAvailableBufferSizes() override { return layout.sizes; }
    int getDefaultBufferSize() override { return layout.preferred; }
    bool isOpen() override { return allocated; }
    bool isPlaying() override { return listener.load() != nullptr && !fault.load(); }
    juce::String getLastError() override { return error; }
    int getCurrentBufferSizeSamples() override { return frames; }
    double getCurrentSampleRate() override { return rate; }
    int getCurrentBitDepth() override { return bits; }
    juce::BigInteger getActiveOutputChannels() const override { return outputs; }
    juce::BigInteger getActiveInputChannels() const override { return inputs; }
    int getOutputLatencyInSamples() override { return outLatency; }
    int getInputLatencyInSamples() override { return inLatency; }
    int getXRunCount() const noexcept override { return xruns.load(); }

    juce::String open(const juce::BigInteger& in, const juce::BigInteger& out, double hz, int block) override
    {
        close();
        if (!rates.contains(hz) || (in.isZero() && out.isZero()))
            return error = "Unsupported Linux ASIO rate or empty channel selection.";
        Device* empty = nullptr;
        if (!owner.compare_exchange_strong(empty, this))
            return error = "Another Linux ASIO stream is active.";

        const auto fail = [this](const char* reason)
        {
            close();
            return error = reason;
        };
        error.clear();
        fault.store(false);
        if ((hz != rate && driver->setSampleRate(hz) != ASE_OK)
            || driver->getSampleRate(&rate) != ASE_OK || rate != hz)
            return fail("Linux ASIO driver rejected the sample rate.");

        // Channel formats and buffer constraints may change with the rate.
        layout = {};
        if (!layout.read(*driver) || !layout.sizes.contains(block))
            return fail("Unsupported Linux ASIO buffer size at this rate.");
        frames = block;
        bits = 32;
        inputs = in;
        outputs = out;
        if (!prepareChannels(inputs, true) || !prepareChannels(outputs, false))
            return fail("Unsupported Linux ASIO channel or sample format.");

        const int count = static_cast<int>(buffers.size());
        scratch.setSize(count, frames);
        scratch.clear();
        inputPointers.resize(inputCount + 1, nullptr);
        outputPointers.resize(count - inputCount + 1, nullptr);
        for (int i = 0; i < count; ++i)
            if (i < inputCount) inputPointers[i] = scratch.getReadPointer(i);
            else outputPointers[i - inputCount] = scratch.getWritePointer(i);

        if (driver->createBuffers(buffers.data(), count, frames, &callbacks) != ASE_OK)
            return fail("Linux ASIO buffer creation failed.");
        allocated = true;
        for (int i = 0; i < count; ++i)
            for (auto* data : buffers[i].buffers)
            {
                if (data == nullptr) return fail("Linux ASIO returned a null buffer.");
                if (i >= inputCount) std::memset(data, 0, size_t(frames) * formats[i].bytes);
            }

        if (driver->getLatencies(&inLatency, &outLatency) != ASE_OK)
            inLatency = outLatency = 0;
        readySupported = driver->outputReady() == ASE_OK;
        xruns.store(driver->future(kAsioCanReportOverload, nullptr) == ASE_SUCCESS ? 0 : -1);
        if (fault.load()) return fail("Linux ASIO configuration changed while opening.");
        return {};
    }

    void close() override
    {
        stop();
        if (allocated) driver->disposeBuffers();
        allocated = false;
        Device* self = this;
        if (owner.compare_exchange_strong(self, nullptr)) drain();
        inputs.clear();
        outputs.clear();
        buffers.clear();
        formats.clear();
        inputPointers.clear();
        outputPointers.clear();
        frames = inputCount = inLatency = outLatency = 0;
    }

    void start(juce::AudioIODeviceCallback* cb) override
    {
        stop();
        if (!allocated || cb == nullptr || fault.load()) return;
        cb->audioDeviceAboutToStart(this);
        listener.store(cb);
        streaming.store(true);
        if (driver->start() != ASE_OK)
        {
            error = "Linux ASIO driver refused to start.";
            stop();
            cb->audioDeviceError(error);
            return;
        }
        startTimer(100);
    }

    void stop() override
    {
        stopTimer();
        if (auto* cb = listener.exchange(nullptr))
        {
            streaming.store(false);
            driver->stop();
            drain();
            cb->audioDeviceStopped();
        }
    }

private:
    bool prepareChannels(const juce::BigInteger& mask, bool input)
    {
        const auto& available = input ? layout.inputFormats : layout.outputFormats;
        if (mask.getHighestBit() >= static_cast<int>(available.size())) return false;
        for (int n = mask.findNextSetBit(0); n >= 0; n = mask.findNextSetBit(n + 1))
        {
            const auto format = available[n];
            if (format.bytes == 0) return false;
            formats.push_back(format);
            bits = std::min(bits, format.bytes * 8);
            ASIOBufferInfo info {};
            info.channelNum = n;
            info.isInput = input ? ASIOTrue : ASIOFalse;
            buffers.push_back(info);
            if (input) ++inputCount;
        }
        return true;
    }

    // ASIO has process-wide callbacks with no context pointer. Count readers
    // before looking up the stream. Only the control thread waits for exit.
    struct Reader
    {
        Reader() { readers.fetch_add(1); device = owner.load(); }
        ~Reader() { readers.fetch_sub(1); }
        Device* device;
    };

    static void drain()
    {
        while (readers.load() != 0) std::this_thread::yield();
    }

    void timerCallback() override
    {
        if (!fault.load()) return;
        error = "Linux ASIO stream changed or stopped. Reopen the device in Audio Settings.";
        if (auto* cb = listener.load()) cb->audioDeviceError(error);
        close();
    }

    static void sampleRateChanged(ASIOSampleRate)
    {
        const Reader reader;
        if (reader.device != nullptr) reader.device->fault.store(true);
    }

    static ASIOInt32 message(ASIOInt32 selector, ASIOInt32 value, void*, double*)
    {
        if (selector == kAsioSelectorSupported)
            return value == kAsioEngineVersion || value == kAsioOverload || value == kAsioResetRequest
                || value == kAsioResyncRequest || value == kAsioLatenciesChanged;
        if (selector == kAsioEngineVersion) return 2;
        const Reader reader;
        auto* d = reader.device;
        if (d == nullptr) return 0;
        if (selector == kAsioOverload || selector == kAsioResyncRequest)
        {
            if (d->xruns.load() < 0) d->xruns.store(1);
            else d->xruns.fetch_add(1);
            return 1;
        }
        if (selector == kAsioResetRequest || selector == kAsioLatenciesChanged)
        {
            d->fault.store(true);
            return 1;
        }
        return 0;
    }

    static void switched(ASIOInt32 index, ASIOBool)
    {
        const Reader reader;
        if (auto* d = reader.device)
        {
            if (index != 0 && index != 1) d->fault.store(true);
            else if (d->streaming.load()) d->process(index);
        }
    }

    void process(int index)
    {
        const auto count = static_cast<int>(buffers.size());
        auto* cb = listener.load();
        if (cb != nullptr && !fault.load())
        {
            for (int i = 0; i < inputCount; ++i)
                formats[i].read(scratch.getWritePointer(i), buffers[i].buffers[index], frames);
            for (int i = inputCount; i < count; ++i)
                juce::FloatVectorOperations::clear(scratch.getWritePointer(i), frames);
            cb->audioDeviceIOCallbackWithContext(inputPointers.data(), inputCount, outputPointers.data(),
                                                 count - inputCount, frames, {});
            for (int i = inputCount; i < count; ++i)
                formats[i].write(buffers[i].buffers[index], scratch.getReadPointer(i), frames);
        }
        else
        {
            for (int i = inputCount; i < count; ++i)
                std::memset(buffers[i].buffers[index], 0, size_t(frames) * formats[i].bytes);
        }
        if (readySupported) driver->outputReady();
    }

    inline static std::atomic<Device*> owner { nullptr };
    inline static std::atomic<unsigned> readers { 0 };
    std::shared_ptr<Module> module;
    std::unique_ptr<AsioDriver> driver;
    ASIOCallbacks callbacks { switched, sampleRateChanged, message, nullptr };
    std::atomic<juce::AudioIODeviceCallback*> listener { nullptr };
    std::atomic<bool> fault { false };
    std::atomic<bool> streaming { false };
    std::atomic<int> xruns { -1 };
    juce::String error;
    juce::Array<double> rates;
    Layout layout;
    double rate = 0;
    int frames = 0, bits = 32, inputCount = 0, inLatency = 0, outLatency = 0;
    bool allocated = false, readySupported = false;
    juce::BigInteger inputs, outputs;
    std::vector<ASIOBufferInfo> buffers;
    std::vector<Format> formats;
    juce::AudioBuffer<float> scratch;
    std::vector<const float*> inputPointers;
    std::vector<float*> outputPointers;
};

class Type final : public juce::AudioIODeviceType
{
public:
    Type(std::shared_ptr<Module> m, juce::String n, bool in, bool out)
        : AudioIODeviceType("ASIO"), module(std::move(m)), name(std::move(n)), hasInputs(in), hasOutputs(out) {}

    // One explicit driver per process. Do not open a second driver on refresh.
    void scanForDevices() override {}
    juce::StringArray getDeviceNames(bool input) const override
    {
        return (input ? hasInputs : hasOutputs) ? juce::StringArray {name} : juce::StringArray {};
    }
    int getDefaultDeviceIndex(bool input) const override { return (input ? hasInputs : hasOutputs) ? 0 : -1; }
    int getIndexOfDevice(juce::AudioIODevice* d, bool input) const override
    {
        return d != nullptr && d->getTypeName() == getTypeName() && d->getName() == name
            ? getDefaultDeviceIndex(input) : -1;
    }
    bool hasSeparateInputsAndOutputs() const override { return false; }
    juce::AudioIODevice* createDevice(const juce::String& out, const juce::String& in) override
    {
        if ((out.isEmpty() && in.isEmpty()) || (out.isNotEmpty() && (!hasOutputs || out != name))
            || (in.isNotEmpty() && (!hasInputs || in != name))) return nullptr;
        return new Device(name, module);
    }

private:
    std::shared_ptr<Module> module;
    juce::String name;
    bool hasInputs, hasOutputs;
};
}

void registerIfAvailable(juce::AudioDeviceManager& manager)
{
    const auto path = juce::SystemStats::getEnvironmentVariable("OPENSTUDIO_LINUX_ASIO_DRIVER", {});
    if (path.isEmpty()) return;
    // Initialise JUCE's lazy built-ins before appending the optional device.
    for (auto* type : manager.getAvailableDeviceTypes())
        if (type->getTypeName() == "ASIO") return;
    auto module = std::make_shared<Module>();
    if (juce::File::isAbsolutePath(path) && juce::File(path).existsAsFile() && module->library.open(path))
        module->create = reinterpret_cast<Factory>(module->library.getFunction("openstudioCreateASIODriverV1"));
    if (module->create != nullptr)
    {
        auto driver = module->instantiate();
        Layout layout;
        if (driver && layout.read(*driver))
        {
            char label[kASIODriverNameLength] {};
            driver->getDriverName(label);
            label[sizeof(label) - 1] = 0;
            const auto name = juce::String::fromUTF8(label).trim();
            if (name.isNotEmpty())
            {
                manager.addAudioDeviceType(std::make_unique<Type>(module, name,
                    !layout.inputs.isEmpty(), !layout.outputs.isEmpty()));
                return;
            }
        }
    }
    juce::Logger::writeToLog("Linux ASIO driver unavailable. Check the absolute driver path, SDK and factory ABI.");
}
}
#else
void LinuxASIO::registerIfAvailable(juce::AudioDeviceManager&) {}
#endif
