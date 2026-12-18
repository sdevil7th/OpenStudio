// Synthetic test fixture only. No hardware I/O. Link with LinuxAsioFactory.cpp.
#include <common/asiodrvr.h>
#include <atomic>
#include <chrono>
#include <cstdlib>
#include <cstring>
#include <string>
#include <thread>
#include <vector>

namespace
{
class TestDriver final : public AsioDriver
{
public:
    ~TestDriver() override { stop(); }
    ASIOBool init(void*) override { return mode == "init-fail" ? ASIOFalse : ASIOTrue; }
    void getDriverName(char* label) override { std::strcpy(label, "Synthetic ASIO"); }
    ASIOError getChannels(ASIOInt32* inputs, ASIOInt32* outputs) override
    {
        *inputs = *outputs = 4;
        return ASE_OK;
    }
    ASIOError getLatencies(ASIOInt32* in, ASIOInt32* out) override
    {
        *in = frames;
        *out = frames * 2;
        return ASE_OK;
    }
    ASIOError getBufferSize(ASIOInt32* low, ASIOInt32* high, ASIOInt32* preferred, ASIOInt32* step) override
    {
        *low = 16;
        *high = 512;
        *preferred = 64;
        *step = -1;
        return ASE_OK;
    }
    ASIOError canSampleRate(double hz) override { return hz == 44100 || hz == 48000 ? ASE_OK : ASE_InvalidParameter; }
    ASIOError getSampleRate(double* hz) override { *hz = rate; return ASE_OK; }
    ASIOError setSampleRate(double hz) override
    {
        if (canSampleRate(hz) != ASE_OK) return ASE_InvalidParameter;
        rate = hz;
        return ASE_OK;
    }
    ASIOError getChannelInfo(ASIOChannelInfo* ch) override
    {
        if (ch->channel < 0 || ch->channel >= 4) return ASE_InvalidParameter;
        constexpr ASIOSampleType types[] = { ASIOSTFloat32LSB, ASIOSTInt16LSB, ASIOSTInt24LSB, ASIOSTInt32MSB };
        ch->type = mode == "unsupported" ? ASIOSTFloat64LSB : types[ch->channel];
        return ASE_OK;
    }
    ASIOError createBuffers(ASIOBufferInfo* info, ASIOInt32 count, ASIOInt32 size, ASIOCallbacks* cb) override
    {
        if (size < 16 || size > 512 || (size & (size - 1)) != 0 || count <= 0 || count > 8)
            return ASE_InvalidParameter;
        callbacks = *cb;
        frames = size;
        storage.resize(count * 2);
        for (int i = 0; i < count; ++i)
        {
            if (!info[i].isInput) outputs.push_back({i, info[i].channelNum});
            for (int slot = 0; slot < 2; ++slot)
            {
                auto& bytes = storage[i * 2 + slot];
                bytes.assign(frames * 4, 0);
                info[i].buffers[slot] = bytes.data();
                if (!info[i].isInput) continue;
                // +0.5 in each channel's encoding on little-endian test hosts.
                for (int n = 0; n < frames; ++n)
                {
                    switch (info[i].channelNum)
                    {
                        case 0: bytes[4 * n + 3] = 0x3f; break;
                        case 1: bytes[2 * n + 1] = 0x40; break;
                        case 2: bytes[3 * n + 2] = 0x40; break;
                        case 3: bytes[4 * n] = 0x40; break;
                    }
                }
            }
        }
        if (mode == "null") info[0].buffers[1] = nullptr;
        return ASE_OK;
    }
    ASIOError disposeBuffers() override { stop(); storage.clear(); outputs.clear(); return ASE_OK; }
    ASIOError start() override
    {
        if (mode == "start-fail" || running.exchange(true)) return ASE_HWMalfunction;
        const bool reset = mode == "reset";
        const bool overload = mode == "overload";
        const bool verify = mode == "loopback";
        clock = std::thread([this, reset, overload, verify]
        {
            using namespace std::chrono;
            const auto interval = nanoseconds(static_cast<long long>(1.e9 * frames / rate));
            auto next = steady_clock::now();
            for (unsigned n = 0; running.load(); ++n)
            {
                callbacks.bufferSwitch(n & 1, ASIOTrue);
                if (verify && n == 1)
                {
                    // Loopback copies +0.5. Verify each output independently
                    // using the input fixture bytes for that physical channel.
                    for (const auto& output : outputs)
                        if (storage[output.first * 2 + 1] != storage[output.second * 2 + 1])
                            callbacks.asioMessage(kAsioOverload, 0, nullptr, nullptr);
                }
                if (n == 5 && (reset || overload))
                    callbacks.asioMessage(reset ? kAsioResetRequest : kAsioOverload, 0, nullptr, nullptr);
                next += interval;
                std::this_thread::sleep_until(next);
            }
        });
        return ASE_OK;
    }
    ASIOError stop() override
    {
        running.store(false);
        if (clock.joinable()) clock.join();
        return ASE_OK;
    }

private:
    const std::string mode = std::getenv("OPENSTUDIO_TEST_ASIO_MODE") ? std::getenv("OPENSTUDIO_TEST_ASIO_MODE") : "";
    std::atomic<bool> running { false };
    std::thread clock;
    ASIOCallbacks callbacks {};
    std::vector<std::vector<unsigned char>> storage;
    std::vector<std::pair<int, int>> outputs;
    double rate = 48000;
    int frames = 0;
};
}

AsioDriver* getDriver() { return new TestDriver(); }
