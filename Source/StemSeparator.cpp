#include "RuntimeLocation.h"
#include "StemSeparator.h"
#include "AIManagedRuntime.h"
#include "AIStemWorkspace.h"
#include "AIHardwareProbe.h"
#include "AIRuntimeMaintenance.h"
#include "MacDiffusersRuntime.h"
#include <filesystem>

#if JUCE_MAC || JUCE_LINUX
 #include <sys/stat.h>
#endif

namespace
{
constexpr auto kStemModelName = "BS-Roformer-SW.ckpt";
constexpr auto kStemModelConfigName = "BS-Roformer-SW.yaml";
constexpr auto kPinnedMusicGenerationModelId = "ace-step-v15-xl-turbo";
constexpr auto kPinnedMusicGenerationModelRepoId = "ACE-Step/acestep-v15-xl-turbo-diffusers";
constexpr auto kPinnedMusicGenerationSharedRepoId = "ACE-Step/acestep-v15-xl-turbo-diffusers";
constexpr auto kStableAudioModelId = "stable-audio-3-medium";
constexpr auto kMiniMaxAudioModelId = "minimax-music-3";
constexpr auto kStableAudioAttribution = "Powered by Stability AI";
constexpr auto kFeatureStemSeparation = "stemSeparation";
constexpr auto kFeatureAudioGeneration = "audioGeneration";
constexpr juce::int64 kMinStemSystemRamMb = 8 * 1024;
constexpr juce::int64 kMinAudioSystemRamMb = 16 * 1024;
constexpr juce::int64 kMinAudioGpuMemoryMb = 8 * 1024;
constexpr auto kPythonHelpUrl = "https://www.python.org/downloads/";
constexpr auto kInstallSourceDownloadedRuntime = "downloadedRuntime";
constexpr auto kInstallSourceExternalPython = "externalPython";
constexpr auto kBuildRuntimeModeDownloadedRuntime = "downloaded-runtime";
constexpr auto kBuildRuntimeModeUnbundledDev = "unbundled-dev";
#if JUCE_WINDOWS
constexpr auto kSupportedExternalPythonRange = "Python 3.11";
#else
constexpr auto kSupportedExternalPythonRange = "Python 3.10 through 3.12";
#endif
constexpr double kInstallerOutputTimeoutMs = 20000.0;
constexpr double kInstallerMonitorPollMs = 150.0;
constexpr double kInstallerHeartbeatMs = 1000.0;

struct RuntimeDownloadCandidate
{
    juce::String key;
    juce::String displayName;
    juce::String selectionReason;
    juce::var manifestNode;
    juce::String backendRequested;
    juce::var backendInstallPlan;
};

bool isDiffusersSetupFailure(const StemSeparator::AiToolsStatus& status)
{
    // Cancellation can finish in either the worker or the common cancel path,
    // which labels its phase "cancelled". Model identity survives both paths.
    return (status.state == "error" || status.state == "cancelled")
        && (status.lastPhase == "stable_audio_import"
            || status.requestedModelId == kStableAudioModelId
            || status.requestedModelId == kMiniMaxAudioModelId);
}

juce::String quoteCommandPart(const juce::String& value)
{
    return value.quoted();
}

juce::String getPropertyString (const juce::var& value, const juce::Identifier& property)
{
    if (auto* obj = value.getDynamicObject())
        return obj->getProperty(property).toString();
    return {};
}

juce::StringArray varToStringArray (const juce::var& value)
{
    juce::StringArray result;
    if (auto* array = value.getArray())
    {
        for (const auto& item : *array)
            result.add(item.toString());
    }
    return result;
}

juce::StringArray getStableAudioRequiredRelativePaths(const juce::String& modelId)
{
    if (modelId == kMiniMaxAudioModelId)
        return { "modular_model_index.json", "language_model/config.json",
                 "transformer/config.json", "vocoder/config.json", "tokenizer/tokenizer_config.json",
                 "condition_encoder/config.json", "rvq_depth_decoder/config.json", "scheduler/scheduler_config.json" };
    return { "model_index.json", "vae/config.json", "transformer/config.json",
             "text_encoder/config.json", "tokenizer/tokenizer_config.json",
             "scheduler/scheduler_config.json", "duration_embedder/config.json" };
}

bool isOriginalStableAudioSnapshot(const juce::File& root)
{
    for (const auto& name : juce::StringArray { "model.safetensors", "model_config.json",
             "t5gemma-b-b-ul2/config.json", "t5gemma-b-b-ul2/model.safetensors", "t5gemma-b-b-ul2/tokenizer.model" })
        if (! root.getChildFile(name).existsAsFile()) return false;
    return ! root.getChildFile("model_index.json").existsAsFile();
}

// A Hub snapshot can link individual files to its blob cache. Materialize
// those files, but never walk a linked folder or copy the staging tree into
// itself through an alias of the user's model directory.
bool copyModelSnapshot(const juce::File& source, const juce::File& staging,
                       const std::atomic<bool>& cancelled, juce::String& error)
{
    namespace fs = std::filesystem;
    error = "Could not copy Diffusers audio files into the managed OpenStudio model folder.";
    std::error_code ec;
    const auto root = fs::canonical(fs::u8path(source.getFullPathName().toRawUTF8()), ec);
    if (ec) return false;
    const auto output = fs::u8path(staging.getFullPathName().toRawUTF8());
    auto parent = fs::canonical(output.parent_path(), ec);
    if (ec) return false;
    for (;;)
    {
        if (fs::equivalent(root, parent, ec))
        {
            error = "Choose a model snapshot outside the folder containing OpenStudio's managed models.";
            return false;
        }
        if (ec) return false;
        if (parent == parent.root_path()) break;
        parent = parent.parent_path();
    }
    if (!fs::create_directory(output, ec)) return false;
    fs::recursive_directory_iterator it(root, ec), end;
    for (; !ec && it != end; it.increment(ec))
    {
        if (cancelled.load()) return false;
        const auto& path = it->path();
        const auto destination = output / path.lexically_relative(root);
        if (it->is_directory(ec))
        {
            if (it->is_symlink(ec) || ec || fs::canonical(path, ec) != path || ec)
            {
                error = "Model snapshots cannot contain linked folders. Choose a snapshot with ordinary component folders.";
                return false;
            }
            if (!fs::create_directory(destination, ec)) return false;
        }
        else if (ec || !it->is_regular_file(ec) || !fs::copy_file(path, destination, ec))
            return false;
    }
    if (ec) return false;
    error.clear();
    return true;
}

struct InstallWorkerLifetime
{
    std::atomic<bool>& active;
    ~InstallWorkerLifetime() { active.store(false); }
};

juce::String normaliseFeatureId (juce::String value)
{
    value = value.trim();
    if (value == "stem" || value == "stems" || value == "stem-separation"
        || value == "stem_separation" || value == kFeatureStemSeparation)
        return kFeatureStemSeparation;

    if (value == "audio" || value == "music" || value == "audio-generation"
        || value == "audio_generation" || value == "music-generation"
        || value == "musicGeneration" || value == kFeatureAudioGeneration)
        return kFeatureAudioGeneration;

    return {};
}

void addFeatureIfMissing (juce::StringArray& features, const juce::String& featureId)
{
    if (featureId.isNotEmpty() && ! features.contains(featureId))
        features.add(featureId);
}

juce::StringArray normaliseFeatureArray (const juce::var& value)
{
    juce::StringArray features;

    if (auto* array = value.getArray())
    {
        for (const auto& entry : *array)
            addFeatureIfMissing(features, normaliseFeatureId(entry.toString()));
    }
    else
    {
        juce::StringArray tokens;
        tokens.addTokens(value.toString(), ",; \t\r\n", {});
        for (const auto& token : tokens)
            addFeatureIfMissing(features, normaliseFeatureId(token));
    }

    return features;
}

juce::StringArray defaultInstallFeatures()
{
    return { kFeatureStemSeparation };
}

juce::String summariseDiagnosticLines (const juce::StringArray& lines)
{
    if (lines.isEmpty())
        return {};

    auto joined = lines.joinIntoString(" | ");
    constexpr int maxLength = 280;
    if (joined.length() > maxLength)
        joined = joined.substring(0, maxLength - 3) + "...";
    return joined;
}

bool isAiToolsTerminalState (const juce::String& state)
{
    return state == "ready"
        || state == "error"
        || state == "cancelled"
        || state == "pythonMissing"
        || state == "runtimeMissing"
        || state == "modelMissing";
}

bool isInstallerTerminalFailureCode (const juce::String& errorCode)
{
    return errorCode == "installer_exited_incomplete"
        || errorCode == "installer_output_timeout";
}

bool hasNativeMusicProfile (const StemSeparator::AiToolsStatus& status)
{
    return status.musicGenerationAvailableProfiles.isEmpty()
        || status.musicGenerationAvailableProfiles.contains("ace-diffusers");
}

juce::File getApplicationRuntimeDirectory()
{
    return OpenStudioRuntime::executableFile().getParentDirectory();
}

juce::String makeIsoTimestamp()
{
    return juce::Time::getCurrentTime().toISO8601(true);
}

juce::String makeAiLogEvent (const juce::String& component,
                             const juce::String& phase,
                             const juce::String& event,
                             const juce::String& sessionId,
                             const std::function<void (juce::DynamicObject&)>& extraFields = {})
{
    auto payload = std::make_unique<juce::DynamicObject>();
    payload->setProperty("timestamp", makeIsoTimestamp());
    payload->setProperty("component", component);
    payload->setProperty("phase", phase);
    payload->setProperty("event", event);
    if (sessionId.isNotEmpty())
        payload->setProperty("sessionId", sessionId);
    if (extraFields)
        extraFields(*payload);
    return juce::JSON::toString(juce::var(payload.release()), true);
}

[[maybe_unused]] bool isLikelyNvidiaWindowsMachine()
{
#if JUCE_WINDOWS
    juce::ChildProcess probe;
    const auto command = "powershell -NoProfile -Command \"try { (Get-CimInstance Win32_VideoController | Select-Object -ExpandProperty Name) -join '\\n' } catch { '' }\"";
    if (probe.start(command) && probe.waitForProcessToFinish(8000))
        return probe.readAllProcessOutput().containsIgnoreCase("nvidia");
#endif
    return false;
}

#if JUCE_LINUX
bool isLikelyNvidiaLinuxMachine()
{
    return juce::File("/proc/driver/nvidia/version").exists()
        || juce::File("/dev/nvidiactl").exists()
        || OpenStudioAI::commandOutputContains({ "nvidia-smi", "-L" }, "nvidia");
}

bool isLikelyRocmLinuxMachine()
{
    return juce::File("/opt/rocm").isDirectory()
        || OpenStudioAI::commandOutputContains({ "rocminfo" }, "AMD")
        || OpenStudioAI::commandOutputContains({ "rocm-smi" }, "GPU");
}
#endif
}

#if JUCE_MAC
 #include "MacDiffusersSetup.inc"
#endif

StemSeparator::StemSeparator() = default;
StemSeparator::StemSeparator(AIRuntimeMaintenance::SessionLease&& lease, bool rebuild)
    : maintenanceLease(std::move(lease)), rebuildRequested(rebuild)
{
    jassert(maintenanceLease.isMaintenance());
}

StemSeparator::~StemSeparator()
{
    shuttingDown.store(true);
    cancel();
    cancelAiToolsInstall();
    backgroundTasks.removeAllJobs(true, -1);
    cancelAiToolsInstall(); // Also stop a child launched just before cancellation.
    stopInstallMonitor();
}

juce::File StemSeparator::getUserDataRoot() const
{
    if (qualificationDataRoot != juce::File()) return qualificationDataRoot;
    return AIRuntimeMaintenance::dataRoot();
}

juce::File StemSeparator::getUserRuntimeRoot() const
{
    return AIManagedRuntime::getActiveStemRuntimeRoot(getUserDataRoot());
}

juce::File StemSeparator::getStableAudioRuntimeRoot() const
{
    return getUserDataRoot().getChildFile("diffusers-audio-runtime");
}

juce::File StemSeparator::getUserModelsDir() const
{
    return getUserDataRoot().getChildFile("models");
}

juce::File StemSeparator::getMusicGenerationCheckpointRoot() const
{
    if (qualificationDataRoot != juce::File())
        return qualificationDataRoot.getChildFile("generation-models");
    return juce::File::getSpecialLocation(juce::File::userHomeDirectory)
        .getChildFile(".cache")
        .getChildFile("ace-step")
        .getChildFile("diffusers");
}

juce::File StemSeparator::getStableAudioModelRoot(const juce::String& modelId) const
{
    return getUserModelsDir().getChildFile(modelId);
}

juce::File StemSeparator::findStableAudioPython() const
{
   #if JUCE_MAC
    return MacDiffusersRuntime::status(getStableAudioRuntimeRoot()).python;
   #else
    return findPythonInRuntimeRoot(AIManagedRuntime::activeAudioRoot(getStableAudioRuntimeRoot()));
   #endif
}

juce::File StemSeparator::getAiToolsInstallLogFile() const
{
    return getUserDataRoot().getChildFile("logs").getChildFile("AiToolsInstall.log");
}

juce::File StemSeparator::getAiRuntimeDownloadsDir() const
{
    return getUserDataRoot().getChildFile("runtime-downloads");
}

juce::String StemSeparator::getAiRuntimeManifestUrl() const
{
    if (qualificationManifestUrl.isNotEmpty()) return qualificationManifestUrl;
#if defined(OPENSTUDIO_AI_RUNTIME_MANIFEST_URL)
    return OPENSTUDIO_AI_RUNTIME_MANIFEST_URL;
#else
    return {};
#endif
}

juce::String StemSeparator::getAiRuntimePlatformKey() const
{
#if JUCE_WINDOWS
    return "windows";
#elif JUCE_MAC
    return "macos";
#else
    return "linux";
#endif
}

juce::String StemSeparator::getAiRuntimeArchitectureKey() const
{
#if JUCE_WINDOWS
    return "x64";
#elif JUCE_MAC
   #if defined(__aarch64__) || defined(__arm64__) || defined(JUCE_ARM)
    return "arm64";
   #else
    return "x64";
   #endif
#elif JUCE_LINUX
   #if defined(__aarch64__) || defined(__arm64__)
    return "arm64";
   #else
    return "x64";
   #endif
#else
    return {};
#endif
}

juce::File StemSeparator::findSystemPython(bool forAudioSetup) const
{
    juce::ignoreUnused(forAudioSetup);
#if JUCE_WINDOWS
    const auto isSupportedPythonVersion = [forAudioSetup] (juce::String versionText)
    {
        versionText = versionText.trim();
        if (versionText.startsWithIgnoreCase("Python "))
            versionText = versionText.fromFirstOccurrenceOf("Python ", false, false).trim();

        auto parts = juce::StringArray::fromTokens(versionText, ".", "");
        if (parts.size() < 2)
            return false;

        const auto major = parts[0].getIntValue();
        const auto minor = parts[1].retainCharacters("0123456789").getIntValue();
        return major == 3 && minor >= (forAudioSetup ? 11 : 10) && minor <= 12;
    };

    const auto isSupportedPythonExecutable = [&] (const juce::File& candidate)
    {
        if (! candidate.existsAsFile())
            return false;

        juce::ChildProcess versionProbe;
        const auto probe = forAudioSetup
            ? juce::StringArray { candidate.getFullPathName(), "-I", "-c",
                                  "import sys; print(sys.version.split()[0] if sys.maxsize > 2**32 else '')" }
            : juce::StringArray { candidate.getFullPathName(), "--version" };
        if (! versionProbe.start(probe) || ! versionProbe.waitForProcessToFinish(5000))
            return false;

        return isSupportedPythonVersion(versionProbe.readAllProcessOutput());
    };

    const auto resolvePyLauncherPython = [&] (const juce::String& selector) -> juce::File
    {
        juce::ChildProcess pyLauncher;
        const auto command = "py -" + selector + " -c \"import sys; print(sys.executable)\"";
        if (! pyLauncher.start(command) || ! pyLauncher.waitForProcessToFinish(5000))
            return {};

        const auto output = pyLauncher.readAllProcessOutput().trim();
        if (output.isEmpty())
            return {};

        juce::File systemPython(output);
        if (isSupportedPythonExecutable(systemPython))
            return systemPython;

        return {};
    };

    if (forAudioSetup)
    {
        const auto existing = findPythonInRuntimeRoot(getStableAudioRuntimeRoot());
        if (isSupportedPythonExecutable(existing)) return existing;
    }

    for (const auto& selector : { juce::String("3.12"), juce::String("3.11"), juce::String("3.10") })
        if (auto launcherPython = resolvePyLauncherPython(selector); launcherPython.existsAsFile())
            return launcherPython;

    juce::ChildProcess where;
    if (where.start("where python") && where.waitForProcessToFinish(3000))
    {
        auto output = where.readAllProcessOutput().trim();
        if (output.isNotEmpty())
        {
            juce::StringArray candidates;
            candidates.addLines(output);
            for (auto candidatePath : candidates)
            {
                juce::File systemPython(candidatePath.trim());
                if (isSupportedPythonExecutable(systemPython))
                    return systemPython;
            }
        }
    }
    if (forAudioSetup)
    {
        const auto managed = findPython();
        if (isSupportedPythonExecutable(managed)) return managed;
    }
#elif JUCE_MAC
    juce::ChildProcess which;
    if (which.start("which python3") && which.waitForProcessToFinish(3000))
    {
        auto output = which.readAllProcessOutput().trim();
        if (output.isNotEmpty())
        {
            juce::File systemPython(output);
            if (systemPython.existsAsFile())
                return systemPython;
        }
    }

    for (const auto& path : { "/opt/homebrew/bin/python3", "/usr/local/bin/python3", "/usr/bin/python3" })
    {
        juce::File systemPy(path);
        if (systemPy.existsAsFile())
            return systemPy;
    }
#elif JUCE_LINUX
    juce::ChildProcess which;
    if (which.start("which python3") && which.waitForProcessToFinish(3000))
    {
        auto output = which.readAllProcessOutput().trim();
        if (output.isNotEmpty())
        {
            juce::File systemPython(output);
            if (systemPython.existsAsFile())
                return systemPython;
        }
    }

    for (const auto& path : { "/usr/bin/python3", "/usr/local/bin/python3", "/opt/homebrew/bin/python3" })
    {
        juce::File systemPy(path);
        if (systemPy.existsAsFile())
            return systemPy;
    }
#endif

    return {};
}

juce::File StemSeparator::findPythonInRuntimeRoot (const juce::File& runtimeRoot) const
{
    if (! runtimeRoot.isDirectory())
        return {};

#if JUCE_WINDOWS
    auto python = runtimeRoot.getChildFile("python.exe");
    if (! python.existsAsFile())
        python = runtimeRoot.getChildFile("python/python.exe");
    if (! python.existsAsFile())
        python = runtimeRoot.getChildFile("Scripts/python.exe");
#else
    auto python = runtimeRoot.getChildFile("python3");
    if (! python.existsAsFile())
        python = runtimeRoot.getChildFile("python/bin/python3");
    if (! python.existsAsFile())
        python = runtimeRoot.getChildFile("bin/python3");
    if (! python.existsAsFile())
        python = runtimeRoot.getChildFile("python/bin/python");
    if (! python.existsAsFile())
        python = runtimeRoot.getChildFile("bin/python");
#endif

    if (python.existsAsFile())
        return python;

    return {};
}

juce::File StemSeparator::findPython() const
{
    const auto userRuntime = getUserRuntimeRoot();
    auto python = findPythonInRuntimeRoot(userRuntime);
    if (python.existsAsFile())
        return python;

    return {};
}

juce::File StemSeparator::findScript() const
{
    auto appDir = getApplicationRuntimeDirectory();

    auto script = appDir.getChildFile("../../../tools/stem_separator.py");
    if (script.existsAsFile())
        return script;

    script = appDir.getChildFile("scripts/stem_separator.py");
    if (script.existsAsFile())
        return script;

#if JUCE_MAC
    auto resourcesDir = appDir.getParentDirectory().getChildFile("Resources");
    script = resourcesDir.getChildFile("scripts/stem_separator.py");
    if (script.existsAsFile())
        return script;
#endif

    return {};
}

juce::File StemSeparator::findInstallerScript() const
{
    auto appDir = getApplicationRuntimeDirectory();

    auto script = appDir.getChildFile("../../../tools/install_ai_tools.py");
    if (script.existsAsFile())
        return script;

    script = appDir.getChildFile("scripts/install_ai_tools.py");
    if (script.existsAsFile())
        return script;

#if JUCE_MAC
    auto resourcesDir = appDir.getParentDirectory().getChildFile("Resources");
    script = resourcesDir.getChildFile("scripts/install_ai_tools.py");
    if (script.existsAsFile())
        return script;
#endif

    return {};
}

juce::File StemSeparator::findRuntimeProbeScript() const
{
    auto appDir = getApplicationRuntimeDirectory();

    auto script = appDir.getChildFile("../../../tools/ai_runtime_probe.py");
    if (script.existsAsFile())
        return script;

    script = appDir.getChildFile("scripts/ai_runtime_probe.py");
    if (script.existsAsFile())
        return script;

#if JUCE_MAC
    auto resourcesDir = appDir.getParentDirectory().getChildFile("Resources");
    script = resourcesDir.getChildFile("scripts/ai_runtime_probe.py");
    if (script.existsAsFile())
        return script;
#endif

    return {};
}

juce::File StemSeparator::findModelsDir() const
{
    const auto userModelsDir = getUserModelsDir();
    if (hasRequiredModel(userModelsDir))
        return userModelsDir;

    auto appDir = getApplicationRuntimeDirectory();

    auto modelsDir = appDir.getChildFile("../../../resources/models");
    if (hasRequiredModel(modelsDir))
        return modelsDir;

    modelsDir = appDir.getChildFile("models");
    if (hasRequiredModel(modelsDir))
        return modelsDir;

#if JUCE_MAC
    auto resourcesDir = appDir.getParentDirectory().getChildFile("Resources");
    modelsDir = resourcesDir.getChildFile("models");
    if (hasRequiredModel(modelsDir))
        return modelsDir;
#endif

    userModelsDir.createDirectory();
    return userModelsDir;
}

bool StemSeparator::canImportAudioSeparator(const juce::File& python) const
{
    if (! python.existsAsFile())
        return false;

    juce::ChildProcess check;
    const juce::StringArray cmd { python.getFullPathName(), "-c",
                                  "import audio_separator.separator; print('ok')" };

    if (check.start(cmd) && check.waitForProcessToFinish(15000))
        return check.readAllProcessOutput().trim().contains("ok");

    return false;
}

StemSeparator::RuntimeCapabilities StemSeparator::probeRuntimeCapabilities (const juce::File& python,
                                                                            const juce::File& modelsDir,
                                                                            const juce::String& modelName,
                                                                            const juce::String& accelerationMode) const
{
    RuntimeCapabilities capabilities;
    capabilities.interpreterPath = python.getFullPathName();

    if (! python.existsAsFile())
    {
        appendAiToolsLogLine (makeAiLogEvent ("host", "probe", "probe_skipped", "",
            [] (juce::DynamicObject& o) { o.setProperty ("reason", "python executable not found"); }));
        return capabilities;
    }

    const auto probeScript = findRuntimeProbeScript();
    if (! probeScript.existsAsFile())
    {
        appendAiToolsLogLine (makeAiLogEvent ("host", "probe", "probe_skipped", "",
            [&] (juce::DynamicObject& o) { o.setProperty ("reason", "probe script not found"); }));
        return capabilities;
    }

    juce::StringArray command { python.getFullPathName(), probeScript.getFullPathName(),
        "--models-dir", modelsDir.getFullPathName(), "--model", modelName,
        "--music-gen-checkpoint-root", getMusicGenerationCheckpointRoot().getFullPathName(),
        "--music-gen-model", kPinnedMusicGenerationModelId, "--acceleration-mode", accelerationMode };
    if (maintenanceLease.isMaintenance()) command.add("--include-installed-features");
    juce::String output;
    if (! OpenStudioAI::readCommandOutput(command, output, OpenStudioAI::runtimeEnvironment(), 30000.0, maintenanceLease.workerInput())
        || output.trim().isEmpty())
    {
        appendAiToolsLogLine(makeAiLogEvent("host", "probe", "probe_failed", "",
            [&] (juce::DynamicObject& o) { o.setProperty("reason", "runtime probe failed or timed out");
                                          o.setProperty("outputSnippet", output.substring(0, 300)); }));
        return capabilities;
    }
    output = output.trim();

    const auto lastLine = output.fromLastOccurrenceOf("\n", false, false).trim();
    const auto json = juce::JSON::parse(lastLine.isNotEmpty() ? lastLine : output);
    if (! json.isObject())
        return capabilities;

    if (auto* obj = json.getDynamicObject())
    {
        capabilities.probeReport = json;
        capabilities.baseRuntimeReady = static_cast<bool>(obj->getProperty("baseRuntimeReady"));
        capabilities.runtimeReady = static_cast<bool>(obj->getProperty("runtimeReady"));
        capabilities.modelInstalled = static_cast<bool>(obj->getProperty("modelInstalled"));
        capabilities.supportedBackends = varToStringArray(obj->getProperty("supportedBackends"));
        capabilities.selectedBackend = obj->getProperty("selectedBackend").toString();
        capabilities.runtimeVersion = obj->getProperty("runtimeVersion").toString();
        capabilities.modelVersion = obj->getProperty("modelVersion").toString();
        capabilities.restartRequired = static_cast<bool>(obj->getProperty("restartRequired"));
        capabilities.aceStepVersion = obj->getProperty("aceStepVersion").toString();
        capabilities.musicGenerationReady = static_cast<bool>(obj->getProperty("musicGenerationReady"));
        capabilities.musicGenerationLayoutValid = static_cast<bool>(obj->getProperty("musicGenerationLayoutValid"));
        capabilities.musicGenerationModelId = obj->getProperty("musicGenerationModelId").toString();
        capabilities.musicGenerationModelRepoId = obj->getProperty("musicGenerationModelRepoId").toString();
        capabilities.musicGenerationSharedRepoId = obj->getProperty("musicGenerationSharedRepoId").toString();
        capabilities.musicGenerationCheckpointRoot = obj->getProperty("musicGenerationCheckpointRoot").toString();
        capabilities.musicGenerationStatusMessage = obj->getProperty("musicGenerationStatusMessage").toString();
        capabilities.musicGenerationFailureCode = obj->getProperty("musicGenerationFailureCode").toString();
        capabilities.musicGenerationPerformanceReady = static_cast<bool>(obj->getProperty("musicGenerationPerformanceReady"));
        capabilities.musicGenerationPerformanceStatusMessage = obj->getProperty("musicGenerationPerformanceStatusMessage").toString();
        capabilities.musicGenerationRuntimeProfiles = obj->getProperty("musicGenerationRuntimeProfiles");
        capabilities.musicGenerationAvailableProfiles = varToStringArray(obj->getProperty("musicGenerationAvailableProfiles"));
        capabilities.musicGenerationUnavailableProfiles = obj->getProperty("musicGenerationUnavailableProfiles");
        capabilities.musicGenerationDefaultProfile = obj->getProperty("musicGenerationDefaultProfile").toString();
        capabilities.musicGenerationWarmSessionCapable = static_cast<bool>(obj->getProperty("musicGenerationWarmSessionCapable"));
    }

    if (capabilities.supportedBackends.isEmpty())
        capabilities.supportedBackends.add("cpu");
    if (capabilities.selectedBackend.isEmpty())
        capabilities.selectedBackend = "cpu";
    if (capabilities.modelVersion.isEmpty())
        capabilities.modelVersion = modelName;

    return capabilities;
}

bool StemSeparator::hasRequiredModel(const juce::File& modelsDir)
{
    const auto checkpoint = modelsDir.getChildFile(kStemModelName);
    const auto configuration = modelsDir.getChildFile(kStemModelConfigName);
    return checkpoint.existsAsFile() && checkpoint.getSize() > 0
        && configuration.existsAsFile() && configuration.getSize() > 0;
}

juce::StringArray StemSeparator::getMissingStableAudioFiles (const juce::File& modelRoot, const juce::String& modelId) const
{
    juce::StringArray missing;
    if (! modelRoot.isDirectory())
    {
        missing.add(modelRoot.getFullPathName());
        return missing;
    }

    const auto requiredPaths = modelId == kPinnedMusicGenerationModelId
        ? juce::StringArray { "model_index.json", "transformer/config.json", "vae/config.json", "text_encoder/config.json", "condition_encoder/config.json", "scheduler/scheduler_config.json", "tokenizer/tokenizer_config.json" }
        : getStableAudioRequiredRelativePaths(modelId);
    for (const auto& relativePath : requiredPaths)
    {
        if (! modelRoot.getChildFile(relativePath).existsAsFile())
            missing.add(relativePath);
    }
    const juce::StringArray weightedComponents = modelId == kMiniMaxAudioModelId
        ? juce::StringArray { "language_model", "condition_encoder", "rvq_depth_decoder", "transformer", "vocoder" }
        : modelId == kPinnedMusicGenerationModelId
            ? juce::StringArray { "vae", "transformer", "text_encoder", "condition_encoder" }
            : juce::StringArray { "vae", "transformer", "text_encoder", "duration_embedder" };
    for (const auto& component : weightedComponents)
    {
        const auto directory = modelRoot.getChildFile(component);
        auto weights = directory.findChildFiles(juce::File::findFiles, false, "*.safetensors");
        weights.addArray(directory.findChildFiles(juce::File::findFiles, false, "*.bin"));
        bool validWeights = ! weights.isEmpty();
        for (const auto& weight : weights)
            validWeights = validWeights && weight.getSize() > 1024; // Reject LFS pointer stubs.
        for (const auto& index : directory.findChildFiles(juce::File::findFiles, false, "*.index.json"))
        {
            const auto document = juce::JSON::parse(index);
            auto* shards = document.getProperty("weight_map", {}).getDynamicObject();
            if (shards == nullptr || shards->getProperties().size() == 0)
            {
                validWeights = false;
                continue;
            }
            for (const auto& shard : shards->getProperties())
            {
                const auto path = directory.getChildFile(shard.value.toString());
                if (! path.isAChildOf(directory) || ! path.existsAsFile() || path.getSize() <= 1024)
                    validWeights = false;
            }
        }
        if (! validWeights)
            missing.add(component + "/complete model weights (including every indexed shard)");
    }
    return missing;
}

