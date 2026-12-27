#include "ProductionTools.h"
#include "SessionExchange.h"
#include "AudioEngine.h"
#include "ProductionDataRoot.h"
#include "RuntimeLocation.h"
#include "OwnedChildProcess.h"
#include "AudioFileConversion.h"
#include "JsonEnvelope.h"
#include "AIManagedRuntime.h"
#include "AIRuntimeSession.h"
#include <algorithm>
#include <cmath>
#include <map>
#include <stdexcept>
#include <filesystem>
#if JUCE_WINDOWS
 #include <windows.h>
#elif JUCE_LINUX
 #include <sys/syscall.h>
 #include <fcntl.h>
 #include <unistd.h>
#elif JUCE_MAC
 #include <stdio.h>
#endif

namespace
{
juce::var object() { return juce::var(new juce::DynamicObject()); }
void put(juce::var& value, const char* key, const juce::var& field) { value.getDynamicObject()->setProperty(key, field); }
[[noreturn]] void fail(const juce::String& message) { throw std::runtime_error(message.toStdString()); }
bool usesSpeechModel(const juce::var& input)
{
    const auto usesModelVoice = [](const juce::var& options) {
        return options.getProperty("provider", "windows-local").toString() != "windows-local";
    };
    const auto mode = input["mode"].toString();
    if (mode == "speechSynthesize") return usesModelVoice(input);
    if (mode == "speechBatchRun")
        if (const auto* entries = input["entries"].getArray())
            return std::any_of(entries->begin(), entries->end(), [&](const auto& entry) { return usesModelVoice(entry["options"]); });
    return juce::StringArray { "hubModelSetup", "hubModelRun", "speechCloneSetup", "speechCloneUninstall", "speechDesignSetup", "speechVoiceDesign",
        "speechCloneAsrSetup", "speechCloneTranscribe", "cueTranslationSetup", "cueTranslate",
        "dialogueAlignWords", "pictureDialogueDraft" }.contains(mode);
}
double numeric(const juce::var& value, double minimum, double maximum)
{
    if (!(value.isInt() || value.isInt64() || value.isDouble())) fail("Invalid interchange numeric field.");
    const double number = static_cast<double>(value);
    if (!std::isfinite(number) || number < minimum || number > maximum) fail("Interchange timing or size exceeds the supported range.");
    return number;
}
juce::File script()
{
    // CMake stages the adapter together with the pinned vendor manifest.
    // A missing package must not fall through to a different checkout.
    auto root = OpenStudioRuntime::executableFile().getParentDirectory();
   #if JUCE_MAC
    root = root.getSiblingFile("Resources");
   #endif
    return root.getChildFile("scripts/session_interchange.py");
}

juce::StringArray interpreterDirectories(const juce::String& path)
{
    juce::StringArray result, entries;
   #if JUCE_WINDOWS
    constexpr bool ignoreCase = true;
    entries.addTokens(path, ";", "\"");
   #else
    constexpr bool ignoreCase = false;
    // FileSearchPath splits on semicolons on every platform.
    entries.addTokens(path, ":", "");
   #endif
    for (auto entry : entries) {
       #if JUCE_WINDOWS
        entry = entry.trim().unquoted();
        if (entry.containsIgnoreCase("WindowsApps")) continue;
       #else
        if (!entry.startsWithChar('/')) continue;
       #endif
        if (juce::File::isAbsolutePath(entry)) result.addIfNotAlreadyThere(entry, ignoreCase);
    }
    return result;
}

juce::StringPairArray pythonEnvironment()
{
    juce::StringPairArray settings;
    settings.set("PYTHON_MANAGER_AUTOMATIC_INSTALL", "false");
    settings.set("PYLAUNCHER_ALLOW_INSTALL", "");
    settings.set("PYLAUNCHER_ALWAYS_INSTALL", "");
    return settings;
}

juce::File python(const std::atomic<bool>& cancelled, bool stockSpeech = false)
{
    const auto data = juce::File::getSpecialLocation(juce::File::userApplicationDataDirectory);
    juce::Array<juce::File> candidates;
    const auto managed = AIManagedRuntime::getActiveStemRuntimeRoot(AIRuntimeMaintenance::dataRoot());
    for (const auto* relative : { "python.exe", "python/python.exe", "Scripts/python.exe", "python3", "python/bin/python3", "bin/python3", "bin/python" }) candidates.add(managed.getChildFile(relative));
    for (const auto* relative : { "OpenStudio/python/python.exe", "OpenStudio/ai-runtime/python.exe", "OpenStudio/ai-runtime/bin/python3" }) candidates.add(data.getChildFile(relative));
    for (const auto& path : interpreterDirectories(juce::SystemStats::getEnvironmentVariable("PATH", {}))) {
       #if JUCE_WINDOWS
        for (const auto* name : { "python.exe", "python3.exe" }) candidates.add(juce::File(path).getChildFile(name));
       #else
        candidates.add(juce::File(path).getChildFile("python3"));
       #endif
    }

    if (stockSpeech)
    {
       #if JUCE_MAC
        for (const auto* bin : { "/opt/homebrew/bin/python3", "/usr/local/bin/python3" })
            candidates.addIfNotAlreadyThere(juce::File(bin));
       #elif JUCE_WINDOWS
        const auto local = juce::SystemStats::getEnvironmentVariable("LOCALAPPDATA", {});
        if (juce::File::isAbsolutePath(local))
            for (const auto* version : { "313", "312", "311", "310", "314" })
                candidates.addIfNotAlreadyThere(juce::File(local).getChildFile("Programs/Python/Python" + juce::String(version) + "/python.exe"));
       #endif
    }

    // Only probe versions here. Never retry an actual read/write request
    // with a second interpreter after an adapter failure.
    const auto deadline = juce::Time::getMillisecondCounterHiRes() + 10000.0;
    for (const auto& file : candidates) {
        if (cancelled.load()) fail("Interchange cancelled.");
        if (juce::Time::getMillisecondCounterHiRes() >= deadline) break;
        if (!file.existsAsFile()) continue;
        OwnedChildProcess probe;
        if (!probe.start({ file.getFullPathName(), "-I", "-B", "-S", "-c",
                           stockSpeech ? "import sys,ctypes,wave,ssl,zipfile;sys.exit(17 if sys.version_info >= (3,10) and sys.maxsize>2**32 else 1)"
                                       : "import sys;sys.exit(17 if sys.version_info >= (3,10) else 1)" }, 0, pythonEnvironment())) continue;
        const auto until = juce::jmin(deadline, juce::Time::getMillisecondCounterHiRes() + 3000.0);
        while (!cancelled.load() && probe.isRunning() && juce::Time::getMillisecondCounterHiRes() < until)
            juce::Thread::sleep(10);
        if (!probe.retirementConfirmed() && !probe.terminateAndWait())
            fail("Could not stop the AAF Python version check.");
        if (cancelled.load()) fail("Interchange cancelled.");
        if (probe.getExitCode() == 17) return file;
    }
    return {};
}
bool publishDirectory(const juce::File& from, const juce::File& to)
{
   #if JUCE_WINDOWS
    return MoveFileW(from.getFullPathName().toWideCharPointer(), to.getFullPathName().toWideCharPointer()) != 0;
   #elif JUCE_LINUX
    return syscall(SYS_renameat2, AT_FDCWD, from.getFullPathName().toRawUTF8(), AT_FDCWD, to.getFullPathName().toRawUTF8(), 1u) == 0;
   #elif JUCE_MAC
    return renamex_np(from.getFullPathName().toRawUTF8(), to.getFullPathName().toRawUTF8(), RENAME_EXCL) == 0;
   #else
    juce::ignoreUnused(from, to); return false;
   #endif
}
bool createExclusive(const juce::File& directory)
{
    std::error_code error;
   #if JUCE_WINDOWS
    const std::filesystem::path path(directory.getFullPathName().toWideCharPointer());
   #else
    const std::filesystem::path path(directory.getFullPathName().toStdString());
   #endif
    return std::filesystem::create_directory(path, error) && !error;
}
float fade(float t, int shape)
{
    t = juce::jlimit(0.0f, 1.0f, t);
    switch (shape) {
        case 1: return std::sqrt(t);
        case 2: return t * t * (3.0f - 2.0f * t);
        case 3: return std::log10(1.0f + 9.0f * t);
        case 4: return (std::exp(3.0f * t) - 1.0f) / (std::exp(3.0f) - 1.0f);
        default: return t;
    }
}
}

