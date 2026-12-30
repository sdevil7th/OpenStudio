#include "AceMusicManager.h"
#include "AceFlashPython.h"
#include "OwnedChildProcess.h"
#include "JsonEnvelope.h"
#include <filesystem>

namespace
{
constexpr double idleLimitMs = 10 * 60 * 1000.0;
constexpr double startLimitMs = 45 * 60 * 1000.0;

juce::File physicalDirectory(const juce::File& folder)
{
    std::error_code error;
   #if JUCE_WINDOWS
    auto path = std::filesystem::canonical(folder.getFullPathName().toWideCharPointer(), error);
    return error ? juce::File() : juce::File(juce::String(path.c_str()));
   #else
    auto path = std::filesystem::canonical(folder.getFullPathName().toStdString(), error);
    return error ? juce::File() : juce::File(juce::String::fromUTF8(path.c_str()));
   #endif
}

juce::File installationFolder(const juce::File& data, const juce::File& selected)
{
    if (selected != juce::File())
        return selected.getFileName().equalsIgnoreCase("ACE-Music") ? selected : selected.getChildFile("ACE-Music");

    const auto config = data.getChildFile("ace-music-location.txt");
    if (config.getSize() > 0 && config.getSize() < 65536)
    {
        const auto path = config.loadFileAsString().trim();
        if (juce::File::isAbsolutePath(path) && juce::File(path).getFileName().equalsIgnoreCase("ACE-Music"))
            return juce::File(path);
    }
    // Discover sibling packs on volumes already used by OpenStudio. Do not
    // enumerate unrelated volumes or take a path from a project or the WebView.
    auto suggested = data.getChildFile("ACE-Music");
    for (const auto* name : { "runtime-downloads", "models", "stem-runtime", "diffusers-audio-runtime" })
    {
        const auto existing = physicalDirectory(data.getChildFile(name));
        if (existing == juce::File()) continue;
        const auto candidate = existing.getSiblingFile("ACE-Music");
        if (candidate.getChildFile("models").isDirectory() || candidate.getChildFile("bin").isDirectory())
            return candidate;
        if (suggested.getParentDirectory() == data && existing.getParentDirectory() != data)
            suggested = candidate;
    }
    return suggested;
}
}

AceMusicManager::AceMusicManager(std::function<Paths()> resolve) : resolvePaths(std::move(resolve)) {}
AceMusicManager::~AceMusicManager() { shutdown(); }

void AceMusicManager::shutdown()
{
    {
        const juce::ScopedLock lock(guard);
        exiting = true;
        stop = true;
        wake.signal();
    }
    if (worker.joinable()) worker.join();
}

bool AceMusicManager::transitionActive() const
{
    const juce::ScopedLock lock(guard);
    return running && state != "ready" && state != "checking";
}

bool AceMusicManager::ownsService() const
{
    const juce::ScopedLock lock(guard);
    return owned;
}

void AceMusicManager::setGenerating(bool active)
{
    const juce::ScopedLock lock(guard);
    generating = active;
    lastUse = juce::Time::getMillisecondCounterHiRes();
}

void AceMusicManager::stopLocked()
{
    if (!running || stop) return;
    stop = true;
    message = state == "installing" ? "Cancelling setup..." : "Stopping Flash...";
    state = "stopping";
    progress = -1;
    wake.signal();
}

bool AceMusicManager::requestStop()
{
    const juce::ScopedLock lock(guard);
    if (owned && !generating) stopLocked();
    return !owned;
}

bool AceMusicManager::waitForStop(const std::atomic<bool>& cancelled)
{
    if (requestStop()) return true;
    while (!cancelled.load())
    {
        {
            const juce::ScopedLock lock(guard);
            if (!owned || !stop) return !owned;
        }
        juce::Thread::sleep(60);
    }
    return false;
}

juce::var AceMusicManager::snapshotLocked(bool busy, const juce::String& error) const
{
    auto result = std::make_unique<juce::DynamicObject>();
    result->setProperty("state", error.isNotEmpty() ? juce::String("error") : state);
    result->setProperty("root", root.getFullPathName());
    result->setProperty("message", error.isNotEmpty() ? error : message);
    result->setProperty("owned", owned);
    result->setProperty("installed", installed);
    result->setProperty("needsConnector", needsConnector);
    result->setProperty("busy", busy);
    if (progress >= 0) result->setProperty("progress", progress);
    return juce::var(result.release());
}

