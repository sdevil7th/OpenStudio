#pragma once

#include <algorithm>
#include <array>
#include <cerrno>
#include <cstdint>
#include <cstdio>
#include <fcntl.h>
#include <string>
#include <sys/stat.h>
#include <unistd.h>

namespace studio {

// All filesystem calls are on the serial disk worker. A host fixture can
// inject short writes or ENOSPC without filling the user's actual disk.
struct TakeDisk {
    static ssize_t writeSome(int fd, const void* data, size_t bytes) { return ::write(fd, data, bytes); }
    static int sync(int fd) { return ::fsync(fd); }
    static int publish(const char* part, const char* wav) {
#ifdef __ANDROID__
        // Android can deny hard links even inside getNoBackupFilesDir().
        // Never downgrade a rejected no-replace operation to overwriting.
        if (__builtin_available(android 30, *)) {
            return ::renameat2(AT_FDCWD, part, AT_FDCWD, wav, RENAME_NOREPLACE);
        }
        // API 27–29 only expose rename. QuickOwner serializes the only writer
        // in this app-private directory. Recheck immediately before publication.
        struct stat existing {};
        if (::lstat(wav, &existing) == 0 || errno != ENOENT) return -1;
        return ::rename(part, wav);
#else
        return ::link(part, wav);
#endif
    }
};

// App-private mono and stereo PCM16 recordings. Only the serial disk worker may open,
// recover or publish files. A .part remains recoverable after process death.
template<class Disk>
class TakeWriter {
public:
    TakeWriter() = default;
    TakeWriter(const TakeWriter&) = delete;
    TakeWriter& operator=(const TakeWriter&) = delete;
    ~TakeWriter() { if (fd >= 0) ::close(fd); }

    bool begin(const std::string& destination, uint32_t rate, uint32_t channels = 1) {
        if (fd >= 0 || !validRate(rate) || (channels != 1 && channels != 2) || !absent(destination))
            return false;
        frameBytes = 2 * channels;
        fd = ::open((destination + ".part").c_str(), O_CREAT | O_EXCL | O_WRONLY | O_CLOEXEC, 0600);
        if (fd < 0) return false;
        path = destination;
        const auto h = header(rate, 0, channels);
        syncInterval = rate;
        frames = synced = blocks = syncedBlocks = 0;
        failed = false;
        if (writeBytes(h.data(), h.size()) && syncFile(fd)) return true;

        discardEmpty();
        return false;
    }

    // A cancelled start owns only its own new, empty header. In particular
    // never unlink a replacement or a partial write with possible PCM.
    bool discardEmpty() {
        if (fd < 0) return false;
        const auto part = path + ".part";
        struct stat opened {};
        const bool removed = !frames && ::fstat(fd, &opened) == 0 && opened.st_size <= 44
            && samePart(part, opened) && ::unlink(part.c_str()) == 0;
        ::close(fd);
        fd = -1;
        return removed;
    }

    bool append(const int16_t* pcm, uint32_t count) {
        static_assert(__BYTE_ORDER__ == __ORDER_LITTLE_ENDIAN__, "PCM16 requires little-endian");
        if (fd < 0 || failed) return false;
        // Never append another block behind a torn frame, even if space
        // becomes available again before the final drain.
        if (count > maxBytes / frameBytes - frames || !writeBytes(pcm, count * frameBytes)) {
            failed = true;
            return false;
        }
        if (count == 0) return true;
        frames += count;
        ++blocks;
        if (frames - synced >= syncInterval) {
            if (!syncFile(fd)) { failed = true; return false; }
            synced = frames;
            syncedBlocks = blocks;
        }
        return true;
    }

    uint32_t frameCount() const noexcept { return frames; }

    // Sealing fsyncs the final partial interval too. Only publish the final
    // count once the WAV has been sealed and moved into place.
    bool finish() {
        if (fd < 0 || !sealFile(path, this)) return false;
        ::close(fd);
        fd = -1;
        synced = frames;
        syncedBlocks = blocks;
        return true;
    }

    // Published only after fsync, on the disk worker. A frame can span
    // multiple channels. Blocks count nonempty worker appends, never callbacks.
    uint32_t savedFrames() const noexcept { return synced; }
    uint32_t savedBlocks() const noexcept { return syncedBlocks; }

    // Derive the usable length from complete frames, never an untrusted
    // length field from a partially rewritten header. Corrupt files stay put.
    static bool seal(const std::string& destination) { return sealFile(destination, nullptr); }

private:
    static bool samePart(const std::string& part, const struct stat& opened) {
        struct stat named {};
        return S_ISREG(opened.st_mode) && ::lstat(part.c_str(), &named) == 0
            && named.st_dev == opened.st_dev && named.st_ino == opened.st_ino && named.st_nlink == 1;
    }