bool StemSeparator::isStableAudioModelFolderValid (const juce::File& modelRoot) const
{
    return getMissingStableAudioFiles(modelRoot).isEmpty();
}

bool StemSeparator::isExternalPythonFallbackEnabled() const
{
    if (qualificationDataRoot != juce::File()) return false;
#if OPENSTUDIO_ENABLE_EXTERNAL_PYTHON_AI_FALLBACK
    return true;
#else
    return false;
#endif
}

bool StemSeparator::hasStableAudioRuntime() const
{
   #if JUCE_MAC
    return findStableAudioPython() != juce::File();
   #else
    #if JUCE_WINDOWS
    if (AIManagedRuntime::audioReleaseReady(getStableAudioRuntimeRoot())) return true;
    #endif
    const auto python = findStableAudioPython();
    return python.existsAsFile()
        && getStableAudioRuntimeRoot()
            .getChildFile(".openstudio-diffusers-audio-ready-v1")
            .existsAsFile();
   #endif
}

juce::StringArray StemSeparator::featuresForRuntimeCandidate(const InstallOptions& options, const AiToolsStatus& status)
{
    auto features = options.selectedFeatures;
    for (const auto& feature : status.installedFeatures) addFeatureIfMissing(features, feature);
    if (status.scriptAvailable && status.runtimeInstalled && status.modelInstalled)
        addFeatureIfMissing(features, kFeatureStemSeparation);
    if (status.musicGenerationReady && status.musicGenerationLayoutValid)
        addFeatureIfMissing(features, kFeatureAudioGeneration);
    return features;
}

StemSeparator::InstallOptions StemSeparator::parseInstallOptions (const juce::String& optionsJson, bool legacyConfirmed) const
{
    InstallOptions options;
    options.userConfirmedDownload = legacyConfirmed;
    options.selectedFeatures = defaultInstallFeatures();

    const auto trimmed = optionsJson.trim();
    if (trimmed.isEmpty())
        return options;

    const auto parsed = juce::JSON::parse(trimmed);
    if (! parsed.isObject())
        return options;

    if (parsed.hasProperty("userConfirmedDownload"))
        options.userConfirmedDownload = static_cast<bool>(parsed["userConfirmedDownload"]);
    options.cpuOnly = parsed.getProperty("accelerationMode", "auto").toString() == "cpu-only";
    options.repairRuntime = static_cast<bool>(parsed.getProperty("repairRuntime", false));
    options.automaticRepair = static_cast<bool>(parsed.getProperty("automaticRepair", false));
    options.requiredBackend = parsed.getProperty("requiredBackend", "").toString();
    options.prepareOptimization = parsed.getProperty("prepareOptimization", "").toString();

    if (parsed.hasProperty("requestedFeature"))
        options.requestedFeature = normaliseFeatureId(parsed["requestedFeature"].toString());

    if (parsed.hasProperty("modelVariant"))
        options.modelVariant = parsed["modelVariant"].toString();
    if (parsed.hasProperty("modelId"))
        options.modelId = parsed["modelId"].toString().trim();

    if (parsed.hasProperty("selectedFeatures"))
        options.selectedFeatures = normaliseFeatureArray(parsed["selectedFeatures"]);

    if (parsed.hasProperty("huggingFaceToken"))
        options.huggingFaceToken = parsed["huggingFaceToken"].toString().trim();
    if (parsed.hasProperty("stableAudioModelPath"))
        options.stableAudioModelPath = parsed["stableAudioModelPath"].toString();

    if (parsed.hasProperty("stableAudioLicenseAccepted"))
        options.stableAudioLicenseAccepted = static_cast<bool>(parsed["stableAudioLicenseAccepted"]);
    options.runtimeOnly = parsed["runtimeOnly"].isBool() && static_cast<bool>(parsed["runtimeOnly"]);

    if (options.selectedFeatures.isEmpty() && options.requestedFeature.isNotEmpty())
        options.selectedFeatures.add(options.requestedFeature);

    if (options.selectedFeatures.isEmpty())
        options.selectedFeatures = defaultInstallFeatures();

    return options;
}

StemSeparator::HardwareStatus StemSeparator::probeHardwareStatus() const
{
    if (qualificationDataRoot.getFullPathName().isNotEmpty()) ++qualificationHardwareProbeCount;
    HardwareStatus hardware;
    hardware.systemRamMb = static_cast<juce::int64>(juce::SystemStats::getMemorySizeInMegabytes());

#if JUCE_MAC
    // Apple Silicon has a single memory pool. Check the host before setup,
    // then verify real MPS execution in the installed Python environment.
    if (MacDiffusersRuntime::canProvision())
    {
        hardware.gpuBackend = "mps";
        hardware.gpuName = "Apple Metal (unified memory)";
        hardware.gpuMemoryMb = hardware.systemRamMb;
        hardware.gpuMemoryDetected = hardware.systemRamMb > 0;
        hardware.audioGenerationGpuSupported = true;
    }
#else
    auto probeNvidia = [] (HardwareStatus& target)
    {
        juce::ChildProcess probe;
        const auto command = "nvidia-smi --query-gpu=name,memory.total --format=csv,noheader,nounits";
        if (! probe.start(command) || ! probe.waitForProcessToFinish(5000))
            return;

        auto output = probe.readAllProcessOutput();
        if (probe.getExitCode() != 0)
            return;

        juce::StringArray lines;
        lines.addLines(output);
        for (const auto& line : lines)
        {
            juce::StringArray parts;
            parts.addTokens(line, ",", {});
            if (parts.size() < 2)
                continue;

            const auto memoryMb = static_cast<juce::int64>(
                parts[parts.size() - 1].retainCharacters("0123456789.").getDoubleValue());
            if (memoryMb > target.gpuMemoryMb)
            {
                target.gpuBackend = "cuda";
                target.gpuName = parts[0].trim();
                target.gpuMemoryMb = memoryMb;
                target.gpuMemoryDetected = true;
                target.audioGenerationGpuSupported = true;
            }
        }
    };

    probeNvidia(hardware);
#endif

#if JUCE_LINUX
    if (hardware.gpuBackend == "none")
    {
        juce::String output;
        juce::int64 memoryMb = 0;
        if (OpenStudioAI::readCommandOutput({ "rocminfo" }, output, {}, 8000.0, maintenanceLease.workerInput()))
        {
            memoryMb = OpenStudioAI::rocmGpuPoolMemoryMb(output);
            hardware.gpuArchitecture = OpenStudioAI::rocmGpuArchitecture(output);
        }
        if (memoryMb == 0 && OpenStudioAI::readCommandOutput({ "rocm-smi", "--showmeminfo", "vram" }, output, {}, 8000.0, maintenanceLease.workerInput()))
            for (const auto& line : juce::StringArray::fromLines(output))
                if (line.contains("VRAM Total Memory (B):"))
                    memoryMb = juce::jmax(memoryMb, line.fromLastOccurrenceOf(":", false, false).trim().getLargeIntValue() / (1024 * 1024));
        if (memoryMb > 0)
        {
            hardware.gpuBackend = "rocm";
            hardware.gpuName = "AMD ROCm GPU";
            hardware.gpuMemoryMb = memoryMb;
            hardware.gpuMemoryDetected = true;
            hardware.audioGenerationGpuSupported = true;
        }
    }
#endif

    if (hardware.systemRamMb <= 0)
        hardware.stemSeparationBlockReason = "system memory could not be detected";
    else if (hardware.systemRamMb < kMinStemSystemRamMb)
        hardware.stemSeparationBlockReason = "at least 8 GB system RAM is required";

    hardware.stemSeparationCompatible = hardware.stemSeparationBlockReason.isEmpty();

    if (hardware.systemRamMb <= 0)
        hardware.audioGenerationBlockReason = "system memory could not be detected";
    else if (hardware.systemRamMb < kMinAudioSystemRamMb)
        hardware.audioGenerationBlockReason = "at least 16 GB system RAM is required";
   #if JUCE_MAC
    else if (! hardware.audioGenerationGpuSupported)
        hardware.audioGenerationBlockReason = "Apple Silicon running macOS 14 or later is required";
   #endif
    else if (! hardware.audioGenerationGpuSupported || hardware.gpuMemoryMb < kMinAudioGpuMemoryMb)
        hardware.audioGenerationBlockReason = "supported GPU with at least 8 GB memory was not detected";

    hardware.audioGenerationCompatible = hardware.audioGenerationBlockReason.isEmpty();
    return hardware;
}

juce::var StemSeparator::hardwareStatusToVar (const HardwareStatus& hardware)
{
    auto requirements = std::make_unique<juce::DynamicObject>();
    auto stemRequirements = std::make_unique<juce::DynamicObject>();
    stemRequirements->setProperty("minSystemRamMb", static_cast<double>(kMinStemSystemRamMb));
    requirements->setProperty(kFeatureStemSeparation, juce::var(stemRequirements.release()));

    auto audioRequirements = std::make_unique<juce::DynamicObject>();
    audioRequirements->setProperty("minSystemRamMb", static_cast<double>(kMinAudioSystemRamMb));
    audioRequirements->setProperty("minGpuMemoryMb", static_cast<double>(kMinAudioGpuMemoryMb));
    juce::Array<juce::var> supportedGpuBackends;
    supportedGpuBackends.add("cuda");
    supportedGpuBackends.add("rocm");
    supportedGpuBackends.add("mps");
    audioRequirements->setProperty("supportedGpuBackends", supportedGpuBackends);
    requirements->setProperty(kFeatureAudioGeneration, juce::var(audioRequirements.release()));

    auto obj = std::make_unique<juce::DynamicObject>();
    obj->setProperty("schemaVersion", 1);
   #if JUCE_ARM && JUCE_64BIT
    obj->setProperty("architecture", "arm64");
   #elif JUCE_INTEL && JUCE_64BIT
    obj->setProperty("architecture", "x64");
   #endif
   #if JUCE_WINDOWS
    obj->setProperty("platform", "windows");
   #elif JUCE_LINUX
    obj->setProperty("platform", "linux");
   #elif JUCE_MAC
    obj->setProperty("platform", "darwin");
   #endif
    obj->setProperty("systemRamMb", static_cast<double>(hardware.systemRamMb));
    obj->setProperty("systemRamGb", hardware.systemRamMb > 0 ? hardware.systemRamMb / 1024.0 : 0.0);
    obj->setProperty("gpuBackend", hardware.gpuBackend);
    obj->setProperty("gpuName", hardware.gpuName);
    obj->setProperty("gpuArchitecture", hardware.gpuArchitecture);
    obj->setProperty("gpuMemoryMb", static_cast<double>(hardware.gpuMemoryMb));
    obj->setProperty("gpuMemoryGb", hardware.gpuMemoryMb > 0 ? hardware.gpuMemoryMb / 1024.0 : 0.0);
    obj->setProperty("gpuMemoryDetected", hardware.gpuMemoryDetected);
    obj->setProperty("audioGenerationGpuSupported", hardware.audioGenerationGpuSupported);
    obj->setProperty("requirements", juce::var(requirements.release()));
    return juce::var(obj.release());
}

juce::var StemSeparator::buildFeatureStatusVar (const AiToolsStatus& status, const HardwareStatus& hardware)
{
    auto buildFeature = [&] (const juce::String& id,
                             const juce::String& label,
                             bool compatible,
                             const juce::String& blockReason,
                             bool ready,
                             bool requiresGpu,
                             juce::int64 minSystemRamMb,
                             juce::int64 minGpuMemoryMb = 0)
    {
        auto feature = std::make_unique<juce::DynamicObject>();
        feature->setProperty("id", id);
        feature->setProperty("label", label);
        feature->setProperty("selected", status.selectedFeatures.contains(id));
        feature->setProperty("requested", status.requestedFeatures.contains(id) || status.requestedFeature == id);
        feature->setProperty("installed", status.installedFeatures.contains(id) || ready);
        feature->setProperty("ready", ready);
        feature->setProperty("compatible", compatible);
        feature->setProperty("blocked", ! compatible);
        feature->setProperty("blockReason", blockReason);
        feature->setProperty("requiresGpu", requiresGpu);
        feature->setProperty("minSystemRamMb", static_cast<double>(minSystemRamMb));
        if (minGpuMemoryMb > 0)
            feature->setProperty("minGpuMemoryMb", static_cast<double>(minGpuMemoryMb));
        feature->setProperty("message", compatible
            ? label + " is compatible with this machine."
            : "This machine does not meet " + label + " requirements: " + blockReason + ".");
        return juce::var(feature.release());
    };

    const auto stemReady = status.scriptAvailable && status.runtimeInstalled && status.modelInstalled;
    const auto audioReady = status.musicGenerationReady
        && status.musicGenerationLayoutValid
        && hasNativeMusicProfile(status);

    auto features = std::make_unique<juce::DynamicObject>();
    features->setProperty(kFeatureStemSeparation,
                          buildFeature(kFeatureStemSeparation,
                                       "Stem Separation",
                                       hardware.stemSeparationCompatible,
                                       hardware.stemSeparationBlockReason,
                                       stemReady,
                                       false,
                                       kMinStemSystemRamMb));
    features->setProperty(kFeatureAudioGeneration,
                          buildFeature(kFeatureAudioGeneration,
                                       "Audio Generation",
                                       hardware.audioGenerationCompatible,
                                       hardware.audioGenerationBlockReason,
                                       audioReady,
                                       true,
                                       kMinAudioSystemRamMb,
                                       kMinAudioGpuMemoryMb));
    return juce::var(features.release());
}

StemSeparator::AiToolsStatus StemSeparator::buildAiToolsStatus (const juce::File& systemPython,
                                                                const juce::File& script,
                                                                const juce::File& installerScript,
                                                                const RuntimeCapabilities& capabilities,
                                                                const HardwareStatus& hardware,
                                                                bool runtimeInstalled,
                                                                bool modelInstalled) const
{
    auto status = getCachedAiToolsStatusSnapshot();
    const auto devFallbackEnabled = isExternalPythonFallbackEnabled();
    const auto manifestUrl = getAiRuntimeManifestUrl().trim();

    status.pythonDetected = systemPython.existsAsFile();
    status.scriptAvailable = script.existsAsFile();
    status.installerAvailable = installerScript.existsAsFile();
    status.runtimeInstalled = runtimeInstalled;
    status.modelInstalled = modelInstalled;
    // Derive the summary, activity and feature flags from the same probe as the model cards.
    status.supportedBackends = capabilities.supportedBackends;
    status.selectedBackend = capabilities.selectedBackend;
    status.runtimeVersion = capabilities.runtimeVersion;
    status.modelVersion = capabilities.modelVersion;
    status.restartRequired = capabilities.restartRequired;
    status.aceStepVersion = capabilities.aceStepVersion;
    status.musicGenerationReady = capabilities.musicGenerationReady;
    status.musicGenerationLayoutValid = capabilities.musicGenerationLayoutValid;
    status.musicGenerationModelId = capabilities.musicGenerationModelId;
    status.musicGenerationModelRepoId = capabilities.musicGenerationModelRepoId;
    status.musicGenerationSharedRepoId = capabilities.musicGenerationSharedRepoId;
    status.musicGenerationCheckpointRoot = capabilities.musicGenerationCheckpointRoot;
    status.musicGenerationStatusMessage = capabilities.musicGenerationStatusMessage;
    status.musicGenerationFailureCode = capabilities.musicGenerationFailureCode;
    status.musicGenerationPerformanceReady = capabilities.musicGenerationPerformanceReady;
    status.musicGenerationPerformanceStatusMessage = capabilities.musicGenerationPerformanceStatusMessage;
    status.musicGenerationRuntimeProfiles = capabilities.musicGenerationRuntimeProfiles;
    status.musicGenerationAvailableProfiles = capabilities.musicGenerationAvailableProfiles;
    status.musicGenerationUnavailableProfiles = capabilities.musicGenerationUnavailableProfiles;
    status.musicGenerationDefaultProfile = capabilities.musicGenerationDefaultProfile;
    status.musicGenerationWarmSessionCapable = capabilities.musicGenerationWarmSessionCapable;
    const auto musicGenerationFullyReady = status.musicGenerationReady
        && status.musicGenerationLayoutValid && hasNativeMusicProfile(status);
    status.installedFeatures.clear();
    if (status.scriptAvailable && status.runtimeInstalled && status.modelInstalled)
        status.installedFeatures.add(kFeatureStemSeparation);
    if (musicGenerationFullyReady)
        status.installedFeatures.add(kFeatureAudioGeneration);
    status.buildRuntimeMode = devFallbackEnabled ? kBuildRuntimeModeUnbundledDev : kBuildRuntimeModeDownloadedRuntime;
    status.requiresExternalPython = devFallbackEnabled;
    status.installSource = devFallbackEnabled ? juce::String(kInstallSourceExternalPython)
                                              : juce::String(kInstallSourceDownloadedRuntime);
    status.helpUrl = status.requiresExternalPython ? juce::String(kPythonHelpUrl) : juce::String();
    status.detailLogPath = getAiToolsInstallLogFile().getFullPathName();
    if (status.selectedFeatures.isEmpty())
        status.selectedFeatures = defaultInstallFeatures();
    status.hardware = hardwareStatusToVar(hardware);

    if (status.installInProgress)
    {
        status.features = buildFeatureStatusVar(status, hardware);
        return status;
    }

    status.available = status.scriptAvailable && status.runtimeInstalled && status.modelInstalled;

    if (status.available)
    {
        status.state = "ready";
        status.progress = 1.0f;
        status.stepLabel = musicGenerationFullyReady ? "AI tools are ready." : "Stem separation is ready.";
        status.stepIndex = 0;
        status.stepCount = 0;
        status.bytesDownloaded = 0;
        status.bytesTotal = 0;
        status.bytesCached = 0;
        status.downloadHint.clear();
        status.isLargeDownload = false;
        status.error.clear();
        status.errorCode.clear();
        status.statusWarning.clear();
        status.statusWarningCode.clear();
        status.terminalReason.clear();
        status.lastPhase = "ready";
        status.message = musicGenerationFullyReady
            ? "AI tools are ready."
            : (! hasNativeMusicProfile(status)
                ? "Stem separation is ready, but the ACE-Step Diffusers backend is still missing required music-generation assets."
                : (status.musicGenerationPerformanceStatusMessage.isNotEmpty()
                    ? status.musicGenerationPerformanceStatusMessage
                    : (status.musicGenerationStatusMessage.isNotEmpty()
                        ? status.musicGenerationStatusMessage
                        : "Stem separation is ready, but music generation still needs the ACE-Step Diffusers runtime.")));
        status.activityLines.clear();
        status.activityLines.add(status.stepLabel);
        if (status.message != status.stepLabel)
            status.activityLines.add(status.message);
        if (musicGenerationFullyReady
            && ! status.musicGenerationPerformanceReady
            && status.musicGenerationPerformanceStatusMessage.isNotEmpty())
        {
            status.statusWarning = status.musicGenerationPerformanceStatusMessage;
            status.statusWarningCode = "music_generation_acceleration_warning";
            status.activityLines.add(status.statusWarning);
        }
        status.features = buildFeatureStatusVar(status, hardware);
        return status;
    }

    if (status.state == "error" && isInstallerTerminalFailureCode(status.errorCode))
    {
        status.available = false;
        status.installInProgress = false;
        status.terminalReason = status.errorCode;
        status.features = buildFeatureStatusVar(status, hardware);

        if (status.message.isEmpty())
            status.message = "OpenStudio could not confirm that AI Tools finished installing.";

        return status;
    }

    if (! status.installerAvailable)
    {
        status.state = "error";
        status.progress = 0.0f;
        status.message = "The AI tools installer is unavailable in this build.";
        status.error = "AI tools installer script not found.";
        status.errorCode = "installer_unavailable";
        status.lastPhase = "installer_unavailable";
        status.terminalReason = status.errorCode;
        status.features = buildFeatureStatusVar(status, hardware);
        return status;
    }

    if (! devFallbackEnabled && manifestUrl.isEmpty())
    {
        status.state = "error";
        status.progress = 0.0f;
        status.message = "This release is missing its AI runtime download configuration. Reinstall OpenStudio or contact support.";
        status.error = "OpenStudio could not find the compiled AI runtime manifest URL for this installed build.";
        status.errorCode = "runtime_manifest_missing";
        status.lastPhase = "fetching_runtime_manifest";
        status.terminalReason = status.errorCode;
        status.features = buildFeatureStatusVar(status, hardware);
        return status;
    }

    if (! status.runtimeInstalled)
    {
        if (status.requiresExternalPython && ! status.pythonDetected)
        {
            status.state = "pythonMissing";
            status.progress = 0.0f;
            status.message = kSupportedExternalPythonRange + juce::String(" is required for this dev build before AI tools can be installed.");
            status.error.clear();
            status.errorCode = "python_missing";
            status.lastPhase = "pythonMissing";
            status.terminalReason.clear();
            status.features = buildFeatureStatusVar(status, hardware);
            return status;
        }

        status.state = "runtimeMissing";
        status.progress = 0.0f;
        status.message = status.requiresExternalPython
            ? "Install AI Tools to create the local stem-separation runtime."
            : "Install AI Tools to download the managed OpenStudio AI runtime.";
        status.error.clear();
        status.errorCode.clear();
        status.lastPhase = "runtimeMissing";
        status.terminalReason.clear();
        status.features = buildFeatureStatusVar(status, hardware);
        return status;
    }

    status.state = "modelMissing";
    status.progress = 0.0f;
    status.message = "Install AI Tools to download the stem separation model.";
    status.error.clear();
    status.errorCode.clear();
    status.lastPhase = "modelMissing";
    status.terminalReason.clear();
    status.features = buildFeatureStatusVar(status, hardware);
    return status;
}

StemSeparator::AiToolsStatus StemSeparator::buildInitialAiToolsStatus() const
{
    AiToolsStatus status;
    const auto devFallbackEnabled = isExternalPythonFallbackEnabled();
    status.buildRuntimeMode = devFallbackEnabled ? kBuildRuntimeModeUnbundledDev : kBuildRuntimeModeDownloadedRuntime;
    status.requiresExternalPython = devFallbackEnabled;
    status.installSource = devFallbackEnabled ? kInstallSourceExternalPython : kInstallSourceDownloadedRuntime;
    status.helpUrl = status.requiresExternalPython ? juce::String(kPythonHelpUrl) : juce::String();
    status.state = "checking";
    status.progress = 0.0f;
    status.available = false;
    status.pythonDetected = false;
    status.scriptAvailable = findScript().existsAsFile();
    status.installerAvailable = findInstallerScript().existsAsFile();
    status.runtimeInstalled = false;
    status.modelInstalled = hasRequiredModel(getUserModelsDir());
    status.installInProgress = aiToolsInstallWorkInProgress.load();
    status.message = status.installInProgress ? "Installing AI tools..." : "Checking AI tools...";
    status.stepLabel = status.message;
    status.error.clear();
    status.errorCode.clear();
    status.statusWarning.clear();
    status.statusWarningCode.clear();
    status.detailLogPath = getAiToolsInstallLogFile().getFullPathName();
    status.lastPhase = status.state;
    status.supportedBackends.add("cpu");
    status.selectedBackend = "cpu";
    status.modelVersion = kStemModelName;
    status.musicGenerationModelId = kPinnedMusicGenerationModelId;
    status.musicGenerationModelRepoId = kPinnedMusicGenerationModelRepoId;
    status.musicGenerationSharedRepoId = kPinnedMusicGenerationSharedRepoId;
    status.musicGenerationCheckpointRoot = getMusicGenerationCheckpointRoot().getFullPathName();
    status.musicGenerationLayoutValid = false;
    status.selectedFeatures = defaultInstallFeatures();
    status.requestedFeatures = status.selectedFeatures;
    const auto hardware = probeHardwareStatus();
    status.hardware = hardwareStatusToVar(hardware);
    status.features = buildFeatureStatusVar(status, hardware);
    status.fallbackAttempted = false;
    return status;
}

void StemSeparator::updateCachedAiToolsStatus (const std::function<void (AiToolsStatus&)>& updater)
{
    const juce::ScopedLock lock (aiToolsStatusLock);
    updater (lastAiToolsStatus);
    if (automaticRuntimeRepairActive && (lastAiToolsStatus.state == "ready"
        || lastAiToolsStatus.state == "error" || lastAiToolsStatus.state == "cancelled"))
        automaticRuntimeTerminalState = lastAiToolsStatus.state;
    const auto startedAt = installStartedTimeMs.load();
    if (aiToolsInstallWorkInProgress.load() && startedAt > 0.0)
        lastAiToolsStatus.elapsedMs = static_cast<juce::int64>(juce::Time::getMillisecondCounterHiRes() - startedAt);
    ++aiToolsStatusRevision;
}

StemSeparator::AiToolsStatus StemSeparator::getCachedAiToolsStatusSnapshot() const
{
    const juce::ScopedLock lock (aiToolsStatusLock);
    auto status = lastAiToolsStatus;
    status.installInProgress = aiToolsInstallWorkInProgress.load();

    if (status.installInProgress)
    {
        status.available = false;

        if (status.state.isEmpty() || status.state == "idle" || status.state == "ready")
            status.state = "installing";

        if (status.message.isEmpty())
            status.message = "Installing AI tools...";

        if (status.stepLabel.isEmpty())
            status.stepLabel = status.message;

        const auto startedAt = installStartedTimeMs.load();
        if (startedAt > 0.0)
            status.elapsedMs = static_cast<juce::int64>(juce::Time::getMillisecondCounterHiRes() - startedAt);
    }

    if (status.requiresExternalPython && status.helpUrl.isEmpty())
        status.helpUrl = kPythonHelpUrl;
    if (status.supportedBackends.isEmpty())
        status.supportedBackends.add("cpu");
    if (status.selectedBackend.isEmpty())
        status.selectedBackend = "cpu";
    if (status.modelVersion.isEmpty())
        status.modelVersion = kStemModelName;
    if (status.musicGenerationModelId.isEmpty())
        status.musicGenerationModelId = kPinnedMusicGenerationModelId;
    if (status.musicGenerationModelRepoId.isEmpty())
        status.musicGenerationModelRepoId = kPinnedMusicGenerationModelRepoId;
    if (status.musicGenerationSharedRepoId.isEmpty())
        status.musicGenerationSharedRepoId = kPinnedMusicGenerationSharedRepoId;
    if (status.musicGenerationCheckpointRoot.isEmpty())
        status.musicGenerationCheckpointRoot = getMusicGenerationCheckpointRoot().getFullPathName();
    if (status.selectedFeatures.isEmpty())
        status.selectedFeatures = defaultInstallFeatures();
    if (status.requestedFeatures.isEmpty())
        status.requestedFeatures = status.selectedFeatures;
    if (status.hardware.isVoid() || status.hardware.isUndefined() || status.features.isVoid() || status.features.isUndefined())
    {
        const auto hardware = probeHardwareStatus();
        status.hardware = hardwareStatusToVar(hardware);
        status.features = buildFeatureStatusVar(status, hardware);
    }
    return status;
}

void StemSeparator::startInstallMonitor()
{
    const juce::ScopedLock lifecycle(installMonitorLifecycleLock);
    if (shuttingDown.load()) return;
    stopInstallMonitor();
    aiToolsInstallMonitorStopRequested = false;
    aiToolsInstallMonitorThread = std::make_unique<std::thread>([this]
    {
        aiToolsInstallMonitorRunning = true;

        while (! aiToolsInstallMonitorStopRequested.load())
        {
            pollInstallProgress();

            {
                const juce::ScopedLock lock (aiToolsStatusLock);
                if (! installProcess)
                    break;
            }

            juce::Thread::sleep(static_cast<int> (kInstallerMonitorPollMs));
        }

        aiToolsInstallMonitorRunning = false;
    });
}

void StemSeparator::stopInstallMonitor()
{
    const juce::ScopedLock lifecycle(installMonitorLifecycleLock);
    aiToolsInstallMonitorStopRequested = true;

    if (aiToolsInstallMonitorThread && aiToolsInstallMonitorThread->joinable())
    {
        // Only the owning control/job threads stop this monitor. Retain its
        // joinable handle if a future callback requests its own cancellation.
        if (aiToolsInstallMonitorThread->get_id() == std::this_thread::get_id()) { jassertfalse; return; }
        aiToolsInstallMonitorThread->join();
    }

    aiToolsInstallMonitorThread.reset();
    aiToolsInstallMonitorRunning = false;
}

