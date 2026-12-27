#pragma once
#include <JuceHeader.h>
#include <thread>
#include <string>
#include "OwnedChildProcess.h"
#include "AIRuntimeSession.h"

/**
 * StemSeparator — Source separation via Python subprocess (BS-RoFormer).
 *
 * Splits audio into up to 6 stems:
 *   - Vocals, Drums, Bass, Guitar, Piano, Other
 *
 * Uses the `audio-separator` Python package with BS-RoFormer SW model
 * for state-of-the-art quality. Runs inference in a child process,
 * communicating progress via JSON lines on stdout.
 *
 * No compile-time dependencies (ONNX Runtime not required).
 * Requires Python + audio-separator to be installed at runtime.
 */
class StemSeparator
{
public:
    StemSeparator();
    explicit StemSeparator(AIRuntimeMaintenance::SessionLease&&, bool rebuild);
    ~StemSeparator();

    struct AiToolsStatus
    {
        juce::String state { "idle" };
        float progress = 0.0f;
        int stepIndex = 0;
        int stepCount = 0;
        juce::int64 elapsedMs = 0;
        juce::int64 bytesDownloaded = 0;
        juce::int64 bytesTotal = 0;
        juce::int64 bytesCached = 0;
        juce::var storage; // Last background check of setup destinations
        bool available = false;
        bool installerAvailable = false;
        bool pythonDetected = false;
        bool scriptAvailable = false;
        bool runtimeInstalled = false;
        bool modelInstalled = false;
        bool installInProgress = false;
        bool requiresExternalPython = false;
        bool isLargeDownload = false;
        juce::String message;
        juce::String error;
        juce::String errorCode;
        juce::String statusWarning;
        juce::String statusWarningCode;
        juce::String detailLogPath;
        juce::String helpUrl;
        juce::String installSource { "downloadedRuntime" };
        juce::String buildRuntimeMode { "downloaded-runtime" };
        juce::String stepLabel;
        juce::String downloadHint;
        juce::StringArray supportedBackends;
        juce::StringArray activityLines;
        juce::String selectedBackend { "cpu" };
        juce::String runtimeVersion;
        juce::String modelVersion { "BS-Roformer-SW.ckpt" };
        juce::String aceStepVersion;
        juce::String musicGenerationModelId;
        juce::String musicGenerationModelRepoId;
        juce::String musicGenerationSharedRepoId;
        juce::String musicGenerationCheckpointRoot;
        juce::String musicGenerationStatusMessage;
        juce::String musicGenerationFailureCode;
        juce::String musicGenerationPerformanceStatusMessage;
        juce::var musicGenerationRuntimeProfiles;
        juce::StringArray musicGenerationAvailableProfiles;
        juce::var musicGenerationUnavailableProfiles;
        juce::String musicGenerationDefaultProfile;
        bool musicGenerationWarmSessionCapable = false;
        juce::String verificationMode;
        juce::String runtimeCandidate;
        juce::String backendRequested;
        juce::String installSessionId;
        juce::String lastPhase;
        juce::String terminalReason;
        bool fallbackAttempted = false;
        bool restartRequired = false;
        bool musicGenerationReady = false;
        bool musicGenerationLayoutValid = false;
        bool musicGenerationPerformanceReady = true;
        juce::StringArray selectedFeatures;
        juce::StringArray requestedFeatures;
        juce::StringArray installedFeatures;
        juce::String requestedFeature;
        juce::String requestedModelId;
        juce::String requestedModelVariant;
        juce::var hardware;
        juce::var features;
    };

    /** Check if Python environment and audio-separator are available. */
    bool isAvailable() const;

    /** Return a detailed AI tools status object for the UI. */
    juce::var getAiToolsStatus();

    /** Schedule a background AI tools status refresh and return the current cached status. */
    juce::var refreshAiToolsStatus();

    juce::Result beginRuntimeMaintenance(bool rebuild = false);
    juce::var pollRuntimeMaintenance();
    void cancelRuntimeMaintenance();