juce::File SessionExchange::stockInterpreter(const std::atomic<bool>& cancelled)
{
    return python(cancelled, true);
}

SessionExchange::~SessionExchange() { cancelled.store(true); if (worker.joinable()) worker.join(); }
void SessionExchange::update(const juce::String& phase, double fraction)
{
    const std::lock_guard<std::mutex> guard(mutex);
    put(progress, "phase", phase); put(progress, "progress", fraction);
}
juce::var SessionExchange::request(const juce::String& action, const juce::var& options, const ProductionTools::AudioRender& render)
{
    if (action == "status") {
        const std::lock_guard<std::mutex> guard(mutex);
        const auto requested = options["requestId"].toString();
        if (requested.isEmpty() || progress["requestId"].toString() == requested)
            return progress.isObject() ? progress.clone() : juce::JSON::parse(R"({"state":"idle"})");
        for (const auto& terminal : terminalReplies)
            if (terminal["requestId"].toString() == requested) return terminal.clone();
        auto missing = object(); put(missing, "requestId", requested); put(missing, "state", "error");
        put(missing, "error", "This task has no retained result. Check its destination before repeating it; the last 16 completed tasks are retained until app exit.");
        return missing;
    }
    if (action == "cancel") {
        const std::lock_guard<std::mutex> guard(mutex);
        if (options["requestId"].toString() != jobId || !running.load()) return false;
        cancelled.store(true); return true;
    }
    if (action != "start" || !options.isObject()) return false;
    auto reply = object();
    {
        const std::lock_guard<std::mutex> guard(mutex);
        const auto requested = options["requestId"].toString();
        if (requested.isNotEmpty()) {
            // Retrying an accepted identity must not execute an export twice.
            bool known = progress["requestId"].toString() == requested;
            for (const auto& terminal : terminalReplies) known = known || terminal["requestId"].toString() == requested;
            if (known) { put(reply, "started", true); put(reply, "requestId", requested); return reply; }
        }
    }
    if (running.load()) { put(reply, "started", false); put(reply, "error", "An interchange worker is still running or stopping."); return reply; }
    if (worker.joinable()) worker.join();
    const auto text = juce::JSON::toString(options);
    if (!hasBoundedJsonEnvelope(text, 32 * 1024 * 1024)) { put(reply, "started", false); put(reply, "error", "Interchange request exceeds its bounds."); return reply; }
    const auto requestedId = options["requestId"].toString();
    if (requestedId.isNotEmpty() && (requestedId.length() > 64 || !requestedId.containsOnly("0123456789abcdef-"))) { put(reply, "started", false); put(reply, "error", "Invalid interchange request identity."); return reply; }
    jobId = requestedId.isEmpty() ? juce::Uuid().toString() : requestedId; cancelled.store(false); running.store(true);
    { const std::lock_guard<std::mutex> guard(mutex); progress = object(); put(progress, "requestId", jobId); put(progress, "state", "running"); put(progress, "phase", "Preparing interchange"); put(progress, "progress", 0.0); }
    const auto input = options.clone();
    worker = std::thread([this, input, render] {
    const auto workspace = OpenStudioProductionData::directory("Interchange").getChildFile(jobId);
        juce::var result;
        juce::String error;
        bool ownsWorkspace = false;
        try {
            if (workspace.getParentDirectory().createDirectory().failed() || !createExclusive(workspace)) fail("Cannot create an owned interchange workspace.");
            ownsWorkspace = true;
            const auto mode = input["mode"].toString();
            if (juce::StringArray { "hubModelSetup", "hubModelRun", "pictureDialogueDraft", "dubPreview", "dialogueSplitMicrophones", "dialogueAlignWords", "cueTranslationSetup", "cueTranslate", "speechDesignSetup", "speechVoiceDesign", "speechBatchRun", "speechCloneAsrSetup", "speechCloneTranscribe", "videoExport", "linkedVideoImport", "speechStockSetup", "speechSynthesize", "speechFit", "speechRepair", "speechCloneSetup", "speechCloneUninstall", "versionCreate", "textRead", "textWrite", "scoreRead", "videoProbe", "videoFrame", "deliveryAnalyze" }.contains(mode))
            {
                update(mode == "hubModelSetup" ? "Preparing model setup" : mode == "hubModelRun" ? "Running local model" : mode == "pictureDialogueDraft" ? "Transcribing linked picture audio" : mode == "dialogueSplitMicrophones" ? "Preparing isolated microphone takes" : mode == "dialogueAlignWords" ? "Aligning the saved script to its take" : mode == "cueTranslationSetup" ? "Setting up English to Spanish translation" : mode == "cueTranslate" ? "Translating the saved cue locally" : mode == "speechVoiceDesign" ? "Designing an original voice sample" : mode == "speechDesignSetup" ? "Setting up optional voice design" : mode == "speechBatchRun" ? "Generating retained speech cue batch" : mode == "speechCloneTranscribe" ? "Transcribing reference locally" : mode == "speechCloneAsrSetup" ? "Setting up local reference transcription" : mode == "speechRepair" ? "Replacing the selected sentence" : mode == "speechFit" ? "Fitting a retained speech alternative" : mode == "speechCloneUninstall" ? "Removing the selected speech pack" : mode == "speechCloneSetup" ? "Setting up the pinned local cloning model" : mode == "speechStockSetup" ? "Installing offline stock voices" : mode == "speechSynthesize" ? "Generating speech with the selected local voice" : mode == "versionCreate" ? "Saving named project version" : mode == "deliveryAnalyze" ? "Measuring complete audio file" : mode == "videoProbe" ? "Inspecting video reference" : mode == "scoreRead" ? "Reading score" : "Reading/writing exchange file", 0.0);
                const auto execute = [&] {
                    if (cancelled.load()) fail("Task cancelled.");
                    return ProductionTools::run(mode, input, workspace, cancelled, render, [this](const juce::String& phase, double fraction) { update(phase, fraction); });
                };
                if (usesSpeechModel(input))
                {
                    if (audio == nullptr) fail("AI model resource coordination is unavailable.");
                    result = audio->runSpeechModelJob(execute);
                }
                else result = execute();
            }
            else if (mode == "export") result = exportAAF(input, workspace);
            else {
                auto task = input.clone(); put(task, "action", mode == "probe" ? "probe" : "readAAF");
                put(task, "workspace", workspace.getChildFile("media").getFullPathName());
                if (mode != "probe" && mode != "import") fail("Unknown interchange mode.");
                result = helper(task, workspace);
            }
            if (!static_cast<bool>(result["success"])) fail(result["error"].toString());
        } catch (const std::exception& exception) { error = juce::String::fromUTF8(exception.what()); }
        const bool published = result.isObject() && (result["directory"].toString().isNotEmpty() || static_cast<bool>(result["published"])) && static_cast<bool>(result["success"]);
        // Commit retention of the imported media and its terminal reply
        // together. Cancellation must not strand an unpublished import.
        std::unique_lock<std::mutex> guard(mutex);
        if (ownsWorkspace && (input["mode"].toString() != "import" || error.isNotEmpty() || cancelled.load())) {
            guard.unlock();
            if (workspace.getFileName() == jobId && !workspace.isSymbolicLink()) workspace.deleteRecursively();
            guard.lock();
        }
        put(progress, "state", cancelled.load() && !published ? "cancelled" : error.isNotEmpty() ? "error" : "done");
        put(progress, "error", error); put(progress, "result", result); put(progress, "progress", error.isEmpty() ? 1.0 : 0.0);
        terminalReplies.push_back(progress.clone());
        while (terminalReplies.size() > 16) terminalReplies.pop_front();
        running.store(false);
    });
    put(reply, "started", true); put(reply, "requestId", jobId); return reply;
}
juce::var SessionExchange::helper(juce::var options, const juce::File& workspace)
{
    const auto adapter = script();
    if (!adapter.existsAsFile() || adapter.isSymbolicLink()) fail("The bundled AAF adapter is missing or linked. Repair the app's scripts.");
    const auto interpreter = python(cancelled);
    if (!interpreter.existsAsFile()) fail("AAF interchange needs Python 3.10 or newer. Check the app's PATH or its managed Python runtime. AI models are not required.");
    const auto requestFile = workspace.getChildFile("request.json"), response = workspace.getChildFile("response.json");
    response.deleteFile();
    if (!requestFile.replaceWithText(juce::JSON::toString(options))) fail("Cannot write the interchange request.");
    OwnedChildProcess process;
    if (cancelled.load()) fail("Interchange cancelled.");
    if (!process.start({ interpreter.getFullPathName(), "-I", "-B", "-S", adapter.getFullPathName(), requestFile.getFullPathName(), response.getFullPathName() },
                       juce::ChildProcess::wantStdOut | juce::ChildProcess::wantStdErr, pythonEnvironment())) fail("Could not start the AAF adapter.");
    const auto started = juce::Time::getMillisecondCounterHiRes();
    juce::String diagnostics;
    bool timedOut = false;
    while (process.isRunning()) {
        char bytes[4096]; const int count = process.readProcessOutput(bytes, sizeof(bytes));
        if (count > 0 && diagnostics.length() < 8192) diagnostics += juce::String::fromUTF8(bytes, count);
        timedOut = juce::Time::getMillisecondCounterHiRes() - started > 10 * 60 * 1000;
        if (cancelled.load() || timedOut) {
            update("Stopping interchange worker", 0.0);
            if (process.terminateAndWait(2000)) break;
        }
        juce::Thread::sleep(20);
    }
    if (cancelled.load()) fail("Interchange cancelled.");
    if (timedOut) fail("The AAF adapter exceeded its time limit.");
    if (!response.existsAsFile() || response.getSize() > 4 * 1024 * 1024) fail("AAF adapter did not return a bounded response. " + diagnostics.substring(0, 1024));
    const auto text = response.loadFileAsString();
    if (!hasBoundedJsonEnvelope(text, 4 * 1024 * 1024)) fail("Invalid AAF adapter response.");
    auto result = juce::JSON::parse(text);
    if (!result.isObject() || process.getExitCode() != 0 || !static_cast<bool>(result["success"])) fail(result["error"].toString().isNotEmpty() ? result["error"].toString() : diagnostics.substring(0, 1024));
    return result;
}

