#if defined(_WIN32)
 #include <winsock2.h>
#endif
#include "ExpectedWavFailureLog.h"
#include "RuntimeLocation.h"
#include "AudioDeviceConfigurationRegression.h"
#include "RuntimeSafetyRegression.h"
#include "StemSeparator.h"
#include "BasicPitchRegression.h"
#include "AIHardwareProbe.h"
#include "FieldTestRegression.h"
#include "TrackProcessor.h"
#include "BuiltInEffects2.h"
#include "AudioRecorder.h"
#include "ProjectFileStore.h"
#include "FrontendStartupState.h"
#include "MessageThreadLifetime.h"
#include "ControlSurfaceMidiInbox.h"
#include "AITrackEngine.h"
#include "AIWorkerProtocol.h"
#include "AIManagedRuntime.h"
#include "AIRuntimeMaintenance.h"
#include "AIRuntimeMaintenanceWindow.h"
#include "ApplicationLaunchState.h"
#include "AIStemWorkspace.h"
#include "AIResourceCoordinator.h"
#include "LocalAssistant.h"
#include "RecordingWriterSafety.h"
#include "OwnedBackgroundTasks.h"
#include "AudioFileConversionRegression.h"
#include "PluginStateValidation.h"
#include "PluginManager.h"
#include "SendGraphSafety.h"
#include "JsonEnvelope.h"
#include "RecordingRecoveryRegression.h"
#include "PeakCache.h"
#include "JSFXProcessor.h"
#include "AppUpdater.h"
#include "ARAHostController.h"
#include <atomic>
#include <filesystem>
#include <limits>
#include <stdexcept>
#include <thread>
#include <vector>
#if JUCE_WINDOWS
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#include "AIWorkerCancellationFixture.h"
#else
#include <sys/stat.h>
#include <unistd.h>
#endif

namespace
{
class ScopedAssertionLog final : public juce::Logger
{
public:
    ScopedAssertionLog() : previous(juce::Logger::getCurrentLogger())
    { juce::Logger::setCurrentLogger(this); }
    ~ScopedAssertionLog() override { juce::Logger::setCurrentLogger(previous); }
    void logMessage(const juce::String& message) override
    {
        if (message.contains("Assertion failure")) ++assertions;
        juce::Logger::outputDebugString(message);
    }
    std::atomic<int> assertions{0};
private:
    juce::Logger* previous;
};
class StorageFaultStream final : public juce::OutputStream
{
public:
    int mode = 0;
    juce::MemoryOutputStream memory;
    bool write(const void* bytes, size_t size) override { return mode != 1 && memory.write(bytes, size); }
    void flush() override { memory.flush(); }
    juce::int64 getPosition() override { return memory.getPosition(); }
    bool setPosition(juce::int64 position) override { return mode != 2 && memory.setPosition(position); }
};
class FaultProbe final : public juce::AudioPluginInstance
{
public:
    explicit FaultProbe(int channels = 2, bool sidechain = false, bool auxiliary = false, bool monoInput = false)
        : AudioPluginInstance(makeBuses(channels, sidechain, auxiliary, monoInput)) {}
    void fillInPluginDescription(juce::PluginDescription& description) const override { description.name = getName(); }
    void addProbeParameter(juce::AudioProcessorParameter* parameter) { juce::AudioProcessor::addParameter(parameter); }
    static BusesProperties makeBuses(int channels, bool sidechain, bool auxiliary, bool monoInput)
    {
        if (channels == 0) return {};
        auto buses = BusesProperties().withInput("Input", juce::AudioChannelSet::discreteChannels(monoInput ? 1 : channels), true)
            .withOutput("Output", juce::AudioChannelSet::discreteChannels(channels), true);
        if (sidechain) buses = buses.withInput("Sidechain", juce::AudioChannelSet::stereo(), true);
        return auxiliary ? buses.withInput("Auxiliary", juce::AudioChannelSet::stereo(), true) : buses;
    }
    std::atomic<int> mode { 0 }, calls { 0 };
    double keyLeft = 0.0, keyRight = 0.0, mainInput = 0.0;
    void prepareToPlay(double, int) override {}
    void releaseResources() override {}
    void processBlock(juce::AudioBuffer<float>& buffer, juce::MidiBuffer&) override { process(buffer); }
    void processBlock(juce::AudioBuffer<double>& buffer, juce::MidiBuffer&) override { process(buffer); }
    template <typename Sample> void process(juce::AudioBuffer<Sample>& buffer)
    {
        ++calls;
        if (buffer.getNumChannels() < juce::jmax(getTotalNumInputChannels(), getTotalNumOutputChannels()))
            throw std::runtime_error("host supplied a truncated bus layout");
        if (buffer.getNumSamples() > 0 && getMainBusNumInputChannels() > 0)
            mainInput = static_cast<double>(buffer.getSample(0, 0));
        if (getBusCount(true) > 1 && buffer.getNumSamples() > 0)
        {
            const auto key = getBusBuffer(buffer, true, 1);
            keyLeft = key.getNumChannels() > 0 ? static_cast<double>(key.getSample(0, 0)) : 0.0;
            keyRight = key.getNumChannels() > 1 ? static_cast<double>(key.getSample(1, 0)) : keyLeft;
        }
        if (mode.load() == 1) throw std::runtime_error("injected processor exception");
        if (mode.load() == 2) buffer.setSample(0, 0, std::numeric_limits<Sample>::quiet_NaN());
        if (mode.load() == 3) buffer.setSample(0, 0, std::numeric_limits<Sample>::infinity());
        if (mode.load() == 4) buffer.setSample(0, 62, std::numeric_limits<Sample>::max());
    }
    bool supportsDoublePrecisionProcessing() const override { return true; }
    bool isBusesLayoutSupported(const BusesLayout&) const override { return true; }
    const juce::String getName() const override { return "Runtime safety probe"; }
    bool acceptsMidi() const override { return isMidiEffect(); }
    bool producesMidi() const override { return isMidiEffect(); }
    bool isMidiEffect() const override { return getTotalNumInputChannels() == 0 && getTotalNumOutputChannels() == 0; }
    double getTailLengthSeconds() const override { return 0; }
    bool hasEditor() const override { return false; }
    juce::AudioProcessorEditor* createEditor() override { return nullptr; }
    int getNumPrograms() override { return 1; }
    int getCurrentProgram() override { return 0; }
    void setCurrentProgram(int) override {}
    const juce::String getProgramName(int) override { return {}; }
    void changeProgramName(int, const juce::String&) override {}
    void getStateInformation(juce::MemoryBlock&) override {}
    void setStateInformation(const void*, int) override {}
};

void fill(juce::AudioBuffer<float>& buffer)
{
    for (int channel = 0; channel < buffer.getNumChannels(); ++channel)
        for (int sample = 0; sample < buffer.getNumSamples(); ++sample)
            buffer.setSample(channel, sample, 0.125f);
}
}

