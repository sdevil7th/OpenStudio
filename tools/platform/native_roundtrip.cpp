// Offline QA only. Link against the existing desktop Debug objects, never into the app.
#include "AudioEngine.h"
#include "AppPaths.h"
#include "ProjectMedia.h"
#include <iostream>
#include <stdexcept>
#include <unistd.h>

namespace {
using namespace juce;
constexpr auto path = "/Library/Audio/Plug-Ins/VST3/AmpliTube 5.vst3";

void require(bool ok, const char* step)
{
    if (!ok) throw std::runtime_error(step);
}

void save(const File& file, const var& data)
{
    require(!file.exists() && file.replaceWithText(JSON::toString(data)), "new QA file");
}

#include "native_voices.inc"

void run(const File& root, const String& mode)
{
    const auto home = File::getSpecialLocation(File::userHomeDirectory);
    const auto work = mode.endsWith("prepare") ? root : root.getParentDirectory();
    require(root.isDirectory() && work.getChildFile("home") == home
            && AppPaths::pluginSettings().isAChildOf(home) && AppPaths::documents().isAChildOf(home)
            && AppPaths::diagnostics().isAChildOf(home), "isolated settings");
    AudioEngine engine(AudioEngine::DeviceStartup::offline);
    const auto offline = [&] { return engine.getDeviceManager().getCurrentAudioDevice() == nullptr; };
    require(offline(), "audio device unexpectedly open");
    if (mode == "phone-mix")
    {
        const auto file = root.getChildFile("OpenStudio-reference.osproj");
        require(file.existsAsFile() && file.getSize() < 1048576, "reference descriptor");
        auto data = JSON::parse(ProjectMedia::resolveRelativePaths(file.loadFileAsString(), file));
        require(data["tracks"].size() == 2 && (double) data["masterVolume"] == 1.0
                && !(bool) data["isMasterMuted"] && !(bool) data["masterMono"], "dry master");
        for (int i = 0; i < 2; ++i)
        {
            auto track = data["tracks"][i];
            const auto id = track["id"].toString();
            require(!id.isEmpty() && engine.addTrack(id, "audio") == id
                    && (bool) track["muted"] == (i == 1) && !(bool) track["soloed"], "reference and muted edit track");
            engine.setTrackVolume(id, (float) track["volumeDB"]);
            engine.setTrackPan(id, (float) track["pan"]);
            engine.setTrackMute(id, (bool) track["muted"]);
            const auto count = track["clips"].size();
            require(count == 1 || (i == 1 && count == 2), "continuous or split fixture");
            for (int j = 0; j < count; ++j)
            {
                const auto clip = track["clips"][j];
                const File source(clip["filePath"].toString());
                require(source.existsAsFile() && source.isAChildOf(root) && source.hasFileExtension("wav"), "reference media");
                require(engine.addPlaybackClip(id, source.getFullPathName(), (double) clip["startTime"],
                                               (double) clip["duration"], (double) clip["offset"],
                                               (double) clip["volumeDB"], (double) clip["fadeIn"], (double) clip["fadeOut"],
                                               clip["id"].toString()), "schedule phone print");
            }
        }
        const auto dest = root.getChildFile("recalled.wav");
        require(!dest.exists() && engine.renderProject("master", 0, 2, dest.getFullPathName(), "wav", 48000, 32, 2,
                                                        false, false, 0.0), "render reference");
        auto reference = data["tracks"][0];
        engine.setTrackVolume(reference["id"].toString(), -6.0f);
        reference.getDynamicObject()->setProperty("volumeDB", -6.0);
        reference.getDynamicObject()->setProperty("volume", Decibels::decibelsToGain(-6.0));
        data.getDynamicObject()->setProperty("savedAt", 123456);
        data.getDynamicObject()->setProperty("tempo", 131.5);
        const auto copy = ProjectMedia::collect(JSON::toString(data), file, root, "Edited", 16 * 1024 * 1024, false);
        require((bool) copy["success"], "collect edited project");
        const File descriptor(copy["projectPath"].toString());
        require(descriptor.isAChildOf(root) && descriptor.existsAsFile(), "collected file");
        const auto output = descriptor.getSiblingFile("StudioMix-" + data["projectPersistentId"].toString() + "-123456.wav");
        require(!output.exists() && engine.renderProject("master", 0, 2, output.getFullPathName(), "wav", 48000, 32, 2,
                                                         false, true, 3000), "render edited print");
        require(offline(), "phone mix opened hardware");
        return;
    }
    if (mode == "backup-muted" || mode == "backup-enabled" || mode == "backup-reopened")
    {
        // The desktop frontend omits muted audio clips from publication.
        // Replay its actual bridge calls on an isolated dry backup track.
        const auto file = root.getChildFile("transfer.osproj");
        const auto plan = root.getChildFile(mode + ".json");
        require(file.existsAsFile() && file.getSize() < 1048576 && plan.existsAsFile()
                && plan.getSize() < 4096, "bounded backup input");
        const auto data = JSON::parse(ProjectMedia::resolveRelativePaths(file.loadFileAsString(), file));
        const auto commands = JSON::parse(plan.loadFileAsString());
        const auto track = data["tracks"][1];
        const auto clip = track["clips"][0];
        const String id = "backup";
        require(track["id"].toString() == id && ! (bool) track["muted"] && track["clips"].size() == 1
                && (bool) clip["muted"] && engine.addTrack(id, "audio") == id, "muted backup clip");
        require(commands.isArray() && commands.size() == (mode == "backup-muted" ? 0 : 1), "backup publication");
        if (commands.size() == 1)
        {
            const auto item = commands[0];
            const File source(clip["filePath"].toString());
            require(item["trackId"].toString() == id && item["clipId"].toString() == clip["id"].toString()
                    && source.isAChildOf(root) && source.existsAsFile() && source.hasFileExtension("wav")
                    && source.getRelativePathFrom(root) == item["filePath"].toString(), "backup identity");
            require(engine.addPlaybackClip(id, source.getFullPathName(), (double) item["startTime"],
                                           (double) item["duration"], (double) item["offset"],
                                           (double) item["volumeDB"], (double) item["fadeIn"], (double) item["fadeOut"],
                                           item["clipId"].toString()), "publish backup");
        }
        const auto dest = root.getChildFile(mode + ".wav");
        require(!dest.exists() && engine.renderProject("master", 0, 1, dest.getFullPathName(), "wav", 48000, 24, 2,
                                                        false, false, 0.0), "backup render");
        require(offline(), "backup opened hardware");
        return;
    }
    if (mode == "offsets" || mode == "continuous")
    {
        const auto file = root.getChildFile("OpenStudio-arrangement.osproj");
        require(file.existsAsFile() && file.getSize() < 1048576, "arrangement descriptor");
        const auto data = JSON::parse(ProjectMedia::resolveRelativePaths(file.loadFileAsString(), file));
        const auto track = data["tracks"][0];
        const auto id = track["id"].toString();
        require(id.isNotEmpty() && track["clips"].size() == 2
                && engine.addTrack(id, "audio") == id, "split track");
        const auto continuous = mode == "continuous";
        for (int i = 0; i < (continuous ? 1 : 2); ++i)
        {
            const auto clip = track["clips"][i];
            const File source(clip["filePath"].toString());
            require(source.existsAsFile() && source.isAChildOf(root) && source.hasFileExtension("wav"),
                    "resolve arrangement source");
            require(engine.addPlaybackClip(id, source.getFullPathName(), (double) clip["startTime"],
                                           continuous ? 2.0 : (double) clip["duration"], (double) clip["offset"],
                                           (double) clip["volumeDB"], (double) clip["fadeIn"], (double) clip["fadeOut"],
                                           clip["id"].toString()), "schedule arrangement clip");
        }
        const auto dest = root.getChildFile(mode + ".wav");
        require(!dest.exists() && engine.renderProject("master", 0, 2, dest.getFullPathName(), "wav", 48000, 24, 2,
                                                        false, false, 0.0), "render arrangement");
        require(offline(), "arrangement check opened hardware");
        return;
    }
    if (mode.startsWith("voice-")) return voiceRoundTrip(engine, root, mode);
    const String id = "amp";
    require(engine.addTrack(id, "audio") == id, "create audio track");
    require(engine.addTrackFX(id, path, false), "instantiate installed VST3");
    if (mode == "prepare")
    {
        const auto params = engine.getPluginParameters(id, 0, false);
        require(params.size() > 0, "exposed parameters");
        save(root.getChildFile("defaults.json"), params);
        for (const auto& param : *params.getArray())
        {
            if ((bool) param["discrete"] || param["name"].toString().containsIgnoreCase("bypass")) continue;
            const auto before = (float) param["value"];
            require(engine.setPluginParameter(id, 0, false, (int) param["index"], before > 0.4f ? 0.32f : 0.48f),
                    "change a continuous control");
            break;
        }
        const auto state = engine.getPluginState(id, 0, false);
        require(state.isNotEmpty(), "serialize vendor state");
        auto project = JSON::parse(R"({"version":"1.2.0","tempo":120,"timeSignature":{"numerator":4,"denominator":4},
          "mediaPathMode":"project-relative-v1","tracks":[{"id":"amp","name":"VST3 QA","type":"audio","clips":[],
          "midiClips":[],"trackFXBypassed":[false],"trackFXPaths":[],"trackFXStates":[]}]})");
        project["tracks"][0]["trackFXPaths"].getArray()->add(path);
        project["tracks"][0]["trackFXStates"].getArray()->add(state);
        save(root.getChildFile("settings.json"), engine.getPluginParameters(id, 0, false));
        save(root.getChildFile("template.osproj"), project);
        std::cout << "Saved " << state.length() << " state characters, " << params.size() << " parameters\n";
        return;
    }
    require(mode == "recall" || mode == "reopen", "invalid mode");
    const auto file = root.getChildFile(mode + ".osproj");
    require(file.existsAsFile() && file.getSize() < 8388608, "descriptor");
    auto data = JSON::parse(file.loadFileAsString());
    const auto resolved = JSON::parse(ProjectMedia::resolveRelativePaths(file.loadFileAsString(), file));
    const auto track = resolved["tracks"][0];
    require(track["id"].toString() == id && track["trackFXPaths"][0].toString() == path
            && track["clips"].size() == 1 && !((bool) track["trackFXBypassed"][0]), "track and insert");
    require(engine.setPluginState(id, 0, false, track["trackFXStates"][0].toString()), "restore FX");
    const auto clip = track["clips"][0];
    File wave(clip["filePath"].toString());
    require(wave.existsAsFile() && wave.isAChildOf(root) && wave.hasFileExtension("wav"), "resolve returned audio");
    require(engine.addPlaybackClip(id, wave.getFullPathName(), (double) clip["startTime"], (double) clip["duration"],
                                  (double) clip["offset"], (double) clip["volumeDB"], (double) clip["fadeIn"],
                                  (double) clip["fadeOut"], clip["id"].toString()), "schedule clip");
    save(root.getChildFile(mode + ".json"), engine.getPluginParameters(id, 0, false));
    for (const auto bypass : {false, true})
    {
        engine.bypassTrackFX(id, 0, bypass);
        const auto dest = root.getChildFile(mode + (bypass ? "-bypass.wav" : "-active.wav"));
        require(!dest.exists() && engine.renderProject("master", 0, 1, dest.getFullPathName(), "wav", 48000, 24, 2,
                                                        false, false, 0.0), "native render");
    }
    engine.bypassTrackFX(id, 0, false);
    require(offline(), "offline render opened hardware");
    if (mode == "recall")
    {
        const auto saved = engine.getPluginState(id, 0, false);
        require(saved.isNotEmpty(), "re-save state");
        data["tracks"][0]["trackFXStates"].getArray()->set(0, saved);
        save(root.getChildFile("reopen.osproj"), data);
    }
}
}

int main(int argc, char** argv)
{
    if (argc > 1 && std::string(argv[1]) == "--plugin-scan-probe-headless")
    {
        // Preserve OpenStudio's out-of-process scanner and native timeout.
        auto* app = std::getenv("OPENSTUDIO_QA_DEBUG_EXE");
        if (!app) return 2;
        argv[0] = app;
        execv(app, argv);
        return 2;
    }
    if (argc != 3) return 2;
    try
    {
        juce::ScopedJuceInitialiser_GUI runtime;
        run(juce::File(argv[1]), argv[2]);
        return 0;
    }
    catch (const std::exception& e)
    {
        std::cerr << "Native round trip failed at " << e.what() << std::endl;
        return 1;
    }
}
