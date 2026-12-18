// Included by StemSeparator.cpp on macOS only. All child processes run on
// backgroundTasks. There is no system Python or managed-stem fallback here.
#include <fcntl.h>
#include <sys/file.h>
#include <unistd.h>

void StemSeparator::probeMacDiffusersRuntime(bool installing)
{
    // A setup request can race an earlier status refresh. Serialize only
    // worker-side probes. Status polls and worker lookups never wait here.
    const juce::ScopedLock guard(macAudioProbeLock);
    const auto root = getStableAudioRuntimeRoot();
    const auto current = MacDiffusersRuntime::select(root);
    if (current.python == juce::File() || shuttingDown.load()) return;
    if (installing && aiToolsCancelRequested.load()) return;
    if (installing && current.identity == lastAudioProbeIdentity
        && juce::Time::getMillisecondCounterHiRes() - lastAudioProbeMs < 5000.0
        && MacDiffusersRuntime::status(root).state == "ready") return;
    const auto helper = findInstallerScript().getSiblingFile("diffusers_audio_runtime.py");
    juce::String output;
    const bool ok = helper.existsAsFile() && OpenStudioAI::readCommandOutput(
        { current.python.getFullPathName(), "-I", "-B", helper.getFullPathName(), "probe" },
        output, {}, 90000.0, -1, installing ? &aiToolsCancelRequested : &shuttingDown)
        && output.trim() == "OPENSTUDIO_DIFFUSERS_AUDIO_OK_V1";
    if (!shuttingDown.load() && !(installing && aiToolsCancelRequested.load())
        && current.identity == MacDiffusersRuntime::select(root).identity)
    {
        MacDiffusersRuntime::remember(current, ok);
        lastAudioProbeIdentity = current.identity;
        lastAudioProbeMs = juce::Time::getMillisecondCounterHiRes();
    }
}

namespace MacDiffusersRuntime
{
struct SetupLock
{
    int fd = -1;

    bool acquire(const juce::File& root, juce::String& error, juce::String& code)
    {
        code = "diffusers_runtime_failed";
        error = "Cannot open the audio runtime directory for setup.";
        if (root.isSymbolicLink() || !root.createDirectory()) return false;
        const auto lock = root.getChildFile(".setup.lock");
        fd = ::open(lock.getFullPathName().toRawUTF8(), O_RDWR | O_CREAT | O_CLOEXEC | O_NOFOLLOW, 0600);
        struct stat info {};
        if (fd < 0 || ::fstat(fd, &info) != 0 || !S_ISREG(info.st_mode)
            || info.st_uid != ::geteuid() || info.st_nlink != 1) return false;
        if (::flock(fd, LOCK_EX | LOCK_NB) != 0)
        {
            code = "diffusers_runtime_busy";
            error = "Audio setup is already running in another process. Wait for it to finish and retry.";
            return false;
        }
        error.clear();
        return true;
    }

