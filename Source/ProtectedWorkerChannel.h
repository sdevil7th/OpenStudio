#pragma once
#include "OwnedChildProcess.h"
#include "VoiceReferenceProtection.h"
#include <atomic>

#if !JUCE_WINDOWS
 #include <sys/socket.h>
 #include <fcntl.h>
 #include <unistd.h>
 #include <thread>
 #include <cerrno>
#endif

// The native app owns credential-store access. A worker can only seal or
// open records in the purpose selected by its parent, never voice samples.
// No public listener, environment secret or named pipe is involved.
class ProtectedWorkerChannel final
{
public:
    enum class Purpose { collaboration, inventory };
    explicit ProtectedWorkerChannel(Purpose type) : purpose(type) {}
    bool credentialAccessFailed() const noexcept { return denied.load(); }
    ~ProtectedWorkerChannel()
    {
       #if !JUCE_WINDOWS
        if (fd >= 0)
        {
            ::shutdown(fd, SHUT_RDWR);
            if (service.joinable()) service.join();
            ::close(fd);
        }
       #endif
    }

    bool start(OwnedChildProcess& child, const juce::StringArray& args, int flags,
               const juce::StringPairArray& environment = {})
    {
       #if JUCE_WINDOWS
        juce::ignoreUnused(purpose);
        return child.start(args, flags, environment);
       #else
        int pair[2];
        if (fd >= 0 || ::socketpair(AF_UNIX, SOCK_STREAM, 0, pair) != 0) return false;
        fd = pair[0];
        const juce::ScopeGuard closeChild{[&]{ ::close(pair[1]); }};
        for (const auto socket : pair)
            if (socket <= STDERR_FILENO || ::fcntl(socket,F_SETFD,FD_CLOEXEC) < 0) return false;
       #if JUCE_MAC
        const int yes = 1;
        if (::setsockopt(fd,SOL_SOCKET,SO_NOSIGPIPE,&yes,sizeof(yes)) != 0) return false;
       #endif
        service = std::thread([this] { serve(); });
        return child.start(args,flags,environment,pair[1]);
       #endif
    }

private:
    const Purpose purpose;
    std::atomic<bool> denied{false};
   #if !JUCE_WINDOWS
    std::thread service;
    int fd = -1;
    static constexpr size_t limit = 2 * 1024 * 1024;
    bool transfer(void* bytes, size_t length, bool send)
    {
        auto* p = static_cast<unsigned char*>(bytes);
       #if JUCE_MAC
        constexpr int flags = 0;
       #else
        constexpr int flags = MSG_NOSIGNAL;
       #endif
        while (length)
        {
            const auto count = send ? ::send(fd,p,length,flags) : ::recv(fd,p,length,0);
            if (count < 0 && errno == EINTR) continue;
            if (count <= 0) return false;
            length -= static_cast<size_t>(count);
            p += count;
        }
        return true;
    }
    void serve() noexcept
    {
        const juce::ScopeGuard done{[&]{ ::shutdown(fd, SHUT_RDWR); }};
        try
        {
            for (;;)
            {
                unsigned char header[5];
                if (!transfer(header,sizeof(header),false) || header[0] > 1) return;
                const auto size=juce::ByteOrder::bigEndianInt(header + 1);
                if (size==0 || size > limit || (purpose==Purpose::inventory && size>16384)) return;
                juce::MemoryBlock request(size);
                const juce::ScopeGuard wipeRequest{[&]{ request.fillWith(0); }};
                if (!transfer(request.getData(),size,false)) return;
                const auto domain = purpose==Purpose::inventory ? VoiceReferenceProtection::Purpose::inventory
                                                                : VoiceReferenceProtection::Purpose::collaboration;
                juce::MemoryBlock result;
                try { result=VoiceReferenceProtection::crypt(request,header[0]!=0,domain); }
                catch (const VoiceReferenceProtection::AccessError&)
                {
                    // A locked or denied key must not trigger another prompt on
                    // the same operation. The parent reports this separately.
                    denied.store(true);
                    return;
                }
                catch (const std::runtime_error&)
                {
                    // Reject just this record. A repair must be able to seal a new
                    // verified inventory after the old proof failed validation.
                    juce::uint32 rejected=0;
                    if (!transfer(&rejected,sizeof(rejected),true)) return;
                    continue;
                }
                const juce::ScopeGuard wipeResult{[&]{ result.fillWith(0); }};
                if (result.getSize()>limit) return;
                auto count=juce::ByteOrder::swapIfLittleEndian(static_cast<juce::uint32>(result.getSize()));
                if (!transfer(&count,sizeof(count),true) || !transfer(result.getData(),result.getSize(),true)) return;
            }
        }
        catch (...) {} // Closing this private socket terminates the operation without disclosing data.
    }
   #endif
    JUCE_DECLARE_NON_COPYABLE(ProtectedWorkerChannel)
};
