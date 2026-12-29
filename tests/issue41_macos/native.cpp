// Driver for the isolated macOS installer test. No GUI, audio device or inference.
#include "StemSeparator.h"
#include "AITrackEngine.h"
#include <iostream>

class AIQualificationHarness
{
    static void emit(const char* event, const juce::var& data)
    {
        std::cout << event << " " << juce::JSON::toString(data, true) << std::endl;
    }

    static bool awaitRefresh(StemSeparator& installer)
    {
        installer.refreshAiToolsStatus();
        const auto until = juce::Time::getMillisecondCounterHiRes() + 120000.0;
        while (juce::Time::getMillisecondCounterHiRes() < until)
        {
            {
                const juce::ScopedLock lock(installer.aiToolsStatusLock);
                if (!installer.statusRefreshInFlight) return true;
            }
            juce::Thread::sleep(25);
        }
        return false;
    }

public:
    static int run(const juce::File& profile, const juce::String& model, const juce::String& action)
    {
        StemSeparator installer;
        AITrackEngine engine;
        installer.qualificationDataRoot = profile;
        engine.qualificationDataRoot = profile;
        if (installer.getUserDataRoot() != profile || engine.getUserDataRoot() != profile
            || installer.findInstallerScript().getSiblingFile("prepare_diffusers_audio.py")
                != juce::File::getCurrentWorkingDirectory().getChildFile("scripts/prepare_diffusers_audio.py"))
            return 2;

        const auto snapshot = [&] (const char* event)
        {
            auto info = std::make_unique<juce::DynamicObject>();
            const auto status = installer.getAiToolsStatus();
            info->setProperty("model", status["musicModels"][juce::Identifier(model)]);
            info->setProperty("runtimeReady", installer.hasStableAudioRuntime());
            info->setProperty("python", installer.findStableAudioPython().getFullPathName());
            info->setProperty("engine", (model == "minimax-music-3" ? engine.findMiniMaxPython()
                                                                     : engine.findStableAudioPython()).getFullPathName());
            emit(event, juce::var(info.release()));
        };

        if (!awaitRefresh(installer)) return 3;
        snapshot("before");
        if (action == "inspect") return 0;
        if (action == "preflight")
        {
            const auto workflow = model == "minimax-music-3" ? "lyrics-style" : "text-to-audio";
            emit("preflight", engine.getGenerationPreflight(model, workflow,
                R"({"duration":10,"modelVariant":"original","generationOptimization":"standard"})", [] { return false; }));
            // Wait for the real persistent process and its script-version handshake.
            // No generation command is sent to the worker.
            const auto python = model == "minimax-music-3" ? engine.findMiniMaxPython() : engine.findStableAudioPython();
            const auto ready = python.existsAsFile()
                && engine.ensureWorkerAvailable(python, engine.findStableAudioScript(), model, "standard");
            {
                const juce::ScopedLock lock(engine.lock_);
                emit("worker", ready ? engine.workerPython_.getFullPathName() : engine.currentProgress_.error);
            }
            emit("retired", engine.releaseIdleWorker() && !engine.hasIdleWorker());
            return 0;
        }

        auto options = std::make_unique<juce::DynamicObject>();
        options->setProperty("modelId", model);
        options->setProperty("modelVariant", "original");
        options->setProperty("selectedFeatures", juce::Array<juce::var> { "audioGeneration" });
        options->setProperty("requestedFeature", "audioGeneration");
        options->setProperty("userConfirmedDownload", action != "unconfirmed");
        if (action == "repair" || action == "cancel" || action == "unconfirmed")
            options->setProperty("runtimeOnly", true);
        else if (action == "download" || action == "import")
            options->setProperty("stableAudioLicenseAccepted", true);
        else if (action != "unlicensed")
            return 4;
        if (action == "import")
            options->setProperty("stableAudioModelPath", profile.getChildFile("source").getFullPathName());
        const auto started = installer.installAiTools(juce::JSON::toString(juce::var(options.release())));
        emit("started", started.getProperty("started", false));
        if (!static_cast<bool>(started["started"]))
        {
            emit("rejected", started["error"]);
            return 0;
        }
        const auto until = juce::Time::getMillisecondCounterHiRes() + 1200000.0;
        juce::String step;
        bool cancelled = false;
        while (installer.installWorkerActive.load())
        {
            const auto progress = installer.getCachedAiToolsStatusSnapshot();
            if (step != progress.stepLabel)
            {
                step = progress.stepLabel;
                emit("step", step);
            }
            if (action == "cancel" && !cancelled)
            {
                bool installing = false;
                {
                    const juce::ScopedLock lock(installer.aiToolsStatusLock);
                    installing = installer.installCommandLine.contains("install-downloader")
                        || installer.installCommandLine.contains("install-stack");
                }
                if (installing)
                {
                    installer.cancelAiToolsInstall();
                    cancelled = true;
                }
            }
            if (juce::Time::getMillisecondCounterHiRes() > until)
            {
                installer.cancelAiToolsInstall();
                return 5;
            }
            juce::Thread::sleep(20);
        }
        const auto final = installer.getCachedAiToolsStatusSnapshot();
        emit("state", final.state);
        emit("code", final.errorCode);
        emit("error", final.error);
        snapshot("after");
        return 0;
    }
};

int main(int argc, char** argv)
{
    if (argc != 4) return 1;
    const juce::String name(argv[1]), id(argv[2]);
    const auto directory = juce::File::getCurrentWorkingDirectory();
    const auto root = directory.getParentDirectory();
    if (root.getFullPathName() != juce::SystemStats::getEnvironmentVariable("OPENSTUDIO_ISSUE41_ROOT", {})
        || !root.getFileName().startsWith("openstudio-issue41.")
        || (directory.getFileName() != "baseline" && directory.getFileName() != "candidate")
        || name.trim().isEmpty() || !name.containsOnly("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 -")
        || (id != "minimax-music-3" && id != "stable-audio-3-medium"))
        return 1;
    const auto profile = root.getChildFile(name).getChildFile("OpenStudio");
    const auto marker = profile.getChildFile(".qualification");
    if (profile.getParentDirectory().isSymbolicLink() || profile.isSymbolicLink()
        || marker.isSymbolicLink() || !marker.existsAsFile() || marker.getSize() != 8
        || marker.loadFileAsString() != "isolated")
        return 1;
    return AIQualificationHarness::run(profile, id, argv[3]);
}