    /** Start installing the optional AI tools into the user's app-data directory after explicit user confirmation. */
    juce::var installAiTools (bool userConfirmedDownload);

    /** Start installing selected optional AI feature modules after explicit user confirmation. */
    juce::var installAiTools (const juce::String& optionsJson);

    /** Remove installed AI runtime files, local models, and pinned ACE-Step caches. */
    juce::var resetAiTools();

    /** Cancel a running AI tools installation. */
    void cancelAiToolsInstall();

    /** All supported stem names. */
    static juce::StringArray getAllStemNames()
    {
        return { "Vocals", "Drums", "Bass", "Guitar", "Piano", "Other" };
    }

    struct SeparationProgress
    {
        juce::String state;  // "loading", "analyzing", "writing", "done", "error"
        float progress = 0.0f;
        juce::StringPairArray stemFiles;  // stem name -> file path (populated on "done")
        juce::String error;
        juce::String backend { "cpu" };
        juce::String accelerationMode { "auto" };
        int threadCap = 0;
        juce::String fallbackReason {};
        juce::var diagnostics {};
    };

    /**
     * Start separation in a child process (non-blocking after launch).
     * Call pollProgress() to check status.
     *
     * @param inputFile     Audio file to separate
     * @param outputDir     Directory to write stem WAV files
     * @param stemNames     Which stems to extract (e.g., {"Vocals", "Drums", "Bass"})
     * @param accelerationMode Automatic accelerator selection policy ("auto" or "cpu-only")
     * @param modelName     Model checkpoint filename (default: BS-Roformer-SW.ckpt)
     * @return true if process launched successfully
     */
    bool startSeparation (const juce::File& inputFile,
                          const juce::File& outputDir,
                          const juce::StringArray& stemNames,
                          const juce::String& accelerationMode = "auto",
                          const juce::String& modelName = "BS-Roformer-SW.ckpt",
                          int chunkDuration = 0,
                          const juce::String& memoryMode = "automatic",
                          const juce::String& performanceMode = "standard");

    /** Poll the child process for progress. Returns current state. */
    SeparationProgress pollProgress();

    /** Cancel the running separation (kills child process). */
    bool cancel();

    /** Is a separation currently running? */
    bool isRunning() const;

    /** Return true if the preferred stem model and its configuration are installed. */
    static bool hasRequiredModel(const juce::File& modelsDir);

    /** Serialize stem file results to juce::var for the bridge. */
    static juce::var resultToJSON (const juce::StringPairArray& stemFiles, bool success,
                                   const juce::String& errorMsg = {});

private:
    friend class RuntimeSafetyRegression;
    friend class AIQualificationHarness;
    // Destroyed after the installer, its probes, and all background tasks.
    AIRuntimeMaintenance::SessionLease maintenanceLease;
    bool rebuildRequested = false;
    void checkAutomaticRuntimeRepair();
    juce::var automaticRuntimeRepairOptions() const;
    juce::File qualificationDataRoot;
    juce::String qualificationManifestUrl;
    double qualificationGpuFraction = 0;
    mutable std::atomic<unsigned int> qualificationHardwareProbeCount { 0 };
    juce::String separationJobId;
    unsigned long separationWorkerPid = 0;
    bool separationOutputPublished = false;
    void cleanupSeparationWorkspace();
    struct SeparationRequest
    {
        juce::File input, output;
        juce::StringArray stems;
        juce::String mode, model, memoryMode, performanceMode;
        int chunkDuration = 0;
    };
    SeparationRequest separationRequest;
    int separationRecoveryCount = 0;
    juce::String separationRecoveryReason;
    /** Get the OpenStudio app-data root directory. */
    juce::File getUserDataRoot() const;

    /** Get the preferred stem-runtime root directory under user app-data. */
    juce::File getUserRuntimeRoot() const;

    /** Get the separate Stable Audio runtime root directory under user app-data. */
    juce::File getStableAudioRuntimeRoot() const;

