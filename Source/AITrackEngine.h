#pragma once

#include <JuceHeader.h>
#include <atomic>
#include <memory>
#include <string>
#include <thread>
#include "OwnedChildProcess.h"
#include "AceMusicManager.h"

struct AIGenerationProgress
{
    juce::String state { "idle" };
    float progress = 0.0f;
    juce::String phase;
    juce::String message;
    juce::String backend { "unknown" };
    juce::String outputFile;
    juce::String previewFile; // Temporary audition only. Never a completed take or journal artifact.
    juce::String modelId;
    juce::String workflowId;
    juce::String sourceClipId;
    juce::String error;
    double elapsedMs = 0.0;
    double heartbeatTs = 0.0;
    double phaseProgress = -1.0;
    double etaMs = -1.0;
    juce::String runMode;
    juce::String runtimeProfile;
    juce::String lmModel;
    juce::String statusNote;
    juce::var generationDetails;
    juce::String failureKind;
    juce::String sessionMode;
    int workerExitCode = 0;
    juce::String lastStdoutLine;
    juce::String lastStderrLine;
    juce::String attemptMode;
    int attemptIndex = 0;
    int protocolVersion = 0;
    juce::String scriptVersion;
    juce::String requestId;
    juce::String priorFailure;
    double lastProgressAgeMs = -1.0;
    juce::String tracePath;
    juce::String failureDetail;
    juce::String lmBackend;
    juce::String lmStage;
};

class AITrackEngine
{
public:
    AITrackEngine();
    ~AITrackEngine();

    bool startGeneration(const juce::String& modelId,
                         const juce::String& workflowId,
                         const juce::String& paramsJson,
                         const juce::File& outputDir);

    AIGenerationProgress pollProgress();
    void cancel();
    bool isRunning() const;
    // Called on the host control thread before another AI engine needs memory.
    bool releaseIdleWorker();
    bool hasIdleWorker() const;
    bool hasUnretiredWorker() const;
    juce::var manageAceMusic(const juce::String& action, bool accepted, const juce::File& directory, bool busy);
    bool flashTransitionActive() const { return flashManager.transitionActive(); }
    bool flashResident() const { return flashManager.ownsService(); }
    bool waitForFlashStop() { return flashManager.waitForStop(shuttingDown_); }
    // Background/control thread only. Reads hardware and checkpoint headers without loading weights.
    juce::var getGenerationPreflight(const juce::String& modelId, const juce::String& workflowId,
                                    const juce::String& paramsJson,
                                    const std::function<bool()>& cancelled) const;

private:
    friend class RuntimeSafetyRegression;
    friend class AIQualificationHarness;
    juce::File qualificationDataRoot;
    juce::NamedValueSet qualificationModelRoots, qualificationPythonPaths;
    juce::File getUserDataRoot() const;
    juce::File getUserRuntimeRoot() const;
    juce::File getStableAudioRuntimeRoot() const;
    juce::File getMusicGenerationCheckpointRoot() const;
    juce::File getStableAudioModelRoot(const juce::String& modelId) const;
    juce::File findPython() const;
    juce::File findStableAudioPython() const;
    juce::File findFlashPython() const;
    void runFlashAdapter(const juce::File& python, const juce::File& script,
                         const juce::String& workflow, const juce::String& params, const juce::File& output);
    juce::File findCompilerPython() const;
    juce::File findMiniMaxPython() const;
    static juce::File qualifiedMiniMaxPython(const juce::File& candidateRoot);
    juce::File findScript() const;
    juce::File findStableAudioScript() const;
    bool ensureWorkerAvailable(const juce::File& python, const juce::File& script, const juce::String& modelId,
                               const juce::String& optimization);
    bool sendGenerateRequest(const juce::String& modelId,
                             const juce::String& workflowId,
                             const juce::String& paramsJson,
                             const juce::File& outputFile);
    void launchGenerationTask(const juce::File& python,
                              const juce::File& script,
                              const juce::String& modelId,
                              const juce::String& workflowId,
                              const juce::String& paramsJson,
                              const juce::File& outputFile);
    bool waitForWorkerReady(int timeoutMs);
    void stopWorkerSession(bool clearProgress, bool userCancelled, bool keepGenerationActive);
    void joinGenerationThread();
    void stopWorker(bool clearProgress, bool userCancelled);
    void readerLoop();
    void parseOutputLine(const juce::String& line);
    void handleWorkerExit();
    juce::String appendProcessDetailsLocked(const juce::String& message) const;
    void setProgressErrorLocked(const juce::String& phase,
                                const juce::String& message,
                                const juce::String& failureKind);
    void resetProcessStateLocked();

    std::unique_ptr<OwnedChildProcess> workerProcess_;
    std::atomic<bool> stopRequested_ { false };
    std::atomic<bool> shuttingDown_ { false };
    std::thread readerThread_;
    std::thread generationThread_;
    std::atomic<bool> readerShouldExit_ { false };
    mutable juce::CriticalSection lock_;
    AIGenerationProgress currentProgress_;
    std::string processOutputBuffer_;
    juce::String lastProcessOutputLine_;
    juce::String lastStdoutLine_;
    juce::String lastStderrLine_;
    juce::File currentOutputFile_;
    juce::String currentRequestId_;
    juce::String recoveryJournalId_;
    juce::String expectedScriptVersion_;
    juce::String workerScriptVersion_;
    juce::String workerScriptPath_;
    juce::String workerModelId_;
    juce::String workerOptimization_;
    juce::File workerPython_;
    bool generationActive_ = false;
    bool expectedProcessExit_ = false;
    bool cancelRequested_ = false;
    bool sawStructuredOutput_ = false;
    bool loggedFirstStructuredOutput_ = false;
    bool loggedFirstOutputByte_ = false;
    bool loggedFirstOutputLine_ = false;
    bool workerReady_ = false;
    bool workerProtocolRejected_ = false;
    int workerPort_ = 0;
    int workerExitCode_ = 0;
    int workerProtocolVersion_ = 0;
    int workerPid_ = 0;
    juce::int64 generationStartedAtMs_ = 0;
    juce::int64 lastHeartbeatAtMs_ = 0;
    juce::int64 workerLaunchAtMs_ = 0;
    juce::int64 firstOutputByteAtMs_ = 0;
    juce::int64 firstOutputLineAtMs_ = 0;
    AceMusicManager flashManager;
};
