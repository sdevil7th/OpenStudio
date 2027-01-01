#include "CaptureChannels.h"
#include "InputQueue.h"
#include "MonitorQueue.h"
#include "TakeFile.h"
#include <algorithm>
#include <array>
#include <cassert>
#include <cstdint>
#include <fstream>

using namespace studio;

static void monitorBoundaries() {
    MonitorQueue q;
    std::array<int16_t, 12> stereo {};
    assert(!q.configure(0, 192));
    assert(!q.configure(192, 8192));
    assert(!q.render(stereo.data(), 4));
    assert(q.configure(3, 4));
    assert(!q.render(stereo.data(), MonitorQueue::capacity));

    constexpr int16_t raw[] = { -32768, 32767, -40, 0, 8, -8, 4, 40 };
    q.push(raw, 4);
    stereo.fill(101);
    assert(q.render(stereo.data(), 4));
    for (size_t i = 0; i < 8; ++i) assert(stereo[i] == 0);
    for (size_t i = 8; i < 12; ++i) assert(stereo[i] == 101);
    q.push(raw + 4, 4);
    assert(q.render(stereo.data(), 4));
    for (size_t i = 0; i < 8; ++i) assert(stereo[i] == raw[i / 2] / 4);
    assert(q.render(stereo.data(), 4));
    for (size_t i = 0; i < 8; ++i) assert(stereo[i] == raw[4 + i / 2] / 4);
    assert(q.render(stereo.data(), 4));
    assert(q.render(stereo.data(), 4));
    assert(q.underrunCount() == 1); // Once per starvation, not every silent callback.
    for (size_t i = 0; i < 8; ++i) assert(stereo[i] == 0);

    std::array<int16_t, MonitorQueue::capacity> backlog {};
    for (size_t i = 0; i < backlog.size(); ++i) backlog[i] = static_cast<int16_t>(i);
    q.push(backlog.data(), backlog.size());
    q.push(raw, 4);
    assert(q.render(stereo.data(), 4));
    for (size_t i = 0; i < 8; ++i) assert(stereo[i] == backlog[backlog.size() - 8 + i / 2] / 4);
    assert(q.droppedFrames() == MonitorQueue::capacity - 4);
}

static void monitorFilter() {
    for (int rate : {44100, 48000, 96000}) {
        MonitorQueue q;
        assert(!q.configure(4, 4, 1));
        assert(q.configure(128, 128, rate));
        std::array<int16_t, 128> step {};
        std::array<int16_t, 256> stereo {};
        step.fill(32767);
        q.push(step.data(), step.size());
        for (int i = 0; i < 32; ++i) {
            q.push(step.data(), step.size());
            assert(q.render(stereo.data(), 128));
            if (i == 0) assert(stereo[0] > 8000 && stereo[0] == stereo[1]);
        }
        assert(stereo.back() == 0);
        step.fill(-32768);
        q.push(step.data(), step.size());
        assert(q.render(stereo.data(), 128));
        q.push(step.data(), step.size());
        assert(q.render(stereo.data(), 128));
        assert(stereo[0] == -8192 && stereo[1] == -8192);
        for (auto frame : stereo) assert(frame >= -8192 && frame <= 8191);
        for (auto original : step) assert(original == -32768);
    }
}

static void selectionAndRouting() {
    CaptureChannels source;
    int32_t routes[] = {17, 33};
    const int16_t samples[] = {-32768, 3000, 0, -7, 45, 32767};
    assert(!source.configure(-1, 17));
    assert(!source.configure(4, 17));
    assert(!source.configure(CaptureChannels::mono, -1));
    assert(!source.configure(CaptureChannels::right, 0));
    assert(source.configure(CaptureChannels::mono, 0));
    assert(source.inputs() == 1 && source.channels() == 1);
    assert(source.accepts(nullptr, 0));
    assert(source.matches(1, 0) && source.matches(1, 1) && source.matches(1, 2));
    assert(!source.matches(2, 2));
    assert(source.select(samples, 3) == samples);
    assert(!source.select(nullptr, 1));
    assert(!source.select(samples, -1));
    assert(!source.select(samples, CaptureChannels::capacity + 1));

    for (int choice : {CaptureChannels::left, CaptureChannels::right, CaptureChannels::stereo}) {
        assert(source.configure(choice, 17));
        assert(source.inputs() == 2);
        assert(!source.matches(2, 1) && !source.matches(1, 2));
        assert(source.matches(2, 0) && source.matches(2, 2));
        assert(source.accepts(routes, 1));
        assert(!source.accepts(routes + 1, 1));
        assert(!source.accepts(routes, 2));
        assert(!source.accepts(nullptr, 1));
        assert(!source.accepts(routes, 0));
        const auto* result = source.select(samples, 3);
        if (choice == CaptureChannels::stereo) {
            assert(source.channels() == 2 && result == samples);
        } else {
            assert(source.channels() == 1);
            for (int i = 0; i < 3; ++i)
                assert(result[i] == samples[2 * i + (choice == CaptureChannels::right)]);
        }
        const auto name = std::to_string(choice) + ".wav";
        TakeFile take;
        assert(take.begin(name, 48000, source.channels()));
        assert(take.append(result, 3));
        assert(take.frameCount() == 3);
        assert(TakeFile::seal(name));
    }
    TakeFile invalid;
    assert(!invalid.begin("invalid.wav", 48000, 0));
    assert(!invalid.begin("invalid.wav", 48000, 3));
    assert(invalid.begin("damaged.wav", 48000, 2));
    assert(invalid.append(samples, 3));
    std::fstream("damaged.wav.part", std::ios::in | std::ios::out).seekp(22).put(1);
    assert(!TakeFile::seal("damaged.wav")); // Byte rate and block size still describe stereo.
    assert(!TakeFile::seal("invalid.wav"));
}