    /** Get the preferred models directory under user app-data. */
    juce::File getUserModelsDir() const;

    /** Get the pinned ACE-Step checkpoint root used for music generation. */
    juce::File getMusicGenerationCheckpointRoot() const;

    /** Get the managed Stable Audio 3 Medium snapshot root. */
    juce::File getStableAudioModelRoot(const juce::String& modelId = "stable-audio-3-medium") const;

    /** Find the prepared user-runtime Python executable. */
    juce::File findPython() const;

    /** Find the prepared Stable Audio runtime Python executable. */
    juce::File findStableAudioPython() const;

    /** Find a user-managed Python interpreter suitable for bootstrapping installs. */
    juce::File findSystemPython(bool forAudioSetup = false) const;

    /** Return true when this build is allowed to use external Python fallback. */
    bool isExternalPythonFallbackEnabled() const;

    /** Return true when the separate Stable Audio runtime is present. */
    bool hasStableAudioRuntime() const;

    /** Resolve a Python executable from a runtime root. */
    juce::File findPythonInRuntimeRoot (const juce::File& runtimeRoot) const;

    /** Find the stem_separator.py script. */
    juce::File findScript() const;

    /** Find the AI tools installer helper script. */
    juce::File findInstallerScript() const;

    /** Find the AI runtime probe helper script. */
    juce::File findRuntimeProbeScript() const;

    /** Find the models directory. */
    juce::File findModelsDir() const;

    /** Find the install log file used by the AI tools bootstrapper. */
    juce::File getAiToolsInstallLogFile() const;

    /** Find the downloads directory used for AI runtime archives. */
    juce::File getAiRuntimeDownloadsDir() const;

    /** Return the runtime manifest URL compiled into this build. */
    juce::String getAiRuntimeManifestUrl() const;

    /** Return the current platform key used inside AI runtime metadata. */
    juce::String getAiRuntimePlatformKey() const;

    /** Return the current architecture key used for macOS AI runtime metadata. */
    juce::String getAiRuntimeArchitectureKey() const;

    /** Return true if the given Python can import audio_separator. */
    bool canImportAudioSeparator (const juce::File& python) const;

    struct RuntimeCapabilities
    {
        juce::var probeReport;
        juce::String interpreterPath;
        bool baseRuntimeReady = false;
        bool runtimeReady = false;
        bool modelInstalled = false;
        juce::StringArray supportedBackends;
        juce::String selectedBackend { "cpu" };
        juce::String runtimeVersion;
        juce::String modelVersion { "BS-Roformer-SW.ckpt" };
        bool restartRequired = false;
        juce::String aceStepVersion;
        bool musicGenerationReady = false;
        bool musicGenerationLayoutValid = false;
        juce::String musicGenerationModelId;
        juce::String musicGenerationModelRepoId;
        juce::String musicGenerationSharedRepoId;
        juce::String musicGenerationCheckpointRoot;
        juce::String musicGenerationStatusMessage;
        juce::String musicGenerationFailureCode;
        bool musicGenerationPerformanceReady = true;
        juce::String musicGenerationPerformanceStatusMessage;
        juce::var musicGenerationRuntimeProfiles;
        juce::StringArray musicGenerationAvailableProfiles;
        juce::var musicGenerationUnavailableProfiles;
        juce::String musicGenerationDefaultProfile;
        bool musicGenerationWarmSessionCapable = false;
    };

    struct InstallOptions
    {
        bool userConfirmedDownload = false;
        bool cpuOnly = false;
        bool repairRuntime = false;
        bool automaticRepair = false;
        juce::String requiredBackend;
        juce::String prepareOptimization;
        juce::StringArray selectedFeatures;
        juce::String requestedFeature;
        juce::String modelId;
        juce::String modelVariant { "original" };
        juce::String stableAudioModelPath;
        juce::String huggingFaceToken;
        bool stableAudioLicenseAccepted = false;
        bool runtimeOnly = false;
    };

