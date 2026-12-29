#pragma once

#include "BuiltInEffects2.h"
#include "RegressionMessagePump.h"
#include <algorithm>
#include <numeric>
#include <random>

// Explicit device-free diagnostics only. No ordinary processing path calls this.
// Both processors receive identical precomputed buffers and realtime process mode.
namespace NAMRackComparisonReview
{
inline juce::var run(const juce::File& manifest)
{
    auto* report = new juce::DynamicObject();
    juce::var result(report);
    juce::Array<juce::var> checks, rows;
    bool passed = true;
    const auto finish = [&]
    {
        report->setProperty("checks", checks);
        report->setProperty("cases", rows);
        report->setProperty("objectiveGateStatus", passed ? "pass" : "fail");
        report->setProperty("success", passed);
        return result;
    };
    const auto require = [&](bool ok, const juce::String& id, const juce::String& detail)
    {
        auto* check = new juce::DynamicObject();
        check->setProperty("id", id); check->setProperty("status", ok ? "pass" : "fail");
        check->setProperty("detail", detail); checks.add(check); passed = passed && ok;
        return ok;
    };
    report->setProperty("timingStatus", "diagnostic_only");
    report->setProperty("subjectiveQuality", "not_asserted");
    report->setProperty("deadlineQualification", "pending; not run");
    report->setProperty("memoryComparison", "not_asserted; module residency and private allocation not isolated");
    report->setProperty("scope", "In-process DSP service time only; no audio device, host graph, UI or physical scheduling. Realtime process mode; identical synthetic input. Not sound-equivalent algorithms.");
    const auto config = juce::JSON::parse(manifest);
    if (!require(config.isObject() && static_cast<int>(config.getProperty("schemaVersion", 0)) == 1,
                 "manifest", "Comparison requires a version-1 manifest.")) return finish();
    report->setProperty("manifestSha256", juce::SHA256(manifest).toHexString());
    const auto pluginFile = juce::File(config.getProperty("pluginPath", "").toString());
    if (!require(pluginFile.existsAsFile(), "plugin_file", "Explicit local VST3 file must exist.")) return finish();
    juce::AudioPluginFormatManager formats;
    auto vst = std::make_unique<juce::VST3PluginFormat>();
    juce::OwnedArray<juce::PluginDescription> types;
    vst->findAllTypesForFile(types, pluginFile.getFullPathName());
    formats.addFormat(std::move(vst));
    if (!require(types.size() == 1, "plugin_type", "Review requires exactly one identified VST3 processor.")) return finish();
    report->setProperty("pluginDescription", types[0]->createXml()->toString());
    report->setProperty("pluginSha256", juce::SHA256(pluginFile).toHexString());
    juce::String error;
    auto prototype = formats.createPluginInstance(*types[0], 48000.0, 128, error);
    if (!require(prototype != nullptr, "plugin_instance", error)) return finish();
    juce::MemoryBlock factoryState;
    prototype->getStateInformation(factoryState);
    juce::Array<juce::var> parameters;
    for (int index = 0; index < prototype->getParameters().size(); ++index)
    {
        const auto* parameter = prototype->getParameters()[index];
        auto* item = new juce::DynamicObject();
        item->setProperty("index", index); item->setProperty("name", parameter->getName(256));
        item->setProperty("value", parameter->getValue()); item->setProperty("text", parameter->getText(parameter->getValue(), 256));
        item->setProperty("steps", parameter->getNumSteps()); item->setProperty("isBoolean", parameter->isBoolean());
        parameters.add(item);
    }
    report->setProperty("factoryParameters", parameters);
    report->setProperty("factoryStateSha256", juce::SHA256(factoryState).toHexString());
    prototype.reset();
    if (config.getProperty("mode", "inventory").toString() == "inventory") return finish();
    const auto cases = config.getProperty("cases", {});
    const int repeats = static_cast<int>(config.getProperty("repeats", 3));
    if (!require(cases.isArray() && cases.size() >= 1 && cases.size() <= 128 && repeats >= 1 && repeats <= 3,
                 "bounded_cases", "Use 1-128 cases and 1-3 shuffled repeats.")) return finish();
    const auto preset = juce::File(config.getProperty("presetPath", "").toString());
    juce::MemoryBlock payload;
    bool migrated = false;
    if (!require(preset.loadFileAsData(payload) && OpenStudioNAMRack::migratePresetStateToCurrent(payload, migrated),
                 "nam_preset", "Read/migrate a private in-memory preset copy; original remains untouched.")) return finish();
    const auto baseline = juce::ValueTree::readFromData(payload.getData(), payload.getSize());
    if (!require(baseline.hasType("OpenStudioNAMRack"), "nam_state", "Preset must be NAM Rack state.")) return finish();
    report->setProperty("presetPath", preset.getFullPathName());
    report->setProperty("presetSha256", juce::SHA256(preset).toHexString());
    auto* sources = new juce::DynamicObject();
    for (const auto* key : {"ampModelPath", "pedalModelPath", "cabIRPath"})
    {
        const auto path = baseline.getProperty(key).toString();
        auto* source = new juce::DynamicObject(); source->setProperty("path", path);
        source->setProperty("sha256", path.isNotEmpty() && juce::File(path).existsAsFile() ? juce::SHA256(juce::File(path)).toHexString() : juce::String());
        sources->setProperty(key, source);
    }
    report->setProperty("namResources", sources);
    auto supportedRack = std::make_unique<OpenStudioNAMRack>();
    juce::MemoryBlock supportedBytes; supportedRack->getStateInformation(supportedBytes);
    const auto supported = juce::ValueTree::readFromData(supportedBytes.getData(), supportedBytes.getSize());
    supportedRack.reset();
    std::vector<int> order(static_cast<size_t>(cases.size()));
    std::iota(order.begin(), order.end(), 0);
    std::mt19937 random(0x4e4f4c4cu);
    juce::ScopedNoDenormals noDenormals;
    for (int repeat = 0; repeat < repeats; ++repeat)
    {
        std::shuffle(order.begin(), order.end(), random);
        for (const int caseIndex : order)
        {
            const auto& scenario = cases[caseIndex];
            const auto id = scenario.getProperty("id", "").toString();
            const auto kind = scenario.getProperty("processor", "").toString();
            const double rate = static_cast<double>(scenario.getProperty("sampleRate", 48000.0));
            const int blockSize = static_cast<int>(scenario.getProperty("blockSize", 128));
            if (!require(id.isNotEmpty() && (kind == "nam" || kind == "nolly")
                && (rate == 48000.0 || rate == 96000.0) && (blockSize == 64 || blockSize == 128 || blockSize == 256),
                "case_configuration", id)) return finish();
            const auto setupStart = juce::Time::getMillisecondCounterHiRes();
            std::unique_ptr<juce::AudioProcessor> processor;
            OpenStudioNAMRack* rack = nullptr;
            bool configured = true;
            if (kind == "nam")
            {
                auto owned = std::make_unique<OpenStudioNAMRack>(); rack = owned.get();
                auto tree = baseline.createCopy();
                const auto overrides = scenario.getProperty("overrides", {});
                configured = overrides.isObject();
                if (const auto* values = overrides.getDynamicObject()) for (const auto& property : values->getProperties())
                {
                    const double value = static_cast<double>(property.value);
                    configured = configured && supported.hasProperty(property.name)
                        && (property.value.isInt() || property.value.isDouble() || property.value.isBool()) && std::isfinite(value);
                    if (configured) tree.setProperty(property.name, property.value, nullptr);
                }
                juce::MemoryBlock state; { juce::MemoryOutputStream stream(state, false); tree.writeToStream(stream); }
                rack->setEmbeddedDriveOversamplingFactor(4);
                rack->prepareToPlay(rate, blockSize);
                configured = configured && rack->restoreTonePresetStateInformation(state.getData(), static_cast<int>(state.getSize()));
                const int routed = static_cast<int>(scenario.getProperty("routedInputChannels", 1));
                configured = configured && (routed == 1 || routed == 2);
                rack->setRoutedInputChannelCount(routed);
                juce::MemoryBlock actual; rack->getStateInformation(actual);
                const auto readback = juce::ValueTree::readFromData(actual.getData(), actual.getSize());
                if (const auto* values = overrides.getDynamicObject()) for (const auto& property : values->getProperties())
                    configured = configured && static_cast<float>(readback.getProperty(property.name)) == static_cast<float>(property.value);
                processor = std::move(owned);
            }
            else
            {
                auto plugin = formats.createPluginInstance(*types[0], rate, blockSize, error);
                if (!require(plugin != nullptr, "plugin_instance", id + ": " + error)) return finish();
                plugin->setStateInformation(factoryState.getData(), static_cast<int>(factoryState.getSize()));
                auto layout = plugin->getBusesLayout();
                configured = layout.inputBuses.size() == 1 && layout.outputBuses.size() == 1;
                if (configured)
                {
                    layout.inputBuses.set(0, juce::AudioChannelSet::stereo());
                    layout.outputBuses.set(0, juce::AudioChannelSet::stereo());
                    configured = plugin->setBusesLayout(layout);
                }
                plugin->setNonRealtime(false); plugin->prepareToPlay(rate, blockSize);
                const auto settings = scenario.getProperty("parameters", {});
                configured = configured && settings.isArray();
                if (const auto* settingsArray = settings.getArray()) for (const auto& setting : *settingsArray)
                {
                    const int index = static_cast<int>(setting.getProperty("index", -1));
                    const float value = static_cast<float>(setting.getProperty("value", -1.0));
                    const bool valid = index >= 0 && index < plugin->getParameters().size()
                        && value >= 0.0f && value <= 1.0f
                        && plugin->getParameters()[index]->getName(256) == setting.getProperty("name", "").toString();
                    configured = configured && valid;
                    if (valid) plugin->getParameters()[index]->setValueNotifyingHost(value);
                }
                if (const auto* settingsArray = settings.getArray()) for (const auto& setting : *settingsArray)
                {
                    const int index = static_cast<int>(setting.getProperty("index", -1));
                    if (index >= 0 && index < plugin->getParameters().size())
                        configured = configured && std::abs(plugin->getParameters()[index]->getValue()
                            - static_cast<float>(setting.getProperty("value", -1.0))) < 1.0e-5f;
                }
                processor = std::move(plugin);
            }
            if (!require(configured, "configured_readback", id)) return finish();
            processor->setNonRealtime(false); processor->reset();
            auto* row = new juce::DynamicObject(); rows.add(row);
            row->setProperty("id", id); row->setProperty("repeat", repeat); row->setProperty("configuration", scenario);
            row->setProperty("setupMilliseconds", juce::Time::getMillisecondCounterHiRes() - setupStart);
            juce::MemoryBlock state; processor->getStateInformation(state);
            row->setProperty("stateSha256", juce::SHA256(state).toHexString());
            if (rack != nullptr)
                row->setProperty("namState", juce::ValueTree::readFromData(state.getData(), state.getSize()).createXml()->toString());
            row->setProperty("latencySamples", processor->getLatencySamples());
            const int warmBlocks = static_cast<int>(std::ceil(rate * 0.5 / blockSize));
            const int measuredBlocks = static_cast<int>(std::ceil(rate / blockSize));
            const int frames = (warmBlocks + measuredBlocks) * blockSize;
            juce::AudioBuffer<float> audio(2, frames);
            for (int sample = 0; sample < frames; ++sample)
            {
                const double time = sample / rate;
                const float value = static_cast<float>(0.04 * std::sin(juce::MathConstants<double>::twoPi * 82.4068892 * time)
                    + 0.009 * std::sin(juce::MathConstants<double>::twoPi * 576.8482244 * time));
                audio.setSample(0, sample, value); audio.setSample(1, sample, value);
            }
            row->setProperty("inputSha256", juce::SHA256(audio.getReadPointer(0), static_cast<size_t>(frames) * sizeof(float)).toHexString());
            std::vector<double> times; times.reserve(static_cast<size_t>(measuredBlocks));
            juce::MidiBuffer midi;
            for (int block = 0; block < warmBlocks + measuredBlocks; ++block)
            {
                float* pointers[] {audio.getWritePointer(0, block * blockSize), audio.getWritePointer(1, block * blockSize)};
                juce::AudioBuffer<float> view(pointers, 2, blockSize);
                const auto start = juce::Time::getHighResolutionTicks();
                processor->processBlock(view, midi);
                const double us = juce::Time::highResolutionTicksToSeconds(juce::Time::getHighResolutionTicks() - start) * 1.0e6;
                if (block >= warmBlocks) times.push_back(us);
                pumpRegressionMessages();
            }
            int nonFinite = 0; float peak = 0.0f;
            for (int channel = 0; channel < 2; ++channel) for (int sample = warmBlocks * blockSize; sample < frames; ++sample)
            {
                const float value = audio.getSample(channel, sample);
                if (!std::isfinite(value)) ++nonFinite; else peak = juce::jmax(peak, std::abs(value));
            }
            row->setProperty("outputPeak", peak); row->setProperty("nonFinite", nonFinite);
            row->setProperty("meanMicroseconds", std::accumulate(times.begin(), times.end(), 0.0) / static_cast<double>(times.size()));
            std::sort(times.begin(), times.end());
            row->setProperty("p50Microseconds", times[times.size() / 2]);
            row->setProperty("p99Microseconds", times[static_cast<size_t>(std::ceil(static_cast<double>(times.size()) * .99)) - 1]);
            row->setProperty("maxMicroseconds", times.back());
            row->setProperty("measuredFrames", measuredBlocks * blockSize);
            row->setProperty("servicePercent", static_cast<double>(row->getProperty("meanMicroseconds")) / (blockSize / rate * 1.0e6) * 100.0);
            bool healthy = nonFinite == 0 && peak > 1.0e-7f;
            if (rack != nullptr)
            {
                const auto diagnostics = rack->getDiagnosticState(); row->setProperty("diagnostics", diagnostics);
                // Model publication/reset can change effective topology after
                // the initial restore readback (e.g. an amp+cab capture disables
                // a separately requested IR). Never time that as an active cab.
                juce::MemoryBlock effective; rack->getStateInformation(effective);
                const auto effectiveState = juce::ValueTree::readFromData(effective.getData(), effective.getSize());
                row->setProperty("effectiveNAMState", effectiveState.createXml()->toString());
                const auto overrides = scenario.getProperty("overrides", {});
                if (const auto* values = overrides.getDynamicObject()) for (const auto& property : values->getProperties())
                    healthy = healthy && static_cast<float>(effectiveState.getProperty(property.name)) == static_cast<float>(property.value);
                for (const auto* key : {"modelProcessFailCount", "realtimeSafetyBypassCount", "audioThreadResizeAvoidedCount", "oversizeBypassCount", "modelSnapshotLockMissCount", "rackOutputEmergencyMuteTripCount"})
                    healthy = healthy && static_cast<juce::int64>(diagnostics.getProperty(key, 0)) == 0;
                if (static_cast<float>(scenario.getProperty("overrides", {}).getProperty("ampEnabled", 0.0)) >= .5f)
                    healthy = healthy && static_cast<juce::int64>(diagnostics.getProperty("lastAmpDspFrames", 0)) > 0;
                if (static_cast<float>(scenario.getProperty("overrides", {}).getProperty("pedalMix", 0.0)) > 0.0f)
                    healthy = healthy && static_cast<juce::int64>(diagnostics.getProperty("lastPedalDspFrames", 0)) > 0;
            }
            require(healthy, "finite_non_silent_no_nam_fallback", id);
            processor->releaseResources(); processor.reset(); pumpRegressionMessages();
        }
    }
    return finish();
}
}
