// Host subprocess only. The Python parent supplies a new private directory
// for every case, checks SIGKILL and reopens the bytes in a new process.
#include "InputQueue.h"
#include "TakeFile.h"
#include <cassert>
#include <csignal>
#include <fstream>
#include <vector>

namespace {
constexpr auto wav = "take-test.wav";
constexpr auto part = "take-test.wav.part";
std::string mode;

[[noreturn]] void crash() {
    ::kill(::getpid(), SIGKILL);
    ::_exit(125);
}

struct FaultDisk : studio::TakeDisk {
    inline static ssize_t remaining = -1;
    inline static bool fullOnSync = false;
    static ssize_t writeSome(int fd, const void* data, size_t bytes) {
        if (remaining == 0) { errno = ENOSPC; return -1; }
        if (remaining < 0) return TakeDisk::writeSome(fd, data, bytes);
        const auto n = TakeDisk::writeSome(fd, data, std::min(bytes, static_cast<size_t>(remaining)));
        if (n > 0) remaining -= n;
        return n;
    }
    static int sync(int fd) {
        if (fullOnSync) { errno = ENOSPC; return -1; }
        return TakeDisk::sync(fd);
    }
    static int publish(const char* source, const char* dest) {
        if (mode == "full-publish") { errno = ENOSPC; return -1; }
        if (mode == "kill-before-link") crash();
        // The competing name arrives after all preliminary existence checks.
        if (mode == "collision") std::ofstream(dest, std::ios::binary) << "earlier recording";
        const auto result = TakeDisk::publish(source, dest);
        if (mode == "kill-after-link" && result == 0) crash();
        return result;
    }
};
using Writer = studio::TakeWriter<FaultDisk>;

void capture() {
    Writer take;
    assert(take.begin(wav, 8000, 2));
    std::vector<int16_t> signal;
    for (int i = 1; i <= 8192; ++i) {
        signal.push_back(static_cast<int16_t>(i));
        signal.push_back(static_cast<int16_t>(-i));
    }
    studio::InputQueue queue;
    auto drain = [&] {
        return queue.drain([&](const int16_t* pcm, uint32_t count) {
            return take.append(pcm, count / 2);
        });
    };
    assert(queue.push(signal.data(), signal.size()) && drain());
    assert(take.savedFrames() == 8192 && take.savedBlocks() == 1);
    if (mode == "kill-capture") crash();
    if (mode == "shortened") {
        assert(::truncate(part, 44 + 8000 * 4) == 0);
        assert(!take.finish());
        return;
    }
    if (mode == "replaced") {
        assert(::rename(part, "untouched") == 0);
        Writer replacement;
        assert(replacement.begin(wav, 8000, 2));
        assert(replacement.append(signal.data(), 8192));
        assert(!take.finish() && !take.discardEmpty());
        return;
    }
    assert(queue.push(signal.data(), signal.size()));
    if (mode == "kill-short-write") FaultDisk::remaining = 11; // two frames plus three bytes
    else if (mode == "kill-sync-error") FaultDisk::fullOnSync = true;
    else assert(false);
    assert(!drain() && errno == ENOSPC);
    assert(take.savedFrames() == 8192 && take.savedBlocks() == 1);
    FaultDisk::remaining = -1;
    FaultDisk::fullOnSync = false;
    assert(!drain()); // no retry behind a torn frame when space returns
    crash();
}
} // namespace

int main(int argc, char** argv) {
    assert(argc == 2);
    mode = argv[1];
    if (mode == "kill-capture" || mode == "kill-short-write" || mode == "kill-sync-error"
        || mode == "shortened" || mode == "replaced") {
        capture();
    } else if (mode == "empty-replaced") {
        Writer take, replacement;
        assert(take.begin(wav, 8000));
        assert(::rename(part, "untouched") == 0);
        assert(replacement.begin(wav, 8000));
        assert(!take.discardEmpty());
    } else if (mode == "recover") {
        assert(studio::TakeFile::seal(wav));
    } else if (mode == "refuse") {
        assert(!studio::TakeFile::seal(wav));
    } else {
        if (mode == "full-header") FaultDisk::remaining = 6;
        if (mode == "full-sync") FaultDisk::fullOnSync = true;
        assert(!Writer::seal(wav));
        if (mode == "collision") assert(errno == EEXIST);
        else assert(errno == ENOSPC);
    }
}