void StemSeparator::scheduleStatusRefresh()
{
    if (shuttingDown.load()) return;
    bool shouldLaunch = false;
    juce::uint64 revision = 0;

    {
        const juce::ScopedLock lock (aiToolsStatusLock);

        if (aiToolsInstallWorkInProgress.load() || installWorkerActive.load())
            return;

        if (! initialStatusPrepared)
        {
            lastAiToolsStatus = buildInitialAiToolsStatus();
            initialStatusPrepared = true;
        }

        if (! statusRefreshInFlight)
        {
            statusRefreshInFlight = true;
            revision = aiToolsStatusRevision;
            shouldLaunch = true;
        }
    }

    if (! shouldLaunch)
        return;

    backgroundTasks.addJob ([this, revision]
    {
       #if JUCE_MAC
        if (!maintenanceLease.isMaintenance() && !installWorkerActive.load())
            probeMacDiffusersRuntime(false);
       #endif
        const auto previousStatus = getCachedAiToolsStatusSnapshot();
        auto installedPython = findPython();
        auto systemPython = findSystemPython();
        auto script = findScript();
        auto installerScript = findInstallerScript();
        const auto modelsDir = getUserModelsDir();
        auto runtimeCapabilities = installedPython.existsAsFile()
            ? probeRuntimeCapabilities(installedPython, modelsDir, kStemModelName, "auto")
            : RuntimeCapabilities{};
        // Recheck both files after the probe; a stale cache or partial download
        // must not override the worker's failed model-readiness result.
        const auto modelInstalled = runtimeCapabilities.runtimeReady
            && runtimeCapabilities.modelInstalled && hasRequiredModel(modelsDir);
        const auto runtimeInstalled = runtimeCapabilities.baseRuntimeReady || installedPython.existsAsFile();
        const auto refreshedHardware = probeHardwareStatus();
        auto refreshedStatus = buildAiToolsStatus (systemPython, script, installerScript,
                                                   runtimeCapabilities, refreshedHardware, runtimeInstalled, modelInstalled);
        // Query storage on the refresh worker only. Polling the cached status is
        // frequent, and an unavailable mount can make a volume lookup slow.
        const auto destination = [](const juce::File& folder)
        {
            auto existing = folder;
            while (!existing.exists() && existing.getParentDirectory() != existing)
                existing = existing.getParentDirectory();
            auto info = std::make_unique<juce::DynamicObject>();
            info->setProperty("path", folder.getFullPathName());
            if (existing.isDirectory())
            {
                const auto bytes = existing.getBytesFreeOnVolume();
                if (bytes >= 0) info->setProperty("freeBytes", bytes);
            }
            return juce::var(info.release());
        };
        auto storage = std::make_unique<juce::DynamicObject>();
        storage->setProperty("checkedAt", juce::Time::currentTimeMillis());
        storage->setProperty("models", destination(modelsDir));
        storage->setProperty("ace", destination(getMusicGenerationCheckpointRoot()));
        storage->setProperty("runtime", destination(getUserRuntimeRoot()));
        storage->setProperty("diffusers", destination(getStableAudioRuntimeRoot()));
        refreshedStatus.storage = juce::var(storage.release());
        refreshedStatus.requestedModelId = previousStatus.requestedModelId;
        refreshedStatus.requestedModelVariant = previousStatus.requestedModelVariant;
        const auto musicGenerationFullyReady = refreshedStatus.musicGenerationReady
                                            && refreshedStatus.musicGenerationLayoutValid
                                            && hasNativeMusicProfile(refreshedStatus);

        const auto isReconciliationRefresh = previousStatus.statusWarningCode == "reconciling_install_state";

        if (isInstallerTerminalFailureCode(previousStatus.errorCode))
        {
            appendAiToolsLogLine(makeAiLogEvent("host",
                                                "refresh",
                                                "post_exit_refresh_result",
                                                previousStatus.installSessionId,
                                                [&] (juce::DynamicObject& obj)
                                                {
                                                    obj.setProperty("runtimeCandidate", previousStatus.runtimeCandidate);
                                                    obj.setProperty("previousErrorCode", previousStatus.errorCode);
                                                    obj.setProperty("lastPhase", previousStatus.lastPhase);
                                                    obj.setProperty("refreshedState", refreshedStatus.state);
                                                    obj.setProperty("runtimeInstalled", refreshedStatus.runtimeInstalled);
                                                    obj.setProperty("modelInstalled", refreshedStatus.modelInstalled);
                                                    obj.setProperty("available", refreshedStatus.available);
                                                }));
        }

        if (! isDiffusersSetupFailure(previousStatus)
            && previousStatus.state == "error" && refreshedStatus.available && musicGenerationFullyReady)
        {
            appendAiToolsLogLine(makeAiLogEvent("host",
                                                "refresh",
                                                "stale_error_discarded",
                                                previousStatus.installSessionId,
                                                [&] (juce::DynamicObject& obj)
                                                {
                                                    obj.setProperty("previousErrorCode", previousStatus.errorCode);
                                                    obj.setProperty("previousLastPhase", previousStatus.lastPhase);
                                                    obj.setProperty("refreshedState", refreshedStatus.state);
                                                }));
        }

        if (! isDiffusersSetupFailure(previousStatus)
            && ! previousStatus.available && refreshedStatus.available && musicGenerationFullyReady
            && previousStatus.installSessionId.isNotEmpty())
        {
            appendAiToolsLogLine(makeAiLogEvent("host",
                                                "refresh",
                                                "installer_ready_reconciled",
                                                previousStatus.installSessionId,
                                                [&] (juce::DynamicObject& obj)
                                                {
                                                    obj.setProperty("runtimeCandidate", previousStatus.runtimeCandidate);
                                                    obj.setProperty("refreshedState", refreshedStatus.state);
                                                    obj.setProperty("selectedBackend", refreshedStatus.selectedBackend);
                                                }));
        }

        if (isReconciliationRefresh && ! refreshedStatus.available)
        {
            appendAiToolsLogLine(makeAiLogEvent("host",
                                                "refresh",
                                                "installer_reconciliation_failed",
                                                previousStatus.installSessionId,
                                                [&] (juce::DynamicObject& obj)
                                                {
                                                    obj.setProperty("runtimeCandidate", previousStatus.runtimeCandidate);
                                                    obj.setProperty("previousErrorCode", previousStatus.errorCode);
                                                    obj.setProperty("refreshedState", refreshedStatus.state);
                                                    obj.setProperty("runtimeInstalled", refreshedStatus.runtimeInstalled);
                                                    obj.setProperty("modelInstalled", refreshedStatus.modelInstalled);
                                                }));

            refreshedStatus.state = "error";
            refreshedStatus.progress = 0.0f;
            refreshedStatus.available = false;
            refreshedStatus.installInProgress = false;
            refreshedStatus.errorCode = previousStatus.errorCode.isNotEmpty()
                ? previousStatus.errorCode
                : juce::String("installer_exited_incomplete");
            refreshedStatus.message = "OpenStudio could not confirm that AI tools finished installing.";
            refreshedStatus.error = previousStatus.error.isNotEmpty()
                ? previousStatus.error
                : juce::String("The AI tools installer exited before it reported a ready state.");
            refreshedStatus.lastPhase = previousStatus.lastPhase.isNotEmpty()
                ? previousStatus.lastPhase
                : refreshedStatus.lastPhase;
            refreshedStatus.terminalReason = refreshedStatus.errorCode;
            refreshedStatus.statusWarning.clear();
            refreshedStatus.statusWarningCode.clear();
        }

        const auto maintenance = maintenanceLease.isMaintenance() ? evaluateRuntimeMaintenance(runtimeCapabilities, refreshedHardware) : juce::var();
        publishStatusRefresh(refreshedStatus, revision, maintenance);
    });
}

juce::String StemSeparator::diffusersFailureDetail (const juce::String& output)
{
    // The dialog has room for a short message. Earlier Hub progress and
    // converter warnings must not displace the final worker diagnostic.
    const auto lines = juce::StringArray::fromLines(output);
    for (int i = lines.size(); --i >= 0;)
    {
        const auto line = lines[i].trim();
        for (const auto* marker : { "Setup failed:", "ERROR:" })
            if (line.startsWith(marker) && line.fromFirstOccurrenceOf(marker, false, false).trim().isNotEmpty())
                return line.fromFirstOccurrenceOf(marker, false, false).trim().substring(0, 900);
    }
    return output.getLastCharacters(900);
}

bool StemSeparator::applyDiffusersSetupProgress (const juce::String& line, AiToolsStatus& status)
{
    if (! line.startsWith("OPENSTUDIO_SETUP_PROGRESS ")) return false;
    const auto progress = juce::JSON::parse(line.fromFirstOccurrenceOf(" ", false, false));
    auto* obj = progress.getDynamicObject();
    if (obj == nullptr) return false;
    const auto stage = obj->getProperty("stage").toString();
    if (stage.isEmpty()) return false;
    status.stepLabel = stage;
    status.message = stage;
    status.bytesDownloaded = std::max<juce::int64>(0, static_cast<juce::int64>(obj->getProperty("bytesDownloaded")));
    status.bytesTotal = std::max<juce::int64>(0, static_cast<juce::int64>(obj->getProperty("bytesTotal")));
    status.bytesCached = std::max<juce::int64>(0, static_cast<juce::int64>(obj->getProperty("bytesCached")));
    status.progress = status.bytesTotal > 0
        ? juce::jlimit(0.0f, 1.0f, static_cast<float>(status.bytesDownloaded) / static_cast<float>(status.bytesTotal)) : 0.0f;
    status.downloadHint = status.bytesTotal > 0
        ? "Keep OpenStudio open while setup downloads and verifies the required files."
        : juce::String();
    return true;
}

void StemSeparator::publishStatusRefresh (const AiToolsStatus& status, juce::uint64 revision, const juce::var& maintenance)
{
    const juce::ScopedLock lock (aiToolsStatusLock);
    // A probe may finish after setup starts, completes, or is cancelled. Never
    // replace that newer session's progress or result with its earlier snapshot.
    if (revision == aiToolsStatusRevision
        && ! aiToolsInstallWorkInProgress.load() && ! installWorkerActive.load())
    {
        const auto previous = lastAiToolsStatus;
        lastAiToolsStatus = status;
        // Refresh other tools' capabilities without letting their readiness
        // erase the result of a failed/cancelled Diffusers setup attempt.
        if (isDiffusersSetupFailure(previous))
        {
            lastAiToolsStatus.state = previous.state;
            lastAiToolsStatus.progress = previous.progress;
            lastAiToolsStatus.message = previous.message;
            lastAiToolsStatus.stepLabel = previous.stepLabel;
            lastAiToolsStatus.error = previous.error;
            lastAiToolsStatus.errorCode = previous.errorCode;
            lastAiToolsStatus.terminalReason = previous.terminalReason;
            lastAiToolsStatus.lastPhase = previous.lastPhase;
            lastAiToolsStatus.installSessionId = previous.installSessionId;
            lastAiToolsStatus.requestedModelId = previous.requestedModelId;
            lastAiToolsStatus.requestedModelVariant = previous.requestedModelVariant;
            lastAiToolsStatus.selectedFeatures = previous.selectedFeatures;
            lastAiToolsStatus.requestedFeatures = previous.requestedFeatures;
            lastAiToolsStatus.requestedFeature = previous.requestedFeature;
            lastAiToolsStatus.activityLines = previous.activityLines;
            lastAiToolsStatus.elapsedMs = previous.elapsedMs;
        }
        initialStatusPrepared = true;
        if (maintenance.isObject() && ! automaticRuntimeRepairActive)
        {
            runtimeMaintenance = maintenance;
            if (maintenance.getProperty("state", "").toString() == "recheck") automaticRuntimeCheckRequested = false;
        }
    }
    statusRefreshInFlight = false;
}

void StemSeparator::appendAiToolsLogLine (const juce::String& line) const
{
    const auto logFile = getAiToolsInstallLogFile();
    logFile.getParentDirectory().createDirectory();
    logFile.appendText(line + juce::newLine, false, false, "\n");
}

bool StemSeparator::downloadFileWithProgress (const juce::URL& url,
                                              const juce::File& targetFile,
                                              const std::function<void (float, juce::int64, juce::int64)>& progressCallback,
                                              juce::String& error) const
{
    int statusCode = 0;
    juce::StringPairArray responseHeaders;
    auto input = url.createInputStream(
        juce::URL::InputStreamOptions(juce::URL::ParameterHandling::inAddress)
            .withConnectionTimeoutMs(30000)
            .withNumRedirectsToFollow(5)
            .withStatusCode(&statusCode)
            .withResponseHeaders(&responseHeaders));

    if (! input)
    {
        error = "Could not reach the AI runtime download server.";
        return false;
    }

    if (statusCode >= 400)
    {
        error = "The AI runtime download server returned HTTP " + juce::String(statusCode) + ".";
        return false;
    }

    targetFile.getParentDirectory().createDirectory();
    const auto tempFile = targetFile.getSiblingFile(targetFile.getFileName() + ".part");
    tempFile.deleteFile();

    const auto totalLength = input->getTotalLength();
    juce::HeapBlock<char> buffer(64 * 1024);
    juce::int64 downloaded = 0;

    {
        juce::FileOutputStream output(tempFile);
        if (! output.openedOk())
        {
            error = "Could not create the AI runtime download file.";
            return false;
        }

        while (! input->isExhausted())
        {
            if (aiToolsCancelRequested.load())
            {
                error = "AI tools installation was cancelled.";
                output.flush();
                tempFile.deleteFile();
                return false;
            }

            const auto bytesRead = input->read(buffer.getData(), 64 * 1024);
            if (bytesRead <= 0)
                break;

            output.write(buffer.getData(), bytesRead);
            downloaded += static_cast<juce::int64>(bytesRead);

            float progress = 0.0f;
            if (totalLength > 0)
                progress = juce::jlimit(0.0f, 1.0f, static_cast<float>(downloaded) / static_cast<float>(totalLength));

            progressCallback(progress, downloaded, totalLength);
        }

        output.flush();
    }

    if (targetFile.existsAsFile() && ! targetFile.deleteFile())
    {
        error = "OpenStudio could not replace the previous AI runtime download.";
        tempFile.deleteFile();
        return false;
    }

    if (! tempFile.moveFileTo(targetFile))
    {
        error = "Could not move the downloaded AI runtime into place.";
        tempFile.deleteFile();
        return false;
    }

    progressCallback(1.0f, downloaded, totalLength);
    return true;
}

bool StemSeparator::verifyFileSha256 (const juce::File& file, const juce::String& expectedSha256, juce::String& error) const
{
    if (! file.existsAsFile())
    {
        error = "The AI runtime archive was not found after download.";
        return false;
    }

    juce::FileInputStream input(file);
    if (! input.openedOk())
    {
        error = "Could not read the AI runtime archive for verification.";
        return false;
    }

    const auto actual = juce::SHA256(input).toHexString().toLowerCase();
    const auto expected = expectedSha256.trim().toLowerCase();

    if (expected.isEmpty())
    {
        error = "The AI runtime manifest is missing a checksum.";
        return false;
    }

    if (actual != expected)
    {
        error = "The downloaded AI runtime did not match the published checksum.";
        return false;
    }

    return true;
}

bool StemSeparator::extractRuntimeArchive (const juce::File& archiveFile,
                                           const juce::File& targetRoot,
                                           juce::String& error,
                                           juce::String& errorCode) const
{
    // Runtime packages contain deep paths. The extended Win32 form works
    // without changing the machine-wide long-path registry setting.
    const auto destinationRoot = AIManagedRuntime::fileForIO(targetRoot);
    if (! archiveFile.existsAsFile())
    {
        error = "The AI runtime archive was not found for extraction.";
        errorCode = "runtime_extraction_failed";
        return false;
    }

    const auto extractionRoot = destinationRoot.getSiblingFile(destinationRoot.getFileName() + "-extract");
    extractionRoot.deleteRecursively();
    extractionRoot.createDirectory();

    juce::ZipFile zip(archiveFile);
    if (auto result = zip.uncompressTo(extractionRoot); result.failed())
    {
        error = result.getErrorMessage();
        errorCode = "runtime_extraction_failed";
        extractionRoot.deleteRecursively();
        return false;
    }

    juce::File sourceRoot = extractionRoot;
    if (! findPythonInRuntimeRoot(sourceRoot).existsAsFile())
    {
        juce::Array<juce::File> childDirs;
        for (const auto& entry : juce::RangedDirectoryIterator(extractionRoot, false, "*", juce::File::findDirectories))
            childDirs.add(entry.getFile());

        if (childDirs.size() == 1 && findPythonInRuntimeRoot(childDirs.getReference(0)).existsAsFile())
            sourceRoot = childDirs.getReference(0);
    }

    if (! findPythonInRuntimeRoot(sourceRoot).existsAsFile())
    {
        error = "OpenStudio could not find a usable Python runtime inside the downloaded archive.";
        errorCode = "runtime_extraction_failed";
        extractionRoot.deleteRecursively();
        return false;
    }

    if (sourceRoot.getChildFile("pyvenv.cfg").existsAsFile())
    {
        error = "The downloaded AI runtime still contains pyvenv.cfg and is not relocatable.";
        errorCode = "runtime_not_relocatable";
        extractionRoot.deleteRecursively();
        return false;
    }

    if (! sourceRoot.getChildFile(".openstudio-ai-runtime.json").existsAsFile())
    {
        error = "The downloaded AI runtime is missing OpenStudio runtime metadata.";
        errorCode = "runtime_validation_failed";
        extractionRoot.deleteRecursively();
        return false;
    }

    destinationRoot.deleteRecursively();
    destinationRoot.createDirectory();
    if (! sourceRoot.copyDirectoryTo(destinationRoot))
    {
        error = "OpenStudio could not copy the extracted AI runtime into your user profile.";
        errorCode = "runtime_extraction_failed";
        extractionRoot.deleteRecursively();
        return false;
    }

   #if JUCE_MAC || JUCE_LINUX
    {
        // juce::ZipFile::uncompressTo does not restore Unix execute bits from the zip's file
        // attributes. On Unix-like platforms this means the extracted Python binary has no +x permission and
        // posix_spawn() refuses to run it (EACCES), causing probeRuntimeCapabilities() to
        // return all-false defaults. Restore +x on every regular file under bin/ and lib/,
        // and on the Python binary itself (which may live elsewhere in the archive layout).
        auto restoreExecuteBit = [] (const juce::File& dir)
        {
            if (! dir.isDirectory())
                return;
            for (const auto& entry : juce::RangedDirectoryIterator (dir, false, "*", juce::File::findFiles))
            {
                const auto path = entry.getFile().getFullPathName();
                struct ::stat st {};
                if (::stat (path.toUTF8(), &st) == 0)
                    ::chmod (path.toUTF8(), st.st_mode | S_IXUSR | S_IXGRP | S_IXOTH);
            }
        };
        restoreExecuteBit (destinationRoot.getChildFile ("bin"));
        restoreExecuteBit (destinationRoot.getChildFile ("lib"));

        const auto py = findPythonInRuntimeRoot (destinationRoot);
        if (py.existsAsFile())
        {
            struct ::stat st {};
            if (::stat (py.getFullPathName().toUTF8(), &st) == 0)
                ::chmod (py.getFullPathName().toUTF8(), st.st_mode | S_IXUSR | S_IXGRP | S_IXOTH);
        }

       #if JUCE_MAC
        // macOS attaches com.apple.quarantine to all files extracted from a downloaded zip.
        // Gatekeeper blocks execution of quarantined binaries. Strip the attribute recursively.
        // xattr is a system tool always present on macOS; failure here is non-fatal because
        // the chmod step above is the primary fix.
        juce::ChildProcess xattr;
        xattr.start (juce::StringArray { "xattr", "-rd", "com.apple.quarantine", destinationRoot.getFullPathName() });
        xattr.waitForProcessToFinish (10000);
       #endif
    }
   #endif

    extractionRoot.deleteRecursively();
    return true;
}

juce::var StemSeparator::aiToolsStatusToVar(const AiToolsStatus& status) const
{
    auto obj = std::make_unique<juce::DynamicObject>();
    if (maintenanceLease.isMaintenance())
    {
        const juce::ScopedLock lock(aiToolsStatusLock);
        obj->setProperty("runtimeMaintenance", runtimeMaintenance.clone());
    }
    juce::Array<juce::var> supportedBackends;
    for (const auto& backend : status.supportedBackends)
        supportedBackends.add(backend);
    juce::Array<juce::var> activityLines;
    for (const auto& line : status.activityLines)
        activityLines.add(line);
    juce::Array<juce::var> availableProfiles;
    for (const auto& profile : status.musicGenerationAvailableProfiles)
        availableProfiles.add(profile);
    juce::Array<juce::var> selectedFeatures;
    for (const auto& feature : status.selectedFeatures)
        selectedFeatures.add(feature);
    juce::Array<juce::var> requestedFeatures;
    for (const auto& feature : status.requestedFeatures)
        requestedFeatures.add(feature);
    juce::Array<juce::var> installedFeatures;
    for (const auto& feature : status.installedFeatures)
        installedFeatures.add(feature);
    obj->setProperty("state", status.state);
    obj->setProperty("progress", static_cast<double>(status.progress));
    obj->setProperty("stepIndex", status.stepIndex);
    obj->setProperty("stepCount", status.stepCount);
    obj->setProperty("elapsedMs", static_cast<double>(status.elapsedMs));
    obj->setProperty("bytesDownloaded", static_cast<double>(status.bytesDownloaded));
    obj->setProperty("bytesTotal", static_cast<double>(status.bytesTotal));
    obj->setProperty("bytesCached", static_cast<double>(status.bytesCached));
    obj->setProperty("setupProgressVersion", 1);
    obj->setProperty("available", status.available);
    obj->setProperty("installerAvailable", status.installerAvailable);
    obj->setProperty("pythonDetected", status.pythonDetected);
    obj->setProperty("scriptAvailable", status.scriptAvailable);
    obj->setProperty("runtimeInstalled", status.runtimeInstalled);
    obj->setProperty("modelInstalled", status.modelInstalled);
    obj->setProperty("installInProgress", status.installInProgress);
    obj->setProperty("requiresExternalPython", status.requiresExternalPython);
    obj->setProperty("isLargeDownload", status.isLargeDownload);
    obj->setProperty("message", status.message);
    obj->setProperty("error", status.error);
    obj->setProperty("errorCode", status.errorCode);
    obj->setProperty("statusWarning", status.statusWarning);
    obj->setProperty("statusWarningCode", status.statusWarningCode);
    obj->setProperty("detailLogPath", status.detailLogPath);
    obj->setProperty("helpUrl", status.helpUrl);
    obj->setProperty("installSource", status.installSource);
    obj->setProperty("buildRuntimeMode", status.buildRuntimeMode);
    obj->setProperty("stepLabel", status.stepLabel);
    obj->setProperty("downloadHint", status.downloadHint);
    obj->setProperty("supportedBackends", supportedBackends);
    obj->setProperty("activityLines", activityLines);
    obj->setProperty("selectedBackend", status.selectedBackend);
    obj->setProperty("runtimeVersion", status.runtimeVersion);
    obj->setProperty("modelVersion", status.modelVersion);
    obj->setProperty("aceStepVersion", status.aceStepVersion);
    obj->setProperty("musicGenerationModelId", status.musicGenerationModelId);
    obj->setProperty("musicGenerationModelRepoId", status.musicGenerationModelRepoId);
    obj->setProperty("musicGenerationSharedRepoId", status.musicGenerationSharedRepoId);
    obj->setProperty("musicGenerationCheckpointRoot", status.musicGenerationCheckpointRoot);
    obj->setProperty("musicGenerationStatusMessage", status.musicGenerationStatusMessage);
    obj->setProperty("musicGenerationFailureCode", status.musicGenerationFailureCode);
    obj->setProperty("musicGenerationPerformanceStatusMessage", status.musicGenerationPerformanceStatusMessage);
    obj->setProperty("musicGenerationRuntimeProfiles", status.musicGenerationRuntimeProfiles);
    obj->setProperty("musicGenerationAvailableProfiles", availableProfiles);
    obj->setProperty("musicGenerationUnavailableProfiles", status.musicGenerationUnavailableProfiles);
    obj->setProperty("musicGenerationDefaultProfile", status.musicGenerationDefaultProfile);
    obj->setProperty("musicGenerationWarmSessionCapable", status.musicGenerationWarmSessionCapable);
    obj->setProperty("verificationMode", status.verificationMode);
    obj->setProperty("runtimeCandidate", status.runtimeCandidate);
    obj->setProperty("backendRequested", status.backendRequested);
    obj->setProperty("installSessionId", status.installSessionId);
    obj->setProperty("lastPhase", status.lastPhase);
    obj->setProperty("terminalReason", status.terminalReason);
    obj->setProperty("fallbackAttempted", status.fallbackAttempted);
    obj->setProperty("restartRequired", status.restartRequired);
    obj->setProperty("musicGenerationReady", status.musicGenerationReady);
    obj->setProperty("musicGenerationLayoutValid", status.musicGenerationLayoutValid);
    obj->setProperty("musicGenerationPerformanceReady", status.musicGenerationPerformanceReady);
    obj->setProperty("selectedFeatures", selectedFeatures);
    obj->setProperty("requestedFeatures", requestedFeatures);
    obj->setProperty("installedFeatures", installedFeatures);
    obj->setProperty("requestedFeature", status.requestedFeature);
    obj->setProperty("requestedModelId", status.requestedModelId);
    obj->setProperty("requestedModelVariant", status.requestedModelVariant);
    obj->setProperty("hardware", status.hardware);
    obj->setProperty("features", status.features);

    auto musicModels = std::make_unique<juce::DynamicObject>();
    const auto aceReady = status.musicGenerationReady
        && status.musicGenerationLayoutValid
        && hasNativeMusicProfile(status);
    auto aceModel = std::make_unique<juce::DynamicObject>();
    aceModel->setProperty("id", kPinnedMusicGenerationModelId);
    aceModel->setProperty("label", "ACE-Step 1.5 XL Turbo");
    aceModel->setProperty("installed", status.musicGenerationReady && status.musicGenerationLayoutValid);
    aceModel->setProperty("ready", aceReady);
    aceModel->setProperty("modelReady", status.musicGenerationReady && status.musicGenerationLayoutValid);
    const auto generation = status.features.getProperty(kFeatureAudioGeneration, {});
    const auto compatible = aceReady || static_cast<bool>(generation.getProperty("compatible", false));
    aceModel->setProperty("runtimeReady", aceReady || (status.runtimeInstalled && hasNativeMusicProfile(status)
        && status.musicGenerationFailureCode == "music_generation_model_missing"));
    aceModel->setProperty("compatible", compatible);
    aceModel->setProperty("blocked", ! aceReady);
    aceModel->setProperty("blockReason", aceReady ? juce::String()
        : compatible ? status.musicGenerationStatusMessage : generation.getProperty("blockReason", "").toString());
    aceModel->setProperty("message", aceReady ? "ACE-Step is ready." : status.musicGenerationStatusMessage);
    aceModel->setProperty("modelPath", status.musicGenerationCheckpointRoot);
    musicModels->setProperty(kPinnedMusicGenerationModelId, juce::var(aceModel.release()));

    const auto stableRoot = getStableAudioModelRoot();
    const auto stableMissing = getMissingStableAudioFiles(stableRoot);
    const auto stableModelReady = stableMissing.isEmpty();
   #if JUCE_MAC
    const auto audioRuntime = MacDiffusersRuntime::status(getStableAudioRuntimeRoot());
    const bool stableRuntimeReady = audioRuntime.state == "ready";
    const auto addRuntimeDetails = [&] (juce::DynamicObject& model)
    {
        model.setProperty("compatible", audioRuntime.state != "unsupported");
        model.setProperty("runtimeState", audioRuntime.state);
        model.setProperty("runtimeMessage", audioRuntime.message);
        if (!stableRuntimeReady && (audioRuntime.state == "unsupported" || (bool) model.getProperty("modelReady")))
        {
            model.setProperty("blockReason", audioRuntime.message);
            model.setProperty("message", audioRuntime.message);
        }
    };
   #else
    const auto stableRuntimeReady = hasStableAudioRuntime();
   #endif
    const auto stableReady = stableModelReady && stableRuntimeReady;
    auto stableModel = std::make_unique<juce::DynamicObject>();
    stableModel->setProperty("id", kStableAudioModelId);
    stableModel->setProperty("label", "Stable Audio 3 Medium");
    stableModel->setProperty("installed", stableReady);
    stableModel->setProperty("ready", stableReady);
    stableModel->setProperty("compatible", true);
    stableModel->setProperty("blocked", ! stableReady);
    stableModel->setProperty("blockReason",
                             stableReady ? juce::String()
                                         : stableModelReady ? "Stable Audio 3 runtime dependencies are not installed."
                                                            : "Stable Audio 3 Medium has not been imported.");
    stableModel->setProperty("message",
                             stableReady ? "Stable Audio 3 Medium is ready."
                                         : stableModelReady ? "Install the separate Stable Audio 3 runtime dependencies."
                                                            : "Import the Stable Audio 3 Medium Hugging Face snapshot.");
    stableModel->setProperty("modelPath", stableRoot.getFullPathName());
    stableModel->setProperty("runtimePath", getStableAudioRuntimeRoot().getFullPathName());
    stableModel->setProperty("runtimeReady", stableRuntimeReady);
    auto* compilation = new juce::DynamicObject();
    const auto compilerRoot = AIManagedRuntime::getActiveCompilerRuntimeRoot(getUserDataRoot(),
        findInstallerScript().getSiblingFile("ai-compiler-runtime-requirements-windows.txt"));
    compilation->setProperty("ready", compilerRoot.isDirectory() && findPythonInRuntimeRoot(compilerRoot).existsAsFile());
    compilation->setProperty("runtimePath", compilerRoot.getFullPathName());
    auto* optimizations = new juce::DynamicObject();
    optimizations->setProperty("compile", juce::var(compilation));
    stableModel->setProperty("optimizations", juce::var(optimizations));
    stableModel->setProperty("modelReady", stableModelReady);
   #if JUCE_WINDOWS
    const auto canUpgradeAudio = stableRuntimeReady && !AIManagedRuntime::audioReleaseReady(getStableAudioRuntimeRoot());
    stableModel->setProperty("runtimeUpdateAvailable", stableModelReady && canUpgradeAudio);
   #endif
    stableModel->setProperty("attribution", kStableAudioAttribution);
    stableModel->setProperty("licenseAccepted", stableModelReady);
    juce::Array<juce::var> stableMissingArray;
    for (const auto& missing : stableMissing)
        stableMissingArray.add(missing);
    stableModel->setProperty("missingFiles", stableMissingArray);
   #if JUCE_MAC
    addRuntimeDetails(*stableModel);
   #endif
    musicModels->setProperty(kStableAudioModelId, juce::var(stableModel.release()));
    const auto miniRoot = getStableAudioModelRoot(kMiniMaxAudioModelId);
    const bool miniModelReady = getMissingStableAudioFiles(miniRoot, kMiniMaxAudioModelId).isEmpty();
    auto miniModel = std::make_unique<juce::DynamicObject>();
    miniModel->setProperty("id", kMiniMaxAudioModelId);
    miniModel->setProperty("label", "MiniMax Music 3");
    miniModel->setProperty("ready", miniModelReady && stableRuntimeReady);
    miniModel->setProperty("installed", miniModelReady && stableRuntimeReady);
    miniModel->setProperty("modelReady", miniModelReady);
    miniModel->setProperty("runtimeReady", stableRuntimeReady);
   #if JUCE_WINDOWS
    miniModel->setProperty("runtimeUpdateAvailable", miniModelReady && canUpgradeAudio);
   #endif
    miniModel->setProperty("compatible", true);
    miniModel->setProperty("modelPath", miniRoot.getFullPathName());
    miniModel->setProperty("runtimePath", getStableAudioRuntimeRoot().getFullPathName());
    miniModel->setProperty("blocked", ! (miniModelReady && stableRuntimeReady));
    miniModel->setProperty("blockReason", miniModelReady && stableRuntimeReady ? "" : "Import a MiniMax Music 3 Diffusers snapshot and prepare AI Tools.");
   #if JUCE_MAC
    addRuntimeDetails(*miniModel);
   #endif
    musicModels->setProperty(kMiniMaxAudioModelId, juce::var(miniModel.release()));
    const bool int8RuntimeReady = stableRuntimeReady
        && getStableAudioRuntimeRoot().getChildFile(".openstudio-int8-ready-v1").existsAsFile();
    for (const auto* id : { kPinnedMusicGenerationModelId, kStableAudioModelId, kMiniMaxAudioModelId })
    {
        auto* model = musicModels->getProperty(id).getDynamicObject();
        const auto root = getStableAudioModelRoot(juce::String(id) + "-int8");
        const auto marker = juce::JSON::parse(root.getChildFile("openstudio-variant.json"));
        const bool installed = marker.getProperty("modelId", "").toString() == id
            && marker.getProperty("variant", "").toString() == "int8"
            && getMissingStableAudioFiles(root, id).isEmpty();
        auto* variant = new juce::DynamicObject();
        variant->setProperty("installed", installed);
        variant->setProperty("ready", installed && int8RuntimeReady);
        variant->setProperty("runtimeReady", int8RuntimeReady);
        variant->setProperty("modelPath", root.getFullPathName());
        auto* variants = new juce::DynamicObject();
        variants->setProperty("int8", juce::var(variant));
        model->setProperty("variants", juce::var(variants));
    }
    obj->setProperty("musicModels", juce::var(musicModels.release()));
    if (status.storage.isObject()) obj->setProperty("storage", status.storage);
    return juce::var(obj.release());
}