juce::var AceMusicManager::request(const juce::String& action, bool accepted, const juce::File& selected, bool busy)
{
    const juce::ScopedLock lock(guard);
    if (action == "stop" || action == "cancel")
    {
        if (!busy && !generating && ((action == "stop" && owned) || (action == "cancel" && state == "installing")))
            stopLocked();
        return state.isEmpty() ? snapshotLocked(busy, "No managed Flash task is running.") : snapshotLocked(busy);
    }
    const bool check = action == "status" || action == "refresh" || action == "choose";
    if (!check && action != "install" && action != "start")
        return snapshotLocked(busy, "Unknown Flash operation.");
    if (!check && !accepted)
        return snapshotLocked(busy, "Confirm the Flash license and use policy before continuing.");
    if (busy && action != "status")
        return snapshotLocked(true, "Finish the other AI operation before changing Flash setup.");
    if (exiting || running || (action == "status" && state.isNotEmpty()))
        return snapshotLocked(busy);

    // running is cleared as the last operation under guard. The previous
    // worker can no longer touch this manager when joined here.
    if (worker.joinable()) worker.join();
    running = true;
    stop = false;
    owned = action == "start";
    progress = -1;
    if (action == "choose") installed = false;
    state = check ? "checking" : owned ? "starting" : "installing";
    message = check ? "Checking local files..." : owned ? "Starting Flash..." : "Preparing setup...";
    worker = std::thread([this, operation = check ? juce::String("status") : action, selected] {
        run(operation, selected);
    });
    return snapshotLocked(busy);
}

void AceMusicManager::run(juce::String action, const juce::File& selected)
{
    auto paths = resolvePaths();
    const auto config = paths.data.getChildFile("ace-music-location.txt");
    auto folder = installationFolder(paths.data, selected);
    juce::String finalState, info;
    const bool bootstrap = !paths.python.existsAsFile() && paths.script.existsAsFile() && AceFlashPython::supported();
    {
        const juce::ScopedLock lock(guard);
        root = folder;
        needsConnector = bootstrap;
    }
    if (selected != juce::File() && (!paths.data.createDirectory()
        || !config.replaceWithText(folder.getFullPathName())))
    {
        finalState = "error";
        info = "Could not save the Flash storage folder. Choose a writable location.";
    }
    else if (bootstrap && action == "install")
    {
        {
            const juce::ScopedLock lock(guard);
            message = "Preparing the Flash connector (13 MB)...";
        }
        const auto cancelled = [this] { const juce::ScopedLock lock(guard); return stop || exiting; };
        const auto result = AceFlashPython::install(paths.data, cancelled);
        paths.python = AceFlashPython::find(paths.data);
        if (cancelled() || result.failed() || !paths.python.existsAsFile())
        {
            finalState = cancelled() ? "incomplete" : "error";
            info = cancelled() ? "Flash setup cancelled." : result.getErrorMessage();
        }
        const juce::ScopedLock lock(guard);
        needsConnector = !paths.python.existsAsFile();
    }
    else if (bootstrap && action == "status")
    {
        finalState = "missing";
        info = "Setup includes a private 13 MB Python download for the Flash connector.";
    }
    else if (!paths.python.existsAsFile() || !paths.script.existsAsFile())
    {
        finalState = "unsupported";
        info = "Install the OpenStudio AI runtime or Python 3.10 or newer, then recheck Flash setup.";
    }
    if (finalState.isEmpty() && execute(paths, action, finalState, info) && action == "install" && finalState == "installed")
    {
        // Install + start is one user action and one resource reservation.
        bool start = false;
        {
            const juce::ScopedLock lock(guard);
            installed = true;
            if (!exiting && !stop)
            {
                start = owned = true;
                state = "starting";
                progress = -1;
                message = "Setup complete. Starting Flash...";
            }
        }
        if (start)
        {
            action = "start";
            execute(paths, action, finalState, info);
        }
    }

    const juce::ScopedLock lock(guard);
    state = finalState.isNotEmpty() ? finalState : juce::String("error");
    message = info.isNotEmpty() ? info : juce::String("Flash stopped unexpectedly. Recheck setup.");
    if (action != "start" || state == "stopped")
        installed = state == "installed" || state == "stopped";
    progress = -1;
    owned = running = stop = false;
}