int RuntimeSafetyRegression::run(const juce::File& directory)
{
    if (!directory.createDirectory() || directory.getChildFile("result.json").exists()) return 2;
    juce::Array<juce::var> checks;
    bool passed = true;
#if !JUCE_WINDOWS
    juce::String posixPublicationFailureStatus = "not_asserted: root can bypass directory write permissions";
#endif
    const auto check = [&] (const char* name, bool success)
    {
        auto result = std::make_unique<juce::DynamicObject>();
        result->setProperty("name", name);
        result->setProperty("status", success ? "pass" : "fail");
        checks.add(juce::var(result.release()));
        passed = passed && success;
    };
    juce::MidiBuffer midi;
    {
        using State = FrontendStartup::State;
        bool initialAccepted = true, terminalPreserved = true;
        for (const auto initial : { State::idle, State::navigationStarted, State::bootStarted }) {
            auto state = initial;
            initialAccepted = FrontendStartup::acceptBootStarted(state, false)
                && state == State::bootStarted && initialAccepted;
        }
        for (const auto terminal : { State::ready, State::failed, State::timedOut }) {
            auto state = terminal;
            terminalPreserved = !FrontendStartup::acceptBootStarted(state, false)
                && state == terminal && terminalPreserved;
        }
        auto closing = State::navigationStarted;
        check("startup_accepts_initial_progress", initialAccepted);
        check("retained_snapshots_require_a_booted_bridge",
              !FrontendStartup::canReceiveLiveSnapshot(State::idle)
              && !FrontendStartup::canReceiveLiveSnapshot(State::navigationStarted)
              && FrontendStartup::canReceiveLiveSnapshot(State::bootStarted)
              && FrontendStartup::canReceiveLiveSnapshot(State::ready)
              && !FrontendStartup::canReceiveLiveSnapshot(State::failed)
              && !FrontendStartup::canReceiveLiveSnapshot(State::timedOut));
        check("late_boot_started_preserves_terminal_startup_state", terminalPreserved);
        check("closing_window_rejects_initial_startup_report",
            !FrontendStartup::acceptBootStarted(closing, true) && closing == State::navigationStarted);
    }
    {
        const auto target = directory.getChildFile("strict-publication.osproj");
        const juce::String original = "{\"tracks\":[],\"projectName\":\"Retained session\"}";
        bool saved = ProjectFileStore::save(target, original, false, 3).wasOk();
        bool rejected = true, recoveryRejected = true;
        ProjectFileStore::RecoverySession recovery(directory.getChildFile("strict-recovery"));
        const auto documentId = juce::Uuid().toString();
        for (const auto* malformed : { "{\"tracks\":[]} trailing", "{\"tracks\":[]} {\"tracks\":[]}",
                "{\"tracks\":[],\"name\":'single quotes'}", "{\"tracks\":[],\"value\":01}",
                "{\"tracks\":[],\"value\":NaN}" }) {
            rejected = ProjectFileStore::save(target, malformed, false, 3).failed()
                && target.loadFileAsString() == original && rejected;
            recoveryRejected = recovery.write(documentId, "", malformed, 3).failed() && recoveryRejected;
        }
        check("invalid_json_cannot_replace_saved_project", saved && rejected);
        check("recovery_publication_rejects_non_json_documents", recoveryRejected);
    }
    {
        const auto output = directory.getChildFile("stem-workspaces");
        output.createDirectory();
        const auto job = juce::String::repeatedString("b", 32);
        const auto scratch = output.getChildFile(".openstudio-stem-" + job + "-owned");
        const auto result = output.getChildFile("stems-" + job);
        const auto foreign = output.getChildFile(".openstudio-stem-" + job + "-foreign");
        auto mark = [&] (const juce::File& folder, int ownerPid)
        {
            folder.createDirectory();
            folder.getChildFile(".openstudio-owner.json").replaceWithText("{\"kind\":\"openstudio-stem-workspace-v1\",\"job\":\"" + job + "\",\"pid\":" + juce::String(ownerPid) + "}");
            folder.getChildFile("audio.wav").replaceWithText("owned test fixture");
        };
        mark(scratch, 123); mark(result, 123); mark(foreign, 456);
        check("stem_workspace_cleanup_keeps_published_results_and_other_owners",
            ! AIStemWorkspace::cleanup(output, job, 123, false) && ! scratch.exists() && result.exists() && foreign.exists());
        check("stem_workspace_cleanup_rejects_wrong_nonce", ! AIStemWorkspace::cleanup(output, "../", 123, true) && result.exists());
        (void) AIStemWorkspace::cleanup(output, job, 123, true);
        check("stem_workspace_cleanup_removes_only_unpublished_owned_result", ! result.exists() && foreign.exists());
       #if JUCE_WINDOWS
        const auto locked = output.getChildFile(".openstudio-stem-" + job + "-locked");
        mark(locked, 123);
        const auto handle = CreateFileW(locked.getChildFile("audio.wav").getFullPathName().toWideCharPointer(),
            GENERIC_READ, FILE_SHARE_READ, nullptr, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr);
        const bool opened = handle != INVALID_HANDLE_VALUE;
        (void) AIStemWorkspace::cleanup(output, job, 123, false);
        check("stem_cleanup_retains_ownership_when_a_file_is_locked", opened && locked.getChildFile(".openstudio-owner.json").existsAsFile());
        if (opened) CloseHandle(handle);
        (void) AIStemWorkspace::cleanup(output, job, 123, false);
        check("stem_cleanup_can_retry_after_the_lock_is_released", ! locked.exists() && foreign.exists());
       #endif
    }
    {
        StemSeparator::InstallOptions requested;
        requested.selectedFeatures = { "audioGeneration" };
        StemSeparator::AiToolsStatus existing;
        existing.installedFeatures = { "stemSeparation" };
        const auto retained = StemSeparator::featuresForRuntimeCandidate(requested, existing);
        check("new_generation_candidate_keeps_existing_stem_dependencies", retained.contains("audioGeneration") && retained.contains("stemSeparation"));
        check("candidate_preservation_does_not_change_the_requested_feature", requested.selectedFeatures.size() == 1 && requested.selectedFeatures[0] == "audioGeneration");
        requested.selectedFeatures = { "stemSeparation" };
        existing.installedFeatures.clear();
        existing.musicGenerationReady = true;
        existing.musicGenerationLayoutValid = true;
        const auto repair = StemSeparator::featuresForRuntimeCandidate(requested, existing);
        check("stem_repair_keeps_generation_without_requiring_an_old_performance_profile", repair.contains("audioGeneration") && repair.contains("stemSeparation"));
    }
    {
        auto context = juce::JSON::parse(R"({"appVersion":"test-update","expectedBackend":"cuda","gpuName":"NVIDIA test","managedRuntimePresent":true,"stemModelInstalled":true})");
        const auto plan = juce::JSON::parse(R"({"steps":[{"type":"pip_install","features":["stemSeparation"],"packages":["torch==2.11.0+cu128","torchvision==0.26.0+cu128","torchaudio==2.11.0+cu128","audio-separator[gpu]==0.41.1"]}]})");
        auto probe = juce::JSON::parse(R"({"runtimeReady":true,"selectedBackend":"cpu","torchVersion":"2.3.1+cpu","torchvisionVersion":"0.18.1+cpu","torchaudioVersion":"2.3.1+cpu","audioSeparatorVersion":"0.41.1"})");
        auto decision = AIRuntimeMaintenance::evaluate(context, probe, plan, {});
        check("runtime_update_detects_cpu_wheels_on_nvidia", decision.getProperty("state", "").toString() == "needed");
        auto attempted = decision.clone();
        attempted.getDynamicObject()->setProperty("state", "attempting");
        check("runtime_update_interrupted_attempt_does_not_loop", AIRuntimeMaintenance::evaluate(context, probe, plan, attempted).getProperty("state", "").toString() == "interrupted");
        for (const auto* state : { "failed", "cancelled" })
        {
            attempted.getDynamicObject()->setProperty("state", state);
            check(juce::String(state) == "failed" ? "runtime_update_failed_does_not_loop" : "runtime_update_cancelled_does_not_loop",
                AIRuntimeMaintenance::evaluate(context, probe, plan, attempted).getProperty("state", "").toString() == state);
        }
        context.getDynamicObject()->setProperty("appVersion", "next-update");
        check("runtime_update_new_contract_can_retry", AIRuntimeMaintenance::evaluate(context, probe, plan, attempted).getProperty("state", "").toString() == "needed");
        context.getDynamicObject()->setProperty("explicitCpuOnly", true);
        check("runtime_update_honours_explicit_cpu_setup", AIRuntimeMaintenance::evaluate(context, probe, plan, {}).getProperty("state", "").toString() == "cpu_only");
        context.getDynamicObject()->setProperty("explicitCpuOnly", false);
        context.getDynamicObject()->setProperty("managedRuntimePresent", false);
        check("runtime_update_does_not_install_new_optional_tools", AIRuntimeMaintenance::evaluate(context, probe, plan, {}).getProperty("state", "").toString() == "not_installed");
        context.getDynamicObject()->setProperty("managedRuntimePresent", true);
        context.getDynamicObject()->setProperty("stemModelInstalled", false);
        check("runtime_update_does_not_opt_into_new_models", AIRuntimeMaintenance::evaluate(context, probe, plan, {}).getProperty("state", "").toString() == "not_installed");
        context.getDynamicObject()->setProperty("stemModelInstalled", true);
        probe = juce::JSON::parse(R"({"runtimeReady":true,"selectedBackend":"cuda","torchVersion":"2.11.0+cu128","torchvisionVersion":"0.26.0+cu128","torchaudioVersion":"2.11.0+cu128","audioSeparatorVersion":"0.41.1"})");
        check("runtime_update_leaves_compatible_cuda_alone", AIRuntimeMaintenance::evaluate(context, probe, plan, attempted).getProperty("state", "").toString() == "current");
        probe.getDynamicObject()->setProperty("runtimeReady", false);
        check("runtime_update_repairs_broken_imports", AIRuntimeMaintenance::evaluate(context, probe, plan, {}).getProperty("state", "").toString() == "needed");
        using Lease = AIRuntimeMaintenance::SessionLease;
        const auto sessionRoot = directory.getChildFile("runtime-sessions");
        const auto offerRoot = directory.getChildFile("runtime-update-offer");
        check("runtime_offer_only_on_ordinary_launcher_and_project_opens",
              OpenStudioLaunchState::isOrdinaryLaunch("")
              && OpenStudioLaunchState::isOrdinaryLaunch("\"project with spaces.osproj\"")
              && !OpenStudioLaunchState::isOrdinaryLaunch("--ui-safe-mode")
              && !OpenStudioLaunchState::isOrdinaryLaunch("--qualify-project-headless test.osproj")
              && !OpenStudioLaunchState::isOrdinaryLaunch("first.osproj --ui-safe-mode last.osproj"));
        const auto installFixture = [] (const juce::File& root)
        {
            const auto models = root.getChildFile("models");
            return root.getChildFile("stem-runtime").createDirectory().wasOk() && models.createDirectory().wasOk()
                && models.getChildFile("BS-Roformer-SW.ckpt").replaceWithText("fixture")
                && models.getChildFile("BS-Roformer-SW.yaml").replaceWithText("fixture");
        };
        check("runtime_offer_skips_a_fresh_install_and_first_time_setup_on_the_same_version",
              !AIRuntimeMaintenance::claimUpdateOffer(offerRoot, "0.1.08")
              && installFixture(offerRoot) && !AIRuntimeMaintenance::claimUpdateOffer(offerRoot, "0.1.08"));
        check("runtime_offer_once_per_upgrade_including_padded_versions_and_downgrades",
              AIRuntimeMaintenance::claimUpdateOffer(offerRoot, "0.1.09")
              && !AIRuntimeMaintenance::claimUpdateOffer(offerRoot, "0.1.9")
              && !AIRuntimeMaintenance::claimUpdateOffer(offerRoot, "0.1.08")
              && !AIRuntimeMaintenance::claimUpdateOffer(offerRoot, "0.1.09")
              && AIRuntimeMaintenance::claimUpdateOffer(offerRoot, "0.1.10"));
        const auto legacy = directory.getChildFile("legacy-installed-stems");
        check("runtime_offer_recognises_preexisting_installs_without_starting_or_queuing_repair",
              installFixture(legacy) && AIRuntimeMaintenance::claimUpdateOffer(legacy, "0.1.09")
              && !AIRuntimeMaintenance::requestFile(legacy).exists()
              && !legacy.getChildFile("ai-runtime-maintenance.json").exists()
              && !legacy.getChildFile(".ai-runtime-session.lock").exists());
        const auto missingModel = directory.getChildFile("partial-installed-stems");
        check("runtime_offer_requires_the_model_and_managed_runtime",
              missingModel.getChildFile("stem-runtime").createDirectory().wasOk()
              && !AIRuntimeMaintenance::claimUpdateOffer(missingModel, "0.1.09"));
        check("runtime_update_scheduling_coalesces_requests_and_preserves_the_original_kind",
              AIRuntimeMaintenance::requestOnNextLaunch(sessionRoot, false).wasOk()
              && AIRuntimeMaintenance::requestOnNextLaunch(sessionRoot, false).wasOk()
              && AIRuntimeMaintenance::requestOnNextLaunch(sessionRoot, true).failed()
              && AIRuntimeMaintenance::requestFile(sessionRoot).loadFileAsString().trim() == "stems");
        StemSeparator ordinarySession;
        ordinarySession.qualificationDataRoot = sessionRoot;
        const auto directCompiler = ordinarySession.installAiTools(juce::String(R"({"userConfirmedDownload":true,"prepareOptimization":"compile"})"));
        check("runtime_update_compiler_cannot_bypass_maintenance_by_omitting_repair_flag",
              !static_cast<bool>(directCompiler.getProperty("started", true))
              && directCompiler.getProperty("error", "").toString().contains("schedule maintenance")
              && ordinarySession.qualificationHardwareProbeCount == 0);
        const auto otherSessionResult = [&] (const juce::String& mode)
        {
            OwnedChildProcess contender;
            const std::atomic<bool> keepRunning { true };
            if (!contender.start({ OpenStudioRuntime::executableFile().getFullPathName(), "--owned-worker-fixture",
                                   sessionRoot.getFullPathName(), "--owned-ai-session", mode })
                || !contender.waitForProcessToFinish(10000, keepRunning))
                return -1;
            return static_cast<int>(contender.getExitCode());
        };
        {
            Lease recording, secondProject, repair;
            check("runtime_update_cannot_begin_in_any_workstation_session",
                recording.acquire(sessionRoot, Lease::Mode::workstation).wasOk()
                && secondProject.acquire(sessionRoot, Lease::Mode::workstation).wasOk()
                && repair.acquire(sessionRoot, Lease::Mode::maintenance).failed()
                && otherSessionResult("workstation") == 0 && otherSessionResult("maintenance") == 3);
        }
        OwnedChildProcess installer;
        {
            Lease repair, recording, duplicate;
            check("runtime_update_excludes_recording_and_other_repairs",
                repair.acquire(sessionRoot, Lease::Mode::maintenance).wasOk()
                && recording.acquire(sessionRoot, Lease::Mode::workstation).failed()
                && duplicate.acquire(sessionRoot, Lease::Mode::maintenance).failed()
                && otherSessionResult("workstation") == 3 && otherSessionResult("maintenance") == 3);
            check("runtime_update_worker_inherits_session", installer.start({ OpenStudioRuntime::executableFile().getFullPathName(),
                "--owned-worker-fixture", sessionRoot.getFullPathName(), "--owned-worker-leaf" }, 0, {}, repair.workerInput()));
        }
        Lease restored;
        check("runtime_update_orphaned_worker_still_excludes_recording",
              installer.isRunning() && restored.acquire(sessionRoot, Lease::Mode::workstation).failed());
        check("runtime_update_recording_available_after_worker_retirement",
              installer.terminateAndWait() && restored.acquire(sessionRoot, Lease::Mode::workstation).wasOk());
        const auto receipt = directory.getChildFile("automatic-runtime-state.json");
        check("runtime_update_receipt_round_trip", AIRuntimeMaintenance::writeDocument(receipt, attempted)
            && AIRuntimeMaintenance::readDocument(receipt).getProperty("contractKey", "").toString() == attempted.getProperty("contractKey", "").toString());
        const auto claimFile = directory.getChildFile("automatic-runtime-claim.json");
        attempted.getDynamicObject()->setProperty("state", "attempting");
        check("runtime_update_claim_is_persisted", AIRuntimeMaintenance::claim(claimFile, attempted) == AIRuntimeMaintenance::Claim::started);
        check("runtime_update_late_second_window_cannot_claim_the_same_update", AIRuntimeMaintenance::claim(claimFile, attempted) == AIRuntimeMaintenance::Claim::previousAttempt);
    }
    {
        StemSeparator maintenance;
        maintenance.qualificationDataRoot = directory.getChildFile("automatic-result-reconciliation");
        maintenance.runtimeMaintenance = juce::JSON::parse(R"({"contractKey":"fixture","expectedBackend":"cpu"})");
        maintenance.runtimeMaintenance.getDynamicObject()->setProperty("sourceRuntime", maintenance.getUserRuntimeRoot().getFullPathName());
        maintenance.automaticRuntimeRepairActive = true;
        maintenance.automaticRuntimeTerminalState = "error";
        maintenance.lastAiToolsStatus.state = "ready"; // The retained CPU runtime refreshed successfully.
        maintenance.lastAiToolsStatus.selectedBackend = "cpu";
        maintenance.finishAutomaticRuntimeRepair();
        check("runtime_update_retained_readiness_does_not_hide_failed_repair",
            maintenance.runtimeMaintenance.getProperty("state", "").toString() == "failed");
        maintenance.automaticRuntimeRepairActive = true;
        maintenance.automaticRuntimeTerminalState = "cancelled";
        maintenance.finishAutomaticRuntimeRepair();
        check("runtime_update_refresh_cannot_erase_cancellation",
            maintenance.runtimeMaintenance.getProperty("state", "").toString() == "cancelled");
        maintenance.automaticRuntimeRepairActive = true;
        maintenance.runtimeMaintenance.getDynamicObject()->setProperty("sourceRuntime",
            maintenance.getUserDataRoot().getChildFile("previous-slot").getFullPathName());
        maintenance.finishAutomaticRuntimeRepair();
        check("runtime_update_late_cancel_reports_committed_activation",
            maintenance.runtimeMaintenance.getProperty("state", "").toString() == "current");
       #if JUCE_WINDOWS
        const auto selectedPython = maintenance.qualificationDataRoot.getChildFile("stem-runtime/python/python.exe");
       #else
        const auto selectedPython = maintenance.qualificationDataRoot.getChildFile("stem-runtime/python/bin/python3");
       #endif
        selectedPython.getParentDirectory().createDirectory(); selectedPython.replaceWithText("fixture");
        StemSeparator::RuntimeCapabilities staleProbe;
        staleProbe.interpreterPath = directory.getChildFile("retired-slot/python").getFullPathName();
        check("runtime_update_rechecks_a_probe_from_the_previous_active_slot",
            maintenance.evaluateRuntimeMaintenance(staleProbe, {}).getProperty("state", "").toString() == "recheck");
    }
    {
        const auto local = juce::JSON::parse(R"({"name":"fixture:latest","size":1024,"digest":"fixture","details":{"format":"gguf"}})");
        check("assistant_local_model_receipt_required", LocalAssistant::isLocalModel(local)
            && !LocalAssistant::isLocalModel(juce::JSON::parse(R"({"name":"fixture","size":0,"digest":"x","details":{"format":"gguf"}})")));
        auto remote = juce::JSON::parse(juce::JSON::toString(local));
        remote.getDynamicObject()->setProperty("remote_host", "https://remote.invalid");
        check("assistant_remote_model_rejected", !LocalAssistant::isLocalModel(remote));
        const auto body = LocalAssistant::makeRequest("fixture:latest", "Rename T1", juce::JSON::parse(R"({"tracks":[{"ref":"T1","name":"Audio"}]})"));
        check("assistant_bounded_cpu_unload_policy", !static_cast<bool>(body["stream"]) && static_cast<int>(body["keep_alive"]) == 0
            && static_cast<int>(body["options"]["num_ctx"]) == 4096 && static_cast<int>(body["options"]["num_predict"]) == 1024
            && static_cast<int>(body["options"]["num_gpu"]) == 0 && !body.hasProperty("tools"));
        LocalAssistant assistant;
        std::atomic<int> chats { 0 };
        assistant.qualificationTransport = [&chats, local](const juce::String& path, const juce::var&) {
            if (path == "/api/tags") {
                auto result = std::make_unique<juce::DynamicObject>();
                result->setProperty("models", juce::Array<juce::var>{ local }); return juce::var(result.release());
            }
            if (path == "/api/show") return juce::JSON::parse(R"({"details":{"format":"gguf"},"model_info":{"general.architecture":"fixture"}})");
            ++chats;
            return juce::JSON::parse(R"({"done":true,"message":{"content":"{\"summary\":\"Test\",\"actions\":[]}"}})");
        };
        const auto id = juce::Uuid().toDashedString();
        auto request = juce::JSON::parse(R"({"model":"fixture:latest","prompt":"Organize","context":{"tracks":[]}})");
        request.getDynamicObject()->setProperty("requestId", id);
        check("assistant_rejects_invalid_request_without_dispatch", !assistant.start("{}") && !assistant.isRunning());
        const bool started = assistant.start(juce::JSON::toString(request));
        for (int i = 0; i < 2000 && assistant.isRunning(); ++i) juce::Thread::sleep(1);
        const auto proposal = assistant.poll();
        check("assistant_worker_returns_only_owned_proposal", started && chats.load() == 1
            && proposal.getProperty("state", "").toString() == "done" && proposal["requestId"].toString() == id
            && !static_cast<bool>(proposal["running"]));
        check("assistant_cancel_cannot_target_completed_or_foreign_request", !assistant.cancel(juce::Uuid().toString()) && !assistant.cancel(id));
        LocalAssistant cancelling;
        cancelling.qualificationTransport = [&cancelling, local](const juce::String& path, const juce::var&) {
            if (path == "/api/tags") {
                auto result = std::make_unique<juce::DynamicObject>();
                result->setProperty("models", juce::Array<juce::var>{ local }); return juce::var(result.release());
            }
            if (path == "/api/show") return juce::JSON::parse(R"({"details":{"format":"gguf"},"model_info":{}})");
            for (int i = 0; i < 2000 && !cancelling.stopped.load(); ++i) juce::Thread::sleep(1);
            return juce::JSON::parse(R"({"done":true,"message":{"content":"late"}})");
        };
        cancelling.start(juce::JSON::toString(request));
        for (int i = 0; i < 2000 && cancelling.poll()["state"].toString() != "planning"; ++i) juce::Thread::sleep(1);
        check("assistant_single_owner_and_cancel_id_guard", cancelling.isRunning() && !cancelling.start(juce::JSON::toString(request))
            && !cancelling.cancel(juce::Uuid().toString()) && cancelling.cancel(id));
        for (int i = 0; i < 2000 && cancelling.isRunning(); ++i) juce::Thread::sleep(1);
        check("assistant_cancellation_discards_late_content", cancelling.poll()["state"].toString() == "cancelled"
            && cancelling.poll()["content"].toString().isEmpty());
    }
    {
        AIResourceCoordinator resources;
        using Owner = AIResourceCoordinator::Owner;
        const auto first = resources.begin(Owner::generation);
        check("ai_resource_owner_excludes_overlapping_work", first != 0 && resources.begin(Owner::separation) == 0
              && resources.begin(Owner::installation) == 0);
        check("ai_owner_waits_for_its_completion_token", ! resources.finish(first + 1)
              && resources.snapshot().getProperty("owner", "").toString() == "generation");
        check("completed_generation_can_remain_warm", resources.finish(first, true)
              && static_cast<bool>(resources.snapshot().getProperty("generationWorkerWarm", false)));
        const auto second = resources.begin(Owner::separation);
        check("stale_completion_does_not_free_new_ai_work", second != 0 && ! resources.finish(first)
              && resources.begin(Owner::generation) == 0);
        check("warm_release_requires_acknowledgement", static_cast<bool>(resources.snapshot().getProperty("generationWorkerWarm", false)));
        resources.confirmIdleGenerationReleased();
        check("acknowledged_idle_release_updates_owner", ! static_cast<bool>(resources.snapshot().getProperty("generationWorkerWarm", true)));
        resources.finish(second);
        const auto speech = resources.begin(Owner::speech);
        check("speech_excludes_concurrent_model_loads", speech != 0
            && resources.snapshot()["owner"].toString() == "speech"
            && resources.begin(Owner::generation) == 0 && resources.begin(Owner::separation) == 0
            && resources.begin(Owner::installation) == 0 && resources.finish(speech));
        const auto assistantToken = resources.begin(Owner::assistant);
        check("assistant_shares_native_ai_resource_ownership", assistantToken != 0
            && resources.snapshot()["owner"].toString() == "assistant" && resources.begin(Owner::generation) == 0
            && resources.begin(Owner::installation) == 0 && resources.finish(assistantToken));
        std::atomic<int> winners { 0 };
        std::vector<std::thread> contenders;
        for (int i = 0; i < 8; ++i) contenders.emplace_back([&] { if (resources.begin(Owner::generation) != 0) ++winners; });
        for (auto& thread : contenders) thread.join();
        check("concurrent_ai_starts_have_one_owner", winners.load() == 1);
    }
    {
        const auto data = directory.getChildFile("managed-ai-slots");
        data.createDirectory();
        const auto candidateName = "stem-runtime-candidate-" + juce::String::repeatedString("a", 32);
        const auto candidate = data.getChildFile(candidateName);
        candidate.createDirectory();
        data.getChildFile("stem-runtime-active.txt").replaceWithText(candidateName);
        check("verified_runtime_candidate_marker_is_resolved", AIManagedRuntime::getActiveStemRuntimeRoot(data) == candidate);
        data.getChildFile("stem-runtime-active.txt").replaceWithText("../" + candidateName);
        check("runtime_candidate_marker_cannot_escape_parent", AIManagedRuntime::getActiveStemRuntimeRoot(data) == data.getChildFile("stem-runtime"));
       #if JUCE_WINDOWS
        const auto audioBase = data.getChildFile("diffusers-audio-runtime");
        const auto audioSlot = AIManagedRuntime::audioReleaseRoot(audioBase);
        const auto audioMarker = AIManagedRuntime::audioReleaseMarker(audioBase);
        audioSlot.getChildFile("Scripts").createDirectory();
        audioBase.getChildFile(".openstudio-diffusers-audio-ready-v1").replaceWithText("ready");
        audioSlot.getChildFile("Scripts/python.exe").replaceWithText("fixture");
        audioSlot.getChildFile("pyvenv.cfg").replaceWithText("fixture");
        check("audio_upgrade_keeps_legacy_while_staging", AIManagedRuntime::activeAudioRoot(audioBase) == audioBase);
        audioMarker.replaceWithText("partial");
        check("audio_upgrade_rejects_incomplete_receipt", AIManagedRuntime::activeAudioRoot(audioBase) == audioBase);
        audioMarker.replaceWithText("ready\n", false, false, "\n");
        check("audio_upgrade_selects_verified_slot", AIManagedRuntime::activeAudioRoot(audioBase) == audioSlot);
        audioSlot.getChildFile("pyvenv.cfg").deleteFile();
        check("audio_upgrade_falls_back_if_venv_missing", AIManagedRuntime::activeAudioRoot(audioBase) == audioBase);
       #endif
        const auto compiler = data.getChildFile("compiler-runtime");
        const auto slotName = "compiler-runtime-" + juce::String::repeatedString("b", 32);
        const auto slot = compiler.getChildFile(slotName);
        slot.getChildFile("runtime").createDirectory();
        const auto requirements = data.getChildFile("compiler-requirements.txt");
        requirements.replaceWithText("package==1\n");
        compiler.getChildFile("active.json").replaceWithText("{\"schemaVersion\":1,\"profile\":\"stable-audio-cuda-compile-v1\",\"slot\":\"" + slotName + "\"}");
        check("compiler_requires_validation_receipt", AIManagedRuntime::getActiveCompilerRuntimeRoot(data, requirements) == juce::File());
        const juce::String expectedRecipe("package==1\n");
        const auto hash = juce::SHA256(expectedRecipe.toRawUTF8(), expectedRecipe.getNumBytesAsUTF8()).toHexString();
        slot.getChildFile("ready.json").replaceWithText("{\"profile\":\"stable-audio-cuda-compile-v1\",\"validation\":\"pass\",\"requirementsSha256\":\"" + hash + "\"}");
        check("compiler_resolves_only_verified_slot", AIManagedRuntime::getActiveCompilerRuntimeRoot(data, requirements) == slot.getChildFile("runtime"));
        requirements.replaceWithText("package==2\n");
        check("compiler_rejects_changed_recipe", AIManagedRuntime::getActiveCompilerRuntimeRoot(data, requirements) == juce::File());
        requirements.replaceWithText("package==1\n");
        compiler.getChildFile("active.json").replaceWithText("{\"schemaVersion\":1,\"profile\":\"stable-audio-cuda-compile-v1\",\"slot\":\"../" + slotName + "\"}");
        check("compiler_marker_cannot_escape_parent", AIManagedRuntime::getActiveCompilerRuntimeRoot(data, requirements) == juce::File());
        StemSeparator separator;
        const auto zipFile = directory.getChildFile("runtime-long-path.zip");
        juce::ZipFile::Builder builder;
        const juce::String pythonBytes("fixture");
        const juce::String metadataBytes("{}");
        builder.addEntry(std::make_unique<juce::MemoryInputStream>(pythonBytes.toRawUTF8(), static_cast<size_t>(pythonBytes.getNumBytesAsUTF8()), true), 6, "base/python/python.exe", juce::Time::getCurrentTime());
        builder.addEntry(std::make_unique<juce::MemoryInputStream>(pythonBytes.toRawUTF8(), static_cast<size_t>(pythonBytes.getNumBytesAsUTF8()), true), 6, "base/python/bin/python3", juce::Time::getCurrentTime());
        builder.addEntry(std::make_unique<juce::MemoryInputStream>(metadataBytes.toRawUTF8(), static_cast<size_t>(metadataBytes.getNumBytesAsUTF8()), true), 6, "base/.openstudio-ai-runtime.json", juce::Time::getCurrentTime());
        { auto stream = zipFile.createOutputStream(); builder.writeToStream(*stream, nullptr); }
        juce::String error, errorCode;
        const auto destination = directory.getChildFile(juce::String::repeatedString("long-directory-", 10))
            .getChildFile(juce::String::repeatedString("nested-", 10));
        check("native_runtime_extraction_supports_deep_paths", separator.extractRuntimeArchive(zipFile, destination, error, errorCode)
              && AIManagedRuntime::fileForIO(destination).getChildFile(".openstudio-ai-runtime.json").existsAsFile());
    }
    AudioDeviceConfigurationRegression::run(check);