    struct HardwareStatus
    {
        juce::int64 systemRamMb = 0;
        juce::String gpuBackend { "none" };
        juce::String gpuName;
        juce::String gpuArchitecture;
        juce::int64 gpuMemoryMb = 0;
        bool gpuMemoryDetected = false;
        bool audioGenerationGpuSupported = false;
        bool stemSeparationCompatible = false;
        bool audioGenerationCompatible = false;
        juce::String stemSeparationBlockReason;
        juce::String audioGenerationBlockReason;
    };

    /** Parse feature-aware install options while preserving legacy bool behavior. */
    InstallOptions parseInstallOptions (const juce::String& optionsJson, bool legacyConfirmed) const;
    static juce::StringArray featuresForRuntimeCandidate(const InstallOptions&, const AiToolsStatus&);

    /** Probe local hardware for conservative AI feature gating. */
    HardwareStatus probeHardwareStatus() const;

    /** Convert hardware status to a UI/installer payload. */
    static juce::var hardwareStatusToVar (const HardwareStatus& hardware);

    /** Build per-feature compatibility and readiness status. */
    static juce::var buildFeatureStatusVar (const AiToolsStatus& status, const HardwareStatus& hardware);

    /** Probe runtime capabilities via the helper script. */
    RuntimeCapabilities probeRuntimeCapabilities (const juce::File& python,
                                                  const juce::File& modelsDir,
                                                  const juce::String& modelName,
                                                  const juce::String& accelerationMode = "auto") const;

    /** Return missing required files for a Stable Audio 3 Medium snapshot. */
    juce::StringArray getMissingStableAudioFiles (const juce::File& modelRoot, const juce::String& modelId = "stable-audio-3-medium") const;

    /** Return true if a Stable Audio 3 Medium snapshot contains the required files. */
    bool isStableAudioModelFolderValid (const juce::File& modelRoot) const;

    /** Poll a running AI tools install and refresh the cached status. */
    void pollInstallProgress();

    /** Start the dedicated background monitor for an active AI tools install. */
    void startInstallMonitor();

    /** Stop the dedicated background monitor if one is running. */
    void stopInstallMonitor();
    juce::CriticalSection installMonitorLifecycleLock;

    /** Build the current AI tools status object using already-resolved values. */
    AiToolsStatus buildAiToolsStatus (const juce::File& systemPython,
                                      const juce::File& script,
                                      const juce::File& installerScript,
                                      const RuntimeCapabilities& capabilities,
                                      const HardwareStatus& hardware,
                                      bool runtimeInstalled,
                                      bool modelInstalled) const;

    /** Build an initial lightweight snapshot without expensive runtime probing. */
    AiToolsStatus buildInitialAiToolsStatus() const;

    /** Schedule a background refresh if one is not already running. */
    void scheduleStatusRefresh();
   #if JUCE_MAC
    void probeMacDiffusersRuntime(bool installing);
    juce::CriticalSection macAudioProbeLock;
    juce::String lastAudioProbeIdentity;
    double lastAudioProbeMs = 0;
   #endif

    void publishStatusRefresh (const AiToolsStatus& status, juce::uint64 revision, const juce::var& maintenance = {});
    void finishAutomaticRuntimeRepair();
    juce::var evaluateRuntimeMaintenance(const RuntimeCapabilities&, const HardwareStatus&) const;
    static juce::String diffusersFailureDetail (const juce::String& output);
    static bool applyDiffusersSetupProgress (const juce::String& line, AiToolsStatus& status);
    friend class RuntimeSafetyRegression;

    /** Update the cached AI tools status under lock. */
    void updateCachedAiToolsStatus (const std::function<void (AiToolsStatus&)>& updater);

    /** Return the cached AI tools status with install progress folded in. */
    AiToolsStatus getCachedAiToolsStatusSnapshot() const;

    /** Parse a JSON line from the child process stdout. */
    SeparationProgress parseJsonLine (const juce::String& line) const;
    void consumeSeparationOutput(const char* bytes, int count);
    void consumeSeparationLine();