juce::var SessionExchange::exportAAF(const juce::var& options, const juce::File& workspace)
{
    if (cancelled.load()) fail("Interchange cancelled.");
    const auto parentPath = options["parent"].toString(), name = options["name"].toString();
    if (!juce::File::isAbsolutePath(parentPath) || name.isEmpty() || name.length() > 80 || !name.containsOnly("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-_ ") || name.endsWithChar(' ')) fail("Choose an existing destination and a simple new folder name.");
    const juce::File parent(parentPath), target = parent.getChildFile(name), stage = parent.getChildFile(".openstudio-interchange-" + jobId);
    if (!parent.isDirectory() || target.exists() || stage.exists()) fail("The destination folder already exists or cannot be used. Nothing was overwritten.");
    const int rate = static_cast<int>(numeric(options["sampleRate"], 44100, 96000));
    if (rate != 44100 && rate != 48000 && rate != 96000) fail("Choose 44.1, 48 or 96 kHz.");
    const auto* tracks = options["tracks"].getArray();
    if (!tracks || tracks->isEmpty() || tracks->size() > 128) fail(juce::String::fromUTF8("Choose 1–128 audio tracks."));
    if (!createExclusive(stage)) fail("Cannot create the export staging directory.");
    if (stage.getChildFile("media").createDirectory().failed()) { stage.deleteFile(); fail("Cannot create the media staging directory."); }
    bool published = false;
    try {
        juce::AudioFormatManager formats; formats.registerBasicFormats();
        juce::Array<juce::var> lanes, mapping;
        juce::Array<juce::var> issues;
        if (const auto* inputIssues = options["issues"].getArray()) issues = *inputIssues;
        std::map<juce::String, juce::File> converted;
        juce::int64 totalBytes = 0; int clipCount = 0;
        for (const auto& track : *tracks) {
            const auto* clips = track["clips"].getArray(); if (!clips || clips->size() > 4096) fail("Invalid track clip list.");
            std::vector<std::vector<std::pair<double, int>>> ends(3);
            for (const auto& clip : *clips) {
                if (cancelled.load()) fail("Interchange cancelled.");
                if (++clipCount > 4096) fail("The export exceeds 4096 clips.");
                const auto path = clip["filePath"].toString();
                if (!juce::File::isAbsolutePath(path)) fail("Every exported clip needs a local absolute media path.");
                const juce::File original(path);
                const auto originalSize = original.getSize();
                const auto originalTime = original.getLastModificationTime();
                std::unique_ptr<juce::AudioFormatReader> reader(formats.createReaderFor(original));
                if (!reader || reader->numChannels < 1 || reader->numChannels > 2 || !std::isfinite(reader->sampleRate)) fail("Only readable mono/stereo audio sources can be exported.");
                const auto offset = numeric(clip["offset"], 0, 86400), length = numeric(clip["length"], 0.000001, 86400), position = numeric(clip["position"], 0, 86400);
                if (position + length > 86400 || offset + length > 86400) fail("The source or timeline interval exceeds 24 hours.");
                const double originalRate = reader->sampleRate;
                if (offset + length > static_cast<double>(reader->lengthInSamples) / originalRate + 0.5 / originalRate) fail("An exported clip extends beyond its source file.");
                if (originalRate != rate) {
                    const double convertedBytes = static_cast<double>(reader->lengthInSamples) * rate / originalRate * reader->numChannels * 3;
                    if (convertedBytes > 2.0 * 1024 * 1024 * 1024 || convertedBytes > workspace.getBytesFreeOnVolume()) fail("Source resampling exceeds its disk budget. Render/glue the selected clip first.");
                    reader.reset();
                    auto found = converted.find(path);
                    if (found == converted.end()) {
                        const auto file = workspace.getChildFile("converted-" + juce::String(static_cast<int>(converted.size())) + ".wav");
                        AudioFileConversion::Options conversion; conversion.sampleRate = rate; conversion.bitDepth = 24;
                        const auto outcome = AudioFileConversion::convert(original, file, conversion, [this] { return !cancelled.load(); });
                        if (outcome.failed()) fail(outcome.getErrorMessage());
                        found = converted.emplace(path, file).first;
                    }
                    reader.reset(formats.createReaderFor(found->second)); if (!reader) fail("Cannot open resampled interchange media.");
                }
                const int channels = static_cast<int>(reader->numChannels);
                const auto samples = static_cast<juce::int64>(std::llround(length * rate)), first = static_cast<juce::int64>(std::llround(offset * rate));
                const double roundedPosition = static_cast<double>(std::llround(position * rate)) / rate;
                if (samples < 1 || first + samples > reader->lengthInSamples + 1) fail("Invalid sample-rounded source window.");
                totalBytes += samples * channels * 3;
                if (totalBytes > 768 * 1024 * 1024 || totalBytes * 3 > parent.getBytesFreeOnVolume()) fail("AAF media exceeds the 768 MiB consolidation budget or available disk space.");
                const float gain = juce::Decibels::decibelsToGain(static_cast<float>(numeric(clip["volumeDB"], -150, 24)));
                const double fadeIn = numeric(clip["fadeIn"], 0, length), fadeOut = numeric(clip["fadeOut"], 0, length);
                const int inShape = static_cast<int>(numeric(clip["fadeInShape"], 0, 4)), outShape = static_cast<int>(numeric(clip["fadeOutShape"], 0, 4));
                std::vector<std::pair<double, float>> envelope;
                if (const auto* points = clip["envelope"].getArray()) {
                    if (points->size() > 4096) fail("Clip gain envelope is too large.");
                    for (const auto& point : *points) {
                        const double time = numeric(point["time"], 0, length);
                        if (!envelope.empty() && time <= envelope.back().first) fail("Clip gain points must be strictly ordered.");
                        envelope.emplace_back(time, static_cast<float>(numeric(point["gain"], 0, 16)));
                    }
                }
                std::vector<juce::File> outputs; std::vector<std::unique_ptr<juce::AudioFormatWriter>> writers;
                for (int channel = 0; channel < channels; ++channel) {
                    const auto file = stage.getChildFile("media/clip-" + juce::String(clipCount) + "-ch" + juce::String(channel + 1) + ".wav");
                    std::unique_ptr<juce::OutputStream> stream(file.createOutputStream()); juce::WavAudioFormat wav;
                    const auto metadata = juce::WavAudioFormat::createBWAVMetadata(clip["name"].toString(), "OpenStudio", "", juce::Time::getCurrentTime(), static_cast<juce::int64>(std::llround(position * rate)), "PCM24 interchange\r\n");
                    auto writerOptions = juce::AudioFormatWriterOptions().withSampleRate(rate).withNumChannels(1).withBitsPerSample(24);
                    for (const auto& key : metadata.getAllKeys()) writerOptions = writerOptions.withMetadata(key, metadata[key]);
                    auto writer = wav.createWriterFor(stream, writerOptions);
                    if (!writer) fail("Cannot create consolidated WAV media.");
                    outputs.push_back(file); writers.push_back(std::move(writer));
                }
                juce::AudioBuffer<float> buffer(channels, 4096), mono(1, 4096); size_t pointIndex = 0;
                for (juce::int64 done = 0; done < samples; done += 4096) {
                    if (cancelled.load()) fail("Interchange cancelled.");
                    const int count = static_cast<int>(std::min<juce::int64>(4096, samples - done)); buffer.clear();
                    if (!reader->read(&buffer, 0, count, first + done, true, true)) fail("Could not read consolidated source samples.");
                    for (int sample = 0; sample < count; ++sample) {
                        const double t = static_cast<double>(done + sample) / rate;
                        float envelopeGain = 1;
                        if (!envelope.empty()) {
                            while (pointIndex + 1 < envelope.size() && envelope[pointIndex + 1].first <= t) ++pointIndex;
                            envelopeGain = envelope[pointIndex].second;
                            if (pointIndex + 1 < envelope.size() && t > envelope[pointIndex].first) {
                                const auto& next = envelope[pointIndex + 1]; const auto& prior = envelope[pointIndex];
                                envelopeGain += static_cast<float>((t - prior.first) / (next.first - prior.first)) * (next.second - prior.second);
                            }
                        }
                        const float shaped = gain * envelopeGain * (fadeIn > 0 && t < fadeIn ? fade(static_cast<float>(t / fadeIn), inShape) : 1.0f)
                            * (fadeOut > 0 && t > length - fadeOut ? fade(static_cast<float>((length - t) / fadeOut), outShape) : 1.0f);
                        for (int channel = 0; channel < channels; ++channel) {
                            const auto value = buffer.getSample(channel, sample) * shaped;
                            if (!std::isfinite(value) || std::abs(value) > 1.000001f) fail("An exported clip overloads PCM24. Lower its clip gain or render it first; no clipped session was published.");
                            buffer.setSample(channel, sample, value);
                        }
                    }
                    for (int channel = 0; channel < channels; ++channel) { mono.copyFrom(0, 0, buffer, channel, 0, count); if (!writers[static_cast<size_t>(channel)]->writeFromAudioSampleBuffer(mono, 0, count)) fail("Could not write consolidated audio."); }
                }
                writers.clear();
                if (original.getSize() != originalSize || original.getLastModificationTime() != originalTime) fail("A source file changed during consolidation.");
                for (int channel = 0; channel < channels; ++channel) {
                    auto& available = ends[static_cast<size_t>(channels == 1 ? 0 : channel + 1)]; int lane = -1;
                    for (auto& entry : available) if (entry.first <= roundedPosition + 1e-9) { lane = entry.second; entry.first = roundedPosition + static_cast<double>(samples) / rate; break; }
                    if (lane < 0) {
                        if (lanes.size() >= 256) fail("Channel/overlap mapping exceeds 256 AAF lanes.");
                        lane = lanes.size(); auto item = object();
                        put(item, "name", track["name"].toString() + (channels == 2 ? (channel == 0 ? " [L]" : " [R]") : " [M]") + (available.empty() ? "" : " lane " + juce::String(static_cast<int>(available.size()) + 1)));
                        put(item, "clips", juce::Array<juce::var>()); lanes.add(item); available.emplace_back(roundedPosition + static_cast<double>(samples) / rate, lane);
                    }
                    auto rendered = object(); put(rendered, "name", clip["name"]); put(rendered, "position", roundedPosition);
                    put(rendered, "filePath", outputs[static_cast<size_t>(channel)].getFullPathName());
                    lanes.getReference(lane)["clips"].getArray()->add(rendered);
                    auto entry = object(); put(entry, "sourceTrackId", track["id"]); put(entry, "sourceClipId", clip["id"]); put(entry, "lane", lane);
                    put(entry, "channel", channel + 1); put(entry, "media", "media/" + outputs[static_cast<size_t>(channel)].getFileName()); put(entry, "samples", samples); mapping.add(entry);
                    put(mapping.getReference(mapping.size() - 1), "startSample", static_cast<juce::int64>(std::llround(position * rate)));
                }
                update("Consolidating clip " + juce::String(clipCount), 0.1 + 0.6 * static_cast<double>(clipCount) / 4096.0);
            }
        }
        if (lanes.isEmpty()) fail("No audio clips were selected.");
        auto document = object(); put(document, "name", name); put(document, "sampleRate", rate); put(document, "tracks", lanes);
        auto task = object(); put(task, "action", "writeAAF"); put(task, "document", document); put(task, "output", stage.getChildFile("session.aaf").getFullPathName());
        update("Writing embedded PCM AAF", 0.8); helper(task, workspace);
        auto report = object(); put(report, "version", 1); put(report, "format", "OpenStudio audio AAF subset"); put(report, "sampleRate", rate);
        put(report, "bitDepth", 24); put(report, "embedded", true); put(report, "handles", 0); put(report, "mapping", mapping); put(report, "issues", issues);
        put(report, "limits", "Audio-only; stereo/overlaps become mono lanes. Assign L/R pan in the recipient; original stereo/mix parity is not asserted. Clip gain/fades are baked. Track FX, automation, routing, MIDI, tempo maps and timecode are omitted. Recipient DAW qualification is separate.");
        if (!stage.getChildFile("compatibility.json").replaceWithText(juce::JSON::toString(report))) fail("Cannot write the interchange compatibility report.");
        if (cancelled.load()) fail("Interchange cancelled.");
        if (!publishDirectory(stage, target)) fail("Destination publication was rejected. Existing folders were not overwritten.");
        published = true;
        auto result = object(); put(result, "success", true); put(result, "directory", target.getFullPathName()); put(result, "report", report); return result;
    } catch (...) {
        if (!published && stage.getParentDirectory() == parent && stage.getFileName() == ".openstudio-interchange-" + jobId && !stage.isSymbolicLink()) stage.deleteRecursively();
        throw;
    }
}