#if OpenStudio_HAS_ARA
    {
        ARAHostController::OpenStudioContentAccessController content;
        const auto tempo = content.createMusicalContextContentReader(nullptr, ARA::kARAContentTypeTempoEntries, nullptr);
        const auto bars = content.createMusicalContextContentReader(nullptr, ARA::kARAContentTypeBarSignatures, nullptr);
        check("ara_content_handles_preserve_full_pointer_width",
              reinterpret_cast<std::uintptr_t>(tempo) == static_cast<std::uintptr_t>(ARA::kARAContentTypeTempoEntries)
              && reinterpret_cast<std::uintptr_t>(bars) == static_cast<std::uintptr_t>(ARA::kARAContentTypeBarSignatures)
              && content.getContentReaderEventCount(tempo) == 2 && content.getContentReaderEventCount(bars) == 2);
        for (int index = 0; index < 2; ++index)
        {
            const auto* event = static_cast<const ARA::ARAContentTempoEntry*>(content.getContentReaderDataForEvent(tempo, index));
            check(index == 0 ? "ara_tempo_reader_first_event" : "ara_tempo_reader_second_event",
                  event != nullptr && event->timePosition == index * 0.5 && event->quarterPosition == index);
            const auto* signature = static_cast<const ARA::ARAContentBarSignature*>(content.getContentReaderDataForEvent(bars, index));
            check(index == 0 ? "ara_bar_reader_first_event" : "ara_bar_reader_second_event",
                  signature != nullptr && signature->position == index * 4.0
                  && signature->numerator == 4 && signature->denominator == 4);
        }
        check("ara_content_reader_rejects_unsupported_content",
              content.createMusicalContextContentReader(nullptr, ARA::kARAContentTypeNotes, nullptr) == nullptr
              && content.getContentReaderEventCount(nullptr) == 0
              && content.getContentReaderDataForEvent(nullptr, 0) == nullptr);
        check("ara_content_reader_rejects_invalid_event_indices",
              content.getContentReaderDataForEvent(tempo, -1) == nullptr
              && content.getContentReaderDataForEvent(tempo, 2) == nullptr
              && content.getContentReaderDataForEvent(bars, -1) == nullptr
              && content.getContentReaderDataForEvent(bars, 2) == nullptr);
        content.destroyContentReader(tempo);
        content.destroyContentReader(bars);
    }
#endif
#if JUCE_LINUX
    check("linux_https_transport_enabled_for_managed_ai_downloads", JUCE_USE_CURL != 0);
    check("failed_gpu_probe_output_is_not_hardware_evidence",
          !OpenStudioAI::commandOutputContains({ "/bin/sh", "-c", "printf NVIDIA; exit 1" }, "NVIDIA"));
    check("successful_gpu_probe_preserves_argv_and_output",
          OpenStudioAI::commandOutputContains({ "/bin/sh", "-c", "printf '%s' \"$1\"", "probe", "NVIDIA GPU" }, "NVIDIA GPU"));
#endif
    {
        TrackProcessor track;
        track.prepareToPlay(48000.0, 256);
        check("direct_track_prepare_publishes_rate_and_block", track.getSampleRate() == 48000.0 && track.getBlockSize() == 256);
        track.prepareToPlay(44100.0, 512);
        check("direct_track_reprepare_updates_rate_and_block", track.getSampleRate() == 44100.0 && track.getBlockSize() == 512);
    }
    {
        TrackProcessor track;
        track.prepareToPlay(48000.0, 64);
        track.setVolume(1.0f);
        track.setPan(0.0f);
        track.addSend("stereo-isolation-probe");
        juce::AudioBuffer<float> block(2, 64);
        for (int activeChannel : {0, 1})
        {
            block.clear();
            juce::FloatVectorOperations::fill(block.getWritePointer(activeChannel), 0.125f, 64);
            const bool accepted = track.tryProcessBlock(block, midi);
            check(activeChannel == 0 ? "stereo_left_only_output_preserved" : "stereo_right_only_output_preserved",
                accepted && block.getMagnitude(activeChannel, 0, 64) > 0.01f
                && block.getMagnitude(1 - activeChannel, 0, 64) == 0.0f);
            const auto& send = track.getPreFaderBuffer();
            check(activeChannel == 0 ? "stereo_left_only_prefader_send_preserved" : "stereo_right_only_prefader_send_preserved",
                send.getMagnitude(activeChannel, 0, 64) > 0.01f
                && send.getMagnitude(1 - activeChannel, 0, 64) == 0.0f);
        }
        fill(block);
        check("dual_mono_remains_centered", track.tryProcessBlock(block, midi)
            && block.getMagnitude(0, 0, 64) > 0.01f
            && block.getSample(0, 32) == block.getSample(1, 32));
        track.addTrackFX(std::make_unique<FaultProbe>(1), 48000, 64);
        block.clear();
        juce::FloatVectorOperations::fill(block.getWritePointer(0), 0.125f, 64);
        check("declared_mono_plugin_output_remains_centered", track.tryProcessBlock(block, midi)
            && block.getMagnitude(0, 0, 64) > 0.01f
            && block.getSample(0, 32) == block.getSample(1, 32));
    }
#if JUCE_LINUX || JUCE_MAC
    {
        const auto probeDirectory = directory.getChildFile(juce::String::fromUTF8("AI paths 音"));
        probeDirectory.createDirectory();
        const auto launcher = probeDirectory.getChildFile("python probe");
        launcher.replaceWithText("#!/bin/sh\nprintf '%s\\n' \"$@\" > \"$0.arguments\"\n"
            "printf '%s\\n' '{\"baseRuntimeReady\":true,\"runtimeReady\":true,\"selectedBackend\":\"cpu\"}'\n", false, false, "\n");
        launcher.setExecutePermission(true);
        StemSeparator separator;
        const auto modelDirectory = probeDirectory.getChildFile("models with spaces");
        const auto capabilities = separator.probeRuntimeCapabilities(launcher, modelDirectory, "model with spaces", "cpu-only");
        const auto arguments = juce::StringArray::fromLines(launcher.getSiblingFile("python probe.arguments").loadFileAsString());
        check("ai_runtime_probe_preserves_unquoted_paths_and_arguments", capabilities.runtimeReady
            && arguments.size() >= 11 && arguments[1] == "--models-dir"
            && arguments[2] == modelDirectory.getFullPathName() && arguments[4] == "model with spaces"
            && arguments[0] == separator.findRuntimeProbeScript().getFullPathName());
    }