juce::var StemSeparator::getAiToolsStatus()
{
    {
        const juce::ScopedLock lock (aiToolsStatusLock);
        if (! initialStatusPrepared)
        {
            lastAiToolsStatus = buildInitialAiToolsStatus();
            initialStatusPrepared = true;
        }
    }

    auto result = aiToolsStatusToVar(getCachedAiToolsStatusSnapshot());
   #if JUCE_MAC
    // Another instance may have replaced the selection since our last
    // refresh. Queue one check for the new identity instead of polling it
    // forever as "checking". scheduleStatusRefresh coalesces concurrent reads.
    if (!maintenanceLease.isMaintenance()
        && result["musicModels"][kStableAudioModelId]["runtimeState"].toString() == "checking")
        scheduleStatusRefresh();
   #endif
    return result;
}

juce::var StemSeparator::evaluateRuntimeMaintenance(const RuntimeCapabilities& capabilities, const HardwareStatus& hardware) const
{
    auto context = std::make_unique<juce::DynamicObject>();
    const auto root = getUserRuntimeRoot();
    const auto currentPython = findPythonInRuntimeRoot(root);
    if (currentPython.existsAsFile() && capabilities.interpreterPath.isNotEmpty()
        && currentPython != juce::File(capabilities.interpreterPath))
    {
        auto changed = std::make_unique<juce::DynamicObject>();
        changed->setProperty("state", "recheck");
        changed->setProperty("message", "Rechecking the AI runtime selected by another window.");
        return juce::var(changed.release());
    }
    const auto preference = AIRuntimeMaintenance::readDocument(getUserDataRoot().getChildFile("ai-runtime-preference.json"));
    const bool pinnedCpu = static_cast<bool>(preference.getProperty("cpuOnly", false));
    const auto backend = !pinnedCpu && (hardware.gpuBackend == "cuda" || hardware.gpuBackend == "rocm")
        ? hardware.gpuBackend : juce::String("cpu");
    context->setProperty("managedRuntimePresent", root.isDirectory());
    context->setProperty("stemModelInstalled", hasRequiredModel(getUserModelsDir()));
    context->setProperty("explicitCpuOnly", pinnedCpu && !rebuildRequested);
    context->setProperty("appVersion", ProjectInfo::versionString);
    context->setProperty("expectedBackend", backend);
    context->setProperty("gpuName", hardware.gpuName);
    const auto architecture = backend == "rocm" && hardware.gpuArchitecture.startsWith("gfx1151") ? "-gfx1151" : "";
    const auto plan = juce::JSON::parse(findInstallerScript().getSiblingFile(
        "ai-runtime-install-plan-" + getAiRuntimePlatformKey() + "-" + backend + architecture + ".json"));
    const auto probe = findPythonInRuntimeRoot(root).existsAsFile() ? capabilities.probeReport : juce::var();
    auto result = AIRuntimeMaintenance::evaluate(juce::var(context.release()), probe, plan,
        AIRuntimeMaintenance::readDocument(getUserDataRoot().getChildFile("ai-runtime-maintenance.json")));
    result.getDynamicObject()->setProperty("installedRuntimeFeatures", probe.getProperty("installedRuntimeFeatures", {}));
    result.getDynamicObject()->setProperty("sourceRuntime", root.getFullPathName());
    result.getDynamicObject()->setProperty("cpuOnly", pinnedCpu);
    return result;
}

juce::Result StemSeparator::beginRuntimeMaintenance(bool rebuild)
{
    const auto result = maintenanceLease.acquire(getUserDataRoot(), AIRuntimeMaintenance::SessionLease::Mode::maintenance);
    if (result.wasOk()) rebuildRequested = rebuild;
    return result;
}

void StemSeparator::cancelRuntimeMaintenance()
{
    if (!maintenanceLease.isMaintenance()) return;
    cancelAiToolsInstall();
    backgroundTasks.removeAllJobs(true, -1);
    cancelAiToolsInstall();
    finishAutomaticRuntimeRepair();
}

juce::var StemSeparator::pollRuntimeMaintenance()
{
    jassert(maintenanceLease.isMaintenance());
    if (!maintenanceLease.isMaintenance()) return {};
    finishAutomaticRuntimeRepair();
    checkAutomaticRuntimeRepair();
    if (rebuildRequested && automaticRuntimeRepairAttempts == 0)
    {
        const juce::ScopedLock lock(aiToolsStatusLock);
        const auto state = runtimeMaintenance.getProperty("state", "").toString();
        if (state == "current" || state == "failed" || state == "cancelled" || state == "interrupted")
            runtimeMaintenance.getDynamicObject()->setProperty("state", "needed");
    }
    const auto options = automaticRuntimeRepairOptions();
    if (options.isObject())
    {
        const auto result = installAiTools(juce::JSON::toString(options));
        if (!static_cast<bool>(result.getProperty("started", false)) && result.getProperty("error", "").toString().isNotEmpty())
        {
            const juce::ScopedLock lock(aiToolsStatusLock);
            if (runtimeMaintenance.getProperty("state", "").toString() == "needed")
            {
                runtimeMaintenance.getDynamicObject()->setProperty("state", "failed");
                runtimeMaintenance.getDynamicObject()->setProperty("message", result.getProperty("error", ""));
            }
        }
    }
    return getAiToolsStatus();
}

void StemSeparator::checkAutomaticRuntimeRepair()
{
    const auto active = getUserRuntimeRoot();
    {
        const juce::ScopedLock lock(aiToolsStatusLock);
        if (shuttingDown.load() || automaticRuntimeRepairActive || automaticRuntimeRepairAttempts != 0
            || (automaticRuntimeCheckRequested && automaticRuntimeCheckedRoot == active.getFullPathName())) return;
        automaticRuntimeCheckRequested = true;
        automaticRuntimeCheckedRoot = active.getFullPathName();
    }
    // No first-use downloads or probes for users who never installed this tool.
    if (active.isDirectory() && hasRequiredModel(getUserModelsDir())) scheduleStatusRefresh();
    else
    {
        const juce::ScopedLock lock(aiToolsStatusLock);
        runtimeMaintenance = juce::var(new juce::DynamicObject());
        runtimeMaintenance.getDynamicObject()->setProperty("state", "not_installed");
        runtimeMaintenance.getDynamicObject()->setProperty("message", "No installed stem runtime and model were found.");
    }
}

juce::var StemSeparator::automaticRuntimeRepairOptions() const
{
    const juce::ScopedLock lock(aiToolsStatusLock);
    if (! automaticRuntimeCheckRequested || automaticRuntimeRepairActive
        || runtimeMaintenance.getProperty("state", "").toString() != "needed") return {};
    auto options = std::make_unique<juce::DynamicObject>();
    options->setProperty("userConfirmedDownload", true);
    options->setProperty("automaticRepair", true);
    options->setProperty("maintenanceKey", runtimeMaintenance.getProperty("contractKey", ""));
    options->setProperty("requiredBackend", runtimeMaintenance.getProperty("expectedBackend", "cpu"));
    options->setProperty("accelerationMode", static_cast<bool>(runtimeMaintenance.getProperty("cpuOnly", false))
        ? "cpu-only" : "auto");
    options->setProperty("repairRuntime", true);
    options->setProperty("requestedFeature", kFeatureStemSeparation);
    juce::Array<juce::var> features { juce::var(kFeatureStemSeparation) };
    // A broken Torch import must not make us forget already-downloaded ACE
    // components. Repair its dependencies without downloading new checkpoints.
    const auto installed = runtimeMaintenance.getProperty("installedRuntimeFeatures", {});
    if (lastAiToolsStatus.musicGenerationLayoutValid
        || (installed.isArray() && installed.getArray()->contains(juce::var(kFeatureAudioGeneration)))) features.add(kFeatureAudioGeneration);
    options->setProperty("selectedFeatures", features);
    return juce::var(options.release());
}

void StemSeparator::finishAutomaticRuntimeRepair()
{
    const juce::ScopedLock lock(aiToolsStatusLock);
    if (! automaticRuntimeRepairActive || aiToolsInstallWorkInProgress.load() || installWorkerActive.load()) return;
    if (lastAiToolsStatus.state != "ready" && lastAiToolsStatus.state != "error"
        && lastAiToolsStatus.state != "cancelled" && lastAiToolsStatus.state != "pythonMissing") return;
    const bool cancelled = aiToolsCancelRequested.load() || automaticRuntimeTerminalState == "cancelled";
    // Cancellation can arrive after the verified candidate's atomic activation.
    const bool switched = getUserRuntimeRoot().getFullPathName() != runtimeMaintenance.getProperty("sourceRuntime", "").toString();
    const bool succeeded = switched && (cancelled || (automaticRuntimeTerminalState == "ready" && lastAiToolsStatus.selectedBackend
        == runtimeMaintenance.getProperty("expectedBackend", "cpu").toString()));
    runtimeMaintenance.getDynamicObject()->setProperty("state", succeeded ? "current"
        : cancelled ? "cancelled" : "failed");
    runtimeMaintenance.getDynamicObject()->setProperty("message", succeeded ? "The verified replacement AI runtime is active."
        : switched ? "The active runtime changed. Check its status in AI Tools Setup."
                   : "AI repair did not complete. Your previous runtime was retained.");
    if (!AIRuntimeMaintenance::writeDocument(getUserDataRoot().getChildFile("ai-runtime-maintenance.json"), runtimeMaintenance))
        runtimeMaintenance.getDynamicObject()->setProperty("message", runtimeMaintenance.getProperty("message", "").toString()
            + " The maintenance result could not be saved.");
    automaticRuntimeRepairActive = false;
}

juce::var StemSeparator::refreshAiToolsStatus()
{
    if (! aiToolsInstallWorkInProgress.load())
        scheduleStatusRefresh();
    return aiToolsStatusToVar(getCachedAiToolsStatusSnapshot());
}

juce::var StemSeparator::installAiTools (bool userConfirmedDownload)
{
    auto options = std::make_unique<juce::DynamicObject>();
    options->setProperty("userConfirmedDownload", userConfirmedDownload);
    juce::Array<juce::var> selectedFeatures;
    selectedFeatures.add(kFeatureStemSeparation);
    options->setProperty("selectedFeatures", selectedFeatures);
    options->setProperty("requestedFeature", kFeatureStemSeparation);
    return installAiTools(juce::JSON::toString(juce::var(options.release()), true));
}

