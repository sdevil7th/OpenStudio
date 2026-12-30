#if defined(__APPLE__)
#include <Security/Security.h>
#include <algorithm>
#include <poll.h>
#include <spawn.h>
#include <sys/file.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/wait.h>
#include <unistd.h>
#endif
#include "DesktopCloud.h"

namespace DesktopCloud
{
namespace
{
juce::var failure(const juce::String& message)
{
    auto* result = new juce::DynamicObject();
    result->setProperty("ok", false);
    result->setProperty("error", message);
    return juce::var(result);
}

#if JUCE_MAC && JUCE_DEBUG
struct FileHandle
{
    const int fd;
    explicit FileHandle(int f) : fd(f) {}
    ~FileHandle() { if (fd >= 0) ::close(fd); }
    JUCE_DECLARE_NON_COPYABLE(FileHandle)
};

juce::String keychainKey(bool mayCreate)
{
    auto query = CFDictionaryCreateMutable(nullptr, 0, &kCFTypeDictionaryKeyCallBacks, &kCFTypeDictionaryValueCallBacks);
    if (query == nullptr) return {};
    CFDictionarySetValue(query, kSecClass, kSecClassGenericPassword);
    CFDictionarySetValue(query, kSecAttrService, CFSTR("org.openstudio.desktop.private-sync.v1"));
    CFDictionarySetValue(query, kSecAttrAccount, CFSTR("device"));
    CFDictionarySetValue(query, kSecReturnData, kCFBooleanTrue);
    CFTypeRef result = nullptr;
    auto status = SecItemCopyMatching(query, &result);
    juce::String key;
    if (status == errSecSuccess && result != nullptr && CFGetTypeID(result) == CFDataGetTypeID())
    {
        const auto data = static_cast<CFDataRef>(result);
        if (CFDataGetLength(data) == 32)
            key = juce::Base64::toBase64(CFDataGetBytePtr(data), 32);
    }
    else if (status == errSecItemNotFound && mayCreate)
    {
        UInt8 bytes[32]{};
        if (SecRandomCopyBytes(kSecRandomDefault, sizeof(bytes), bytes) == errSecSuccess)
        {
            CFDictionaryRemoveValue(query, kSecReturnData);
            const auto data = CFDataCreate(nullptr, bytes, sizeof(bytes));
            if (data != nullptr)
            {
                CFDictionarySetValue(query, kSecValueData, data);
                if (SecItemAdd(query, nullptr) == errSecSuccess)
                    key = juce::Base64::toBase64(bytes, sizeof(bytes));
                CFRelease(data);
            }
            ::memset_s(bytes, sizeof(bytes), 0, sizeof(bytes));
        }
    }
    if (result != nullptr) CFRelease(result);
    CFRelease(query);
    return key.replaceCharacters("+/", "-_").removeCharacters("=");
}

// Compute deadlines on the monotonic host clock. The 31-minute local job
// limit is independent of cloud progress and must not be renewable.
constexpr double exchangeDeadline(bool local, double started, double progress)
{
    if (local) return started + 1860000.0;
    return std::min(started + 3600000.0, progress + 600000.0);
}
static_assert(exchangeDeadline(false, 100, 100) == 600100);
static_assert(exchangeDeadline(false, 100, 750100) == 1350100);
static_assert(exchangeDeadline(false, 100, 3450100) == 3600100);
static_assert(exchangeDeadline(true, 100, 750100) == 1860100);

// Child receives a bounded request on stdin and an isolated environment.
// No sensitive values in argv, inherited shell flags, scratch files or logs.
juce::var exchange(const juce::File& contents, const juce::String& input, int lock,
                   const std::atomic<bool>& stopping)
{
    const auto binary = contents.getChildFile("Helpers/OpenStudioSyncNode");
    const bool local = lock < 0;
    const auto worker = contents.getChildFile(local ? "Resources/StudioSync/inbox.mjs" : "Resources/StudioSync/sync.mjs");
    if (binary.isSymbolicLink() || worker.isSymbolicLink() || !binary.existsAsFile() || !worker.existsAsFile())
        return failure("Desktop sync is unavailable in this build.");
    auto unavailable = failure(local ? "Local job unavailable. Check the private desktop build."
                                     : "Could not start the private desktop sync process.");
    int pair[2];
    if (::socketpair(AF_UNIX, SOCK_STREAM, 0, pair) != 0) return unavailable;
    FileHandle channel(pair[0]);
    int enabled = 1;
    ::setsockopt(channel.fd, SOL_SOCKET, SO_NOSIGPIPE, &enabled, sizeof(enabled));
    pid_t pid = 0;
    {
        FileHandle child(pair[1]);
        posix_spawnattr_t attributes;
        posix_spawn_file_actions_t files;
        if (posix_spawnattr_init(&attributes) != 0) return unavailable;
        if (posix_spawn_file_actions_init(&files) != 0)
        {
            posix_spawnattr_destroy(&attributes);
            return unavailable;
        }
        auto exe = binary.getFullPathName().toStdString();
        auto script = worker.getFullPathName().toStdString();
        char noAddons[] = "--no-addons";
        char path[] = "PATH=/usr/bin:/bin";
        char *args[] = {exe.data(), noAddons, script.data(), nullptr};
        std::vector<std::string> settings;
        if (local)
            for (auto key : {"TMPDIR", "OPENSTUDIO_JOB_SCRATCH", "OPENSTUDIO_TEXT_PYTHON", "OPENSTUDIO_ACE_ROOT",
                             "OPENSTUDIO_TRANSLATION_ROOT", "OPENSTUDIO_M2M100_ROOT"})
                if (const auto* value = std::getenv(key); value != nullptr && value[0] == '/')
                    settings.push_back(std::string(key) + "=" + value);
        std::vector<char*> env { path };
        for (auto& setting : settings) env.push_back(setting.data());
        env.push_back(nullptr);
        const bool launched =
            posix_spawnattr_setflags(&attributes, POSIX_SPAWN_CLOEXEC_DEFAULT | (local ? POSIX_SPAWN_SETPGROUP : 0)) == 0 &&
            (!local || posix_spawnattr_setpgroup(&attributes, 0) == 0) &&
            posix_spawn_file_actions_adddup2(&files, child.fd, STDIN_FILENO) == 0 &&
            posix_spawn_file_actions_adddup2(&files, child.fd, STDOUT_FILENO) == 0 &&
            posix_spawn_file_actions_addopen(&files, STDERR_FILENO, "/dev/null", O_WRONLY, 0) == 0 &&
            (local || posix_spawn_file_actions_addinherit_np(&files, lock) == 0) &&
            posix_spawn(&pid, exe.data(), &files, &attributes, args, env.data()) == 0;
        posix_spawn_file_actions_destroy(&files);
        posix_spawnattr_destroy(&attributes);
        if (!launched) return unavailable;
    }
    auto stop = [&] {
        if (local)
        {
            // Let the worker drain its child and clean private scratch first.
            // Keep the group leader unreaped until the last group signal.
            ::kill(-pid, SIGTERM);
            for (int i = 0; i < 80; ++i)
            {
                siginfo_t info {};
                if (::waitid(P_PID, static_cast<id_t>(pid), &info, WEXITED | WNOHANG | WNOWAIT) == 0
                    && info.si_pid == pid) break;
                juce::Thread::sleep(50);
            }
            ::kill(-pid, SIGKILL);
        }
        else ::kill(pid, SIGKILL);
        while (::waitpid(pid, nullptr, 0) < 0 && errno == EINTR) {}
        if (local) return failure("Local job stopped. Check the destination for a completed reply before retrying.");
        return failure("Cloud sync stopped. Your saved project is safe. Retry to verify the last transfer.");
    };
    // Cloud commands start with a ten-minute idle budget. A large encrypted
    // history may take longer under provider throttling. Only leading JSON
    // whitespace from completed reads extends the budget, never past one hour.
    const auto started = juce::Time::getMillisecondCounterHiRes();
    auto deadline = exchangeDeadline(local, started, started);
    bool awaitingReply = true;
    const char* data = input.toRawUTF8();
    size_t length = input.getNumBytesAsUTF8();
    while (length > 0)
    {
        if (stopping.load() || juce::Time::getMillisecondCounterHiRes() >= deadline) return stop();
        pollfd writable{channel.fd, POLLOUT, 0};
        const int available = ::poll(&writable, 1, 100);
        if (available == 0 || (available < 0 && errno == EINTR)) continue;
        if (available < 0) return stop();
        auto n = ::send(channel.fd, data, length, MSG_DONTWAIT);
        if (n < 0 && (errno == EINTR || errno == EAGAIN)) continue;
        if (n <= 0) return stop();
        data += n;
        length -= static_cast<size_t>(n);
    }
    ::shutdown(channel.fd, SHUT_WR);
    juce::MemoryOutputStream output;
    while (!stopping.load() && juce::Time::getMillisecondCounterHiRes() < deadline)
    {
        pollfd active{channel.fd, POLLIN, 0};
        const int ready = ::poll(&active, 1, 100);
        if (ready == 0 || (ready < 0 && errno == EINTR)) continue;
        if (ready < 0) return stop();
        char part[8192];
        const auto n = ::read(channel.fd, part, sizeof(part));
        if (n < 0 && errno == EINTR) continue;
        if (n < 0 || output.getDataSize() + static_cast<size_t>(n) > 1024 * 1024) return stop();
        if (n > 0)
        {
            if (!local && awaitingReply)
            {
                if (part[0] == ' ')
                    deadline = exchangeDeadline(false, started, juce::Time::getMillisecondCounterHiRes());
                awaitingReply = std::all_of(part, part + n, [](char c) { return c == ' '; });
            }
            output.write(part, static_cast<size_t>(n));
            continue;
        }
        int status = 0;
        const auto done = ::waitpid(pid, &status, WNOHANG);
        if (done < 0 && errno != EINTR) return unavailable;
        if (done != pid) { juce::Thread::sleep(10); continue; }
        if (WIFEXITED(status) && WEXITSTATUS(status) == 0)
        {
            auto response = juce::JSON::parse(output.toUTF8());
            if (response.isObject() && response["ok"].isBool()) return response;
        }
        return unavailable;
    }
    return stop();
}
#endif
}

juce::var localJob(const juce::String& command, const std::atomic<bool>& stopping)
{
#if JUCE_MAC && JUCE_DEBUG
    if (!stopping.load() && command.getNumBytesAsUTF8() <= 24576)
    {
        const auto contents = juce::File::getSpecialLocation(juce::File::currentExecutableFile)
            .getParentDirectory().getParentDirectory();
        return exchange(contents, command, -1, stopping);
    }
#else
    juce::ignoreUnused(command, stopping);
#endif
    return failure("Local jobs are unavailable or cancelled.");
}

juce::var perform(const juce::String& command, const std::atomic<bool>& stopping)
{
#if JUCE_MAC && JUCE_DEBUG
    if (stopping.load() || command.getNumBytesAsUTF8() > 16384) return failure("Invalid sync request.");
    const auto action = juce::JSON::parse(command);
    if (!action.isObject() || !action["op"].isString()) return failure("Invalid cloud action.");
    const auto root = juce::File::getSpecialLocation(juce::File::userApplicationDataDirectory)
        .getChildFile("Application Support/OpenStudio/PrivateSync-v1");
    const auto file = root.getChildFile("connections.bin");
    const bool creating = action["op"].toString() == "start";
    if (!creating && !file.existsAsFile())
    {
        if (action["op"].toString() == "mark") return juce::JSON::parse(R"({"ok":true})");
        if (action["op"].toString() == "status")
            return juce::JSON::parse(R"({"ok":true,"google":"off","huggingface":"off"})");
        return failure("The connection store is unavailable. Sign in before syncing.");
    }
    if (root.getParentDirectory().createDirectory().failed()) return failure("Check local storage.");
    auto name = root.getFullPathName();
    if (::mkdir(name.toRawUTF8(), 0700) < 0 && errno != EEXIST) return failure("Check local storage.");
    FileHandle directory(::open(name.toRawUTF8(), O_DIRECTORY | O_RDONLY | O_NOFOLLOW | O_CLOEXEC));
    struct stat info{};
    if (directory.fd < 0 || fstat(directory.fd, &info) || info.st_uid != geteuid() || (info.st_mode & 077) != 0)
        return failure("Check permissions on the private sync directory.");
    // Both parent and child own this lock, including during abrupt DAW exit.
    if (flock(directory.fd, LOCK_EX | LOCK_NB) != 0) return failure("Another desktop window is syncing. Try again shortly.");
    const auto key = keychainKey(creating && !file.exists());
    if (key.length() != 43) return failure("Unlock your Mac keychain to access cloud connections.");
    juce::DynamicObject::Ptr body(new juce::DynamicObject());
    body->setProperty("root", name);
    body->setProperty("key", key);
    body->setProperty("command", action);
    const auto contents = juce::File::getSpecialLocation(juce::File::currentExecutableFile).getParentDirectory().getParentDirectory();
    return exchange(contents, juce::JSON::toString(juce::var(body.get()), true), directory.fd, stopping);
#else
    juce::ignoreUnused(command, stopping);
    return failure("This build does not include private desktop sync.");
#endif
}
}