#endif
    {
        StemSeparator separator;
        const auto modelDirectory = directory.getChildFile("stem-model-readiness");
        const auto checkpoint = modelDirectory.getChildFile("BS-Roformer-SW.ckpt");
        const auto configuration = modelDirectory.getChildFile("BS-Roformer-SW.yaml");
        check("ai_stem_missing_directory_not_installed", !separator.hasRequiredModel(modelDirectory));
        modelDirectory.createDirectory();
        checkpoint.getSiblingFile("BS-Roformer-SW.ckpt.part").replaceWithText("pending weights");
        configuration.getSiblingFile("BS-Roformer-SW.yaml.part").replaceWithText("pending configuration");
        check("ai_stem_partial_downloads_not_installed", !separator.hasRequiredModel(modelDirectory));
        configuration.replaceWithText("healthy configuration");
        check("ai_stem_missing_checkpoint_not_installed", !separator.hasRequiredModel(modelDirectory));
        checkpoint.create();
        check("ai_stem_empty_checkpoint_not_installed", !separator.hasRequiredModel(modelDirectory));
        checkpoint.deleteFile();
        checkpoint.createDirectory();
        check("ai_stem_checkpoint_directory_not_installed", !separator.hasRequiredModel(modelDirectory));
        checkpoint.deleteRecursively();
        checkpoint.replaceWithText("healthy weights");
        configuration.deleteFile();
        check("ai_stem_missing_configuration_not_installed", !separator.hasRequiredModel(modelDirectory));
        configuration.create();
        check("ai_stem_empty_configuration_not_installed", !separator.hasRequiredModel(modelDirectory));
        configuration.deleteFile();
        configuration.createDirectory();
        check("ai_stem_configuration_directory_not_installed", !separator.hasRequiredModel(modelDirectory));
        configuration.deleteRecursively();
        configuration.replaceWithText("healthy configuration");
        check("ai_stem_complete_checkpoint_and_configuration_installed", separator.hasRequiredModel(modelDirectory));
        const auto checkpointBytes = checkpoint.loadFileAsString();
        const auto configurationBytes = configuration.loadFileAsString();
        check("ai_stem_readiness_does_not_modify_healthy_cache", separator.hasRequiredModel(modelDirectory)
            && checkpoint.loadFileAsString() == checkpointBytes
            && configuration.loadFileAsString() == configurationBytes);
        configuration.deleteFile();
        check("ai_stem_removed_configuration_retires_readiness", !separator.hasRequiredModel(modelDirectory));
    }
    {
        StemSeparator separator;
        separator.installStartedTimeMs = juce::Time::getMillisecondCounterHiRes() - 2000.0;
        separator.aiToolsInstallWorkInProgress = true;
        separator.lastAiToolsStatus.state = "downloading_runtime";
        const auto downloading = separator.getCachedAiToolsStatusSnapshot();
        check("ai_download_elapsed_starts_before_python_launch", downloading.elapsedMs >= 2000);
        separator.installLaunchTimeMs = juce::Time::getMillisecondCounterHiRes();
        const auto installing = separator.getCachedAiToolsStatusSnapshot();
        check("ai_elapsed_does_not_reset_at_python_launch", installing.elapsedMs >= downloading.elapsedMs);
        separator.aiToolsInstallWorkInProgress = false;
    }
    {
        const juce::String cpu = "Agent 1\nDevice Type: CPU\nSegment: GLOBAL; FLAGS: FINE GRAINED\nSize: 127098492(0x0) KB\nAllocatable: TRUE\n";
        const juce::String gpu = "Agent 2\nDevice Type: GPU\nSegment: GLOBAL; FLAGS: COARSE GRAINED\nSize: 102400000(0x0) KB\nAllocatable: TRUE\nSegment: GLOBAL; FLAGS: EXTENDED FINE GRAINED\nSize: 102400000(0x0) KB\nAllocatable: TRUE\n";
       #if JUCE_LINUX
        juce::StringArray attempted;
        const auto launch = [&](const juce::StringArray& command)
        {
            attempted.add(command.joinIntoString(" "));
            return command[0].startsWith("/opt/rocm/bin/");
        };
        check("rocm_probe_tries_sdk_on_missing_path_and_preserves_arguments",
              OpenStudioAI::startHardwareProbe({ "rocminfo" }, launch)
              && OpenStudioAI::startHardwareProbe({ "rocm-smi", "--showmeminfo", "vram" }, launch)
              && attempted == juce::StringArray{ "rocminfo", "/opt/rocm/bin/rocminfo",
                                                "rocm-smi --showmeminfo vram", "/opt/rocm/bin/rocm-smi --showmeminfo vram" });
        attempted.clear();
        check("rocm_probe_prefers_path_and_limits_fallback_to_sdk_tools",
              OpenStudioAI::startHardwareProbe({ "rocminfo" }, [](const juce::StringArray& args) { return args[0] == "rocminfo"; })
              && !OpenStudioAI::startHardwareProbe({ "nvidia-smi" }, launch)
              && !OpenStudioAI::startHardwareProbe({ "/custom/rocminfo" }, launch)
              && attempted == juce::StringArray{ "nvidia-smi", "/custom/rocminfo" });
       #endif
        check("rocm_shared_memory_excludes_cpu_and_aliases", OpenStudioAI::rocmGpuPoolMemoryMb(cpu + gpu) == 100000);
        check("rocm_cpu_pools_are_not_gpu_memory", OpenStudioAI::rocmGpuPoolMemoryMb(cpu) == 0);
        const juce::String gpuArch = "Agent 2\nName: gfx1151\nDevice Type: GPU\n";
        check("rocm_architecture_excludes_cpu_agents", OpenStudioAI::rocmGpuArchitecture("Agent 1\nName: gfx000\nDevice Type: CPU\n" + gpuArch) == "gfx1151");
        check("rocm_architecture_rejects_ambiguous_gpu_selection", OpenStudioAI::rocmGpuArchitecture(gpuArch + "Agent 3\nName: gfx1100\nDevice Type: GPU\n").isEmpty());
        check("linux_diffusers_avoids_rocm71_on_gfx1151",
              OpenStudioAI::linuxDiffusersTorchBackend(false, true, gpuArch) == "cpu");
        check("linux_diffusers_keeps_other_backends",
              OpenStudioAI::linuxDiffusersTorchBackend(false, true, gpuArch.replace("gfx1151", "gfx1100")) == "rocm7.1"
              && OpenStudioAI::linuxDiffusersTorchBackend(true, true, gpuArch) == "cu128"
              && OpenStudioAI::linuxDiffusersTorchBackend(false, false, {}) == "cpu");
        StemSeparator::HardwareStatus hardware;
        hardware.gpuArchitecture = "gfx1151";
        const auto details = StemSeparator::hardwareStatusToVar(hardware);
        check("native_hardware_reports_platform_and_gpu_architecture", details["platform"].toString().isNotEmpty()
              && details["gpuArchitecture"].toString() == "gfx1151");
    }
    runBasicPitchRegression(directory, check);
    runFieldTestRegression(directory, check);
    runAudioFileConversionRegression(directory, check);
    runRecordingRecoveryRegression(directory, check);
    {
        TrackProcessor track;
        auto plugin = std::make_unique<FaultProbe>();
        juce::AudioProcessorParameter* knob = new juce::AudioParameterFloat(juce::ParameterID("gain", 1), "Gain", 0.0f, 1.0f, 0.25f);
        plugin->addProbeParameter(knob);
        auto* processor = plugin.get();
        track.addTrackFX(std::move(plugin), 48000, 64);
        auto route = track.getOrCreatePluginAutomationRoute("plugin_track_0_0");
        TrackProcessor::PluginAutomationRouteSnapshot routes { route };
        const auto apply = [&] { track.applyPluginAutomationForProcessor(processor, false, 0, 1.0, &routes); };
        route->automation->setPoints({ { 0.0, 0.2f } });
        route->automation->setMode(AutomationMode::Read);
        apply();
        check("plugin_automation_read_applies_curve", std::abs(knob->getValue() - 0.2f) < 1.0e-6f);
        knob->setValueNotifyingHost(0.9f); apply();
        check("plugin_read_reclaims_a_manually_changed_knob", std::abs(knob->getValue() - 0.2f) < 1.0e-6f);
        track.discardPluginParameterEdits(processor);
        route->automation->setMode(AutomationMode::Off);
        knob->setValue(0.73f); apply();
        check("plugin_automation_off_preserves_manual_knob", std::abs(knob->getValue() - 0.73f) < 1.0e-6f);
        route->automation->setMode(AutomationMode::Touch);
        knob->beginChangeGesture(); knob->setValueNotifyingHost(0.81f); apply();
        check("plugin_editor_touch_wins_before_frontend_delivery", std::abs(knob->getValue() - 0.81f) < 1.0e-6f);
        knob->endChangeGesture();
        juce::Array<juce::var> edits;
        track.drainPluginParameterEdits("probe", edits);
        check("plugin_editor_short_gesture_captured_in_order", edits.size() == 3
            && edits[0].getProperty("phase", "").toString() == "begin"
            && edits[1].getProperty("phase", "").toString() == "value"
            && edits[2].getProperty("phase", "").toString() == "end"
            && edits[1].getProperty("param", "").toString() == "plugin_track_0_0"
            && std::abs(static_cast<float>(edits[1].getProperty("value", 0.0)) - 0.81f) < 1.0e-6f);
        apply();
        check("plugin_touch_release_returns_to_unchanged_read_curve", std::abs(knob->getValue() - 0.2f) < 1.0e-6f);
        edits.clear(); track.drainPluginParameterEdits("probe", edits);
        check("plugin_read_does_not_record_itself", edits.isEmpty());
        route->automation->clear(); knob->setValue(0.64f); apply();
        check("empty_plugin_lane_preserves_saved_knob", std::abs(knob->getValue() - 0.64f) < 1.0e-6f);
        knob->setValueNotifyingHost(0.5f);
        track.discardPluginParameterEdits(processor);
        track.drainPluginParameterEdits("probe", edits);
        check("plugin_restore_discards_edit_echoes", edits.isEmpty());
        track.removeTrackFX(0); edits.clear(); track.drainPluginParameterEdits("probe", edits);
        check("removed_plugin_cannot_emit_stale_automation", edits.isEmpty() && track.getNumTrackFX() == 0);
    }
    {
        ScopedAssertionLog assertionLog;
        OpenStudioNAMRack rack;
        juce::AudioBuffer<float> lowRateProbe(2, 256);
        bool finiteLowRate = true;
        for (const auto rate : {8000.0, 22050.0, 44100.0, 48000.0})
        {
            rack.prepareToPlay(rate, 256);
            rack.preEqEnabled.store(1.0f);
            rack.eqEnabled.store(1.0f);
            for (int block = 0; block < 32; ++block)
            {
                rack.preEqLPFHz.store(block < 16 ? 20000.0f : 3000.0f);
                rack.eqLPFHz.store(block < 16 ? 20000.0f : 3000.0f);
                fill(lowRateProbe);
                rack.processBlock(lowRateProbe, midi);
                for (int channel = 0; channel < 2; ++channel)
                    for (int sample = 0; sample < 256; ++sample)
                        finiteLowRate = finiteLowRate && std::isfinite(lowRateProbe.getSample(channel, sample));
            }
            rack.releaseResources();
        }
        check("nam_low_rate_tone_filter_output_is_finite", finiteLowRate);
        check("nam_rate_changes_and_cutoff_smoothing_do_not_assert", assertionLog.assertions.load() == 0);
        OpenStudioBuiltInAutomationDescriptor descriptor;
        check("nam_gain_is_automatable", getOpenStudioBuiltInAutomationDescriptor(&rack, "ampGainDb", descriptor));
        setOpenStudioBuiltInParameterValue(&rack, "ampGainDb", 7.5f);
        setOpenStudioBuiltInParameterValue(&rack, "delayMix", 0.37f);
        juce::MemoryBlock state;
        rack.getStateInformation(state);
        OpenStudioNAMRack reopened;
        reopened.setStateInformation(state.getData(), static_cast<int>(state.getSize()));
        check("nam_changed_knobs_survive_new_instance_state_roundtrip",
            std::abs(reopened.ampGainDb.load() - 7.5f) < 1.0e-6f
            && std::abs(reopened.delayMix.load() - 0.37f) < 1.0e-6f);
        check("nam_configuration_is_not_automation", !getOpenStudioBuiltInAutomationDescriptor(&rack, "instrumentProfile", descriptor));
        OpenStudioDelay delay;
        check("built_in_delay_mix_is_automatable", getOpenStudioBuiltInAutomationDescriptor(&delay, "mix", descriptor));
        OpenStudioSaturator saturator;
        check("oversampling_topology_is_not_automation", !getOpenStudioBuiltInAutomationDescriptor(&saturator, "oversampleMode", descriptor));
    }
    {
        TrackProcessor track;
        auto instrument = std::make_unique<FaultProbe>();
        juce::AudioProcessorParameter* knob = new juce::AudioParameterFloat(juce::ParameterID("gain", 1), "Gain", 0.0f, 1.0f, 0.25f);
        instrument->addProbeParameter(knob);
        auto* processor = instrument.get();
        track.setInstrument(std::move(instrument), 48000, 64);
        auto route = track.getOrCreatePluginAutomationRoute("plugin_instrument_0_0");
        check("instrument_automation_route_resolves", route != nullptr);
        if (route)
        {
            TrackProcessor::PluginAutomationRouteSnapshot routes { route };
            route->automation->setPoints({ { 0.0, 0.6f } });
            route->automation->setMode(AutomationMode::Read);
            track.applyPluginAutomationForProcessor(processor, false, -1, 1.0, &routes);
            check("instrument_automation_read_applies", std::abs(knob->getValue() - 0.6f) < 1.0e-6f);
            knob->beginChangeGesture(); knob->setValueNotifyingHost(0.4f); knob->endChangeGesture();
            juce::Array<juce::var> edits;
            track.drainPluginParameterEdits("probe", edits);
            check("instrument_editor_gesture_uses_dedicated_identity", edits.size() == 3
                && edits[1].getProperty("param", "").toString() == "plugin_instrument_0_0");
            track.addTrackFX(std::make_unique<FaultProbe>(), 48000, 64);
            track.addTrackFX(std::make_unique<FaultProbe>(), 48000, 64);
            track.reorderTrackFX(0, 1);
            check("instrument_automation_unaffected_by_fx_reorder", track.findPluginAutomationRoute("plugin_instrument_0_0") != nullptr);
            track.clearInstrument();
            check("instrument_removal_retires_automation", track.findPluginAutomationRoute("plugin_instrument_0_0") == nullptr
                && track.getNumTrackFX() == 2);
        }
    }
    {
        StemSeparator separator;
        StemSeparator::RuntimeCapabilities capabilities;
        capabilities.musicGenerationReady = true;
        capabilities.musicGenerationLayoutValid = true;
        capabilities.musicGenerationAvailableProfiles.add("ace-diffusers");
        const auto executable = OpenStudioRuntime::executableFile();
        const auto refresh = [&]
        {
            return separator.buildAiToolsStatus(executable, executable, executable, capabilities, {}, true, true);
        };
        const auto ready = refresh();
        check("ai_first_probe_reports_ready_music_without_second_refresh",
              ready.message == "AI tools are ready." && ready.stepLabel == ready.message
              && ready.activityLines.size() == 1 && ready.activityLines[0] == ready.message
              && ready.installedFeatures.contains("audioGeneration"));
        separator.lastAiToolsStatus = ready;
        capabilities.musicGenerationReady = false;
        capabilities.musicGenerationStatusMessage = "ACE-Step model files are missing.";
        capabilities.musicGenerationFailureCode = "music_generation_model_missing";
        const auto missing = refresh();
        check("ai_refresh_retires_previous_music_readiness_and_publishes_reason",
              missing.available && missing.installedFeatures.contains("stemSeparation")
              && !missing.installedFeatures.contains("audioGeneration")
              && missing.message == capabilities.musicGenerationStatusMessage
              && missing.musicGenerationFailureCode == capabilities.musicGenerationFailureCode);
    }
    {
        StemSeparator separator;
        StemSeparator::AiToolsStatus probe;
        probe.state = "ready";
        const auto beforeSetup = separator.aiToolsStatusRevision;
        separator.updateCachedAiToolsStatus([] (StemSeparator::AiToolsStatus& status)
        {
            status.state = "installing";
            status.requestedModelId = "minimax-music-3";
            status.requestedModelVariant = "int8";
            status.stepLabel = "Downloading model";
        });
        separator.publishStatusRefresh(probe, beforeSetup);
        check("ai_status_probe_preserves_new_setup_identity_and_progress",
              separator.lastAiToolsStatus.requestedModelId == "minimax-music-3"
              && separator.lastAiToolsStatus.requestedModelVariant == "int8"
              && separator.lastAiToolsStatus.stepLabel == "Downloading model");
        separator.updateCachedAiToolsStatus([] (StemSeparator::AiToolsStatus& status)
        {
            status.state = "cancelled";
        });
        separator.publishStatusRefresh(probe, beforeSetup);
        check("ai_status_probe_preserves_setup_terminal_result",
              separator.lastAiToolsStatus.state == "cancelled");
        separator.aiToolsInstallWorkInProgress = true;
        separator.publishStatusRefresh(probe, separator.aiToolsStatusRevision);
        check("ai_status_probe_does_not_publish_during_install",
              separator.lastAiToolsStatus.state == "cancelled");
        separator.aiToolsInstallWorkInProgress = false;
        separator.updateCachedAiToolsStatus([] (StemSeparator::AiToolsStatus& status)
        {
            status.state = "idle";
            status.requestedModelId.clear();
        });
        separator.publishStatusRefresh(probe, separator.aiToolsStatusRevision);
        check("ai_status_fresh_idle_probe_publishes_and_releases_refresh",
              separator.lastAiToolsStatus.state == "ready" && ! separator.statusRefreshInFlight);
        for (const auto* terminalState : { "error", "cancelled" })
        {
            separator.updateCachedAiToolsStatus([terminalState] (StemSeparator::AiToolsStatus& status)
            {
                status.state = terminalState;
                status.lastPhase = terminalState[0] == 'e' ? "stable_audio_import" : "cancelled";
                status.requestedModelId = "stable-audio-3-medium";
                status.available = false; // Other tools have not finished probing yet.
                status.error = "Setup did not finish";
            });
            probe.available = true;
            probe.runtimeVersion = "refreshed-runtime";
            separator.publishStatusRefresh(probe, separator.aiToolsStatusRevision);
            check(terminalState[0] == 'e' ? "ai_diffusers_failure_survives_other_ready_tools"
                                         : "ai_diffusers_cancellation_survives_other_ready_tools",
                  separator.lastAiToolsStatus.state == terminalState
                  && separator.lastAiToolsStatus.requestedModelId == "stable-audio-3-medium"
                  && separator.lastAiToolsStatus.error == "Setup did not finish"
                  && separator.lastAiToolsStatus.available
                  && separator.lastAiToolsStatus.runtimeVersion == "refreshed-runtime"
                  && ! separator.statusRefreshInFlight);
        }
        check("ai_model_failure_prefers_worker_diagnostic",
              separator.diffusersFailureDetail("warning: anonymous access\nSetup failed: insufficient RAM\ncleanup") == "insufficient RAM"
              && separator.diffusersFailureDetail("ERROR: network\nERROR: no space") == "no space"
              && separator.diffusersFailureDetail("runtime error") == "runtime error");
        const auto parsed = separator.applyDiffusersSetupProgress(
            R"(OPENSTUDIO_SETUP_PROGRESS {"stage":"Downloading model files","bytesDownloaded":3221225472,"bytesTotal":12884901888,"bytesCached":2147483648})", probe);
        check("ai_hub_progress_preserves_large_byte_counts",
              parsed && probe.bytesDownloaded == 3221225472LL && probe.bytesTotal == 12884901888LL
              && probe.bytesCached == 2147483648LL && probe.progress == 0.25f && probe.stepLabel == "Downloading model files");
        separator.applyDiffusersSetupProgress(
            R"(OPENSTUDIO_SETUP_PROGRESS {"stage":"Checking model can load","bytesDownloaded":0,"bytesTotal":0})", probe);
        check("ai_hub_validation_clears_previous_transfer_progress",
              probe.bytesTotal == 0 && probe.bytesCached == 0 && probe.progress == 0.0f && probe.downloadHint.isEmpty());
        check("ai_hub_malformed_progress_does_not_erase_current_step",
              ! separator.applyDiffusersSetupProgress("OPENSTUDIO_SETUP_PROGRESS {", probe)
              && probe.stepLabel == "Checking model can load");
    }
    {
        juce::PluginDescription catalog;
        catalog.name = "Identity fixture";
        catalog.pluginFormatName = "VST3";
        catalog.fileOrIdentifier = directory.getChildFile("Multi.vst3").getFullPathName();
        catalog.uniqueId = 101;
        catalog.deprecatedUid = 11;
        auto second = catalog;
        second.uniqueId = 202;
        second.deprecatedUid = 22;
        auto runtime = second;
        runtime.fileOrIdentifier = juce::File(catalog.fileOrIdentifier)
            .getChildFile("Contents/x86_64-win/Multi.vst3").getFullPathName();
        const juce::Array<juce::PluginDescription> candidates { catalog, second };
        check("plugin_identity_preserves_exact_class_across_bundle_binary_paths",
            runtime.createIdentifierString() != second.createIdentifierString()
            && PluginManager::resolvePluginIdentifier(runtime, candidates) == second.createIdentifierString());
        check("plugin_identity_preserves_existing_catalog_identifiers",
            PluginManager::resolvePluginIdentifier(second, candidates) == second.createIdentifierString());
        auto unknown = runtime;
        unknown.uniqueId = 303; // Same name, same module, even a colliding legacy ID.
        check("plugin_identity_does_not_substitute_an_unknown_class",
            PluginManager::resolvePluginIdentifier(unknown, candidates) == unknown.createIdentifierString());
        auto otherModule = runtime;
        otherModule.fileOrIdentifier = directory.getChildFile("Other.vst3").getFullPathName();
        check("plugin_identity_does_not_substitute_another_module",
            PluginManager::resolvePluginIdentifier(otherModule, candidates) == otherModule.createIdentifierString());
        auto otherFormat = runtime;
        otherFormat.pluginFormatName = "CLAP";
        check("plugin_identity_does_not_substitute_another_format",
            PluginManager::resolvePluginIdentifier(otherFormat, candidates) == otherFormat.createIdentifierString());
    }
    {
        const auto script = directory.getChildFile("state-roundtrip.jsfx");
        const bool written = script.replaceWithText(
            "desc:OpenStudio state fixture\nslider1:1<0,1,0.001>Gain\n@sample\nspl0 *= slider1; spl1 *= slider1;\n");
        JSFXProcessor original;
        const bool loaded = written && original.loadScript(script.getFullPathName());
        const bool edited = loaded && original.setSliderValue(0, 0.375);
        juce::MemoryBlock state;
        original.getStateInformation(state);
        JSFXProcessor restored;
        restored.setStateInformation(state.getData(), static_cast<int>(state.getSize()));
        restored.prepareToPlay(48000.0, 64);
        juce::AudioBuffer<float> block(2, 64);
        fill(block);
        restored.processBlock(block, midi);
        check("jsfx_new_state_restores_script_controls_and_processing", edited && state.getSize() > 0
            && restored.isScriptLoaded() && restored.getScriptPath() == script.getFullPathName()
            && std::abs(block.getSample(0, 63) - 0.046875f) < 0.000001f
            && std::abs(block.getSample(1, 63) - 0.046875f) < 0.000001f);
    }
    {
        const auto audio = directory.getChildFile("peak-source.bin");
        audio.replaceWithText("fixture identity only");
        const auto file = PeakCache::getPeakFilePath(audio);
        PeakCache cache;
        PeakCache::CacheEntry entry;
        entry.numChannels = 1; entry.totalSamples = 64; entry.sampleRate = 48000;
        for (const int stride : { 64, 256, 1024, 4096 })
            entry.levels.push_back({ stride, 1, 1, { -0.25f, 0.5f } });
        const auto write = [&] { return PeakCache::writeToFile(file, entry, audio.getSize(), audio.getLastModificationTime().toMilliseconds()); };
        PeakCache::CacheEntry loaded;
        check("peak_cache_atomic_round_trip", write() && cache.hasCachedPeaks(audio)
            && cache.loadFromFile(file, audio, loaded) && loaded.levels[0].data == entry.levels[0].data);
        entry.levels[0].numPeaks = std::numeric_limits<int>::max();
        check("peak_cache_rejects_oversized_count_before_allocation", write() && !cache.hasCachedPeaks(audio)
            && !cache.loadFromFile(file, audio, loaded));
        entry.levels[0].numPeaks = 1; entry.sampleRate = std::numeric_limits<double>::quiet_NaN();
        check("peak_cache_rejects_invalid_rate", write() && !cache.hasCachedPeaks(audio) && !cache.loadFromFile(file, audio, loaded));
        entry.sampleRate = 48000; entry.levels[0].data[0] = std::numeric_limits<float>::infinity();
        check("peak_cache_rejects_nonfinite_values", write() && !cache.loadFromFile(file, audio, loaded));
        check("peak_requests_bound_pixel_allocation", cache.getPeaks(audio, 0, 0, std::numeric_limits<int>::max()).size() == 0
            && cache.getPeaks(audio, 64, 0, -1).size() == 0);
        cache.stopping.store(true);
        check("peak_generation_rejects_work_after_shutdown", !cache.generateSync(audio));
    }
    {
        // Local file transfer only: no network access or installer launch.
        const auto source = directory.getChildFile("update-source.bin");
        const auto target = directory.getChildFile("update-copy.bin");
        source.replaceWithText(juce::String::repeatedString("payload", 10000));
        const auto digest = juce::SHA256(source).toHexString();
        MessageThreadLifetime lifetime;
        juce::String error;
        check("updater_requires_https_and_integrity_metadata",
            AppUpdater::validateUpdateDownload("https://github.com/example/setup.exe", digest, source.getSize(), error)
            && !AppUpdater::validateUpdateDownload("http://github.com/example/setup.exe", digest, source.getSize(), error)
            && !AppUpdater::validateUpdateDownload("file:///tmp/setup.exe", digest, source.getSize(), error)
            && !AppUpdater::validateUpdateDownload("https://github.com/example/setup.exe", "", source.getSize(), error)
            && !AppUpdater::validateUpdateDownload("https://github.com/example/setup.exe", digest, 0, error));
        check("updater_rejects_missing_or_mismatched_checksum",
            AppUpdater::verifyDownloadedFileSha256(source, digest, error)
            && !AppUpdater::verifyDownloadedFileSha256(source, "", error)
            && !AppUpdater::verifyDownloadedFileSha256(source, juce::String::repeatedString("0", 64), error));
        check("updater_rejects_missing_or_mismatched_size",
            AppUpdater::verifyDownloadedFileSize(source, source.getSize(), error)
            && !AppUpdater::verifyDownloadedFileSize(source, 0, error)
            && !AppUpdater::verifyDownloadedFileSize(source, source.getSize() + 1, error));
        check("updater_transfer_publishes_complete_file", AppUpdater::downloadToFile(juce::URL(source), target, error, lifetime.token())
            && source.loadFileAsString() == target.loadFileAsString());
        target.replaceWithText("preserve previous download");
        std::atomic<bool> cancelled { true };
        check("updater_user_cancel_preserves_previous_download", !AppUpdater::downloadToFile(juce::URL(source), target, error, lifetime.token(), &cancelled)
            && target.loadFileAsString() == "preserve previous download");
        juce::int64 progressBytes = 0;
        check("updater_reports_download_progress", AppUpdater::downloadToFile(juce::URL(source), target, error, lifetime.token(), nullptr,
            [&](juce::int64 bytes) { progressBytes = bytes; }) && progressBytes > 0);
        target.replaceWithText("preserve previous download");
        lifetime.invalidate();
        check("updater_cancel_preserves_previous_download", !AppUpdater::downloadToFile(juce::URL(source), target, error, lifetime.token())
            && target.loadFileAsString() == "preserve previous download");
        AppUpdater updater;
        check("updater_equal_release_not_newer", AppUpdater::compareVersions("v0.1.01", "0.1.01") == 0
            && AppUpdater::compareVersions("0.1.1", "0.1.01") == 0
            && AppUpdater::compareVersions("0.1.1.0", "0.1.01") == 0);
        check("updater_only_newer_release_qualifies", AppUpdater::compareVersions("0.1.0", "0.1.01") < 0
            && AppUpdater::compareVersions("0.1.02", "0.1.01") > 0);
        juce::DynamicObject::Ptr sameVersion = new juce::DynamicObject();
        sameVersion->setProperty("version", updater.getCurrentVersion());
        check("updater_same_version_download_rejected_before_network", updater.performDownload(juce::var(sameVersion.get()))["status"].toString() == "up-to-date");
        updater.downloadedUpdate = juce::var(sameVersion.get());
        check("updater_same_version_install_rejected_before_launch", updater.performInstall()["status"].toString() == "up-to-date");
       #if JUCE_DEBUG
        int developmentReplies = 0;
        const auto rejected = [&](const juce::var& status) { if (status["status"].toString() == "development") ++developmentReplies; };
        updater.checkForUpdates(false, rejected);
        updater.checkForUpdates(true, rejected);
        updater.downloadUpdate(rejected);
        updater.installDownloadedUpdate(rejected);
        check("updater_development_never_offers_or_launches_installer", developmentReplies == 4
            && !updater.checkInProgress.load() && !updater.installInProgress.load());
       #endif
        updater.shutdown();
        int completions = 0;
        updater.checkForUpdates(true, [&](const juce::var&) { ++completions; });
        check("updater_rejects_new_jobs_after_shutdown", !updater.checkInProgress.load() && completions == 0);
    }
    {
        const auto successors = [](const juce::String& id) {
            return id == "a" ? juce::StringArray { "b" } : id == "b" ? juce::StringArray { "c" } : juce::StringArray();
        };
        check("native_routing_rejects_self_and_multi_stage_feedback", sendWouldCreateCycle("a", "a", successors)
            && sendWouldCreateCycle("c", "a", successors) && !sendWouldCreateCycle("a", "c", successors));
        const auto deep = juce::String::repeatedString("[", 65) + "0" + juce::String::repeatedString("]", 65);
        check("project_json_depth_rejected_before_recursive_parser", !hasBoundedJsonEnvelope(deep)
            && hasBoundedJsonEnvelope("{\"tracks\":[],\"text\":\"[{}]\\\"\"}")
            && !hasBoundedJsonEnvelope("{]\""));
    }
    {
        juce::MemoryBlock output;
        bool rejected = true;
        for (const auto* invalid : { "-1.", "2147483647.", "67108865.", "1.", "1.???", "1.AAextra", "1.++", "00.", "x.AA", "1.A/" })
            rejected = !PluginStateValidation::decode(invalid, output) && rejected;
        check("plugin_state_rejects_allocation_prefix_and_malformed_encoding", rejected);
        bool roundTrips = true;
        for (size_t length = 0; length < 256; ++length)
        {
            juce::MemoryBlock input(length);
            for (size_t byte = 0; byte < length; ++byte) static_cast<char*>(input.getData())[byte] = static_cast<char>(byte + length);
            roundTrips = PluginStateValidation::decode(input.toBase64Encoding(), output) && output == input && roundTrips;
        }
        check("plugin_state_valid_juce_encoding_round_trips_all_padding_lengths", roundTrips);
    }
    {
        OwnedBackgroundTasks work;
        int completions = 0;
        auto completion = work.guardCompletion(std::function<void(juce::var)>([&](juce::var) { ++completions; }));
        (*completion)(true);
        check("owned_media_completion_accepts_live_owner", completions == 1);
        juce::WaitableEvent entered;
        std::atomic<bool> joined { false }, queuedRan { false };
        work.addJob([&work, &entered, &joined] {
            const auto alive = work.token();
            entered.signal();
            while (MessageThreadLifetime::accepts(alive)) juce::Thread::sleep(1);
            joined = true;
        });
        const bool started = entered.wait(2000);
        work.addJob([&] { queuedRan = true; });
        work.shutdown();
        check("owned_media_shutdown_joins_before_dependency_release", started && joined.load());
        check("owned_media_shutdown_discards_queued_work", !queuedRan.load());
        (*completion)(true); // A queued message-thread completion after shutdown.
        check("owned_media_completion_rejects_retired_owner", completions == 1);
    }
    {
        TrackProcessor track;
        juce::AudioBuffer<float> normal(2, 64);
        fill(normal);
        check("unprepared_rejected", !track.tryProcessBlock(normal, midi) && normal.getMagnitude(0, 64) == 0.0f);
        track.setRateAndBufferSizeDetails(48000, 64);
        track.prepareToPlay(48000, 64);
        auto processor = std::make_unique<FaultProbe>(4);
        auto* probe = processor.get();
        track.addTrackFX(std::move(processor), 48000, 64);
        auto* scratch = track.fxProcessBuffer.getWritePointer(0);
        auto* automation = track.automationGainBuffer.getWritePointer(0);
        auto* preFader = track.preFaderBuffer.getWritePointer(0);
        for (int samples : { 1, 8, 63, 64, 65, 512, 65537 })
        {
            juce::AudioBuffer<float> block(2, samples);
            fill(block);
            const auto previousCalls = probe->calls.load();
            const bool accepted = track.tryProcessBlock(block, midi);
            check(samples <= 64 ? "prepared_or_short_block" : "oversized_rejected_before_plugin",
                  samples <= 64 ? accepted && probe->calls == previousCalls + 1
                    : !accepted && probe->calls == previousCalls && block.getMagnitude(0, samples) == 0.0f);
        }
        check("callback_scratch_identity_unchanged", scratch == track.fxProcessBuffer.getWritePointer(0)
            && automation == track.automationGainBuffer.getWritePointer(0)
            && preFader == track.preFaderBuffer.getWritePointer(0));
        // The hosted four-channel fixture expands the prepared track contract;
        // a three-channel input is valid and is adapted by TrackProcessor.
        for (int channels : { 0, track.getProcessingChannelCount() + 1, 65 })
        {
            juce::AudioBuffer<float> block(channels, 64);
            check("invalid_track_channels_rejected", !track.tryProcessBlock(block, midi));
        }
        juce::AudioBuffer<float> multichannel(3, 64);
        fill(multichannel);
        check("prepared_multichannel_input_accepted", track.tryProcessBlock(multichannel, midi)
            && ProcessorSafety::isFinite(multichannel));
        fill(normal);
        check("valid_block_recovers_after_contract_fault", track.tryProcessBlock(normal, midi)
            && ProcessorSafety::isFinite(normal) && normal.getMagnitude(0, 64) > 0.0f);
        normal.setSample(0, 0, std::numeric_limits<float>::infinity());
        check("invalid_input_rejected_before_dsp", !track.tryProcessBlock(normal, midi));
        track.releaseResources();
        check("released_processor_rejected", !track.tryProcessBlock(normal, midi));
        track.prepareToPlay(44100, 128);
        fill(normal);
        check("device_reprepare_recovers", track.tryProcessBlock(normal, midi));
    }
    for (int failureMode : { 1, 2, 3 })
    {
        TrackProcessor track;
        track.setRateAndBufferSizeDetails(48000, 64);
        track.prepareToPlay(48000, 64);
        auto processor = std::make_unique<FaultProbe>();
        auto* probe = processor.get();
        track.addTrackFX(std::move(processor), 48000, 64);
        juce::AudioBuffer<float> block(2, 64);
        fill(block);
        track.processBlock(block, midi);
        probe->mode = failureMode;
        fill(block);
        track.processBlock(block, midi);
        const auto faultCalls = probe->calls.load();
        bool finite = ProcessorSafety::isFinite(block);
        for (int index = 0; index < 100; ++index)
        {
            fill(block);
            track.processBlock(block, midi);
            finite = finite && ProcessorSafety::isFinite(block);
        }
        check("fault_is_finite_and_quarantined_without_retry_loop", finite && probe->calls == faultCalls);
        track.publishRealtimeStateSnapshots();
        fill(block);
        track.processBlock(block, midi);
        check("publication_does_not_clear_quarantine", probe->calls == faultCalls);
        track.bypassTrackFX(0, true);
        probe->mode = 0;
        track.bypassTrackFX(0, false);
        fill(block);
        track.processBlock(block, midi);
        check("explicit_reset_can_recover", probe->calls > faultCalls && ProcessorSafety::isFinite(block));
    }
    {
        TrackProcessor track;
        track.setRateAndBufferSizeDetails(48000, 64);
        track.prepareToPlay(48000, 64);
        auto processor = std::make_unique<FaultProbe>(65);
        auto* probe = processor.get();
        track.addTrackFX(std::move(processor), 48000, 64);
        juce::AudioBuffer<float> block(2, 64);
        fill(block);
        track.processBlock(block, midi);
        check("hosted_layout_not_silently_truncated", probe->calls == 0 && ProcessorSafety::isFinite(block));
    }
    {
        TrackProcessor track;
        track.setRateAndBufferSizeDetails(48000, 64);
        track.prepareToPlay(48000, 64);
        track.addTrackFX(std::make_unique<FaultProbe>(2, true), 48000, 64);
        track.setSidechainSource(0, "short-sidechain");
        juce::AudioBuffer<float> shortSource(2, 3), block(2, 64);
        fill(shortSource);
        auto routes = track.getSidechainRouteSnapshot();
        routes.front().buffer = &shortSource;
        track.setSidechainBuffers(&routes);
        fill(block);
        track.processBlock(block, midi);
        check("short_sidechain_zero_padded", ProcessorSafety::isFinite(block)
            && track.fxProcessBuffer.getSample(2, 2) == 0.125f
            && track.fxProcessBuffer.getSample(2, 3) == 0.0f
            && track.fxProcessBuffer.getSample(2, 63) == 0.0f);
    }
    for (const auto precision : { ProcessingPrecisionMode::Float32, ProcessingPrecisionMode::Hybrid64 })
    {
        TrackProcessor track;
        track.setRateAndBufferSizeDetails(48000, 64);
        track.setProcessingPrecisionMode(precision);
        track.prepareToPlay(48000, 64);
        auto first = std::make_unique<FaultProbe>(2, true);
        auto second = std::make_unique<FaultProbe>(2, true);
        auto* firstProbe = first.get();
        auto* secondProbe = second.get();
        track.addTrackFX(std::move(first), 48000, 64);
        track.addTrackFX(std::move(second), 48000, 64);
        track.setSidechainSource(0, "key-a");
        track.setSidechainSource(1, "key-b");
        juce::AudioBuffer<float> keyA(1, 64), keyB(2, 64), block(2, 64);
        fill(keyA); keyA.applyGain(2.0f);
        fill(keyB); keyB.applyGain(6.0f);
        auto routes = track.getSidechainRouteSnapshot();
        for (auto& route : routes)
            route.buffer = route.sourceTrackId == "key-a" ? &keyA : &keyB;
        track.setSidechainBuffers(&routes);
        const auto process = [&] { fill(block); track.processBlock(block, midi); };
        process();
        const bool independent = firstProbe->keyLeft == 0.25 && firstProbe->keyRight == 0.25
            && secondProbe->keyLeft == 0.75 && secondProbe->keyRight == 0.75;
        track.reorderTrackFX(0, 1);
        process();
        const bool reordered = track.getSidechainSource(0) == "key-b"
            && track.getSidechainSource(1) == "key-a"
            && firstProbe->keyLeft == 0.25 && secondProbe->keyLeft == 0.75;
        track.setSidechainSource(1, "new-key");
        process();
        const bool staleSourceSilent = firstProbe->keyLeft == 0.0 && firstProbe->keyRight == 0.0;
        track.removeTrackFX(1);
        process();
        const bool removed = track.getSidechainSource(0) == "key-b"
            && track.getSidechainSource(1).isEmpty() && secondProbe->keyLeft == 0.75;
        track.setSidechainBuffers(nullptr);
        process();
        check(precision == ProcessingPrecisionMode::Float32 ? "per_effect_keys_float" : "per_effect_keys_double",
            independent && reordered && staleSourceSilent && removed
            && secondProbe->keyLeft == 0.0 && secondProbe->keyRight == 0.0
            && ProcessorSafety::isFinite(block));
    }
    for (const bool monoInput : { false, true })
    {
        TrackProcessor track;
        track.setRateAndBufferSizeDetails(48000, 64);
        track.prepareToPlay(48000, 64);
        auto effect = std::make_unique<FaultProbe>(2, true, true, monoInput);
        auto* probe = effect.get();
        track.addTrackFX(std::move(effect), 48000, 64);
        track.setSidechainSource(0, "multi-bus");
        juce::AudioBuffer<float> source(2, 64), block(2, 64);
        fill(source);
        source.applyGain(2.0f);
        auto routes = track.getSidechainRouteSnapshot();
        routes.front().buffer = &source;
        track.setSidechainBuffers(&routes);
        fill(block);
        track.processBlock(block, midi);
        const int offset = monoInput ? 1 : 2;
        check(monoInput ? "sidechain_uses_input_bus_offset" : "all_auxiliary_buses_have_storage",
            probe->calls == 1 && track.getProcessorFault(false, 0) == 0
            && track.fxProcessBuffer.getSample(offset, 0) == 0.25f
            && track.fxProcessBuffer.getSample(offset + 2, 0) == 0.0f);
    }
    {
        TrackProcessor track;
        track.setRateAndBufferSizeDetails(48000, 64);
        track.prepareToPlay(48000, 64);
        std::atomic<bool> stop { false }, finite { true };
        std::atomic<int> callbacks { 0 };
        std::thread reader([&]
        {
            juce::AudioBuffer<float> block(2, 64);
            juce::MidiBuffer events;
            while (!stop.load())
            {
                fill(block);
                track.processBlock(block, events);
                if (!ProcessorSafety::isFinite(block)) finite = false;
                ++callbacks;
            }
        });
        for (int iteration = 0; iteration < 200; ++iteration)
        {
            track.addTrackFX(std::make_unique<FaultProbe>(), 48000, 64);
            track.bypassTrackFX(0, true);
            track.bypassTrackFX(0, false);
            track.removeTrackFX(0);
        }
        stop = true;
        reader.join();
        track.reclaimRetiredRealtimeGraphSnapshots();
        check("concurrent_graph_publish_remove_bypass", finite && callbacks > 0
            && track.realtimeGraphAudioReaders == 0 && track.retiredRealtimeGraphSnapshots.empty());
    }
    {
        AudioRecorder recorder;
        const auto file = directory.getChildFile("recording.wav");
        check("recording_started", recorder.startRecording("fixture", file, 48000, 2));
        check("invalid_setup_preserves_take", !recorder.startRecording("fixture", file,
            std::numeric_limits<double>::quiet_NaN(), 2) && recorder.isRecording("fixture"));
        juce::AudioBuffer<float> stereo(2, 64), mono(1, 64);
        fill(stereo);
        recorder.writeBlock("fixture", mono, 64);
        recorder.writeBlock("fixture", stereo, 65);
        recorder.writeBlock("fixture", stereo, -1);
        recorder.writeBlock("fixture", stereo, 64, 0.0);
        recorder.writeBlock("fixture", stereo, 64, 64.0 / 48000.0);
        recorder.stopRecording("fixture");
        juce::WavAudioFormat wav;
        auto stream = file.createInputStream();
        std::unique_ptr<juce::AudioFormatReader> reader(wav.createReaderFor(stream.release(), true));
        check("rejected_recording_blocks_never_read_or_append", reader && reader->lengthInSamples == 128);
    }
    {
        const auto target = directory.getChildFile("session.osproj");
        const juce::String first = "{\"tracks\":[],\"projectName\":\"first\"}";
        const juce::String second = "{\"tracks\":[],\"projectName\":\"second\"}";
        check("checked_project_first_save", ProjectFileStore::save(target, first, false, 3).wasOk());
        const auto version = directory.getChildFile("session_v2.osproj");
        const ProjectFileStore::SaveOptions newVersion { {}, true };
        check("project_new_version_never_overwrites",
              ProjectFileStore::save(version, first, false, 3, {}, newVersion).wasOk()
              && ProjectFileStore::save(version, second, false, 3, {}, newVersion).failed()
              && version.loadFileAsString() == first
              && !ProjectFileStore::recoveryFiles(version, 3).getFirst().exists());
        const auto link = directory.getChildFile("hard-linked-project.osproj");
        std::error_code ec;
        std::filesystem::create_hard_link(std::filesystem::u8path(target.getFullPathName().toRawUTF8()),
                                          std::filesystem::u8path(link.getFullPathName().toRawUTF8()), ec);
        const ProjectFileStore::SaveOptions protectedPaths { { version.getFullPathName(), link.getFullPathName() }, false };
        check("project_tab_detects_hard_link_before_backup", !ec
              && ProjectFileStore::findPathConflict(target.getFullPathName(), protectedPaths.otherPaths) == 1
              && ProjectFileStore::save(target, second, false, 3, {}, protectedPaths).failed()
              && link.loadFileAsString() == first && target.loadFileAsString() == first
              && !ProjectFileStore::recoveryFiles(target, 3).getFirst().exists());
        check("project_tab_distinguishes_independent_files",
              ProjectFileStore::findPathConflict(target.getFullPathName(), { "", "session.osproj", version.getFullPathName() }) == -1);
       #if !JUCE_WINDOWS
        const auto alias = directory.getChildFile("folder-alias");
        const auto missing = directory.getChildFile("future.osproj");
        const bool linked = directory.createSymbolicLink(alias, false);
        check("project_tab_detects_alias_before_save_as", linked
              && ProjectFileStore::findPathConflict(missing.getFullPathName(),
                    { alias.getChildFile(missing.getFileName()).getFullPathName() }) == 0);
        if (linked) alias.deleteFile();
       #if JUCE_MAC
        const auto caseVariant = directory.getChildFile("FUTURE.osproj");
        const bool distinct = !directory.getChildFile("SESSION.osproj").existsAsFile();
        check("project_missing_filename_uses_volume_case_rules",
              ProjectFileStore::findPathConflict(missing.getFullPathName(),
                  { caseVariant.getFullPathName() }) == (distinct ? -1 : 0));
       #endif
       #endif
        check("recovery_does_not_replace_explicit_save", ProjectFileStore::save(target, second, true, 3).wasOk()
            && target.loadFileAsString() == first);
        check("invalid_json_preserves_previous_project", ProjectFileStore::save(target, "{truncated", false, 3).failed()
            && target.loadFileAsString() == first);
        check("manual_save_keeps_prior_generation", ProjectFileStore::save(target, second, false, 3).wasOk()
            && target.loadFileAsString() == second);
        bool priorFound = false;
        for (const auto& file : ProjectFileStore::recoveryFiles(target, 3))
            priorFound = priorFound || (file.existsAsFile() && file.loadFileAsString() == first);
        check("prior_generation_is_loadable", priorFound);
        bool rotationValid = true;
        for (int index = 0; index < 10; ++index)
            rotationValid = rotationValid && ProjectFileStore::save(target, first, true, 3).wasOk();
        check("bounded_recovery_rotation", rotationValid && directory.findChildFiles(juce::File::findFiles,
            false, "session.osproj.recovery-*.osproj").size() == 3);
        const auto blocked = directory.getChildFile("blocked.osproj");
        blocked.createDirectory();
        check("invalid_destination_rejected", ProjectFileStore::save(blocked, first, false, 3).failed()
            && blocked.isDirectory() && target.loadFileAsString() == second);
#if JUCE_WINDOWS
        const bool readOnly = target.setReadOnly(true);
        const bool rejected = readOnly && ProjectFileStore::save(target, first, false, 3).failed();
        const bool retained = target.loadFileAsString() == second;
        const bool writableAgain = target.setReadOnly(false);
        check("failed_project_publication_retains_previous_bytes", rejected && retained && writableAgain);
#endif
    }
    {
        const auto target = directory.getChildFile("preset.ospreset");
        const auto first = juce::String::fromUTF8("{\"type\":\"NAM Rack\",\"name\":\"Clair \xc3\xa9t\xc3\xa9 \xf0\x9f\x8e\xb8\","
            "\"values\":{\"gain\":0.25},\"path\":\"C:\\\\models\\\\clean.nam\"}");
        const juce::String second = R"json([{"name":"Pitch","scale":7,"scaleMask":2741,"signalPath":1}])json";
        check("json_document_object_roundtrip", ProjectFileStore::saveJsonDocument(target, first).wasOk()
            && target.loadFileAsString() == first
            && juce::JSON::parse(target.loadFileAsString())["values"]["gain"] == juce::var(0.25));
        check("json_document_array_roundtrip", ProjectFileStore::saveJsonDocument(target, second).wasOk()
            && target.loadFileAsString() == second && juce::JSON::parse(target.loadFileAsString()).isArray());
        bool malformedRejected = true;
        for (const auto* invalid : { "{truncated", "{} trailing", "{} {}", "{\"a\":1,}",
                                    "[1,]", "{\"name\":'single quotes'}", "{\"a\":NaN}",
                                    "null", "42", "\"text\"", "" })
            malformedRejected = ProjectFileStore::saveJsonDocument(target, invalid).failed()
                && target.loadFileAsString() == second && malformedRejected;
        check("json_document_malformed_preserves_previous_bytes", malformedRejected);
        const auto deep = juce::String::repeatedString("[", 65) + "0" + juce::String::repeatedString("]", 65);
        check("json_document_nesting_limit_preserves_previous_bytes", ProjectFileStore::saveJsonDocument(target, deep).failed()
            && target.loadFileAsString() == second);
        {
            // Valid JSON beyond the production UTF-8 limit. Bulk construction
            // avoids hundreds of millions of tiny repeatedString calls in Debug.
            std::vector<char> bytes(ProjectFileStore::maximumJsonDocumentBytes + 1u, ' ');
            bytes[0] = '['; bytes[1] = ']';
            const juce::String oversized(juce::CharPointer_UTF8(bytes.data()),
                juce::CharPointer_UTF8(bytes.data() + bytes.size()));
            check("json_document_size_limit_preserves_previous_bytes", ProjectFileStore::saveJsonDocument(target, oversized).failed()
                && target.loadFileAsString() == second);
        }
        const auto invalidDirectory = directory.getChildFile("json-document-directory");
        invalidDirectory.createDirectory();
        check("json_document_invalid_destination_preserves_existing_file", ProjectFileStore::saveJsonDocument(invalidDirectory, first).failed()
            && ProjectFileStore::saveJsonDocument(directory.getChildFile("missing-parent/preset.json"), first).failed()
            && invalidDirectory.isDirectory() && target.loadFileAsString() == second);
        check("json_document_has_no_project_recovery_side_effects", directory.findChildFiles(juce::File::findFiles,
            false, "preset.ospreset.recovery-*.osproj").isEmpty());
        check("project_schema_remains_strict_for_presets", ProjectFileStore::save(target, first, false, 3).failed()
            && target.loadFileAsString() == second);
#if JUCE_WINDOWS
        const bool readOnly = target.setReadOnly(true);
        const bool rejected = readOnly && ProjectFileStore::saveJsonDocument(target, first).failed();
        const bool retained = target.loadFileAsString() == second;
        const bool writableAgain = target.setReadOnly(false);
        check("json_document_failed_publication_preserves_previous_bytes", rejected && retained && writableAgain);
#else
        if (::geteuid() != 0)
        {
            const auto publicationDirectory = directory.getChildFile("json-publication-denied");
            const auto previousFile = publicationDirectory.getChildFile("previous.json");
            const auto temporaryFile = publicationDirectory.getChildFile("pending.tmp");
            struct stat originalMode {};
            const bool prepared = publicationDirectory.createDirectory().wasOk()
                && previousFile.replaceWithText(first) && temporaryFile.replaceWithText(second)
                && ::stat(publicationDirectory.getFullPathName().toRawUTF8(), &originalMode) == 0;
            const auto path = publicationDirectory.getFullPathName();
            const juce::ScopeGuard restorePermissions {[&] {
                if (prepared) (void) ::chmod(path.toRawUTF8(), originalMode.st_mode & 07777);
            }};
            const bool denied = prepared && ::chmod(path.toRawUTF8(), 0500) == 0;
            // Both files remain writable. Only rename/unlink is denied; JUCE's
            // old copy fallback would overwrite previousFile in this scenario.
            const bool rejected = denied && !ProjectFileStore::detail::renameTemporaryFile(temporaryFile, previousFile);
            const bool retained = previousFile.loadFileAsString() == first && temporaryFile.loadFileAsString() == second;
            const bool restored = prepared && ::chmod(path.toRawUTF8(), originalMode.st_mode & 07777) == 0;
            const bool atomicFailure = rejected && retained && restored;
            check("json_document_posix_rename_failure_preserves_both_files", atomicFailure);
            posixPublicationFailureStatus = atomicFailure ? "pass" : "fail";
        }
#endif
    }
    {
        MessageThreadLifetime::Token retired;
        {
            MessageThreadLifetime owner;
            retired = owner.token();
            check("deferred_callback_live_owner", MessageThreadLifetime::accepts(retired));
        }
        check("deferred_callback_rejects_destroyed_owner", !MessageThreadLifetime::accepts(retired));
        int received = 0;
        bool messageThreadOnly = true;
        ControlSurfaceMidiInbox inbox([&](const juce::MidiMessage& message)
        {
            ++received;
            messageThreadOnly = messageThreadOnly && message.isController()
                && juce::MessageManager::getInstance()->isThisTheMessageThread();
        });
        int accepted = 0;
        std::thread producer([&]
        {
            for (int index = 0; index < 1000; ++index)
                if (inbox.push(juce::MidiMessage::controllerEvent(1, 7, index % 128))) ++accepted;
        });
        producer.join();
        check("controller_inbox_bounded_and_deferred", accepted == 255 && received == 0);
        inbox.dispatchPending();
        check("controller_commands_run_on_message_thread", received == accepted && messageThreadOnly);
        inbox.push(juce::MidiMessage::controllerEvent(1, 7, 1));
        inbox.clear();
        inbox.dispatchPending();
        check("controller_disconnect_discards_queued_commands", received == accepted);
    }
    {
        TrackProcessor track;
        std::atomic<int> accepted { 0 };
        std::array<std::thread, 4> producers;
        for (int device = 0; device < 4; ++device)
            producers[static_cast<size_t>(device)] = std::thread([&, device]
            {
                for (int note = 0; note < 100; ++note)
                    if (track.enqueueMidiMessage(juce::MidiMessage::noteOn(device + 1, note, juce::uint8(64)))) ++accepted;
            });
        for (auto& producer : producers) producer.join();
        std::array<bool, 400> seen {};
        bool unique = true;
        const auto count = track.midiQueueWriteIndex.load();
        for (int index = 0; index < count; ++index)
        {
            const auto& message = track.pendingMidiQueue[static_cast<size_t>(index)].message;
            const int key = (message.getChannel() - 1) * 100 + message.getNoteNumber();
            if (key < 0 || key >= 400 || seen[static_cast<size_t>(key)]) { unique = false; break; }
            seen[static_cast<size_t>(key)] = true;
        }
        check("concurrent_midi_producers_preserve_every_event", accepted == 400 && count == 400 && unique);
    }
    {
        ProcessorSafety barrier;
        FaultProbe probe;
        juce::AudioBuffer<double> block(2, 63);
        block.clear();
        probe.mode = 2;
        check("double_precision_nonfinite_contained", !barrier.process(probe, block, midi)
            && ProcessorSafety::isFinite(block));
        barrier.reset();
        probe.mode = 0;
        check("double_precision_explicit_reset_recovers", barrier.process(probe, block, midi));
        probe.mode = 4;
        check("finite_double_cannot_overflow_float_output", !barrier.process(probe, block, midi)
            && ProcessorSafety::isFinite(block));
    }
    for (const bool inputEffect : {false, true})
    {
        ScopedAssertionLog assertionLog;
        TrackProcessor track;
        track.setRateAndBufferSizeDetails(48000, 64);
        track.prepareToPlay(48000, 64);
        auto effect = std::make_unique<FaultProbe>(0);
        auto* probe = effect.get();
        if (inputEffect) track.addInputFX(std::move(effect), 48000, 64);
        else track.addTrackFX(std::move(effect), 48000, 64);
        juce::AudioBuffer<float> block(2, 64);
        fill(block);
        track.setInputMonitoring(true);
        track.processBlock(block, midi);
        check(inputEffect ? "zero_bus_input_midi_effect_preserves_bus_count" : "zero_bus_midi_effect_is_not_a_channel_fault",
            probe->getBusCount(true) == 0 && probe->getBusCount(false) == 0
            && (inputEffect || probe->calls == 1)
            && assertionLog.assertions.load() == 0
            && track.getProcessorFault(inputEffect, 0) == 0 && ProcessorSafety::isFinite(block));
    }
    {
        const auto recoveryRoot = directory.getChildFile("discovery");
        const auto documentId = juce::Uuid().toString();
        ProjectFileStore::RecoverySession observer(recoveryRoot);
        juce::String abandonedId;
        {
            ProjectFileStore::RecoverySession abandoned(recoveryRoot);
            abandonedId = abandoned.getId();
            check("untitled_recovery_written_without_project_path", abandoned.write(documentId, "",
                "{\"tracks\":[],\"projectName\":\"Unsaved bass session\"}", 3).wasOk());
            check("live_recovery_session_not_offered", observer.discover().size() == 0);
            check("recovery_path_traversal_rejected", abandoned.write("../unsafe", "", "{\"tracks\":[]}", 3).failed()
                && abandoned.dismiss("../unsafe").failed());
            check("malformed_recovery_does_not_replace_snapshot", abandoned.write(documentId, "", "{truncated", 3).failed());
        } // Release ownership without a normal-close marker (interrupted session).
        auto entries = observer.discover();
        check("interrupted_untitled_recovery_discovered", entries.size() == 1
            && entries[0].getProperty("sourcePath", "missing").toString().isEmpty()
            && entries[0].getProperty("projectName", "").toString() == "Unsaved bass session");
        const juce::File snapshot(entries[0].getProperty("path", "").toString());
        check("discovered_snapshot_is_loadable_project", snapshot.existsAsFile()
            && juce::JSON::parse(snapshot).getProperty("tracks", {}).isArray());
        const auto malformedLatest = snapshot.getSiblingFile("snapshot.osproj.recovery-2.osproj");
        const bool wroteMalformed = malformedLatest.replaceWithText(snapshot.loadFileAsString() + " trailing garbage")
            && malformedLatest.setLastModificationTime(juce::Time::getCurrentTime() + juce::RelativeTime::seconds(5));
        const auto afterCorruption = observer.discover();
        check("recovery_falls_back_when_newest_generation_is_invalid_json", wroteMalformed
            && afterCorruption.size() == 1 && afterCorruption[0]["path"].toString() == snapshot.getFullPathName());
        check("dismissal_retains_recovery_bytes", observer.dismiss(abandonedId + "/" + documentId).wasOk()
            && observer.discover().size() == 0 && snapshot.existsAsFile());
        {
            ProjectFileStore::RecoverySession clean(recoveryRoot);
            check("named_recovery_written", clean.write(documentId, "C:/original.osproj", "{\"tracks\":[]}", 3).wasOk());
            check("clean_recovery_marker_checked", clean.markClean().wasOk());
        }
        check("cleanly_closed_session_not_offered", observer.discover().size() == 0);
        {
            ProjectFileStore::RecoverySession session(recoveryRoot);
            check("retired_document_recovers_on_next_edit", session.write(documentId, "", "{\"tracks\":[]}", 3).wasOk()
                && session.retireDocument(documentId).wasOk()
                && session.write(documentId, "", "{\"tracks\":[],\"projectName\":\"New edit\"}", 3).wasOk());
        }
        check("edited_document_is_pending_again", observer.discover().size() == 1);
    }
    {
        AITrackEngine generation;
        generation.currentRequestId_ = "active";
        generation.currentProgress_.requestId = "active";
        generation.currentProgress_.state = "generating";
        generation.generationActive_ = true;
        generation.parseOutputLine("{\"requestId\":\"foreign\",\"state\":\"done\",\"outputFile\":\"other.wav\"}");
        check("native_ai_rejects_foreign_terminal_progress", generation.currentProgress_.state == "generating" && generation.generationActive_);
        generation.currentOutputFile_ = directory.getChildFile("partial-ai.wav");
        generation.currentOutputFile_.replaceWithText("partial WAV data");
        generation.handleWorkerExit();
        check("partial_ai_file_does_not_prove_generation_complete", generation.currentProgress_.state == "error"
            && generation.currentOutputFile_.existsAsFile());
        generation.parseOutputLine("{\"requestId\":\"active\",\"state\":\"done\"}");
        check("late_ai_terminal_message_cannot_replace_failure", generation.currentProgress_.state == "error");
        generation.currentProgress_.state = "generating";
        generation.parseOutputLine("{\"requestId\":\"active\",\"state\":\"done\",\"outputFile\":\"other.wav\"}");
        check("native_ai_rejects_unexpected_output_path", generation.currentProgress_.phase == "invalid_worker_output");
    }
    {
        // Short RF64 stems still use 0xffffffff for the 32-bit data length.
        const auto openRF64 = [] (juce::int64 dataBytes, size_t fileBytes)
        {
            juce::MemoryOutputStream file;
            file.write("RF64", 4);
            file.writeInt(-1);
            file.write("WAVEds64", 8);
            file.writeInt(28);
            file.writeInt64(88); // 96 bytes including the RF64 header
            file.writeInt64(dataBytes);
            file.writeInt64(4);
            file.writeInt(0);
            file.write("fmt ", 4);
            file.writeInt(16);
            file.writeShort(1); // PCM
            file.writeShort(2);
            file.writeInt(48000);
            file.writeInt(48000 * 4);
            file.writeShort(4);
            file.writeShort(16);
            file.write("data", 4);
            file.writeInt(-1);
            for (int frame = 1; frame <= 4; ++frame)
            {
                file.writeShort(static_cast<short>(frame * 4096));
                file.writeShort(static_cast<short>(-frame * 4096));
            }
            juce::WavAudioFormat wav;
            return std::unique_ptr<juce::AudioFormatReader>(wav.createReaderFor(
                new juce::MemoryInputStream(file.getData(), juce::jmin(fileBytes, file.getDataSize()), true), true));
        };
        const auto reader = openRF64(16, 96);
        juce::AudioBuffer<float> frames(2, 4);
        bool decoded = reader && reader->lengthInSamples == 4 && reader->numChannels == 2
            && reader->sampleRate == 48000 && reader->read(&frames, 0, 4, 0, true, true);
        for (int i = 0; decoded && i < 4; ++i)
        {
            const auto amplitude = static_cast<float>(i + 1) / 8.0f;
            decoded = std::abs(frames.getSample(0, i) - amplitude) < 0.0001f
                   && std::abs(frames.getSample(1, i) + amplitude) < 0.0001f;
        }
        check("short_rf64_ds64_decodes_four_stereo_frames", decoded);
        const auto noSamples = [&] (juce::int64 dataBytes, size_t fileBytes)
        {
            const auto invalid = openRF64(dataBytes, fileBytes);
            return !invalid || invalid->lengthInSamples == 0;
        };
        check("rf64_rejects_truncated_ds64_and_payload", noSamples(16, 30) && noSamples(16, 95));
        check("rf64_requires_odd_payload_padding", noSamples(15, 95));
        check("rf64_rejects_oversized_and_negative_ds64_lengths",
              noSamples(20, 96) && noSamples(-8, 96) && noSamples(std::numeric_limits<juce::int64>::max(), 96));
    }
    for (int failureMode : { 1, 2 })
    {
        auto status = std::make_shared<RecordingWriteStatus>();
        auto faulty = std::make_unique<StorageFaultStream>();
        auto* disk = faulty.get();
        std::unique_ptr<juce::OutputStream> stream = std::make_unique<CheckedRecordingStream>(std::move(faulty), status);
        auto* observed = stream.get();
        juce::WavAudioFormat wav;
        auto wavWriter = wav.createWriterFor(stream, juce::AudioFormatWriterOptions().withSampleRate(48000).withNumChannels(2).withBitsPerSample(16));
        auto writer = std::make_unique<CheckedRecordingWriter>(std::move(wavWriter), status, observed);
        juce::AudioBuffer<float> block(2, 128);
        fill(block);
        check("recording_checked_writer_accepts_valid_samples", writer->writeFromAudioSampleBuffer(block, 0, 128));
        const bool flushed = writer->flush();
        std::unique_ptr<juce::AudioFormatReader> reader(wav.createReaderFor(
            new juce::MemoryInputStream(disk->memory.getData(), disk->memory.getDataSize(), true), true));
        check("recording_header_flush_is_loadable_before_close", flushed
            && status->writtenSamples.load() == 128 && reader && reader->lengthInSamples == 128);
        disk->mode = failureMode;
        bool rejected = false;
        {
            ExpectedWavFailureLog expectedSeekFailure(failureMode == 2);
            rejected = failureMode == 1 ? !writer->writeFromAudioSampleBuffer(block, 0, 128) : !writer->flush();
        }
        check(failureMode == 1 ? "injected_storage_write_failure_observed" : "injected_storage_seek_flush_failure_observed",
            rejected && status->fault.load() != RecordingWriteStatus::none);
        disk->mode = 0;
        check("failed_writer_latches_without_retrying_audio", !writer->writeFromAudioSampleBuffer(block, 0, 128)
            && status->writtenSamples.load() == 128);
        writer.reset();
        check("failed_writer_finalization_status_survives_writer", status->finished.load());
    }
    for (const auto& mode : juce::StringArray { "crash", "structured", "incomplete", "done", "ordinary" })
    {
        StemSeparator separator;
        const auto logDirectory = directory.getChildFile("stem-diagnostics");
        logDirectory.createDirectory();
        if (mode != "ordinary")
        {
            separator.separationLogFile = logDirectory.getChildFile(mode + ".log");
            separator.separationLog = separator.separationLogFile.createOutputStream();
        }
        separator.lastProgress.state = "loading";
        separator.childProcess = std::make_unique<OwnedChildProcess>();
        const bool started = separator.childProcess->start({ OpenStudioRuntime::executableFile().getFullPathName(),
            "--owned-worker-fixture", logDirectory.getFullPathName(), "--owned-stem-diagnostic", mode == "ordinary" ? "structured" : mode });
        const auto deadline = juce::Time::getMillisecondCounterHiRes() + 10000;
        while (!separator.separationExitHandled && juce::Time::getMillisecondCounterHiRes() < deadline)
        { separator.pollProgress(); juce::Thread::sleep(5); }
        const auto progress = separator.pollProgress();
        if (mode == "ordinary")
        {
            check("ordinary_stem_failure_reports_reason_without_a_worker_log", started && separator.separationExitHandled
                && progress.state == "error" && progress.error.contains("model failed") && !progress.error.contains("Diagnostics:")
                && !separator.separationLog && !logDirectory.getChildFile("ordinary.log").exists());
            continue;
        }
        const auto log = separator.separationLogFile.loadFileAsString();
        const auto checkName = "stem_worker_" + mode + "_retains_diagnostics_and_terminal_state";
        check(checkName.toRawUTF8(), started
            && separator.separationExitHandled && log.contains("native dependency diagnostic")
            && log.contains("phase=load_model") && progress.state == (mode == "done" ? "done" : "error"));
        if (mode == "structured") check("stem_unterminated_json_error_is_preserved", progress.error.contains("model failed"));
       #if JUCE_WINDOWS
        if (mode == "crash") check("stem_native_crash_includes_hex_code_and_log_path",
            progress.error.contains("C0000409") && progress.error.contains(separator.separationLogFile.getFullPathName()));
       #endif
    }
    {
        StemSeparator separator;
        const auto json = juce::String::fromUTF8("{\"state\":\"error\",\"error\":\"音\"}\n");
        const std::string bytes(json.toRawUTF8());
        for (const auto byte : bytes) separator.consumeSeparationOutput(&byte, 1);
        check("stem_pipe_reassembles_split_utf8", separator.lastProgress.error == juce::String::fromUTF8("音"));
        const std::string flood(140 * 1024, 'x');
        separator.consumeSeparationOutput(flood.data(), static_cast<int>(flood.size()));
        check("stem_unterminated_line_memory_is_bounded", separator.outputBuffer.size() <= 128 * 1024);
        const std::string recovered("\n{\"state\":\"done\"}\n");
        separator.consumeSeparationOutput(recovered.data(), static_cast<int>(recovered.size()));
        check("stem_progress_recovers_after_oversized_diagnostic", separator.lastProgress.state == "done");
        const std::string fallback("{\"state\":\"loading\",\"backend\":\"cpu\",\"fallbackReason\":\"DirectML complex STFT is unsupported\"}\n");
        separator.consumeSeparationOutput(fallback.data(), static_cast<int>(fallback.size()));
        check("stem_model_backend_fallback_reason_survives_progress_parsing", separator.lastProgress.backend == "cpu"
            && separator.lastProgress.fallbackReason == "DirectML complex STFT is unsupported");
    }
    {
        const auto environmentDirectory = directory.getChildFile("owned-environment");
        environmentDirectory.createDirectory();
        const auto executable = OpenStudioRuntime::executableFile();
        const auto original = juce::SystemStats::getEnvironmentVariable("OPENSTUDIO_PROCESS_ENV_TEST", "missing");
        juce::StringPairArray environment;
        environment.set("OPENSTUDIO_PROCESS_ENV_TEST", "one-child-only");
        OwnedChildProcess child;
        const bool started = child.start({ executable.getFullPathName(), "--owned-worker-fixture",
            environmentDirectory.getFullPathName(), "--owned-worker-environment" }, 3, environment);
        std::atomic<bool> keepRunning { true };
        check("child_environment_override_delivered", started && child.waitForProcessToFinish(10000, keepRunning)
            && child.getExitCode() == 0 && environmentDirectory.getChildFile("environment.txt").loadFileAsString() == "one-child-only");
        check("child_environment_does_not_change_parent", juce::SystemStats::getEnvironmentVariable(
            "OPENSTUDIO_PROCESS_ENV_TEST", "missing") == original);
    }
