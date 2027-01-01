#include "InputQueue.h"
#include "CaptureLease.h"
#include "TakeFile.h"
#include <array>
#include <cassert>
#include <csignal>
#include <sys/resource.h>
#include <fstream>
#include <thread>
#include <vector>

using namespace studio;

static void interruptionAtPublication() {
    CaptureRoute route;
    const int32_t ids[] = {17, 29};
    assert(route.accepts(nullptr, 0, true));
    assert(!route.accepts(ids, 2));
    assert(route.accepts(ids, 1) && route.device() == 17);
    assert(route.accepts(ids, 1, true));
    assert(!route.accepts(nullptr, 0, true));
    assert(!route.accepts(ids + 1, 1) && route.device() == 17);
    CaptureLease lease;
    assert(!lease.accepts(0) && !lease.listening(0));
    lease.grant(1, false);
    assert(lease.accepts(1) && !lease.listening(1));
    InputQueue q;
    // Place the write cursor two stereo frames before the wrap. Keep an
    // accepted frame pending while a second callback loses foreground.
    std::vector<int16_t> padding(InputQueue::capacity - 6);
    assert(q.push(padding.data(), padding.size()));
    assert(q.drain([](const int16_t*, uint32_t) { return true; }));
    const int16_t pair[] = {11,-11,22,-22,33,-33};
    assert(q.pushIf(pair, 2, [&] { return lease.accepts(1); }));
    assert(!q.pushIf(pair, 6, [&] {
        lease.revoke(1);
        return lease.accepts(1);
    }));
    assert(!lease.accepts(1));
    std::vector<int16_t> captured;
    auto append = [&](const int16_t* pcm, uint32_t size) {
        captured.insert(captured.end(), pcm, pcm + size);
        return true;
    };
    assert(q.drain(append));
    assert((captured == std::vector<int16_t>{11,-11}));
    // Fresh monitored take, stale writer shutdown, and then a dry take.
    lease.grant(2, true);
    lease.revoke(1);
    assert(lease.accepts(2) && lease.listening(2));
    assert(!q.pushIf(pair, 6, [&] { return lease.accepts(1); }));
    assert(q.pushIf(pair, 6, [&] { return lease.accepts(2); }));
    lease.revoke(2);
    assert(!lease.accepts(2) && !lease.listening(2));
    assert(q.drain(append));
    assert((captured == std::vector<int16_t>{11,-11,11,-11,22,-22,33,-33}));
    lease.grant(3, false);
    lease.revoke(2);
    assert(lease.accepts(3) && !lease.listening(3));
}

static void boundedQueue() {
    InputQueue q;
    std::vector<int16_t> expected(InputQueue::capacity);
    for (size_t i = 0; i < expected.size(); ++i) expected[i] = static_cast<int16_t>(i);
    assert(!q.push(expected.data(), InputQueue::capacity + 1));
    assert(q.push(expected.data(), 17));
    assert(q.drain([](const int16_t*, uint32_t count) { return count == 17; }));
    assert(q.push(expected.data(), InputQueue::capacity)); // wraps
    assert(!q.push(expected.data(), 1));
    assert(!q.drain([](const int16_t*, uint32_t) { return false; }));
    std::vector<int16_t> result;
    assert(q.drain([&](const int16_t* input, uint32_t count) {
        result.insert(result.end(), input, input + count);
        return true;
    }));
    assert(result == expected);
    assert(q.drain([](const int16_t*, uint32_t) { return false; }));
}

static void concurrentTransfer() {
    InputQueue q;
    constexpr unsigned blocks = 5000;
    std::thread producer([&] {
        std::array<int16_t, 127> samples {};
        for (unsigned i = 0; i < blocks; ++i) {
            samples.fill(static_cast<int16_t>(i));
            while (!q.push(samples.data(), samples.size())) std::this_thread::yield();
        }
    });
    unsigned count = 0;
    while (count < blocks * 127) {
        assert(q.drain([&](const int16_t* input, uint32_t size) {
            for (uint32_t i = 0; i < size; ++i) {
                assert(input[i] == static_cast<int16_t>(count / 127));
                ++count;
            }
            return true;
        }));
        std::this_thread::yield();
    }
    producer.join();
}