bool AceMusicManager::execute(const Paths& paths, const juce::String& action, juce::String& result, juce::String& info)
{
    const auto fail = [&](const juce::String& reason) {
        result = "error";
        info = reason;
        return false;
    };
    const bool serve = action == "start";
    const bool installing = action == "install";
    const auto began = juce::Time::getMillisecondCounterHiRes();
    double deadline = began + (serve ? startLimitMs : installing ? 24 * 60 * 60 * 1000.0 : 30000.0);
    bool signalled = false;
    juce::TemporaryFile marker(".stop");
    OwnedChildProcess child;
    juce::StringArray args { paths.python.getFullPathName(), "-I", "-S", "-B", "-u", "-X", "utf8",
                             paths.script.getFullPathName(), "--root", root.getFullPathName(), "--action", action };
    if (serve) args.addArray({ "--stop-file", marker.getFile().getFullPathName() });
    if (!child.start(args, 1))
        return fail("Could not launch Flash setup. Check the OpenStudio AI runtime.");

    std::string buffer;
    result.clear();
    info.clear();
    for (;;)
    {
        const auto now = juce::Time::getMillisecondCounterHiRes();
        bool stopping, closing;
        {
            const juce::ScopedLock lock(guard);
            if (state == "ready" && !generating && now - lastUse >= idleLimitMs)
                stopLocked();
            stopping = stop;
            closing = exiting;
        }
        if (stopping && !signalled)
        {
            if (!serve)
            {
                if (!child.terminateAndWait()) return fail("Setup could not be stopped. Recheck Flash before retrying.");
                result = "incomplete";
                info = "Setup cancelled. Verified files are kept for retry.";
                return false;
            }
            if (marker.getFile().create().failed()) return fail("Could not signal Flash to stop.");
            signalled = true;
            // Keep the worker lease until the supervisor confirms retirement.
            // A cancelled initial GPU load can need up to three minutes. App
            // exit has a separate short bound and always owns the process tree.
            deadline = now + 190000;
        }
        if (closing) deadline = juce::jmin(deadline, now + 4000);
        if (now > deadline)
        {
            child.terminateAndWait();
            return fail("Flash did not respond in time. Check the local installation and retry.");
        }
        const bool alive = child.isRunning();
        char bytes[4096];
        const int count = child.readProcessOutput(bytes, static_cast<int>(sizeof(bytes)));
        if (count <= 0)
        {
            if (!alive) break;
            wake.wait(serve ? 100 : 50);
            continue;
        }
        buffer.append(bytes, static_cast<size_t>(count));
        for (;;)
        {
            const auto end = buffer.find('\n');
            if ((end == std::string::npos ? buffer.size() : end) > 32768)
                return fail("Flash returned an invalid status message.");
            if (end == std::string::npos) break;
            const auto line = juce::String::fromUTF8(buffer.data(), static_cast<int>(end));
            buffer.erase(0, end + 1);
            if (!hasBoundedJsonEnvelope(line, 32768)) return fail("Invalid Flash setup reply.");
            const auto event = juce::JSON::parse(line);
            const auto phase = event["state"].toString();
            const auto detail = event["message"].toString().substring(0, 4096);
            const bool terminal = phase == "error" || (serve && phase == "stopped")
                || (installing && phase == "installed")
                || (action == "status" && (phase == "installed" || phase == "available"
                    || phase == "missing" || phase == "incomplete" || phase == "unsupported"));
            if (result.isNotEmpty() || !event.isObject() || detail.isEmpty())
                return fail("Unexpected Flash setup reply.");
            if (terminal)
            {
                result = phase;
                info = detail;
                deadline = juce::jmin(deadline, now + 5000);
                continue;
            }
            if (!(serve && (phase == "ready" || phase == "starting" || phase == "stopping"))
                && !(installing && phase == "installing"))
                return fail("Unexpected Flash setup phase.");

            const bool refused = signalled && (phase == "ready" || phase == "starting") && !marker.getFile().exists();
            const juce::ScopedLock lock(guard);
            if (refused && !exiting)
            {
                signalled = stop = false;
                lastUse = now;
                deadline = began + startLimitMs;
            }
            if (stop)
            {
                if (phase == "stopping") message = detail;
                continue;
            }
            if (phase == "ready")
            {
                installed = true;
                lastUse = now;
                deadline = std::numeric_limits<double>::max();
            }
            state = phase;
            message = detail;
            progress = static_cast<double>(event.getProperty("progress", -1.0));
        }
    }
    const auto code = child.getExitCode();
    if (!child.retirementConfirmed() && !child.terminateAndWait())
        return fail("Flash did not release all its workers. Check the local service.");
    if (result == "error") return false;
    if (code != 0 || result.isEmpty() || !buffer.empty())
        return fail("The Flash manager exited without a result. Check Python 3.10 or newer and retry.");
    return true;
}