#if JUCE_WINDOWS
    const bool restrictedLoopback = juce::SystemStats::getEnvironmentVariable("OPENSTUDIO_QA_ALLOW_RESTRICTED_LOOPBACK", {}) == "1"
        && AIWorkerCancellationFixture::policyDeniesLoopback();
    if (restrictedLoopback)
    {
        for (const bool awaitingAck : { false, true })
        {
            AITrackEngine generation;
            AIWorkerCancellationFixture::Pipe pipe;
            const auto request = juce::String::repeatedString("x", awaitingAck ? 512 : 4 * 1024 * 1024);
            int payloadBytes = 0;
            bool written = false, acknowledged = false;
            std::atomic<bool> returned { false };
            if (pipe.opened())
                generation.generationThread_ = std::thread([&] {
                    juce::var message(new juce::DynamicObject());
                    message.getDynamicObject()->setProperty("command", "generate");
                    message.getDynamicObject()->setProperty("params", request);
                    written = AIWorkerProtocol::writeFramedJson(pipe, message, 10000, payloadBytes, generation.stopRequested_);
                    if (written)
                    {
                        int ackBytes = 0;
                        acknowledged = !AIWorkerProtocol::readFramedJson(pipe, 10000, ackBytes, generation.stopRequested_).isVoid();
                    }
                    returned = true;
                });
            const bool stalled = pipe.opened() && (awaitingAck ? pipe.stalledRead : pipe.stalledWrite).wait(10000);
            const bool active = stalled && !returned.load();
            const auto start = juce::Time::getMillisecondCounterHiRes();
            generation.cancel();
            const auto elapsed = juce::Time::getMillisecondCounterHiRes() - start;
            check(awaitingAck ? "ai_cancel_bounds_missing_acknowledgement" : "ai_cancel_bounds_backpressured_framed_request",
                  active && returned.load() && written == awaitingAck && !acknowledged && elapsed < 2000.0
                  && pipe.peerReceivedRequest(awaitingAck, payloadBytes, request));
            auto* result = checks.getLast().getDynamicObject();
            result->setProperty("elapsedMs", elapsed);
            result->setProperty("transport", "windows-named-pipe");
        }
    }
    else for (const bool readRequest : { false, true })
    {
        AITrackEngine generation;
        juce::StreamingSocket listener;
        const bool listening = listener.createListener(0, "127.0.0.1");
        check("uncooperative_ai_socket_fixture_listens", listening);
        if (listening)
        {
            std::atomic<bool> connected { false }, finish { false }, requestReturned { false }, received { false };
            std::thread server([&] {
                if (listener.waitUntilReady(true, 3000) <= 0) return;
                std::unique_ptr<juce::StreamingSocket> connection(listener.waitForNextConnection());
                connected = connection != nullptr;
                char chunk[4096];
                while (connection && !finish.load())
                {
                    if (readRequest && connection->waitUntilReady(true, 10) > 0)
                        received = connection->read(chunk, sizeof(chunk), false) > 0 || received.load();
                    else juce::Thread::sleep(5);
                }
            });
            generation.workerPort_ = listener.getBoundPort();
            generation.currentRequestId_ = "blocked-request";
            generation.expectedScriptVersion_ = "fixture";
            generation.currentProgress_.state = "generating";
            generation.generationActive_ = true;
            const auto parameters = juce::String::repeatedString("x", readRequest ? 4096 : 4 * 1024 * 1024);
            generation.generationThread_ = std::thread([&] {
                generation.sendGenerateRequest("stable-audio-3-medium", "variation", parameters, directory.getChildFile("never-generated.wav"));
                requestReturned = true;
            });
            const auto connectDeadline = juce::Time::getMillisecondCounterHiRes() + 3000.0;
            while ((!connected.load() || (readRequest && !received.load()))
                && juce::Time::getMillisecondCounterHiRes() < connectDeadline) juce::Thread::sleep(5);
            juce::Thread::sleep(50);
            const auto cancelStart = juce::Time::getMillisecondCounterHiRes();
            generation.cancel();
            const auto elapsed = juce::Time::getMillisecondCounterHiRes() - cancelStart;
            finish = true;
            server.join();
            check(readRequest ? "ai_cancel_bounds_missing_acknowledgement" : "ai_cancel_bounds_large_request_preparation",
                connected.load() && (!readRequest || received.load()) && requestReturned.load() && elapsed < 2000.0);
            checks.getLast().getDynamicObject()->setProperty("elapsedMs", elapsed);
        }
    }
    {
        const auto workerDirectory = directory.getChildFile("owned-worker");
        workerDirectory.createDirectory();
        const auto executable = OpenStudioRuntime::executableFile();
        OwnedChildProcess independent;
        check("independent_worker_started", independent.start({ executable.getFullPathName(), "--owned-worker-fixture", workerDirectory.getFullPathName(), "--owned-worker-leaf" }));
        unsigned long descendantPid = 0;
        {
            OwnedChildProcess parent;
            check("owned_process_tree_started", parent.start({ executable.getFullPathName(), "--owned-worker-fixture", workerDirectory.getFullPathName() }));
            char byte;
            const auto readStart = juce::Time::getMillisecondCounterHiRes();
            const auto bytes = parent.readProcessOutput(&byte, 1);
            check("silent_worker_output_read_is_nonblocking", bytes == 0 && juce::Time::getMillisecondCounterHiRes() - readStart < 100.0);
            const auto deadline = juce::Time::getMillisecondCounterHiRes() + 5000.0;
            while (!workerDirectory.getChildFile("descendant.pid").existsAsFile() && juce::Time::getMillisecondCounterHiRes() < deadline)
                juce::Thread::sleep(10);
            descendantPid = static_cast<unsigned long>(workerDirectory.getChildFile("descendant.pid").loadFileAsString().getLargeIntValue());
            check("owned_descendant_created", descendantPid > 0);
        }
        auto descendant = OpenProcess(SYNCHRONIZE, FALSE, descendantPid);
        check("job_close_terminates_descendants", descendantPid > 0 && (descendant == nullptr || WaitForSingleObject(descendant, 3000) == WAIT_OBJECT_0));
        if (descendant != nullptr) CloseHandle(descendant);
        {
            const auto acknowledgementRoot = directory.getChildFile("retirement-ack");
            acknowledgementRoot.createDirectory();
            OwnedChildProcess retiring;
            const bool launched = retiring.start({ executable.getFullPathName(), "--owned-worker-fixture", acknowledgementRoot.getFullPathName() });
            const auto deadline = juce::Time::getMillisecondCounterHiRes() + 5000.0;
            while (! acknowledgementRoot.getChildFile("descendant.pid").existsAsFile() && juce::Time::getMillisecondCounterHiRes() < deadline)
                juce::Thread::sleep(10);
            check("live_owned_job_has_no_retirement_acknowledgement", launched
                && acknowledgementRoot.getChildFile("descendant.pid").existsAsFile() && ! retiring.retirementConfirmed());
            check("owned_retirement_acknowledges_the_complete_job", retiring.terminateAndWait() && retiring.retirementConfirmed());
        }
        check("stopping_one_job_leaves_other_session_alive", independent.isRunning());
        std::atomic<bool> keepRunning { true };
        std::thread cancellation([&] { juce::Thread::sleep(50); keepRunning = false; });
        const auto waitStart = juce::Time::getMillisecondCounterHiRes();
        const bool finishedNormally = independent.waitForProcessToFinish(30000, keepRunning);
        cancellation.join();
        check("owned_media_process_wait_observes_cancellation", !finishedNormally
            && juce::Time::getMillisecondCounterHiRes() - waitStart < 2000.0);
        independent.kill();
    }
    {
        AITrackEngine generation;
        const auto workerDirectory = directory.getChildFile("cancel-worker");
        workerDirectory.createDirectory();
        generation.workerProcess_ = std::make_unique<OwnedChildProcess>();
        const auto executable = OpenStudioRuntime::executableFile();
        check("cancellation_fixture_worker_started", generation.workerProcess_->start({ executable.getFullPathName(), "--owned-worker-fixture", workerDirectory.getFullPathName(), "--owned-worker-leaf" }));
        std::atomic<bool> retained { false };
        generation.generationThread_ = std::thread([&] {
            while (!generation.stopRequested_.load()) juce::Thread::sleep(1);
            const juce::ScopedLock lock(generation.lock_);
            retained = generation.workerProcess_ != nullptr;
        });
        generation.readerThread_ = std::thread([&] { generation.readerLoop(); });
        const auto start = juce::Time::getMillisecondCounterHiRes();
        generation.cancel();
        check("cancel_joins_launcher_before_retiring_process", retained.load() && !generation.workerProcess_);
        check("silent_worker_cancel_returns_without_killing_host_thread", juce::Time::getMillisecondCounterHiRes() - start < 2000.0);
    }
    {
        AITrackEngine generation;
        generation.workerProcess_ = std::make_unique<OwnedChildProcess>();
        const auto executable = OpenStudioRuntime::executableFile();
        const bool started = generation.workerProcess_->start({ executable.getFullPathName(), "--owned-worker-fixture",
            directory.getFullPathName(), "--owned-worker-leaf" });
        generation.currentProgress_.state = "error";
        std::atomic<bool> retained { false };
        generation.generationThread_ = std::thread([&] {
            while (!generation.stopRequested_.load()) juce::Thread::sleep(1);
            retained = generation.workerProcess_ != nullptr;
        });
        generation.pollProgress();
        check("terminal_ai_poll_joins_launcher_before_retiring_worker", started && retained.load() && !generation.workerProcess_);
    }
    {
        AITrackEngine generation;
        generation.workerProcess_ = std::make_unique<OwnedChildProcess>();
        const auto executable = OpenStudioRuntime::executableFile();
        const bool started = generation.workerProcess_->start({ executable.getFullPathName(), "--owned-worker-fixture",
            directory.getFullPathName(), "--owned-worker-leaf" });
        generation.currentProgress_.state = "done";
        generation.pollProgress();
        check("successful_ai_poll_retains_worker_for_warm_reuse", started
            && generation.workerProcess_ && generation.workerProcess_->isRunning());
        generation.generationActive_ = true;
        check("resource_handoff_does_not_cancel_active_generation", !generation.releaseIdleWorker()
            && generation.workerProcess_ && generation.workerProcess_->isRunning());
        generation.generationActive_ = false;
        check("resource_handoff_releases_idle_ai_worker", generation.releaseIdleWorker()
            && !generation.workerProcess_ && generation.currentProgress_.state == "done");
    }
    {
        const auto candidates = directory.getChildFile("ai-candidates");
        const auto interpreter = candidates.getChildFile("int8-fixture/Scripts/python.exe");
        interpreter.getParentDirectory().createDirectory();
        interpreter.replaceWithText("fixture only; never executed");
        const auto manifest = candidates.getChildFile("minimax-int8-qualified.json");
        juce::ReferenceCountedObjectPtr<juce::DynamicObject> profile = new juce::DynamicObject();
        profile->setProperty("schemaVersion", 1);
        profile->setProperty("state", "import_only");
        profile->setProperty("modelId", "minimax-music-3");
        profile->setProperty("policy", "minimax-int8-stage-v1");
        profile->setProperty("environment", "int8-fixture");
        auto writeProfile = [&] { manifest.replaceWithText(juce::JSON::toString(juce::var(profile.get()))); };
        writeProfile();
        check("import_only_ai_runtime_is_not_selected", AITrackEngine::qualifiedMiniMaxPython(candidates) == juce::File());
        profile->setProperty("state", "qualified-local");
        writeProfile();
        check("locally_qualified_ai_runtime_is_selected", AITrackEngine::qualifiedMiniMaxPython(candidates) == interpreter);
        profile->setProperty("environment", "int8-../../outside");
        writeProfile();
        check("ai_runtime_profile_cannot_escape_candidate_root", AITrackEngine::qualifiedMiniMaxPython(candidates) == juce::File());
        profile->setProperty("environment", "int8-missing");
        writeProfile();
        check("missing_ai_candidate_falls_back_to_base", AITrackEngine::qualifiedMiniMaxPython(candidates) == juce::File());
    }