juce::var StemSeparator::installAiTools (const juce::String& optionsJson)
{
    auto installOptions = parseInstallOptions(optionsJson, false);
   #if JUCE_MAC || JUCE_WINDOWS
    const bool originalAudio = installOptions.modelVariant == "original"
        && (installOptions.modelId == kStableAudioModelId || installOptions.modelId == kMiniMaxAudioModelId);
   #else
    const bool originalAudio = false;
   #endif
    if (installOptions.runtimeOnly)
    {
       #if JUCE_MAC || JUCE_WINDOWS
        const bool valid = originalAudio && installOptions.userConfirmedDownload
            && installOptions.prepareOptimization.isEmpty() && installOptions.stableAudioModelPath.isEmpty()
            && !installOptions.automaticRepair && !installOptions.repairRuntime
            && installOptions.selectedFeatures.size() == 1 && installOptions.selectedFeatures.contains(kFeatureAudioGeneration)
            && installOptions.requestedFeature == kFeatureAudioGeneration && installOptions.huggingFaceToken.isEmpty();
       #else
        const bool valid = false;
       #endif
        if (!valid)
        {
            auto rejected = std::make_unique<juce::DynamicObject>();
            rejected->setProperty("started", false);
            rejected->setProperty("error", "Confirm audio runtime repair for one supported installed model.");
            return juce::var(rejected.release());
        }
    }
    const bool compilerRequested = installOptions.prepareOptimization == "compile";
    const bool existingStemSetup = installOptions.userConfirmedDownload && !maintenanceLease.isMaintenance()
        && installOptions.selectedFeatures.size() == 1 && installOptions.selectedFeatures.contains(kFeatureStemSeparation)
        && getUserRuntimeRoot().isDirectory() && hasRequiredModel(getUserModelsDir());
    if ((compilerRequested || installOptions.automaticRepair || installOptions.repairRuntime || existingStemSetup) && !maintenanceLease.isMaintenance())
    {
        auto error = std::make_unique<juce::DynamicObject>();
        error->setProperty("started", false);
        error->setProperty("error", "Choose Repair Stem Separation or Prepare optional compilation in AI Tools Setup to schedule maintenance.");
        return juce::var(error.release());
    }
    if (installWorkerActive.load() || shuttingDown.load())
    {
        auto busy = std::make_unique<juce::DynamicObject>();
        busy->setProperty("started", false);
        busy->setProperty("error", "The previous AI setup is still finishing or cancelling. Please wait for it to stop.");
        return juce::var(busy.release());
    }
    if (! aiToolsInstallWorkInProgress.load() && !originalAudio)
        scheduleStatusRefresh();

    {
        const juce::ScopedLock lock (aiToolsStatusLock);
        ++aiToolsStatusRevision;
    }

    auto cachedStatus = getCachedAiToolsStatusSnapshot();
    const bool musicGenerationFullyReady = cachedStatus.musicGenerationReady
        && cachedStatus.musicGenerationLayoutValid
        && hasNativeMusicProfile(cachedStatus);

    auto result = std::make_unique<juce::DynamicObject>();

    if (installOptions.prepareOptimization.isNotEmpty() && !compilerRequested)
    {
        result->setProperty("started", false);
        result->setProperty("error", "Unknown optional runtime setup.");
        return juce::var(result.release());
    }
    if (compilerRequested)
    {
       #if JUCE_WINDOWS
        const bool hardwareQualified = cachedStatus.hardware.getProperty("gpuBackend", "").toString() == "cuda"
            && cachedStatus.hardware.getProperty("gpuName", "").toString() == "NVIDIA GeForce RTX 4080";
       #else
        const bool hardwareQualified = false;
       #endif
        if (!hardwareQualified || installOptions.modelId != kStableAudioModelId || installOptions.modelVariant != "original"
            || !installOptions.userConfirmedDownload || !hasStableAudioRuntime()
            || !getMissingStableAudioFiles(getStableAudioModelRoot(kStableAudioModelId), kStableAudioModelId).isEmpty())
        {
            result->setProperty("started", false);
            result->setProperty("error", "Optional compilation needs the installed Stable Audio Original model and qualified Windows RTX 4080 configuration.");
            return juce::var(result.release());
        }
        installOptions.stableAudioModelPath = getStableAudioModelRoot(kStableAudioModelId).getFullPathName();
        const auto current = AIManagedRuntime::getActiveCompilerRuntimeRoot(getUserDataRoot(),
            findInstallerScript().getSiblingFile("ai-compiler-runtime-requirements-windows.txt"));
        if (current.isDirectory() && !installOptions.repairRuntime)
        {
            result->setProperty("started", false);
            result->setProperty("message", "Optional compilation is already prepared.");
            result->setProperty("status", aiToolsStatusToVar(cachedStatus));
            return juce::var(result.release());
        }
    }
    const bool int8Requested = installOptions.modelVariant == "int8";
    if (installOptions.modelVariant != "original" && ! int8Requested)
    {
        result->setProperty("started", false);
        result->setProperty("error", "Unknown model version.");
        return juce::var(result.release());
    }
    if (int8Requested && (cachedStatus.hardware.getProperty("gpuBackend", "").toString() != "cuda"
        || (installOptions.modelId != kPinnedMusicGenerationModelId && installOptions.modelId != kStableAudioModelId
            && installOptions.modelId != kMiniMaxAudioModelId)))
    {
        result->setProperty("started", false);
        result->setProperty("error", "INT8 requires a supported model and an NVIDIA CUDA GPU.");
        return juce::var(result.release());
    }
    const bool stableAudioSetupRequested = int8Requested || (installOptions.modelId == kStableAudioModelId || installOptions.modelId == kMiniMaxAudioModelId)
        || installOptions.stableAudioModelPath.isNotEmpty();

    if (stableAudioSetupRequested)
    {
        const juce::String importedModelId = int8Requested ? installOptions.modelId
            : installOptions.modelId == kMiniMaxAudioModelId ? kMiniMaxAudioModelId : kStableAudioModelId;
        const auto stableSessionId = juce::Uuid().toString();
        appendAiToolsLogLine(makeAiLogEvent("host",
                                            "stable_audio_import",
                                            "stable_audio_import_requested",
                                            stableSessionId,
                                            [&] (juce::DynamicObject& payload)
                                            {
                                                payload.setProperty("modelId", importedModelId);
                                                payload.setProperty("sourcePath", installOptions.stableAudioModelPath);
                                            }));

        if (cachedStatus.installInProgress)
        {
            appendAiToolsLogLine(makeAiLogEvent("host",
                                                "stable_audio_import",
                                                "stable_audio_import_rejected",
                                                stableSessionId,
                                                [] (juce::DynamicObject& payload)
                                                {
                                                    payload.setProperty("reason", "install_already_running");
                                                }));
            result->setProperty("started", false);
            result->setProperty("error", "AI tools installation is already running.");
            result->setProperty("status", aiToolsStatusToVar(cachedStatus));
            return juce::var(result.release());
        }

        bool runtimeOnly = false;
       #if JUCE_MAC || JUCE_WINDOWS
       #if JUCE_WINDOWS
        if (installOptions.runtimeOnly)
       #else
        if (originalAudio && installOptions.userConfirmedDownload && installOptions.stableAudioModelPath.isEmpty())
       #endif
        {
            const auto existing = getStableAudioModelRoot(importedModelId);
            runtimeOnly = getMissingStableAudioFiles(existing, importedModelId).isEmpty();
            if (installOptions.runtimeOnly && !runtimeOnly)
            {
                result->setProperty("started", false);
                result->setProperty("error", "Model files are incomplete. Select the model and retry setup.");
                return juce::var(result.release());
            }
            if (runtimeOnly)
            {
                installOptions.stableAudioModelPath = existing.getFullPathName();
                installOptions.huggingFaceToken.clear();
            }
        }
       #endif
        const bool downloadRequested = installOptions.stableAudioModelPath.isEmpty();
        if (downloadRequested && ! installOptions.userConfirmedDownload)
        {
            result->setProperty("started", false);
            result->setProperty("error", "Confirm the model download before setup starts.");
            return juce::var(result.release());
        }

        if (! compilerRequested && ! runtimeOnly && ! installOptions.stableAudioLicenseAccepted)
        {
            appendAiToolsLogLine(makeAiLogEvent("host",
                                                "stable_audio_import",
                                                "stable_audio_import_rejected",
                                                stableSessionId,
                                                [] (juce::DynamicObject& payload)
                                                {
                                                    payload.setProperty("reason", "license_not_accepted");
                                                }));
            result->setProperty("started", false);
            result->setProperty("error", "Diffusers audio setup requires accepting the selected model license notices before setup.");
            result->setProperty("status", aiToolsStatusToVar(cachedStatus));
            return juce::var(result.release());
        }

        const juce::File sourceRoot = downloadRequested ? juce::File() : juce::File(installOptions.stableAudioModelPath);
        const auto managedDestination = getStableAudioModelRoot(importedModelId + (int8Requested ? "-int8" : ""));
        if (! downloadRequested && sourceRoot != managedDestination && managedDestination.isAChildOf(sourceRoot))
        {
            result->setProperty("started", false);
            result->setProperty("error", "Choose the model snapshot itself, not a parent of OpenStudio's managed model directory.");
            return juce::var(result.release());
        }
        const bool needsConversion = !runtimeOnly && !int8Requested && !downloadRequested && importedModelId == kStableAudioModelId && isOriginalStableAudioSnapshot(sourceRoot);
        const auto missingFiles = downloadRequested ? juce::StringArray() : getMissingStableAudioFiles(sourceRoot, importedModelId);
        if (! int8Requested && ! downloadRequested && ! needsConversion && ! missingFiles.isEmpty())
        {
            auto status = cachedStatus;
            status.state = "error";
            status.progress = 0.0f;
            status.installInProgress = false;
            status.message = "The selected Diffusers audio folder is missing required files.";
            status.error = "Missing files: " + missingFiles.joinIntoString(", ");
            status.errorCode = "stable_audio_model_layout_invalid";
            status.lastPhase = "stable_audio_import";
            status.terminalReason = status.errorCode;
            status.detailLogPath = getAiToolsInstallLogFile().getFullPathName();
            {
                const juce::ScopedLock lock(aiToolsStatusLock);
                lastAiToolsStatus = status;
                initialStatusPrepared = true;
            }
            appendAiToolsLogLine(makeAiLogEvent("host",
                                                "stable_audio_import",
                                                "stable_audio_source_layout_invalid",
                                                stableSessionId,
                                                [&] (juce::DynamicObject& payload)
                                                {
                                                    payload.setProperty("sourcePath", sourceRoot.getFullPathName());
                                                    juce::Array<juce::var> missing;
                                                    for (const auto& file : missingFiles)
                                                        missing.add(file);
                                                    payload.setProperty("missingFiles", missing);
                                                }));
            result->setProperty("started", false);
            result->setProperty("error", status.error);
            result->setProperty("status", aiToolsStatusToVar(status));
            return juce::var(result.release());
        }

        aiToolsCancelRequested = false;
        installStartedTimeMs = juce::Time::getMillisecondCounterHiRes();
        aiToolsInstallWorkInProgress = true;
        updateCachedAiToolsStatus([&] (AiToolsStatus& status)
        {
            status.state = "installing";
            status.progress = 0.05f;
            status.installInProgress = true;
            status.message = compilerRequested ? "Preparing optional compilation runtime..."
                : runtimeOnly ? "Repairing audio generation runtime..."
                : downloadRequested ? "Preparing Hugging Face model download..." : "Importing Diffusers audio model snapshot...";
            status.elapsedMs = 0;
            status.bytesDownloaded = 0;
            status.bytesTotal = 0;
            status.bytesCached = 0;
            status.stepLabel = status.message;
            status.lastPhase = "stable_audio_import";
            status.error.clear();
            status.errorCode.clear();
            status.terminalReason.clear();
            status.activityLines.clear();
            status.activityLines.add(runtimeOnly ? "Keeping existing model files and projects."
                : downloadRequested ? "Downloading the selected model into OpenStudio managed storage."
                : "Local Diffusers audio source: " + sourceRoot.getFullPathName());
            status.detailLogPath = getAiToolsInstallLogFile().getFullPathName();
            status.installSessionId = stableSessionId;
            status.selectedFeatures.clear();
            status.selectedFeatures.add(kFeatureAudioGeneration);
            status.requestedFeatures = status.selectedFeatures;
            status.requestedFeature = kFeatureAudioGeneration;
            status.requestedModelId = importedModelId;
            status.requestedModelVariant = installOptions.modelVariant;
        });

        appendAiToolsLogLine(makeAiLogEvent("host",
                                            "stable_audio_import",
                                            "stable_audio_import_started",
                                            stableSessionId,
                                            [&] (juce::DynamicObject& payload)
                                            {
                                                payload.setProperty("sourcePath", sourceRoot.getFullPathName());
                                                payload.setProperty("destinationPath", getStableAudioModelRoot(importedModelId).getFullPathName());
                                                payload.setProperty("runtimePath", getStableAudioRuntimeRoot().getFullPathName());
                                            }));

        installWorkerActive.store(true);
        backgroundTasks.addJob([this, sourcePath = sourceRoot.getFullPathName(), stableSessionId, importedModelId, needsConversion, downloadRequested, int8Requested,
                                accessToken = installOptions.huggingFaceToken, compilerRequested, runtimeOnly]()
        {
            const InstallWorkerLifetime workerLifetime { installWorkerActive };
            const juce::File source = sourcePath.isEmpty() ? juce::File() : juce::File(sourcePath);
            const auto destination = getStableAudioModelRoot(importedModelId + (int8Requested ? "-int8" : ""));
            const auto importRoot = ! int8Requested && ! downloadRequested && source == destination && ! needsConversion ? destination
                : destination.getSiblingFile(destination.getFileName() + ".import-" + stableSessionId);
            const auto runtimeRoot = getStableAudioRuntimeRoot();
            auto childInput = maintenanceLease.workerInput();
            juce::String failureCode = "stable_audio_import_failed";
            juce::String error;
            bool success = true;
            auto runCommand = [&] (const juce::StringArray& command,
                                   const juce::String& label,
                                   int timeoutMs, bool downloadCommand = false, bool requireVerification = false) -> bool
            {
                if (aiToolsCancelRequested.load() || shuttingDown.load())
                {
                    error = "Diffusers audio setup was cancelled.";
                    return false;
                }
                const auto commandStartedAt = juce::Time::getMillisecondCounterHiRes();
                auto lastUiUpdateMs = commandStartedAt;
                juce::String commandOutput;
                juce::String pendingOutput;
                auto addOutputToStatus = [&] (const juce::String& outputChunk)
                {
                    if (outputChunk.isEmpty())
                        return;

                    const auto safeOutput = accessToken.isEmpty() ? outputChunk : outputChunk.replace(accessToken, "[redacted]");
                    juce::StringArray lines;
                    pendingOutput += safeOutput.replace("\r", "\n");
                    const auto lastNewline = pendingOutput.lastIndexOfChar('\n');
                    if (lastNewline >= 0)
                    {
                        lines.addLines(pendingOutput.substring(0, lastNewline));
                        pendingOutput = pendingOutput.substring(lastNewline + 1);
                    }
                    pendingOutput = pendingOutput.getLastCharacters(16384);
                    updateCachedAiToolsStatus([&] (AiToolsStatus& status)
                    {
                        status.elapsedMs = static_cast<juce::int64>(juce::Time::getMillisecondCounterHiRes() - commandStartedAt);
                        for (const auto& rawLine : lines)
                        {
                            const auto trimmed = rawLine.trim();
                            if (applyDiffusersSetupProgress(trimmed, status) || trimmed.isEmpty()) continue;
                            commandOutput = (commandOutput + trimmed + "\n").getLastCharacters(16384);
                            if (trimmed != "OPENSTUDIO_DIFFUSERS_AUDIO_OK_V1")
                                status.activityLines.add(trimmed.substring(0, 900));
                            while (status.activityLines.size() > 12)
                                status.activityLines.remove(0);
                        }
                    });
                };

                appendAiToolsLogLine(makeAiLogEvent("host",
                                                    "stable_audio_runtime",
                                                    "stable_audio_command_started",
                                                    stableSessionId,
                                                    [&] (juce::DynamicObject& payload)
                                                    {
                                                        payload.setProperty("label", label);
                                                        payload.setProperty("command", command.joinIntoString(" "));
                                                    }));
                updateCachedAiToolsStatus([&] (AiToolsStatus& status)
                {
                    status.state = "installing";
                    status.progress = 0.0f;
                    status.bytesDownloaded = 0;
                    status.bytesTotal = 0;
                    status.bytesCached = 0;
                    status.installInProgress = true;
                    status.message = label;
                    status.stepLabel = label;
                    status.lastPhase = "stable_audio_runtime";
                    status.installSessionId = stableSessionId;
                    status.elapsedMs = 0;
                    const auto isLargeStableAudioStep = label.containsIgnoreCase("runtime dependencies")
                        || label.containsIgnoreCase("Flash Attention")
                        || label.containsIgnoreCase("PyTorch")
                        || label.containsIgnoreCase("Hugging Face");
                    status.downloadHint = isLargeStableAudioStep
                        ? "Diffusers audio dependencies can take several minutes to install. OpenStudio will keep updating this log while pip is running."
                        : juce::String();
                    status.isLargeDownload = isLargeStableAudioStep;
                    status.activityLines.add(label);
                });

                auto process = std::make_shared<OwnedChildProcess>();
                auto clearStableCommandProcess = [&]
                {
                    const juce::ScopedLock lock(aiToolsStatusLock);
                    if (diffusersInstallProcess == process)
                        diffusersInstallProcess.reset();
                };
                {
                    const juce::ScopedLock lock(aiToolsStatusLock);
                    diffusersInstallProcess = process;
                    installCommandLine = command.joinIntoString(" ");
                    installSessionId = stableSessionId;
                    installLastObservedPhase = "stable_audio_runtime";
                }

                auto environment = OpenStudioAI::runtimeEnvironment();
               #if JUCE_MAC || JUCE_WINDOWS
                environment.set("PYTHONNOUSERSITE", "1");
                environment.set("PYTHONDONTWRITEBYTECODE", "1");
                environment.set("PYTHONPATH", "");
                environment.set("PYTHONHOME", "");
               #endif
                if (downloadCommand && accessToken.isNotEmpty()) environment.set("HF_TOKEN", accessToken);
                environment.set("PYTHONUNBUFFERED", "1");
                if (! process->start(command, 3, environment, childInput))
                {
                    clearStableCommandProcess();
                    error = label + " could not be started.";
                    appendAiToolsLogLine(makeAiLogEvent("host",
                                                        "stable_audio_runtime",
                                                        "stable_audio_command_failed",
                                                        stableSessionId,
                                                        [&] (juce::DynamicObject& payload)
                                                        {
                                                            payload.setProperty("label", label);
                                                            payload.setProperty("error", error);
                                                        }));
                    return false;
                }

                for (;;)
                {
                    char outputBytes[4096];
                    for (int block = 0; block < 16; ++block)
                    {
                        const int count = process->readProcessOutput(outputBytes, sizeof(outputBytes));
                        if (count <= 0) break;
                        addOutputToStatus(juce::String::fromUTF8(outputBytes, count));
                    }

                    if (! process->isRunning())
                        break;

                    if (aiToolsCancelRequested.load())
                    {
                        process->kill();
                        error = "Diffusers audio setup was cancelled.";
                        appendAiToolsLogLine(makeAiLogEvent("host",
                                                            "stable_audio_runtime",
                                                            "stable_audio_command_cancelled",
                                                            stableSessionId,
                                                            [&] (juce::DynamicObject& payload)
                                                            {
                                                                payload.setProperty("label", label);
                                                            }));
                        clearStableCommandProcess();
                        return false;
                    }

                    const auto nowMs = juce::Time::getMillisecondCounterHiRes();
                    if (nowMs - commandStartedAt >= static_cast<double>(timeoutMs))
                    {
                        process->kill();
                        error = label + " timed out.";
                        appendAiToolsLogLine(makeAiLogEvent("host",
                                                            "stable_audio_runtime",
                                                            "stable_audio_command_failed",
                                                            stableSessionId,
                                                            [&] (juce::DynamicObject& payload)
                                                            {
                                                                payload.setProperty("label", label);
                                                                payload.setProperty("error", error);
                                                            }));
                        clearStableCommandProcess();
                        return false;
                    }

                    if (nowMs - lastUiUpdateMs >= 2000.0)
                    {
                        lastUiUpdateMs = nowMs;
                        updateCachedAiToolsStatus([&] (AiToolsStatus& status)
                        {
                            status.state = "installing";
                            status.installInProgress = true;
                            status.lastPhase = "stable_audio_runtime";
                            status.elapsedMs = static_cast<juce::int64>(nowMs - commandStartedAt);
                        });
                    }

                    juce::Thread::sleep(250);
                }

                char outputBytes[4096];
                for (int block = 0; block < 16; ++block)
                {
                    const int count = process->readProcessOutput(outputBytes, sizeof(outputBytes));
                    if (count <= 0) break;
                    addOutputToStatus(juce::String::fromUTF8(outputBytes, count));
                }
                if (aiToolsCancelRequested.load())
                {
                    clearStableCommandProcess();
                    error = "Diffusers audio setup was cancelled.";
                    appendAiToolsLogLine(makeAiLogEvent("host",
                                                        "stable_audio_runtime",
                                                        "stable_audio_command_cancelled",
                                                        stableSessionId,
                                                        [&] (juce::DynamicObject& payload)
                                                        {
                                                            payload.setProperty("label", label);
                                                        }));
                    return false;
                }
                if (pendingOutput.isNotEmpty()) addOutputToStatus("\n");
                const auto output = commandOutput.trim();
                const auto exitCode = process->getExitCode();
                clearStableCommandProcess();

                if (exitCode != 0 || (requireVerification && !juce::StringArray::fromLines(output).contains("OPENSTUDIO_DIFFUSERS_AUDIO_OK_V1")))
                {
                    error = label + " failed.";
                    if (output.isNotEmpty())
                        error += " " + diffusersFailureDetail(output);
                    appendAiToolsLogLine(makeAiLogEvent("host",
                                                        "stable_audio_runtime",
                                                        "stable_audio_command_failed",
                                                        stableSessionId,
                                                        [&] (juce::DynamicObject& payload)
                                                        {
                                                            payload.setProperty("label", label);
                                                            payload.setProperty("exitCode", static_cast<int>(exitCode));
                                                            payload.setProperty("output", output.getLastCharacters(900));
                                                        }));
                    return false;
                }

                if (output.isNotEmpty())
                {
                    updateCachedAiToolsStatus([&] (AiToolsStatus& status)
                    {
                        status.activityLines.add(output.getLastCharacters(900));
                    });
                }
                appendAiToolsLogLine(makeAiLogEvent("host",
                                                    "stable_audio_runtime",
                                                    "stable_audio_command_succeeded",
                                                    stableSessionId,
                                                    [&] (juce::DynamicObject& payload)
                                                    {
                                                        payload.setProperty("label", label);
                                                        payload.setProperty("output", output.getLastCharacters(900));
                                                    }));
                return true;
            };

           #if JUCE_MAC
            MacDiffusersRuntime::SetupLock setupLock;
            success = setupLock.acquire(runtimeRoot, error, failureCode);
            if (success)
            {
                childInput = setupLock.fd;
                probeMacDiffusersRuntime(true);
                const auto helper = findInstallerScript().getSiblingFile("diffusers_audio_runtime.py");
                success = MacDiffusersRuntime::prepare(runtimeRoot, helper, downloadRequested, importedModelId,
                    importRoot, runCommand, aiToolsCancelRequested, error, failureCode);
                if (success) failureCode = "stable_audio_import_failed";
            }
           #endif
            if (aiToolsCancelRequested.load())
            {
                success = false;
                error = "Diffusers audio setup was cancelled.";
            }
            else if (success && ! int8Requested && ! downloadRequested && source != destination && ! needsConversion)
            {
                if (! destination.getParentDirectory().createDirectory())
                {
                    success = false;
                    error = "Could not create managed Stable Audio model directory.";
                }
                else
                {
                    appendAiToolsLogLine(makeAiLogEvent("host",
                                                        "stable_audio_import",
                                                        "stable_audio_copy_started",
                                                        stableSessionId,
                                                        [&] (juce::DynamicObject& payload)
                                                        {
                                                            payload.setProperty("sourcePath", source.getFullPathName());
                                                            payload.setProperty("destinationPath", destination.getFullPathName());
                                                        }));
                    success = copyModelSnapshot(source, importRoot, aiToolsCancelRequested, error);
                    appendAiToolsLogLine(makeAiLogEvent("host",
                                                        "stable_audio_import",
                                                        success ? "stable_audio_copy_succeeded" : "stable_audio_copy_failed",
                                                        stableSessionId,
                                                        [&] (juce::DynamicObject& payload)
                                                        {
                                                            payload.setProperty("sourcePath", source.getFullPathName());
                                                            payload.setProperty("destinationPath", destination.getFullPathName());
                                                            if (error.isNotEmpty())
                                                                payload.setProperty("error", error);
                                                        }));
                }
            }

            if (success && ! int8Requested && ! downloadRequested && ! needsConversion)
            {
                const auto missingAfterCopy = getMissingStableAudioFiles(importRoot, importedModelId);
                if (! missingAfterCopy.isEmpty())
                {
                    success = false;
                    error = "Imported Diffusers audio snapshot is missing files: " + missingAfterCopy.joinIntoString(", ");
                }
                appendAiToolsLogLine(makeAiLogEvent("host",
                                                    "stable_audio_import",
                                                    success ? "stable_audio_imported_layout_valid" : "stable_audio_imported_layout_invalid",
                                                    stableSessionId,
                                                    [&] (juce::DynamicObject& payload)
                                                    {
                                                        payload.setProperty("destinationPath", destination.getFullPathName());
                                                        juce::Array<juce::var> missing;
                                                        for (const auto& file : missingAfterCopy)
                                                            missing.add(file);
                                                        payload.setProperty("missingFiles", missing);
                                                    }));
            }

           #if !JUCE_MAC
            const auto helperScript = findInstallerScript().getSiblingFile("prepare_diffusers_audio.py");
           #if JUCE_WINDOWS
            const auto installRoot = AIManagedRuntime::audioReleaseRoot(runtimeRoot);
            const auto readyMarker = AIManagedRuntime::audioReleaseMarker(runtimeRoot);
            const bool needsSetup = !compilerRequested && !AIManagedRuntime::audioReleaseReady(runtimeRoot);
            const juce::String backend = isLikelyNvidiaWindowsMachine() ? "cu128" : "cpu";
            const juce::String downloader = "huggingface_hub==2.8.0";
           #else
            const auto installRoot = runtimeRoot;
            const auto readyMarker = runtimeRoot.getChildFile(".openstudio-diffusers-audio-ready-v1");
            const bool needsSetup = !readyMarker.existsAsFile();
            const juce::String downloader = "huggingface_hub==1.30.0";
           #endif
            if (success && needsSetup)
            {
                if (! installRoot.createDirectory() || (readyMarker.existsAsFile() && !readyMarker.deleteFile()))
                {
                    success = false;
                    error = "Could not create the Diffusers audio runtime directory.";
                }

               #if JUCE_WINDOWS
                // Refresh a partially created venv on retry, including pyvenv.cfg and pip.
                juce::File runtimePython;
               #else
                auto runtimePython = findPythonInRuntimeRoot(installRoot);
               #endif
                if (success && ! runtimePython.existsAsFile())
                {
                   #if JUCE_WINDOWS
                    const auto bootstrapPython = findSystemPython(true);
                   #else
                    auto bootstrapPython = findSystemPython();
                    if (! bootstrapPython.existsAsFile())
                        bootstrapPython = findPython();
                   #endif

                    if (! bootstrapPython.existsAsFile())
                    {
                        success = false;
                       #if JUCE_WINDOWS
                        error = "Audio generation setup needs 64-bit Python 3.11 or 3.12. No compatible interpreter was found.";
                       #else
                        error = "Diffusers audio runtime setup needs Python, but no suitable Python executable was found.";
                       #endif
                    }
                    else
                    {
                        juce::StringArray command;
                        command.add(bootstrapPython.getFullPathName());
                        command.add("-m");
                        command.add("venv");
                        command.add(installRoot.getFullPathName());
                        success = runCommand(command, "Creating separate Diffusers audio runtime...", 10 * 60 * 1000);
                        runtimePython = findPythonInRuntimeRoot(installRoot);
                        if (success && ! runtimePython.existsAsFile())
                        {
                            success = false;
                            error = "Diffusers audio runtime Python was not created.";
                        }
                    }
                }

                if (success)
                {
                    juce::StringArray command;
                    command.add(runtimePython.getFullPathName());
                    command.add("-m");
                    command.add("pip");
                    command.add("install");
                    command.add("--upgrade");
                    command.add("pip");
                    success = runCommand(command, "Updating Diffusers audio runtime package installer...", 15 * 60 * 1000);
                }

                if (success && downloadRequested && ! int8Requested)
                {
                    success = runCommand({ runtimePython.getFullPathName(), "-m", "pip", "install",
                        downloader }, "Installing Hugging Face downloader...", 15 * 60 * 1000);
                    if (success)
                        success = runCommand({ runtimePython.getFullPathName(), helperScript.getFullPathName(),
                            "--download-model", importedModelId, "--check-access", "--destination", importRoot.getFullPathName(),
                            "--cache", runtimeRoot.getChildFile("setup-cache").getFullPathName() },
                            "Checking Hugging Face model access...", 5 * 60 * 1000, true);
                }

                if (success)
                {
                    juce::StringArray command;
                    command.add(runtimePython.getFullPathName());
                    command.add("-m");
                    command.add("pip");
                    command.add("install");
                    command.add("--upgrade");
                   #if JUCE_WINDOWS
                    command.add("--index-url");
                    command.add("https://download.pytorch.org/whl/" + backend);
                   #elif JUCE_LINUX
                    command.add("--force-reinstall");
                    command.add("--index-url");
                    const auto nvidia = isLikelyNvidiaLinuxMachine();
                    const auto rocm = !nvidia && isLikelyRocmLinuxMachine();
                    juce::String rocminfo;
                    if (rocm && !OpenStudioAI::readCommandOutput({ "rocminfo" }, rocminfo, {}, 8000.0,
                                                                  childInput, &aiToolsCancelRequested))
                        rocminfo.clear();
                    command.add("https://download.pytorch.org/whl/"
                                + OpenStudioAI::linuxDiffusersTorchBackend(nvidia, rocm, rocminfo));
                   #endif
                   #if JUCE_WINDOWS
                    command.add("torch==2.10.0+" + backend);
                    command.add("torchaudio==2.10.0+" + backend);
                   #else
                    command.add("torch==2.10.0");
                    command.add("torchaudio==2.10.0");
                   #endif
                    // The ROCm wheel alone is over 5 GB. A healthy 1 MB/s
                    // connection needs 90 minutes before unpacking begins.
                    success = runCommand(command, "Installing Diffusers audio PyTorch runtime for this machine...", 4 * 60 * 60 * 1000);
                    if (! success)
                        error = "Could not install the Diffusers audio PyTorch runtime. " + error;
                }

                if (success)
                {
                    juce::StringArray command;
                    command.add(runtimePython.getFullPathName());
                    command.add("-m");
                    command.add("pip");
                    command.add("install");
                    command.add("--upgrade");
                   #if JUCE_WINDOWS
                    command.add("--only-binary=:all:");
                    command.add("https://files.pythonhosted.org/packages/6f/11/c07b85f2de44a3b554531e8f6d227082faf4cbd2715b0d35fbe64ae202be/diffusers-0.43.0-py3-none-any.whl#sha256=8afb8ff1b09d693854de0412d8bdc94fc9e6e6e4efefb2386c616f64a4dc9ac6");
                    command.add("transformers==5.27.1");
                    command.add(downloader);
                    command.add("sentencepiece==0.2.3");
                    command.add("protobuf==7.36.2");
                    command.add("soundfile==0.14.0");
                    if (runtimeRoot.getChildFile(".openstudio-int8-ready-v1").existsAsFile())
                        command.add("bitsandbytes==0.50.2");
                   #else
                    command.add("https://github.com/huggingface/diffusers/archive/7643c4826609c47755e3da0e5b768e8070468f49.zip");
                    command.add("transformers==5.16.1");
                    command.add("sentencepiece");
                    command.add("protobuf");
                    command.add("soundfile");
                   #endif
                    command.add("accelerate==1.14.0");
                    command.add("safetensors==0.8.0");
                    success = runCommand(command, "Installing Diffusers audio runtime dependencies...", 60 * 60 * 1000);
                }

                if (success)
                {
                    appendAiToolsLogLine(makeAiLogEvent("host",
                                                        "stable_audio_runtime",
                                                        "stable_audio_flash_attention_skipped",
                                                        stableSessionId,
                                                        [] (juce::DynamicObject& payload)
                                                        {
                                                            payload.setProperty("reason", "flash-attn is optional for Diffusers audio on Windows; using PyTorch attention fallback");
                                                        }));
                }

               #if JUCE_WINDOWS
                if (success)
                    success = runCommand({ runtimePython.getFullPathName(), "-m", "pip", "check" },
                        "Checking Diffusers audio dependencies...", 5 * 60 * 1000);
                if (success)
                    success = runCommand({ runtimePython.getFullPathName(), helperScript.getFullPathName(),
                        "--verify-windows-runtime", backend }, "Validating Diffusers audio runtime imports...",
                        5 * 60 * 1000, false, true);
               #else
                if (success)
                {
                    juce::StringArray command;
                    command.add(runtimePython.getFullPathName());
                    command.add("-c");
                    command.add("import torch, soundfile; from diffusers import StableAudio3Pipeline, StableAudio3InpaintPipeline, StableAudio3AudioToAudioPipeline, MiniMaxMusic3ModularPipeline; print('Diffusers audio pipeline imports passed'); print('torch=' + torch.__version__)");
                    success = runCommand(command, "Validating Diffusers audio runtime imports...", 5 * 60 * 1000);
                }
               #endif

                if (success && ! readyMarker.replaceWithText("ready\n", false, false, "\n"))
                {
                    success = false;
                    error = "Could not write Diffusers audio runtime readiness marker.";
                }
            }
           #endif

            if (success && compilerRequested && !aiToolsCancelRequested.load())
            {
                const auto helper = findInstallerScript().getSiblingFile("setup_ai_compiler.py");
                success = helper.existsAsFile() && runCommand({ findStableAudioPython().getFullPathName(), helper.getFullPathName(),
                    "--root", getUserDataRoot().getChildFile("compiler-runtime").getFullPathName(),
                    "--model-root", destination.getFullPathName() }, "Preparing optional compiler runtime dependencies and checking generation...", 90 * 60 * 1000);
                if (!success && error.isEmpty()) error = "Optional compiler setup failed. Standard generation and previous compiler runtime were retained.";
            }
            if (success && int8Requested && ! aiToolsCancelRequested.load())
            {
                success = runCommand({ findStableAudioPython().getFullPathName(), "-m", "pip", "install",
                    "--only-binary=:all:", "--no-deps", "bitsandbytes==0.50.2" },
                    "Installing INT8 runtime...", 15 * 60 * 1000);
                if (success)
                {
                    const auto helper = findInstallerScript().getSiblingFile("prepare_diffusers_audio.py");
                    juce::StringArray command { findStableAudioPython().getFullPathName(), helper.getFullPathName(),
                        "--download-model", importedModelId, "--variant", "int8",
                        "--destination", importRoot.getFullPathName(),
                        "--cache", runtimeRoot.getChildFile("setup-cache").getFullPathName() };
                    const auto original = downloadRequested ? getStableAudioModelRoot(importedModelId) : source;
                    if (! downloadRequested || getMissingStableAudioFiles(original, importedModelId).isEmpty())
                        command.addArray({ "--reuse-root", original.getFullPathName() });
                    success = helper.existsAsFile() && runCommand(command,
                        "Downloading and preparing INT8 version...", 12 * 60 * 60 * 1000, downloadRequested);
                    if (success)
                    {
                        const auto missing = getMissingStableAudioFiles(importRoot, importedModelId);
                        success = missing.isEmpty() && importRoot.getChildFile("openstudio-variant.json").existsAsFile();
                        if (! success) error = "Prepared INT8 model is incomplete: " + missing.joinIntoString(", ");
                    }
                    if (success)
                        success = runtimeRoot.getChildFile(".openstudio-int8-ready-v1").replaceWithText("bitsandbytes=0.50.2\n");
                    if (! success && error.isEmpty()) error = "INT8 preparation failed. Previous versions were retained.";
                }
            }

            if (success && ! int8Requested && (downloadRequested || needsConversion) && ! aiToolsCancelRequested.load())
            {
                const auto helper = findInstallerScript().getSiblingFile("prepare_diffusers_audio.py");
                juce::StringArray command { findStableAudioPython().getFullPathName(), helper.getFullPathName(),
                    downloadRequested ? "--download-model" : "--source", downloadRequested ? importedModelId : source.getFullPathName(),
                    "--destination", importRoot.getFullPathName(),
                    "--cache", runtimeRoot.getChildFile("setup-cache").getFullPathName() };
                success = helper.existsAsFile() && runCommand(command, downloadRequested ? "Downloading and preparing model from Hugging Face..."
                    : "Converting existing snapshot with official Diffusers converter...", 12 * 60 * 60 * 1000, downloadRequested);
                if (! success && error.isEmpty()) error = "Diffusers setup helper is missing or model preparation failed. Previous model retained.";
                if (success)
                {
                    const auto missing = getMissingStableAudioFiles(importRoot, importedModelId);
                    success = missing.isEmpty();
                    if (! success) error = "Prepared model is incomplete: " + missing.joinIntoString(", ");
                }
            }

           #if JUCE_WINDOWS
            if (success && !int8Requested && !downloadRequested && !compilerRequested
                && importedModelId == "minimax-music-3" && !aiToolsCancelRequested.load()
                && !importRoot.getChildFile(".openstudio-bf16-v1").exists())
            {
                const auto helper = findInstallerScript().getSiblingFile("prepare_diffusers_audio.py");
                success = helper.existsAsFile() && runCommand({ findStableAudioPython().getFullPathName(),
                    helper.getFullPathName(), "--prepare-minimax-original", importRoot.getFullPathName() },
                    "Checking MiniMax Original weights for direct loading...", 30 * 60 * 1000);
                if (!success && error.isEmpty()) error = "Could not run MiniMax Original preparation.";
            }
           #endif

            // Publish only a complete import. A failed/cancelled setup leaves
            // the previous model in place; retained folders are recoverable.
            if (success && aiToolsCancelRequested.load())
            {
                success = false;
                error = "Diffusers audio setup was cancelled.";
            }
            if (success && runtimeOnly && !getMissingStableAudioFiles(destination, importedModelId).isEmpty())
            {
                success = false;
                error = "Audio runtime verified, but model files are incomplete. Retry model setup.";
            }
            if (success && importRoot != destination)
            {
                const auto backup = destination.getSiblingFile(destination.getFileName() + ".previous-" + stableSessionId);
                const bool hadPrevious = destination.exists();
                success = ! hadPrevious || destination.moveFileTo(backup);
                if (success && ! importRoot.moveFileTo(destination))
                {
                    success = false;
                    if (hadPrevious) (void) backup.moveFileTo(destination);
                }
                if (! success) error = "Could not publish imported model. Previous files were retained.";
            }
            // Failed staging is disposable; the Hub cache survives for retries.
            // Never remove a user's import source or the published model here.
            if (! success && importRoot != destination
                && importRoot.getParentDirectory() == destination.getParentDirectory()
                && importRoot.getFileName() == destination.getFileName() + ".import-" + stableSessionId)
                (void) importRoot.deleteRecursively();
            if (int8Requested && importRoot != destination
                && importRoot.getParentDirectory() == destination.getParentDirectory()
                && importRoot.getFileName() == destination.getFileName() + ".import-" + stableSessionId)
            {
                const auto originalStaging = importRoot.getSiblingFile(importRoot.getFileName() + "-original");
                (void) originalStaging.deleteRecursively();
            }
            aiToolsInstallWorkInProgress = false;
            updateCachedAiToolsStatus([&] (AiToolsStatus& status)
            {
                const bool cancelled = aiToolsCancelRequested.load()
                    || error.containsIgnoreCase("cancelled");
                status.state = success ? "ready" : cancelled ? "cancelled" : "error";
                status.progress = success ? 1.0f : 0.0f;
                status.installInProgress = false;
                status.message = success
                    ? compilerRequested ? "Optional compilation is ready. Select compiled execution in AI Tools Setup."
                                        : runtimeOnly ? "Audio generation runtime verified. Existing model files were kept."
                                        : "Diffusers audio model is ready."
                    : error;
                status.stepLabel = status.message;
                status.lastPhase = "stable_audio_import";
                status.error = success ? juce::String() : error;
                status.errorCode = success || cancelled ? juce::String() : failureCode;
                status.terminalReason = status.errorCode;
                status.activityLines.clear();
                status.activityLines.add(status.message);
                status.detailLogPath = getAiToolsInstallLogFile().getFullPathName();
            });
            appendAiToolsLogLine(makeAiLogEvent("host",
                                                "stable_audio_import",
                                                success ? "stable_audio_import_finished" : "stable_audio_import_failed",
                                                stableSessionId,
                                                [&] (juce::DynamicObject& payload)
                                                {
                                                    payload.setProperty("modelId", importedModelId);
                                                    payload.setProperty("sourcePath", source.getFullPathName());
                                                    payload.setProperty("destinationPath", destination.getFullPathName());
                                                    payload.setProperty("runtimePath", runtimeRoot.getFullPathName());
                                                    if (error.isNotEmpty())
                                                        payload.setProperty("error", error);
                                                }));
        });

        result->setProperty("started", true);
        result->setProperty("message", "Diffusers audio setup started.");
        result->setProperty("status", aiToolsStatusToVar(getCachedAiToolsStatusSnapshot()));
        return juce::var(result.release());
    }

    bool selectedFeaturesReady = true;
    for (const auto& feature : installOptions.selectedFeatures)
    {
        const auto normalisedFeature = normaliseFeatureId(feature);
        if (normalisedFeature == kFeatureStemSeparation)
            selectedFeaturesReady = selectedFeaturesReady && cachedStatus.available;
        else if (normalisedFeature == kFeatureAudioGeneration)
            selectedFeaturesReady = selectedFeaturesReady && musicGenerationFullyReady;
    }

    if (selectedFeaturesReady && ! installOptions.repairRuntime)
    {
        result->setProperty("started", false);
        result->setProperty("message", "Selected AI features are already installed.");
        result->setProperty("status", aiToolsStatusToVar(cachedStatus));
        return juce::var(result.release());
    }

    if (cachedStatus.installInProgress)
    {
        result->setProperty("started", false);
        result->setProperty("error", "AI tools installation is already running.");
        result->setProperty("status", aiToolsStatusToVar(cachedStatus));
        return juce::var(result.release());
    }

    if (! installOptions.userConfirmedDownload)
    {
        result->setProperty("started", false);
        result->setProperty("error", "AI tools setup requires explicit confirmation before downloading runtime or model files.");
        result->setProperty("message", "Open the AI Tools setup window and confirm the download to continue.");
        result->setProperty("status", aiToolsStatusToVar(cachedStatus));
        return juce::var(result.release());
    }

    // A new managed candidate starts from the base archive. Carry forward
    // installed features so adding/repairing one does not discard another's
    // runtime dependencies when the active slot changes.
    const auto requestedFeatureSelection = installOptions.selectedFeatures;
    installOptions.selectedFeatures = featuresForRuntimeCandidate(installOptions, cachedStatus);
    const auto hardware = probeHardwareStatus();
    juce::StringArray installFeatures;
    juce::StringArray blockedFeatures;
    for (const auto& feature : installOptions.selectedFeatures)
    {
        const auto normalisedFeature = normaliseFeatureId(feature);
        const auto compatible = (normalisedFeature == kFeatureStemSeparation && hardware.stemSeparationCompatible)
            || (normalisedFeature == kFeatureAudioGeneration && hardware.audioGenerationCompatible);
        if (compatible)
            addFeatureIfMissing(installFeatures, normalisedFeature);
        else
            addFeatureIfMissing(blockedFeatures, normalisedFeature);
    }

    if (installFeatures.isEmpty())
    {
        AiToolsStatus blockedStatus = cachedStatus;
        blockedStatus.state = "error";
        blockedStatus.progress = 0.0f;
        blockedStatus.available = cachedStatus.available;
        blockedStatus.installInProgress = false;
        blockedStatus.selectedFeatures = installOptions.selectedFeatures;
        blockedStatus.requestedFeatures = installOptions.selectedFeatures;
        blockedStatus.requestedFeature = installOptions.requestedFeature;
        blockedStatus.hardware = hardwareStatusToVar(hardware);
        blockedStatus.errorCode = "hardware_requirement_unmet";
        blockedStatus.terminalReason = blockedStatus.errorCode;
        blockedStatus.message = blockedFeatures.contains(kFeatureAudioGeneration)
            ? "This machine does not meet Audio Generation requirements: " + hardware.audioGenerationBlockReason + "."
            : "This machine does not meet Stem Separation requirements: " + hardware.stemSeparationBlockReason + ".";
        blockedStatus.error = blockedStatus.message;
        blockedStatus.features = buildFeatureStatusVar(blockedStatus, hardware);
        result->setProperty("started", false);
        result->setProperty("error", blockedStatus.message);
        result->setProperty("status", aiToolsStatusToVar(blockedStatus));
        {
            const juce::ScopedLock lock (aiToolsStatusLock);
            lastAiToolsStatus = blockedStatus;
            initialStatusPrepared = true;
        }
        return juce::var(result.release());
    }

    if (installOptions.cpuOnly && installFeatures.contains(kFeatureAudioGeneration))
    {
        result->setProperty("started", false);
        result->setProperty("error", "CPU-only setup supports Stem Separation. Audio Generation needs a supported GPU runtime.");
        return juce::var(result.release());
    }
    if (installOptions.automaticRepair)
    {
        const juce::ScopedLock lock(aiToolsStatusLock);
        if (runtimeMaintenance.getProperty("state", "").toString() != "needed"
            || juce::JSON::parse(optionsJson).getProperty("maintenanceKey", "").toString()
                != runtimeMaintenance.getProperty("contractKey", "").toString())
        {
            result->setProperty("started", false);
            result->setProperty("error", "Automatic runtime update is no longer needed.");
            return juce::var(result.release());
        }
        auto receipt = runtimeMaintenance.clone();
        receipt.getDynamicObject()->setProperty("state", "attempting");
        if (runtimeMaintenance.getProperty("sourceRuntime", "").toString() != getUserRuntimeRoot().getFullPathName())
        {
            automaticRuntimeCheckRequested = false;
            runtimeMaintenance = juce::var();
            result->setProperty("started", false);
            return juce::var(result.release());
        }
        const auto claim = AIRuntimeMaintenance::claim(getUserDataRoot().getChildFile("ai-runtime-maintenance.json"), receipt,
                                                       rebuildRequested && automaticRuntimeRepairAttempts == 0);
        if (claim == AIRuntimeMaintenance::Claim::busy)
        {
            result->setProperty("started", false);
            return juce::var(result.release());
        }
        if (claim == AIRuntimeMaintenance::Claim::previousAttempt)
        {
            automaticRuntimeCheckRequested = false;
            runtimeMaintenance = juce::var();
            result->setProperty("started", false);
            return juce::var(result.release());
        }
        if (claim != AIRuntimeMaintenance::Claim::started)
        {
            runtimeMaintenance.getDynamicObject()->setProperty("state", "unavailable");
            result->setProperty("started", false);
            result->setProperty("error", "Could not save the automatic update state. Existing AI tools were retained.");
            return juce::var(result.release());
        }
        runtimeMaintenance = receipt;
        automaticRuntimeRepairActive = true;
        ++automaticRuntimeRepairAttempts;
        automaticRuntimeTerminalState.clear();
    }
    else
    {
        auto preference = std::make_unique<juce::DynamicObject>();
        preference->setProperty("cpuOnly", installOptions.cpuOnly);
        if (! AIRuntimeMaintenance::writeDocument(getUserDataRoot().getChildFile("ai-runtime-preference.json"), juce::var(preference.release())))
        {
            result->setProperty("started", false);
            result->setProperty("error", "Could not save the AI setup preference.");
            return juce::var(result.release());
        }
        const juce::ScopedLock lock(aiToolsStatusLock);
        automaticRuntimeCheckRequested = false;
        runtimeMaintenance = juce::var();
    }
    // Automatic maintenance always stages a managed slot, including Debug
    // checkouts. It must never change a system/user-managed Python environment.
    const auto devFallbackEnabled = isExternalPythonFallbackEnabled() && ! installOptions.automaticRepair;
    aiToolsCancelRequested = false;
    installStartedTimeMs = juce::Time::getMillisecondCounterHiRes();
    aiToolsInstallWorkInProgress = true;

    updateCachedAiToolsStatus ([&] (AiToolsStatus& status)
    {
        status.buildRuntimeMode = devFallbackEnabled ? kBuildRuntimeModeUnbundledDev : kBuildRuntimeModeDownloadedRuntime;
        status.requiresExternalPython = devFallbackEnabled;
        status.installSource = devFallbackEnabled ? juce::String(kInstallSourceExternalPython)
                                                  : juce::String(kInstallSourceDownloadedRuntime);
        status.state = devFallbackEnabled ? "checking" : "fetching_runtime_manifest";
        status.progress = 0.0f;
        status.available = false;
        status.installInProgress = true;
        status.selectedFeatures = installFeatures;
        status.requestedFeatures = installOptions.selectedFeatures;
        status.requestedFeature = installOptions.requestedFeature;
        status.hardware = hardwareStatusToVar(hardware);
        status.features = buildFeatureStatusVar(status, hardware);
        status.message = installOptions.automaticRepair ? "Updating installed AI tools automatically..." : devFallbackEnabled
            ? "Preparing AI tools installation..."
            : "Checking OpenStudio AI runtime downloads...";
        status.error.clear();
        status.errorCode.clear();
        status.detailLogPath = getAiToolsInstallLogFile().getFullPathName();
        status.helpUrl = status.requiresExternalPython ? juce::String(kPythonHelpUrl) : juce::String();
    });

    installWorkerActive.store(true);
    backgroundTasks.addJob ([this, devFallbackEnabled, installFeatures, cpuOnly = installOptions.cpuOnly,
        automaticRepair = installOptions.automaticRepair, requiredBackend = installOptions.requiredBackend,
        requestedFeatures = requestedFeatureSelection, requestedFeature = installOptions.requestedFeature]
    {
        const InstallWorkerLifetime workerLifetime { installWorkerActive };
        juce::ignoreUnused(cpuOnly);
        const auto installerScript = findInstallerScript();
        const auto systemPython = findSystemPython();
        const auto logFile = getAiToolsInstallLogFile();
        // A new install is prepared in the base slot while the active runtime
        // can remain usable until the installer verifies a replacement.
        const auto runtimeRoot = getUserDataRoot().getChildFile(devFallbackEnabled ? juce::String("stem-runtime")
            : "stem-runtime-candidate-" + juce::Uuid().toString().removeCharacters("-"));
        const auto modelsDir = getUserModelsDir();
        const auto musicGenerationCheckpointRoot = getMusicGenerationCheckpointRoot();
        const auto downloadsDir = getAiRuntimeDownloadsDir();
        const auto manifestUrl = getAiRuntimeManifestUrl().trim();
        const auto sessionId = juce::Uuid().toString();
        juce::String selectedRuntimeCandidate;
        juce::String selectedBackendRequested;
        juce::File selectedBackendInstallPlanFile;
        bool fallbackAttempted = false;
        const auto installFeatureArg = installFeatures.joinIntoString(",");

        auto finishWithStatus = [this, &selectedRuntimeCandidate, &selectedBackendRequested, &sessionId, &fallbackAttempted, installFeatures, requestedFeatures, requestedFeature] (const juce::String& state,
                                                                                                    float progress,
                                                                                                    const juce::String& message,
                                                                                                    const juce::String& error,
                                                                                                    const juce::String& errorCode,
                                                                                                    bool pythonDetected,
                                                                                                    bool runtimeInstalled,
                                                                                                    bool modelInstalled,
                                                                                                    bool requiresExternalPython,
                                                                                                    const juce::String& installSource,
                                                                                                    const juce::String& buildRuntimeMode)
        {
            aiToolsInstallWorkInProgress = false;
            updateCachedAiToolsStatus ([&] (AiToolsStatus& status)
            {
                status.state = state;
                status.progress = progress;
                status.available = false;
                status.installInProgress = false;
                status.pythonDetected = pythonDetected;
                status.runtimeInstalled = runtimeInstalled;
                status.modelInstalled = modelInstalled;
                status.message = message;
                status.stepLabel = message;
                status.stepIndex = 0;
                status.stepCount = 0;
                status.elapsedMs = 0;
                status.bytesDownloaded = 0;
                status.bytesTotal = 0;
                status.bytesCached = 0;
                status.downloadHint.clear();
                status.isLargeDownload = false;
                status.activityLines.clear();
                if (message.isNotEmpty())
                    status.activityLines.add(message);
                status.error = error;
                status.errorCode = errorCode;
                status.statusWarning.clear();
                status.statusWarningCode.clear();
                status.detailLogPath = getAiToolsInstallLogFile().getFullPathName();
                status.buildRuntimeMode = buildRuntimeMode;
                status.requiresExternalPython = requiresExternalPython;
                status.installSource = installSource;
                status.helpUrl = requiresExternalPython ? juce::String(kPythonHelpUrl) : juce::String();
                status.selectedFeatures = installFeatures;
                status.requestedFeatures = requestedFeatures;
                status.requestedFeature = requestedFeature;
                status.requestedModelId.clear();
                status.requestedModelVariant.clear();
                status.runtimeCandidate = selectedRuntimeCandidate;
                status.backendRequested = selectedBackendRequested;
                status.installSessionId = sessionId;
                status.lastPhase = state;
                status.terminalReason = state == "error" ? errorCode : juce::String();
                status.fallbackAttempted = fallbackAttempted;
                const auto hardware = probeHardwareStatus();
                status.hardware = hardwareStatusToVar(hardware);
                status.features = buildFeatureStatusVar(status, hardware);
            });
        };

        auto finishCancelled = [&]
        {
            finishWithStatus("cancelled",
                             0.0f,
                             "AI tools installation was cancelled.",
                             {},
                             "cancelled",
                             systemPython.existsAsFile(),
                             false,
                             false,
                             devFallbackEnabled,
                             devFallbackEnabled ? juce::String(kInstallSourceExternalPython) : juce::String(kInstallSourceDownloadedRuntime),
                             devFallbackEnabled ? juce::String(kBuildRuntimeModeUnbundledDev) : juce::String(kBuildRuntimeModeDownloadedRuntime));
        };

        auto updateStep = [this, &logFile, devFallbackEnabled, &selectedRuntimeCandidate, &selectedBackendRequested, &sessionId, &fallbackAttempted, installFeatures, requestedFeatures, requestedFeature] (const juce::String& state,
                                                                                                                                 float progress,
                                                                                                                                 const juce::String& message,
                                                                                                                                 const juce::String& installSource)
        {
            appendAiToolsLogLine(message);
            updateCachedAiToolsStatus ([&] (AiToolsStatus& status)
            {
                status.state = state;
                status.progress = progress;
                status.available = false;
                status.installInProgress = true;
                status.message = message;
                status.stepLabel = message;
                status.stepIndex = 0;
                status.stepCount = 0;
                status.bytesDownloaded = 0;
                status.bytesTotal = 0;
                status.bytesCached = 0;
                status.downloadHint.clear();
                status.isLargeDownload = false;
                status.activityLines.clear();
                status.activityLines.add(message);
                status.error.clear();
                status.errorCode.clear();
                status.statusWarning.clear();
                status.statusWarningCode.clear();
                status.detailLogPath = logFile.getFullPathName();
                status.buildRuntimeMode = devFallbackEnabled ? kBuildRuntimeModeUnbundledDev : kBuildRuntimeModeDownloadedRuntime;
                status.requiresExternalPython = devFallbackEnabled;
                status.installSource = installSource;
                status.helpUrl = devFallbackEnabled ? juce::String(kPythonHelpUrl) : juce::String();
                status.selectedFeatures = installFeatures;
                status.requestedFeatures = requestedFeatures;
                status.requestedFeature = requestedFeature;
                status.requestedModelId.clear();
                status.requestedModelVariant.clear();
                status.runtimeCandidate = selectedRuntimeCandidate;
                status.backendRequested = selectedBackendRequested;
                status.installSessionId = sessionId;
                status.lastPhase = state;
                status.terminalReason.clear();
                status.fallbackAttempted = fallbackAttempted;
                const auto hardware = probeHardwareStatus();
                status.hardware = hardwareStatusToVar(hardware);
                status.features = buildFeatureStatusVar(status, hardware);
            });
        };

        runtimeRoot.getParentDirectory().createDirectory();
        modelsDir.createDirectory();
        downloadsDir.createDirectory();
        logFile.getParentDirectory().createDirectory();
        logFile.replaceWithText({}, false, false, "\n");

        appendAiToolsLogLine("OpenStudio AI tools installer started");
        appendAiToolsLogLine(makeAiLogEvent("installer", "startup", "installer_started", sessionId));
        appendAiToolsLogLine("buildRuntimeMode=" + juce::String(devFallbackEnabled ? kBuildRuntimeModeUnbundledDev : kBuildRuntimeModeDownloadedRuntime));
        appendAiToolsLogLine("systemPython=" + systemPython.getFullPathName());
        appendAiToolsLogLine("runtimeRoot=" + runtimeRoot.getFullPathName());
        appendAiToolsLogLine("modelsDir=" + modelsDir.getFullPathName());
        appendAiToolsLogLine("musicGenerationCheckpointRoot=" + musicGenerationCheckpointRoot.getFullPathName());
        appendAiToolsLogLine("selectedFeatures=" + installFeatureArg);
        appendAiToolsLogLine("requestedFeatures=" + requestedFeatures.joinIntoString(","));

        if (! installerScript.existsAsFile())
        {
            finishWithStatus("error", 0.0f,
                             "The AI tools installer is unavailable in this build.",
                             "AI tools installer script not found.",
                             "installer_unavailable",
                             systemPython.existsAsFile(),
                             false,
                             false,
                             devFallbackEnabled,
                             devFallbackEnabled ? juce::String(kInstallSourceExternalPython) : juce::String(kInstallSourceDownloadedRuntime),
                             devFallbackEnabled ? juce::String(kBuildRuntimeModeUnbundledDev) : juce::String(kBuildRuntimeModeDownloadedRuntime));
            return;
        }

        juce::File launcherPython;
        juce::StringArray launchArguments;

        if (devFallbackEnabled)
        {
            if (! systemPython.existsAsFile())
            {
                finishWithStatus("pythonMissing", 0.0f,
                                 juce::String(kSupportedExternalPythonRange) + " is required for this dev build before AI Tools can be installed.",
                                 {},
                                 "python_missing",
                                 false,
                                 false,
                                 false,
                                 true,
                                 kInstallSourceExternalPython,
                                 kBuildRuntimeModeUnbundledDev);
                return;
            }

            launcherPython = systemPython;
            launchArguments = { "--bootstrap-with", systemPython.getFullPathName() };
            selectedRuntimeCandidate = "external-python";
           #if JUCE_LINUX
            if (cpuOnly) selectedBackendRequested = "cpu";
           #endif
            updateStep("checking", 0.05f, "Using the system Python fallback for this dev build", kInstallSourceExternalPython);
        }
        else
        {
            if (manifestUrl.isEmpty())
            {
                finishWithStatus("error", 0.0f,
                                 "This release is missing its AI runtime download configuration.",
                                 "OpenStudio could not find the AI runtime manifest URL compiled into this build.",
                                 "runtime_manifest_missing",
                                 false,
                                 false,
                                 false,
                                 false,
                                 kInstallSourceDownloadedRuntime,
                                 kBuildRuntimeModeDownloadedRuntime);
                return;
            }

            updateStep("fetching_runtime_manifest", 0.05f, "Checking the OpenStudio AI runtime manifest", kInstallSourceDownloadedRuntime);
            appendAiToolsLogLine("manifestUrl=" + manifestUrl);

            const auto manifestText = juce::URL(manifestUrl).readEntireTextStream(false).trim();
            if (aiToolsCancelRequested.load())
            {
                finishCancelled();
                return;
            }

            if (manifestText.isEmpty())
            {
                finishWithStatus("error", 0.05f,
                                 "OpenStudio could not reach the AI runtime service.",
                                 "The AI runtime manifest could not be downloaded.",
                                 "runtime_manifest_unavailable",
                                 false,
                                 false,
                                 false,
                                 false,
                                 kInstallSourceDownloadedRuntime,
                                 kBuildRuntimeModeDownloadedRuntime);
                return;
            }

            const auto manifest = juce::JSON::parse(manifestText);
            if (! manifest.isObject())
            {
                finishWithStatus("error", 0.05f,
                                 "OpenStudio received invalid AI runtime metadata.",
                                 "The AI runtime manifest was not valid JSON.",
                                 "runtime_manifest_invalid",
                                 false,
                                 false,
                                 false,
                                 false,
                                 kInstallSourceDownloadedRuntime,
                                 kBuildRuntimeModeDownloadedRuntime);
                return;
            }

            auto buildCandidateFromNode = [] (const juce::String& key,
                                              const juce::String& displayName,
                                              const juce::String& selectionReason,
                                              const juce::var& node,
                                              const juce::String& backendRequested = {},
                                              const juce::var& backendInstallPlan = {})
            {
                RuntimeDownloadCandidate candidate;
                candidate.key = key;
                candidate.displayName = displayName;
                candidate.selectionReason = selectionReason;
                candidate.manifestNode = node;
                candidate.backendRequested = backendRequested;
                candidate.backendInstallPlan = backendInstallPlan;
                return candidate;
            };

            juce::Array<RuntimeDownloadCandidate> runtimeCandidates;
            juce::String runtimeVersion;

            if (auto* manifestObject = manifest.getDynamicObject())
            {
                runtimeVersion = manifestObject->getProperty("runtimeVersion").toString().trim();
                auto platforms = manifestObject->getProperty("platforms");
                if (auto* platformsObject = platforms.getDynamicObject())
                {
                    auto platformNode = platformsObject->getProperty(getAiRuntimePlatformKey());

#if JUCE_MAC
                    if (auto* macPlatformObject = platformNode.getDynamicObject())
                    {
                        const auto architectureKey = getAiRuntimeArchitectureKey();
                        const auto architectureNode = macPlatformObject->getProperty(architectureKey);
                        if (! architectureNode.isVoid() && ! architectureNode.isUndefined())
                        {
                            appendAiToolsLogLine("runtimeArchitecture=" + architectureKey);
                            runtimeCandidates.add(buildCandidateFromNode("macos-" + architectureKey,
                                                                         "macOS " + architectureKey,
                                                                         "Selected by current macOS architecture.",
                                                                         architectureNode));
                        }
                        else if (! macPlatformObject->getProperty("arm64").isVoid()
                                 || ! macPlatformObject->getProperty("x64").isVoid())
                        {
                            finishWithStatus("error", 0.05f,
                                             "AI Tools are not available for this Mac yet.",
                                             "The published AI runtime metadata does not include a macOS " + architectureKey + " runtime for this release.",
                                             "runtime_platform_unsupported",
                                             false,
                                             false,
                                             false,
                                             false,
                                             kInstallSourceDownloadedRuntime,
                                             kBuildRuntimeModeDownloadedRuntime);
                            return;
                        }
                    }
                    else if (! platformNode.isVoid() && ! platformNode.isUndefined())
                    {
                        runtimeCandidates.add(buildCandidateFromNode("macos-legacy",
                                                                     "macOS runtime",
                                                                     "Using legacy macOS runtime manifest entry.",
                                                                     platformNode));
                    }
#elif JUCE_WINDOWS
                    if (auto* windowsPlatformObject = platformNode.getDynamicObject())
                    {
                        const auto likelyNvidia = isLikelyNvidiaWindowsMachine();
                        const auto audioGenerationRequested = installFeatures.contains(kFeatureAudioGeneration);
                        appendAiToolsLogLine("windowsHardwareClass=" + juce::String(likelyNvidia ? "nvidia" : "non-nvidia"));
                        const auto baseNode = windowsPlatformObject->getProperty("base");
                        if (auto* backendsObject = windowsPlatformObject->getProperty("backends").getDynamicObject())
                        {
                            const auto cudaNode = backendsObject->getProperty("cuda");
                            const auto directmlNode = backendsObject->getProperty("directml");

                            const auto hasBaseRuntime = ! baseNode.isVoid() && ! baseNode.isUndefined() && getPropertyString(baseNode, "url").isNotEmpty();
                            const auto cudaInstallPlan = getPropertyString(cudaNode, "backend").isNotEmpty() ? cudaNode.getDynamicObject()->getProperty("installPlan") : juce::var();
                            const auto directmlInstallPlan = getPropertyString(directmlNode, "backend").isNotEmpty() ? directmlNode.getDynamicObject()->getProperty("installPlan") : juce::var();

                            if (hasBaseRuntime && ! cudaInstallPlan.isVoid() && ! directmlInstallPlan.isVoid())
                            {
                                if (likelyNvidia && ! cpuOnly && ! cudaNode.isVoid() && ! cudaNode.isUndefined())
                                    runtimeCandidates.add(buildCandidateFromNode("windows-base-x64:cuda",
                                                                                 "Windows base runtime + CUDA",
                                                                                 "Selected first because NVIDIA hardware was detected.",
                                                                                 baseNode,
                                                                                 "cuda",
                                                                                 cudaInstallPlan));
                                const auto cpuPlan = juce::JSON::parse(installerScript.getSiblingFile("ai-runtime-install-plan-windows-cpu.json"));
                                if (! audioGenerationRequested && cpuPlan.isObject())
                                    runtimeCandidates.add(buildCandidateFromNode("windows-base-x64:cpu", "Windows base runtime + CPU",
                                        "CPU execution is supported without a DirectML device; RoFormer cannot run its complex STFT on DirectML.",
                                        baseNode, "cpu", cpuPlan));
                                if (! audioGenerationRequested && runtimeCandidates.isEmpty() && ! directmlNode.isVoid() && ! directmlNode.isUndefined())
                                    runtimeCandidates.add(buildCandidateFromNode("windows-base-x64:directml",
                                                                                 "Windows base runtime + DirectML",
                                                                                 likelyNvidia ? "Prepared as fallback if the CUDA backend install or probe fails." : "Selected because no NVIDIA hardware was detected.",
                                                                                 baseNode,
                                                                                 "directml",
                                                                                 directmlInstallPlan));
                                if (! likelyNvidia && ! cudaNode.isVoid() && ! cudaNode.isUndefined() && runtimeCandidates.isEmpty())
                                    runtimeCandidates.add(buildCandidateFromNode("windows-base-x64:cuda",
                                                                                 "Windows base runtime + CUDA",
                                                                                 "Using the CUDA backend because it is the only published Windows backend plan.",
                                                                                 baseNode,
                                                                                 "cuda",
                                                                                 cudaInstallPlan));
                            }
                            else
                            {
                                if (likelyNvidia && ! cudaNode.isVoid() && ! cudaNode.isUndefined())
                                    runtimeCandidates.add(buildCandidateFromNode("windows-cuda-x64", "Windows CUDA runtime", "Selected first because NVIDIA hardware was detected.", cudaNode));
                                if (! audioGenerationRequested && ! directmlNode.isVoid() && ! directmlNode.isUndefined())
                                    runtimeCandidates.add(buildCandidateFromNode("windows-directml-x64", "Windows DirectML runtime", likelyNvidia ? "Prepared as fallback if CUDA validation fails." : "Selected because no NVIDIA hardware was detected.", directmlNode));
                                if (! likelyNvidia && ! cudaNode.isVoid() && ! cudaNode.isUndefined() && runtimeCandidates.isEmpty())
                                    runtimeCandidates.add(buildCandidateFromNode("windows-cuda-x64", "Windows CUDA runtime", "Using CUDA runtime because it is the only published Windows candidate.", cudaNode));
                            }
                        }

                        if (runtimeCandidates.isEmpty() && ! audioGenerationRequested && getPropertyString(platformNode, "url").isNotEmpty())
                            runtimeCandidates.add(buildCandidateFromNode("windows-legacy", "Windows runtime", "Using legacy flat Windows runtime manifest entry.", platformNode));
                    }
#else
                    if (auto* linuxPlatformObject = platformNode.getDynamicObject())
                    {
                        const auto audioGenerationRequested = installFeatures.contains(kFeatureAudioGeneration);
                        const auto architectureKey = getAiRuntimeArchitectureKey();
                        const auto architectureNode = linuxPlatformObject->getProperty(architectureKey);
                        if (! architectureNode.isVoid() && ! architectureNode.isUndefined())
                        {
                            appendAiToolsLogLine("runtimeArchitecture=" + architectureKey);
                            const auto likelyNvidia = isLikelyNvidiaLinuxMachine();
                            const auto likelyRocm = isLikelyRocmLinuxMachine();
                            appendAiToolsLogLine("linuxHardwareClass=" + juce::String(likelyNvidia ? "nvidia" : likelyRocm ? "rocm" : "generic"));

                            if (auto* backendsObject = linuxPlatformObject->getProperty("backends").getDynamicObject())
                            {
                                const auto cudaNode = backendsObject->getProperty("cuda");
                                const auto rocmNode = backendsObject->getProperty("rocm");
                                const auto cudaInstallPlan = getPropertyString(cudaNode, "backend").isNotEmpty() ? cudaNode.getDynamicObject()->getProperty("installPlan") : juce::var();
                                const auto rocmInstallPlan = getPropertyString(rocmNode, "backend").isNotEmpty() ? rocmNode.getDynamicObject()->getProperty("installPlan") : juce::var();

                                if (likelyNvidia && ! cpuOnly && ! cudaInstallPlan.isVoid())
                                    runtimeCandidates.add(buildCandidateFromNode("linux-" + architectureKey + ":cuda",
                                                                                 "Linux " + architectureKey + " runtime + CUDA",
                                                                                 "Selected first because NVIDIA hardware was detected.",
                                                                                 architectureNode,
                                                                                 "cuda",
                                                                                 cudaInstallPlan));
                                if (likelyRocm && ! cpuOnly && ! rocmInstallPlan.isVoid())
                                    runtimeCandidates.add(buildCandidateFromNode("linux-" + architectureKey + ":rocm",
                                                                                 "Linux " + architectureKey + " runtime + ROCm",
                                                                                 "Selected first because AMD ROCm hardware was detected.",
                                                                                 architectureNode,
                                                                                 "rocm",
                                                                                 rocmInstallPlan));
                            }

                            if (! audioGenerationRequested)
                            {
                                const auto cpuPlan = juce::JSON::parse(installerScript.getSiblingFile("ai-runtime-install-plan-linux-cpu.json"));
                                runtimeCandidates.add(buildCandidateFromNode("linux-" + architectureKey,
                                                                             "Linux " + architectureKey,
                                                                             runtimeCandidates.isEmpty() ? "Selected by current Linux architecture." : "Prepared as fallback if GPU backend setup fails before installation.",
                                                                             architectureNode, cpuPlan.isObject() ? "cpu" : "", cpuPlan));
                            }
                        }
                        else if (! audioGenerationRequested && getPropertyString(platformNode, "url").isNotEmpty())
                        {
                            runtimeCandidates.add(buildCandidateFromNode("linux-legacy",
                                                                         "Linux runtime",
                                                                         "Using legacy flat Linux runtime manifest entry.",
                                                                         platformNode));
                        }
                        else if (! linuxPlatformObject->getProperty("x64").isVoid()
                                 || ! linuxPlatformObject->getProperty("arm64").isVoid())
                        {
                            finishWithStatus("error", 0.05f,
                                             "AI Tools are not available for this Linux machine yet.",
                                             "The published AI runtime metadata does not include a Linux " + architectureKey + " runtime for this release.",
                                             "runtime_platform_unsupported",
                                             false,
                                             false,
                                             false,
                                             false,
                                             kInstallSourceDownloadedRuntime,
                                             kBuildRuntimeModeDownloadedRuntime);
                            return;
                        }
                    }
                    else if (! platformNode.isVoid() && ! platformNode.isUndefined())
                    {
                        if (! installFeatures.contains(kFeatureAudioGeneration))
                            runtimeCandidates.add(buildCandidateFromNode("linux-legacy",
                                                                         "Linux runtime",
                                                                         "Using legacy flat Linux runtime manifest entry.",
                                                                         platformNode));
                    }
#endif
                }
            }

            appendAiToolsLogLine(makeAiLogEvent("installer", "manifest", "manifest_fetch_succeeded", sessionId,
                                                [&] (juce::DynamicObject& obj)
                                                {
                                                    obj.setProperty("runtimeVersion", runtimeVersion);
                                                    obj.setProperty("candidateCount", runtimeCandidates.size());
                                                }));

            if (requiredBackend.isNotEmpty())
                for (int index = runtimeCandidates.size(); --index >= 0;)
                    if (runtimeCandidates.getReference(index).backendRequested != requiredBackend) runtimeCandidates.remove(index);
            if (runtimeCandidates.isEmpty())
            {
                finishWithStatus("error", 0.05f,
                                 "OpenStudio received incomplete AI runtime metadata.",
                                 "The AI runtime manifest did not include the current platform runtime details.",
                                 "runtime_manifest_invalid",
                                 false,
                                 false,
                                 false,
                                 false,
                                 kInstallSourceDownloadedRuntime,
                                 kBuildRuntimeModeDownloadedRuntime);
                return;
            }

            juce::StringArray candidateKeys;
            for (const auto& candidate : runtimeCandidates)
                candidateKeys.add(candidate.key);
            appendAiToolsLogLine("runtimeCandidates=" + candidateKeys.joinIntoString(","));
            appendAiToolsLogLine(makeAiLogEvent("installer", "selection", "runtime_candidates_ready", sessionId,
                                                [&] (juce::DynamicObject& obj)
                                                {
                                                    obj.setProperty("candidateKeys", candidateKeys.joinIntoString(","));
                                                }));

            bool runtimePrepared = false;
            juce::String terminalUserMessage;
            juce::String terminalError;
            juce::String terminalErrorCode;

            for (int candidateIndex = 0; candidateIndex < runtimeCandidates.size(); ++candidateIndex)
            {
                const auto& candidate = runtimeCandidates.getReference(candidateIndex);
                selectedRuntimeCandidate = candidate.key;
                selectedBackendRequested = candidate.backendRequested;
                selectedBackendInstallPlanFile = juce::File();
                fallbackAttempted = candidateIndex > 0;

                appendAiToolsLogLine(makeAiLogEvent("installer", "selection", "runtime_candidate_selected", sessionId,
                                                    [&] (juce::DynamicObject& obj)
                                                    {
                                                        obj.setProperty("runtimeCandidate", candidate.key);
                                                        obj.setProperty("backendRequested", candidate.backendRequested);
                                                        obj.setProperty("displayName", candidate.displayName);
                                                        obj.setProperty("selectionReason", candidate.selectionReason);
                                                        obj.setProperty("attempt", candidateIndex + 1);
                                                        obj.setProperty("fallbackAttempted", fallbackAttempted);
                                                    }));

                const auto runtimeUrl = getPropertyString(candidate.manifestNode, "url").trim();
                const auto runtimeSha256 = getPropertyString(candidate.manifestNode, "sha256").trim();
                auto runtimeFileName = getPropertyString(candidate.manifestNode, "fileName").trim();

                if (runtimeFileName.isEmpty())
                    runtimeFileName = juce::URL(runtimeUrl).getFileName();

                if (runtimeUrl.isEmpty() || runtimeSha256.isEmpty() || runtimeFileName.isEmpty())
                {
                    terminalUserMessage = "OpenStudio received incomplete AI runtime metadata.";
                    terminalError = "The AI runtime manifest did not include archive details for runtime candidate '" + candidate.key + "'.";
                    terminalErrorCode = "runtime_manifest_invalid";
                    continue;
                }

                const auto runtimeArchive = downloadsDir.getChildFile(runtimeFileName);
                appendAiToolsLogLine("runtimeArchive=" + runtimeArchive.getFullPathName());
                appendAiToolsLogLine("runtimeVersion=" + runtimeVersion);

                updateStep("downloading_runtime", 0.1f, "Downloading the OpenStudio AI runtime", kInstallSourceDownloadedRuntime);
                appendAiToolsLogLine(makeAiLogEvent("installer", "download", "runtime_download_started", sessionId,
                                                    [&] (juce::DynamicObject& obj)
                                                    {
                                                        obj.setProperty("runtimeCandidate", candidate.key);
                                                        obj.setProperty("runtimeArchive", runtimeArchive.getFullPathName());
                                                        obj.setProperty("runtimeUrl", runtimeUrl);
                                                    }));

                // Hardware identity is stable during an archive transfer. Do
                // not spawn GPU utilities or hold the status lock for a probe
                // at every 64 KiB progress notification.
                const auto downloadHardware = probeHardwareStatus();
                juce::String downloadError;
                if (! downloadFileWithProgress(juce::URL(runtimeUrl), runtimeArchive,
                                               [this, &logFile, candidate, installFeatures, requestedFeatures, requestedFeature, downloadHardware] (float progress, juce::int64 downloaded, juce::int64 total)
                                               {
                                                    updateCachedAiToolsStatus ([&] (AiToolsStatus& status)
                                                    {
                                                        status.state = "downloading_runtime";
                                                        status.progress = juce::jmap(progress, 0.1f, 0.55f);
                                                        status.stepIndex = 1;
                                                        status.stepCount = 4;
                                                        status.available = false;
                                                        status.installInProgress = true;
                                                        status.message = total > 0
                                                            ? "Downloading the OpenStudio AI runtime (" + juce::String(downloaded / (1024 * 1024)) + " / " + juce::String(total / (1024 * 1024)) + " MB)"
                                                            : "Downloading the OpenStudio AI runtime";
                                                        status.stepLabel = "Downloading the OpenStudio AI runtime";
                                                        status.bytesDownloaded = downloaded;
                                                        status.bytesTotal = total;
                                                        status.downloadHint = total > 0
                                                            ? "Downloading a managed AI runtime package."
                                                            : juce::String("Preparing the managed AI runtime download.");
                                                        status.isLargeDownload = total > 256 * 1024 * 1024;
                                                        status.activityLines.clear();
                                                        status.activityLines.add(status.message);
                                                        status.detailLogPath = logFile.getFullPathName();
                                                        status.buildRuntimeMode = kBuildRuntimeModeDownloadedRuntime;
                                                        status.requiresExternalPython = false;
                                                        status.installSource = kInstallSourceDownloadedRuntime;
                                                        status.helpUrl.clear();
                                                        status.runtimeCandidate = candidate.key;
                                                        status.backendRequested = candidate.backendRequested;
                                                        status.selectedFeatures = installFeatures;
                                                        status.requestedFeatures = requestedFeatures;
                                                        status.requestedFeature = requestedFeature;
                                                        status.requestedModelId.clear();
                                                        status.requestedModelVariant.clear();
                                                        status.hardware = hardwareStatusToVar(downloadHardware);
                                                        status.features = buildFeatureStatusVar(status, downloadHardware);
                                                    });
                                               }, downloadError))
                {
                    if (aiToolsCancelRequested.load())
                    {
                        finishCancelled();
                        return;
                    }

                    appendAiToolsLogLine(makeAiLogEvent("installer", "download", "runtime_download_failed", sessionId,
                                                        [&] (juce::DynamicObject& obj)
                                                        {
                                                            obj.setProperty("runtimeCandidate", candidate.key);
                                                            obj.setProperty("errorCode", "runtime_download_failed");
                                                            obj.setProperty("errorMessage", downloadError);
                                                        }));
                    terminalUserMessage = "OpenStudio could not download the AI runtime.";
                    terminalError = downloadError;
                    terminalErrorCode = "runtime_download_failed";
                    continue;
                }

                updateStep("verifying_runtime_archive", 0.6f, "Verifying the downloaded AI runtime", kInstallSourceDownloadedRuntime);
                juce::String hashError;
                if (! verifyFileSha256(runtimeArchive, runtimeSha256, hashError))
                {
                    appendAiToolsLogLine(makeAiLogEvent("installer", "checksum", "runtime_checksum_failed", sessionId,
                                                        [&] (juce::DynamicObject& obj)
                                                        {
                                                            obj.setProperty("runtimeCandidate", candidate.key);
                                                            obj.setProperty("errorCode", "runtime_checksum_failed");
                                                            obj.setProperty("errorMessage", hashError);
                                                        }));
                    terminalUserMessage = "OpenStudio could not verify the AI runtime download.";
                    terminalError = hashError;
                    terminalErrorCode = "runtime_checksum_failed";
                    continue;
                }

                if (aiToolsCancelRequested.load())
                {
                    finishCancelled();
                    return;
                }

                updateStep("extracting_runtime", 0.7f, "Extracting the OpenStudio AI runtime", kInstallSourceDownloadedRuntime);
                juce::String extractionError;
                juce::String extractionErrorCode;
                if (! extractRuntimeArchive(runtimeArchive, runtimeRoot, extractionError, extractionErrorCode))
                {
                    appendAiToolsLogLine(makeAiLogEvent("installer", "extract", "runtime_extraction_failed", sessionId,
                                                        [&] (juce::DynamicObject& obj)
                                                        {
                                                            obj.setProperty("runtimeCandidate", candidate.key);
                                                            obj.setProperty("errorCode", extractionErrorCode.isNotEmpty() ? extractionErrorCode : juce::String("runtime_extraction_failed"));
                                                            obj.setProperty("errorMessage", extractionError);
                                                        }));
                    terminalUserMessage = "OpenStudio could not prepare the AI runtime on this machine.";
                    terminalError = extractionError;
                    terminalErrorCode = extractionErrorCode.isNotEmpty() ? extractionErrorCode : juce::String("runtime_extraction_failed");
                    continue;
                }

                launcherPython = findPythonInRuntimeRoot(runtimeRoot);
                if (! launcherPython.existsAsFile())
                {
                    terminalUserMessage = "OpenStudio could not verify the downloaded AI runtime.";
                    terminalError = "The extracted AI runtime did not contain a usable Python executable.";
                    terminalErrorCode = "runtime_validation_failed";
                    continue;
                }

                updateStep(candidate.backendRequested.isNotEmpty() ? "verifying_base_runtime" : "probing_runtime",
                           0.78f,
                           candidate.backendRequested.isNotEmpty() ? "Checking the downloaded AI base runtime" : "Probing the downloaded AI runtime",
                           kInstallSourceDownloadedRuntime);
                const auto capabilities = probeRuntimeCapabilities(launcherPython, modelsDir, kStemModelName, "auto");
                appendAiToolsLogLine(makeAiLogEvent("installer", "probe", "runtime_probe_finished", sessionId,
                                                    [&] (juce::DynamicObject& obj)
                                                    {
                                                        obj.setProperty("runtimeCandidate", candidate.key);
                                                        obj.setProperty("backendRequested", candidate.backendRequested);
                                                        obj.setProperty("baseRuntimeReady", capabilities.baseRuntimeReady);
                                                        obj.setProperty("runtimeReady", capabilities.runtimeReady);
                                                        obj.setProperty("selectedBackend", capabilities.selectedBackend);
                                                        obj.setProperty("supportedBackends", capabilities.supportedBackends.joinIntoString(","));
                                                    }));

                if (candidate.backendRequested.isNotEmpty())
                {
                    if (! capabilities.baseRuntimeReady)
                    {
                        terminalUserMessage = "OpenStudio could not verify the downloaded AI base runtime.";
                        terminalError = "The extracted base runtime failed its capability probe.";
                        terminalErrorCode = "base_runtime_invalid";
                        continue;
                    }

                    const auto planFileName = "OpenStudio-AI-InstallPlan-" + sessionId + "-" + candidate.backendRequested + ".json";
                    selectedBackendInstallPlanFile = downloadsDir.getChildFile(planFileName);
                    selectedBackendInstallPlanFile.replaceWithText(juce::JSON::toString(candidate.backendInstallPlan, true), false, false, "\n");
                }
                else if (! capabilities.runtimeReady)
                {
                    terminalUserMessage = "OpenStudio could not verify the downloaded AI runtime.";
                    terminalError = "The extracted runtime failed its capability probe.";
                    terminalErrorCode = "runtime_validation_failed";
                    continue;
                }

#if JUCE_WINDOWS
                if (candidate.key == "windows-cuda-x64" && capabilities.selectedBackend != "cuda")
                {
                    appendAiToolsLogLine(makeAiLogEvent("installer", "fallback", "runtime_candidate_rejected", sessionId,
                                                        [&] (juce::DynamicObject& obj)
                                                        {
                                                            obj.setProperty("runtimeCandidate", candidate.key);
                                                            obj.setProperty("selectedBackend", capabilities.selectedBackend);
                                                            obj.setProperty("reason", "CUDA runtime did not activate the CUDA backend on this machine.");
                                                        }));
                    terminalUserMessage = "OpenStudio could not activate the preferred Windows GPU runtime.";
                    terminalError = "The CUDA runtime did not report a CUDA backend on this machine.";
                    terminalErrorCode = "runtime_backend_unavailable";
                    continue;
                }
#endif

                runtimePrepared = true;
                launchArguments = { "--verify-existing-runtime", "--session-id", sessionId,
                                    "--runtime-candidate", candidate.key };
                if (fallbackAttempted)
                    launchArguments.add("--fallback-attempted");

                updateStep(candidate.backendRequested.isNotEmpty() ? "verifying_base_runtime" : "verifying_runtime",
                           0.8f,
                           candidate.backendRequested.isNotEmpty() ? "Preparing the AI backend overlay..." : "Verifying the downloaded AI runtime",
                           kInstallSourceDownloadedRuntime);
                break;
            }

            if (! runtimePrepared)
            {
                finishWithStatus("error", 0.8f,
                                 terminalUserMessage.isNotEmpty() ? terminalUserMessage : juce::String("OpenStudio could not prepare the AI runtime."),
                                 terminalError,
                                 terminalErrorCode.isNotEmpty() ? terminalErrorCode : juce::String("runtime_validation_failed"),
                                 false,
                                 false,
                                 false,
                                 false,
                                 kInstallSourceDownloadedRuntime,
                                 kBuildRuntimeModeDownloadedRuntime);
                return;
            }
        }

        // Launch the installer directly via ChildProcess. Do not append shell
        // redirection here; those tokens would be passed through as literal argv.
        juce::StringArray arguments { launcherPython.getFullPathName(), installerScript.getFullPathName(),
            "--runtime-root", runtimeRoot.getFullPathName(), "--models-dir", modelsDir.getFullPathName(),
            "--model", kStemModelName, "--music-gen-model", kPinnedMusicGenerationModelId,
            "--music-gen-checkpoint-root", musicGenerationCheckpointRoot.getFullPathName(),
            "--log-path", logFile.getFullPathName(), "--features", installFeatureArg };
        arguments.addArray(launchArguments);
        if (selectedBackendRequested.isNotEmpty())
            arguments.addArray({ "--backend-requested", selectedBackendRequested });
        if (requiredBackend.isNotEmpty()) arguments.addArray({ "--required-backend", requiredBackend });
        if (automaticRepair) arguments.add("--skip-generation-checkpoints");
        if (selectedBackendInstallPlanFile.existsAsFile())
            arguments.addArray({ "--backend-install-plan", selectedBackendInstallPlanFile.getFullPathName() });
        juce::StringArray displayArguments;
        for (const auto& argument : arguments)
            displayArguments.add(quoteCommandPart(argument));
        const auto cmd = displayArguments.joinIntoString(" "); // Diagnostic only, never parsed for launch.

        appendAiToolsLogLine("launcherPython=" + launcherPython.getFullPathName());
        appendAiToolsLogLine("runtimeRoot=" + runtimeRoot.getFullPathName());
        appendAiToolsLogLine("installerScript=" + installerScript.getFullPathName());
        appendAiToolsLogLine("backendRequested=" + selectedBackendRequested);
        appendAiToolsLogLine("installerFeatures=" + installFeatureArg);
        if (selectedBackendInstallPlanFile.existsAsFile())
            appendAiToolsLogLine("backendInstallPlan=" + selectedBackendInstallPlanFile.getFullPathName());
        appendAiToolsLogLine("installerCommand=" + cmd);
        appendAiToolsLogLine(makeAiLogEvent("host", "launch", "installer_launch_started", sessionId,
                                            [&] (juce::DynamicObject& obj)
                                            {
                                                obj.setProperty("runtimeCandidate", selectedRuntimeCandidate);
                                                obj.setProperty("backendRequested", selectedBackendRequested);
                                                obj.setProperty("selectedFeatures", installFeatureArg);
                                                obj.setProperty("command", cmd);
                                            }));

        auto nextInstallProcess = std::make_shared<OwnedChildProcess>();
        if (! nextInstallProcess->start(arguments, 3, OpenStudioAI::runtimeEnvironment(), maintenanceLease.workerInput()))
        {
            finishWithStatus("error", 0.0f,
                             "Failed to start the AI tools installer.",
                             "Could not start the AI tools installer process.",
                             "installer_launch_failed",
                             systemPython.existsAsFile(),
                             false,
                             false,
                             devFallbackEnabled,
                             devFallbackEnabled ? juce::String(kInstallSourceExternalPython) : juce::String(kInstallSourceDownloadedRuntime),
                             devFallbackEnabled ? juce::String(kBuildRuntimeModeUnbundledDev) : juce::String(kBuildRuntimeModeDownloadedRuntime));
            return;
        }

        {
            const juce::ScopedLock lock (aiToolsStatusLock);
            installOutputBuffer.clear();
            installLogReadOffset = logFile.existsAsFile() ? logFile.getSize() : 0;
            installDiagnosticLines.clear();
            installCommandLine = cmd;
            installRuntimePythonPath = launcherPython.getFullPathName();
            installRuntimeRootPath = runtimeRoot.getFullPathName();
            installRuntimeCandidate = selectedRuntimeCandidate;
            installBackendRequested = selectedBackendRequested;
            installSessionId = sessionId;
            installLastObservedPhase = devFallbackEnabled ? juce::String("creating_venv") : juce::String("verifying_runtime");
            installLaunchTimeMs = juce::Time::getMillisecondCounterHiRes();
            installFirstOutputTimeMs = 0.0;
            installLastOutputTimeMs = 0.0;
            installLastHeartbeatTimeMs = installLaunchTimeMs;
            installLastStructuredStatusTimeMs = 0.0;
            installLastDownloadProgressTimeMs = 0.0;
            installLastBytesDownloaded = 0;
            installSawTerminalStatus = false;
            installFallbackAttempted = fallbackAttempted;
            installOutputTimeoutLogged = false;
            installProcess = std::move(nextInstallProcess);
            lastAiToolsStatus.state = devFallbackEnabled ? "creating_venv" : "verifying_runtime";
            lastAiToolsStatus.progress = devFallbackEnabled ? 0.1f : 0.8f;
            lastAiToolsStatus.stepLabel = lastAiToolsStatus.message;
            lastAiToolsStatus.elapsedMs = 0;
            lastAiToolsStatus.bytesDownloaded = 0;
            lastAiToolsStatus.bytesTotal = 0;
            lastAiToolsStatus.bytesCached = 0;
            lastAiToolsStatus.isLargeDownload = false;
            lastAiToolsStatus.available = false;
            lastAiToolsStatus.installInProgress = true;
            lastAiToolsStatus.pythonDetected = systemPython.existsAsFile();
            lastAiToolsStatus.installerAvailable = true;
            lastAiToolsStatus.buildRuntimeMode = devFallbackEnabled ? kBuildRuntimeModeUnbundledDev : kBuildRuntimeModeDownloadedRuntime;
            lastAiToolsStatus.requiresExternalPython = devFallbackEnabled;
            lastAiToolsStatus.installSource = devFallbackEnabled ? juce::String(kInstallSourceExternalPython)
                                                                 : juce::String(kInstallSourceDownloadedRuntime);
            lastAiToolsStatus.detailLogPath = logFile.getFullPathName();
            lastAiToolsStatus.message = devFallbackEnabled
                ? "Starting AI tools installation..."
                : "Finishing AI runtime verification and model setup...";
            lastAiToolsStatus.stepLabel = lastAiToolsStatus.message;
            lastAiToolsStatus.error.clear();
            lastAiToolsStatus.errorCode.clear();
            lastAiToolsStatus.statusWarning.clear();
            lastAiToolsStatus.statusWarningCode.clear();
            lastAiToolsStatus.helpUrl = devFallbackEnabled ? juce::String(kPythonHelpUrl) : juce::String();
            lastAiToolsStatus.runtimeCandidate = selectedRuntimeCandidate;
            lastAiToolsStatus.backendRequested = selectedBackendRequested;
            lastAiToolsStatus.installSessionId = sessionId;
            lastAiToolsStatus.lastPhase = installLastObservedPhase;
            lastAiToolsStatus.terminalReason.clear();
            lastAiToolsStatus.fallbackAttempted = fallbackAttempted;
            lastAiToolsStatus.selectedFeatures = installFeatures;
            lastAiToolsStatus.requestedFeatures = requestedFeatures;
            lastAiToolsStatus.requestedFeature = requestedFeature;
            lastAiToolsStatus.requestedModelId.clear();
            lastAiToolsStatus.requestedModelVariant.clear();
            const auto hardware = probeHardwareStatus();
            lastAiToolsStatus.hardware = hardwareStatusToVar(hardware);
            lastAiToolsStatus.features = buildFeatureStatusVar(lastAiToolsStatus, hardware);
        }

        startInstallMonitor();
    });

    result->setProperty("started", true);
    result->setProperty("status", aiToolsStatusToVar(getCachedAiToolsStatusSnapshot()));
    return juce::var(result.release());
}