juce::var SessionExchange::regression()
{
    const auto root = juce::File::getSpecialLocation(juce::File::tempDirectory).getChildFile("openstudio-interchange-qa-" + juce::Uuid().toString());
    root.createDirectory(); root.getChildFile("work").createDirectory();
    const juce::ScopedValueSetter<juce::File> isolatedData(OpenStudioProductionData::reviewRoot, root.getChildFile("profile"));
    juce::Array<juce::var> checks;
    const auto check = [&checks](const char* name, bool pass) { auto c = object(); put(c, "name", name); put(c, "status", pass ? "pass" : "fail"); checks.add(c); };
    SessionExchange exchange; exchange.jobId = juce::Uuid().toString(); exchange.progress = object();
    try {
       #if JUCE_WINDOWS
        const auto folders = interpreterDirectories(R"(;.;relative;"C:\Python Tools";C:\WindowsApps;C:\Python Tools;D:\bin)");
        check("interchange_python_path_order_and_aliases", folders == juce::StringArray { "C:\\Python Tools", "D:\\bin" });
       #else
        const auto folders = interpreterDirectories(":/first path:.:relative:/first path::/more;tools:");
        check("interchange_python_path_order_and_aliases", folders == juce::StringArray { "/first path", "/more;tools" });
       #endif
        exchange.cancelled.store(true);
        bool discoveryCancelled = false;
        try { python(exchange.cancelled); } catch (const std::exception&) { discoveryCancelled = true; }
        exchange.cancelled.store(false);
        check("interchange_can_cancel_python_discovery", discoveryCancelled);
        check("hub_setup_and_inference_reserve_worker_memory",
            usesSpeechModel(juce::JSON::parse(R"({"mode":"hubModelSetup"})"))
            && usesSpeechModel(juce::JSON::parse(R"({"mode":"hubModelRun"})")));
        check("stock_speech_keeps_music_worker_available",
            !usesSpeechModel(juce::JSON::parse(R"({"mode":"speechSynthesize","provider":"windows-local"})"))
            && !usesSpeechModel(juce::JSON::parse(R"({"mode":"speechBatchRun","entries":[{"options":{"provider":"windows-local"}}]})")));
        check("cloning_and_mixed_batches_reserve_worker_memory",
            usesSpeechModel(juce::JSON::parse(R"({"mode":"speechSynthesize","provider":"indicf5-local"})"))
            && usesSpeechModel(juce::JSON::parse(R"({"mode":"speechBatchRun","entries":[{"options":{"provider":"windows-local"}},{"options":{"provider":"banglabox-local"}}]})")));
        const auto write = [&](const juce::File& file, int rate, int channels) {
            std::unique_ptr<juce::OutputStream> stream(file.createOutputStream()); juce::WavAudioFormat wav;
            auto writer = wav.createWriterFor(stream, juce::AudioFormatWriterOptions().withSampleRate(rate).withNumChannels(channels).withBitsPerSample(24));
            juce::AudioBuffer<float> audio(channels, rate);
            for (int channel = 0; channel < channels; ++channel) for (int i = 0; i < rate; ++i)
                audio.setSample(channel, i, 0.25f * std::sin(static_cast<float>(juce::MathConstants<double>::twoPi * (440 + 220 * channel) * i / rate)));
            return writer && writer->writeFromAudioSampleBuffer(audio, 0, rate);
        };
        const auto stereo = root.getChildFile("stereo.wav"), mono = root.getChildFile("mono44100.wav");
        check("interchange_source_fixtures", write(stereo, 48000, 2) && write(mono, 44100, 1));
        const auto sourceHash = juce::SHA256(stereo).toHexString();
        auto clip = juce::JSON::parse(R"({"id":"clip","name":"Trimmed","position":1.125,"length":0.25,"offset":0.125,"volumeDB":-6,"fadeIn":0.01,"fadeOut":0.02,"fadeInShape":2,"fadeOutShape":4,"envelope":[]})");
        put(clip, "filePath", stereo.getFullPathName()); auto overlap = clip.clone(); put(overlap, "id", "overlap"); put(overlap, "position", 1.25);
        auto firstTrack = object(); put(firstTrack, "id", "stereo"); put(firstTrack, "name", "Stereo"); put(firstTrack, "clips", juce::Array<juce::var>{clip, overlap});
        auto monoClip = clip.clone(); put(monoClip, "id", "mono"); put(monoClip, "filePath", mono.getFullPathName()); put(monoClip, "position", 0.5); put(monoClip, "length", 0.1); put(monoClip, "offset", 0.05);
        auto secondTrack = object(); put(secondTrack, "id", "mono-track"); put(secondTrack, "name", "Mono"); put(secondTrack, "clips", juce::Array<juce::var>{monoClip});
        auto options = object(); put(options, "parent", root.getFullPathName()); put(options, "name", "Bundle"); put(options, "sampleRate", 48000);
        put(options, "tracks", juce::Array<juce::var>{firstTrack, secondTrack}); put(options, "issues", juce::Array<juce::var>());
        const auto exported = exchange.exportAAF(options, root.getChildFile("work"));
        const auto bundle = root.getChildFile("Bundle"), aaf = bundle.getChildFile("session.aaf");
        check("interchange_writes_actual_embedded_aaf", static_cast<bool>(exported["success"]) && aaf.existsAsFile() && aaf.getSize() > 512);
        const auto report = juce::JSON::parse(bundle.getChildFile("compatibility.json").loadFileAsString());
        check("interchange_channel_overlap_and_mixed_rate_mapping", report["mapping"].size() == 5 && static_cast<int>(report["sampleRate"]) == 48000);
        auto readTask = object(); put(readTask, "action", "readAAF"); put(readTask, "filePath", aaf.getFullPathName()); put(readTask, "workspace", root.getChildFile("extracted").getFullPathName());
        const auto imported = exchange.helper(readTask, root.getChildFile("work"));
        check("interchange_roundtrip_reads_aaf_without_sidecar", imported["tracks"].size() == 5);
        const auto first = imported["tracks"][0]["clips"][0];
        check("interchange_roundtrip_sample_timing", std::abs(static_cast<double>(first["position"]) - 1.125) < 1e-9
            && std::abs(static_cast<double>(first["length"]) - 0.25) < 1e-9 && static_cast<double>(first["offset"]) == 0.0);
        juce::AudioFormatManager formats; formats.registerBasicFormats();
        std::unique_ptr<juce::AudioFormatReader> baked(formats.createReaderFor(juce::File(first["filePath"].toString())));
        juce::AudioBuffer<float> audio(1, 128); const bool read = baked && baked->read(&audio, 0, 128, 0, true, true);
        const double t = 64.0 / 48000;
        const float expected = 0.25f * std::sin(static_cast<float>(juce::MathConstants<double>::twoPi * 440 * (6000 + 64) / 48000))
            * juce::Decibels::decibelsToGain(-6.0f) * fade(static_cast<float>(t / 0.01), 2);
        check("interchange_bakes_clip_gain_and_fade_into_pcm24", read && baked->numChannels == 1 && baked->lengthInSamples == 12000 && std::abs(audio.getSample(0, 64) - expected) < 0.000002f);
        std::unique_ptr<juce::AudioFormatReader> resampled(formats.createReaderFor(juce::File(imported["tracks"][4]["clips"][0]["filePath"].toString())));
        check("interchange_mixed_rate_preserves_duration", resampled && resampled->sampleRate == 48000 && resampled->lengthInSamples == 4800);
        std::unique_ptr<juce::AudioFormatReader> bwf(formats.createReaderFor(bundle.getChildFile("media/clip-1-ch1.wav")));
        check("interchange_consolidated_wav_has_bwf_origin", bwf && bwf->metadataValues[juce::WavAudioFormat::bwavTimeReference].getLargeIntValue() == 54000);
        const auto aafHash = juce::SHA256(aaf).toHexString(); bool rejected = false;
        try { exchange.exportAAF(options, root.getChildFile("work")); } catch (const std::exception&) { rejected = true; }
        check("interchange_does_not_overwrite_existing_package", rejected && juce::SHA256(aaf).toHexString() == aafHash);
        for (const int outputRate : { 44100, 96000 }) {
            auto alternate = options.clone(); put(alternate, "name", "Rate" + juce::String(outputRate)); put(alternate, "sampleRate", outputRate);
            const auto output = exchange.exportAAF(alternate, root.getChildFile("work"));
            std::unique_ptr<juce::AudioFormatReader> convertedReader(formats.createReaderFor(root.getChildFile("Rate" + juce::String(outputRate) + "/media/clip-1-ch1.wav")));
            check(outputRate == 44100 ? "interchange_44100_package_duration" : "interchange_96000_package_duration",
                static_cast<bool>(output["success"]) && convertedReader && convertedReader->sampleRate == outputRate
                && convertedReader->lengthInSamples == static_cast<juce::int64>(std::llround(0.25 * outputRate)));
        }
        auto overload = options.clone(); put(overload, "name", "Overload");
        put(overload["tracks"].getArray()->getReference(0)["clips"].getArray()->getReference(0), "volumeDB", 24);
        rejected = false; try { exchange.exportAAF(overload, root.getChildFile("work")); } catch (const std::exception&) { rejected = true; }
        check("interchange_pcm_overload_does_not_publish", rejected && !root.getChildFile("Overload").exists());
        auto outOfRange = options.clone(); put(outOfRange, "name", "Beyond24Hours");
        put(outOfRange["tracks"].getArray()->getReference(0)["clips"].getArray()->getReference(0), "position", 86400);
        rejected = false; try { exchange.exportAAF(outOfRange, root.getChildFile("work")); } catch (const std::exception&) { rejected = true; }
        check("interchange_24_hour_interval_is_atomic", rejected && !root.getChildFile("Beyond24Hours").exists());
        auto invalid = options.clone(); put(invalid, "name", "Missing"); put(invalid["tracks"].getArray()->getReference(0)["clips"].getArray()->getReference(0), "filePath", root.getChildFile("missing.wav").getFullPathName());
        rejected = false; try { exchange.exportAAF(invalid, root.getChildFile("work")); } catch (const std::exception&) { rejected = true; }
        check("interchange_missing_source_is_atomic_and_cleans_stage", rejected && !root.getChildFile("Missing").exists() && !root.getChildFile(".openstudio-interchange-" + exchange.jobId).exists());
        exchange.cancelled.store(true); auto cancel = options.clone(); put(cancel, "name", "Cancelled"); rejected = false;
        try { exchange.exportAAF(cancel, root.getChildFile("work")); } catch (const std::exception&) { rejected = true; }
        check("interchange_cancel_does_not_publish", rejected && !root.getChildFile("Cancelled").exists()); exchange.cancelled.store(false);
        check("interchange_source_audio_unchanged", juce::SHA256(stereo).toHexString() == sourceHash);
        const auto token = juce::Uuid().toString(); auto probe = object(); put(probe, "mode", "probe"); put(probe, "requestId", token);
        const auto started = exchange.request("start", probe);
        auto foreign = object(); put(foreign, "requestId", "different");
        check("interchange_request_owned_and_foreign_cancel_rejected", static_cast<bool>(started["started"]) && started["requestId"].toString() == token && !static_cast<bool>(exchange.request("cancel", foreign)));
        for (int i = 0; i < 1500 && exchange.running.load(); ++i) juce::Thread::sleep(10);
        const auto terminal = exchange.request("status", object());
        check("interchange_adapter_probe_retires_worker", terminal["state"].toString() == "done" && terminal["result"]["adapter"].toString() == "pyaaf2 1.7.1");
        // Production and AAF dialogs share this worker. A later task must not
        // destroy the first dialog's result while its status reply is lost.
        const auto textFile = root.getChildFile("review.srt"); textFile.replaceWithText("retained review");
        const auto nextId = juce::Uuid().toString(); auto next = object();
        put(next, "mode", "textRead"); put(next, "filePath", textFile.getFullPathName()); put(next, "requestId", nextId);
        const auto nextStarted = exchange.request("start", next);
        for (int i = 0; i < 1500 && exchange.running.load(); ++i) juce::Thread::sleep(10);
        auto oldRequest = object(); put(oldRequest, "requestId", token);
        const auto retained = exchange.request("status", oldRequest);
        auto nextRequest = object(); put(nextRequest, "requestId", nextId);
        check("shared_worker_retains_request_scoped_terminal_results", static_cast<bool>(nextStarted["started"])
            && retained["state"].toString() == "done" && retained["requestId"].toString() == token
            && retained["result"]["adapter"].toString() == "pyaaf2 1.7.1"
            && exchange.request("status", nextRequest)["result"]["text"].toString() == "retained review");
        check("accepted_request_retry_does_not_execute_twice", static_cast<bool>(exchange.request("start", probe)["started"])
            && !exchange.running.load() && exchange.jobId == nextId);
        put(oldRequest, "requestId", "absent"); const auto absent = exchange.request("status", oldRequest);
        check("unknown_owned_request_fails_explicitly", absent["state"].toString() == "error" && absent["requestId"].toString() == "absent");
    } catch (const std::exception& error) { auto c = object(); put(c, "name", "interchange_regression_exception"); put(c, "status", "fail"); put(c, "detail", juce::String::fromUTF8(error.what())); checks.add(c); }
    exchange.cancelled.store(true); if (exchange.worker.joinable()) exchange.worker.join();
    root.deleteRecursively(); auto result = object(); put(result, "checks", checks);
    bool passed = true; for (const auto& c : checks) passed = passed && c["status"].toString() == "pass";
    put(result, "overallPass", passed); return result;
}