#endif
    {
        AITrackEngine probe;
        const auto invalid = probe.getGenerationPreflight("unknown-model", "text-to-audio", "{}", [] { return false; });
        check("hardware_preflight_rejects_unknown_model_without_inference", invalid["status"].toString() == "unavailable");
        const juce::String flash = "ace-music-v1-flash";
        const auto rejectedSetup = probe.manageAceMusic("install", false, {}, false);
        check("flash_install_requires_consent", rejectedSetup["state"].toString() == "error"
              && !probe.flashTransitionActive() && !probe.flashResident());
        check("flash_launch_requires_consent", probe.manageAceMusic("start", false, {}, false)["state"].toString() == "error");
        check("flash_refuses_unknown_operation", probe.manageAceMusic("exec", true, {}, false)["state"].toString() == "error");
        check("flash_setup_respects_resource_owner", static_cast<bool>(probe.manageAceMusic("start", true, {}, true)["busy"])
              && !probe.flashResident());
        check("flash_requires_local_consent", !probe.startGeneration(flash, "text-to-music", "{}", directory));
        check("flash_rejects_source_workflows", !probe.startGeneration(flash, "variation",
            R"({"_flashLicenseAccepted":true})", directory));
        probe.currentProgress_ = {};
        probe.currentProgress_.modelId = flash;
        probe.currentProgress_.state = "generating";
        probe.generationActive_ = true;
        probe.workerProcess_ = std::make_unique<OwnedChildProcess>();
        probe.handleWorkerExit();
        check("retiring_worker_does_not_own_flash", probe.pollProgress().state == "generating" && probe.isRunning());
        probe.cancel();
        check("flash_stop_waits_for_adapter", probe.stopRequested_.load() && probe.isRunning());
        probe.generationActive_ = false;
        probe.currentProgress_.state = "done";
        probe.cancel();
        check("flash_late_stop_retains_result", probe.pollProgress().state == "done");
        probe.workerProcess_.reset();
    }
    auto report = std::make_unique<juce::DynamicObject>();
    report->setProperty("passed", passed);
    report->setProperty("checks", checks);
    report->setProperty("subjectiveAudio", "not_asserted");
    report->setProperty("hardwareDrivers", "not_asserted");
#if JUCE_WINDOWS
    report->setProperty("aiCancellationTcp", restrictedLoopback ? "not_asserted: Winsock 10013 (WSAEACCES)" : "see TCP fixture checks");
#endif
#if !JUCE_WINDOWS
    report->setProperty("posixAtomicPublicationPermissionFailure", posixPublicationFailureStatus);
#endif
#if defined(__SANITIZE_ADDRESS__)
    report->setProperty("addressSanitizer", true);
#else
    report->setProperty("addressSanitizer", false);
#endif
    const bool wrote = directory.getChildFile("result.json").replaceWithText(juce::JSON::toString(juce::var(report.release()), true));
    return passed && wrote ? 0 : 1;
}