void StemSeparator::pollInstallProgress()
{
    bool shouldRefreshAfterExit = false;
    std::shared_ptr<OwnedChildProcess> process;
    juce::int64 logReadOffset = 0;

    {
        const juce::ScopedLock lock (aiToolsStatusLock);
        process = installProcess;
        logReadOffset = installLogReadOffset;
    }

    if (! process)
        return;

    // The installer writes structured status to its log, but also writes stdout/stderr.
    // Drain the nonblocking pipe so a long download cannot stall on a full pipe.
    // Keep unexpected Python errors in a separate diagnostic log.
    const auto processLog = getAiToolsInstallLogFile().getSiblingFile("AiToolsProcess.log");
    char captured[4096];
    for (int chunk = 0; chunk < 32; ++chunk)
    {
        const auto bytes = process->readProcessOutput(captured, sizeof(captured));
        if (bytes <= 0) break;
        processLog.appendData(captured, static_cast<size_t>(bytes));
    }

    juce::String newlyReadOutput;
    bool sawNewOutput = false;
    const auto logFile = getAiToolsInstallLogFile();
    if (logFile.existsAsFile())
    {
        const auto logFileSize = logFile.getSize();
        if (logFileSize < logReadOffset)
            logReadOffset = 0;

        juce::FileInputStream input(logFile);
        if (input.openedOk() && input.setPosition(logReadOffset))
        {
            newlyReadOutput = input.readEntireStreamAsString();
            logReadOffset = input.getPosition();
        }
    }

    {
        const juce::ScopedLock lock (aiToolsStatusLock);
        if (installProcess != process)
            return;

        installLogReadOffset = logReadOffset;

        auto noteInstallerOutput = [&]
        {
            const auto nowMs = juce::Time::getMillisecondCounterHiRes();
            if (installFirstOutputTimeMs <= 0.0)
            {
                installFirstOutputTimeMs = nowMs;
                appendAiToolsLogLine(makeAiLogEvent("host", "installer", "installer_first_output", installSessionId,
                                                    [&] (juce::DynamicObject& obj)
                                                    {
                                                        obj.setProperty("runtimeCandidate", installRuntimeCandidate);
                                                        obj.setProperty("launchDelayMs", juce::roundToInt(nowMs - installLaunchTimeMs));
                                                    }));
            }

            installLastOutputTimeMs = nowMs;
            installOutputTimeoutLogged = false;
            lastAiToolsStatus.statusWarning.clear();
            lastAiToolsStatus.statusWarningCode.clear();
        };

        if (newlyReadOutput.isNotEmpty())
        {
            installOutputBuffer += newlyReadOutput;

            juce::StringArray addedLines;
            addedLines.addLines(newlyReadOutput);
            for (const auto& addedLine : addedLines)
            {
                const auto trimmed = addedLine.trim();
                if (trimmed.isEmpty())
                    continue;

                if (! trimmed.startsWith("{"))
                {
                    sawNewOutput = true;
                    break;
                }

                const auto json = juce::JSON::parse(trimmed);
                if (! json.isObject())
                    continue;

                if (const auto* obj = json.getDynamicObject(); obj != nullptr)
                {
                    if (obj->hasProperty("state"))
                    {
                        sawNewOutput = true;
                        break;
                    }

                    if (obj->getProperty("component").toString() == "installer")
                    {
                        sawNewOutput = true;
                        break;
                    }
                }
            }
        }

        if (sawNewOutput)
            noteInstallerOutput();

        if (process->isRunning()
            && installFirstOutputTimeMs <= 0.0
            && juce::Time::getMillisecondCounterHiRes() - installLaunchTimeMs >= kInstallerOutputTimeoutMs
            && ! installOutputTimeoutLogged)
        {
            appendAiToolsLogLine(makeAiLogEvent("host", "installer", "installer_output_timeout", installSessionId,
                                                [&] (juce::DynamicObject& obj)
                                                {
                                                    obj.setProperty("runtimeCandidate", installRuntimeCandidate);
                                                    obj.setProperty("lastPhase", installLastObservedPhase);
                                                    obj.setProperty("timeoutMs", juce::roundToInt(kInstallerOutputTimeoutMs));
                                                }));

            lastAiToolsStatus.statusWarning = "The AI tools installer is still starting. OpenStudio is waiting for the first progress update.";
            lastAiToolsStatus.statusWarningCode = "installer_output_timeout";
            lastAiToolsStatus.message = "Starting the AI tools installer...";
            lastAiToolsStatus.stepLabel = lastAiToolsStatus.message;
            lastAiToolsStatus.lastPhase = installLastObservedPhase.isNotEmpty() ? installLastObservedPhase : juce::String("installer_launch");
            installOutputTimeoutLogged = true;
        }

        const auto nowMs = juce::Time::getMillisecondCounterHiRes();
        if (process->isRunning() && nowMs - installLastHeartbeatTimeMs >= kInstallerHeartbeatMs)
        {
            lastAiToolsStatus.elapsedMs = static_cast<juce::int64>(nowMs - installStartedTimeMs.load());
            installLastHeartbeatTimeMs = nowMs;

            if (installFirstOutputTimeMs > 0.0
                && nowMs - installLastOutputTimeMs >= kInstallerOutputTimeoutMs)
            {
                const auto hasRecentStructuredStatus = installLastStructuredStatusTimeMs > 0.0
                    && nowMs - installLastStructuredStatusTimeMs < kInstallerOutputTimeoutMs;
                const auto hasRecentDownloadProgress = installLastObservedPhase == "downloading_model"
                    && installLastDownloadProgressTimeMs > 0.0
                    && nowMs - installLastDownloadProgressTimeMs < kInstallerOutputTimeoutMs;

                if (installLastObservedPhase == "downloading_model")
                {
                    if (! hasRecentStructuredStatus && ! hasRecentDownloadProgress)
                    {
                        lastAiToolsStatus.statusWarning = "The model download appears stalled. OpenStudio has not seen a fresh heartbeat or byte progress update recently.";
                        lastAiToolsStatus.statusWarningCode = "model_download_stalled";
                    }
                    else
                    {
                        lastAiToolsStatus.statusWarning.clear();
                        lastAiToolsStatus.statusWarningCode.clear();
                    }
                }
                else if (! hasRecentStructuredStatus)
                {
                    lastAiToolsStatus.statusWarning = "The AI installer is still working, but the current step has not produced a fresh progress line yet.";
                    lastAiToolsStatus.statusWarningCode = "installer_silent";
                }
            }
        }

        while (installOutputBuffer.contains("\n"))
        {
            const auto lineEnd = installOutputBuffer.indexOfChar('\n');
            const auto line = installOutputBuffer.substring(0, lineEnd).trim();
            installOutputBuffer = installOutputBuffer.substring(lineEnd + 1);

            if (line.startsWith("{"))
            {
                const auto json = juce::JSON::parse(line);
                if (json.isObject())
                {
                    if (const auto* obj = json.getDynamicObject(); obj != nullptr && obj->hasProperty("state"))
                    {
                        const auto statusNowMs = juce::Time::getMillisecondCounterHiRes();
                        lastAiToolsStatus = parseInstallJsonLine(line);
                        installLastObservedPhase = lastAiToolsStatus.lastPhase.isNotEmpty() ? lastAiToolsStatus.lastPhase
                                                                                            : lastAiToolsStatus.state;
                        installLastStructuredStatusTimeMs = statusNowMs;
                        if (lastAiToolsStatus.state == "downloading_model"
                            && lastAiToolsStatus.bytesDownloaded > installLastBytesDownloaded)
                        {
                            installLastDownloadProgressTimeMs = statusNowMs;
                            installLastBytesDownloaded = lastAiToolsStatus.bytesDownloaded;
                        }
                        else if (lastAiToolsStatus.state != "downloading_model")
                        {
                            installLastBytesDownloaded = 0;
                            installLastDownloadProgressTimeMs = statusNowMs;
                        }
                        if (isAiToolsTerminalState(lastAiToolsStatus.state))
                            installSawTerminalStatus = true;
                    }
                }
            }
            else if (line.isNotEmpty())
            {
                installDiagnosticLines.add(line);
                while (installDiagnosticLines.size() > 8)
                    installDiagnosticLines.remove(0);
                lastAiToolsStatus.activityLines.add(line);
                while (lastAiToolsStatus.activityLines.size() > 12)
                    lastAiToolsStatus.activityLines.remove(0);
            }
        }

        if (! process->isRunning())
        {
            const auto exitCode = process->getExitCode();
            const auto finalLine = installOutputBuffer.trim();
            if (finalLine.startsWith("{"))
            {
                const auto json = juce::JSON::parse(finalLine);
                if (json.isObject())
                {
                    if (const auto* obj = json.getDynamicObject(); obj != nullptr && obj->hasProperty("state"))
                    {
                        lastAiToolsStatus = parseInstallJsonLine(finalLine);
                        installLastObservedPhase = lastAiToolsStatus.lastPhase.isNotEmpty() ? lastAiToolsStatus.lastPhase
                                                                                            : lastAiToolsStatus.state;
                        installLastStructuredStatusTimeMs = juce::Time::getMillisecondCounterHiRes();
                        if (lastAiToolsStatus.state == "downloading_model"
                            && lastAiToolsStatus.bytesDownloaded > installLastBytesDownloaded)
                        {
                            installLastDownloadProgressTimeMs = installLastStructuredStatusTimeMs;
                            installLastBytesDownloaded = lastAiToolsStatus.bytesDownloaded;
                        }
                        if (isAiToolsTerminalState(lastAiToolsStatus.state))
                            installSawTerminalStatus = true;
                    }
                }
            }
            else if (finalLine.isNotEmpty())
            {
                installDiagnosticLines.add(finalLine);
                while (installDiagnosticLines.size() > 8)
                    installDiagnosticLines.remove(0);
            }

            if (exitCode != 0 && lastAiToolsStatus.state != "error" && lastAiToolsStatus.state != "cancelled")
            {
                const auto lastDiagnostics = summariseDiagnosticLines(installDiagnosticLines);
                appendAiToolsLogLine("installerExitCode=" + juce::String(exitCode));
                appendAiToolsLogLine("installerRuntimePython=" + installRuntimePythonPath);
                appendAiToolsLogLine("installerRuntimeRoot=" + installRuntimeRootPath);
                appendAiToolsLogLine("installerCommandLine=" + installCommandLine);

                lastAiToolsStatus.state = "error";
                lastAiToolsStatus.progress = 0.0f;
                lastAiToolsStatus.errorCode = installDiagnosticLines.isEmpty()
                    ? "runtime_python_unlaunchable"
                    : "runtime_validation_failed";
                lastAiToolsStatus.message = installDiagnosticLines.isEmpty()
                    ? "OpenStudio could not start the downloaded AI runtime."
                    : "OpenStudio could not finish verifying the downloaded AI runtime.";
                lastAiToolsStatus.error = "AI tools installer exited with code " + juce::String(exitCode) + ".";
                lastAiToolsStatus.lastPhase = installLastObservedPhase.isNotEmpty() ? installLastObservedPhase : juce::String("installer_process");
                lastAiToolsStatus.terminalReason = lastAiToolsStatus.errorCode;

                if (lastDiagnostics.isNotEmpty())
                    lastAiToolsStatus.error += " Last output: " + lastDiagnostics;
            }
            else if (lastAiToolsStatus.state != "error"
                     && lastAiToolsStatus.state != "cancelled"
                     && lastAiToolsStatus.state != "ready")
            {
                const auto lastDiagnostics = summariseDiagnosticLines(installDiagnosticLines);
                appendAiToolsLogLine(makeAiLogEvent("host",
                                                    "installer",
                                                    "installer_exited_without_terminal_status",
                                                    installSessionId,
                                                    [&] (juce::DynamicObject& obj)
                                                    {
                                                        obj.setProperty("runtimeCandidate", installRuntimeCandidate);
                                                        obj.setProperty("exitCode", static_cast<int> (exitCode));
                                                        obj.setProperty("lastPhase", installLastObservedPhase);
                                                        obj.setProperty("sawTerminalStatus", installSawTerminalStatus);
                                                    }));

                lastAiToolsStatus.state = "checking";
                lastAiToolsStatus.progress = 0.98f;
                lastAiToolsStatus.available = false;
                lastAiToolsStatus.errorCode = "installer_exited_incomplete";
                lastAiToolsStatus.message = "Verifying whether AI tools finished after a delayed installer response...";
                lastAiToolsStatus.error = "The AI tools installer exited before it reported a ready state.";
                lastAiToolsStatus.lastPhase = installLastObservedPhase.isNotEmpty() ? installLastObservedPhase : juce::String("installer_process");
                lastAiToolsStatus.terminalReason.clear();
                lastAiToolsStatus.statusWarning = "OpenStudio temporarily lost contact with the AI installer. It is now checking the installed runtime before showing a result.";
                lastAiToolsStatus.statusWarningCode = "reconciling_install_state";
                lastAiToolsStatus.activityLines.add(lastAiToolsStatus.message);
                while (lastAiToolsStatus.activityLines.size() > 12)
                    lastAiToolsStatus.activityLines.remove(0);

                if (lastDiagnostics.isNotEmpty())
                    lastAiToolsStatus.error += " Last output: " + lastDiagnostics;
            }

            lastAiToolsStatus.runtimeCandidate = installRuntimeCandidate;
            lastAiToolsStatus.backendRequested = installBackendRequested;
            lastAiToolsStatus.installSessionId = installSessionId;
            lastAiToolsStatus.fallbackAttempted = installFallbackAttempted;

            if (automaticRuntimeRepairActive) automaticRuntimeTerminalState = lastAiToolsStatus.state;
            lastAiToolsStatus.installInProgress = false;
            aiToolsInstallWorkInProgress = false;
            installProcess.reset();
            installOutputBuffer.clear();
            installLogReadOffset = 0;
            installDiagnosticLines.clear();
            installCommandLine.clear();
            installRuntimePythonPath.clear();
            installRuntimeRootPath.clear();
            installRuntimeCandidate.clear();
            installBackendRequested.clear();
            installSessionId.clear();
            installLastObservedPhase.clear();
            installLaunchTimeMs = 0.0;
            installFirstOutputTimeMs = 0.0;
            installLastOutputTimeMs = 0.0;
            installLastHeartbeatTimeMs = 0.0;
            installLastStructuredStatusTimeMs = 0.0;
            installLastDownloadProgressTimeMs = 0.0;
            installLastBytesDownloaded = 0;
            installSawTerminalStatus = false;
            installFallbackAttempted = false;
            installOutputTimeoutLogged = false;
            shouldRefreshAfterExit = lastAiToolsStatus.state != "ready";
        }
    }

    if (shouldRefreshAfterExit)
        scheduleStatusRefresh();
}