static void takeRecovery() {
    constexpr int16_t samples[] = {-32768, 32767, 0, -1, 1};
    {
        TakeFile take;
        assert(!take.begin("invalid.wav", 0));
        assert(take.begin("recover.wav", 44100));
        assert(take.append(samples, 5));
        assert(take.frameCount() == 5);
        TakeFile duplicate;
        assert(!duplicate.begin("recover.wav", 48000));
        // Simulate process termination before final header update.
    }
    std::ofstream("recover.wav.part", std::ios::app | std::ios::binary).put('X');
    assert(TakeFile::seal("recover.wav"));
    assert(!TakeFile::seal("recover.wav"));
    TakeFile duplicate;
    assert(!duplicate.begin("recover.wav", 48000));
    {
        TakeFile collision;
        assert(collision.begin("existing.wav", 48000));
        assert(collision.append(samples, 5));
        std::ofstream("existing.wav") << "preserve";
        assert(!TakeFile::seal("existing.wav"));
    }
    {
        TakeFile empty;
        assert(empty.begin("empty.wav", 96000));
        assert(!TakeFile::seal("empty.wav"));
    }
    {
        TakeFile damaged;
        assert(damaged.begin("damaged.wav", 48000));
        assert(damaged.append(samples, 5));
        std::fstream("damaged.wav.part", std::ios::out | std::ios::in).put('X');
        assert(!TakeFile::seal("damaged.wav"));
    }
    {
        TakeFile regular;
        assert(regular.begin("regular.wav", 48000));
        std::array<int16_t, 512> input {};
        for (unsigned i = 0; i < 100; ++i) {
            assert(regular.append(input.data(), input.size()));
            const uint32_t durable = (i + 1) * 512 >= 48000 ? 94 : 0;
            assert(regular.savedBlocks() == durable);
            assert(regular.savedFrames() == durable * 512);
        }
        assert(regular.finish());
        assert(regular.savedBlocks() == 100);
        assert(regular.savedFrames() == 51200);
        assert(!regular.append(input.data(), input.size()));
        assert(!regular.finish());
    }
}

// Constrain only this test process so real write(2) short writes exercise
// the same path as a full volume without allocating large temporary files.
static void lowSpace() {
    struct rlimit previous {};
    assert(::getrlimit(RLIMIT_FSIZE, &previous) == 0);
    auto oldSignal = std::signal(SIGXFSZ, SIG_IGN);
    assert(oldSignal != SIG_ERR);
    auto limit = previous;
    limit.rlim_cur = 24;
    assert(::setrlimit(RLIMIT_FSIZE, &limit) == 0);
    TakeFile take;
    assert(!take.begin("no-header.wav", 48000));
    assert(::access("no-header.wav.part", F_OK) != 0 && errno == ENOENT);
    // Existing partial files never belong to this writer, even if empty.
    assert(!take.begin("empty.wav", 48000));
    assert(::access("empty.wav.part", F_OK) == 0);
    limit.rlim_cur = 44 + 8 + 3;
    assert(::setrlimit(RLIMIT_FSIZE, &limit) == 0);
    assert(take.begin("short.wav", 48000, 2));
    constexpr int16_t audio[] = {7,-7,11,-11};
    assert(take.append(audio, 2));
    assert(!take.append(audio, 2));
    assert(take.frameCount() == 2 && take.savedBlocks() == 0);
    assert(::setrlimit(RLIMIT_FSIZE, &previous) == 0);
    assert(std::signal(SIGXFSZ, oldSignal) != SIG_ERR);
    assert(take.finish());
    assert(take.savedFrames() == 2 && take.savedBlocks() == 1);
}

int main() {
    interruptionAtPublication();
    boundedQueue();
    concurrentTransfer();
    takeRecovery();
    lowSpace();
}