    // The install child inherits this description on stdin. Do not explicitly
    // unlock on host exit while an orphaned worker may still be writing.
    ~SetupLock() { if (fd >= 0) ::close(fd); }
    JUCE_DECLARE_NON_COPYABLE(SetupLock)
    SetupLock() = default;
};

struct Candidate
{
    juce::File folder;
    bool published = false;
    ~Candidate()
    {
        if (!published && !folder.isSymbolicLink())
            (void) folder.deleteRecursively(false);
    }
};

// Only the holder of .setup.lock may collect a crashed installer. A previous
// published slot may still be in use by another instance and never qualifies.
void removeInterruptedCandidates(const juce::File& root)
{
    const auto active = root.getChildFile("active.json");
    juce::String selected;
    if (active.exists())
    {
        if (!active.existsAsFile() || active.getSize() > 4096) return;
        selected = juce::JSON::parse(active)["slot"].toString();
        if (!validSlot(selected)) return;
    }
    for (const auto& folder : root.findChildFiles(juce::File::findDirectories, false, "env-*"))
    {
        const auto name = folder.getFileName();
        if (!validSlot(name) || selected == name || folder.isSymbolicLink()) continue;
        const auto marker = folder.getChildFile(".installing");
        if (!marker.isSymbolicLink() && marker.existsAsFile() && marker.getSize() == name.length()
            && marker.loadFileAsString() == name)
            (void) folder.deleteRecursively(false);
    }
}

constexpr auto archiveUrl = "https://github.com/astral-sh/python-build-standalone/releases/download/20260325/"
                            "cpython-3.11.15%2B20260325-aarch64-apple-darwin-install_only.tar.gz";
constexpr auto archiveSha = "054a5e5645c87538df903aa5ffee9ae6b84323545b63bcd0e01285bda8898b6c";
constexpr int archiveBytes = 20082612;

bool verifiedArchive(const juce::File& file)
{
    return !file.isSymbolicLink() && file.existsAsFile() && file.getSize() == archiveBytes
        && juce::SHA256(file).toHexString() == archiveSha;
}

template <typename Run>
bool prepare(const juce::File& root, const juce::File& helper, bool download, const juce::String& model,
             const juce::File& destination, Run&& run, const std::atomic<bool>& cancelled,
             juce::String& error, juce::String& code)
{
    const auto fail = [&] (const juce::String& reason, const juce::String& message)
    {
        code = reason;
        error = message;
        return false;
    };
    const auto cache = root.getChildFile("setup-cache");
    const auto active = root.getChildFile("active.json");
    const auto health = status(root);
    if (cancelled.load()) return fail("diffusers_runtime_failed", "Audio setup was cancelled.");
    if (health.state == "unsupported") return fail("diffusers_runtime_unsupported", health.message);
    if (active.isSymbolicLink() || cache.isSymbolicLink() || !cache.createDirectory())
        return fail("diffusers_runtime_failed", "Cannot use the audio setup cache or runtime selection.");
    removeInterruptedCandidates(root);
    const auto checkAccess = [&] (const juce::String& python)
    {
        if (!download) return true;
        code = "stable_audio_import_failed";
        return run({ python, helper.getSiblingFile("prepare_diffusers_audio.py").getFullPathName(),
                     "--download-model", model, "--check-access", "--destination", destination.getFullPathName(),
                     "--cache", cache.getFullPathName() }, "Checking Hugging Face model access...", 300000, true);
    };
    if (health.state == "ready") return checkAccess(health.python.getFullPathName());

    if (!helper.existsAsFile())
        return fail("diffusers_runtime_failed", "The audio setup helper is missing. Reinstall OpenStudio.");
    const auto space = root.getBytesFreeOnVolume();
    if (space >= 0 && space < 2LL * 1024 * 1024 * 1024)
        return fail("diffusers_runtime_space", "Free at least 2 GiB for the audio runtime, plus space for the selected model.");
    const auto archive = cache.getChildFile("cpython-3.11.15-20260325-arm64.tar.gz");
    const auto invalidArchive = [&]
    {
        return fail("diffusers_runtime_integrity", "The Python archive failed verification. Retry setup to download a fresh copy.");
    };
    if (archive.isSymbolicLink()) return invalidArchive();
    if (archive.exists())
    {
        if (!verifiedArchive(archive))
        {
            if (archive.existsAsFile()) (void) archive.deleteFile();
            return invalidArchive();
        }
    }
    else
    {
        const juce::TemporaryFile part(archive);
        if (!run({ "/usr/bin/curl", "-q", "--location", "--fail", "--silent", "--show-error",
                   "--proto", "=https", "--proto-redir", "=https", "--connect-timeout", "25", "--max-time", "240",
                   "--max-filesize", juce::String(archiveBytes), "--output", part.getFile().getFullPathName(), archiveUrl },
                 "Downloading managed Python 3.11.15 for Apple Silicon...", 260000)) return false;
        if (!verifiedArchive(part.getFile())) return invalidArchive();
        if (!part.overwriteTargetFileWithTemporary())
            return fail("diffusers_runtime_failed", "Cannot save the verified Python archive.");
    }

    // A venv records its base path. Build it at its final name and switch only
    // the small selection document after the complete probe succeeds.
    const auto folder = root.getChildFile("env-" + juce::Uuid().toString());
    if (::mkdir(folder.getFullPathName().toRawUTF8(), 0700) != 0)
        return fail("diffusers_runtime_failed", "Cannot create a private audio runtime folder.");
    Candidate candidate { folder };
    const auto marker = folder.getChildFile(".installing");
    if (!marker.replaceWithText(folder.getFileName(), false, false))
        return fail("diffusers_runtime_failed", "Cannot mark the private audio setup folder.");
    if (!run({ "/usr/bin/tar", "-xzf", archive.getFullPathName(), "-C", folder.getFullPathName() },
             "Preparing managed Python 3.11.15 (arm64)...", 120000)) return false;
    const auto base = folder.getChildFile("python/bin/python3.11").getFullPathName();
    const auto venv = folder.getChildFile("venv");
    if (!run({ base, "-I", "-B", "-c", "import ssl, venv, ensurepip, platform, sys; "
                "assert sys.version_info[:3] == (3,11,15) and platform.machine() == 'arm64'; ssl.create_default_context()" },
              "Checking Python 3.11.15 (arm64)...", 30000))
    {
        code = "diffusers_runtime_incompatible";
        return false;
    }
    if (!run({ base, "-I", "-B", "-m", "venv", venv.getFullPathName() },
             "Creating an isolated audio generation runtime...", 120000)) return false;

    const auto python = venv.getChildFile("bin/python3").getFullPathName();
    const auto stage = [&] (const juce::String& action, const juce::String& label)
    {
        code = "diffusers_runtime_failed";
        juce::StringArray command { python, "-I", "-B", helper.getFullPathName(), action };
        if (action != "probe") command.addArray({ "--cache", cache.getFullPathName() });
        if (run(command, label, 1800000, false, true)) return true;
        if (error.containsIgnoreCase("free space") || error.containsIgnoreCase("no space left"))
            code = "diffusers_runtime_space";
        else if (error.containsIgnoreCase("verification failed") || error.containsIgnoreCase("incorrect download size"))
            code = "diffusers_runtime_integrity";
        return false;
    };
    if (download && (!stage("install-downloader", "Preparing the model downloader...") || !checkAccess(python))) return false;
    if (!stage("install-stack", "Installing verified audio dependencies...")
        || !stage("probe", "Verifying dependencies and audio pipelines...")) return false;

    auto receipt = std::make_unique<juce::DynamicObject>();
    receipt->setProperty("schemaVersion", 1);
    receipt->setProperty("slot", folder.getFileName());
    receipt->setProperty("recipeSha256", juce::SHA256(helper).toHexString());
    const juce::TemporaryFile next(active);
    if (!next.getFile().replaceWithText(juce::JSON::toString(juce::var(receipt.release())), false, false, "\n")
        || cancelled.load() || !marker.deleteFile() || !next.overwriteTargetFileWithTemporary())
        return fail("diffusers_runtime_failed", cancelled.load() ? "Audio setup was cancelled." : "Cannot activate the verified audio runtime.");
    candidate.published = true;
    const auto installed = MacDiffusersRuntime::select(root);
    if (installed.python.getFullPathName() != python)
        return fail("diffusers_runtime_failed", "Cannot read the new audio runtime selection.");
    remember(installed, true);
    return true;
}
}