StemSeparator::AiToolsStatus StemSeparator::parseInstallJsonLine(const juce::String& line) const
{
    auto status = getCachedAiToolsStatusSnapshot();
    const auto json = juce::JSON::parse(line);
    if (! json.isObject())
        return status;

    status.statusWarning.clear();
    status.statusWarningCode.clear();

    if (json.hasProperty("state"))
        status.state = json["state"].toString();
    if (json.hasProperty("progress"))
        status.progress = static_cast<float>(static_cast<double>(json["progress"]));
    if (json.hasProperty("stepIndex"))
        status.stepIndex = static_cast<int>(json["stepIndex"]);
    if (json.hasProperty("stepCount"))
        status.stepCount = static_cast<int>(json["stepCount"]);
    if (json.hasProperty("elapsedMs"))
        status.elapsedMs = static_cast<juce::int64>(static_cast<double>(json["elapsedMs"]));
    if (json.hasProperty("bytesDownloaded"))
        status.bytesDownloaded = static_cast<juce::int64>(static_cast<double>(json["bytesDownloaded"]));
    if (json.hasProperty("bytesTotal"))
        status.bytesTotal = static_cast<juce::int64>(static_cast<double>(json["bytesTotal"]));
    if (json.hasProperty("message"))
        status.message = json["message"].toString();
    if (json.hasProperty("stepLabel"))
        status.stepLabel = json["stepLabel"].toString();
    if (json.hasProperty("downloadHint"))
        status.downloadHint = json["downloadHint"].toString();
    if (json.hasProperty("isLargeDownload"))
        status.isLargeDownload = static_cast<bool>(json["isLargeDownload"]);
    if (json.hasProperty("error"))
        status.error = json["error"].toString();
    if (json.hasProperty("errorCode"))
        status.errorCode = json["errorCode"].toString();
    if (json.hasProperty("statusWarning"))
        status.statusWarning = json["statusWarning"].toString();
    if (json.hasProperty("statusWarningCode"))
        status.statusWarningCode = json["statusWarningCode"].toString();
    if (json.hasProperty("detailLogPath"))
        status.detailLogPath = json["detailLogPath"].toString();
    if (json.hasProperty("installSource"))
        status.installSource = json["installSource"].toString();
    if (json.hasProperty("buildRuntimeMode"))
        status.buildRuntimeMode = json["buildRuntimeMode"].toString();
    if (json.hasProperty("requiresExternalPython"))
        status.requiresExternalPython = static_cast<bool>(json["requiresExternalPython"]);
    if (json.hasProperty("pythonDetected"))
        status.pythonDetected = static_cast<bool>(json["pythonDetected"]);
    if (json.hasProperty("runtimeInstalled"))
        status.runtimeInstalled = static_cast<bool>(json["runtimeInstalled"]);
    if (json.hasProperty("modelInstalled"))
        status.modelInstalled = static_cast<bool>(json["modelInstalled"]);
    if (json.hasProperty("available"))
        status.available = static_cast<bool>(json["available"]);
    if (json.hasProperty("supportedBackends"))
        status.supportedBackends = varToStringArray(json["supportedBackends"]);
    if (json.hasProperty("activityLines"))
        status.activityLines = varToStringArray(json["activityLines"]);
    if (json.hasProperty("selectedBackend"))
        status.selectedBackend = json["selectedBackend"].toString();
    if (json.hasProperty("runtimeVersion"))
        status.runtimeVersion = json["runtimeVersion"].toString();
    if (json.hasProperty("modelVersion"))
        status.modelVersion = json["modelVersion"].toString();
    if (json.hasProperty("aceStepVersion"))
        status.aceStepVersion = json["aceStepVersion"].toString();
    if (json.hasProperty("musicGenerationModelId"))
        status.musicGenerationModelId = json["musicGenerationModelId"].toString();
    if (json.hasProperty("musicGenerationModelRepoId"))
        status.musicGenerationModelRepoId = json["musicGenerationModelRepoId"].toString();
    if (json.hasProperty("musicGenerationSharedRepoId"))
        status.musicGenerationSharedRepoId = json["musicGenerationSharedRepoId"].toString();
    if (json.hasProperty("musicGenerationCheckpointRoot"))
        status.musicGenerationCheckpointRoot = json["musicGenerationCheckpointRoot"].toString();
    if (json.hasProperty("musicGenerationStatusMessage"))
        status.musicGenerationStatusMessage = json["musicGenerationStatusMessage"].toString();
    if (json.hasProperty("musicGenerationFailureCode"))
        status.musicGenerationFailureCode = json["musicGenerationFailureCode"].toString();
    if (json.hasProperty("musicGenerationPerformanceStatusMessage"))
        status.musicGenerationPerformanceStatusMessage = json["musicGenerationPerformanceStatusMessage"].toString();
    if (json.hasProperty("musicGenerationRuntimeProfiles"))
        status.musicGenerationRuntimeProfiles = json["musicGenerationRuntimeProfiles"];
    if (json.hasProperty("musicGenerationAvailableProfiles"))
        status.musicGenerationAvailableProfiles = varToStringArray(json["musicGenerationAvailableProfiles"]);
    if (json.hasProperty("musicGenerationUnavailableProfiles"))
        status.musicGenerationUnavailableProfiles = json["musicGenerationUnavailableProfiles"];
    if (json.hasProperty("musicGenerationDefaultProfile"))
        status.musicGenerationDefaultProfile = json["musicGenerationDefaultProfile"].toString();
    if (json.hasProperty("musicGenerationWarmSessionCapable"))
        status.musicGenerationWarmSessionCapable = static_cast<bool>(json["musicGenerationWarmSessionCapable"]);
    if (json.hasProperty("verificationMode"))
        status.verificationMode = json["verificationMode"].toString();
    if (json.hasProperty("runtimeCandidate"))
        status.runtimeCandidate = json["runtimeCandidate"].toString();
    if (json.hasProperty("backendRequested"))
        status.backendRequested = json["backendRequested"].toString();
    if (json.hasProperty("sessionId"))
        status.installSessionId = json["sessionId"].toString();
    if (json.hasProperty("lastPhase"))
        status.lastPhase = json["lastPhase"].toString();
    if (json.hasProperty("terminalReason"))
        status.terminalReason = json["terminalReason"].toString();
    if (json.hasProperty("fallbackAttempted"))
        status.fallbackAttempted = static_cast<bool>(json["fallbackAttempted"]);
    if (json.hasProperty("restartRequired"))
        status.restartRequired = static_cast<bool>(json["restartRequired"]);
    if (json.hasProperty("musicGenerationReady"))
        status.musicGenerationReady = static_cast<bool>(json["musicGenerationReady"]);
    if (json.hasProperty("musicGenerationLayoutValid"))
        status.musicGenerationLayoutValid = static_cast<bool>(json["musicGenerationLayoutValid"]);
    if (json.hasProperty("musicGenerationPerformanceReady"))
        status.musicGenerationPerformanceReady = static_cast<bool>(json["musicGenerationPerformanceReady"]);
    if (json.hasProperty("selectedFeatures"))
        status.selectedFeatures = normaliseFeatureArray(json["selectedFeatures"]);
    if (json.hasProperty("requestedFeatures"))
        status.requestedFeatures = normaliseFeatureArray(json["requestedFeatures"]);
    if (json.hasProperty("installedFeatures"))
        status.installedFeatures = normaliseFeatureArray(json["installedFeatures"]);
    if (json.hasProperty("requestedFeature"))
        status.requestedFeature = normaliseFeatureId(json["requestedFeature"].toString());
    if (json.hasProperty("hardware"))
        status.hardware = json["hardware"];
    if (json.hasProperty("features"))
        status.features = json["features"];

    if (status.lastPhase.isEmpty() && status.state.isNotEmpty())
        status.lastPhase = status.state;
    if (status.state == "error" && status.terminalReason.isEmpty() && status.errorCode.isNotEmpty())
        status.terminalReason = status.errorCode;

    status.installInProgress = ! isAiToolsTerminalState(status.state);
    if (status.requiresExternalPython && status.helpUrl.isEmpty())
        status.helpUrl = kPythonHelpUrl;
    else if (! status.requiresExternalPython)
        status.helpUrl.clear();

    if (status.buildRuntimeMode.isEmpty())
        status.buildRuntimeMode = isExternalPythonFallbackEnabled() ? kBuildRuntimeModeUnbundledDev : kBuildRuntimeModeDownloadedRuntime;
    if (status.musicGenerationModelId.isEmpty())
        status.musicGenerationModelId = kPinnedMusicGenerationModelId;
    if (status.musicGenerationModelRepoId.isEmpty())
        status.musicGenerationModelRepoId = kPinnedMusicGenerationModelRepoId;
    if (status.musicGenerationSharedRepoId.isEmpty())
        status.musicGenerationSharedRepoId = kPinnedMusicGenerationSharedRepoId;
    if (status.musicGenerationCheckpointRoot.isEmpty())
        status.musicGenerationCheckpointRoot = getMusicGenerationCheckpointRoot().getFullPathName();
    if (status.selectedFeatures.isEmpty())
        status.selectedFeatures = defaultInstallFeatures();
    if (status.requestedFeatures.isEmpty())
        status.requestedFeatures = status.selectedFeatures;
    if (status.hardware.isVoid() || status.hardware.isUndefined() || status.features.isVoid() || status.features.isUndefined())
    {
        const auto hardware = probeHardwareStatus();
        status.hardware = hardwareStatusToVar(hardware);
        status.features = buildFeatureStatusVar(status, hardware);
    }
    return status;
}