    /** Parse a JSON line from the installer child process stdout. */
    AiToolsStatus parseInstallJsonLine (const juce::String& line) const;

    /** Append a line to the AI tools install log. */
    void appendAiToolsLogLine (const juce::String& line) const;

    /** Download a file with cancellation and progress reporting. */
    bool downloadFileWithProgress (const juce::URL& url,
                                   const juce::File& targetFile,
                                   const std::function<void (float, juce::int64, juce::int64)>& progressCallback,
                                   juce::String& error) const;

    /** Verify a file hash against the expected SHA-256. */
    bool verifyFileSha256 (const juce::File& file, const juce::String& expectedSha256, juce::String& error) const;

    /** Extract a runtime ZIP archive into the user runtime directory. */
    bool extractRuntimeArchive (const juce::File& archiveFile,
                                const juce::File& destinationRoot,
                                juce::String& error,
                                juce::String& errorCode) const;

    /** Serialize AI tools status to juce::var for the native bridge. */
    juce::var aiToolsStatusToVar (const AiToolsStatus& status) const;

    std::unique_ptr<OwnedChildProcess> childProcess;
    std::shared_ptr<OwnedChildProcess> installProcess;
    std::shared_ptr<OwnedChildProcess> diffusersInstallProcess;
    std::string outputBuffer; // Decode UTF-8 only after assembling a complete line.
    std::unique_ptr<juce::FileOutputStream> separationLog;
    juce::File separationLogFile;
    juce::String separationPhase;
    juce::int64 separationLogBytes = 0;
    bool separationLineOverflow = false;
    bool separationExitHandled = false;
    juce::String installOutputBuffer;
    juce::int64 installLogReadOffset = 0;
    juce::StringArray installDiagnosticLines;
    juce::String installCommandLine;
    juce::String installRuntimePythonPath;
    juce::String installRuntimeRootPath;
    juce::String installRuntimeCandidate;
    juce::String installBackendRequested;
    juce::String installSessionId;
    juce::String installLastObservedPhase;
    std::atomic<double> installStartedTimeMs { 0.0 };
    double installLaunchTimeMs = 0.0;
    double installFirstOutputTimeMs = 0.0;
    double installLastOutputTimeMs = 0.0;
    double installLastHeartbeatTimeMs = 0.0;
    double installLastStructuredStatusTimeMs = 0.0;
    double installLastDownloadProgressTimeMs = 0.0;
    juce::int64 installLastBytesDownloaded = 0;
    bool installSawTerminalStatus = false;
    bool installFallbackAttempted = false;
    bool installOutputTimeoutLogged = false;
    SeparationProgress lastProgress;
    mutable AiToolsStatus lastAiToolsStatus;
    mutable juce::CriticalSection aiToolsStatusLock;
    mutable bool statusRefreshInFlight = false;
    juce::uint64 aiToolsStatusRevision = 0;
    mutable bool initialStatusPrepared = false;
    bool automaticRuntimeCheckRequested = false;
    juce::String automaticRuntimeCheckedRoot;
    bool automaticRuntimeRepairActive = false;
    unsigned int automaticRuntimeRepairAttempts = 0;
    juce::String automaticRuntimeTerminalState;
    juce::var runtimeMaintenance;
    std::atomic<bool> aiToolsInstallWorkInProgress { false };
    std::atomic<bool> aiToolsCancelRequested { false };
    std::atomic<bool> aiToolsInstallMonitorStopRequested { false };
    std::atomic<bool> aiToolsInstallMonitorRunning { false };
    std::unique_ptr<std::thread> aiToolsInstallMonitorThread;
    std::atomic<bool> shuttingDown { false };
    std::atomic<bool> installWorkerActive { false };
    juce::ThreadPool backgroundTasks { 2 }; // Joined before members can be destroyed.

    JUCE_DECLARE_NON_COPYABLE_WITH_LEAK_DETECTOR (StemSeparator)
};
