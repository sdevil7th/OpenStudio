#pragma once

#include "IsolatedPluginProtocol.h"

#if JUCE_MAC || JUCE_LINUX
#include <cerrno>
#include <fcntl.h>
#include <new>
#include <semaphore.h>
#include <sys/mman.h>
#include <sys/stat.h>
#include <unistd.h>

namespace IsolatedPluginProtocol
{
// The backing object is unlinked before the first byte of metadata or audio is
// written. Only the owned child receives an open descriptor, as its stdin.
class PosixMapping final
{
public:
    PosixMapping() = default;
    ~PosixMapping()
    {
        if (address != MAP_FAILED) ::munmap(address, sizeof(Shared));
        if (fd >= 0) ::close(fd);
    }

    Shared* create()
    {
        const auto name = "/osip-" + juce::Uuid().toString().substring(0, 24);
        fd = ::shm_open(name.toRawUTF8(), O_RDWR | O_CREAT | O_EXCL, 0600);
        if (fd < 0 || ::shm_unlink(name.toRawUTF8()) != 0) return nullptr;
        // GUI launchers may have closed one of the standard descriptors.
        if (fd <= STDERR_FILENO)
        {
            const int copy = ::fcntl(fd, F_DUPFD_CLOEXEC, STDERR_FILENO + 1);
            ::close(fd);
            fd = copy;
            if (fd < 0) return nullptr;
        }
        if (::ftruncate(fd, sizeof(Shared)) != 0) return nullptr;
       #if JUCE_LINUX
        // A container's /dev/shm quota may be tiny. Reserve the whole object
        // before touching it so exhaustion cannot SIGBUS the audio host.
        if (::posix_fallocate(fd, 0, sizeof(Shared)) != 0) return nullptr;
       #endif
        address = ::mmap(nullptr, sizeof(Shared), PROT_READ | PROT_WRITE, MAP_SHARED, fd, 0);
        if (address == MAP_FAILED) return nullptr;
        auto* shared = new (address) Shared();
        shared->parentPid = static_cast<uint32_t>(::getpid());
        return shared;
    }

    int descriptor() const noexcept { return fd; }

    Shared* attach()
    {
        struct stat info {};
        // Darwin can round the size up to a page and omit the file type bits.
        const auto page = ::sysconf(_SC_PAGESIZE);
        if (page <= 0 || ::fstat(STDIN_FILENO, &info) != 0 || info.st_uid != ::geteuid()
            || (info.st_mode & 0777) != 0600 || info.st_nlink != 0
            || info.st_size < static_cast<off_t>(sizeof(Shared))
            || info.st_size >= static_cast<off_t>(sizeof(Shared)) + page)
            return nullptr;
        address = ::mmap(nullptr, sizeof(Shared), PROT_READ | PROT_WRITE, MAP_SHARED, STDIN_FILENO, 0);
        if (address == MAP_FAILED) return nullptr;
        const int nullInput = ::open("/dev/null", O_RDONLY | O_CLOEXEC);
        if (nullInput < 0) return nullptr;
        const auto replaced = ::dup2(nullInput, STDIN_FILENO);
        ::close(nullInput);
        if (replaced != STDIN_FILENO) return nullptr;
        auto* shared = static_cast<Shared*>(address);
        if (shared->magicValue != magic || shared->protocolVersion != version
            || shared->parentPid <= 1 || shared->parentPid != static_cast<uint32_t>(::getppid()))
            return nullptr;
        return shared;
    }

private:
    int fd = -1;
    void* address = MAP_FAILED;
    JUCE_DECLARE_NON_COPYABLE(PosixMapping)
};

// macOS lacks unnamed process-shared POSIX semaphores. Use a private name only
// during the launch handshake and keep both open handles after unlinking it.
class PosixWake final
{
public:
    PosixWake() = default;
    ~PosixWake() { close(); }

    bool create(juce::String& token)
    {
        close();
        token = juce::Uuid().toString().substring(0, 24);
        const auto name = "/osip-" + token;
        handle = ::sem_open(name.toRawUTF8(), O_CREAT | O_EXCL, 0600, 0);
        if (handle == SEM_FAILED) return false;
        ownedName = name;
        return true;
    }

    bool attach(const juce::String& token)
    {
        if (token.length() != 24 || !token.containsOnly("0123456789abcdef")) return false;
        const auto name = "/osip-" + token;
        handle = ::sem_open(name.toRawUTF8(), 0);
        // Both handles are open. Remove the name before any vendor code can
        // block, even if the host subsequently dies during initialisation.
        return handle != SEM_FAILED && ::sem_unlink(name.toRawUTF8()) == 0;
    }

    bool unlinkName()
    {
        if (ownedName.isNotEmpty() && ::sem_unlink(ownedName.toRawUTF8()) != 0 && errno != ENOENT) return false;
        ownedName.clear();
        return true;
    }
    void attachedByChild() { ownedName.clear(); }

    void signal(Shared& shared) const noexcept
    {
        // The callback never waits. At most one post can be outstanding,
        // even when a worker is stalled or has exited.
        if (shared.wakePending.exchange(1, std::memory_order_acq_rel) == 0 && ::sem_post(handle) != 0)
            shared.fault.store(controlFailure);
    }

    bool wait(Shared& shared) const noexcept
    {
        int result;
        do { result = ::sem_wait(handle); } while (result != 0 && errno == EINTR);
        if (result != 0) { shared.fault.store(controlFailure); return false; }
        // Acquire packets coalesced into this post before scanning the queue.
        shared.wakePending.exchange(0, std::memory_order_acq_rel);
        return true;
    }

private:
    void close()
    {
        unlinkName();
        if (handle != SEM_FAILED) ::sem_close(handle);
        handle = SEM_FAILED;
    }
    sem_t* handle = SEM_FAILED;
    juce::String ownedName;
    JUCE_DECLARE_NON_COPYABLE(PosixWake)
};
}
#endif