    static bool sealFile(const std::string& destination, TakeWriter* writer) {
        if (!absent(destination)) return false;
        const auto part = destination + ".part";
        TakeWriter take;
        take.fd = ::open(part.c_str(), O_RDWR | O_CLOEXEC | O_NOFOLLOW | O_NONBLOCK);
        if (take.fd < 0) return false;
        struct stat info {};
        Header h {};
        if (::fstat(take.fd, &info) != 0 || !samePart(part, info)
            || info.st_size < 46 || info.st_size > 44LL + maxBytes
            || ::read(take.fd, h.data(), h.size()) != static_cast<ssize_t>(h.size())) return false;
        const auto rate = uint32_t(h[24]) | uint32_t(h[25]) << 8 |
                          uint32_t(h[26]) << 16 | uint32_t(h[27]) << 24;
        const auto channels = static_cast<uint32_t>(h[22]);
        if (!validRate(rate) || (channels != 1 && channels != 2)) return false;
        const auto width = channels * 2;
        const auto bytes = static_cast<uint32_t>(info.st_size - 44) / width * width;
        if (!bytes) return false;
        if (writer) {
            // Reopening a path for sealing must never bless another file,
            // accept a truncated take, or append data beyond our write cursor.
            struct stat original {};
            if (::fstat(writer->fd, &original) != 0 || original.st_dev != info.st_dev
                || original.st_ino != info.st_ino || writer->syncInterval != rate || writer->frameBytes != width
                || ::lseek(writer->fd, 0, SEEK_CUR) != info.st_size || bytes / width < writer->frames)
                return false;
        }
        const auto finalHeader = header(rate, bytes, channels);
        for (size_t i = 0; i < 40; ++i) {
            if ((i < 4 || i >= 8) && h[i] != finalHeader[i]) return false;
        }
        if (::ftruncate(take.fd, 44LL + bytes) != 0 || ::lseek(take.fd, 0, SEEK_SET) != 0
            || !take.writeBytes(finalHeader.data(), finalHeader.size()) || !syncFile(take.fd))
            return false;
        // An atomic rename removes the source name. Only a link-based host
        // publisher can leave the original inode at both paths.
        if (!samePart(part, info) || Disk::publish(part.c_str(), destination.c_str()) != 0) return false;
        struct stat named {};
        if (::lstat(part.c_str(), &named) == 0 && named.st_dev == info.st_dev && named.st_ino == info.st_ino)
            ::unlink(part.c_str());
        if (writer) writer->frames = bytes / width;
        return true;
    }

    using Header = std::array<uint8_t, 44>;
    static constexpr uint32_t maxBytes = UINT32_MAX - 36U;
    uint32_t blocks = 0, syncedBlocks = 0;
    uint32_t frameBytes = 2;
    int fd = -1;
    bool failed = false;
    std::string path;
    uint32_t frames = 0, synced = 0, syncInterval = 0;

    static bool validRate(uint32_t rate) { return rate >= 8000 && rate <= 384000; }

    static bool absent(const std::string& path) {
        struct stat info {};
        return ::lstat(path.c_str(), &info) != 0 && errno == ENOENT;
    }

    static bool syncFile(int file) {
        int status;
        do { status = Disk::sync(file); } while (status < 0 && errno == EINTR);
        return status == 0;
    }

    bool writeBytes(const void* data, size_t size) {
        auto p = static_cast<const uint8_t*>(data);
        while (size != 0) {
            const auto done = Disk::writeSome(fd, p, size);
            if (done < 0 && errno == EINTR) continue;
            if (done <= 0) return false;
            p += done;
            size -= static_cast<size_t>(done);
        }
        return true;
    }

    static Header header(uint32_t rate, uint32_t bytes, uint32_t channels) {
        Header h {'R','I','F','F', 0,0,0,0, 'W','A','V','E', 'f','m','t',' ',
                  16,0,0,0, 1,0, 1,0, 0,0,0,0, 0,0,0,0, 2,0, 16,0, 'd','a','t','a', 0,0,0,0};
        const auto put = [&h](size_t index, uint32_t value) {
            for (size_t i = 0; i < 4; ++i) h[index + i] = static_cast<uint8_t>(value >> (8 * i));
        };
        put(4, bytes + 36);
        put(24, rate);
        h[22] = static_cast<uint8_t>(channels);
        h[32] = static_cast<uint8_t>(2 * channels);
        put(28, rate * 2 * channels);
        put(40, bytes);
        return h;
    }
};

using TakeFile = TakeWriter<TakeDisk>;

} // namespace studio