bool StemSeparator::isAvailable() const
{
    return getCachedAiToolsStatusSnapshot().available;
}

bool StemSeparator::startSeparation(const juce::File& inputFile,
                                    const juce::File& outputDir,
                                    const juce::StringArray& stemNames,
                                    const juce::String& accelerationMode,
                                    const juce::String& modelName,
                                    int chunkDuration, const juce::String& memoryMode, const juce::String& performanceMode)
{
    if (isRunning())
    {
        juce::Logger::writeToLog("StemSeparator: Already running.");
        return false;
    }
    if ((accelerationMode != "auto" && accelerationMode != "cpu-only")
        || (chunkDuration != 0 && chunkDuration != 30)
        || (memoryMode != "automatic" && memoryMode != "streaming-preview")
        || (performanceMode != "standard" && performanceMode != "qualified-fast"))
    {
        lastProgress = { "error", 0.0f, {}, "Invalid stem processing options." };
        return false;
    }

    auto status = getCachedAiToolsStatusSnapshot();
    if (! status.available)
    {
        juce::String errorMessage = status.message;
        if (status.state == "pythonMissing")
            errorMessage = juce::String(kSupportedExternalPythonRange) + " is required before installing AI Tools in this dev build.";
        else if (status.state == "runtimeMissing" || status.state == "modelMissing")
            errorMessage = "Install AI Tools before using stem separation.";
        else if (status.state == "error" && status.error.isNotEmpty())
            errorMessage = status.error;

        lastProgress = { "error", 0.0f, {}, errorMessage };
        return false;
    }

    auto python = findPython();
    auto script = findScript();
    auto modelsDir = findModelsDir();

    if (! python.existsAsFile())
    {
        lastProgress = { "error", 0.0f, {}, "Python not found. Install AI Tools first." };
        juce::Logger::writeToLog("StemSeparator: Python not found.");
        return false;
    }

    if (! script.existsAsFile())
    {
        lastProgress = { "error", 0.0f, {}, "stem_separator.py not found." };
        juce::Logger::writeToLog("StemSeparator: Script not found.");
        return false;
    }

    outputDir.createDirectory();

    separationLog.reset();
    separationLogFile = juce::File();
    separationLogBytes = 0;
    separationPhase = "launch";
    separationLineOverflow = false;
    separationExitHandled = false;
    cleanupSeparationWorkspace();
    separationRequest = { inputFile, outputDir, stemNames, accelerationMode, modelName, memoryMode, performanceMode, chunkDuration };
    separationJobId = juce::Uuid().toString();
    separationWorkerPid = 0;
    separationOutputPublished = false;
    separationRecoveryCount = 0;
    separationRecoveryReason.clear();
    juce::StringArray arguments { python.getFullPathName(), "-u", "-X", "faulthandler", script.getFullPathName(),
        "--input", inputFile.getFullPathName(), "--output-dir", outputDir.getFullPathName(),
        "--model", modelName, "--models-dir", modelsDir.getFullPathName(),
        "--stems", stemNames.joinIntoString(","), "--acceleration-mode", accelerationMode,
        "--chunk-duration", juce::String(chunkDuration), "--memory-mode", memoryMode, "--job-id", separationJobId,
        "--performance-mode", performanceMode };
    if (qualificationDataRoot != juce::File() && qualificationGpuFraction > 0)
        arguments.addArray({ "--qualification-gpu-fraction", juce::String(qualificationGpuFraction) });
    if (qualificationDataRoot != juce::File())
    {
        const auto logs = qualificationDataRoot.getChildFile("logs").getChildFile("stem-separation");
        logs.createDirectory();
        separationLogFile = logs.getChildFile(separationJobId + ".log");
        separationLog = separationLogFile.createOutputStream();
        if (!separationLog || !separationLog->openedOk())
        {
            lastProgress = { "error", 0.0f, {}, "Cannot create qualification log: " + separationLogFile.getFullPathName() };
            return false;
        }
        arguments.add("--qualification-telemetry");
        const auto launch = "timestamp=" + makeIsoTimestamp() + "\ncommand=" + arguments.joinIntoString(" | ") + "\n";
        separationLog->writeText(launch, false, false, "\n");
        separationLog->flush();
    }

    juce::Logger::writeToLog("StemSeparator: Starting worker for " + inputFile.getFullPathName());

    outputBuffer.clear();
    lastProgress = { "loading", 0.0f, {}, {} };

    childProcess = std::make_unique<OwnedChildProcess>();
    if (! childProcess->start(arguments, 3, OpenStudioAI::runtimeEnvironment()))
    {
        lastProgress = { "error", 0.0f, {}, "Failed to start Python process." };
        if (separationLog) { separationLog->writeText("launch_failed\n", false, false, "\n"); separationLog->flush(); }
        childProcess.reset();
        return false;
    }

    separationWorkerPid = childProcess->getProcessId();
    return true;
}

void StemSeparator::cleanupSeparationWorkspace()
{
    if (separationWorkerPid == 0 || (childProcess && ! childProcess->retirementConfirmed())) return;
    if (! AIStemWorkspace::cleanup(separationRequest.output, separationJobId, separationWorkerPid, ! separationOutputPublished)
        && separationLog)
        separationLog->writeText("Workspace cleanup was refused or incomplete for job " + separationJobId + "\n", false, false, "\n");
}

void StemSeparator::consumeSeparationLine()
{
    if (!separationLineOverflow)
    {
        const auto line = juce::String::fromUTF8(outputBuffer.data(), static_cast<int>(outputBuffer.size())).trim();
        if (line.startsWith("{"))
        {
            const auto json = juce::JSON::parse(line);
            if (json.isObject() && json.hasProperty("phase")) separationPhase = json["phase"].toString();
            lastProgress = parseJsonLine(line);
        }
    }
    outputBuffer.clear();
    separationLineOverflow = false;
}

void StemSeparator::consumeSeparationOutput(const char* bytes, int count)
{
    constexpr juce::int64 logLimit = 8 * 1024 * 1024;
    if (separationLog && separationLogBytes < logLimit)
    {
        const auto length = static_cast<size_t>(juce::jmin(static_cast<juce::int64>(count), logLimit - separationLogBytes));
        separationLog->write(bytes, length);
        separationLogBytes += static_cast<juce::int64>(length);
        if (separationLogBytes == logLimit)
            separationLog->writeText("\n[worker output log limit reached]\n", false, false, "\n");
    }
    for (int i = 0; i < count; ++i)
    {
        if (bytes[i] == '\n') consumeSeparationLine();
        else if (!separationLineOverflow)
        {
            if (outputBuffer.size() < 128 * 1024) outputBuffer += bytes[i];
            else { outputBuffer.clear(); separationLineOverflow = true; }
        }
    }
}

StemSeparator::SeparationProgress StemSeparator::pollProgress()
{
    if (! childProcess || separationExitHandled)
        return lastProgress;

    char buffer[4096];
    const bool exitedBeforeRead = !childProcess->isRunning();
    bool drained = false;
    // Bound work on the message thread even if a dependency floods stderr.
    for (int block = 0; block < 16; ++block)
    {
        auto bytesRead = childProcess->readProcessOutput(buffer, sizeof(buffer) - 1);
        if (bytesRead <= 0)
        {
            drained = true;
            break;
        }
        consumeSeparationOutput(buffer, bytesRead);
    }
    if (exitedBeforeRead && drained)
    {
        consumeSeparationLine(); // A final JSON/error line need not end in a newline.
        separationExitHandled = true;
        auto exitCode = childProcess->getExitCode();
        if (exitCode != 0 || (lastProgress.state != "done" && lastProgress.state != "error"))
        {
            lastProgress.state = "error";
            if (lastProgress.error.isEmpty())
                lastProgress.error = "Stem worker exited with code " + juce::String(exitCode)
                    + " (0x" + juce::String::toHexString(exitCode).toUpperCase() + ") during " + separationPhase + ".";
        }
        if (separationLog)
            separationLog->writeText("\nworker_exit=" + juce::String(exitCode) + " phase=" + separationPhase + "\n", false, false, "\n");
        if (lastProgress.state != "done") cleanupSeparationWorkspace();
        if (lastProgress.state == "error" && separationRecoveryCount == 0 && separationRequest.mode == "auto"
            && (lastProgress.backend == "cuda" || lastProgress.backend == "rocm" || lastProgress.backend == "mps")
            && lastProgress.diagnostics.getProperty("failureKind", "").toString() == "device_oom")
        {
            if (! childProcess->terminateAndWait())
            {
                lastProgress.error += " Failed worker retirement is still pending; no retry was started.";
                if (separationLog) lastProgress.error += " Diagnostics: " + separationLogFile.getFullPathName();
                return lastProgress;
            }
            const auto request = separationRequest;
            const auto priorLog = separationLogFile.getFullPathName();
            const auto priorFailure = lastProgress.error;
            if (separationLog) separationLog->flush();
            // The failed worker has exited and its output is drained. Launch
            // a new CPU process only after that retirement acknowledgement.
            const bool restarted = startSeparation(request.input, request.output, request.stems, "cpu-only", request.model, 30, request.memoryMode, request.performanceMode);
            separationRecoveryCount = 1;
            separationRecoveryReason = "GPU memory was exhausted. Retrying once on CPU with bounded output memory.";
            auto recovery = std::make_unique<juce::DynamicObject>();
            recovery->setProperty("attemptIndex", 1);
            recovery->setProperty("priorFailure", priorFailure);
            if (priorLog.isNotEmpty()) recovery->setProperty("priorDiagnostics", priorLog);
            if (! lastProgress.diagnostics.isObject()) lastProgress.diagnostics = juce::var(new juce::DynamicObject());
            lastProgress.diagnostics.getDynamicObject()->setProperty("recovery", juce::var(recovery.release()));
            lastProgress.fallbackReason = separationRecoveryReason;
            return restarted ? pollProgress() : lastProgress;
        }
    }
    if (separationLog && separationExitHandled && lastProgress.state == "error" && !lastProgress.error.contains("Diagnostics:"))
        lastProgress.error += " Diagnostics: " + separationLogFile.getFullPathName();
    if (separationLog) separationLog->flush();
    if (separationRecoveryReason.isNotEmpty()) lastProgress.fallbackReason = separationRecoveryReason;
    if (!separationExitHandled && (lastProgress.state == "done" || lastProgress.state == "error"))
    {
        auto pending = lastProgress;
        pending.state = "writing"; // Drain stderr and validate the exit before publishing a terminal result.
        return pending;
    }
    if (separationExitHandled && lastProgress.state == "done") separationOutputPublished = true;
    return lastProgress;
}

StemSeparator::SeparationProgress StemSeparator::parseJsonLine(const juce::String& line) const
{
    SeparationProgress result = lastProgress;

    auto json = juce::JSON::parse(line);
    if (! json.isObject())
        return result;

    if (json.hasProperty("state"))
        result.state = json["state"].toString();

    if (json.hasProperty("progress"))
        result.progress = static_cast<float>(static_cast<double>(json["progress"]));

    if (json.hasProperty("error"))
        result.error = json["error"].toString();
    if (json.hasProperty("backend"))
        result.backend = json["backend"].toString();
    if (json.hasProperty("accelerationMode"))
        result.accelerationMode = json["accelerationMode"].toString();
    if (json.hasProperty("threadCap"))
        result.threadCap = static_cast<int>(json["threadCap"]);
    if (json.hasProperty("fallbackReason"))
        result.fallbackReason = json["fallbackReason"].toString();
    if (! result.diagnostics.isObject()) result.diagnostics = juce::var(new juce::DynamicObject());
    for (const auto* key : { "phase", "executionDetails", "memoryPlan", "deviceReceipt", "telemetry", "failureKind", "performancePolicy" })
        if (json.hasProperty(key)) result.diagnostics.getDynamicObject()->setProperty(key, json[key]);

    if (json.hasProperty("stems"))
    {
        result.stemFiles = {};
        if (auto* stemsObj = json["stems"].getDynamicObject())
        {
            for (const auto& prop : stemsObj->getProperties())
                result.stemFiles.set(prop.name.toString(), prop.value.toString());
        }
    }

    return result;
}

bool StemSeparator::cancel()
{
    separationRecoveryCount = 1; // A pending OOM result must not restart work after cancellation.
    if (childProcess)
    {
        if (! childProcess->terminateAndWait())
        {
            lastProgress.state = "error";
            lastProgress.error = "The AI worker has not stopped yet. Wait and cancel again before starting another AI job.";
            return false;
        }
        juce::Logger::writeToLog("StemSeparator: Cancelled.");
    }
    cleanupSeparationWorkspace();
    childProcess.reset();
    if (separationLog) { separationLog->writeText("\nworker_closed_or_cancelled\n", false, false, "\n"); separationLog->flush(); }
    separationLog.reset();
    lastProgress = { "idle", 0.0f, {}, {} };
    outputBuffer.clear();
    return true;
}

void StemSeparator::cancelAiToolsInstall()
{
    aiToolsCancelRequested = true;
    aiToolsInstallMonitorStopRequested = true;

    {
        const juce::ScopedLock lock (aiToolsStatusLock);
        if (installProcess && installProcess->isRunning())
        {
            installProcess->kill();
            juce::Logger::writeToLog("StemSeparator: AI tools install cancelled.");
        }
        installProcess.reset();
        if (diffusersInstallProcess) diffusersInstallProcess->kill();
        diffusersInstallProcess.reset();
        installOutputBuffer.clear();
        installLogReadOffset = 0;
        installDiagnosticLines.clear();
        installCommandLine.clear();
        installRuntimePythonPath.clear();
        installRuntimeRootPath.clear();
        installRuntimeCandidate.clear();
        installBackendRequested.clear();
        installSessionId.clear();
        installLastObservedPhase.clear();
        installLaunchTimeMs = 0.0;
        installFirstOutputTimeMs = 0.0;
        installLastOutputTimeMs = 0.0;
        installLastHeartbeatTimeMs = 0.0;
        installLastStructuredStatusTimeMs = 0.0;
        installLastDownloadProgressTimeMs = 0.0;
        installLastBytesDownloaded = 0;
        installSawTerminalStatus = false;
        installFallbackAttempted = false;
        installOutputTimeoutLogged = false;
    }

    aiToolsInstallWorkInProgress = false;
    stopInstallMonitor();

    updateCachedAiToolsStatus ([] (AiToolsStatus& status)
    {
        status.state = "cancelled";
        status.progress = 0.0f;
        status.available = false;
        status.installInProgress = false;
        status.message = "AI tools installation was cancelled.";
        status.stepLabel = status.message;
        status.error.clear();
        status.errorCode.clear();
        status.statusWarning.clear();
        status.statusWarningCode.clear();
        status.lastPhase = "cancelled";
        status.terminalReason.clear();
        if (status.requiresExternalPython)
            status.helpUrl = kPythonHelpUrl;
        else
            status.helpUrl.clear();
    });
}

juce::var StemSeparator::resetAiTools()
{
   #if JUCE_MAC
    // Reset removes shared model folders. Exclude other app instances that
    // are currently validating those files or staging a model replacement.
    MacDiffusersRuntime::SetupLock setupLock;
    juce::String lockError, lockCode;
    if (!setupLock.acquire(getStableAudioRuntimeRoot(), lockError, lockCode))
    {
        auto blocked = std::make_unique<juce::DynamicObject>();
        blocked->setProperty("success", false);
        blocked->setProperty("error", lockError);
        blocked->setProperty("errorCode", lockCode);
        return juce::var(blocked.release());
    }
   #endif
    cancelAiToolsInstall();
    cancel();

    const auto runtimeRoot = getUserDataRoot().getChildFile("stem-runtime");
    const auto activeRuntimeRoot = getUserRuntimeRoot();
    const auto modelsDir = getUserModelsDir();
    const auto checkpointRoot = getMusicGenerationCheckpointRoot();
    const auto hubCacheDir = checkpointRoot.getParentDirectory().getChildFile(".hub-cache");
    const auto logFile = getAiToolsInstallLogFile();
    const auto downloadsDir = getAiRuntimeDownloadsDir();

    juce::StringArray deletedPaths;
    juce::StringArray failedPaths;

    const auto deletePath = [&] (const juce::File& path)
    {
        if (! path.exists())
            return;

        const auto deleted = path.isDirectory() ? path.deleteRecursively() : path.deleteFile();
        if (deleted)
            deletedPaths.add(path.getFullPathName());
        else
            failedPaths.add(path.getFullPathName());
    };

    deletePath(runtimeRoot);
    if (activeRuntimeRoot != runtimeRoot)
        deletePath(activeRuntimeRoot);
    for (const auto& candidate : getUserDataRoot().findChildFiles(
             juce::File::findDirectories, false, "stem-runtime-directml-*"))
        deletePath(candidate);
    deletePath(getUserDataRoot().getChildFile("stem-runtime-active.txt"));
    deletePath(getUserDataRoot().getChildFile("ai-runtime-maintenance.json"));
    deletePath(getUserDataRoot().getChildFile("ai-runtime-preference.json"));
    deletePath(modelsDir);
    deletePath(checkpointRoot);
    deletePath(hubCacheDir);
    deletePath(downloadsDir);
    const auto compilerRoot = getUserDataRoot().getChildFile("compiler-runtime");
    if (compilerRoot.isSymbolicLink()) failedPaths.add(compilerRoot.getFullPathName());
    else if (compilerRoot.isAChildOf(getUserDataRoot())) deletePath(compilerRoot);
    deletePath(logFile);

    const auto logsDir = logFile.getParentDirectory();
    if (logsDir.isDirectory() && logsDir.findChildFiles(juce::File::findFilesAndDirectories, false).isEmpty())
        logsDir.deleteRecursively();

    const auto checkpointParent = checkpointRoot.getParentDirectory();
    if (checkpointParent.isDirectory() && checkpointParent.findChildFiles(juce::File::findFilesAndDirectories, false).isEmpty())
        checkpointParent.deleteRecursively();

    {
        const juce::ScopedLock lock (aiToolsStatusLock);
        lastAiToolsStatus = buildInitialAiToolsStatus();
        initialStatusPrepared = true;
        automaticRuntimeCheckRequested = false;
        automaticRuntimeRepairActive = false;
        automaticRuntimeRepairAttempts = 0;
        runtimeMaintenance = juce::var();
    }

    scheduleStatusRefresh();

    auto result = std::make_unique<juce::DynamicObject>();
    const auto success = failedPaths.isEmpty();
    result->setProperty("success", success);
    result->setProperty(
        "message",
        success
            ? "AI tools files were removed. You can install from a clean state now."
            : "Some AI tools files could not be removed. Close any processes using them and retry.");
    if (! success)
        result->setProperty("error", "Failed to delete: " + failedPaths.joinIntoString(", "));
    result->setProperty("status", aiToolsStatusToVar(getCachedAiToolsStatusSnapshot()));

    juce::Array<juce::var> deletedVars;
    for (const auto& path : deletedPaths)
        deletedVars.add(path);
    result->setProperty("deletedPaths", juce::var(deletedVars));

    return juce::var(result.release());
}

bool StemSeparator::isRunning() const
{
    return childProcess && ! childProcess->retirementConfirmed();
}

juce::var StemSeparator::resultToJSON(const juce::StringPairArray& stemFiles, bool success,
                                      const juce::String& errorMsg)
{
    auto obj = std::make_unique<juce::DynamicObject>();
    obj->setProperty("success", success);

    if (errorMsg.isNotEmpty())
        obj->setProperty("error", errorMsg);

    juce::Array<juce::var> stems;
    for (const auto& key : stemFiles.getAllKeys())
    {
        auto stemObj = std::make_unique<juce::DynamicObject>();
        stemObj->setProperty("name", key);
        stemObj->setProperty("filePath", stemFiles[key]);
        stems.add(juce::var(stemObj.release()));
    }
    obj->setProperty("stems", stems);

    return juce::var(obj.release());
}