static void stereoMonitor() {
    MonitorQueue raw, filter;
    assert(!raw.configure(4, 4, 0, 3));
    assert(raw.configure(4, 4, 0, 2));
    assert(filter.configure(4, 4, 48000, 2));
    constexpr int16_t input[] = {32767,0, -300,0, 15000,0, -32768,0};
    std::array<int16_t, 8> output {};
    for (int i = 0; i < 2; ++i) {
        raw.push(input, 4);
        filter.push(input, 4);
    }
    assert(raw.render(output.data(), 4));
    for (int i = 0; i < 8; ++i) assert(output[i] == input[i] / 4);
    assert(filter.render(output.data(), 4));
    assert(output[0] > 0 && output[0] < 8191);
    for (int i = 1; i < 8; i += 2) assert(output[i] == 0); // No cross-channel leakage.
}

static void longStereoCapture() {
    constexpr uint32_t rate = 48000, seconds = 900, burst = 192;
    static_assert(rate * seconds % burst == 0);
    InputQueue input;
    MonitorQueue monitor;
    CaptureChannels pair;
    assert(pair.configure(CaptureChannels::stereo, 17));
    assert(monitor.configure(burst, burst, 0, pair.channels()));
    std::array<int16_t, burst * 2> pcm {}, out {}, previous {};
    {
        TakeFile take;
        assert(take.begin("pair.wav", rate, pair.channels()));
        constexpr auto blocks = seconds * rate / burst;
        for (uint32_t block = 0; block < blocks; ++block) {
            pcm[0] = block % (rate / burst) == 0 ? static_cast<int16_t>(block / (rate / burst) + 1) : 0;
            pcm.back() = (block + 1) % (rate / burst) == 0 ? -static_cast<int16_t>(block / (rate / burst) + 1) : 0;
            const auto* data = pair.select(pcm.data(), burst);
            assert(input.push(data, burst * pair.channels()));
            monitor.push(data, burst);
            assert(monitor.render(out.data(), burst));
            for (size_t i = 0; i < out.size(); ++i) assert(out[i] == previous[i] / 4);
            previous = pcm;
            if (block % 5 == 4 || block + 1 == blocks) {
                assert(input.drain([&](const int16_t* samples, uint32_t count) {
                    return count % pair.channels() == 0 && take.append(samples, count / pair.channels());
                }));
            }
        }
        assert(take.frameCount() == rate * seconds);
        assert(monitor.droppedFrames() == 0 && monitor.underrunCount() == 0);
    }
    // Drop a torn stereo frame at process death, including its first complete sample.
    std::ofstream("pair.wav.part", std::ios::app | std::ios::binary).write("XYZ", 3);
    assert(TakeFile::seal("pair.wav"));
    assert(!TakeFile::seal("pair.wav"));
}

static void longCapture() {
    constexpr uint32_t rate = 48000, seconds = 900, burst = 192;
    static_assert(rate * seconds % burst == 0);
    InputQueue input;
    MonitorQueue monitor;
    assert(monitor.configure(burst, burst));
    std::array<int16_t, burst> mono {};
    std::array<int16_t, 2 * burst> stereo {};
    {
        TakeFile take;
        assert(take.begin("long.wav", rate));
        constexpr auto blocks = seconds * rate / burst;
        for (uint32_t block = 0; block < blocks; ++block) {
            // One synthetic impulse per second, ascending amplitude. Verify
            // every block even when the monitor misses several callbacks.
            mono[0] = block % (rate / burst) == 0 ? static_cast<int16_t>(block / (rate / burst) + 1) : 0;
            if (block + 1 == blocks) mono[burst - 1] = -32768;
            assert(input.push(mono.data(), burst));
            monitor.push(mono.data(), burst);
            if ((block % 5000) >= 100) assert(monitor.render(stereo.data(), burst));
            if (block % 4 == 3 || block + 1 == blocks) {
                assert(input.drain([&](const int16_t* samples, uint32_t count) {
                    return take.append(samples, count);
                }));
            }
        }
        assert(take.frameCount() == rate * seconds);
        assert(monitor.droppedFrames() > 0);
    } // Simulate termination before final header commit.
    std::ofstream("long.wav.part", std::ios::app | std::ios::binary).put('X');
    assert(TakeFile::seal("long.wav"));
    assert(!TakeFile::seal("long.wav"));
}

int main() {
    monitorBoundaries();
    monitorFilter();
    selectionAndRouting();
    stereoMonitor();
    longCapture();
    longStereoCapture();
}
